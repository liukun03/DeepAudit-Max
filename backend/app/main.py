import logging
import os
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, or_, select, text, update

from app.api.v1.api import api_router
from app.core.config import cors_allowed_origins, is_queue_execution_mode, settings
from app.db.init_db import init_db
from app.db.session import AsyncSessionLocal
from app.models.agent_task import AgentTask, AnalysisMode
from app.services.audit_engine.persistence import (
    _running_asyncio_tasks,
    get_task_bus,
    worker_presence,
)
from app.services.instant_analysis import (
    instant_analysis_queue,
    recover_interrupted_instant_analyses,
)
from app.services.log_center import LogCenterMiddleware
from app.services.system_settings import (
    load_runtime_log_settings,
    load_runtime_model_allowed_endpoints,
)

# 配置日志
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# 禁用 uvicorn access log 和 LiteLLM INFO 日志
logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
logging.getLogger("LiteLLM").setLevel(logging.WARNING)
logging.getLogger("litellm").setLevel(logging.WARNING)


async def check_agent_services():
    """检查 Agent 必须服务的可用性"""
    issues = []

    # 检查 Docker/沙箱服务
    try:
        import docker

        client = docker.from_env()
        client.ping()
        logger.info("  - Docker 服务可用")
    except ImportError:
        issues.append("Docker Python 库未安装 (pip install docker)")
    except Exception as e:
        issues.append(f"Docker 服务不可用: {e}")

    # 检查 Redis 连接（可选警告）
    try:
        import os

        import redis

        redis_url = settings.REDIS_URL or os.environ.get("REDIS_URL", "redis://localhost:6379/0")
        r = redis.from_url(
            redis_url, password=settings.REDIS_PASSWORD or os.environ.get("REDIS_PASSWORD") or None
        )
        r.ping()
        logger.info("  - Redis 服务可用")
    except ImportError:
        logger.warning("  - Redis Python 库未安装，部分功能可能受限")
    except Exception as e:
        logger.warning(f"  - Redis 服务连接失败: {e}")

    return issues


async def recover_interrupted_v2_tasks(db, *, first_worker=True):
    now = datetime.now(UTC)
    # BackgroundTasks starts after the create response commits.
    cutoff = now - timedelta(minutes=5)
    live = {}

    async def owner_alive(plan):
        owner = plan.get("worker_instance")
        if type(owner) is not int or not 0 <= owner < 2**63:
            return False
        if owner not in live:
            if db.get_bind().dialect.name == "postgresql":
                live[owner] = not await db.scalar(select(func.pg_try_advisory_xact_lock(owner)))
            else:
                pid = plan.get("worker_pid")
                live[owner] = False
                if type(pid) is int and 0 < pid < 2**31 and pid != os.getpid():
                    try:
                        os.kill(pid, 0)
                    except ProcessLookupError:
                        pass
                    except PermissionError:
                        live[owner] = True
                    else:
                        live[owner] = True
        return live[owner]

    query = select(AgentTask).where(
        AgentTask.engine_version == "v2",
        or_(
            AgentTask.status == "running",
            (AgentTask.status == "pending") & (AgentTask.created_at < cutoff),
        ),
    )
    for task in await db.scalars(query.with_for_update(skip_locked=True)):
        match = [AgentTask.id == task.id, AgentTask.status == task.status]
        values = {"status": "failed", "completed_at": now}
        worker = _running_asyncio_tasks.get(task.id)
        plan = task.audit_plan or {}
        if (worker and not worker.done()) or get_task_bus(task.id) or await owner_alive(plan):
            continue
        match.append(AgentTask.audit_plan["run_id"].as_string() == plan.get("run_id"))
        values["error_message"] = (
            "服务重启导致扫描中断，请重新扫描任务"
            if task.analysis_mode == AnalysisMode.FILE_SCAN
            else "服务重启导致任务中断，可点击断点续跑从最近检查点恢复"
        )
        await db.execute(update(AgentTask).where(*match).values(**values))
    await db.commit()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    应用生命周期管理
    启动时检查旧版演示凭据并初始化系统模板
    """
    logger.info("DEEPAUDIT 后端服务启动中...")

    # 先完成凭据升级，再开始接受请求。
    async with AsyncSessionLocal() as db, worker_presence(db) as first_worker:
        await init_db(db)
        await load_runtime_model_allowed_endpoints(db)
        await load_runtime_log_settings(db)
        if is_queue_execution_mode():
            logger.info("任务执行模式: queue（由 Worker 进程负责恢复与执行）")
        else:
            await recover_interrupted_v2_tasks(db, first_worker=first_worker)
            if first_worker:
                await recover_interrupted_instant_analyses(db)
        await _log_startup_services()
        try:
            yield
        finally:
            await instant_analysis_queue.shutdown()

    logger.info("DEEPAUDIT 后端服务已关闭")


async def _log_startup_services():
    # 检查 Agent 服务
    logger.info("检查 Agent 核心服务...")
    issues = await check_agent_services()
    if issues:
        logger.warning("=" * 50)
        logger.warning("Agent 服务检查发现问题:")
        for issue in issues:
            logger.warning(f"  - {issue}")
        logger.warning("部分功能可能不可用，请检查配置")
        logger.warning("=" * 50)
    else:
        logger.info("  - Agent 核心服务检查通过")

    logger.info("=" * 50)
    logger.info("DEEPAUDIT 后端服务已启动")
    logger.info("API 文档: http://localhost:8000/docs")
    logger.info("=" * 50)


app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    lifespan=lifespan,
)

# CORS is disabled by default: Vite (dev) and nginx (prod) proxy /api on the same origin.
# Configure CORS_ALLOWED_ORIGINS explicitly for separate-origin deployments. Bearer tokens
# do not require credentialed CORS.
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_allowed_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "X-Total-Count",
        "X-Analyzing-Count",
        "X-Queued-Count",
        "Content-Disposition",
    ],
)
app.add_middleware(LogCenterMiddleware)

app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/health")
async def health_check():
    return {"status": "ok"}


@app.get("/health/ready")
async def readiness_check():
    try:
        async with AsyncSessionLocal() as db:
            await db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(status_code=503, detail="数据库不可用") from exc
    return {"status": "ready"}


@app.get("/")
async def root():
    return {
        "message": "Welcome to DEEPAUDIT API",
        "docs": "/docs",
    }
