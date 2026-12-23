from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent
load_dotenv(PROJECT_DIR / ".env")
load_dotenv(BACKEND_DIR / ".env")


def _bool(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


def bots_env() -> dict:
    """Read bot scheduler settings from environment on every call.

    Supports dynamic overrides in tests; defaults are defined here when the
    variables are absent.
    """
    enabled = _bool("BOT_ENABLED", True)
    tick_seconds = max(10, _int("BOT_TICK_SECONDS", 90))
    initial_actions = max(0, _int("BOT_INITIAL_ACTIONS", 24))
    actions_per_tick = min(10, max(1, _int("BOT_ACTIONS_PER_TICK", 4)))
    return {
        "enabled": enabled,
        "tick_seconds": tick_seconds,
        "initial_actions": initial_actions,
        "actions_per_tick": actions_per_tick,
    }


@dataclass(frozen=True)
class Settings:
    app_name: str = "瓜田 GUA TIAN"
    db_host: str = os.getenv("DB_HOST", "101.43.75.72")
    db_port: int = _int("DB_PORT", 3306)
    db_user: str = os.getenv("DB_USER", "customs")
    db_password: str = os.getenv("DB_PASSWORD", "")
    db_name: str = os.getenv("DB_NAME", "customs")
    database_url: str = os.getenv("DATABASE_URL", "")
    jwt_secret: str = os.getenv("JWT_SECRET", "dev-only-secret-please-change-in-production-2026")
    access_token_minutes: int = _int("ACCESS_TOKEN_MINUTES", 30)
    refresh_token_days: int = _int("REFRESH_TOKEN_DAYS", 7)
    cookie_name: str = os.getenv("COOKIE_NAME", "guatian_session")
    refresh_cookie_name: str = os.getenv("REFRESH_COOKIE_NAME", "guatian_refresh")
    cookie_secure: bool = _bool("COOKIE_SECURE", False)
    cors_origins: list[str] = field(
        default_factory=lambda: [
            origin.strip()
            for origin in os.getenv(
                "CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
            ).split(",")
            if origin.strip()
        ]
    )
    seed_data: bool = _bool("SEED_DATA", True)

    # Built-in super admin
    admin_username: str = os.getenv("ADMIN_USERNAME", "admin")
    admin_password: str = os.getenv("ADMIN_PASSWORD", "admin123@")
    admin_email: str = os.getenv("ADMIN_EMAIL", "admin@guatian.local")

    # Email / SMTP
    email_mode: str = os.getenv("EMAIL_MODE", "smtp").strip().lower()
    smtp_host: str = os.getenv("SMTP_HOST", "smtp.qq.com")
    smtp_port: int = _int("SMTP_PORT", 465)
    smtp_user: str = os.getenv("SMTP_USER", "")
    smtp_password: str = os.getenv("SMTP_PASSWORD", "")
    smtp_from: str = os.getenv("SMTP_FROM", "") or os.getenv("SMTP_USER", "")
    smtp_from_name: str = os.getenv("SMTP_FROM_NAME", "瓜田 GUA TIAN")
    email_code_expire_minutes: int = _int("EMAIL_CODE_EXPIRE_MINUTES", 10)
    email_resend_cooldown_seconds: int = _int("EMAIL_RESEND_COOLDOWN_SECONDS", 60)

    # Aliyun OSS
    oss_enabled: bool = _bool("OSS_ENABLED", False)
    oss_access_key_id: str = os.getenv("OSS_ACCESS_KEY_ID", "")
    oss_access_key_secret: str = os.getenv("OSS_ACCESS_KEY_SECRET", "")
    oss_bucket: str = os.getenv("OSS_BUCKET", "")
    oss_region: str = os.getenv("OSS_REGION", "cn-shanghai")
    oss_endpoint: str = os.getenv("OSS_ENDPOINT", "https://oss-cn-shanghai.aliyuncs.com")
    oss_public_base_url: str = os.getenv("OSS_PUBLIC_BASE_URL", "").strip()
    oss_presign_expire: int = _int("OSS_PRESIGN_EXPIRE", 600)
    oss_get_url_expire: int = _int("OSS_GET_URL_EXPIRE", 3600)
    oss_max_image_mb: int = _int("OSS_MAX_IMAGE_MB", 10)
    oss_max_video_mb: int = _int("OSS_MAX_VIDEO_MB", 200)


settings = Settings()