from __future__ import annotations

from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session

from .config import settings
from .database import get_db
from .models import BotApiKey, User
from .security import decode_access_token
from .system_bot import (
    ensure_system_bot_user,
    find_bot_key_by_raw,
    find_system_bot_user,
    touch_bot_key,
)


def _token_from_request(request: Request) -> str | None:
    token = request.cookies.get(settings.cookie_name)
    if token:
        return token
    auth = request.headers.get("Authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return None


def get_current_user_optional(
    request: Request, db: Session = Depends(get_db)
) -> User | None:
    token = _token_from_request(request)
    if not token:
        return None
    decoded = decode_access_token(token)
    if decoded is None:
        return None
    user_id, token_version = decoded
    user = db.get(User, user_id)
    if (
        not user
        or not user.email_verified
        or not user.is_active
        or user.token_version != token_version
    ):
        return None
    return user


def get_current_user(user: User | None = Depends(get_current_user_optional)) -> User:
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="请先登录瓜田账号",
        )
    return user


def get_current_admin(user: User = Depends(get_current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="需要管理员权限",
        )
    return user


def _bot_key_from_request(x_bot_key: str | None, authorization: str | None) -> str:
    raw = (x_bot_key or "").strip()
    if raw:
        return raw
    auth = (authorization or "").strip()
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
        # 只接受 gtbot_ 前缀的机器人秘钥，避免和用户登录 JWT 混淆
        if token.startswith("gtbot_"):
            return token
    return ""


def get_current_bot_key(
    x_bot_key: str | None = Header(None, alias="X-Bot-Key"),
    authorization: str | None = Header(None),
    db: Session = Depends(get_db),
) -> BotApiKey:
    raw = _bot_key_from_request(x_bot_key, authorization)
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="缺少机器人秘钥，请在请求头携带 X-Bot-Key",
        )
    key = find_bot_key_by_raw(db, raw)
    if key is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="机器人秘钥无效",
        )
    if key.revoked_at is not None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="机器人秘钥已停用",
        )
    touch_bot_key(db, key)
    return key


def get_current_uploader(
    request: Request,
    x_bot_key: str | None = Header(None, alias="X-Bot-Key"),
    authorization: str | None = Header(None),
    db: Session = Depends(get_db),
) -> User:
    """上传接口统一鉴权：支持机器人秘钥，也兼容普通登录用户。"""
    raw = _bot_key_from_request(x_bot_key, authorization)
    if raw:
        key = find_bot_key_by_raw(db, raw)
        if key is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="机器人秘钥无效",
            )
        if key.revoked_at is not None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="机器人秘钥已停用",
            )
        touch_bot_key(db, key)
        bot = find_system_bot_user(db)
        if bot is None:
            bot = ensure_system_bot_user(db)
            db.commit()
            db.refresh(bot)
        return bot
    user = get_current_user_optional(request, db)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="请先登录瓜田账号",
        )
    return user