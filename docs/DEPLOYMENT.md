# DeepAudit-Max v5.0.0 部署指南

> 默认只需要 Docker 和 Docker Compose。普通部署按下面三步完成即可；源码构建、语言沙箱、反向代理、备份和升级等高级内容见 [高级部署与运维指南](DEPLOYMENT_ADVANCED.md)。

## 三步启动

需要已安装 Docker，并启用 Docker Compose v2。

### 1. 获取生产编排文件

```bash
curl -fsSL https://raw.githubusercontent.com/liukun03/DeepAudit-Max/master/docker-compose.prod.yml -o docker-compose.prod.yml
```

### 2. 生成签名密钥并启动

```bash
umask 077
printf 'SECRET_KEY=%s\n' "$(openssl rand -hex 32)" > .env
docker compose -f docker-compose.prod.yml up -d
```

Compose 会自动拉取阿里云 ACR 的 `linux/amd64` 镜像，并启动数据库、Redis、迁移、后端、Worker 和前端。

### 3. 打开系统

浏览器访问：

```text
http://localhost:3000
```

默认管理员：

```text
用户名：admin
密码：Admin@12345678
```

首次登录后请立即修改密码。模型配置可直接在登录后的设置页面完成，不需要提前编辑环境变量。

## 常用命令

```bash
# 查看服务状态
docker compose -f docker-compose.prod.yml ps

# 查看后端和 Worker 日志
docker compose -f docker-compose.prod.yml logs -f backend worker

# 停止服务（保留数据库和上传文件）
docker compose -f docker-compose.prod.yml down

# 启动或更新到编排文件中的镜像版本
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```

> 不要执行 `docker compose down -v`，否则会删除 PostgreSQL、Redis 和上传文件卷。

## 生产环境建议

三步启动已经在 `.env` 中生成了持久化的 `SECRET_KEY`。正式部署时，请在该文件中继续补充自己的管理员账号并关闭公开注册：

```dotenv
BOOTSTRAP_ADMIN_EMAIL=admin@example.com
BOOTSTRAP_ADMIN_PASSWORD=<至少 12 个字符的强密码>
PUBLIC_REGISTRATION_ENABLED=false
```

Compose 会自动读取同目录下的 `.env`。设置完成后再次执行：

```bash
chmod 600 .env
docker compose -f docker-compose.prod.yml up -d
```

忘记管理员密码时，可在服务器执行：

```bash
docker compose -f docker-compose.prod.yml exec backend reset-admin-password --password 'NewAdminPass1'
```

## 更多内容

- [高级部署与运维指南](DEPLOYMENT_ADVANCED.md)：源码部署、镜像说明、语言/深度沙箱、反向代理、升级和备份
- [配置说明](CONFIGURATION.md)：模型、队列、成本、保留期等参数
- [部署验收清单](AGENT_DEPLOYMENT_CHECKLIST.md)：上线前后检查项
- [安全工具与许可](SECURITY_TOOLS_SETUP.md)：沙箱工具和 CodeQL 许可
