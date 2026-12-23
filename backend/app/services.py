from __future__ import annotations

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from .models import Comment, Follow, Post, PostBookmark, PostLike, User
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
