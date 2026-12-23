from __future__ import annotations

import math
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth_tokens import (
    RefreshError,
    clear_auth_cookies,
    issue_session,
    revoke_all_user_refresh_tokens,
    revoke_refresh_token,
    rotate_session,
)
from ..config import settings
from ..database import get_db
from ..deps import get_current_user_optional
from ..emailer import EmailSendError, send_verification_email
from ..models import EmailCode, User, utcnow
from ..schemas import (
    ForgotPasswordIn,
    LoginIn,
    RegisterIn,
    ResendCodeIn,
    ResetPasswordIn,
    VerifyEmailIn,
)
from ..security import (
    generate_email_code,
    hash_email_code,
    hash_password,
    verify_email_code_hash,
    verify_password,
)
from ..serializers import user_private

router = APIRouter(prefix="/auth", tags=["auth"])


def _find_user(db: Session, email: str) -> User | None:
    return db.scalars(select(User).where(func.lower(User.email) == email.strip().lower())).first()


def _latest_code(db: Session, email: str, purpose: str) -> EmailCode | None:
    return db.scalars(
        select(EmailCode)
        .where(EmailCode.email == email, EmailCode.purpose == purpose)
        .order_by(EmailCode.created_at.desc(), EmailCode.id.desc())
    ).first()


def _check_cooldown(db: Session, email: str, purpose: str) -> None:
    latest = _latest_code(db, email, purpose)
    if latest is None:
        return
    elapsed = (utcnow() - latest.created_at).total_seconds()
    cooldown = settings.email_resend_cooldown_seconds
    if elapsed < cooldown:
        wait = max(1, math.ceil(cooldown - elapsed))
        raise HTTPException(status_code=429, detail=f"发送太频繁啦，请 {wait} 秒后再试")


def _send_new_code(db: Session, user: User, purpose: str) -> None:
    _check_cooldown(db, user.email, purpose)
    now = utcnow()
    old_codes = db.scalars(
        select(EmailCode).where(
            EmailCode.email == user.email,
            EmailCode.purpose == purpose,
            EmailCode.consumed_at.is_(None),
        )
    ).all()
    for old in old_codes:
        old.consumed_at = now

    code = generate_email_code()
    record = EmailCode(
        user_id=user.id,
        email=user.email,
        purpose=purpose,
        code_hash=hash_email_code(user.email, purpose, code),
        expires_at=now + timedelta(minutes=settings.email_code_expire_minutes),
        created_at=now,
    )
    db.add(record)
    db.flush()
    try:
        send_verification_email(
            to_email=user.email,
            username=user.username,
            code=code,
            purpose=purpose,
        )
    except EmailSendError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _consume_code(db: Session, email: str, purpose: str, code: str) -> EmailCode:
    now = utcnow()
    record = db.scalars(
        select(EmailCode)
        .where(
            EmailCode.email == email,
            EmailCode.purpose == purpose,
            EmailCode.consumed_at.is_(None),
        )
        .order_by(EmailCode.created_at.desc(), EmailCode.id.desc())
    ).first()
    if record is None:
        raise HTTPException(status_code=400, detail="验证码无效或已过期，请重新获取")
    if record.expires_at <= now:
        record.consumed_at = now
        db.commit()
        raise HTTPException(status_code=400, detail="验证码已过期，请重新获取")
    if not verify_email_code_hash(email, purpose, code, record.code_hash):
        record.attempts += 1
        if record.attempts >= 5:
            record.consumed_at = now
            db.commit()
            raise HTTPException(status_code=400, detail="验证码错误次数过多，请重新获取")
        db.commit()
        raise HTTPException(status_code=400, detail="验证码不正确，请检查后重试")
    return record


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(payload: RegisterIn, db: Session = Depends(get_db)):
    username_lower = payload.username.lower()
    email_lower = payload.email.lower()
    phone = payload.phone.strip()
    existing = db.scalars(
        select(User).where(
            or_(
                func.lower(User.username) == username_lower,
                func.lower(User.email) == email_lower,
                func.lower(User.phone) == phone.lower(),
            )
        )
    ).first()
    if existing:
        if existing.email.lower() == email_lower:
            if not existing.email_verified:
                raise HTTPException(
                    status_code=409,
                    detail="这个邮箱已经注册过但还没验证，请直接登录或重新发送验证邮件",
                )
            raise HTTPException(status_code=409, detail="这个邮箱已经注册过啦，直接登录吧")
        if (existing.phone or "").lower() == phone.lower():
            raise HTTPException(status_code=409, detail="这个手机号已经注册过啦")
        raise HTTPException(status_code=409, detail="这个昵称已经被占了，换一个试试")

    user = User(
        username=payload.username,
        email=email_lower,
        phone=phone,
        password_hash=hash_password(payload.password),
        avatar_color="#1F6D52",
        bio="刚搬进瓜田，先蹲个前排。",
        email_verified=False,
    )
    db.add(user)
    try:
        db.flush()
        _send_new_code(db, user, "register")
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="昵称或邮箱已被使用") from None
    return {
        "requires_verification": True,
        "email": user.email,
        "message": "验证码已发送到你的邮箱，10 分钟内有效",
    }


@router.post("/verify-email")
def verify_email(payload: VerifyEmailIn, response: Response, db: Session = Depends(get_db)):
    user = _find_user(db, payload.email)
    if user is None:
        raise HTTPException(status_code=400, detail="验证码无效或已过期，请重新获取")
    if user.email_verified:
        raise HTTPException(status_code=400, detail="邮箱已经验证过啦，直接登录吧")
    record = _consume_code(db, user.email, "register", payload.code)
    record.consumed_at = utcnow()
    user.email_verified = True
    issue_session(db, user, response)
    return {"user": user_private(user)}


@router.post("/resend-code")
def resend_code(payload: ResendCodeIn, db: Session = Depends(get_db)):
    user = _find_user(db, payload.email)
    if payload.purpose == "register":
        if user is None:
            raise HTTPException(status_code=400, detail="该邮箱还没有注册，请先去注册")
        if user.email_verified:
            raise HTTPException(status_code=400, detail="邮箱已经验证过啦，直接登录吧")
        _send_new_code(db, user, "register")
        db.commit()
        return {
            "ok": True,
            "message": "验证码已重新发送，请查收邮箱",
            "cooldown_seconds": settings.email_resend_cooldown_seconds,
        }

    # reset: do not reveal whether the email is registered
    if user is not None:
        _send_new_code(db, user, "reset")
        db.commit()
    return {
        "ok": True,
        "message": "如果该邮箱已注册，验证码已发送，请查收邮箱",
        "cooldown_seconds": settings.email_resend_cooldown_seconds,
    }


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordIn, db: Session = Depends(get_db)):
    user = _find_user(db, payload.email)
    if user is not None:
        _send_new_code(db, user, "reset")
        db.commit()
    return {
        "ok": True,
        "message": "如果该邮箱已注册，验证码已发送，请查收邮箱（没收到可以看看垃圾箱）。",
        "cooldown_seconds": settings.email_resend_cooldown_seconds,
    }


@router.post("/reset-password")
def reset_password(payload: ResetPasswordIn, response: Response, db: Session = Depends(get_db)):
    user = _find_user(db, payload.email)
    if user is None:
        raise HTTPException(status_code=400, detail="验证码无效或已过期，请重新获取")
    record = _consume_code(db, user.email, "reset", payload.code)
    record.consumed_at = utcnow()
    user.password_hash = hash_password(payload.password)
    user.email_verified = True
    user.token_version = int(user.token_version or 0) + 1
    revoke_all_user_refresh_tokens(db, user.id)
    db.commit()
    clear_auth_cookies(response)
    return {"ok": True, "message": "密码已重置，请使用新密码登录"}


@router.post("/login")
def login(payload: LoginIn, response: Response, db: Session = Depends(get_db)):
    value = payload.email.strip()
    user = db.scalars(
        select(User).where(
            or_(
                func.lower(User.email) == value.lower(),
                func.lower(User.username) == value.lower(),
            )
        )
    ).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="邮箱或密码不正确")
    if not user.email_verified:
        raise HTTPException(status_code=403, detail="邮箱还没验证，请先完成邮箱验证")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="账号已被管理员停用")
    if user.role == "bot":
        raise HTTPException(status_code=403, detail="系统机器人账号不支持登录，请使用机器人秘钥")
    issue_session(db, user, response)
    return {"user": user_private(user)}


@router.post("/refresh")
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    raw_token = request.cookies.get(settings.refresh_cookie_name)
    try:
        user = rotate_session(db, raw_token, response)
    except RefreshError as exc:
        failed = JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
        if exc.clear_cookies:
            clear_auth_cookies(failed)
        return failed
    return {"user": user_private(user)}


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    raw_token = request.cookies.get(settings.refresh_cookie_name)
    revoke_refresh_token(db, raw_token)
    clear_auth_cookies(response)
    return {"ok": True}


@router.get("/me")
def me(user: User | None = Depends(get_current_user_optional)):
    return {"user": user_private(user) if user else None}