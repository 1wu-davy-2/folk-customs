from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import oss_storage
from ..config import settings
from ..constants import CATEGORY_MAP, MEDIA_KEY_RE
from ..database import get_db
from ..deps import get_current_user, get_current_user_optional
from ..models import Follow, Post, PostBookmark, PostLike, PostMedia, User, utcnow
from ..schemas import PostCreateIn, PostMediaIn, PostUpdateIn
from ..serializers import hot_score, serialize_post
from ..services import get_post_or_none, viewer_sets

router = APIRouter(prefix="/posts", tags=["posts"])


def _hydrate_post(
    db: Session, post: Post, current: User | None, *, include_content: bool = True
) -> dict:
    liked, bookmarked, following = viewer_sets(db, current.id if current else None)
    guest = current is None
    return serialize_post(
        post,
        current_user_id=current.id if current else None,
        liked_ids=liked,
        bookmarked_ids=bookmarked,
        following_ids=following,
        include_content=include_content,
        guest=guest,
    )


def _verify_media_inputs(
    current: User, media_inputs: list[PostMediaIn]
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
        if not match or int(match.group(1)) != current.id:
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


@router.get("")
def list_posts(
    sort: str = Query("latest"),
    category: str | None = Query(None),
    q: str | None = Query(None, max_length=80),
    author_id: int | None = Query(None),
    bookmarked: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_db),
    current: User | None = Depends(get_current_user_optional),
):
    if sort not in {"latest", "hot", "following"}:
        raise HTTPException(status_code=400, detail="不支持的排序方式")
    if sort == "following" and current is None:
        raise HTTPException(status_code=401, detail="登录后才能查看关注动态")
    if bookmarked and current is None:
        raise HTTPException(status_code=401, detail="登录后才能查看我的瓜筐")
    if category and category not in CATEGORY_MAP:
        raise HTTPException(status_code=400, detail="未知的瓜田分区")

    liked, bookmarked_ids, following_ids = viewer_sets(db, current.id if current else None)
    posts = list(
        db.scalars(
            select(Post)
            .options(selectinload(Post.author), selectinload(Post.media))
            .order_by(Post.created_at.desc(), Post.id.desc())
            .limit(2000)
        ).all()
    )
    if current is None or not current.is_admin:
        posts = [p for p in posts if p.deleted_at is None and p.takedown_at is None]

    if category:
        posts = [p for p in posts if p.category == category]
    if author_id is not None:
        posts = [p for p in posts if p.user_id == author_id]
    if bookmarked:
        posts = [p for p in posts if p.id in bookmarked_ids]
    if sort == "following":
        posts = [p for p in posts if p.user_id in following_ids]
    if q and q.strip():
        terms = [term.lower() for term in q.strip().split() if term]
        filtered = []
        for post in posts:
            tags = post.tags if isinstance(post.tags, list) else []
            cat = CATEGORY_MAP.get(post.category, {})
            haystack = " ".join(
                [
                    post.title,
                    post.content,
                    " ".join(str(t) for t in tags),
                    str(cat.get("label", "")),
                    post.author.username,
                ]
            ).lower()
            if all(term in haystack for term in terms):
                filtered.append(post)
        posts = filtered

    if sort == "hot":
        now = utcnow()
        posts.sort(key=lambda p: (hot_score(p, now), p.created_at, p.id), reverse=True)
    else:
        posts.sort(key=lambda p: (p.created_at, p.id), reverse=True)

    total = len(posts)
    start = (page - 1) * page_size
    page_items = posts[start : start + page_size]
    now = utcnow()
    items = [
        serialize_post(
            post,
            current_user_id=current.id if current else None,
            liked_ids=liked,
            bookmarked_ids=bookmarked_ids,
            following_ids=following_ids,
            include_content=False,
            now=now,
            guest=current is None,
        )
        for post in page_items
    ]
    return {
        "items": items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": start + len(page_items) < total,
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def create_post(
    payload: PostCreateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    verified_media = _verify_media_inputs(current, payload.media)
    now = utcnow()
    post = Post(
        user_id=current.id,
        title=payload.title,
        content=payload.content,
        category=payload.category,
        tags=payload.tags,
        created_at=now,
        updated_at=now,
    )
    db.add(post)
    db.flush()
    for index, (item, info) in enumerate(verified_media):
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
    db.commit()
    fresh = get_post_or_none(db, post.id)
    assert fresh is not None
    return {"post": _hydrate_post(db, fresh, current)}


@router.get("/{post_id}")
def get_post(
    post_id: int,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_current_user_optional),
):
    include_hidden = bool(current and current.is_admin)
    post = get_post_or_none(db, post_id, include_hidden=include_hidden)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    if post.deleted_at is None and post.takedown_at is None:
        post.view_count += 1
        db.commit()
        db.refresh(post)
    return {"post": _hydrate_post(db, post, current)}


@router.patch("/{post_id}")
def update_post(
    post_id: int,
    payload: PostUpdateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    post = get_post_or_none(db, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    if post.user_id != current.id:
        raise HTTPException(status_code=403, detail="只能编辑自己发布的瓜")
    if payload.title is not None:
        post.title = payload.title
    if payload.content is not None:
        post.content = payload.content
    if payload.category is not None:
        post.category = payload.category
    if payload.tags is not None:
        post.tags = payload.tags
    post.updated_at = utcnow()
    db.commit()
    fresh = get_post_or_none(db, post.id)
    assert fresh is not None
    return {"post": _hydrate_post(db, fresh, current)}


@router.delete("/{post_id}")
def delete_post(
    post_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    post = get_post_or_none(db, post_id, include_hidden=current.is_admin)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    if post.user_id != current.id and not current.is_admin:
        raise HTTPException(status_code=403, detail="只能删除自己发布的瓜")
    if post.deleted_at is None:
        post.deleted_at = utcnow()
        post.deleted_by = current.id
        db.commit()
    return {"ok": True}


@router.post("/{post_id}/like")
def like_post(
    post_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    post = get_post_or_none(db, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    existing = db.scalars(
        select(PostLike).where(PostLike.post_id == post.id, PostLike.user_id == current.id)
    ).first()
    if not existing:
        db.add(PostLike(post_id=post.id, user_id=current.id))
        post.like_count += 1
        db.commit()
    return {"liked": True, "like_count": post.like_count}


@router.delete("/{post_id}/like")
def unlike_post(
    post_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    post = get_post_or_none(db, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    existing = db.scalars(
        select(PostLike).where(PostLike.post_id == post.id, PostLike.user_id == current.id)
    ).first()
    if existing:
        db.delete(existing)
        post.like_count = max(0, post.like_count - 1)
        db.commit()
    return {"liked": False, "like_count": post.like_count}


@router.post("/{post_id}/bookmark")
def bookmark_post(
    post_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    post = get_post_or_none(db, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    existing = db.scalars(
        select(PostBookmark).where(
            PostBookmark.post_id == post.id, PostBookmark.user_id == current.id
        )
    ).first()
    if not existing:
        db.add(PostBookmark(post_id=post.id, user_id=current.id))
        post.bookmark_count += 1
        db.commit()
    return {"bookmarked": True, "bookmark_count": post.bookmark_count}


@router.delete("/{post_id}/bookmark")
def unbookmark_post(
    post_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    post = get_post_or_none(db, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    existing = db.scalars(
        select(PostBookmark).where(
            PostBookmark.post_id == post.id, PostBookmark.user_id == current.id
        )
    ).first()
    if existing:
        db.delete(existing)
        post.bookmark_count = max(0, post.bookmark_count - 1)
        db.commit()
    return {"bookmarked": False, "bookmark_count": post.bookmark_count}