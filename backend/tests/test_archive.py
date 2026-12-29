import logging
import os
import stat
import uuid
import zipfile
from io import BytesIO
from zipfile import ZipFile, ZipInfo

import pytest

from app.services.archive import ArchiveError, extract_zip, validate_zip


def _entry(name: str, mode: int) -> ZipInfo:
    entry = ZipInfo(name)
    entry.create_system = 3
    entry.external_attr = mode << 16
    return entry


@pytest.mark.parametrize(
    "mode",
    [
        stat.S_IFLNK | 0o777,
        stat.S_IFIFO | 0o600,
        stat.S_IFCHR | 0o600,
    ],
)
def test_extract_zip_skips_links_and_special_files(tmp_path, mode):
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        archive.writestr("src/app.py", "pass")
        archive.writestr(_entry("src/non_source", mode), "target")

    with ZipFile(data) as archive:
        extract_zip(archive, str(tmp_path))

    assert (tmp_path / "src/app.py").read_text() == "pass"
    assert not os.path.lexists(tmp_path / "src/non_source")


def test_extract_zip_still_rejects_unsafe_path_of_skipped_entry(tmp_path):
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        archive.writestr(_entry("../escape", stat.S_IFLNK | 0o777), "target")

    with ZipFile(data) as archive, pytest.raises(ArchiveError, match="unsafe path"):
        extract_zip(archive, str(tmp_path))

    assert list(tmp_path.iterdir()) == []


def test_archive_skips_ignored_dirs_and_oversized_binaries(tmp_path, monkeypatch):
    from app.core.config import settings
    from app.services import archive

    monkeypatch.setattr(archive, "settings", settings)
    monkeypatch.setattr(settings, "ZIP_MAX_FILE_BYTES", 64)
    data = BytesIO()
    with ZipFile(data, "w", compression=zipfile.ZIP_STORED) as archive:
        archive.writestr("src/app.py", "pass")
        archive.writestr("node_modules/pkg/index.js", "export {}")
        archive.writestr(".git/objects/pack/example.pack", b"binary")
        archive.writestr("__MACOSX/junk", b"junk")
        archive.writestr("vendor/app.jar", b"x" * 128)

    with ZipFile(data) as archive:
        extract_zip(archive, str(tmp_path))

    assert (tmp_path / "src/app.py").read_text() == "pass"
    assert not (tmp_path / "node_modules").exists()
    assert not (tmp_path / ".git").exists()
    assert not (tmp_path / "vendor/app.jar").exists()


def test_archive_reports_exact_file_and_env_var_on_oversized_source_file(tmp_path, monkeypatch):
    from app.core.config import settings
    from app.services import archive

    monkeypatch.setattr(archive, "settings", settings)
    monkeypatch.setattr(settings, "ZIP_MAX_FILE_BYTES", 64)
    data = BytesIO()
    with ZipFile(data, "w", compression=zipfile.ZIP_STORED) as archive:
        archive.writestr("src/large.py", b"x" * 128)

    with (
        ZipFile(data) as archive,
        pytest.raises(ArchiveError, match=r"src/large\.py.*64 B.*ZIP_MAX_FILE_BYTES"),
    ):
        extract_zip(archive, str(tmp_path))
    assert list(tmp_path.iterdir()) == []


def test_archive_compression_ratio_avoids_small_file_false_positives_but_blocks_bombs(
    tmp_path, monkeypatch
):
    from app.core.config import settings
    from app.services import archive

    monkeypatch.setattr(archive, "settings", settings)
    monkeypatch.setattr(settings, "ZIP_MAX_COMPRESSION_RATIO", 10)
    data = BytesIO()
    with ZipFile(data, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("src/small.txt", b"a" * 2048)

    with ZipFile(data) as archive:
        extract_zip(archive, str(tmp_path / "small"))
    assert (tmp_path / "small/src/small.txt").read_text() == "a" * 2048

    bomb = BytesIO()
    with ZipFile(bomb, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("src/bomb.txt", b"a" * (1024 * 1024 + 1))

    with ZipFile(bomb) as archive, pytest.raises(ArchiveError, match="compression ratio"):
        extract_zip(archive, str(tmp_path / "bomb"))


def test_archive_still_enforces_security_checks_inside_ignored_dirs(tmp_path):
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        archive.writestr("src/app.py", "pass")
        archive.writestr("node_modules/../../escape", b"x")

    with ZipFile(data) as archive, pytest.raises(ArchiveError, match="unsafe path"):
        extract_zip(archive, str(tmp_path))
    assert list(tmp_path.iterdir()) == []


def test_validate_zip_logs_special_file_count_and_bounded_preview(caplog):
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        archive.writestr("src/app.py", "pass")
        archive.writestr(_entry("src/link.py", stat.S_IFLNK | 0o777), "/etc/passwd")
        archive.writestr(_entry("src/pipe", stat.S_IFIFO | 0o600), "")

    with ZipFile(data) as archive, caplog.at_level(logging.WARNING, logger="app.services.archive"):
        selected = validate_zip(archive)

    assert [entry.filename for entry in selected] == ["src/app.py"]
    assert "2 symlinks/special files" in caplog.text
    assert "src/link.py" in caplog.text and "src/pipe" in caplog.text


async def test_symlink_only_zip_with_directory_collapses_to_empty_workspace(tmp_path, monkeypatch):
    from app.models.project import Project
    from app.services import zip_storage
    from app.services.audit_engine import workspace_loader

    upload = tmp_path / "links-only.zip"
    with ZipFile(upload, "w") as archive:
        archive.writestr(_entry("one/", 0), b"")
        archive.writestr(_entry("one/link.py", stat.S_IFLNK | 0o777), "/etc/passwd")
        archive.writestr(_entry("two/", 0), b"")
        archive.writestr(_entry("two/pipe", stat.S_IFIFO | 0o600), "")

    monkeypatch.setattr(zip_storage.settings, "ZIP_STORAGE_PATH", str(tmp_path / "stored"))
    project = Project(
        id="links-only-project", name="Links only", owner_id="owner", source_type="zip"
    )
    await zip_storage.save_project_zip(project.id, str(upload), upload.name, project.owner_id)
    task_id = str(uuid.uuid4())
    try:
        with pytest.raises(RuntimeError, match="项目目录为空"):
            await workspace_loader.load_project_workspace(project, task_id)
    finally:
        workspace_loader.cleanup_workspace(task_id)


async def test_zip_file_preview_filters_symlinks_and_special_files(tmp_path, monkeypatch):
    from unittest.mock import AsyncMock

    from app.api.v1.endpoints import projects
    from app.models.project import Project
    from app.models.user import User
    from app.services import zip_storage

    upload = tmp_path / "preview.zip"
    with ZipFile(upload, "w") as archive:
        archive.writestr("src/app.py", "pass")
        archive.writestr(_entry("src/link.py", stat.S_IFLNK | 0o777), "/etc/passwd")
        archive.writestr(_entry("src/pipe", stat.S_IFIFO | 0o600), "")

    owner = User(id="preview-owner", role="member", is_active=True)
    project = Project(id="preview-project", name="Preview", owner_id=owner.id, source_type="zip")
    monkeypatch.setattr(zip_storage.settings, "ZIP_STORAGE_PATH", str(tmp_path / "stored"))
    await zip_storage.save_project_zip(project.id, str(upload), upload.name, owner.id)
    db = AsyncMock()
    db.get.return_value = project

    files = await projects.get_project_files(project.id, db=db, current_user=owner)

    assert files == [{"path": "src/app.py", "size": 4}]
