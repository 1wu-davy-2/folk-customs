from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, field_validator
from sqlalchemy import func, or_, select
from sqlalchemy import delete as sql_delete
from sqlalchemy.orm import Session, selectinload

from .. import oss_storage
from ..database import get_db
from ..deps import get_current_admin
from ..models import Comment, Post, PostBookmark, PostLike, User, utcnow
from ..serializers import (
    serialize_admin_comment,
    serialize_admin_user,
    serialize_post,
)
from ..services import collect_comment_subtree, get_post_or_none, recompute_comment_count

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
    users_total = int(db.scalar(select(func.count()).select_from(User)) or 0)
    admins = int(
        db.scalar(select(func.count()).select_from(User).where(User.role == "admin")) or 0
    )
    active_users = int(
        db.scalar(
            select(func.count())
            .select_from(User)
            .where(User.is_active.is_(True), User.role != "admin")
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
    stmt = select(User).order_by(User.id.desc())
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
