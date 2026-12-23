from __future__ import annotations

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from pydantic import BaseModel, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy import delete as sql_delete
from sqlalchemy.orm import Session, selectinload

from .. import oss_storage
from ..config import settings
from ..constants import NOTIFICATION_IMAGE_KEY_RE
from ..database import get_db
from ..deps import get_current_admin
from ..models import (
    BotApiKey,
    Comment,
    Notification,
    NotificationRead,
    Post,
    PostBookmark,
    PostLike,
    User,
    utcnow,
)
from ..schemas import (
    BotKeyCreateIn,
    NotificationCreateIn,
    NotificationImageIn,
    NotificationUpdateIn,
)
from ..serializers import (
    _notification_image_key,
    serialize_admin_comment,
    serialize_admin_user,
    serialize_notification,
    serialize_post,
)
from ..services import collect_comment_subtree, get_post_or_none, recompute_comment_count
from ..system_bot import generate_bot_key, serialize_bot_key

router = APIRouter(prefix="/admin", tags=["admin"])


class AdminUserUpdateIn(BaseModel):
    is_active: bool | None = None
    role: str | None = None

    @field_validator("role")
    @classmethod
    def validate_role(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if value not in {"user", "admin"}:
            raise ValueError("角色只能是 user 或 admin")
        return value


class PostTakedownIn(BaseModel):
    reason: str | None = None

    @field_validator("reason")
    @classmethod
    def trim_reason(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        return value[:120] or None


def _paginate(items: list, page: int, page_size: int) -> dict:
    total = len(items)
    start = (page - 1) * page_size
    page_items = items[start : start + page_size]
    return {
        "items": page_items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": start + len(page_items) < total,
    }


def _admin_post_dict(post: Post) -> dict:
    return serialize_post(
        post,
        current_user_id=None,
        liked_ids=set(),
        bookmarked_ids=set(),
        following_ids=set(),
        include_content=True,
    )


@router.get("/stats")
def admin_stats(db: Session = Depends(get_db), _: User = Depends(get_current_admin)):
    users_total = int(
        db.scalar(
            select(func.count()).select_from(User).where(User.role != "bot")
        )
        or 0
    )
    admins = int(
        db.scalar(select(func.count()).select_from(User).where(User.role == "admin")) or 0
    )
    active_users = int(
        db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.is_active.is_(True), User.role.notin_(["admin", "bot"]))
        )
        or 0
    )
    posts = int(
        db.scalar(
            select(func.count())
            .select_from(Post)
            .where(Post.deleted_at.is_(None), Post.takedown_at.is_(None))
        )
        or 0
    )
    takedown_posts = int(
        db.scalar(
            select(func.count())
            .select_from(Post)
            .where(Post.takedown_at.is_not(None), Post.deleted_at.is_(None))
        )
        or 0
    )
    deleted_posts = int(
        db.scalar(
            select(func.count()).select_from(Post).where(Post.deleted_at.is_not(None))
        )
        or 0
    )
    comments = int(
        db.scalar(
            select(func.count()).select_from(Comment).where(Comment.deleted_at.is_(None))
        )
        or 0
    )
    deleted_comments = int(
        db.scalar(
            select(func.count()).select_from(Comment).where(Comment.deleted_at.is_not(None))
        )
        or 0
    )
    return {
        "users": users_total - admins,
        "active_users": active_users,
        "admins": admins,
        "posts": posts,
        "takedown_posts": takedown_posts,
        "deleted_posts": deleted_posts,
        "comments": comments,
        "deleted_comments": deleted_comments,
    }


@router.get("/users")
def admin_list_users(
    q: str | None = Query(None, max_length=80),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=50),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    stmt = select(User).where(User.role != "bot").order_by(User.id.desc())
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(User.username).like(like),
                func.lower(User.email).like(like),
                func.lower(User.phone).like(like),
            )
        )
    users = list(db.scalars(stmt).all())
    items = []
    for user in users:
        post_count = int(
            db.scalar(
                select(func.count())
                .select_from(Post)
                .where(
                    Post.user_id == user.id,
                    Post.deleted_at.is_(None),
                    Post.takedown_at.is_(None),
                )
            )
            or 0
        )
        comment_count = int(
            db.scalar(
                select(func.count())
                .select_from(Comment)
                .where(Comment.user_id == user.id, Comment.deleted_at.is_(None))
            )
            or 0
        )
        items.append(serialize_admin_user(user, post_count=post_count, comment_count=comment_count))
    return _paginate(items, page, page_size)


@router.patch("/users/{user_id}")
def admin_update_user(
    user_id: int,
    payload: AdminUserUpdateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_admin),
):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="用户不存在")
    if target.role == "bot":
        raise HTTPException(status_code=400, detail="系统机器人账号由系统维护，不能手动修改")

    if target.id == current.id and (payload.is_active is False or payload.role == "user"):
        raise HTTPException(status_code=400, detail="不能修改自己的管理员状态")

    if target.is_admin and payload.is_active is False:
        raise HTTPException(status_code=400, detail="不能停用管理员账号")

    if payload.role == "user" and target.is_admin:
        admin_count = int(
            db.scalar(
                select(func.count()).select_from(User).where(User.role == "admin")
            )
            or 0
        )
        if admin_count <= 1:
            raise HTTPException(status_code=400, detail="不能降级唯一的管理员账号")

    if payload.is_active is not None:
        target.is_active = payload.is_active
    if payload.role is not None:
        target.role = payload.role
    db.commit()
    db.refresh(target)
    return {"user": serialize_admin_user(target)}


@router.get("/posts")
def admin_list_posts(
    q: str | None = Query(None, max_length=80),
    status_filter: str = Query("all", alias="status"),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    if status_filter not in {"all", "active", "takedown", "deleted"}:
        raise HTTPException(status_code=400, detail="未知的帖子状态")
    stmt = select(Post).options(
        selectinload(Post.author), selectinload(Post.media)
    )
    if status_filter == "active":
        stmt = stmt.where(Post.deleted_at.is_(None), Post.takedown_at.is_(None))
    elif status_filter == "takedown":
        stmt = stmt.where(Post.takedown_at.is_not(None), Post.deleted_at.is_(None))
    elif status_filter == "deleted":
        stmt = stmt.where(Post.deleted_at.is_not(None))
    posts = list(db.scalars(stmt).all())

    if q and q.strip():
        term = q.strip().lower()
        filtered = []
        for post in posts:
            haystack = " ".join(
                [post.title, post.content, post.author.username if post.author else ""]
            ).lower()
            if term in haystack:
                filtered.append(post)
        posts = filtered

    posts.sort(key=lambda p: (p.created_at, p.id), reverse=True)
    items = [_admin_post_dict(post) for post in posts]
    return _paginate(items, page, page_size)


@router.delete("/posts/{post_id}")
def admin_hard_delete_post(
    post_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    post = get_post_or_none(db, post_id, include_hidden=True)
    if post is None:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    media_keys = [item.object_key for item in post.media]
    db.execute(sql_delete(PostLike).where(PostLike.post_id == post.id))
    db.execute(sql_delete(PostBookmark).where(PostBookmark.post_id == post.id))
    db.delete(post)
    db.commit()
    if oss_storage.is_enabled():
        for key in media_keys:
            oss_storage.delete_object(key)
    return {"ok": True}


@router.post("/posts/{post_id}/soft-delete")
def admin_soft_delete_post(
    post_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_admin),
):
    post = get_post_or_none(db, post_id, include_hidden=True)
    if post is None:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    if post.deleted_at is None:
        post.deleted_at = utcnow()
        post.deleted_by = current.id
    db.commit()
    db.refresh(post)
    return {"post": _admin_post_dict(post)}


@router.post("/posts/{post_id}/restore")
def admin_restore_post(
    post_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    post = get_post_or_none(db, post_id, include_hidden=True)
    if post is None:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    post.deleted_at = None
    post.deleted_by = None
    db.commit()
    db.refresh(post)
    return {"post": _admin_post_dict(post)}


@router.post("/posts/{post_id}/takedown")
def admin_takedown_post(
    post_id: int,
    payload: PostTakedownIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_admin),
):
    post = get_post_or_none(db, post_id, include_hidden=True)
    if post is None:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    if post.takedown_at is None:
        post.takedown_at = utcnow()
        post.takedown_by = current.id
        post.takedown_reason = payload.reason
    db.commit()
    db.refresh(post)
    return {"post": _admin_post_dict(post)}


@router.post("/posts/{post_id}/untakedown")
def admin_untakedown_post(
    post_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    post = get_post_or_none(db, post_id, include_hidden=True)
    if post is None:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    post.takedown_at = None
    post.takedown_by = None
    post.takedown_reason = None
    db.commit()
    db.refresh(post)
    return {"post": _admin_post_dict(post)}


@router.get("/comments")
def admin_list_comments(
    q: str | None = Query(None, max_length=80),
    status_filter: str = Query("all", alias="status"),
    post_id: int | None = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=50),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    if status_filter not in {"all", "active", "deleted"}:
        raise HTTPException(status_code=400, detail="未知的评论状态")
    stmt = select(Comment).options(
        selectinload(Comment.author),
        selectinload(Comment.bot),
        selectinload(Comment.post),
    )
    if post_id is not None:
        stmt = stmt.where(Comment.post_id == post_id)
    if status_filter == "active":
        stmt = stmt.where(Comment.deleted_at.is_(None))
    elif status_filter == "deleted":
        stmt = stmt.where(Comment.deleted_at.is_not(None))
    comments = list(db.scalars(stmt).all())

    if q and q.strip():
        term = q.strip().lower()
        filtered = []
        for comment in comments:
            author_name = (
                comment.author.username
                if comment.author is not None
                else (comment.bot.username if comment.bot is not None else "")
            )
            haystack = " ".join([comment.content, author_name]).lower()
            if term in haystack:
                filtered.append(comment)
        comments = filtered

    comments.sort(key=lambda c: (c.created_at, c.id), reverse=True)
    items = [serialize_admin_comment(comment) for comment in comments]
    return _paginate(items, page, page_size)


@router.delete("/comments/{comment_id}")
def admin_hard_delete_comment(
    comment_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    subtree = collect_comment_subtree(db, comment_id)
    if not subtree:
        raise HTTPException(status_code=404, detail="评论已经不存在了")
    post_id = subtree[0].post_id
    subtree_ids = [item.id for item in subtree]
    db.execute(sql_delete(Comment).where(Comment.id.in_(subtree_ids)))
    comment_count = recompute_comment_count(db, post_id)
    db.commit()
    return {"ok": True, "comment_count": comment_count}


@router.post("/comments/{comment_id}/soft-delete")
def admin_soft_delete_comment(
    comment_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_admin),
):
    subtree = collect_comment_subtree(db, comment_id)
    if not subtree:
        raise HTTPException(status_code=404, detail="评论已经不存在了")
    now = utcnow()
    for item in subtree:
        if item.deleted_at is None:
            item.deleted_at = now
            item.deleted_by = current.id
    comment_count = recompute_comment_count(db, subtree[0].post_id)
    db.commit()
    return {"ok": True, "comment_count": comment_count}


@router.post("/comments/{comment_id}/restore")
def admin_restore_comment(
    comment_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    root = db.get(Comment, comment_id)
    if root is None:
        raise HTTPException(status_code=404, detail="评论已经不存在了")
    batch = root.deleted_at
    subtree = collect_comment_subtree(db, comment_id)
    for item in subtree:
        if batch is not None and item.deleted_at == batch:
            item.deleted_at = None
            item.deleted_by = None
    comment_count = recompute_comment_count(db, root.post_id)
    db.commit()
    return {"ok": True, "comment_count": comment_count}


# --------------------------------------------------------------------------- #
# 弹窗提醒通知（管理端 CRUD / 启停）
# --------------------------------------------------------------------------- #


def _serialize_admin_notification(db: Session, notification: Notification) -> dict:
    read_count = int(
        db.scalar(
            select(func.count())
            .select_from(NotificationRead)
            .where(NotificationRead.notification_id == notification.id)
        )
        or 0
    )
    creator_name: str | None = None
    if notification.created_by is not None:
        creator = db.get(User, notification.created_by)
        creator_name = creator.username if creator is not None else None
    return serialize_notification(
        notification, read_count=read_count, created_by_name=creator_name
    )


@router.get("/notifications")
def admin_list_notifications(
    q: str | None = Query(None, max_length=80),
    status_filter: str = Query("all", alias="status"),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    if status_filter not in {"all", "active", "inactive"}:
        raise HTTPException(status_code=400, detail="未知的通知状态")

    stmt = select(Notification)
    if status_filter == "active":
        stmt = stmt.where(Notification.is_active.is_(True))
    elif status_filter == "inactive":
        stmt = stmt.where(Notification.is_active.is_(False))
    if q and q.strip():
        like = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(Notification.title).like(like),
                func.lower(Notification.content).like(like),
            )
        )
    stmt = stmt.order_by(Notification.created_at.desc(), Notification.id.desc())
    notifications = list(db.scalars(stmt).all())

    ids = [item.id for item in notifications]
    read_counts: dict[int, int] = {}
    if ids:
        read_counts = dict(
            db.execute(
                select(NotificationRead.notification_id, func.count())
                .where(NotificationRead.notification_id.in_(ids))
                .group_by(NotificationRead.notification_id)
            ).all()
        )
    creator_ids = {item.created_by for item in notifications if item.created_by is not None}
    creator_names: dict[int, str] = {}
    if creator_ids:
        creator_names = dict(
            db.execute(select(User.id, User.username).where(User.id.in_(creator_ids))).all()
        )

    items = [
        serialize_notification(
            item,
            read_count=read_counts.get(item.id, 0),
            created_by_name=creator_names.get(item.created_by),
        )
        for item in notifications
    ]
    return _paginate(items, page, page_size)


@router.get("/notifications/{notification_id}")
def admin_get_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    notification = db.get(Notification, notification_id)
    if notification is None:
        raise HTTPException(status_code=404, detail="通知不存在")
    return {"notification": _serialize_admin_notification(db, notification)}


def _verify_notification_images(images: list[NotificationImageIn], admin_id: int) -> None:
    if not images:
        return
    for item in images:
        match = NOTIFICATION_IMAGE_KEY_RE.fullmatch(item.object_key)
        if match is None or int(match.group(1)) != admin_id:
            raise HTTPException(status_code=403, detail="不能使用不属于你的图片")
    if not oss_storage.is_enabled():
        raise HTTPException(status_code=503, detail="图片上传服务尚未配置")
    max_mb = settings.oss_max_image_mb
    for item in images:
        try:
            head = oss_storage.head_object(item.object_key)
        except oss_storage.StorageError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        if head is None:
            raise HTTPException(status_code=400, detail="有图片尚未上传成功，请重新上传")
        size = int(head.get("size") or 0)
        if size <= 0:
            raise HTTPException(status_code=400, detail="图片文件为空，请重新上传")
        if size > max_mb * 1024 * 1024:
            raise HTTPException(status_code=400, detail=f"图片超过 {max_mb}MB 限制")
        content_type = (head.get("content_type") or "").lower()
        if content_type and not content_type.startswith("image/"):
            raise HTTPException(status_code=400, detail="图片文件类型不正确")


@router.post("/notifications", status_code=status.HTTP_201_CREATED)
def admin_create_notification(
    payload: NotificationCreateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_admin),
):
    _verify_notification_images(payload.images, current.id)
    notification = Notification(
        title=payload.title,
        content=payload.content,
        level=payload.level,
        is_active=payload.is_active,
        start_at=payload.start_at,
        end_at=payload.end_at,
        images=[item.model_dump() for item in payload.images],
        created_by=current.id,
    )
    db.add(notification)
    db.commit()
    db.refresh(notification)
    return {"notification": _serialize_admin_notification(db, notification)}


@router.patch("/notifications/{notification_id}")
def admin_update_notification(
    notification_id: int,
    payload: NotificationUpdateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_admin),
):
    notification = db.get(Notification, notification_id)
    if notification is None:
        raise HTTPException(status_code=404, detail="通知不存在")

    if payload.title is not None:
        notification.title = payload.title
    if payload.content is not None:
        notification.content = payload.content
    if payload.level is not None:
        notification.level = payload.level
    if payload.is_active is not None:
        notification.is_active = payload.is_active

    new_start = notification.start_at
    new_end = notification.end_at
    if "start_at" in payload.model_fields_set:
        new_start = payload.start_at
    if "end_at" in payload.model_fields_set:
        new_end = payload.end_at
    if new_start is not None and new_end is not None and new_end <= new_start:
        raise HTTPException(status_code=422, detail="结束时间必须晚于开启时间")
    notification.start_at = new_start
    notification.end_at = new_end

    old_images = notification.images or []
    old_keys = {_notification_image_key(item) for item in old_images}
    retained: dict[str, dict] = {}
    for item in old_images:
        key = _notification_image_key(item)
        if not key:
            continue
        if isinstance(item, str):
            retained[key] = {"object_key": key, "original_name": "", "mime_type": "", "size_bytes": 0}
        elif isinstance(item, dict):
            retained[key] = dict(item)

    removed_keys: list[str] = []
    if "images" in payload.model_fields_set:
        incoming = payload.images or []
        new_keys = {item.object_key for item in incoming}
        removed_keys = [key for key in old_keys if key and key not in new_keys]
        fresh = [item for item in incoming if item.object_key not in old_keys]
        _verify_notification_images(fresh, current.id)
        notification.images = [
            retained[item.object_key] if item.object_key in retained else item.model_dump()
            for item in incoming
        ]

    notification.updated_at = utcnow()
    db.commit()

    if removed_keys and oss_storage.is_enabled():
        for key in removed_keys:
            oss_storage.delete_object(key)

    db.refresh(notification)
    return {"notification": _serialize_admin_notification(db, notification)}


@router.delete("/notifications/{notification_id}")
def admin_delete_notification(
    notification_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    notification = db.get(Notification, notification_id)
    if notification is None:
        raise HTTPException(status_code=404, detail="通知不存在")
    image_keys = [
        _notification_image_key(item) for item in (notification.images or [])
    ]
    db.execute(sql_delete(NotificationRead).where(NotificationRead.notification_id == notification.id))
    db.delete(notification)
    db.commit()
    if oss_storage.is_enabled():
        for key in image_keys:
            if key:
                oss_storage.delete_object(key)
    return {"ok": True}


class NotificationToggleIn(BaseModel):
    is_active: bool | None = None


@router.post("/notifications/{notification_id}/toggle")
def admin_toggle_notification(
    notification_id: int,
    payload: NotificationToggleIn | None = Body(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    notification = db.get(Notification, notification_id)
    if notification is None:
        raise HTTPException(status_code=404, detail="通知不存在")
    if payload is not None and payload.is_active is not None:
        notification.is_active = payload.is_active
    else:
        notification.is_active = not notification.is_active
    notification.updated_at = utcnow()
    db.commit()
    db.refresh(notification)
    return {"notification": _serialize_admin_notification(db, notification)}


# --------------------------------------------------------------------------- #
# 机器人秘钥（供外部机器人调用 /api/bot/* 接口）
# --------------------------------------------------------------------------- #


class BotKeyToggleIn(BaseModel):
    is_active: bool | None = None


def _admin_bot_key_dict(db: Session, key: BotApiKey) -> dict:
    creator_name: str | None = None
    if key.created_by is not None:
        creator_name = db.scalar(select(User.username).where(User.id == key.created_by))
    return serialize_bot_key(key, creator_name)


@router.get("/bot-keys")
def admin_list_bot_keys(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    keys = list(
        db.scalars(
            select(BotApiKey).order_by(BotApiKey.created_at.desc(), BotApiKey.id.desc())
        ).all()
    )
    creator_ids = {key.created_by for key in keys if key.created_by is not None}
    creator_names: dict[int, str] = {}
    if creator_ids:
        creator_names = dict(
            db.execute(select(User.id, User.username).where(User.id.in_(creator_ids))).all()
        )
    items = [serialize_bot_key(key, creator_names.get(key.created_by)) for key in keys]
    return {"items": items, "total": len(items)}


@router.post("/bot-keys", status_code=status.HTTP_201_CREATED)
def admin_create_bot_key(
    payload: BotKeyCreateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_admin),
):
    active_count = int(
        db.scalar(
            select(func.count())
            .select_from(BotApiKey)
            .where(BotApiKey.revoked_at.is_(None))
        )
        or 0
    )
    if active_count >= 20:
        raise HTTPException(status_code=400, detail="最多同时保留 20 个启用中的机器人秘钥")

    raw_key, key_prefix, key_hash = generate_bot_key()
    key = BotApiKey(
        name=payload.name,
        key_prefix=key_prefix,
        key_hash=key_hash,
        created_by=current.id,
    )
    db.add(key)
    db.commit()
    db.refresh(key)
    return {
        "key": raw_key,
        "bot_key": serialize_bot_key(key, current.username),
    }


@router.post("/bot-keys/{key_id}/toggle")
def admin_toggle_bot_key(
    key_id: int,
    payload: BotKeyToggleIn | None = Body(None),
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    key = db.get(BotApiKey, key_id)
    if key is None:
        raise HTTPException(status_code=404, detail="机器人秘钥不存在")
    if payload is not None and payload.is_active is not None:
        if payload.is_active and key.revoked_at is not None:
            key.revoked_at = None
        elif not payload.is_active and key.revoked_at is None:
            key.revoked_at = utcnow()
    else:
        key.revoked_at = utcnow() if key.revoked_at is None else None
    db.commit()
    db.refresh(key)
    return {"bot_key": _admin_bot_key_dict(db, key)}


@router.delete("/bot-keys/{key_id}")
def admin_delete_bot_key(
    key_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_admin),
):
    key = db.get(BotApiKey, key_id)
    if key is None:
        raise HTTPException(status_code=404, detail="机器人秘钥不存在")
    db.delete(key)
    db.commit()
    return {"ok": True}
