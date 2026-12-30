# DeepAudit-Max v5.0.0 Agent 部署验收清单

## 基础服务与密钥

- [ ] PostgreSQL 15 和 Redis 7 的健康检查通过。生产部署用 `docker compose -f docker-compose.prod.yml ps -a` 查看服务，南京大学镜像版替换为相应清单。
- [ ] `db-migrate` 以状态 0 退出，`backend`（API）和 `worker` 健康检查通过。API `/health/ready` 返回 200，`worker` 心跳文件持续更新；`backend` 设置 `RUN_MIGRATIONS=false`，迁移只执行一次。
- [ ] 后端与迁移服务读取同一个持久化 `SECRET_KEY`。升级前已备份数据库与上传卷，并核对旧密钥。
- [ ] 首次登录可使用内置默认管理员 `admin` / `Admin@12345678`（未配置 `BOOTSTRAP_ADMIN_EMAIL`、`BOOTSTRAP_ADMIN_PASSWORD` 且无可用管理员时自动创建），或使用这两个变量配置的账户；首次登录后已修改默认密码。已有部署验证原管理员可以登录。
- [ ] 后端与 Worker 可以访问 Docker 守护进程。该主机有 `deepaudit/sandbox-base:latest` 和任务所需的语言扩展。对于深度模式，已检查 Joern 或有授权的 CodeQL bundle。[镜像与工具检查](SECURITY_TOOLS_SETUP.md)
- [ ] 当前基线为 1 个 API + 1 个 Worker 容器，按 `WORKER_CONCURRENCY`（默认 2）调整单机任务并发，并通过 `WORKER_INTERACTIVE_CONCURRENCY`（默认 1）保留即时分析交互槽位；管理员可通过 `GET /api/v1/admin/runtime/queue` 核对队列深度与租约状态；在共享限流/白名单改造前不启用 API 多副本。生产清单以 `TASK_EXECUTION_MODE=queue` 启动 API 和 Worker；`backend_uploads` 卷同时挂载到两个容器。浏览器与 API 同源访问（经前端 nginx `/api/`），`CORS_ALLOWED_ORIGINS` 保持默认空或仅包含明确的外部来源。

## 模型、代理与缓存

- [ ] 在「系统配置」验证模型连接。模型 ID、基础 URL、凭据和工具调用能力对应同一路由。OpenRouter 源码部署使用 `OPENROUTER_API_KEY` 或 `LLM_API_KEY`，生产清单可直接传入后者。
- [ ] 经过实际使用的反向代理检查首页与 SPA 路由，例如对 `/index.html` 和 `/agent-audit` 运行 `curl -I`。两者均返回 `Cache-Control: no-cache, no-store, must-revalidate`，带哈希的静态 JS/CSS 有长期缓存。
- [ ] 执行流能持续显示新事件，刷新浏览器后可补读先前记录。代理对 `/api/` 关闭缓冲和缓存。[部署指南](DEPLOYMENT.md)

## 验证任务与检查点恢复

1. 使用一个有权审查的小项目创建标准引擎任务。观察 Baseline，核对预期工具已执行或记录了明确的跳过原因。
2. 等到至少一个切片完成、另有切片待处理时，停止这次验收任务。通过 `GET /api/v1/agent-tasks/{id}/checkpoints` 或工作台确认已有可恢复进度。
3. 在 API 或多 Worker 下确认取消/断点续跑可跨容器生效：停止该任务后 Worker 收到取消广播，任务状态可续跑；SSE 流可按 `after_sequence` 从历史回放继续接收。核对任务 ID、已完成的切片和之前的发现，观察剩余工作继续推进。旧尝试被成功重跑取代时，执行树显示「已重跑」。活跃耗时排除两次执行之间的等待。
4. 核对最终切片完成数、信号分诊数和费用统计。打开工作台的 Markdown / JSON / HTML 导出，并用已授权请求下载 `report?format=pdf`，确认 PDF 可读取。[用户操作指南](AGENT_AUDIT.md)
