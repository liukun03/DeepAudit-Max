from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_gitattributes_enforces_lf_for_all_shell_scripts():
    lines = (ROOT / ".gitattributes").read_text().splitlines()
    assert "*.sh text eol=lf" in lines


def test_dockerfiles_normalize_shell_scripts_for_windows_checkouts():
    backend = (ROOT / "backend/Dockerfile").read_text().splitlines()
    frontend = (ROOT / "frontend/Dockerfile").read_text().splitlines()

    assert any(
        "sed -i" in line
        and "\\r$" in line
        and "/app/docker-entrypoint.sh" in line
        and "/app/reset-admin-password.sh" in line
        for line in backend
    )
    assert any(
        "sed -i" in line and "\\r$" in line and "/docker-entrypoint.sh" in line for line in frontend
    )
