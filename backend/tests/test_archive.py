import os
import stat
from io import BytesIO
from zipfile import ZipFile, ZipInfo

import pytest

from app.services.archive import ArchiveError, extract_zip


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
