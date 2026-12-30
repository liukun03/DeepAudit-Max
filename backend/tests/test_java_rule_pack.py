from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
RULE_DIR = REPO_ROOT / "docker/sandbox/rules/semgrep/java/deepaudit"

EXPECTED_RULES = {
    "deepaudit-java-fastjson-untrusted-parse",
    "deepaudit-java-freemarker-untrusted-template",
    "deepaudit-java-jdbc-hardcoded-credentials",
    "deepaudit-java-log4j-user-input-log",
    "deepaudit-java-multipart-original-filename-path",
    "deepaudit-java-mybatis-annotation-dollar",
    "deepaudit-java-mybatis-xml-dollar",
    "deepaudit-java-oxm-unmarshaller-untrusted-source",
    "deepaudit-java-sensitive-header-console",
    "deepaudit-java-session-untrusted-attribute-name",
    "deepaudit-java-session-untrusted-value",
    "deepaudit-java-shiro-hardcoded-key",
    "deepaudit-java-spring-controller-user-view",
    "deepaudit-java-spring-modelandview-tainted-view",
    "deepaudit-java-system-setproperty-untrusted-value",
    "deepaudit-java-untrusted-file-delete",
    "deepaudit-java-velocity-untrusted-template",
    "deepaudit-java-weak-rsa-keyspec",
    "deepaudit-java-xstream-unsafe-fromxml",
}


def _load_rules() -> list[tuple[Path, dict]]:
    loaded: list[tuple[Path, dict]] = []
    for path in sorted(RULE_DIR.glob("*.yaml")):
        document = yaml.safe_load(path.read_text(encoding="utf-8"))
        assert isinstance(document, dict), path
        rules = document.get("rules")
        assert isinstance(rules, list) and len(rules) == 1, path
        loaded.append((path, rules[0]))
    return loaded


def test_java_rule_pack_has_expected_valid_rules() -> None:
    loaded = _load_rules()
    assert len(loaded) == len(EXPECTED_RULES)
    assert {rule["id"] for _, rule in loaded} == EXPECTED_RULES

    for path, rule in loaded:
        assert path.read_text(encoding="utf-8").startswith("# Adapted from the SSA.to")
        assert rule["severity"] in {"ERROR", "WARNING"}, path
        assert set(rule["languages"]) <= {"java", "generic"}, path
        assert rule["message"].strip(), path

        metadata = rule["metadata"]
        assert metadata["category"] == "security", path
        assert metadata["technology"], path
        assert metadata["confidence"] in {"LOW", "MEDIUM", "HIGH"}, path
        assert metadata["cwe"], path
        assert all(cwe.startswith("CWE-") for cwe in metadata["cwe"]), path


def test_java_rule_pack_is_bundled_in_base_and_inherited_by_jvm_go() -> None:
    base_dockerfile = (REPO_ROOT / "docker/sandbox/Dockerfile.base").read_text(encoding="utf-8")
    assert "COPY rules/semgrep/ /opt/rules/semgrep/" in base_dockerfile
    assert "/opt/rules/semgrep/java/deepaudit" in base_dockerfile
    assert "deepaudit-java-mybatis-annotation-dollar" in base_dockerfile

    jvm_go_dockerfile = (REPO_ROOT / "docker/sandbox/Dockerfile.jvm-go").read_text(encoding="utf-8")
    assert "ARG BASE_IMAGE=deepaudit/sandbox-base:latest" in jvm_go_dockerfile
    assert "FROM ${BASE_IMAGE}" in jvm_go_dockerfile
