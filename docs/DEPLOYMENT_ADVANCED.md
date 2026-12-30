# DeepAudit-Max v5.0.0 高级部署与运维指南

> 日常部署请先看 [部署指南](DEPLOYMENT.md)。本文保留完整生产配置、源码部署、沙箱扩展、反向代理和升级说明。

生产 Compose 使用阿里云 ACR 预构建的 **linux/amd64** 镜像，源码 Compose 在本机构建前后端和基础沙箱。两种方式都使用 PostgreSQL 15 和 Redis 7，并会在 API 启动前执行 Alembic 迁移。

## 首次启动前

### 配置签名密钥

运行 `openssl rand -hex 32` 生成部署专用的 `SECRET_KEY`，保存到受保护的配置中。所有后端副本、迁移任务和后续重启都应使用相同值。它用于 JWT 签名和凭据加密。缺失、少于 32 字节或仍使用旧示例值时，后端会拒绝启动。

升级前核对旧后端实际使用的密钥。沿用已有的强密钥。如果必须换钥，先备份并准备重新配置模型、Git 和 SSH 凭据。换钥会使旧会话失效。使用过公开密钥的实例应轮换可能暴露的凭据。

### 初始化管理员

首次启动或升级后没有可用管理员时，未配置 `BOOTSTRAP_ADMIN_EMAIL` 和 `BOOTSTRAP_ADMIN_PASSWORD` 会自动创建内置系统管理员：用户名 `admin`，初始密码 `Admin@12345678`。首次登录后请尽快在个人设置中修改密码。生产环境建议同时配置这两个变量，使用未注册的邮箱和专用强密码（至少 12 个字符且最多 72 个 UTF-8 字节）；只配置其中一项会拒绝启动。已有可用管理员时会保留该账户。升级会停用仍在使用旧默认密码的演示账户，并保留其项目与审计记录。

使用初始化变量创建管理员后，首次登录成功即可移除这两个变量并重新创建后端容器。设置 `PUBLIC_REGISTRATION_ENABLED=false` 可关闭公开注册。

### 忘记管理员密码时重置

后端容器内置 `reset-admin-password` 命令，可在容器内或宿主机 shell 中执行：

```bash
docker compose -f docker-compose.prod.yml exec backend reset-admin-password
# 指定新密码或指定其他管理员用户名
docker compose -f docker-compose.prod.yml exec backend reset-admin-password --password 'NewAdminPass1'
docker compose -f docker-compose.prod.yml exec backend reset-admin-password --username admin --password 'NewAdminPass1'
```

不传 `--password` 时会把目标管理员重置为默认初始密码 `Admin@12345678`；重置后该账户的旧登录会话立即失效。源码运行时可执行 `backend/reset-admin-password.sh` 或 `.venv/bin/python -m app.reset_admin_password`。命令只允许重置系统管理员账号。

## 使用阿里云 ACR 预构建镜像

在运行 Compose 的 shell 中导出以下变量，以及 `LLM_PROVIDER`、`LLM_MODEL` 和 `LLM_API_KEY`。生产清单转发通用模型密钥，使用 OpenRouter 时可将其密钥填入 `LLM_API_KEY`。也可在本地受保护的配置文件保存这些值，调用 Compose 时传入 `--env-file 文件名`。

当前公开发布的 linux/amd64 镜像：

```text
registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-backend:5.0.0
registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-frontend:5.0.0
registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:5.0.0
```

镜像仓库为公开读取，无需登录 ACR 即可拉取。也可以使用 `:latest`，但生产部署建议固定 `5.0.0` 版本。

获取生产清单并启动：

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit-Max/master/docker-compose.prod.yml -o docker-compose.prod.yml
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps -a
```

`docker-compose.prod.cn.yml` 保留为原来的国内部署入口，当前同样使用阿里云 ACR 镜像：

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit-Max/master/docker-compose.prod.cn.yml -o docker-compose.prod.cn.yml
docker compose -f docker-compose.prod.cn.yml up -d
```

当前生产基线为 **1 个 API（`backend`）+ 1 个 Worker（`worker`）** 容器；需要提高任务并发时优先调整 `WORKER_CONCURRENCY`（默认 2），在补齐登录限流/模型白名单共享状态前不要横向扩展 API 副本。`db-migrate` 成功退出后 `backend`（API）和 `worker` 启动；启动时 API 容器设置 `RUN_MIGRATIONS=false`，避免与迁移作业重复执行。浏览器访问 `http://localhost:3000`，API 存活检查为 `http://localhost:8000/health`，就绪检查为 `http://localhost:8000/health/ready`。生产清单通过 `TASK_EXECUTION_MODE=queue` 让 API 只入队、由 `worker` 消费任务；Redis 用于实时事件广播和取消信号，任务队列与租约保存在 PostgreSQL。如启用密码，请向 Redis、后端和 Worker 传入同一 `REDIS_PASSWORD`。

## 从源码部署

```bash
git clone --branch master https://github.com/liukun03/DeepAudit-Max.git
cd DeepAudit-Max
cp backend/env.example backend/.env
```

在 `backend/.env` 中填写密钥、管理员和模型配置，再从仓库根目录启动：

```bash
docker compose up -d --build
docker compose ps -a
docker compose logs --tail=80 backend
```

源码 Compose 在本机构建前后端和 `deepaudit/sandbox-base:latest`。开发用的 `docker-compose.override.yml` 会额外启动 Adminer。仅需本地开发后端时，参见[后端开发指南](../backend/README.md)。前端开发使用 `frontend/` 下的 `pnpm install` 和 `pnpm dev`，默认端口为 5173。

## 模块化沙箱镜像

生产部署默认使用阿里云 ACR 的基础沙箱 `deepaudit-sandbox:5.0.0`。其他语言扩展需要按需拉取，任务不会自动下载镜像。Java/Kotlin/Go 任务至少执行第一条命令：

```bash
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:jvm-go-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:native-5.0.0
docker pull registry.cn-hangzhou.aliyuncs.com/liukun03/deepaudit-sandbox:deep-5.0.0
```

目前发布的沙箱镜像均为 **linux/amd64**，不提供 arm64 变体。使用 Apple Silicon 或其他 arm64 主机运行这些镜像时，需要 Docker Desktop 的 amd64 模拟支持。

`SANDBOX_IMAGE` 设置为 ACR 基础镜像后，后端会先尝试本地构建标签，再尝试与 `SANDBOX_IMAGE` 同仓库、同版本的扩展标签（`<profile>-<tag>`，例如 `jvm-go-5.0.0`）。公开的 `deep` 镜像包含 Joern，不包含 CodeQL。

如需自行构建沙箱镜像：

| 任务模式 / 语言 | 构建命令 | 路由器使用的镜像 |
| :--- | :--- | :--- |
| `standard` 基础 | `bash docker/sandbox/build.sh base` | `deepaudit/sandbox-base:latest` |
| `standard`，Java / Kotlin / Go | `bash docker/sandbox/build.sh jvm-go` | `deepaudit/sandbox-jvm-go:latest` |
| `standard`，C / C++ / Rust | `bash docker/sandbox/build.sh native` | `deepaudit/sandbox-native:latest` |
| `deep_joern`，Joern CPG | `bash docker/sandbox/build.sh deep` | `deepaudit/sandbox-deep:latest` |
| `deep_codeql`，已获许可的 CodeQL | `bash docker/sandbox/build.sh deep --with-codeql` | 同一 `deepaudit/sandbox-deep:latest`，构建时加入 CLI 与查询包 |

构建扩展时脚本会按需补建基础镜像。构建阶段需要下载依赖，任务容器运行时断网。缺少语言扩展会回退到基础镜像并提示原因，缺少基础镜像时只使用可用的源码索引能力。[安全工具与许可](SECURITY_TOOLS_SETUP.md)

## 反向代理、缓存与升级

- **SPA 缓存。** Nginx 对 `/index.html` 及回退到入口页的前端路由发送 `Cache-Control: no-cache, no-store, must-revalidate`。带哈希的 JS/CSS 可长期缓存。额外的网关或 CDN 也需保留这一区别。[Nginx 配置](../frontend/nginx.conf)
- **事件流。** 对 `/api/` 转发到后端，关闭响应缓冲与代理缓存，保留长连接。否则日志可能等到缓冲区填满才显示。
- **升级。** 备份 PostgreSQL 和上传卷，核对持久化密钥。在使用的生产清单上运行 `docker compose -f docker-compose.prod.yml pull` 与 `docker compose -f docker-compose.prod.yml up -d`，国内清单替换为对应文件名。核对迁移服务退出码、API 健康及工作台事件。v3 历史任务继续以只读方式查看。[部署验收清单](AGENT_DEPLOYMENT_CHECKLIST.md)
