from __future__ import annotations

from collections import Counter

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from ..constants import CATEGORIES
from ..database import get_db
from ..models import Comment, Post, User

router = APIRouter(tags=["meta"])


@router.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        raise HTTPException(status_code=503, detail="数据库连接异常")
    return {"status": "ok", "database": "connected", "app": "瓜田 GUA TIAN"}


@router.get("/meta")
def meta(db: Session = Depends(get_db)):
    active_posts = list(
        db.scalars(
            select(Post).where(Post.deleted_at.is_(None), Post.takedown_at.is_(None))
        ).all()
    )
    tags_counter: Counter[str] = Counter()
    for post in active_posts:
        tags = post.tags if isinstance(post.tags, list) else []
        for tag in tags:
            if isinstance(tag, str) and tag.strip():
                tags_counter[tag.strip()] += 1
    hot_tags = [
        {"name": name, "count": count} for name, count in tags_counter.most_common(10)
    ]
    stats = {
        "users": int(
            db.scalar(
                select(func.count()).select_from(User).where(User.role != "bot")
            )
            or 0
        ),
        "posts": len(active_posts),
        "comments": int(
            db.scalar(
                select(func.count())
                .select_from(Comment)
                .where(Comment.deleted_at.is_(None))
            )
            or 0
        ),
        "likes": int(
            db.scalar(
                select(func.coalesce(func.sum(Post.like_count), 0))
                .where(Post.deleted_at.is_(None), Post.takedown_at.is_(None))
            )
            or 0
        ),
    }
    return {
        "categories": CATEGORIES,
        "hot_tags": hot_tags,
        "stats": stats,
        "slogan": "今天的瓜，趁热吃。",
    }