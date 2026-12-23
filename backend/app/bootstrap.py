from __future__ import annotations

from sqlalchemy import func, inspect, select, text
from sqlalchemy.orm import Session

from .config import settings
from .database import Base, SessionLocal, engine
from .models import Comment, Post, User
from .security import hash_password
from .seed import seed_if_empty
from .system_bot import ensure_system_bot_user


def _ensure_column(inspector, table: str, column: str, ddl: str) -> str | None:
    if table not in inspector.get_table_names():
        return None
    existing = {c["name"] for c in inspector.get_columns(table)}
    if column not in existing:
        return f"ALTER TABLE {table} ADD COLUMN {ddl}"
    return None


def _run_statements(statements: list[str], label: str) -> None:
    """Execute DDL one statement per transaction; failures are logged, data kept."""
    for statement in statements:
        try:
            with engine.begin() as connection:
                connection.execute(text(statement))
            print(f"[bootstrap] {label}: applied migration statement")
        except Exception as exc:  # keep existing data; report clearly
            print(f"[bootstrap] {label}: migration statement skipped: {exc}")


def run_migrations() -> None:
    """Lightweight additive migrations for existing databases.

    ``Base.metadata.create_all`` creates new tables (bot_users, scheduler_locks)
    but does not alter tables that already exist, so the new columns and rebuilds
    are applied here.
    """
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    statements: list[str] = []

    statements += [
        stmt
        for stmt in [
            _ensure_column(
                inspector, "users", "email_verified",
                "email_verified BOOLEAN NOT NULL DEFAULT 1",
            ),
            _ensure_column(
                inspector, "users", "token_version",
                "token_version INTEGER NOT NULL DEFAULT 0",
            ),
            _ensure_column(
                inspector, "users", "phone",
                "phone VARCHAR(20) NULL",
            ),
            _ensure_column(
                inspector, "users", "role",
                "role VARCHAR(16) NOT NULL DEFAULT 'user'",
            ),
            _ensure_column(
                inspector, "users", "is_active",
                "is_active BOOLEAN NOT NULL DEFAULT 1",
            ),
            _ensure_column(
                inspector, "posts", "deleted_at",
                "deleted_at DATETIME NULL",
            ),
            _ensure_column(
                inspector, "posts", "deleted_by",
                "deleted_by INTEGER NULL",
            ),
            _ensure_column(
                inspector, "posts", "takedown_at",
                "takedown_at DATETIME NULL",
            ),
            _ensure_column(
                inspector, "posts", "takedown_by",
                "takedown_by INTEGER NULL",
            ),
            _ensure_column(
                inspector, "posts", "takedown_reason",
                "takedown_reason VARCHAR(255) NULL",
            ),
            _ensure_column(
                inspector, "comments", "deleted_at",
                "deleted_at DATETIME NULL",
            ),
            _ensure_column(
                inspector, "comments", "deleted_by",
                "deleted_by INTEGER NULL",
            ),
            _ensure_column(
                inspector, "notifications", "start_at",
                "start_at DATETIME NULL",
            ),
            _ensure_column(
                inspector, "notifications", "end_at",
                "end_at DATETIME NULL",
            ),
            _ensure_column(
                inspector, "notifications", "images",
                "images JSON NULL",
            ),
        ]
        if stmt
    ]

    if statements:
        with engine.begin() as connection:
            for statement in statements:
                connection.execute(text(statement))
        print(f"[bootstrap] applied {len(statements)} column migration(s)")

    # comments: user_id nullable + bot_id column/index/FK (existing MariaDB DB)
    if "comments" in table_names:
        comment_cols = {c["name"]: c for c in inspector.get_columns("comments")}
        comment_statements: list[str] = []
        if not comment_cols["user_id"].get("nullable", True):
            comment_statements.append("ALTER TABLE comments MODIFY COLUMN user_id INT NULL")
        if "bot_id" not in comment_cols:
            comment_statements += [
                "ALTER TABLE comments ADD COLUMN bot_id INT NULL",
                "ALTER TABLE comments ADD INDEX ix_comments_bot_id (bot_id)",
                "ALTER TABLE comments ADD CONSTRAINT fk_comments_bot FOREIGN KEY (bot_id) REFERENCES bot_users(id) ON DELETE CASCADE",
            ]
        _run_statements(comment_statements, "comments")

    # post_likes: rebuild to id PK + nullable user_id + bot_id + unique keys.
    # MariaDB needs the FK on user_id dropped before the composite PK can be dropped,
    # then it is re-added after user_id becomes nullable. Idempotent across re-runs.
    if "post_likes" in table_names:
        inspector = inspect(engine)
        like_cols = {c["name"]: c for c in inspector.get_columns("post_likes")}
        like_fks = inspector.get_foreign_keys("post_likes")
        like_uniques = {u["name"] for u in inspector.get_unique_constraints("post_likes")}
        pk_cols = (inspector.get_pk_constraint("post_likes") or {}).get("constrained_columns") or []
        fk_cols = {tuple(fk.get("constrained_columns") or []) for fk in like_fks}
        like_statements: list[str] = []
        dropped_user_fk = False
        if "id" not in like_cols:
            for fk in like_fks:
                if fk.get("constrained_columns") == ["user_id"] and fk.get("name"):
                    like_statements.append(
                        f"ALTER TABLE post_likes DROP FOREIGN KEY `{fk['name']}`"
                    )
                    dropped_user_fk = True
            if pk_cols:
                like_statements.append("ALTER TABLE post_likes DROP PRIMARY KEY")
            like_statements.append(
                "ALTER TABLE post_likes ADD COLUMN id INT NOT NULL AUTO_INCREMENT PRIMARY KEY FIRST"
            )
        if "bot_id" not in like_cols:
            like_statements.append("ALTER TABLE post_likes ADD COLUMN bot_id INT NULL")
        if not like_cols["user_id"].get("nullable", True):
            like_statements.append("ALTER TABLE post_likes MODIFY COLUMN user_id INT NULL")
        if "uq_post_likes_post_user" not in like_uniques:
            like_statements.append(
                "ALTER TABLE post_likes ADD UNIQUE KEY uq_post_likes_post_user (post_id, user_id)"
            )
        if "uq_post_likes_post_bot" not in like_uniques:
            like_statements.append(
                "ALTER TABLE post_likes ADD UNIQUE KEY uq_post_likes_post_bot (post_id, bot_id)"
            )
        if ("bot_id",) not in fk_cols:
            like_statements.append(
                "ALTER TABLE post_likes ADD CONSTRAINT fk_post_likes_bot FOREIGN KEY (bot_id) REFERENCES bot_users(id) ON DELETE CASCADE"
            )
        if dropped_user_fk or ("user_id",) not in fk_cols:
            like_statements.append(
                "ALTER TABLE post_likes ADD CONSTRAINT fk_post_likes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"
            )
        _run_statements(like_statements, "post_likes")


def ensure_admin(db: Session) -> User:
    """Idempotently create the built-in super admin and elevate its status.

    Existing admin password is never overwritten.
    """
    username = settings.admin_username.strip()
    email = settings.admin_email.strip().lower()
    user = db.scalars(
        select(User).where(
            (func.lower(User.username) == username.lower())
            | (func.lower(User.email) == email)
        )
    ).first()
    if user is None:
        user = User(
            username=username,
            email=email,
            phone=None,
            password_hash=hash_password(settings.admin_password),
            role="admin",
            email_verified=True,
            is_active=True,
            avatar_color="#3F3A4C",
            bio="瓜田超级管理员",
        )
        db.add(user)
        db.flush()
        return user
    user.role = "admin"
    user.email_verified = True
    user.is_active = True
    db.flush()
    return user


def main() -> None:
    Base.metadata.create_all(bind=engine)
    run_migrations()
    print("[bootstrap] schema ready")
    with SessionLocal() as db:
        ensure_admin(db)
        ensure_system_bot_user(db)
        db.commit()
    if settings.seed_data:
        with SessionLocal() as db:
            created = seed_if_empty(db)
            if created:
                print("[bootstrap] seed data inserted")
            else:
                print("[bootstrap] existing data found, seed skipped")
            counts = {
                "users": int(db.scalar(select(func.count()).select_from(User)) or 0),
                "posts": int(db.scalar(select(func.count()).select_from(Post)) or 0),
                "comments": int(db.scalar(select(func.count()).select_from(Comment)) or 0),
            }
            print(f"[bootstrap] counts: {counts}")


if __name__ == "__main__":
    main()
