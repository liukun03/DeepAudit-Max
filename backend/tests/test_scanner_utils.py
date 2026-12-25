"""Tests for shared file filters and repository provider clients."""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.repository_browser import (
    GitHubAPIError,
    get_github_branches,
    get_github_files,
    gitea_api,
    github_api,
    gitlab_api,
)
from app.utils.file_extensions import (
    TEXT_EXTENSIONS,
    get_language_from_path,
    is_text_file,
)
from app.utils.file_path_filters import (
    should_exclude,
)

# ---------------------------------------------------------------------------
# is_text_file
# ---------------------------------------------------------------------------


class TestIsTextFile:
    def test_python_extension(self):
        assert is_text_file("main.py") is True

    def test_javascript_extension(self):
        assert is_text_file("app.js") is True

    def test_typescript_extension(self):
        assert is_text_file("component.tsx") is True

    def test_json_extension(self):
        assert is_text_file("package.json") is True

    def test_yaml_extension(self):
        assert is_text_file("config.yaml") is True

    @pytest.mark.parametrize(
        "path",
        [
            "src/main/resources/mapper/UserMapper.xml",
            "src/main/resources/mapper/UserMapper.XML",
            "src/main/resources/mapper/user.mapper.xml",
            "src/main/resources/com.example.mapper/UserMapper.xml",
        ],
    )
    def test_mapper_xml(self, path):
        assert is_text_file(path) and not should_exclude(path)
        assert get_language_from_path(path) == "xml"

    def test_binary_png(self):
        assert is_text_file("image.png") is False

    def test_binary_exe(self):
        assert is_text_file("setup.exe") is False

    def test_no_extension(self):
        assert is_text_file("Makefile") is False

    def test_case_insensitive(self):
        assert is_text_file("README.MD") is False  # .md not in TEXT_EXTENSIONS
        assert is_text_file("script.PY") is True  # .py is in extensions, and lower() matches

    @pytest.mark.parametrize(
        ("path", "language"),
        [
            ("src/App.vue", "vue"),
            ("Page.SVELTE", "svelte"),
            ("main.mjs", "javascript"),
            ("main.cjs", "javascript"),
            ("build.gradle.kts", "kotlin"),
            ("lib.hpp", "cpp"),
            ("lib.cxx", "cpp"),
            ("lib.hxx", "cpp"),
            ("index.html", "html"),
            ("index.htm", "html"),
            ("schema.sql", "sql"),
            ("run.sh", "shell"),
            ("app.json", "json"),
            ("app.yml", "yaml"),
            ("app.yaml", "yaml"),
            ("app.toml", "toml"),
            ("app.properties", "properties"),
            ("build.gradle", "groovy"),
        ],
    )
    def test_scannable_languages(self, path, language):
        assert is_text_file(path)
        assert get_language_from_path(path) == language
        assert "." + path.rsplit(".", 1)[1].lower() in TEXT_EXTENSIONS

    def test_configured_extensions_follow_current_settings(self, mock_settings):
        mock_settings.SCAN_EXTRA_EXTENSIONS = " .Vue, GraphQL, .PROTO, graphql, , . "
        assert is_text_file("src/types.GRAPHQL") and is_text_file("service.proto")
        assert get_language_from_path("service.proto") == "text"
        assert not is_text_file("no_extension") and not is_text_file("trailing.")

        mock_settings.SCAN_EXTRA_EXTENSIONS = ""
        assert not is_text_file("service.proto") and is_text_file("src/App.vue")


# ---------------------------------------------------------------------------
# should_exclude
# ---------------------------------------------------------------------------


class TestShouldExclude:
    def test_node_modules(self):
        assert should_exclude("src/node_modules/react/index.js") is True

    def test_git_directory(self):
        assert should_exclude(".git/config") is True

    def test_dist_directory(self):
        assert should_exclude("dist/bundle.js") is True

    def test_normal_file_not_excluded(self):
        assert should_exclude("src/main.py") is False

    def test_custom_exclude_patterns(self):
        assert should_exclude("logs/app.log", exclude_patterns=["logs/"]) is True

    def test_no_custom_patterns(self):
        # Without custom patterns, only default patterns are checked
        assert should_exclude("my_custom_dir/file.txt") is False

    def test_minified_js(self):
        assert should_exclude("vendor/jquery.min.js") is True

    def test_source_map(self):
        assert should_exclude("bundle.js.map") is True


# ---------------------------------------------------------------------------
# get_language_from_path
# ---------------------------------------------------------------------------


class TestGetLanguageFromPath:
    def test_python(self):
        assert get_language_from_path("main.py") == "python"

    def test_javascript(self):
        assert get_language_from_path("app.js") == "javascript"

    def test_typescript(self):
        assert get_language_from_path("component.ts") == "typescript"

    def test_tsx_is_typescript(self):
        assert get_language_from_path("widget.tsx") == "typescript"

    def test_go(self):
        assert get_language_from_path("main.go") == "go"

    def test_rust(self):
        assert get_language_from_path("lib.rs") == "rust"

    def test_java(self):
        assert get_language_from_path("App.java") == "java"

    def test_unknown_extension_returns_text(self):
        assert get_language_from_path("data.csv") == "text"

    def test_no_extension_returns_text(self):
        assert get_language_from_path("Makefile") == "text"

    def test_c_returns_cpp(self):
        assert get_language_from_path("utils.c") == "cpp"

    def test_csharp(self):
        assert get_language_from_path("Program.cs") == "csharp"


# ---------------------------------------------------------------------------
# github_api
# ---------------------------------------------------------------------------


class TestGithubApi:
    async def test_success_with_token(self):
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"data": "ok"}

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            result = await github_api("https://api.github.com/test", token="ghp_test123")

        mock_client.get.assert_called_once()
        call_kwargs = mock_client.get.call_args
        headers = call_kwargs.kwargs.get("headers") or call_kwargs[1].get("headers")
        assert "Authorization" in headers
        assert headers["Authorization"] == "Bearer ghp_test123"
        assert result == {"data": "ok"}

    async def test_403_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 403

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="403"):
                await github_api("https://api.github.com/test")

    async def test_non_200_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 404

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="404"):
                await github_api("https://api.github.com/test")


class TestGithubBranches:
    async def test_rate_limit_falls_back_to_git_transport(self):
        result = MagicMock(returncode=0)
        result.stdout = (
            "1111111111111111111111111111111111111111\trefs/heads/main\n"
            "2222222222222222222222222222222222222222\trefs/heads/release\n"
        )
        with (
            patch(
                "app.services.repository_browser.fetch_all_pages",
                AsyncMock(
                    side_effect=GitHubAPIError(
                        "GitHub API 403：请配置 GITHUB_TOKEN 或确认仓库权限/频率限制",
                        403,
                    )
                ),
            ),
            patch("app.services.repository_browser.validate_git_url", return_value=True),
            patch("app.services.repository_browser.run_git_remote", return_value=result) as git,
        ):
            branches = await get_github_branches("https://github.com/owner/repo")

        assert branches == ["main", "release"]
        assert git.call_args.args[:2] == (
            ["git", "ls-remote", "--heads"],
            "https://github.com/owner/repo.git",
        )
        assert git.call_args.kwargs["env"]["GIT_TERMINAL_PROMPT"] == "0"

    async def test_failed_git_fallback_preserves_api_error(self):
        result = MagicMock(returncode=128, stdout="")
        with (
            patch(
                "app.services.repository_browser.fetch_all_pages",
                AsyncMock(
                    side_effect=GitHubAPIError(
                        "GitHub API 403：请配置 GITHUB_TOKEN 或确认仓库权限/频率限制",
                        403,
                    )
                ),
            ),
            patch("app.services.repository_browser.validate_git_url", return_value=True),
            patch("app.services.repository_browser.run_git_remote", return_value=result),
        ):
            with pytest.raises(GitHubAPIError, match="GITHUB_TOKEN"):
                await get_github_branches("https://github.com/owner/repo")


class TestGithubFiles:
    async def test_rate_limit_falls_back_to_shallow_clone(self):
        expected = [
            {
                "path": "src/main.py",
                "url": "https://raw.githubusercontent.com/owner/repo/main/src/main.py",
            }
        ]
        clone = AsyncMock(return_value=expected)
        with (
            patch(
                "app.services.repository_browser.github_api",
                AsyncMock(side_effect=GitHubAPIError("GitHub API 403", 403)),
            ),
            patch("app.services.repository_browser.validate_git_url", return_value=True),
            patch("app.services.repository_browser.prepare_in_thread", clone),
        ):
            files = await get_github_files("https://github.com/owner/repo", "main")

        assert files == expected
        clone.assert_awaited_once()
        assert callable(clone.call_args.args[0])


# ---------------------------------------------------------------------------
# gitlab_api
# ---------------------------------------------------------------------------


class TestGitlabApi:
    async def test_success_with_token(self):
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"name": "main"}

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            result = await gitlab_api("https://gitlab.com/api/v4/test", token="glpat_test")

        call_kwargs = mock_client.get.call_args
        headers = call_kwargs.kwargs.get("headers") or call_kwargs[1].get("headers")
        assert headers["PRIVATE-TOKEN"] == "glpat_test"
        assert result == {"name": "main"}

    async def test_401_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 401

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="401"):
                await gitlab_api("https://gitlab.com/api/v4/test")

    async def test_403_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 403

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="403"):
                await gitlab_api("https://gitlab.com/api/v4/test")

    async def test_non_200_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 500

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="500"):
                await gitlab_api("https://gitlab.com/api/v4/test")


# ---------------------------------------------------------------------------
# gitea_api
# ---------------------------------------------------------------------------


class TestGiteaApi:
    @pytest.fixture(autouse=True)
    def trusted_gitea(self, monkeypatch):
        from app.utils.repo_utils import settings

        monkeypatch.setattr(settings, "GITEA_ORIGIN", "https://gitea.example.com")

    async def test_success_with_token(self):
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.json.return_value = {"name": "main"}

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            result = await gitea_api("https://gitea.example.com/api/v1/test", token="gitea_token")

        call_kwargs = mock_client.get.call_args
        headers = call_kwargs.kwargs.get("headers") or call_kwargs[1].get("headers")
        assert headers["Authorization"] == "token gitea_token"
        assert result == {"name": "main"}

    async def test_401_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 401

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="401"):
                await gitea_api("https://gitea.example.com/api/v1/test")

    async def test_403_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 403

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="403"):
                await gitea_api("https://gitea.example.com/api/v1/test")

    async def test_non_200_raises_exception(self):
        mock_response = MagicMock()
        mock_response.status_code = 500

        mock_client = AsyncMock()
        mock_client.get = AsyncMock(return_value=mock_response)
        mock_client.__aenter__ = AsyncMock(return_value=mock_client)
        mock_client.__aexit__ = AsyncMock(return_value=False)

        with patch("app.services.repository_browser.git_http_client", return_value=mock_client):
            with pytest.raises(Exception, match="500"):
                await gitea_api("https://gitea.example.com/api/v1/test")
