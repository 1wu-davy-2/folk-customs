from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from . import oss_storage
from .constants import CATEGORY_MAP, MEDIA_TOKEN_RE
from .models import BotUser, Comment, Notification, Post, PostMedia, User, utcnow


def iso(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def user_private(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "phone": user.phone,
        "role": user.role,
        "is_admin": user.is_admin,
        "is_active": user.is_active,
        "avatar_color": user.avatar_color,
        "bio": user.bio,
        "is_bot": user.role == "bot",
        "created_at": iso(user.created_at),
    }


def user_public(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "avatar_color": user.avatar_color,
        "bio": user.bio,
        "is_bot": user.role == "bot",
        "created_at": iso(user.created_at),
    }


def serialize_bot_author(bot: BotUser) -> dict[str, Any]:
    return {
        "id": -bot.id,
        "username": bot.username,
        "avatar_color": bot.avatar_color,
        "bio": bot.bio,
        "is_bot": True,
    }


def comment_author(comment: Comment) -> dict[str, Any]:
    if comment.bot is not None:
        return serialize_bot_author(comment.bot)
    if comment.author is not None:
        return user_public(comment.author)
    return {"id": None, "username": "已注销", "avatar_color": "#999999", "bio": "", "is_bot": False}


def make_excerpt(content: str, limit: int = 126) -> str:
    compact = " ".join(MEDIA_TOKEN_RE.sub("", content).split())
    if len(compact) <= limit:
        return compact
    return compact[:limit].rstrip("，。！？,.!?") + "…"


def category_info(key: str) -> dict[str, str]:
    return CATEGORY_MAP.get(
        key,
        {"key": key, "label": "随手一瓜", "emoji": "🍉", "color": "#1F6D52", "desc": ""},
    )


def serialize_media(media: PostMedia) -> dict[str, Any]:
    return {
        "id": media.id,
        "object_key": media.object_key,
        "media_type": media.media_type,
        "mime_type": media.mime_type,
        "size_bytes": media.size_bytes,
        "original_name": media.original_name,
        "url": oss_storage.signed_get_url(media.object_key),
    }


def guest_preview(content: str) -> str:
    """Short, non-revealing preview for anonymous visitors."""
    compact = " ".join(MEDIA_TOKEN_RE.sub("", content).split())
    if len(compact) <= 120:
        cut = max(1, int(len(compact) * 0.6))
        return compact[:cut].rstrip("，。！？,.!?") + "…"
    return make_excerpt(compact, 110)


def post_status(post: Post) -> str:
    if post.deleted_at is not None:
        return "deleted"
    if post.takedown_at is not None:
        return "takedown"
    return "active"


def serialize_post(
    post: Post,
    *,
    current_user_id: int | None = None,
    liked_ids: set[int] | None = None,
    bookmarked_ids: set[int] | None = None,
    following_ids: set[int] | None = None,
    include_content: bool = False,
    now: datetime | None = None,
    guest: bool = False,
) -> dict[str, Any]:
    liked_ids = liked_ids or set()
    bookmarked_ids = bookmarked_ids or set()
    following_ids = following_ids or set()
    cat = category_info(post.category)
    tags = post.tags if isinstance(post.tags, list) else []
    status = post_status(post)
    excerpt = make_excerpt(post.content, 44) if guest else make_excerpt(post.content)
    data: dict[str, Any] = {
        "id": post.id,
        "title": post.title,
        "excerpt": excerpt,
        "category": post.category,
        "category_label": cat["label"],
        "category_emoji": cat["emoji"],
        "category_color": cat["color"],
        "tags": tags,
        "view_count": post.view_count,
        "like_count": post.like_count,
        "comment_count": post.comment_count,
        "bookmark_count": post.bookmark_count,
        "created_at": iso(post.created_at),
        "updated_at": iso(post.updated_at),
        "is_deleted": post.deleted_at is not None,
        "deleted_at": iso(post.deleted_at),
        "is_takedown": post.takedown_at is not None and post.deleted_at is None,
        "takedown_at": iso(post.takedown_at),
        "takedown_reason": post.takedown_reason,
        "status": status,
        "locked": bool(guest),
        "author": user_public(post.author) if post.author is not None else None,
        "liked": post.id in liked_ids,
        "bookmarked": post.id in bookmarked_ids,
        "following_author": post.user_id in following_ids,
        "is_owner": current_user_id is not None and post.user_id == current_user_id,
        "hot_score": round(hot_score(post, now or utcnow()), 4),
        "media": [] if guest else [serialize_media(item) for item in (post.media or [])],
    }
    if guest:
        if include_content:
            data["content"] = guest_preview(post.content)
    elif include_content:
        data["content"] = post.content
    return data


def serialize_comment(
    comment: Comment,
    *,
    current_user_id: int | None,
    post_author_id: int,
    replies: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    is_deleted = comment.deleted_at is not None
    is_bot = comment.bot_id is not None
    can_delete = (
        current_user_id is not None
        and not is_deleted
        and (comment.user_id == current_user_id or post_author_id == current_user_id)
    )
    return {
        "id": comment.id,
        "post_id": comment.post_id,
        "content": comment.content,
        "parent_id": comment.parent_id,
        "reply_to_username": comment.reply_to_username,
        "created_at": iso(comment.created_at),
        "is_deleted": is_deleted,
        "deleted_at": iso(comment.deleted_at),
        "author": comment_author(comment),
        "is_bot": is_bot,
        "is_owner": current_user_id is not None and comment.user_id == current_user_id,
        "can_delete": can_delete,
        "is_post_author": comment.user_id == post_author_id,
        **({"replies": replies} if replies is not None else {}),
    }


def serialize_admin_user(
    user: User, *, post_count: int = 0, comment_count: int = 0
) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "email": user.email,
        "phone": user.phone,
        "role": user.role,
        "is_admin": user.is_admin,
        "is_active": user.is_active,
        "email_verified": user.email_verified,
        "avatar_color": user.avatar_color,
        "bio": user.bio,
        "created_at": iso(user.created_at),
        "post_count": post_count,
        "comment_count": comment_count,
    }


def serialize_admin_comment(comment: Comment) -> dict[str, Any]:
    return {
        "id": comment.id,
        "post_id": comment.post_id,
        "post_title": comment.post.title if comment.post is not None else "",
        "content": comment.content,
        "parent_id": comment.parent_id,
        "reply_to_username": comment.reply_to_username,
        "created_at": iso(comment.created_at),
        "is_deleted": comment.deleted_at is not None,
        "deleted_at": iso(comment.deleted_at),
        "deleted_by": comment.deleted_by,
        "author": comment_author(comment),
        "is_bot": comment.bot_id is not None,
    }


def hot_score(post: Post, now: datetime | None = None) -> float:
    now = now or utcnow()
    age_hours = max((now - post.created_at).total_seconds() / 3600.0, 0.0)
    engagement = post.like_count * 3 + post.comment_count * 4 + post.view_count * 0.08 + 1
    return engagement / ((age_hours + 2) ** 0.45)


def _notification_image_key(item: object) -> str:
    if isinstance(item, str):
        return item
    if isinstance(item, dict):
        return str(item.get("object_key") or "")
    return ""


def _notification_images_raw(notification: Notification) -> list[dict[str, str]]:
    images = notification.images
    if not images:
        return []
    result: list[dict[str, str]] = []
    for item in images:
        if isinstance(item, str):
            result.append({"object_key": item, "original_name": "", "mime_type": ""})
        elif isinstance(item, dict):
            result.append(
                {
                    "object_key": str(item.get("object_key") or ""),
                    "original_name": str(item.get("original_name") or ""),
                    "mime_type": str(item.get("mime_type") or ""),
                }
            )
    return result


def notification_effective_status(
    notification: Notification, now: datetime | None = None
) -> str:
    now = now or utcnow()
    if not notification.is_active:
        return "inactive"
    if notification.start_at is not None and now < notification.start_at:
        return "scheduled"
    if notification.end_at is not None and now >= notification.end_at:
        return "ended"
    return "active"


def serialize_notification(
    notification: Notification,
    *,
    read_count: int | None = None,
    created_by_name: str | None = None,
    now: datetime | None = None,
) -> dict[str, Any]:
    images = _notification_images_raw(notification)
    return {
        "id": notification.id,
        "title": notification.title,
        "content": notification.content,
        "level": notification.level,
        "is_active": notification.is_active,
        "created_by": notification.created_by,
        "created_by_name": created_by_name,
        "created_at": iso(notification.created_at),
        "updated_at": iso(notification.updated_at),
        "start_at": iso(notification.start_at),
        "end_at": iso(notification.end_at),
        "effective_status": notification_effective_status(notification, now),
        "images": [
            {
                "object_key": img["object_key"],
                "url": oss_storage.signed_get_url(img["object_key"]) or "",
                "original_name": img["original_name"],
                "mime_type": img["mime_type"],
            }
            for img in images
        ],
        "read_count": int(read_count or 0),
    }


def serialize_user_notification(notification: Notification) -> dict[str, Any]:
    images: list[dict[str, str]] = []
    for img in _notification_images_raw(notification):
        url = oss_storage.signed_get_url(img["object_key"]) or ""
        if not url:
            continue
        images.append({"url": url, "original_name": img["original_name"]})
    return {
        "id": notification.id,
        "title": notification.title,
        "content": notification.content,
        "level": notification.level,
        "created_at": iso(notification.created_at),
        "start_at": iso(notification.start_at),
        "end_at": iso(notification.end_at),
        "images": images,
    }