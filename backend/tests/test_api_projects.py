"""
Tests for app/api/v1/endpoints/projects.py

Covers:
- create_project: successful creation
- read_projects: listing with/without deleted, pagination
- read_project: get by ID, 404, 403
- update_project: success, 404, 403
- delete_project: soft delete, 404, 403
- restore_project: success, 404, 403
- permanently_delete_project: success, 404, 403
"""

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

# isort: split
from app.api import deps
from app.api.v1.endpoints.projects import (
    ProjectCreate,
    ProjectUpdate,
    create_project,
    delete_project,
    permanently_delete_project,
    read_project,
    read_projects,
    restore_project,
    update_project,
)
from app.db.base import Base
from app.db.session import get_db
from app.models.agent_task import AgentTask
from app.models.project import Project, ProjectMember
from app.models.user import User
from app.models.user_config import UserConfig
from app.utils import git_transport

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

USER_ID = "user-001"
OTHER_USER_ID = "user-002"
PROJECTS_URL = "/api/v1/projects/"


def _make_user(user_id=USER_ID, is_superuser=False):
    user = MagicMock()
    user.id = user_id
    user.is_superuser = is_superuser
    user.role = "admin" if is_superuser else "member"
    return user


def _make_project(
    project_id="proj-001",
    owner_id=USER_ID,
    is_active=True,
    source_type="repository",
    repo_url="https://github.com/test/repo",
):
    proj = MagicMock(spec=Project)
    proj.id = project_id
    proj.name = "Test Project"
    proj.description = "A test project"
    proj.source_type = source_type
    proj.repository_url = repo_url
    proj.repository_type = "github"
    proj.default_branch = "main"
    proj.programming_languages = '["python"]'
    proj.owner_id = owner_id
    proj.is_active = is_active
    proj.created_at = datetime.now(UTC)
    proj.updated_at = None
    proj.owner = MagicMock()
    proj.owner.id = owner_id
    proj.owner.username = "test-user"
    proj.owner.email = f"{owner_id}@example.com"
    proj.owner.full_name = "Test User"
    proj.owner.avatar_url = None
    proj.owner.role = "member"
    return proj


def _scalars_all_result(objects):
    """Build a mock SQLAlchemy result that returns a list via scalars().all()."""
    result = MagicMock()
    scalars = MagicMock()
    scalars.all.return_value = objects
    result.scalars.return_value = scalars
    return result


def _rows_result(rows):
    result = MagicMock()
    result.all.return_value = rows
    return result


def _mock_db_for_create():
    """Build a db mock suitable for create_project (add, commit, refresh)."""
    db = AsyncMock()
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def fake_refresh(obj, **kwargs):
        obj.id = "new-proj-001"
        obj.created_at = datetime.now(UTC)
        obj.is_active = True

    db.refresh = AsyncMock(side_effect=fake_refresh)
    return db


# ===================================================================
# create_project
# ===================================================================


class TestCreateProject:
    def test_project_name_is_trimmed_and_limited_to_100_characters(self):
        assert (
            ProjectCreate(name="  Trimmed project  ", source_type="zip").name == "Trimmed project"
        )

        with pytest.raises(ValidationError):
            ProjectCreate(name="x" * 101, source_type="zip")

    @pytest.mark.asyncio
    async def test_create_repository_project(self, public_git_dns):
        """Create a repository-type project."""
        db = _mock_db_for_create()
        user = _make_user()

        project_in = ProjectCreate(
            name="My Repo Project",
            source_type="repository",
            repository_url="https://github.com/org/repo",
            repository_type="github",
            description="Test repo project",
            default_branch="main",
            programming_languages=["python"],
        )

        result = await create_project(db=db, project_in=project_in, current_user=user)

        db.add.assert_called_once()
        db.commit.assert_called_once()
        # The returned object should have been refreshed
        assert result.id == "new-proj-001"

    @pytest.mark.asyncio
    @pytest.mark.parametrize("repository_url", [None, "", "   "])
    async def test_create_repository_project_requires_repository_url(self, repository_url):
        """Repository projects must include a non-empty repository URL."""
        db = _mock_db_for_create()
        user = _make_user()

        project_in = ProjectCreate(
            name="Missing Repository",
            source_type="repository",
            repository_url=repository_url,
            repository_type="github",
        )

        with pytest.raises(HTTPException) as exc_info:
            await create_project(db=db, project_in=project_in, current_user=user)

        assert exc_info.value.status_code == 400
        assert exc_info.value.detail == "仓库地址不能为空"
        db.add.assert_not_called()
        db.commit.assert_not_called()

    @pytest.mark.asyncio
    async def test_create_zip_project_ignores_repo_url(self):
        """ZIP-type projects should not store a repository_url."""
        db = _mock_db_for_create()
        user = _make_user()

        project_in = ProjectCreate(
            name="My Zip Project",
            source_type="zip",
            repository_url="https://github.com/org/repo",  # should be ignored
        )

        await create_project(db=db, project_in=project_in, current_user=user)

        db.add.assert_called_once()
        # Inspect the object passed to db.add
        added_obj = db.add.call_args[0][0]
        assert added_obj.repository_url is None
        assert added_obj.source_type == "zip"


# ===================================================================
# read_projects
# ===================================================================


@pytest.fixture
async def projects_client(monkeypatch):
    from app.main import app

    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(
                Base.metadata.create_all,
                tables=[
                    User.__table__,
                    Project.__table__,
                    AgentTask.__table__,
                    ProjectMember.__table__,
                    UserConfig.__table__,
                ],
            )
        async with async_sessionmaker(engine, expire_on_commit=False)() as db:
            owner = User(
                id=USER_ID,
                username="owner-login",
                email="owner@example.org",
                full_name="Owner Person",
                hashed_password="unused",
            )
            other = User(
                id=OTHER_USER_ID,
                username="hidden-other",
                email="other@example.org",
                full_name="Hidden Creator",
                hashed_password="unused",
            )
            newest = datetime(2026, 1, 1, tzinfo=UTC)
            projects = [
                Project(
                    name=f"Project {i:03}",
                    owner_id=owner.id,
                    source_type="repository" if i % 2 else "zip",
                    created_at=newest - timedelta(minutes=i),
                )
                for i in range(1, 107)
            ]
            target = projects[104]
            target.description = r"75% of Team_A\Notes"
            target.repository_url = "https://example.org/LegacyMirror"
            db.add_all(
                [
                    owner,
                    other,
                    *projects,
                    Project(name=target.name, owner_id=owner.id, is_active=False),
                    Project(name=target.name, owner_id=other.id),
                ]
            )
            await db.flush()
            db.add_all(
                [
                    AgentTask(
                        project_id=projects[0].id,
                        created_by=owner.id,
                        findings_count=4,
                        status="completed",
                        quality_score=80.0,
                        engine_version="v2",
                    ),
                    AgentTask(
                        project_id=projects[0].id,
                        created_by=owner.id,
                        findings_count=2,
                        status="pending",
                        quality_score=40.0,
                        engine_version="v2",
                    ),
                    AgentTask(
                        project_id=projects[2].id,
                        created_by=owner.id,
                        findings_count=9,
                        status="completed",
                        quality_score=60.0,
                        engine_version="v2",
                    ),
                ]
            )
            await db.commit()
            monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
            monkeypatch.setitem(app.dependency_overrides, deps.get_current_user, lambda: owner)
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client:
                yield client
    finally:
        await engine.dispose()


async def test_http_enforces_project_name_length_on_create_and_update(projects_client):
    existing = (await projects_client.get(PROJECTS_URL, params={"limit": 1})).json()[0]
    overlong_name = "x" * 101

    created = await projects_client.post(
        PROJECTS_URL,
        json={"name": overlong_name, "source_type": "zip"},
    )
    assert created.status_code == 422

    updated = await projects_client.put(
        f"{PROJECTS_URL}{existing['id']}",
        json={"name": overlong_name},
    )
    assert updated.status_code == 422

    accepted = await projects_client.post(
        PROJECTS_URL,
        json={"name": f"  {'x' * 100}  ", "source_type": "zip"},
    )
    assert accepted.status_code == 200
    assert accepted.json()["name"] == "x" * 100


async def test_bitbucket_project_branch_and_file_routes(
    projects_client, public_git_dns, monkeypatch
):
    def respond(request):
        assert request.url.host == "api.bitbucket.org"
        assert request.headers["authorization"] == "Bearer personal-token"
        if request.url.path == "/2.0/repositories/ws/repo/refs/branches":
            return httpx.Response(200, json={"values": [{"name": "main"}, {"name": "dev"}]})
        assert request.url.path == "/2.0/repositories/ws/repo/src/main/"
        return httpx.Response(
            200,
            json={
                "values": [
                    {"type": "commit_file", "path": "app.py"},
                    {"type": "commit_file", "path": "skip/test.py"},
                ]
            },
        )

    monkeypatch.setattr(
        git_transport, "GitHTTPTransport", lambda **kw: httpx.MockTransport(respond)
    )
    saved = await projects_client.put(
        "/api/v1/config/me", json={"otherConfig": {"bitbucketToken": "personal-token"}}
    )
    assert saved.status_code == 200
    project = await projects_client.post(
        PROJECTS_URL,
        json={
            "name": "Bitbucket repo",
            "repository_type": "bitbucket",
            "repository_url": "https://bitbucket.org/ws/repo",
            "default_branch": "dev",
        },
    )
    assert project.status_code == 200
    url = PROJECTS_URL + project.json()["id"]
    branches = await projects_client.get(url + "/branches")
    assert branches.status_code == 200
    assert branches.json() == {"branches": ["dev", "main"], "default_branch": "dev"}
    files = await projects_client.get(
        url + "/files", params={"branch": "main", "exclude_patterns": '["skip/"]'}
    )
    assert files.status_code == 200
    assert files.json() == [{"path": "app.py", "size": 0}]


class TestReadProjects:
    async def test_http_aggregates_task_issue_and_quality_stats_per_project(self, projects_client):
        result = await projects_client.get(PROJECTS_URL, params={"limit": 4})

        assert result.status_code == 200
        projects = {project["name"]: project for project in result.json()}
        assert (projects["Project 001"]["task_count"], projects["Project 001"]["issue_count"]) == (
            2,
            6,
        )
        assert (projects["Project 002"]["task_count"], projects["Project 002"]["issue_count"]) == (
            0,
            0,
        )
        assert (projects["Project 003"]["task_count"], projects["Project 003"]["issue_count"]) == (
            1,
            9,
        )
        assert (projects["Project 004"]["task_count"], projects["Project 004"]["issue_count"]) == (
            0,
            0,
        )
        assert projects["Project 001"]["avg_quality_score"] == 80.0
        assert projects["Project 002"]["avg_quality_score"] == 0.0
        assert projects["Project 003"]["avg_quality_score"] == 60.0
        assert projects["Project 004"]["avg_quality_score"] == 0.0

    async def test_http_pages_past_100_and_cors_count(self, projects_client):
        first = await projects_client.get(PROJECTS_URL, headers={"Origin": "http://frontend.test"})
        assert first.status_code == 200
        assert first.headers["X-Total-Count"] == "106"
        assert "x-total-count" in first.headers["Access-Control-Expose-Headers"].lower()
        assert [p["name"] for p in first.json()] == [f"Project {i:03}" for i in range(1, 101)]

        page = await projects_client.get(PROJECTS_URL, params={"skip": 100, "limit": 5})
        assert page.headers["X-Total-Count"] == "106"
        assert [p["name"] for p in page.json()] == [f"Project {i}" for i in range(101, 106)]

        empty = await projects_client.get(PROJECTS_URL, params={"skip": 106})
        assert empty.headers["X-Total-Count"] == "106"
        assert empty.json() == []
        for params in ({"skip": -1}, {"limit": 0}, {"limit": 501}):
            assert (await projects_client.get(PROJECTS_URL, params=params)).status_code == 422

    async def test_http_literal_search_across_project_fields(self, projects_client):
        for search in ("  pROJECT 105 ", "TEAM", "legacymirror", "%", "_", "\\"):
            result = await projects_client.get(PROJECTS_URL, params={"search": search})
            assert result.headers["X-Total-Count"] == "1", search
            assert [p["name"] for p in result.json()] == ["Project 105"], search

        deleted = await projects_client.get(
            PROJECTS_URL, params={"search": "Project 105", "include_deleted": True}
        )
        assert deleted.headers["X-Total-Count"] == "2"
        assert {p["is_active"] for p in deleted.json()} == {False, True}
        assert all(p["owner_id"] == USER_ID for p in deleted.json())

    async def test_http_search_by_project_creator_username_and_name(self, projects_client):
        for search in ("  OWNER-LOGIN ", "owner person"):
            result = await projects_client.get(
                PROJECTS_URL, params={"search": search, "source_type": "zip"}
            )
            assert result.headers["X-Total-Count"] == "53", search
            assert all(project["source_type"] == "zip" for project in result.json())
            assert all(
                project["owner"]["username"] == "owner-login"
                and project["owner"]["full_name"] == "Owner Person"
                for project in result.json()
            )

        hidden = await projects_client.get(PROJECTS_URL, params={"search": "hidden-other"})
        assert hidden.headers["X-Total-Count"] == "0"
        assert hidden.json() == []

    async def test_http_source_filters_share_the_search_and_count(self, projects_client):
        for source in ("repository", "zip"):
            result = await projects_client.get(
                PROJECTS_URL, params={"source_type": source, "search": "  ", "limit": 2}
            )
            assert result.headers["X-Total-Count"] == "53"
            assert [p["source_type"] for p in result.json()] == [source, source]

        result = await projects_client.get(
            PROJECTS_URL, params={"source_type": "zip", "search": "Project 105"}
        )
        assert result.headers["X-Total-Count"] == "0"
        assert result.json() == []

    @pytest.mark.asyncio
    async def test_list_projects_returns_active_only(self):
        """By default, only active (non-deleted) projects are returned."""
        db = AsyncMock()
        proj1 = _make_project(project_id="p1", is_active=True)
        db.execute.side_effect = [
            _scalars_all_result([proj1]),
            _rows_result([("p1", 2, 6, 87.5)]),
        ]

        user = _make_user()
        result = await read_projects(db=db, current_user=user)

        assert len(result) == 1
        assert result[0].id == "p1"
        assert result[0].task_count == 2
        assert result[0].issue_count == 6
        assert result[0].avg_quality_score == 87.5
        assert db.execute.await_count == 2

    @pytest.mark.asyncio
    async def test_list_projects_includes_deleted(self):
        """When include_deleted=True, all projects are returned."""
        db = AsyncMock()
        proj1 = _make_project(project_id="p1", is_active=True)
        proj2 = _make_project(project_id="p2", is_active=False)
        db.execute.side_effect = [
            _scalars_all_result([proj1, proj2]),
            _rows_result([("p1", 1, 3, 90.0)]),
        ]

        user = _make_user()
        result = await read_projects(include_deleted=True, db=db, current_user=user)

        assert len(result) == 2
        assert (result[0].task_count, result[0].issue_count) == (1, 3)
        assert (result[1].task_count, result[1].issue_count) == (0, 0)
        assert (result[0].avg_quality_score, result[1].avg_quality_score) == (90.0, 0.0)

    @pytest.mark.asyncio
    async def test_list_projects_empty(self):
        """Returns empty list when user has no projects."""
        db = AsyncMock()
        db.execute.return_value = _scalars_all_result([])

        user = _make_user()
        result = await read_projects(db=db, current_user=user)

        assert result == []


# ===================================================================
# read_project
# ===================================================================


class TestReadProject:
    @pytest.mark.asyncio
    async def test_read_project_success(self):
        """Returns project when it exists and belongs to current user."""
        proj = _make_project()
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        result = await read_project(id="proj-001", db=db, current_user=user)

        assert result.id == "proj-001"

    @pytest.mark.asyncio
    async def test_read_project_not_found(self):
        """Raises 404 when project does not exist."""
        db = AsyncMock()
        db.get.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await read_project(id="nonexistent", db=db, current_user=user)
        assert exc_info.value.status_code == 404
        assert "项目不存在" in exc_info.value.detail

    @pytest.mark.asyncio
    async def test_read_project_wrong_owner_forbidden(self):
        """Raises 403 when project belongs to another user."""
        proj = _make_project(owner_id=OTHER_USER_ID)
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await read_project(id="proj-001", db=db, current_user=user)
        assert exc_info.value.status_code == 403


# ===================================================================
# update_project
# ===================================================================


class TestUpdateProject:
    def test_update_name_is_trimmed_and_limited_to_100_characters(self):
        assert ProjectUpdate(name="  Updated Name  ").name == "Updated Name"

        with pytest.raises(ValidationError):
            ProjectUpdate(name="x" * 101)

    @pytest.mark.asyncio
    async def test_update_project_name(self):
        """Successfully update a project's name."""
        proj = _make_project()
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        update = ProjectUpdate(name="Updated Name")
        await update_project(id="proj-001", project_in=update, db=db, current_user=user)

        assert proj.name == "Updated Name"
        db.commit.assert_called_once()

    @pytest.mark.asyncio
    async def test_update_project_rejects_null_name(self):
        proj = _make_project()
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await update_project(
                id="proj-001",
                project_in=ProjectUpdate(name=None),
                db=db,
                current_user=user,
            )

        assert exc_info.value.status_code == 400
        assert exc_info.value.detail == "项目名称不能为空"
        db.commit.assert_not_called()

    @pytest.mark.asyncio
    async def test_update_repository_project_rejects_empty_url(self):
        """A repository project cannot be saved without a repository URL."""
        proj = _make_project()
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await update_project(
                id="proj-001",
                project_in=ProjectUpdate(repository_url=None),
                db=db,
                current_user=user,
            )

        assert exc_info.value.status_code == 400
        assert exc_info.value.detail == "仓库地址不能为空"
        db.commit.assert_not_called()

    @pytest.mark.asyncio
    async def test_update_project_not_found(self):
        """Raises 404 when project does not exist."""
        db = AsyncMock()
        db.get.return_value = None

        user = _make_user()
        update = ProjectUpdate(name="New Name")
        with pytest.raises(HTTPException) as exc_info:
            await update_project(id="nonexistent", project_in=update, db=db, current_user=user)
        assert exc_info.value.status_code == 404

    @pytest.mark.asyncio
    async def test_update_project_wrong_owner_forbidden(self):
        """Raises 403 when updating another user's project."""
        proj = _make_project(owner_id=OTHER_USER_ID)
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        update = ProjectUpdate(name="Hacked")
        with pytest.raises(HTTPException) as exc_info:
            await update_project(id="proj-001", project_in=update, db=db, current_user=user)
        assert exc_info.value.status_code == 403

    @pytest.mark.asyncio
    async def test_update_project_programming_languages_serializes(self):
        """Programming languages list is serialized to JSON on update."""
        proj = _make_project()
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        update = ProjectUpdate(programming_languages=["python", "javascript"])
        await update_project(id="proj-001", project_in=update, db=db, current_user=user)

        assert proj.programming_languages == json.dumps(["python", "javascript"])


# ===================================================================
# delete_project (soft delete)
# ===================================================================


class TestDeleteProject:
    @pytest.mark.asyncio
    async def test_soft_delete_success(self):
        """Soft-deletes a project by setting is_active=False."""
        proj = _make_project(is_active=True)
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        result = await delete_project(id="proj-001", db=db, current_user=user)

        assert proj.is_active is False
        assert result["message"] == "项目已删除"
        db.commit.assert_called_once()

    @pytest.mark.asyncio
    async def test_soft_delete_not_found(self):
        """Raises 404 when project does not exist."""
        db = AsyncMock()
        db.get.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await delete_project(id="nonexistent", db=db, current_user=user)
        assert exc_info.value.status_code == 404

    @pytest.mark.asyncio
    async def test_soft_delete_wrong_owner_forbidden(self):
        """Raises 403 when deleting another user's project."""
        proj = _make_project(owner_id=OTHER_USER_ID)
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await delete_project(id="proj-001", db=db, current_user=user)
        assert exc_info.value.status_code == 403


# ===================================================================
# restore_project
# ===================================================================


class TestRestoreProject:
    @pytest.mark.asyncio
    async def test_restore_success(self):
        """Restores a soft-deleted project."""
        proj = _make_project(is_active=False)
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        result = await restore_project(id="proj-001", db=db, current_user=user)

        assert proj.is_active is True
        assert result["message"] == "项目已恢复"

    @pytest.mark.asyncio
    async def test_restore_not_found(self):
        """Raises 404 when project does not exist."""
        db = AsyncMock()
        db.get.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await restore_project(id="nonexistent", db=db, current_user=user)
        assert exc_info.value.status_code == 404

    @pytest.mark.asyncio
    async def test_restore_wrong_owner_forbidden(self):
        """Raises 403 when restoring another user's project."""
        proj = _make_project(owner_id=OTHER_USER_ID)
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await restore_project(id="proj-001", db=db, current_user=user)
        assert exc_info.value.status_code == 403


# ===================================================================
# permanently_delete_project
# ===================================================================


class TestPermanentlyDeleteProject:
    @pytest.mark.asyncio
    async def test_permanent_delete_success(self):
        """Permanently deletes a repository project."""
        proj = _make_project()
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        result = await permanently_delete_project(id="proj-001", db=db, current_user=user)

        assert result["message"] == "项目已永久删除"
        db.delete.assert_called_once_with(proj)
        db.commit.assert_called_once()

    @pytest.mark.asyncio
    async def test_permanent_delete_zip_cleans_files(self):
        """ZIP projects have their zip files cleaned up on permanent delete."""
        proj = _make_project(source_type="zip")
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        with patch(
            "app.api.v1.endpoints.projects.delete_project_zip", new_callable=AsyncMock
        ) as mock_del_zip:
            result = await permanently_delete_project(id="proj-001", db=db, current_user=user)

        mock_del_zip.assert_called_once_with("proj-001")
        assert result["message"] == "项目已永久删除"

    @pytest.mark.asyncio
    async def test_permanent_delete_not_found(self):
        """Raises 404 when project does not exist."""
        db = AsyncMock()
        db.get.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await permanently_delete_project(id="nonexistent", db=db, current_user=user)
        assert exc_info.value.status_code == 404

    @pytest.mark.asyncio
    async def test_permanent_delete_wrong_owner_forbidden(self):
        """Raises 403 when permanently deleting another user's project."""
        proj = _make_project(owner_id=OTHER_USER_ID)
        db = AsyncMock()
        db.get.return_value = proj
        db.scalar.return_value = None

        user = _make_user()
        with pytest.raises(HTTPException) as exc_info:
            await permanently_delete_project(id="proj-001", db=db, current_user=user)
        assert exc_info.value.status_code == 403
