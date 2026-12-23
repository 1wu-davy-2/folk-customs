from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse, PlainTextResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import oss_storage
from ..bot_guide import build_bot_guide, render_bot_guide_markdown
from ..constants import CATEGORY_MAP
from ..database import get_db
from ..deps import get_current_bot_key
from ..models import BotApiKey, Post, User, utcnow
from ..schemas import BotPostUpdateIn, PostCreateIn
from ..serializers import serialize_post, user_public
from ..services import (
    add_post_media,
    get_post_or_none,
    replace_post_media,
    verify_media_inputs,
)
from ..system_bot import ensure_system_bot_user, find_system_bot_user

router = APIRouter(prefix="/bot", tags=["bot"])


def _system_bot(db: Session) -> User:
    bot = find_system_bot_user(db)
    if bot is None:
        bot = ensure_system_bot_user(db)
        db.commit()
        db.refresh(bot)
    return bot


def _bot_post_dict(post: Post, bot_id: int) -> dict:
    return serialize_post(
        post,
        current_user_id=bot_id,
        include_content=True,
    )


def _own_post(db: Session, post_id: int, bot_id: int) -> Post:
    post = get_post_or_none(db, post_id, include_hidden=True)
    if post is None or post.user_id != bot_id:
        raise HTTPException(status_code=404, detail="这颗瓜不在了")
    return post


@router.get("")
def bot_index():
    return {
        "name": "瓜田 GUA TIAN 机器人接口",
        "guide": "/api/bot/guide",
        "guide_json": "/api/bot/guide?format=json",
        "openapi": "/api/openapi.json",
        "auth_header": "X-Bot-Key",
    }


@router.get(
    "/guide",
    summary="机器人接口手册（公开，供外部机器人 / AI Agent 读取）",
    responses={
        200: {
            "description": "Markdown 手册，或通过 ?format=json 获取结构化 JSON",
            "content": {
                "text/markdown": {"schema": {"type": "string"}},
                "application/json": {"schema": {"type": "object"}},
            },
        }
    },
)
def bot_guide(format: str = Query("markdown", description="markdown（默认）或 json")) -> Response:
    fmt = (format or "markdown").strip().lower()
    if fmt == "json":
        return JSONResponse(content=build_bot_guide())
    if fmt in {"markdown", "md"}:
        return PlainTextResponse(
            render_bot_guide_markdown(),
            media_type="text/markdown; charset=utf-8",
        )
    raise HTTPException(status_code=400, detail="format 仅支持 markdown 或 json")


@router.get("/me")
def bot_me(
    key: BotApiKey = Depends(get_current_bot_key),
    db: Session = Depends(get_db),
):
    bot = _system_bot(db)
    return {
        "bot_key": {
            "id": key.id,
            "name": key.name,
            "key_prefix": key.key_prefix,
        },
        "author": user_public(bot),
    }


@router.get("/posts")
def bot_list_posts(
    status_filter: str = Query("all", alias="status"),
    category: str | None = Query(None),
    q: str | None = Query(None, max_length=80),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    key: BotApiKey = Depends(get_current_bot_key),
    db: Session = Depends(get_db),
):
    if status_filter not in {"all", "active", "takedown", "deleted"}:
        raise HTTPException(status_code=400, detail="未知的帖子状态")
    if category and category not in CATEGORY_MAP:
        raise HTTPException(status_code=400, detail="未知的瓜田分区")
    bot = _system_bot(db)
    stmt = (
        select(Post)
        .options(selectinload(Post.author), selectinload(Post.media))
        .where(Post.user_id == bot.id)
    )
    if status_filter == "active":
        stmt = stmt.where(Post.deleted_at.is_(None), Post.takedown_at.is_(None))
    elif status_filter == "takedown":
        stmt = stmt.where(Post.takedown_at.is_not(None), Post.deleted_at.is_(None))
    elif status_filter == "deleted":
        stmt = stmt.where(Post.deleted_at.is_not(None))
    posts = list(db.scalars(stmt).all())

    if category:
        posts = [p for p in posts if p.category == category]
    if q and q.strip():
        terms = [term.lower() for term in q.strip().split() if term]
        filtered = []
        for post in posts:
            tags = post.tags if isinstance(post.tags, list) else []
            haystack = " ".join(
                [post.title, post.content, " ".join(str(t) for t in tags)]
            ).lower()
            if all(term in haystack for term in terms):
                filtered.append(post)
        posts = filtered

    posts.sort(key=lambda p: (p.created_at, p.id), reverse=True)
    total = len(posts)
    start = (page - 1) * page_size
    page_items = posts[start : start + page_size]
    return {
        "items": [_bot_post_dict(post, bot.id) for post in page_items],
        "total": total,
        "page": page,
        "page_size": page_size,
        "has_more": start + len(page_items) < total,
    }


@router.post("/posts", status_code=status.HTTP_201_CREATED)
def bot_create_post(
    payload: PostCreateIn,
    key: BotApiKey = Depends(get_current_bot_key),
    db: Session = Depends(get_db),
):
    bot = _system_bot(db)
    verified_media = verify_media_inputs(bot, payload.media)
    now = utcnow()
    post = Post(
        user_id=bot.id,
        title=payload.title,
        content=payload.content,
        category=payload.category,
        tags=payload.tags,
        created_at=now,
        updated_at=now,
    )
    db.add(post)
    db.flush()
    add_post_media(db, post, verified_media, now)
    db.commit()
    fresh = get_post_or_none(db, post.id, include_hidden=True)
    assert fresh is not None
    return {"post": _bot_post_dict(fresh, bot.id)}


@router.get("/posts/{post_id}")
def bot_get_post(
    post_id: int,
    key: BotApiKey = Depends(get_current_bot_key),
    db: Session = Depends(get_db),
):
    bot = _system_bot(db)
    post = _own_post(db, post_id, bot.id)
    return {"post": _bot_post_dict(post, bot.id)}


@router.patch("/posts/{post_id}")
def bot_update_post(
    post_id: int,
    payload: BotPostUpdateIn,
    key: BotApiKey = Depends(get_current_bot_key),
    db: Session = Depends(get_db),
):
    bot = _system_bot(db)
    post = _own_post(db, post_id, bot.id)
    if post.deleted_at is not None:
        raise HTTPException(status_code=409, detail="这颗瓜已删除，无法编辑")
    if post.takedown_at is not None:
        raise HTTPException(status_code=409, detail="这颗瓜已被管理员下架，无法编辑")
    removed_media_keys: list[str] = []
    if "media" in payload.model_fields_set:
        incoming_media = payload.media or []
        verified_media = verify_media_inputs(bot, incoming_media)
        removed_media_keys = replace_post_media(db, post, verified_media, utcnow())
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
    if removed_media_keys and oss_storage.is_enabled():
        for object_key in removed_media_keys:
            oss_storage.delete_object(object_key)
    fresh = get_post_or_none(db, post.id, include_hidden=True)
    assert fresh is not None
    return {"post": _bot_post_dict(fresh, bot.id)}


@router.delete("/posts/{post_id}")
def bot_delete_post(
    post_id: int,
    key: BotApiKey = Depends(get_current_bot_key),
    db: Session = Depends(get_db),
):
    bot = _system_bot(db)
    post = _own_post(db, post_id, bot.id)
    if post.deleted_at is None:
        post.deleted_at = utcnow()
        post.deleted_by = bot.id
        db.commit()
    return {"ok": True}