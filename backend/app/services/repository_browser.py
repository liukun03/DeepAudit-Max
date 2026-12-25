"""Repository provider clients for branch and file listings without a scan pipeline."""

from __future__ import annotations

import asyncio
import os
import subprocess
import tempfile
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import quote, urljoin, urlparse

import httpx

from app.core.config import settings
from app.services.git_ssh_service import (
    CheckoutFile,
    GitSSHOperations,
    is_valid_branch_name,
    read_checkout_files,
    run_git_clone,
    run_git_remote,
    ssh_key_environment,
)
from app.utils.async_utils import prepare_in_thread
from app.utils.file_extensions import is_text_file
from app.utils.file_path_filters import should_exclude
from app.utils.git_transport import git_http_client, gitblit_http_remote, validate_git_url
from app.utils.repo_utils import (
    bitbucket_api_base,
    bitbucket_auth_header,
    parse_repository_url,
    trusted_repository_origin,
)


class GitHubAPIError(RuntimeError):
    """GitHub REST API failure with the response status preserved for callers."""

    def __init__(self, message: str, status_code: int) -> None:
        super().__init__(message)
        self.status_code = status_code


async def github_api(url: str, token: str | None = None) -> Any:
    """Call the GitHub REST API."""
    headers = {"Accept": "application/vnd.github+json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"

    async with git_http_client(timeout=30) as client:
        response = await client.get(url, headers=headers)
        if response.status_code == 403:
            raise GitHubAPIError(
                "GitHub API 403：请配置 GITHUB_TOKEN 或确认仓库权限/频率限制",
                response.status_code,
            )
        if response.status_code == 404:
            raise FileNotFoundError("GitHub API 404")
        if response.status_code != 200:
            raise Exception(f"GitHub API {response.status_code}: {url}")
        return response.json()


async def gitea_api(url: str, token: str | None = None) -> Any:
    """Call the Gitea REST API."""
    trusted_repository_origin(url, "gitea")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"token {token}"

    async with git_http_client(timeout=30) as client:
        response = await client.get(url, headers=headers)
        if response.status_code == 401:
            raise Exception("Gitea API 401：请配置 GITEA_TOKEN 或确认仓库权限")
        if response.status_code == 403:
            raise Exception("Gitea API 403：请确认仓库权限/频率限制")
        if response.status_code == 404:
            raise FileNotFoundError("Gitea API 404")
        if response.status_code != 200:
            raise Exception(f"Gitea API {response.status_code}: {url}")
        return response.json()


async def gitlab_api(url: str, token: str | None = None) -> Any:
    """Call the GitLab REST API."""
    trusted_repository_origin(url, "gitlab")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["PRIVATE-TOKEN"] = token

    async with git_http_client(timeout=30) as client:
        response = await client.get(url, headers=headers)
        if response.status_code == 401:
            raise Exception("GitLab API 401：请配置 GITLAB_TOKEN 或确认仓库权限")
        if response.status_code == 403:
            raise Exception("GitLab API 403：请确认仓库权限/频率限制")
        if response.status_code == 404:
            raise FileNotFoundError("GitLab API 404")
        if response.status_code != 200:
            raise Exception(f"GitLab API {response.status_code}: {url}")
        return response.json()


class RepositoryInputError(ValueError):
    """Actionable repository input error suitable for an API caller."""


class ListingTruncatedError(RepositoryInputError):
    """The provider returned an incomplete listing after reaching pagination limits."""


MAX_LIST_PAGES = 500


async def fetch_all_pages(
    api_func: Callable[..., Awaitable[Any]],
    url: str,
    token: str | None = None,
    per_page_param: str = "per_page",
    per_page: int = 100,
    max_pages: int = MAX_LIST_PAGES,
) -> list[Any]:
    """Request pages until an empty page; fail instead of returning a partial listing."""
    items: list[Any] = []
    sep = "&" if "?" in url else "?"
    previous = None

    for page in range(1, max_pages + 2):
        try:
            data = await api_func(f"{url}{sep}{per_page_param}={per_page}&page={page}", token)
        except FileNotFoundError as exc:
            if page == 1:
                raise
            raise ListingTruncatedError("无法取得后续分页，列表不完整") from exc
        if not isinstance(data, list) or data == previous:
            raise ListingTruncatedError("分页响应无效，无法取得完整列表")
        if not data:
            return items
        if page > max_pages:
            break
        items.extend(data)
        previous = data

    raise ListingTruncatedError(f"列表超过 {max_pages} 页（每页 {per_page} 条），结果不完整")


def _check_bitbucket_api_url(url: str) -> None:
    base = httpx.URL(bitbucket_api_base())
    try:
        target = httpx.URL(url)
    except httpx.InvalidURL:
        raise ValueError("无效的 Bitbucket API 地址") from None
    if (
        target.scheme != base.scheme
        or target.netloc != base.netloc
        or target.userinfo
        or target.fragment
        or not target.path.startswith(base.path + "/")
    ):
        raise ValueError("Bitbucket API 地址与配置的来源不匹配")


async def bitbucket_api(url: str, token: str | None = None) -> Any:
    _check_bitbucket_api_url(url)
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = bitbucket_auth_header(token)
    async with git_http_client(timeout=30) as client:
        try:
            response = await client.get(url, headers=headers)
        except httpx.RequestError:
            raise RepositoryInputError("无法连接 Bitbucket API，请检查仓库来源和网络连接") from None
    if response.status_code == 404:
        raise FileNotFoundError("Bitbucket API 404")
    if response.status_code in (401, 403):
        raise RuntimeError(
            f"Bitbucket API {response.status_code}：请检查令牌、仓库权限或请求频率限制"
        )
    if response.status_code != 200:
        raise RuntimeError(f"Bitbucket API {response.status_code}")
    return response.json()


async def _bitbucket_values(url: str, token: str | None) -> list[dict]:
    items = []
    seen = set()
    for _ in range(MAX_LIST_PAGES):
        if url in seen:
            raise ListingTruncatedError("Bitbucket 分页链接重复，列表不完整")
        seen.add(url)
        try:
            page = await bitbucket_api(url, token)
        except FileNotFoundError as exc:
            if len(seen) == 1:
                raise
            raise ListingTruncatedError("无法取得 Bitbucket 后续分页，列表不完整") from exc
        if not isinstance(page, dict) or not isinstance(page.get("values"), list):
            raise ListingTruncatedError("Bitbucket 分页响应无效")
        items.extend(page["values"])
        next_url = page.get("next")
        if next_url is None:
            return items
        if not isinstance(next_url, str) or not next_url.strip():
            raise ListingTruncatedError("Bitbucket 分页链接无效")
        url = urljoin(url, next_url)
        _check_bitbucket_api_url(url)
    raise ListingTruncatedError(f"Bitbucket 列表超过 {MAX_LIST_PAGES} 页，结果不完整")


def _bitbucket_repository_api(repo_url: str) -> str:
    repo = parse_repository_url(repo_url, "bitbucket")
    return f"{repo['base_url']}/repositories/{repo['project_path']}"


async def get_bitbucket_branches(repo_url: str, token: str | None = None) -> list[str]:
    url = f"{_bitbucket_repository_api(repo_url)}/refs/branches?pagelen=100"
    return [branch["name"] for branch in await _bitbucket_values(url, token)]


async def get_bitbucket_files(
    repo_url: str,
    branch: str,
    token: str | None = None,
    exclude_patterns: list[str] | None = None,
) -> list[dict[str, str]]:
    source = f"{_bitbucket_repository_api(repo_url)}/src/{quote(branch, safe='')}/"
    entries = await _bitbucket_values(f"{source}?max_depth=10&pagelen=100", token)
    return [
        {"path": item["path"], "url": source + quote(item["path"])}
        for item in entries
        if item.get("type") == "commit_file"
        and is_text_file(item["path"])
        and not should_exclude(item["path"], exclude_patterns)
    ]


async def get_github_branches(repo_url: str, token: str | None = None) -> list[str]:
    """Return GitHub branch names."""
    repo_info = parse_repository_url(repo_url, "github")
    owner, repo = repo_info["owner"], repo_info["repo"]

    branches_url = f"https://api.github.com/repos/{owner}/{repo}/branches"
    try:
        branches_data = await fetch_all_pages(github_api, branches_url, token)
    except GitHubAPIError as exc:
        if exc.status_code != 403:
            raise
        try:
            return await _get_github_branches_via_git(owner, repo)
        except Exception:
            raise exc from None
    return [branch["name"] for branch in branches_data]


async def _get_github_branches_via_git(owner: str, repo: str) -> list[str]:
    """Read public GitHub branches over Git transport when REST API is rate-limited."""
    clone_url = f"https://github.com/{owner}/{repo}.git"
    if not validate_git_url(clone_url, "github"):
        raise ValueError("无效或未获授权的 GitHub 仓库地址")
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}

    def list_heads():
        return run_git_remote(["git", "ls-remote", "--heads"], clone_url, env=env, timeout=30)

    result = await asyncio.to_thread(list_heads)
    if result.returncode:
        raise RuntimeError("GitHub Git 协议读取分支失败")
    prefix = "refs/heads/"
    refs = (line.partition("\t")[2] for line in result.stdout.splitlines())
    return [ref[len(prefix) :] for ref in refs if ref.startswith(prefix)]


async def get_gitea_branches(repo_url: str, token: str | None = None) -> list[str]:
    """Return Gitea branch names."""
    repo_info = parse_repository_url(repo_url, "gitea")
    base_url = repo_info["base_url"]
    owner, repo = repo_info["owner"], repo_info["repo"]
    branches_url = f"{base_url}/repos/{owner}/{repo}/branches"
    branches_data = await fetch_all_pages(
        gitea_api, branches_url, token, per_page_param="limit", per_page=50
    )
    return [branch["name"] for branch in branches_data]


async def get_gitlab_branches(repo_url: str, token: str | None = None) -> list[str]:
    """Return GitLab branch names."""
    parsed = urlparse(repo_url)
    extracted_token = token
    if parsed.username:
        if parsed.username == "oauth2" and parsed.password:
            extracted_token = parsed.password
        elif not parsed.password:
            extracted_token = parsed.username

    repo_info = parse_repository_url(repo_url, "gitlab")
    base_url = repo_info["base_url"]
    project_path = quote(repo_info["project_path"], safe="")
    branches_url = f"{base_url}/projects/{project_path}/repository/branches"
    branches_data = await fetch_all_pages(gitlab_api, branches_url, extracted_token)
    return [branch["name"] for branch in branches_data]


async def get_gitblit_branches(
    repo_url: str, token: str | None = None, *, ssh_private_key: str | None = None
) -> list[str]:
    def list_heads():
        command = ["git", "ls-remote", "--heads"]
        if GitSSHOperations.is_ssh_url(repo_url):
            if not ssh_private_key:
                raise ValueError("请先配置 SSH 密钥")
            if not validate_git_url(repo_url, "gitblit"):
                raise ValueError("无效或未获授权的 Gitblit 仓库 URL")
            with ssh_key_environment(ssh_private_key) as env:
                return run_git_remote(command, repo_url, env=env, timeout=30)
        clone_url, env = gitblit_http_remote(repo_url, token)
        return run_git_remote(command, clone_url, env=env, timeout=30)

    try:
        result = await asyncio.to_thread(list_heads)
    except subprocess.TimeoutExpired:
        raise ValueError("读取 Gitblit 分支超时") from None
    if result.returncode:
        raise ValueError("无法读取 Gitblit 分支，请检查仓库地址与访问权限")
    prefix = "refs/heads/"
    refs = (line.partition("\t")[2] for line in result.stdout.splitlines())
    return [ref[len(prefix) :] for ref in refs if ref.startswith(prefix)]


async def get_gitblit_files(
    repo_url: str,
    branch: str,
    token: str | None = None,
    exclude_patterns: list[str] | None = None,
    *,
    cancel_check: Callable[[], bool] | None = None,
) -> list[CheckoutFile]:
    if not is_valid_branch_name(branch):
        raise RepositoryInputError("无效的 Gitblit 分支名")

    def clone_and_read(*, cancel_check):
        clone_url, env = gitblit_http_remote(repo_url, token)
        with tempfile.TemporaryDirectory(prefix="deepaudit_gitblit_") as directory:
            result = run_git_clone(
                ["git", "clone", "--depth", "1", "--branch", branch, "--", clone_url, directory],
                env=env,
                timeout=120,
                cancel_check=cancel_check,
            )
            if result.returncode:
                if "Remote branch" in result.stderr and "not found" in result.stderr:
                    raise FileNotFoundError("Gitblit 分支不存在")
                raise RepositoryInputError("无法克隆 Gitblit 仓库，请检查仓库地址与访问权限")
            return read_checkout_files(
                directory,
                exclude_patterns,
                max_file_size=settings.MAX_FILE_SIZE_BYTES,
                cancel_check=cancel_check,
            )

    try:
        return await prepare_in_thread(clone_and_read, cancel_check=cancel_check)
    except subprocess.TimeoutExpired:
        raise RepositoryInputError("克隆 Gitblit 仓库超时") from None


async def get_github_files(
    repo_url: str,
    branch: str,
    token: str | None = None,
    exclude_patterns: list[str] | None = None,
) -> list[dict[str, str]]:
    """Return GitHub text files under the configured size limit."""
    repo_info = parse_repository_url(repo_url, "github")
    owner, repo = repo_info["owner"], repo_info["repo"]

    try:
        return await _get_github_files_via_api(owner, repo, branch, token, exclude_patterns)
    except GitHubAPIError as exc:
        if exc.status_code != 403:
            raise
        try:
            return await _get_github_files_via_git(owner, repo, branch, exclude_patterns)
        except Exception:
            raise exc from None


async def _get_github_files_via_api(
    owner: str,
    repo: str,
    branch: str,
    token: str | None,
    exclude_patterns: list[str] | None,
) -> list[dict[str, str]]:
    tree_base = f"https://api.github.com/repos/{owner}/{repo}/git/trees"
    tree_data = await github_api(f"{tree_base}/{quote(branch, safe='')}?recursive=1", token)
    entries = tree_data["tree"]
    if tree_data.get("truncated"):
        entries = []
        pending = [("", tree_data["sha"])]
        while pending:
            prefix, sha = pending.pop()
            try:
                subtree = await github_api(f"{tree_base}/{quote(sha, safe='')}", token)
            except FileNotFoundError as exc:
                raise ListingTruncatedError("无法取得完整的文件树") from exc
            if subtree.get("truncated"):
                raise ListingTruncatedError(f"GitHub 目录列表不完整: {prefix or '/'}")
            for entry in subtree["tree"]:
                path = prefix + entry["path"]
                if entry["type"] == "tree":
                    if not should_exclude(path + "/", exclude_patterns):
                        pending.append((path + "/", entry["sha"]))
                else:
                    entries.append({**entry, "path": path})

    files = []
    for item in entries:
        if (
            item.get("type") == "blob"
            and is_text_file(item["path"])
            and not should_exclude(item["path"], exclude_patterns)
            and item.get("size", 0) <= settings.MAX_FILE_SIZE_BYTES
        ):
            files.append(
                {
                    "path": item["path"],
                    "url": (
                        f"https://raw.githubusercontent.com/{owner}/{repo}/"
                        f"{quote(branch, safe='')}/{quote(item['path'])}"
                    ),
                }
            )
    return files


async def _get_github_files_via_git(
    owner: str,
    repo: str,
    branch: str,
    exclude_patterns: list[str] | None,
) -> list[dict[str, str]]:
    if not is_valid_branch_name(branch):
        raise RepositoryInputError("无效的 GitHub 分支名")
    clone_url = f"https://github.com/{owner}/{repo}.git"
    if not validate_git_url(clone_url, "github"):
        raise ValueError("无效或未获授权的 GitHub 仓库地址")
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}

    def clone_and_read(*, cancel_check):
        with tempfile.TemporaryDirectory(prefix="deepaudit_github_") as directory:
            result = run_git_clone(
                ["git", "clone", "--depth", "1", "--branch", branch, "--", clone_url, directory],
                env=env,
                timeout=120,
                cancel_check=cancel_check,
            )
            if result.returncode:
                raise RepositoryInputError("无法克隆 GitHub 仓库，请检查仓库地址与访问权限")
            files = read_checkout_files(
                directory,
                exclude_patterns,
                max_file_size=settings.MAX_FILE_SIZE_BYTES,
                cancel_check=cancel_check,
            )
            return [
                {
                    "path": file["path"],
                    "url": (
                        f"https://raw.githubusercontent.com/{owner}/{repo}/"
                        f"{quote(branch, safe='')}/{quote(file['path'])}"
                    ),
                }
                for file in files
            ]

    try:
        return await prepare_in_thread(clone_and_read)
    except subprocess.TimeoutExpired:
        raise RepositoryInputError("克隆 GitHub 仓库超时") from None


async def get_gitlab_files(
    repo_url: str,
    branch: str,
    token: str | None = None,
    exclude_patterns: list[str] | None = None,
) -> list[dict[str, str]]:
    """Return GitLab text files."""
    parsed = urlparse(repo_url)
    extracted_token = token
    if parsed.username:
        if parsed.username == "oauth2" and parsed.password:
            extracted_token = parsed.password
        elif not parsed.password:
            extracted_token = parsed.username

    repo_info = parse_repository_url(repo_url, "gitlab")
    base_url = repo_info["base_url"]
    project_path = quote(repo_info["project_path"], safe="")
    tree_url = (
        f"{base_url}/projects/{project_path}/repository/tree?ref={quote(branch)}&recursive=true"
    )
    tree_data = await fetch_all_pages(gitlab_api, tree_url, extracted_token)

    return [
        {
            "path": item["path"],
            "url": (
                f"{base_url}/projects/{project_path}/repository/files/"
                f"{quote(item['path'], safe='')}/raw?ref={quote(branch)}"
            ),
            "token": extracted_token,
        }
        for item in tree_data
        if item.get("type") == "blob"
        and is_text_file(item["path"])
        and not should_exclude(item["path"], exclude_patterns)
    ]


async def get_gitea_files(
    repo_url: str,
    branch: str,
    token: str | None = None,
    exclude_patterns: list[str] | None = None,
) -> list[dict[str, str]]:
    """Return Gitea text files, handling truncated recursive trees."""
    repo_info = parse_repository_url(repo_url, "gitea")
    base_url = repo_info["base_url"]
    owner, repo = repo_info["owner"], repo_info["repo"]

    tree_base = f"{base_url}/repos/{owner}/{repo}/git/trees"
    tree_data = await gitea_api(f"{tree_base}/{quote(branch, safe='')}?recursive=1", token)
    entries = list(tree_data["tree"] or [])
    if tree_data.get("truncated"):
        tree_url = f"{tree_base}/{quote(tree_data['sha'], safe='')}?recursive=1"
        expected = tree_data["total_count"]
        page = 1
        while tree_data.get("truncated"):
            page += 1
            try:
                tree_data = await gitea_api(f"{tree_url}&page={page}", token)
            except FileNotFoundError as exc:
                raise ListingTruncatedError("无法取得完整的文件树") from exc
            batch = tree_data["tree"]
            if not batch or tree_data.get("page") != page or len(entries) >= expected:
                raise ListingTruncatedError("Gitea 文件树分页不完整")
            entries.extend(batch)
        if len(entries) != expected:
            raise ListingTruncatedError("Gitea 文件树条目数量不一致")

    return [
        {
            "path": item["path"],
            "url": (
                f"{base_url}/repos/{owner}/{repo}/raw/{quote(item['path'])}?ref={quote(branch)}"
            ),
            "token": token,
        }
        for item in entries
        if item.get("type") == "blob"
        and is_text_file(item["path"])
        and not should_exclude(item["path"], exclude_patterns)
    ]
