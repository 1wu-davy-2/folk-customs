from __future__ import annotations

import hashlib
import secrets

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .constants import (
    BOT_API_KEY_PREFIX,
    SYSTEM_BOT_AVATAR_COLOR,
    SYSTEM_BOT_BIO,
    SYSTEM_BOT_EMAIL,
    SYSTEM_BOT_USERNAME,
)
from .models import BotApiKey, User, utcnow
from .security import hash_password
from .serializers import iso


def find_system_bot_user(db: Session) -> User | None:
    return db.scalars(
        select(User).where(User.role == "bot").order_by(User.id.asc())
    ).first()


def ensure_system_bot_user(db: Session) -> User:
    """幂等创建/修复「系统机器人」账号；所有机器人秘钥发出的帖子都挂在它名下。"""
    user = find_system_bot_user(db)
    if user is not None:
        user.email_verified = True
        user.is_active = True
        if not user.avatar_color:
            user.avatar_color = SYSTEM_BOT_AVATAR_COLOR
        db.flush()
        return user

    email = SYSTEM_BOT_EMAIL
    email_taken = db.scalars(
        select(User).where(func.lower(User.email) == email.lower())
    ).first()
    if email_taken is not None:
        email = f"system-bot+{secrets.token_hex(3)}@guatian.local"

    username = SYSTEM_BOT_USERNAME
    username_taken = db.scalars(
        select(User).where(func.lower(User.username) == username.lower())
    ).first()
    if username_taken is not None:
        username = f"{SYSTEM_BOT_USERNAME}_{secrets.token_hex(2)}"
        while db.scalars(
            select(User).where(func.lower(User.username) == username.lower())
        ).first():
            username = f"{SYSTEM_BOT_USERNAME}_{secrets.token_hex(2)}"

    user = User(
        username=username,
        email=email,
        phone=None,
        # 随机不可知密码：系统机器人只能通过秘钥调用接口，不能走账号登录。
        password_hash=hash_password(secrets.token_urlsafe(32)),
        role="bot",
        email_verified=True,
        is_active=True,
        avatar_color=SYSTEM_BOT_AVATAR_COLOR,
        bio=SYSTEM_BOT_BIO,
    )
    db.add(user)
    db.flush()
    return user


def hash_bot_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def generate_bot_key() -> tuple[str, str, str]:
    """返回 (明文秘钥, 展示前缀, 哈希)。明文只返回一次，库里只存哈希。"""
    raw_key = f"{BOT_API_KEY_PREFIX}{secrets.token_urlsafe(32)}"
    prefix = raw_key[: len(BOT_API_KEY_PREFIX) + 8]
    return raw_key, prefix, hash_bot_key(raw_key)


def find_bot_key_by_raw(db: Session, raw_key: str) -> BotApiKey | None:
    cleaned = (raw_key or "").strip()
    if not cleaned:
        return None
    return db.scalars(
        select(BotApiKey).where(BotApiKey.key_hash == hash_bot_key(cleaned))
    ).first()


def serialize_bot_key(key: BotApiKey, created_by_name: str | None = None) -> dict:
    return {
        "id": key.id,
        "name": key.name,
        "key_prefix": key.key_prefix,
        "created_by": key.created_by,
        "created_by_name": created_by_name,
        "created_at": iso(key.created_at),
        "last_used_at": iso(key.last_used_at),
        "revoked_at": iso(key.revoked_at),
        "is_active": key.revoked_at is None,
    }


def touch_bot_key(db: Session, key: BotApiKey) -> None:
    now = utcnow()
    # 高频调用时不必每次请求都写库，30 秒粒度足够展示「最近使用」。
    if key.last_used_at is not None and (now - key.last_used_at).total_seconds() < 30:
        return
    key.last_used_at = now
    db.commit()


__all__ = [
    "ensure_system_bot_user",
    "find_system_bot_user",
    "hash_bot_key",
    "generate_bot_key",
    "find_bot_key_by_raw",
    "serialize_bot_key",
    "touch_bot_key",
]