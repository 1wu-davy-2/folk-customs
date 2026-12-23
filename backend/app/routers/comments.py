from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..database import get_db
from ..deps import get_current_user, get_current_user_optional
from ..models import Comment, User, utcnow
from ..schemas import CommentCreateIn
from ..serializers import serialize_comment
from ..services import (
    collect_comment_subtree,
    comment_tree,
    get_post_or_none,
    recompute_comment_count,
)

router = APIRouter(tags=["comments"])


@router.get("/posts/{post_id}/comments")
def list_comments(
    post_id: int,
    db: Session = Depends(get_db),
    current: User | None = Depends(get_current_user_optional),
):
    post = get_post_or_none(db, post_id, include_hidden=bool(current and current.is_admin))
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    if current is None:
        return {"items": [], "total": post.comment_count, "locked": True}
    items = comment_tree(db, post, current.id, include_deleted=current.is_admin)
    total = sum(1 + len(item.get("replies", [])) for item in items)
    return {"items": items, "total": total, "locked": False}


@router.post("/posts/{post_id}/comments", status_code=status.HTTP_201_CREATED)
def create_comment(
    post_id: int,
    payload: CommentCreateIn,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    post = get_post_or_none(db, post_id, include_hidden=current.is_admin)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")

    parent_id: int | None = None
    reply_to_username: str | None = None
    if payload.parent_id is not None:
        parent = db.scalar(
            select(Comment)
            .options(selectinload(Comment.author), selectinload(Comment.bot))
            .where(Comment.id == payload.parent_id, Comment.deleted_at.is_(None))
        )
        if not parent or parent.post_id != post.id:
            raise HTTPException(status_code=400, detail="要回复的评论不存在")
        parent_id = parent.parent_id if parent.parent_id is not None else parent.id
        if parent.author is not None:
            reply_to_username = parent.author.username
        elif parent.bot is not None:
            reply_to_username = parent.bot.username

    comment = Comment(
        post_id=post.id,
        user_id=current.id,
        parent_id=parent_id,
        reply_to_username=reply_to_username,
        content=payload.content,
    )
    db.add(comment)
    post.comment_count += 1
    db.commit()
    db.refresh(comment)
    fresh = db.scalar(
        select(Comment)
        .options(selectinload(Comment.author), selectinload(Comment.bot))
        .where(Comment.id == comment.id)
    )
    assert fresh is not None
    return {
        "comment": serialize_comment(
            fresh,
            current_user_id=current.id,
            post_author_id=post.user_id,
            replies=[],
        ),
        "comment_count": post.comment_count,
    }


@router.delete("/comments/{comment_id}")
def delete_comment(
    comment_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    comment = db.get(Comment, comment_id)
    if not comment:
        raise HTTPException(status_code=404, detail="评论已经不存在了")
    post = get_post_or_none(db, comment.post_id, include_hidden=current.is_admin)
    if not post:
        raise HTTPException(status_code=404, detail="这颗瓜已经不在了")
    if (
        comment.user_id != current.id
        and post.user_id != current.id
        and not current.is_admin
    ):
        raise HTTPException(status_code=403, detail="只能删除自己的评论或自己帖子下的评论")

    now = utcnow()
    subtree = collect_comment_subtree(db, comment_id)
    for item in subtree:
        if item.deleted_at is None:
            item.deleted_at = now
            item.deleted_by = current.id
    comment_count = recompute_comment_count(db, post.id)
    db.commit()
    return {"ok": True, "comment_count": comment_count}
