"""Zombie bot users: independent storage, seeded interactions and scheduled ticks.

Bots are stored in ``bot_users`` and are never written to ``users``. Likes and
comments reference a bot via ``bot_id`` (``user_id`` stays NULL). All scheduler
entry points are safe to call from multiple workers; a database lock in
``scheduler_locks`` keeps only one effective seed/tick per interval.
"""

from __future__ import annotations

import os
import random
import socket
import uuid
from datetime import timedelta

from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .config import bots_env
from .database import SessionLocal
from .models import BotUser, Comment, Post, PostLike, SchedulerLock, utcnow

# Built-in bot roster. Usernames must not collide with real seed users.
BOTS: list[dict[str, str]] = [
    {"username": "晚风过客", "avatar_color": "#2F64A8", "bio": "路过凑个热闹，随手点个赞。", "persona": "lurker"},
    {"username": "吃瓜群众甲", "avatar_color": "#E4573C", "bio": "板凳已搬好，就等后续。", "persona": "onlooker"},
    {"username": "巷口旁听生", "avatar_color": "#1F6D52", "bio": "听一耳朵再走。", "persona": "listener"},
    {"username": "板凳还没坐热", "avatar_color": "#C58B22", "bio": "永远在吃瓜第一排。", "persona": "front_row"},
    {"username": "弹幕小能手", "avatar_color": "#67558F", "bio": "弹幕比正文先到。", "persona": "commenter"},
    {"username": "奶茶去冰", "avatar_color": "#C15E70", "bio": "三分糖，十分熟。", "persona": "relaxed"},
    {"username": "深夜潜水员", "avatar_color": "#3F3A4C", "bio": "凌晨上线，白天隐身。", "persona": "night_owl"},
    {"username": "树洞回声", "avatar_color": "#7A6247", "bio": "听完故事留个印。", "persona": "echo"},
    {"username": "电梯吃瓜人", "avatar_color": "#2F64A8", "bio": "电梯里的消息最灵通。", "persona": "neighbor"},
    {"username": "键盘观察员", "avatar_color": "#1F6D52", "bio": "只记录，不站队。", "persona": "observer"},
    {"username": "过路锦鲤", "avatar_color": "#E4573C", "bio": "顺手蹭一蹭好运。", "persona": "lucky"},
    {"username": "阳台听风", "avatar_color": "#C58B22", "bio": "风吹来什么瓜听什么。", "persona": "wind"},
    {"username": "摸鱼标配", "avatar_color": "#67558F", "bio": "带薪摸鱼，带瓜上班。", "persona": "slacker"},
    {"username": "瓜子续杯", "avatar_color": "#C15E70", "bio": "嗑瓜子是正经事。", "persona": "seeds"},
    {"username": "路灯下的猫", "avatar_color": "#3F3A4C", "bio": "蹲在路边看故事。", "persona": "cat"},
    {"username": "周三下午茶", "avatar_color": "#7A6247", "bio": "配瓜配茶刚刚好。", "persona": "tea"},
    {"username": "追剧弹幕君", "avatar_color": "#2F64A8", "bio": "剧情发展必须发言。", "persona": "drama"},
    {"username": "路过打个卡", "avatar_color": "#1F6D52", "bio": "脚印留下，瓜带走。", "persona": "checkin"},
    {"username": "围观群众乙", "avatar_color": "#C58B22", "bio": "不发言，先围观。", "persona": "crowd"},
    {"username": "夜里emo怪", "avatar_color": "#67558F", "bio": "半夜容易被故事打动。", "persona": "emo"},
]

# Natural, varied Chinese gossip comments (6-45 chars).
COMMENT_TEMPLATES: list[str] = [
    "前排围观，这瓜看着保熟。",
    "等等，我先把板凳搬过来。",
    "这个反转有点没想到啊。",
    "真实到了，换我我也会这样。",
    "有没有人说一下后面怎么样了？",
    "哈哈哈哈笑死，代入了。",
    "温柔的人果然会遇到温柔的事。",
    "蹲一个后续，别太监了。",
    "这细节也太真实了吧。",
    "看完默默点了个赞。",
    "八卦可以吃，情绪要稳住。",
    "建议把这个故事拍成短剧。",
    "我嗑到了，谁懂。",
    "楼下阿姨这种人真的很暖。",
    "职场套路深，下班最踏实。",
    "青春这种东西，看别人的最甜。",
    "笑死，这人的反射弧有点长。",
    "先马住，慢慢消化。",
    "这届网友观察力可以。",
    "半夜刷到，难怪睡不着。",
    "合理怀疑作者在我家装了摄像头。",
    "暖心结尾，好评送上。",
    "要是我遇到这事，估计也愣了。",
    "评论区比正文还精彩。",
    "今天的瓜，确实趁热吃了。",
    "有点感动，但不多，先吃瓜子。",
    "求楼主更新后续进展。",
    "这操作属于是意想不到。",
    "路过留个脚印，默默吃瓜。",
    "人间百态，各有各的故事。",
    "看完心情复杂，来根雪糕。",
    "这反转我给满分不怕骄傲。",
]


def ensure_bots(db: Session) -> int:
    """Idempotently upsert the built-in bot roster; returns newly created count."""
    existing = {b.username for b in db.scalars(select(BotUser)).all()}
    created = 0
    for spec in BOTS:
        if spec["username"] not in existing:
            db.add(BotUser(**spec, is_active=True))
            created += 1
    if created:
        db.flush()
    return created


def normal_posts(db: Session) -> list[Post]:
    """Only posts that are neither soft-deleted nor takedown."""
    return list(
        db.scalars(
            select(Post).where(
                Post.deleted_at.is_(None), Post.takedown_at.is_(None)
            )
        ).all()
    )


def _sync_counts(db: Session, posts: list[Post]) -> None:
    for post in posts:
        post.like_count = int(
            db.scalar(
                select(func.count())
                .select_from(PostLike)
                .where(PostLike.post_id == post.id)
            )
            or 0
        )
        post.comment_count = int(
            db.scalar(
                select(func.count())
                .select_from(Comment)
                .where(Comment.post_id == post.id, Comment.deleted_at.is_(None))
            )
            or 0
        )


def _existing_bot_likes(db: Session) -> set[tuple[int, int]]:
    rows = db.execute(
        select(PostLike.post_id, PostLike.bot_id).where(PostLike.bot_id.is_not(None))
    ).all()
    return {(int(post_id), int(bot_id)) for post_id, bot_id in rows}


def run_bot_seed(db: Session, total_actions: int | None = None) -> dict:
    """Initial bot engagement. Idempotent: skips once any bot action exists."""
    bot_likes = int(
        db.scalar(
            select(func.count()).select_from(PostLike).where(PostLike.bot_id.is_not(None))
        )
        or 0
    )
    bot_comments = int(
        db.scalar(
            select(func.count()).select_from(Comment).where(Comment.bot_id.is_not(None))
        )
        or 0
    )
    if bot_likes > 0 or bot_comments > 0:
        return {"skipped": True, "likes": 0, "comments": 0, "actions": 0}

    env = bots_env()
    total = env["initial_actions"] if total_actions is None else total_actions
    ensure_bots(db)
    posts = normal_posts(db)
    bots = list(db.scalars(select(BotUser)).all())
    if not posts or not bots or total <= 0:
        return {"skipped": False, "likes": 0, "comments": 0, "actions": 0}

    rng = random.Random()
    likes = 0
    comments = 0
    affected: set[int] = set()
    used_pairs: set[tuple[int, int]] = set(_existing_bot_likes(db))
    used_templates: dict[int, set[str]] = {p.id: set() for p in posts}

    for _ in range(total):
        post = rng.choice(posts)
        if rng.random() < 0.6:
            candidates = [b for b in bots if (post.id, b.id) not in used_pairs]
            if not candidates:
                continue
            bot = rng.choice(candidates)
            used_pairs.add((post.id, bot.id))
            db.add(PostLike(post_id=post.id, bot_id=bot.id, created_at=utcnow()))
            likes += 1
        else:
            available = [t for t in COMMENT_TEMPLATES if t not in used_templates[post.id]]
            if not available:
                continue
            template = rng.choice(available)
            used_templates[post.id].add(template)
            bot = rng.choice(bots)
            db.add(
                Comment(
                    post_id=post.id,
                    bot_id=bot.id,
                    content=template,
                    created_at=utcnow(),
                )
            )
            comments += 1
        affected.add(post.id)

    db.flush()
    _sync_counts(db, [p for p in posts if p.id in affected])
    return {"skipped": False, "likes": likes, "comments": comments, "actions": likes + comments}


def run_bot_tick(db: Session, actions_per_tick: int | None = None) -> dict:
    """One incremental tick: at most N actions, one per post and one per bot."""
    env = bots_env()
    limit = env["actions_per_tick"] if actions_per_tick is None else actions_per_tick
    ensure_bots(db)
    posts = normal_posts(db)
    bots = list(db.scalars(select(BotUser)).all())
    if not posts or not bots or limit <= 0:
        return {"likes": 0, "comments": 0, "skipped": 0}

    rng = random.Random()
    shuffled_posts = posts[:]
    rng.shuffle(shuffled_posts)
    shuffled_bots = bots[:]
    rng.shuffle(shuffled_bots)

    likes = 0
    comments = 0
    skipped = 0
    affected: set[int] = set()
    used_bots: set[int] = set()
    existing_likes = _existing_bot_likes(db)
    used_templates: dict[int, set[str]] = {
        p.id: {c.content for c in p.comments if c.bot_id is not None} for p in posts
    }

    for post in shuffled_posts:
        if likes + comments >= limit:
            break
        available_bots = [b for b in shuffled_bots if b.id not in used_bots]
        if not available_bots:
            break
        bot = available_bots[0]
        if (post.id, bot.id) in existing_likes:
            skipped += 1
            continue
        if rng.random() < 0.6:
            db.add(PostLike(post_id=post.id, bot_id=bot.id, created_at=utcnow()))
            existing_likes.add((post.id, bot.id))
            likes += 1
        else:
            available = [t for t in COMMENT_TEMPLATES if t not in used_templates[post.id]]
            if not available:
                skipped += 1
                continue
            template = rng.choice(available)
            used_templates[post.id].add(template)
            db.add(
                Comment(
                    post_id=post.id,
                    bot_id=bot.id,
                    content=template,
                    created_at=utcnow(),
                )
            )
            comments += 1
        used_bots.add(bot.id)
        affected.add(post.id)

    db.flush()
    _sync_counts(db, [p for p in posts if p.id in affected])
    return {"likes": likes, "comments": comments, "skipped": skipped}


def _owner_id() -> str:
    return f"{socket.gethostname()}-{os.getpid()}-{uuid.uuid4().hex[:8]}"


def acquire_scheduler_lock(
    db: Session, name: str, owner: str, ttl_seconds: int
) -> bool:
    """Try to take a named DB lock. False when another worker still holds it."""
    now = utcnow()
    until = now + timedelta(seconds=max(10, ttl_seconds))
    existing = db.get(SchedulerLock, name)
    if existing is None:
        db.add(SchedulerLock(name=name, owner=owner, locked_until=until))
        try:
            db.commit()
            return True
        except IntegrityError:
            db.rollback()
            db.expunge_all()
    result = db.execute(
        update(SchedulerLock)
        .where(SchedulerLock.name == name, SchedulerLock.locked_until < now)
        .values(owner=owner, locked_until=until)
    )
    return result.rowcount == 1


def run_locked_seed() -> dict | None:
    """Run the seed under the scheduler lock; None when the lock is held."""
    env = bots_env()
    with SessionLocal() as db:
        if not acquire_scheduler_lock(db, "bot_scheduler", _owner_id(), env["tick_seconds"]):
            return None
        result = run_bot_seed(db, env["initial_actions"])
        db.commit()
        return result


def run_locked_tick() -> dict | None:
    """Run one locked cycle (idempotent seed first, then incremental tick)."""
    env = bots_env()
    with SessionLocal() as db:
        if not acquire_scheduler_lock(db, "bot_scheduler", _owner_id(), env["tick_seconds"]):
            return None
        run_bot_seed(db, env["initial_actions"])
        result = run_bot_tick(db, env["actions_per_tick"])
        db.commit()
        return result
