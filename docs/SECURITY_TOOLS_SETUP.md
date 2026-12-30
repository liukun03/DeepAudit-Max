# DeepAudit-Max v5.0.0 安全工具配置

标准引擎在任务专用的断网 Docker 容器中运行扫描器。后端需要能访问 Docker 守护进程。以下命令从仓库根目录运行，所有镜像应构建在后端实际使用的守护进程中。

## 按语言准备工具

| 工具 | 位置 | 在审计中的用途与条件 |
| :--- | :--- | :--- |
| Opengrep | `base` | 默认启用的 SAST 引擎（`SAST_ENGINE=opengrep`），与 Semgrep 规则兼容；默认开启 `interfile` 规则的跨文件 taint 分析（`SAST_INTERFILE=true`，设为 `false` 可关闭）。旧镜像缺少该二进制时会自动回退 Semgrep。 |
| Semgrep | `base` | 与 Opengrep 共用镜像内 `/opt/rules/semgrep` 规则集；可通过 `SAST_ENGINE=semgrep` 回退，或作为旧镜像缺省备份。 |
| Bandit | `base` | 发现 Python 源文件时运行 Python 静态安全检查。 |
| Gitleaks | `base` | 检查工作区中的凭据痕迹，报告中的匹配值会脱敏。 |
| OSV-Scanner | `base` | v2.8.1；对支持的锁文件/清单执行离线依赖漏洞检查。离线漏洞数据库预置于镜像 `/opt/osv-db`（`OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY`），默认包含 `PyPI npm Go Maven crates.io RubyGems Packagist NuGet`，可通过 `--build-arg OSV_DB_ECOSYSTEMS="..."` 调整；数据缺失时会记录跳过原因。 |
| ast-grep、ripgrep | `base` | 分别用于语法结构匹配与文本搜索，供 Agent 导航及核对证据。 |
| Gosec（`gosec`） | `jvm-go` | 分析 Go 源码。此扩展同时提供 Java 和 Go 的语言服务。 |
| Cppcheck、Flawfinder | `base`（所有 profile） | 分析 C/C++；放在基础镜像中保证 Java/Go 与 C/C++ 混合仓库也能获得 C/C++ 扫描，`native` 扩展额外提供 clangd 和 rust-analyzer。 |
| Opengrep C/C++ 规则 | `base` | 从 MIT 许可的 `0xdea/semgrep-rules` 固定 commit（`aa9026a…`）构建 `/opt/rules/semgrep/cpp`，补上游 `semgrep-rules` 缺少 C++ 规则目录的缺口；另排除两条噪声规则（`interesting-api-calls`、`high-entropy-assignment`），许可证随镜像 `/usr/local/share/doc/semgrep-rules/LICENSE-0xdea`。 |
| PHPStan | 通过 `PATH` 检测 | 模块化基础镜像提供 PHP CLI。要启用 PHPStan 检查，需在所选沙箱镜像的 `PATH` 中提供 `phpstan` 可执行文件。 |

DeepAudit 自带 19 条 Java 高风险规则，源码位于 `docker/sandbox/rules/semgrep/java/deepaudit/`。`Dockerfile.base` 会把它们覆盖安装到 `/opt/rules/semgrep/java/deepaudit/`；`jvm-go` 继承 base，因此 Java 任务无需新增引擎或修改扫描路由。更新规则后按顺序重建 `base` 与 `jvm-go`；基线缓存版本变更会自动使旧缓存失效。

```bash
bash docker/sandbox/build.sh base
docker run --rm --network none deepaudit/sandbox-base:latest sh -ec 'semgrep --version && opengrep --version && bandit --version && gitleaks version && osv-scanner --version && ast-grep --version && rg --version && cppcheck --version && flawfinder --version'
```

Java / Kotlin / Go 项目按需执行 `bash docker/sandbox/build.sh jvm-go`。C / C++ / Rust 项目使用 `bash docker/sandbox/build.sh native`。构建时下载依赖与规则，实际任务使用本地镜像。[镜像路由表](DEPLOYMENT_ADVANCED.md#模块化沙箱镜像)、[扫描器实现](../backend/app/services/audit_engine/sast/runner.py)

`jvm-go` 扩展镜像预装 JDK 8、17、21（分别位于 `/opt/jdk/8`、`/opt/jdk/17`、`/opt/jdk/21`）、Maven 3.9.9 和 Gradle 8.10.2，并在 `/opt/java-deps/m2` 预置常用离线 Maven 仓库（Spring Boot 3.4.1 Web/Security/Thymeleaf/JPA/Validation/Actuator/Test starters、MyBatis Spring Boot Starter、JUnit 4/5、TestNG、Mockito、AssertJ、Hamcrest、Lombok、MapStruct、Jackson、Gson、Fastjson、Guava、Commons、Logback/Log4j2、H2、PostgreSQL/MySQL 驱动、MyBatis、Druid、BouncyCastle、OkHttp、HttpClient5 等），并缓存 SpotBugs Maven 插件与 find-sec-bugs 插件。`JAVA_HOME` 默认指向 JDK 17，`mvn`/`gradle`/`java` 等命令会根据项目 `pom.xml`、`build.gradle` 的 Java 版本自动切换到 JDK 8/17/21；Maven 全局配置默认指向该本地仓库并开启离线模式，Gradle 通过 `/opt/java-deps/gradle/init.d/local-repo.gradle` 注入本地仓库并默认离线，同时关闭 Gradle daemon。沙箱内可直接运行 `mvn -o test` 或 `gradle --offline test`，无需网络；`sandbox_exec` 会把命令首个 `./mvnw` / `./gradlew` 自动回退到系统的 `mvn` / `gradle`，避免 wrapper 下载发行版。Java 专用扫描可使用已缓存的 SpotBugs Maven 插件与 find-sec-bugs 插件，例如在项目目录运行 `mvn -o test-compile com.github.spotbugs:spotbugs-maven-plugin:4.8.6.6:spotbugs -Dspotbugs.plugins=/opt/java-deps/m2/com/h3xstream/findsecbugs/findsecbugs-plugin/1.13.0/findsecbugs-plugin-1.13.0.jar`。

## 可选的 Layer B 分析

| 任务引擎 | 准备命令 | 能力与许可 |
| :--- | :--- | :--- |
| `deep_joern` | `bash docker/sandbox/build.sh deep` | Joern 在深度镜像内构建 CPG 并查询跨文件数据流，项目采用 Apache-2.0。[Joern 许可证](https://github.com/joernio/joern/blob/master/LICENSE) |
| `deep_codeql` | `bash docker/sandbox/build.sh deep --with-codeql` | 显式加入 CodeQL CLI 和查询包。CLI 使用单独条款，适用于符合条件的开源项目及学术研究，商业私有仓库需相应授权。[CodeQL CLI 条款](https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md) |

两种深度模式使用同一本地标签 `deepaudit/sandbox-deep:latest`。需要同时使用时，构建带 `--with-codeql` 的版本即可。

## 核对实际覆盖

从有权限的任务读取 `GET /api/v1/agent-tasks/{id}`。响应的 `repo_stats.baseline_sast` 区分 `tools_executed`、`tools_skipped` 和 `errors`。例如，缺少离线数据、没有适用语言或镜像缺少可执行文件时，可在此找到原因。沙箱整体不可用时会有 `skipped_reason`。工作台的 SAST 信号池用于跟踪实际产出的信号及其分诊状态。[Agent 用户指南](AGENT_AUDIT.md)
