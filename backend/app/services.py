from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from . import oss_storage
from .config import settings
from .constants import MEDIA_KEY_RE
from .models import Comment, Follow, Post, PostBookmark, PostLike, PostMedia, User
from .schemas import PostMediaIn
from .serializers import serialize_comment


def viewer_sets(db: Session, user_id: int | None) -> tuple[set[int], set[int], set[int]]:
    if user_id is None:
        return set(), set(), set()
    liked = set(
        db.scalars(select(PostLike.post_id).where(PostLike.user_id == user_id)).all()
    )
    bookmarked = set(
        db.scalars(
            select(PostBookmark.post_id).where(PostBookmark.user_id == user_id)
        ).all()
    )
    following = set(
        db.scalars(
            select(Follow.following_id).where(Follow.follower_id == user_id)
        ).all()
    )
    return liked, bookmarked, following


def get_post_or_none(
    db: Session,
    post_id: int,
    *,
    include_deleted: bool = False,
    include_takedown: bool = False,
    include_hidden: bool = False,
) -> Post | None:
    if include_hidden:
        include_deleted = True
        include_takedown = True
    stmt = (
        select(Post)
        .options(selectinload(Post.author), selectinload(Post.media))
        .where(Post.id == post_id)
    )
    if not include_deleted:
        stmt = stmt.where(Post.deleted_at.is_(None))
    if not include_takedown:
        stmt = stmt.where(Post.takedown_at.is_(None))
    return db.scalar(stmt)


def verify_media_inputs(
    owner: User, media_inputs: list[PostMediaIn]
) -> list[tuple[PostMediaIn, dict]]:
    if not media_inputs:
        return []
    if not oss_storage.is_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="图片/视频上传服务尚未配置",
        )
    verified: list[tuple[PostMediaIn, dict]] = []
    for item in media_inputs:
        match = MEDIA_KEY_RE.fullmatch(item.object_key)
        if not match or int(match.group(1)) != owner.id:
            raise HTTPException(status_code=403, detail="不能使用不属于你的媒体文件")
        try:
            info = oss_storage.head_object(item.object_key)
        except oss_storage.StorageError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        if not info:
            raise HTTPException(status_code=400, detail="有媒体文件尚未上传成功，请重新上传")
        max_mb = (
            settings.oss_max_image_mb
            if item.media_type == "image"
            else settings.oss_max_video_mb
        )
        size = int(info.get("size") or 0)
        if size <= 0:
            raise HTTPException(status_code=400, detail="媒体文件为空，请重新上传")
        if size > max_mb * 1024 * 1024:
            raise HTTPException(status_code=400, detail=f"媒体文件超过 {max_mb}MB 限制")
        content_type = str(info.get("content_type") or "").lower()
        if content_type and not content_type.startswith(f"{item.media_type}/"):
            raise HTTPException(status_code=400, detail="媒体文件类型与声明不一致")
        verified.append((item, info))
    return verified


def add_post_media(
    db: Session,
    post: Post,
    verified: list[tuple[PostMediaIn, dict]],
    now: datetime,
) -> None:
    for index, (item, info) in enumerate(verified):
        db.add(
            PostMedia(
                post_id=post.id,
                object_key=item.object_key,
                media_type=item.media_type,
                mime_type=item.mime_type,
                size_bytes=int(info.get("size") or item.size_bytes),
                original_name=item.original_name,
                sort_order=index,
                created_at=now,
            )
        )


def replace_post_media(
    db: Session,
    post: Post,
    verified: list[tuple[PostMediaIn, dict]],
    now: datetime,
) -> list[str]:
    """用 verified 列表完整替换帖子媒体，返回被移除的 OSS object_key。"""
    existing = {item.object_key: item for item in list(post.media)}
    new_keys = {item.object_key for item, _ in verified}
    removed_keys = [key for key in existing if key not in new_keys]
    for key in removed_keys:
        post.media.remove(existing[key])
    if removed_keys:
        db.flush()
    for index, (item, info) in enumerate(verified):
        row = existing.get(item.object_key)
        if row is None:
            row = PostMedia(
                post_id=post.id,
                object_key=item.object_key,
                media_type=item.media_type,
                mime_type=item.mime_type,
                size_bytes=int(info.get("size") or item.size_bytes),
                original_name=item.original_name,
                sort_order=index,
                created_at=now,
            )
            post.media.append(row)
        else:
            row.media_type = item.media_type
            row.mime_type = item.mime_type
            row.size_bytes = int(info.get("size") or item.size_bytes)
            row.original_name = item.original_name
            row.sort_order = index
    post.media.sort(key=lambda item: item.sort_order)
    return removed_keys


def collect_comment_subtree(db: Session, root_id: int) -> list[Comment]:
    """Return the root comment and all of its descendants."""
    root = db.get(Comment, root_id)
    if root is None:
        return []
    all_comments = list(
        db.scalars(select(Comment).where(Comment.post_id == root.post_id)).all()
    )
    children: dict[int, list[Comment]] = {}
    for item in all_comments:
        if item.parent_id is not None:
            children.setdefault(item.parent_id, []).append(item)

    ordered: list[Comment] = []
    stack = [root]
    while stack:
        node = stack.pop()
        ordered.append(node)
        stack.extend(children.get(node.id, []))
    return ordered


def recompute_comment_count(db: Session, post_id: int) -> int:
    db.flush()
    count = int(
        db.scalar(
            select(func.count())
            .select_from(Comment)
            .where(Comment.post_id == post_id, Comment.deleted_at.is_(None))
        )
        or 0
    )
    post = db.get(Post, post_id)
    if post is not None:
        post.comment_count = count
    return count


def comment_tree(
    db: Session,
    post: Post,
    current_user_id: int | None,
    *,
    include_deleted: bool = False,
) -> list[dict[str, Any]]:
    stmt = (
        select(Comment)
        .options(selectinload(Comment.author), selectinload(Comment.bot))
        .where(Comment.post_id == post.id)
        .order_by(Comment.created_at.asc(), Comment.id.asc())
    )
    if not include_deleted:
        stmt = stmt.where(Comment.deleted_at.is_(None))
    comments = list(db.scalars(stmt).all())
    by_parent: dict[int, list[Comment]] = {}
    roots: list[Comment] = []
    for comment in comments:
        if comment.parent_id is None:
            roots.append(comment)
        else:
            by_parent.setdefault(comment.parent_id, []).append(comment)

    result: list[dict[str, Any]] = []
    for root in sorted(roots, key=lambda c: (c.created_at, c.id), reverse=True):
        replies = [
            serialize_comment(
                reply, current_user_id=current_user_id, post_author_id=post.user_id
            )
            for reply in by_parent.get(root.id, [])
        ]
        result.append(
            serialize_comment(
                root,
                current_user_id=current_user_id,
                post_author_id=post.user_id,
                replies=replies,
            )
        )
    return result
