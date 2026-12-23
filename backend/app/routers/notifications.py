from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, get_current_user_optional
from ..models import Notification, NotificationRead, User, utcnow
from ..serializers import serialize_user_notification

router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("/unread")
def list_unread_notifications(
    db: Session = Depends(get_db),
    current: User | None = Depends(get_current_user_optional),
):
    now = utcnow()
    stmt = select(Notification).where(
        Notification.is_active.is_(True),
        or_(Notification.start_at.is_(None), Notification.start_at <= now),
        or_(Notification.end_at.is_(None), Notification.end_at > now),
    )
    if current is not None:
        read_ids = select(NotificationRead.notification_id).where(
            NotificationRead.user_id == current.id
        )
        stmt = stmt.where(Notification.id.notin_(read_ids))
    stmt = stmt.order_by(Notification.created_at.asc(), Notification.id.asc())
    notifications = list(db.scalars(stmt).all())
    items = [serialize_user_notification(item) for item in notifications]
    return {"items": items, "total": len(items)}


@router.post("/{notification_id}/read")
def mark_notification_read(
    notification_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    notification = db.get(Notification, notification_id)
    if notification is None:
        raise HTTPException(status_code=404, detail="通知不存在")

    existing = db.scalar(
        select(NotificationRead).where(
            NotificationRead.notification_id == notification_id,
            NotificationRead.user_id == current.id,
        )
    )
    if existing is not None:
        return {"ok": True, "notification_id": notification_id, "already_read": True}

    db.add(
        NotificationRead(
            notification_id=notification_id,
            user_id=current.id,
            read_at=utcnow(),
        )
    )
    try:
        db.commit()
    except IntegrityError:
        # 并发重复写入触发唯一约束：回滚后按已读处理，不报错
        db.rollback()
        return {"ok": True, "notification_id": notification_id, "already_read": True}
    return {"ok": True, "notification_id": notification_id, "already_read": False}
