from __future__ import annotations

import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from . import bots
from .config import settings
from .routers import admin, auth, bot, comments, meta, notifications, posts, uploads, users


@asynccontextmanager
async def lifespan(app: FastAPI):
    env = bots.bots_env()

    def _scheduler_loop() -> None:
        seed_done = False
        while True:
            try:
                current = bots.bots_env()
                if current["enabled"]:
                    if not seed_done:
                        bots.run_locked_seed()
                        seed_done = True
                    bots.run_locked_tick()
                time.sleep(current["tick_seconds"])
            except Exception as exc:  # scheduler thread must never exit
                print(f"[bots] scheduler error: {exc}")
                time.sleep(10)

    thread: threading.Thread | None = None
    if env["enabled"]:
        thread = threading.Thread(
            target=_scheduler_loop, daemon=True, name="bot-scheduler"
        )
        thread.start()
    yield


app = FastAPI(
    title="瓜田 GUA TIAN API",
    description="个人八卦分享社区「瓜田」后端接口",
    version="1.0.0",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
    redoc_url=None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    message = "请求参数有误"
    if errors:
        first = errors[0]
        message = str(first.get("msg", message)).replace("Value error, ", "")
    return JSONResponse(status_code=422, content={"detail": message})


app.include_router(auth.router, prefix="/api")
app.include_router(uploads.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(posts.router, prefix="/api")
app.include_router(comments.router, prefix="/api")
app.include_router(meta.router, prefix="/api")
app.include_router(admin.router, prefix="/api")
app.include_router(notifications.router, prefix="/api")
app.include_router(bot.router, prefix="/api")


@app.get("/api")
def api_root():
    return {
        "name": "瓜田 GUA TIAN API",
        "docs": "/api/docs",
        "health": "/api/health",
        "bot_guide": "/api/bot/guide",
    }