from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .models import RefreshToken, User, utcnow
from .security import create_access_token, generate_refresh_token, hash_refresh_token

REFRESH_REUSE_GRACE_SECONDS = 10
SESSION_HINT_COOKIE = "guatian_has_session"


class RefreshError(Exception):
    def __init__(self, status_code: int, detail: str, *, clear_cookies: bool = False):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail
        self.clear_cookies = clear_cookies


def set_auth_cookies(response: Response, access_token: str, refresh_token: str) -> None:
    response.set_cookie(
        key=settings.cookie_name,
        value=access_token,
        max_age=settings.access_token_minutes * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    response.set_cookie(
        key=settings.refresh_cookie_name,
        value=refresh_token,
        max_age=settings.refresh_token_days * 24 * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/api/auth",
    )
    # 仅供前端判断“可能还有长期会话”的非敏感提示，避免未登录访客请求 /auth/refresh 产生 401。
    response.set_cookie(
        key=SESSION_HINT_COOKIE,
        value="1",
        max_age=settings.refresh_token_days * 24 * 3600,
        httponly=False,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(
        key=settings.cookie_name,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )
    response.delete_cookie(
        key=settings.refresh_cookie_name,
        path="/api/auth",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="lax",
    )
    response.delete_cookie(
        key=SESSION_HINT_COOKIE,
        path="/",
        secure=settings.cookie_secure,
        samesite="lax",
    )


def _new_refresh_record(user_id: int, family_id: str | None = None) -> tuple[str, RefreshToken]:
    now = utcnow()
    raw_token = generate_refresh_token()
    record = RefreshToken(
        user_id=user_id,
        token_hash=hash_refresh_token(raw_token),
        family_id=family_id or uuid.uuid4().hex,
        expires_at=now + timedelta(days=settings.refresh_token_days),
        created_at=now,
    )
    return raw_token, record


def issue_session(db: Session, user: User, response: Response) -> None:
    access_token = create_access_token(user.id, user.token_version)
    refresh_token, record = _new_refresh_record(user.id)
    db.add(record)
    db.commit()
    set_auth_cookies(response, access_token, refresh_token)


def rotate_session(db: Session, raw_refresh_token: str | None, response: Response) -> User:
    if not raw_refresh_token:
        raise RefreshError(401, "登录已过期，请重新登录", clear_cookies=True)

    token_hash = hash_refresh_token(raw_refresh_token)
    now = utcnow()
    record = db.scalar(
        select(RefreshToken)
        .where(RefreshToken.token_hash == token_hash)
        .with_for_update()
    )
    if record is None:
        raise RefreshError(401, "登录已过期，请重新登录", clear_cookies=True)

    if record.expires_at <= now:
        if record.revoked_at is None:
            record.revoked_at = now
            db.commit()
        raise RefreshError(401, "登录已过期，请重新登录", clear_cookies=True)

    if record.revoked_at is not None:
        elapsed = (now - record.revoked_at).total_seconds()
        if record.replaced_by_hash and elapsed <= REFRESH_REUSE_GRACE_SECONDS:
            # Another tab/request just rotated this token. Keep the family alive and
            # let the client retry with the refreshed cookie now stored in the browser.
            db.rollback()
            raise RefreshError(409, "登录状态正在刷新，请稍后重试", clear_cookies=False)
        # Reuse of an old rotated token outside the grace window: revoke the whole family.
        active_tokens = db.scalars(
            select(RefreshToken).where(
                RefreshToken.family_id == record.family_id,
                RefreshToken.revoked_at.is_(None),
            )
        ).all()
        for token in active_tokens:
            token.revoked_at = now
        db.commit()
        raise RefreshError(401, "登录状态已失效，请重新登录", clear_cookies=True)

    user = db.get(User, record.user_id)
    if user is None or not user.email_verified or not user.is_active:
        record.revoked_at = now
        db.commit()
        raise RefreshError(401, "账号状态异常，请重新登录", clear_cookies=True)

    new_raw_token, new_record = _new_refresh_record(user.id, family_id=record.family_id)
    record.revoked_at = now
    record.replaced_by_hash = new_record.token_hash
    db.add(new_record)
    db.commit()

    access_token = create_access_token(user.id, user.token_version)
    set_auth_cookies(response, access_token, new_raw_token)
    return user


def revoke_refresh_token(db: Session, raw_refresh_token: str | None) -> None:
    if not raw_refresh_token:
        return
    record = db.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(raw_refresh_token))
    )
    if record is not None and record.revoked_at is None:
        record.revoked_at = utcnow()
        db.commit()


def revoke_all_user_refresh_tokens(db: Session, user_id: int) -> None:
    tokens = db.scalars(
        select(RefreshToken).where(
            RefreshToken.user_id == user_id,
            RefreshToken.revoked_at.is_(None),
        )
    ).all()
    now = utcnow()
    for token in tokens:
        token.revoked_at = now