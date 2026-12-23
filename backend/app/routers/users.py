from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from ..constants import AVATAR_COLORS
from ..database import get_db
from ..deps import get_current_user, get_current_user_optional
from ..models import Follow, Post, User
from ..schemas import ProfileUpdateIn
from ..serializers import user_private, user_public

router = APIRouter(prefix="/users", tags=["users"])


def _follower_count(db: Session, user_id: int) -> int:
    return int(
        db.scalar(select(func.count()).select_from(Follow).where(Follow.following_id == user_id))
        or 0
    )


def _active_posts(db: Session, user_id: int) -> list[Post]:
    return list(
        db.scalars(
            select(Post).where(
                Post.user_id == user_id,
                Post.deleted_at.is_(None),
                Post.takedown_at.is_(None),
            )
        ).all()
    )


@router.get("/suggestions")
def suggestions(
    limit: int = 4,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_current_user_optional),
):
    limit = max(1, min(limit, 8))
    following_ids: set[int] = set()
    if current:
        following_ids = set(
            db.scalars(select(Follow.following_id).where(Follow.follower_id == current.id)).all()
        )
    users = list(
        db.scalars(select(User).options(selectinload(User.posts))).all()
    )
    ranked = []
    for user in users:
        if current and user.id == current.id:
            continue
        if user.role == "bot":
            continue
        if not user.is_active:
            continue
        if user.id in following_ids:
            continue
        active_posts = [
            p for p in user.posts if p.deleted_at is None and p.takedown_at is None
        ]
        if not active_posts:
            continue
        likes = sum(p.like_count for p in active_posts)
        score = likes * 2 + len(active_posts) * 6 + _follower_count(db, user.id) * 3
        ranked.append((score, user, likes, len(active_posts)))
    ranked.sort(key=lambda item: (-item[0], item[1].id))
    return {
        "items": [
            {
                **user_public(user),
                "post_count": post_count,
                "likes_received": likes,
                "followers": _follower_count(db, user.id),
                "is_following": False,
            }
            for _, user, likes, post_count in ranked[:limit]
        ]
    }


@router.patch("/me")
def update_me(
    payload: ProfileUpdateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    if payload.username is not None and payload.username.lower() != current.username.lower():
        exists = db.scalars(
            select(User).where(
                func.lower(User.username) == payload.username.lower(),
                User.id != current.id,
            )
        ).first()
        if exists:
            raise HTTPException(status_code=409, detail="这个昵称已经被占了，换一个试试")
        current.username = payload.username
    if payload.phone is not None and payload.phone != current.phone:
        exists = db.scalars(
            select(User).where(
                User.phone == payload.phone,
                User.id != current.id,
            )
        ).first()
        if exists:
            raise HTTPException(status_code=409, detail="这个手机号已经被使用了")
        current.phone = payload.phone
    if payload.bio is not None:
        current.bio = payload.bio
    if payload.avatar_color is not None:
        if payload.avatar_color.upper() not in AVATAR_COLORS:
            raise HTTPException(status_code=400, detail="请选择瓜田提供的头像颜色")
        current.avatar_color = payload.avatar_color.upper()
    db.commit()
    db.refresh(current)
    return {"user": user_private(current)}


@router.get("/{user_id}")
def get_profile(
    user_id: int,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_current_user_optional),
):
    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise HTTPException(status_code=404, detail="这位瓜友好像已经搬走了")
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
    likes_received = int(
        db.scalar(
            select(func.coalesce(func.sum(Post.like_count), 0))
            .where(
                Post.user_id == user.id,
                Post.deleted_at.is_(None),
                Post.takedown_at.is_(None),
            )
        )
        or 0
    )
    followers = _follower_count(db, user.id)
    following = int(
        db.scalar(select(func.count()).select_from(Follow).where(Follow.follower_id == user.id))
        or 0
    )
    is_following = False
    if current and current.id != user.id:
        link = db.scalars(
            select(Follow).where(
                Follow.follower_id == current.id, Follow.following_id == user.id
            )
        ).first()
        is_following = link is not None
    return {
        **user_public(user),
        "stats": {
            "posts": post_count,
            "likes_received": likes_received,
            "followers": followers,
            "following": following,
        },
        "is_me": bool(current and current.id == user.id),
        "is_following": is_following,
    }


@router.post("/{user_id}/follow")
def follow_user(
    user_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    target = db.get(User, user_id)
    if not target or not target.is_active:
        raise HTTPException(status_code=404, detail="这位瓜友好像已经搬走了")
    if target.role == "bot":
        raise HTTPException(status_code=400, detail="系统机器人无需关注")
    if target.id == current.id:
        raise HTTPException(status_code=400, detail="不能关注自己哦")
    exists = db.scalars(
        select(Follow).where(Follow.follower_id == current.id, Follow.following_id == target.id)
    ).first()
    if not exists:
        db.add(Follow(follower_id=current.id, following_id=target.id))
        db.commit()
    return {"following": True, "follower_count": _follower_count(db, target.id)}


@router.delete("/{user_id}/follow")
def unfollow_user(
    user_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    target = db.get(User, user_id)
    if not target or not target.is_active:
        raise HTTPException(status_code=404, detail="这位瓜友好像已经搬走了")
    exists = db.scalars(
        select(Follow).where(Follow.follower_id == current.id, Follow.following_id == target.id)
    ).first()
    if exists:
        db.delete(exists)
        db.commit()
    return {"following": False, "follower_count": _follower_count(db, target.id)}
