from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.bootstrap import ensure_admin
from app.database import Base, get_db
from app.emailer import render_email_html
from app.main import app
from app.models import (
    BotUser,
    Comment,
    EmailCode,
    Notification,
    NotificationRead,
    Post,
    PostLike,
    RefreshToken,
    User,
    utcnow,
)
from app.security import hash_refresh_token

OUTBOX: list[dict[str, str]] = []

PHONE_COUNTER = {"n": 10000001}


def _next_phone() -> str:
    PHONE_COUNTER["n"] += 1
    return f"139{PHONE_COUNTER['n']:08d}"


@pytest.fixture()
def client(monkeypatch):
    OUTBOX.clear()
    # Never start the background bot scheduler inside tests; bot tests call
    # bots.py functions directly against the in-memory SQLite session.
    monkeypatch.setenv("BOT_ENABLED", "false")
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(engine, "connect")
    def _enable_foreign_keys(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)
    with TestingSession() as db:
        ensure_admin(db)
        db.commit()

    def override_get_db():
        db = TestingSession()
        try:
            yield db
        finally:
            db.close()

    def fake_send_verification_email(*, to_email: str, username: str, code: str, purpose: str):
        OUTBOX.append(
            {
                "to_email": to_email,
                "username": username,
                "code": code,
                "purpose": purpose,
            }
        )

    app.dependency_overrides[get_db] = override_get_db
    app.state.testing_session = TestingSession
    monkeypatch.setattr("app.routers.auth.send_verification_email", fake_send_verification_email)
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
    engine.dispose()


def register(
    client: TestClient,
    username: str,
    email: str,
    password: str = "password123",
    phone: str | None = None,
):
    return client.post(
        "/api/auth/register",
        json={"username": username, "email": email, "phone": phone or _next_phone(), "password": password},
    )


def latest_code(email: str, purpose: str) -> str:
    for item in reversed(OUTBOX):
        if item["to_email"].strip().lower() == email.strip().lower() and item["purpose"] == purpose:
            return item["code"]
    raise AssertionError(f"no {purpose} code sent to {email}")


def register_and_verify(
    client: TestClient,
    username: str,
    email: str,
    password: str = "password123",
    phone: str | None = None,
):
    created = register(client, username, email, password, phone)
    assert created.status_code == 201, created.text
    code = latest_code(email, "register")
    verified = client.post(
        "/api/auth/verify-email",
        json={"email": email.strip().lower(), "code": code},
    )
    assert verified.status_code == 200, verified.text
    return verified


def cookie_attr(client: TestClient, name: str, attr: str) -> str:
    for cookie in client.cookies.jar:
        if cookie.name == name:
            value = getattr(cookie, attr, None)
            if value:
                return value
    return "testserver.local"


def set_refresh_cookie(client: TestClient, value: str, domain: str) -> None:
    client.cookies.set("guatian_refresh", value, domain=domain, path="/api/auth")


def create_post(client: TestClient, title: str = "一颗测试瓜的诞生", category: str = "drama"):
    return client.post(
        "/api/posts",
        json={
            "title": title,
            "content": "这是一个至少二十个字的测试故事，用来验证发瓜、评论和互动的完整流程。",
            "category": category,
            "tags": ["#测试", "日常", "测试"],
        },
    )


def test_email_html_template_contains_code_and_brand():
    subject, html_body, text_body = render_email_html("测试瓜友", "482913", "register", 10)
    assert "瓜田" in subject
    assert "测试瓜友" in html_body
    assert "482913" in html_body
    assert "482913" in text_body
    assert "text/html" not in html_body  # raw body only; MIME wrapping happens in emailer
    assert "table" in html_body.lower()

    subject2, html2, _ = render_email_html("测试瓜友", "135790", "reset", 10)
    assert "重置密码" in subject2
    assert "135790" in html2


def test_health_meta_and_empty_list(client: TestClient):
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["database"] == "connected"

    meta = client.get("/api/meta")
    assert meta.status_code == 200
    data = meta.json()
    assert len(data["categories"]) == 6
    assert data["stats"]["posts"] == 0
    assert data["hot_tags"] == []

    posts = client.get("/api/posts")
    assert posts.status_code == 200
    assert posts.json()["total"] == 0
    assert posts.json()["items"] == []


def test_auth_register_verify_refresh_rotation_and_reuse_detection(client: TestClient):
    bad = client.post(
        "/api/auth/register",
        json={"username": "a", "email": "not-an-email", "password": "123"},
    )
    assert bad.status_code == 422
    assert isinstance(bad.json()["detail"], str)

    created = register(client, "测试瓜友", "Test@Example.com")
    assert created.status_code == 201
    payload = created.json()
    assert payload["requires_verification"] is True
    assert payload["email"] == "test@example.com"
    assert "user" not in payload
    assert client.cookies.get("guatian_session") is None
    assert client.get("/api/auth/me").json()["user"] is None

    # 未验证邮箱不能直接登录
    login_unverified = client.post(
        "/api/auth/login", json={"email": "test@example.com", "password": "password123"}
    )
    assert login_unverified.status_code == 403

    code = latest_code("test@example.com", "register")
    wrong_code = "000000" if code != "000000" else "111111"
    wrong = client.post(
        "/api/auth/verify-email", json={"email": "test@example.com", "code": wrong_code}
    )
    assert wrong.status_code == 400

    verified = client.post(
        "/api/auth/verify-email", json={"email": "TEST@example.com", "code": code}
    )
    assert verified.status_code == 200
    user = verified.json()["user"]
    assert user["username"] == "测试瓜友"
    assert user["email"] == "test@example.com"
    assert "password" not in user
    assert client.cookies.get("guatian_session")
    r1 = client.cookies.get("guatian_refresh")
    assert r1
    cookie_domain = cookie_attr(client, "guatian_refresh", "domain")

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["user"]["username"] == "测试瓜友"

    assert register(client, "测试瓜友2", "test@example.com").status_code == 409
    assert register(client, "测试瓜友", "other@example.com").status_code == 409

    # 刷新：旧 refresh 轮换为新 refresh
    rotated = client.post("/api/auth/refresh")
    assert rotated.status_code == 200
    assert rotated.json()["user"]["username"] == "测试瓜友"
    r2 = client.cookies.get("guatian_refresh")
    assert r2 and r2 != r1

    # 宽限期（10s）内重复使用旧 refresh 返回 409，不撤销整个 family
    set_refresh_cookie(client, r1, cookie_domain)
    grace = client.post("/api/auth/refresh")
    assert grace.status_code == 409
    set_refresh_cookie(client, r2, cookie_domain)
    rotated_again = client.post("/api/auth/refresh")
    assert rotated_again.status_code == 200
    r3 = client.cookies.get("guatian_refresh")
    assert r3 and r3 not in {r1, r2}

    # 超过宽限期复用旧的已轮换 refresh：撤销整个 family
    with app.state.testing_session() as db:
        record = db.scalars(
            select(RefreshToken).where(RefreshToken.token_hash == hash_refresh_token(r2))
        ).first()
        assert record is not None and record.replaced_by_hash
        record.revoked_at = utcnow() - timedelta(seconds=30)
        db.commit()
    set_refresh_cookie(client, r2, cookie_domain)
    reuse = client.post("/api/auth/refresh")
    assert reuse.status_code == 401
    assert client.cookies.get("guatian_refresh") is None
    set_refresh_cookie(client, r3, cookie_domain)
    family_dead = client.post("/api/auth/refresh")
    assert family_dead.status_code == 401
    assert client.get("/api/auth/me").json()["user"] is None

    # 重新登录、登出
    wrong_login = client.post(
        "/api/auth/login", json={"email": "test@example.com", "password": "wrong-pass"}
    )
    assert wrong_login.status_code == 401
    login = client.post(
        "/api/auth/login", json={"email": "TEST@example.com", "password": "password123"}
    )
    assert login.status_code == 200
    assert login.json()["user"]["username"] == "测试瓜友"
    assert client.cookies.get("guatian_refresh")

    logout = client.post("/api/auth/logout")
    assert logout.status_code == 200
    assert client.get("/api/auth/me").json()["user"] is None
    assert client.cookies.get("guatian_refresh") is None


def test_resend_cooldown_password_reset_and_token_invalidation(client: TestClient):
    # 未注册邮箱也返回通用提示，不泄露账号是否存在
    unknown = client.post("/api/auth/forgot-password", json={"email": "nobody@example.com"})
    assert unknown.status_code == 200
    assert len(OUTBOX) == 0

    created = register(client, "重置瓜友", "reset@example.com", "oldpass123")
    assert created.status_code == 201
    # 刚发过注册验证码，立刻重发应触发 60s 冷却
    resend_register = client.post(
        "/api/auth/resend-code", json={"email": "reset@example.com", "purpose": "register"}
    )
    assert resend_register.status_code == 429

    forgot = client.post("/api/auth/forgot-password", json={"email": "reset@example.com"})
    assert forgot.status_code == 200
    assert "如果该邮箱已注册" in forgot.json()["message"]
    reset_code = latest_code("reset@example.com", "reset")
    again = client.post("/api/auth/forgot-password", json={"email": "reset@example.com"})
    assert again.status_code == 429

    wrong = client.post(
        "/api/auth/reset-password",
        json={"email": "reset@example.com", "code": "999999" if reset_code != "999999" else "888888", "password": "newpass123"},
    )
    assert wrong.status_code == 400
    too_short = client.post(
        "/api/auth/reset-password",
        json={"email": "reset@example.com", "code": reset_code, "password": "123"},
    )
    assert too_short.status_code == 422

    reset = client.post(
        "/api/auth/reset-password",
        json={"email": "reset@example.com", "code": reset_code, "password": "newpass123"},
    )
    assert reset.status_code == 200
    assert reset.json()["ok"] is True

    # 重置后旧密码失效，新密码可登录，且邮箱被视为已验证
    assert client.post(
        "/api/auth/login", json={"email": "reset@example.com", "password": "oldpass123"}
    ).status_code == 401
    login = client.post(
        "/api/auth/login", json={"email": "reset@example.com", "password": "newpass123"}
    )
    assert login.status_code == 200
    access_before = client.cookies.get("guatian_session")
    refresh_before = client.cookies.get("guatian_refresh")
    assert access_before and refresh_before
    cookie_domain = cookie_attr(client, "guatian_session", "domain")
    assert client.get("/api/auth/me").json()["user"]["username"] == "重置瓜友"

    # 冷却期过后再次重置密码：token_version+1 让旧 access 失效，同时撤销所有 refresh
    with app.state.testing_session() as db:
        rows = db.scalars(
            select(EmailCode).where(
                EmailCode.email == "reset@example.com", EmailCode.purpose == "reset"
            )
        ).all()
        for row in rows:
            row.created_at = row.created_at - timedelta(minutes=2)
        db.commit()

    forgot2 = client.post("/api/auth/forgot-password", json={"email": "reset@example.com"})
    assert forgot2.status_code == 200
    code2 = latest_code("reset@example.com", "reset")
    reset2 = client.post(
        "/api/auth/reset-password",
        json={"email": "reset@example.com", "code": code2, "password": "newpass456"},
    )
    assert reset2.status_code == 200

    # 旧 access token 因 token_version 变化失效；旧 refresh 也已被撤销
    client.cookies.set("guatian_session", access_before, domain=cookie_domain, path="/")
    client.cookies.set("guatian_refresh", refresh_before, domain=cookie_domain, path="/api/auth")
    me_after = client.get("/api/auth/me")
    assert me_after.status_code == 200
    assert me_after.json()["user"] is None
    assert client.post("/api/auth/refresh").status_code == 401
    assert client.post(
        "/api/auth/login", json={"email": "reset@example.com", "password": "newpass456"}
    ).status_code == 200


def test_required_auth_guards(client: TestClient):
    assert create_post(client).status_code == 401
    assert client.post("/api/posts/1/like").status_code == 401
    assert client.post("/api/posts/1/comments", json={"content": "匿评"}).status_code == 401
    assert client.get("/api/posts?sort=following").status_code == 401
    assert client.get("/api/posts?bookmarked=true").status_code == 401
    assert client.post(
        "/api/uploads/presign",
        json={"filename": "a.png", "content_type": "image/png", "size_bytes": 10, "media_type": "image"},
    ).status_code == 401


def test_post_lifecycle_permissions_and_interactions(client: TestClient):
    register_and_verify(client, "瓜主甲", "a@example.com")
    created = create_post(client, "甲的第一颗大瓜")
    assert created.status_code == 201
    post = created.json()["post"]
    post_id = post["id"]
    assert post["tags"] == ["测试", "日常"]
    assert post["author"]["username"] == "瓜主甲"
    assert post["is_owner"] is True
    assert post["media"] == []

    listing = client.get("/api/posts?sort=latest")
    assert listing.status_code == 200
    item = listing.json()["items"][0]
    assert "content" not in item
    assert item["excerpt"]
    assert item["like_count"] == 0

    detail = client.get(f"/api/posts/{post_id}")
    assert detail.status_code == 200
    assert detail.json()["post"]["view_count"] == 1
    assert detail.json()["post"]["content"].startswith("这是一个")

    like1 = client.post(f"/api/posts/{post_id}/like")
    assert like1.json() == {"liked": True, "like_count": 1}
    like2 = client.post(f"/api/posts/{post_id}/like")
    assert like2.json() == {"liked": True, "like_count": 1}
    unlike = client.delete(f"/api/posts/{post_id}/like")
    assert unlike.json() == {"liked": False, "like_count": 0}

    bookmark = client.post(f"/api/posts/{post_id}/bookmark")
    assert bookmark.json() == {"bookmarked": True, "bookmark_count": 1}
    bookmarked_list = client.get("/api/posts?bookmarked=true")
    assert bookmarked_list.json()["total"] == 1
    unbookmark = client.delete(f"/api/posts/{post_id}/bookmark")
    assert unbookmark.json() == {"bookmarked": False, "bookmark_count": 0}

    patched = client.patch(f"/api/posts/{post_id}", json={"title": "改过标题的瓜"})
    assert patched.status_code == 200
    assert patched.json()["post"]["title"] == "改过标题的瓜"
    assert client.patch(f"/api/posts/{post_id}", json={"category": "unknown"}).status_code == 422

    client.post("/api/auth/logout")
    register_and_verify(client, "瓜友乙", "b@example.com")
    assert client.patch(f"/api/posts/{post_id}", json={"title": "我偏要改"}).status_code == 403
    assert client.delete(f"/api/posts/{post_id}").status_code == 403
    assert client.post(f"/api/posts/{post_id}/like").json()["like_count"] == 1

    root = client.post(f"/api/posts/{post_id}/comments", json={"content": "先坐前排"})
    assert root.status_code == 201
    root_id = root.json()["comment"]["id"]
    reply = client.post(
        f"/api/posts/{post_id}/comments",
        json={"content": "回复一下前排", "parent_id": root_id},
    )
    assert reply.status_code == 201
    reply_id = reply.json()["comment"]["id"]
    assert reply.json()["comment"]["parent_id"] == root_id

    nested = client.post(
        f"/api/posts/{post_id}/comments",
        json={"content": "回复楼中楼", "parent_id": reply_id},
    )
    assert nested.status_code == 201
    assert nested.json()["comment"]["parent_id"] == root_id
    assert nested.json()["comment"]["reply_to_username"] == "瓜友乙"

    comments = client.get(f"/api/posts/{post_id}/comments")
    assert comments.status_code == 200
    assert comments.json()["total"] == 3
    first_thread = comments.json()["items"][0]
    assert first_thread["id"] == root_id
    assert len(first_thread["replies"]) == 2

    client.post("/api/auth/logout")
    assert client.post(
        "/api/auth/login", json={"email": "a@example.com", "password": "password123"}
    ).status_code == 200
    deleted = client.delete(f"/api/posts/{post_id}")
    assert deleted.status_code == 200
    assert client.get(f"/api/posts/{post_id}").status_code == 404


def test_comment_delete_cascades_replies_and_checks_permission(client: TestClient):
    register_and_verify(client, "楼主", "owner@example.com")
    post_id = create_post(client).json()["post"]["id"]
    owner_comment = client.post(f"/api/posts/{post_id}/comments", json={"content": "楼主自己的补充"}).json()["comment"]

    client.post("/api/auth/logout")
    register_and_verify(client, "路人", "guest@example.com")
    guest_comment = client.post(f"/api/posts/{post_id}/comments", json={"content": "路人发言"}).json()["comment"]
    reply = client.post(
        f"/api/posts/{post_id}/comments",
        json={"content": "回复路人", "parent_id": guest_comment["id"]},
    ).json()["comment"]

    assert client.delete(f"/api/comments/{owner_comment['id']}").status_code == 403
    assert client.delete(f"/api/comments/{reply['id']}").status_code == 200
    assert client.get(f"/api/posts/{post_id}").json()["post"]["comment_count"] == 2

    client.post("/api/auth/logout")
    client.post("/api/auth/login", json={"email": "owner@example.com", "password": "password123"})
    removed = client.delete(f"/api/comments/{guest_comment['id']}")
    assert removed.status_code == 200
    assert removed.json()["comment_count"] == 1
    comments = client.get(f"/api/posts/{post_id}/comments").json()
    assert comments["total"] == 1
    assert comments["items"][0]["id"] == owner_comment["id"]


def test_follow_profile_search_and_hot_sort(client: TestClient):
    register_and_verify(client, "作者甲", "jia@example.com")
    id_a = client.get("/api/auth/me").json()["user"]["id"]
    post_a = create_post(client, "图书馆豆浆暗号", category="campus").json()["post"]
    client.post("/api/auth/logout")

    register_and_verify(client, "作者乙", "yi@example.com")
    id_b = client.get("/api/auth/me").json()["user"]["id"]
    post_b = create_post(client, "职场奶茶调研", category="work").json()["post"]
    client.post("/api/auth/logout")

    register_and_verify(client, "读者丙", "bing@example.com")
    id_c = client.get("/api/auth/me").json()["user"]["id"]
    follows = client.post(f"/api/users/{id_a}/follow")
    assert follows.status_code == 200
    assert follows.json() == {"following": True, "follower_count": 1}
    assert client.post(f"/api/users/{id_c}/follow").status_code == 400
    assert client.post("/api/users/999/follow").status_code == 404

    profile = client.get(f"/api/users/{id_a}").json()
    assert profile["stats"]["followers"] == 1
    assert profile["is_following"] is True
    assert "email" not in profile

    suggestions = client.get("/api/users/suggestions").json()["items"]
    assert [item["id"] for item in suggestions] == [id_b]

    following_feed = client.get("/api/posts?sort=following").json()
    assert following_feed["total"] == 1
    assert following_feed["items"][0]["id"] == post_a["id"]

    search = client.get("/api/posts?q=豆浆").json()
    assert search["total"] == 1
    assert search["items"][0]["id"] == post_a["id"]

    categorized = client.get("/api/posts?category=work").json()
    assert categorized["total"] == 1
    assert categorized["items"][0]["id"] == post_b["id"]

    hot = client.get("/api/posts?sort=hot").json()
    assert hot["total"] == 2

    update = client.patch(
        "/api/users/me",
        json={"username": "读者丙丙", "bio": "只吃保熟的瓜", "avatar_color": "#1F6D52"},
    )
    assert update.status_code == 200
    assert update.json()["user"]["username"] == "读者丙丙"
    assert client.patch("/api/users/me", json={"avatar_color": "#123456"}).status_code == 400
    assert client.patch("/api/users/me", json={"username": "作者甲"}).status_code == 409

    unfollow = client.delete(f"/api/users/{id_a}/follow")
    assert unfollow.json() == {"following": False, "follower_count": 0}
    assert client.get("/api/posts?sort=following").json()["total"] == 0


@pytest.fixture()
def fake_oss(monkeypatch):
    state = {"heads": {}, "deleted": []}

    def is_enabled():
        return True

    def presign_put(key, content_type):
        return (
            f"https://test-bucket.oss-cn-shanghai.aliyuncs.com/{key}?Expires=test",
            {"Content-Type": content_type},
        )

    def head_object(key):
        return state["heads"].get(key)

    def signed_get_url(key):
        return f"https://test-bucket.oss-cn-shanghai.aliyuncs.com/{key}?sig=get"

    def delete_object(key):
        state["deleted"].append(key)
        return True

    monkeypatch.setattr("app.oss_storage.is_enabled", is_enabled)
    monkeypatch.setattr("app.oss_storage.presign_put", presign_put)
    monkeypatch.setattr("app.oss_storage.head_object", head_object)
    monkeypatch.setattr("app.oss_storage.signed_get_url", signed_get_url)
    monkeypatch.setattr("app.oss_storage.delete_object", delete_object)
    return state


def test_uploads_presign_and_post_media_with_mock_oss(client: TestClient, fake_oss):
    register_and_verify(client, "媒体瓜主", "media@example.com")
    media_uid = client.get("/api/auth/me").json()["user"]["id"]
    config = client.get("/api/uploads/config").json()
    assert config["enabled"] is True
    assert config["max_images"] == 9
    assert config["max_videos"] == 1

    presign = client.post(
        "/api/uploads/presign",
        json={
            "filename": "瓜.png",
            "content_type": "image/png",
            "size_bytes": 1234,
            "media_type": "image",
        },
    )
    assert presign.status_code == 200
    data = presign.json()
    assert data["method"] == "PUT"
    assert data["headers"] == {"Content-Type": "image/png"}
    key = data["object_key"]
    assert key.startswith(f"posts/{media_uid}/") and key.endswith(".png")
    assert data["upload_url"].startswith(
        f"https://test-bucket.oss-cn-shanghai.aliyuncs.com/posts/{media_uid}/"
    )

    bad_type = client.post(
        "/api/uploads/presign",
        json={"filename": "x.pdf", "content_type": "application/pdf", "size_bytes": 10, "media_type": "image"},
    )
    assert bad_type.status_code == 422
    too_big = client.post(
        "/api/uploads/presign",
        json={
            "filename": "big.mp4",
            "content_type": "video/mp4",
            "size_bytes": 201 * 1024 * 1024,
            "media_type": "video",
        },
    )
    assert too_big.status_code == 422

    # 对象尚不存在 -> 400
    missing = client.post(
        "/api/posts",
        json={
            "title": "引用不存在的媒体",
            "content": "这是一个至少二十个字的测试故事，用来验证媒体校验流程是否可靠。",
            "category": "drama",
            "media": [
                {
                    "object_key": key,
                    "media_type": "image",
                    "mime_type": "image/png",
                    "size_bytes": 1234,
                    "original_name": "瓜.png",
                }
            ],
        },
    )
    assert missing.status_code == 400

    fake_oss["heads"][key] = {"size": 1234, "content_type": "image/png"}
    created = client.post(
        "/api/posts",
        json={
            "title": "带图的大瓜",
            "content": "这是一个至少二十个字的测试故事，用来验证媒体上传和展示流程是否正常。",
            "category": "drama",
            "media": [
                {
                    "object_key": key,
                    "media_type": "image",
                    "mime_type": "image/png",
                    "size_bytes": 1234,
                    "original_name": "瓜.png",
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    post = created.json()["post"]
    assert len(post["media"]) == 1
    assert post["media"][0]["object_key"] == key
    assert post["media"][0]["media_type"] == "image"
    assert post["media"][0]["url"].endswith("?sig=get")

    detail = client.get(f"/api/posts/{post['id']}").json()["post"]
    assert detail["media"][0]["url"] == post["media"][0]["url"]
    listing_item = client.get("/api/posts?sort=latest").json()["items"][0]
    assert listing_item["media"][0]["object_key"] == key

    # 不能用别人的 key
    client.post("/api/auth/logout")
    register_and_verify(client, "路过的瓜友", "other-media@example.com")
    stolen = client.post(
        "/api/posts",
        json={
            "title": "想偷用别人的图",
            "content": "这是一个至少二十个字的测试故事，用来验证媒体归属校验是否可靠。",
            "category": "drama",
            "media": [
                {
                    "object_key": key,
                    "media_type": "image",
                    "mime_type": "image/png",
                    "size_bytes": 1234,
                    "original_name": "瓜.png",
                }
            ],
        },
    )
    assert stolen.status_code == 403

    # 超过 9 张图在 schema 层被拒绝
    too_many = client.post(
        "/api/posts",
        json={
            "title": "图太多啦",
            "content": "这是一个至少二十个字的测试故事，用来验证媒体数量上限是否生效。",
            "category": "drama",
            "media": [
                {
                    "object_key": f"posts/2/2026/01/{index:032x}.jpg",
                    "media_type": "image",
                    "mime_type": "image/jpeg",
                    "size_bytes": 100,
                    "original_name": f"{index}.jpg",
                }
                for index in range(10)
            ],
        },
    )
    assert too_many.status_code == 422

    # 普通作者删除为软删，不清理 OSS 对象
    client.post("/api/auth/logout")
    client.post("/api/auth/login", json={"email": "media@example.com", "password": "password123"})
    deleted = client.delete(f"/api/posts/{post['id']}")
    assert deleted.status_code == 200
    assert key not in fake_oss["deleted"]

    # admin 硬删除才物理清理 OSS 对象
    client.post("/api/auth/logout")
    admin_login = client.post("/api/auth/login", json={"email": "admin", "password": "admin123@"})
    assert admin_login.status_code == 200
    hard = client.delete(f"/api/admin/posts/{post['id']}")
    assert hard.status_code == 200
    assert key in fake_oss["deleted"]


def login_admin(client: TestClient) -> dict:
    resp = client.post("/api/auth/login", json={"email": "admin", "password": "admin123@"})
    assert resp.status_code == 200, resp.text
    return resp.json()["user"]


def test_admin_login_and_permission_guards(client: TestClient):
    # 未登录 401
    assert client.get("/api/admin/stats").status_code == 401

    # 普通用户 403
    register_and_verify(client, "普通瓜友", "normal@example.com")
    assert client.get("/api/admin/stats").status_code == 403

    # admin 登录成功
    admin = login_admin(client)
    assert admin["is_admin"] is True
    assert admin["role"] == "admin"
    stats = client.get("/api/admin/stats")
    assert stats.status_code == 200
    body = stats.json()
    for key in (
        "users",
        "active_users",
        "admins",
        "posts",
        "deleted_posts",
        "comments",
        "deleted_comments",
    ):
        assert key in body
    assert body["admins"] == 1
    assert body["users"] == 1


def test_phone_validation_and_uniqueness(client: TestClient):
    bad = register(client, "手机号坏瓜", "bad-phone@example.com", phone="12345678901")
    assert bad.status_code == 422

    phone = "13800138000"
    first = register_and_verify(client, "手机号甲", "phone-a@example.com", phone=phone)
    assert first.status_code == 200

    dup = register(client, "手机号乙", "phone-b@example.com", phone=phone)
    assert dup.status_code == 409
    assert dup.json()["detail"] == "这个手机号已经注册过啦"

    # 修改资料时手机号查重（排除自己）
    register_and_verify(client, "手机号丙", "phone-c@example.com", phone="13911112222")
    clash = client.patch("/api/users/me", json={"phone": phone})
    assert clash.status_code == 409
    assert clash.json()["detail"] == "这个手机号已经被使用了"

    ok = client.patch("/api/users/me", json={"phone": "13933334444"})
    assert ok.status_code == 200
    assert ok.json()["user"]["phone"] == "13933334444"


def test_login_supports_username(client: TestClient):
    register_and_verify(client, "名字登录", "name@example.com")
    by_username = client.post(
        "/api/auth/login", json={"email": "名字登录", "password": "password123"}
    )
    assert by_username.status_code == 200
    assert by_username.json()["user"]["username"] == "名字登录"

    wrong = client.post(
        "/api/auth/login", json={"email": "名字登录", "password": "wrong-pass"}
    )
    assert wrong.status_code == 401


def test_soft_delete_post_visibility_and_restore(client: TestClient):
    register_and_verify(client, "软删楼主", "soft@example.com")
    created = create_post(client, "即将被软删的瓜")
    post_id = created.json()["post"]["id"]

    # 楼主软删
    soft = client.delete(f"/api/posts/{post_id}")
    assert soft.status_code == 200
    # 楼主本人也不可见
    assert client.get(f"/api/posts/{post_id}").status_code == 404
    assert client.get("/api/posts").json()["total"] == 0

    # 未登录访客看不到已删帖
    client.post("/api/auth/logout")
    assert client.get(f"/api/posts/{post_id}").status_code == 404
    assert client.get("/api/posts").json()["total"] == 0

    # admin 可见并带标记
    login_admin(client)
    detail = client.get(f"/api/posts/{post_id}")
    assert detail.status_code == 200
    post = detail.json()["post"]
    assert post["is_deleted"] is True
    assert post["deleted_at"] is not None
    listing = client.get("/api/posts").json()
    assert listing["total"] == 1
    assert listing["items"][0]["is_deleted"] is True

    # admin 恢复后访客可见
    restored = client.post(f"/api/admin/posts/{post_id}/restore")
    assert restored.status_code == 200
    assert restored.json()["post"]["is_deleted"] is False
    client.post("/api/auth/logout")
    assert client.get(f"/api/posts/{post_id}").status_code == 200
    assert client.get("/api/posts").json()["total"] == 1


def test_admin_comment_soft_delete_restore_hard_delete(client: TestClient):
    register_and_verify(client, "评论楼主", "comment-owner@example.com")
    post_id = create_post(client, "评论归属的瓜").json()["post"]["id"]

    client.post("/api/auth/logout")
    register_and_verify(client, "评论甲", "comment-a@example.com")
    root = client.post(f"/api/posts/{post_id}/comments", json={"content": "楼主前排"})
    root_id = root.json()["comment"]["id"]
    reply = client.post(
        f"/api/posts/{post_id}/comments",
        json={"content": "回复前排", "parent_id": root_id},
    )
    reply_id = reply.json()["comment"]["id"]

    login_admin(client)
    soft = client.post(f"/api/admin/comments/{root_id}/soft-delete")
    assert soft.status_code == 200
    assert soft.json()["comment_count"] == 0

    admin_list = client.get("/api/admin/comments").json()
    assert admin_list["total"] == 2
    assert {item["id"] for item in admin_list["items"]} == {root_id, reply_id}
    assert all(item["is_deleted"] for item in admin_list["items"])

    # 非管理员看不到已删评论
    client.post("/api/auth/logout")
    comments = client.get(f"/api/posts/{post_id}/comments").json()
    assert comments["total"] == 0

    login_admin(client)
    restore = client.post(f"/api/admin/comments/{root_id}/restore")
    assert restore.status_code == 200
    assert restore.json()["comment_count"] == 2
    active = client.get(f"/api/posts/{post_id}/comments").json()
    assert active["total"] == 2

    hard = client.delete(f"/api/admin/comments/{root_id}")
    assert hard.status_code == 200
    assert hard.json()["comment_count"] == 0
    admin_after = client.get("/api/admin/comments").json()
    assert admin_after["total"] == 0


def test_admin_user_activation_guards(client: TestClient):
    register_and_verify(client, "被停用用户", "inactive@example.com")
    target_id = client.get("/api/auth/me").json()["user"]["id"]

    login_admin(client)
    deactivate = client.patch(f"/api/admin/users/{target_id}", json={"is_active": False})
    assert deactivate.status_code == 200
    assert deactivate.json()["user"]["is_active"] is False

    # 停用后无法登录
    client.post("/api/auth/logout")
    blocked = client.post(
        "/api/auth/login", json={"email": "inactive@example.com", "password": "password123"}
    )
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "账号已被管理员停用"

    # 不能停用自己 / 不能把自己降级
    login_admin(client)
    me_id = client.get("/api/auth/me").json()["user"]["id"]
    assert client.patch(f"/api/admin/users/{me_id}", json={"is_active": False}).status_code == 400
    assert client.patch(f"/api/admin/users/{me_id}", json={"role": "user"}).status_code == 400

    # 重新启用
    reactivate = client.patch(f"/api/admin/users/{target_id}", json={"is_active": True})
    assert reactivate.status_code == 200
    assert reactivate.json()["user"]["is_active"] is True


# --------------------------------------------------------------------------- #
# A. 违规下架三态
# --------------------------------------------------------------------------- #


def test_takedown_hidden_from_public_and_admin_visible(client: TestClient):
    register_and_verify(client, "下架楼主", "takedown-owner@example.com")
    created = create_post(client, "即将被下架的瓜")
    post_id = created.json()["post"]["id"]

    # 正常状态：游客列表可见
    guest_list = client.get("/api/posts").json()
    assert guest_list["total"] == 1

    login_admin(client)
    takedown = client.post(
        f"/api/admin/posts/{post_id}/takedown", json={"reason": "含不实信息"}
    )
    assert takedown.status_code == 200, takedown.text
    body = takedown.json()["post"]
    assert body["status"] == "takedown"
    assert body["is_takedown"] is True
    assert body["takedown_reason"] == "含不实信息"

    # admin 列表 / 详情 / 评论仍可见并带状态标记
    admin_list = client.get("/api/admin/posts?status=takedown").json()
    assert admin_list["total"] == 1
    assert admin_list["items"][0]["id"] == post_id
    admin_detail = client.get(f"/api/posts/{post_id}").json()["post"]
    assert admin_detail["status"] == "takedown"
    assert admin_detail["is_takedown"] is True
    admin_comments = client.get(f"/api/posts/{post_id}/comments").json()
    assert admin_comments["locked"] is False

    stats = client.get("/api/admin/stats").json()
    assert stats["takedown_posts"] == 1
    assert stats["posts"] == 0

    # 作者本人 / 游客 / 普通用户一律 404，互动与评论入口不可访问
    client.post("/api/auth/logout")
    assert client.get(f"/api/posts/{post_id}").status_code == 404
    assert client.get("/api/posts").json()["total"] == 0
    assert client.get(f"/api/posts/{post_id}/comments").status_code == 404

    register_and_verify(client, "路过吃瓜人", "takedown-bystander@example.com")
    assert client.get(f"/api/posts/{post_id}").status_code == 404
    assert client.post(f"/api/posts/{post_id}/like").status_code == 404
    assert client.patch(
        f"/api/posts/{post_id}", json={"title": "改不动这颗瓜"}
    ).status_code == 404
    assert client.delete(f"/api/posts/{post_id}").status_code == 404
    assert client.post(
        f"/api/posts/{post_id}/comments", json={"content": "凑个热闹"}
    ).status_code == 404

    # admin 恢复上架后重新对普通用户可见
    client.post("/api/auth/logout")
    login_admin(client)
    restored = client.post(f"/api/admin/posts/{post_id}/untakedown")
    assert restored.status_code == 200
    assert restored.json()["post"]["status"] == "active"
    assert restored.json()["post"]["is_takedown"] is False
    client.post("/api/auth/logout")
    assert client.get(f"/api/posts/{post_id}").status_code == 200
    assert client.get("/api/posts").json()["total"] == 1


def test_admin_posts_status_filter_three_states(client: TestClient):
    register_and_verify(client, "三态楼主", "three-state@example.com")
    p_active = create_post(client, "正常状态瓜").json()["post"]["id"]
    p_takedown = create_post(client, "下架状态瓜").json()["post"]["id"]
    p_deleted = create_post(client, "删除状态瓜").json()["post"]["id"]

    login_admin(client)
    client.post(f"/api/admin/posts/{p_takedown}/takedown", json={"reason": "违规"})
    client.post(f"/api/admin/posts/{p_deleted}/soft-delete")

    active = client.get("/api/admin/posts?status=active").json()
    takedown = client.get("/api/admin/posts?status=takedown").json()
    deleted = client.get("/api/admin/posts?status=deleted").json()
    assert {item["id"] for item in active["items"]} == {p_active}
    assert {item["id"] for item in takedown["items"]} == {p_takedown}
    assert {item["id"] for item in deleted["items"]} == {p_deleted}
    assert takedown["items"][0]["status"] == "takedown"
    assert deleted["items"][0]["status"] == "deleted"


# --------------------------------------------------------------------------- #
# B. 僵尸用户（独立表 / 定时任务 / 数据库锁）
# --------------------------------------------------------------------------- #


def test_bots_stored_in_bot_users_independently(client: TestClient):
    from app.bots import BOTS, ensure_bots

    with app.state.testing_session() as db:
        users_before = db.scalar(select(func.count()).select_from(User))
        created = ensure_bots(db)
        assert created == len(BOTS)
        users_after = db.scalar(select(func.count()).select_from(User))
        assert users_after == users_before
        assert db.scalar(select(func.count()).select_from(BotUser)) == len(BOTS)
        assert ensure_bots(db) == 0


def test_bot_seed_idempotent_and_skips_hidden_posts(client: TestClient):
    register_and_verify(client, "bot楼主", "bot-owner@example.com")
    post_a = create_post(client, "正常瓜 A").json()["post"]["id"]
    post_b = create_post(client, "正常瓜 B").json()["post"]["id"]

    login_admin(client)
    client.post(f"/api/admin/posts/{post_b}/takedown", json={"reason": "测试下架"})
    client.post("/api/auth/logout")

    from app.bots import run_bot_seed

    with app.state.testing_session() as db:
        first = run_bot_seed(db, 12)
        assert first["skipped"] is False
        assert first["likes"] + first["comments"] > 0

        likes_a = db.scalar(
            select(func.count()).select_from(PostLike).where(PostLike.post_id == post_a)
        )
        comments_a = db.scalar(
            select(func.count()).select_from(Comment).where(Comment.post_id == post_a)
        )
        assert likes_a + comments_a > 0
        # 下架帖不会产生任何 bot 互动
        assert (
            db.scalar(
                select(func.count()).select_from(PostLike).where(PostLike.post_id == post_b)
            )
            == 0
        )
        assert (
            db.scalar(
                select(func.count()).select_from(Comment).where(Comment.post_id == post_b)
            )
            == 0
        )

        second = run_bot_seed(db, 12)
        assert second["skipped"] is True
        total_likes = db.scalar(
            select(func.count()).select_from(PostLike).where(PostLike.bot_id.is_not(None))
        )
        total_comments = db.scalar(
            select(func.count()).select_from(Comment).where(Comment.bot_id.is_not(None))
        )
        assert total_likes == first["likes"]
        assert total_comments == first["comments"]


def test_bot_tick_no_duplicate_likes_and_counts_match(client: TestClient):
    register_and_verify(client, "tick楼主", "tick-owner@example.com")
    for _ in range(3):
        create_post(client, "tick 瓜")

    from app.bots import run_bot_seed, run_bot_tick

    with app.state.testing_session() as db:
        run_bot_seed(db, 10)
        t1 = run_bot_tick(db, 4)
        t2 = run_bot_tick(db, 4)
        assert t1["likes"] + t1["comments"] <= 4
        assert t2["likes"] + t2["comments"] <= 4

        pairs = db.execute(
            select(PostLike.post_id, PostLike.bot_id).where(PostLike.bot_id.is_not(None))
        ).all()
        assert len(pairs) == len(set(pairs))

        posts = db.scalars(select(Post)).all()
        for post in posts:
            likes = db.scalar(
                select(func.count()).select_from(PostLike).where(PostLike.post_id == post.id)
            )
            comments = db.scalar(
                select(func.count())
                .select_from(Comment)
                .where(Comment.post_id == post.id, Comment.deleted_at.is_(None))
            )
            assert post.like_count == likes
            assert post.comment_count == comments


def test_bot_comment_api_shape_and_admin_moderation(client: TestClient):
    register_and_verify(client, "bot评论楼主", "bot-comment-owner@example.com")
    post_id = create_post(client, "机器人要发言的瓜").json()["post"]["id"]

    from app.bots import ensure_bots

    with app.state.testing_session() as db:
        ensure_bots(db)
        bot = db.scalar(select(BotUser).limit(1))
        db.add(Comment(post_id=post_id, bot_id=bot.id, content="机器人来串个门"))
        db.commit()
        bot_comment_id = db.scalar(
            select(Comment).where(Comment.bot_id.is_not(None))
        ).id

    # 帖主可见：bot 评论不是自己的，但帖主有权删除
    comments = client.get(f"/api/posts/{post_id}/comments").json()
    assert comments["total"] == 1
    item = comments["items"][0]
    assert item["author"]["is_bot"] is True
    assert item["author"]["id"] < 0
    assert item["is_bot"] is True
    assert item["is_owner"] is False
    assert item["can_delete"] is True

    # 普通路人不可删
    register_and_verify(client, "bot评论路人", "bot-comment-passersby@example.com")
    passer = client.get(f"/api/posts/{post_id}/comments").json()["items"][0]
    assert passer["can_delete"] is False
    assert passer["is_owner"] is False

    # 管理端可见，可软删 / 恢复 / 硬删，计数正确
    login_admin(client)
    admin_list = client.get("/api/admin/comments").json()
    assert admin_list["total"] == 1
    assert admin_list["items"][0]["is_bot"] is True

    soft = client.post(f"/api/admin/comments/{bot_comment_id}/soft-delete")
    assert soft.status_code == 200
    assert soft.json()["comment_count"] == 0

    restore = client.post(f"/api/admin/comments/{bot_comment_id}/restore")
    assert restore.status_code == 200
    assert restore.json()["comment_count"] == 1

    hard = client.delete(f"/api/admin/comments/{bot_comment_id}")
    assert hard.status_code == 200
    assert hard.json()["comment_count"] == 0
    assert client.get("/api/admin/comments").json()["total"] == 0


def test_scheduler_lock_exclusive_then_reusable_after_expiry(client: TestClient):
    from app.bots import acquire_scheduler_lock
    from app.models import SchedulerLock

    with app.state.testing_session() as db:
        assert acquire_scheduler_lock(db, "lock-test", "worker-a", 60) is True
        assert acquire_scheduler_lock(db, "lock-test", "worker-b", 60) is False

        row = db.get(SchedulerLock, "lock-test")
        row.locked_until = utcnow() - timedelta(seconds=1)
        db.commit()
        assert acquire_scheduler_lock(db, "lock-test", "worker-b", 60) is True


# --------------------------------------------------------------------------- #
# C. 游客内容限制
# --------------------------------------------------------------------------- #


def test_guest_post_list_locked_no_media_or_content(client: TestClient):
    register_and_verify(client, "游客楼主", "guest-owner@example.com")
    long_content = (
        "这是一段用来验证游客列表锁定规则的较长正文，包含足够多的汉字，"
        "确保摘要被截断到四十四字以内，并且不泄露完整内容与签名媒体地址。"
    ) * 2
    client.post(
        "/api/posts",
        json={"title": "游客可见的瓜", "content": long_content, "category": "drama", "tags": ["测试"]},
    )
    client.post("/api/auth/logout")

    listing = client.get("/api/posts")
    assert listing.status_code == 200
    item = listing.json()["items"][0]
    assert item["locked"] is True
    assert "content" not in item
    assert item["media"] == []
    assert len(item["excerpt"].rstrip("…")) <= 44


def test_guest_post_detail_locked_preview_and_logged_in_full(
    client: TestClient, fake_oss
):
    register_and_verify(client, "详情楼主", "detail-owner@example.com")
    original = (
        "这是一段足够长的原始正文，用来验证游客详情页只返回截断预览而不泄露完整内容，"
        "同时登录用户可以看到完整正文与媒体签名地址，两边行为必须严格区分开来。"
    )
    presign = client.post(
        "/api/uploads/presign",
        json={"filename": "x.png", "content_type": "image/png", "size_bytes": 10, "media_type": "image"},
    ).json()
    key = presign["object_key"]
    fake_oss["heads"][key] = {"size": 10, "content_type": "image/png"}
    created = client.post(
        "/api/posts",
        json={
            "title": "锁定详情测试瓜",
            "content": original,
            "category": "drama",
            "tags": ["测试"],
            "media": [
                {
                    "object_key": key,
                    "media_type": "image",
                    "mime_type": "image/png",
                    "size_bytes": 10,
                    "original_name": "x.png",
                }
            ],
        },
    )
    assert created.status_code == 201, created.text
    post_id = created.json()["post"]["id"]

    # 游客：锁定预览、无媒体、完整正文不出现在响应里
    client.post("/api/auth/logout")
    detail = client.get(f"/api/posts/{post_id}")
    assert detail.status_code == 200
    guest = detail.json()["post"]
    assert guest["locked"] is True
    assert guest["media"] == []
    assert len(guest["content"]) < len(original)
    assert original not in detail.text

    # 登录用户：完整正文 + 媒体签名地址
    register_and_verify(client, "详情读者", "detail-reader@example.com")
    detail2 = client.get(f"/api/posts/{post_id}").json()["post"]
    assert detail2["locked"] is False
    assert detail2["content"] == original
    assert len(detail2["media"]) == 1
    assert detail2["media"][0]["url"].endswith("?sig=get")


def test_guest_comments_hidden_and_logged_in_visible(client: TestClient):
    register_and_verify(client, "评论楼主", "comment-owner-c@example.com")
    post_id = create_post(client, "评论区锁定瓜").json()["post"]["id"]
    root = client.post(
        f"/api/posts/{post_id}/comments", json={"content": "楼主说一句"}
    ).json()["comment"]

    client.post("/api/auth/logout")
    guest = client.get(f"/api/posts/{post_id}/comments")
    assert guest.status_code == 200
    body = guest.json()
    assert body["items"] == []
    assert body["locked"] is True
    assert body["total"] == 1

    register_and_verify(client, "评论读者", "comment-reader-c@example.com")
    member = client.get(f"/api/posts/{post_id}/comments").json()
    assert member["locked"] is False
    assert member["total"] == 1
    assert member["items"][0]["id"] == root["id"]


# --------------------------------------------------------------------------- #
# D. 弹窗提醒通知（管理端 CRUD / 用户未读已读 / 幂等 / 用户隔离）
# --------------------------------------------------------------------------- #


def test_admin_notification_permission_guards(client: TestClient):
    # 未登录 401
    assert client.get("/api/admin/notifications").status_code == 401
    assert (
        client.post(
            "/api/admin/notifications",
            json={"title": "标题", "content": "正文", "level": "info"},
        ).status_code
        == 401
    )
    assert client.get("/api/admin/notifications/1").status_code == 401

    # 普通登录用户 403
    register_and_verify(client, "通知路人", "notif-user@example.com")
    assert client.get("/api/admin/notifications").status_code == 403
    assert client.get("/api/admin/notifications/1").status_code == 403
    assert (
        client.patch("/api/admin/notifications/1", json={"title": "改不动"}).status_code
        == 403
    )

    # admin 正常访问空列表
    client.post("/api/auth/logout")
    login_admin(client)
    listing = client.get("/api/admin/notifications")
    assert listing.status_code == 200
    body = listing.json()
    assert body["items"] == []
    assert body["total"] == 0
    assert body["page"] == 1
    assert body["page_size"] == 10
    assert body["has_more"] is False


def test_admin_notification_crud_validation_list_filters(client: TestClient):
    login_admin(client)

    # 校验：空标题 / 空正文 / 非法级别 / 超长标题 -> 422
    bad_title = client.post(
        "/api/admin/notifications",
        json={"title": "   ", "content": "有效正文内容", "level": "info"},
    )
    assert bad_title.status_code == 422
    assert bad_title.json()["detail"] == "请输入通知标题"

    bad_content = client.post(
        "/api/admin/notifications",
        json={"title": "有效标题", "content": "   ", "level": "info"},
    )
    assert bad_content.status_code == 422
    assert bad_content.json()["detail"] == "请输入通知正文"

    bad_level = client.post(
        "/api/admin/notifications",
        json={"title": "有效标题", "content": "有效正文内容", "level": "critical"},
    )
    assert bad_level.status_code == 422
    assert bad_level.json()["detail"] == "通知级别不正确"

    too_long_title = client.post(
        "/api/admin/notifications",
        json={"title": "长" * 81, "content": "有效正文内容", "level": "info"},
    )
    assert too_long_title.status_code == 422

    # 创建 2 条启用 + 1 条停用
    created = client.post(
        "/api/admin/notifications",
        json={"title": "周末瓜田维护", "content": "本周日凌晨进行例行维护。", "level": "warning"},
    )
    assert created.status_code == 201
    n1 = created.json()["notification"]
    assert n1["title"] == "周末瓜田维护"
    assert n1["content"] == "本周日凌晨进行例行维护。"
    assert n1["level"] == "warning"
    assert n1["is_active"] is True
    assert n1["read_count"] == 0
    assert n1["created_by"] is not None
    assert n1["created_by_name"] == "admin"
    assert n1["created_at"] and n1["updated_at"]

    n2 = client.post(
        "/api/admin/notifications",
        json={"title": "本期喜报", "content": "大家踊跃发帖啦。", "level": "success"},
    ).json()["notification"]
    n3 = client.post(
        "/api/admin/notifications",
        json={
            "title": "已停用公告",
            "content": "这条不对外展示。",
            "level": "info",
            "is_active": False,
        },
    ).json()["notification"]

    # 列表：all / active / inactive 筛选
    all_list = client.get("/api/admin/notifications")
    assert all_list.json()["total"] == 3
    active = client.get("/api/admin/notifications?status=active")
    assert active.json()["total"] == 2
    assert {item["id"] for item in active.json()["items"]} == {n1["id"], n2["id"]}
    inactive = client.get("/api/admin/notifications?status=inactive")
    assert inactive.json()["total"] == 1
    assert inactive.json()["items"][0]["id"] == n3["id"]

    # q 模糊搜索标题 / 正文（忽略大小写）
    q_title = client.get("/api/admin/notifications?q=维护")
    assert q_title.json()["total"] == 1
    assert q_title.json()["items"][0]["id"] == n1["id"]
    q_content = client.get("/api/admin/notifications?q=例行维护")
    assert q_content.json()["total"] == 1
    q_none = client.get("/api/admin/notifications?q=不存在的关键词")
    assert q_none.json()["total"] == 0

    # 分页
    page1 = client.get("/api/admin/notifications?page=1&page_size=2")
    assert len(page1.json()["items"]) == 2
    assert page1.json()["has_more"] is True
    page2 = client.get("/api/admin/notifications?page=2&page_size=2")
    assert len(page2.json()["items"]) == 1
    assert page2.json()["has_more"] is False

    # 详情
    detail = client.get(f"/api/admin/notifications/{n1['id']}")
    assert detail.status_code == 200
    assert detail.json()["notification"]["id"] == n1["id"]
    assert client.get("/api/admin/notifications/9999").status_code == 404

    # PATCH 部分更新
    patched = client.patch(
        f"/api/admin/notifications/{n1['id']}",
        json={"title": "周末瓜田维护通知", "content": "更新后的正文", "level": "info"},
    )
    assert patched.status_code == 200
    p = patched.json()["notification"]
    assert p["title"] == "周末瓜田维护通知"
    assert p["content"] == "更新后的正文"
    assert p["level"] == "info"
    assert client.patch("/api/admin/notifications/9999", json={"title": "x"}).status_code == 404

    # toggle：不传 body 取反；显式设置状态
    toggled = client.post(f"/api/admin/notifications/{n1['id']}/toggle")
    assert toggled.status_code == 200
    assert toggled.json()["notification"]["is_active"] is False
    toggled_on = client.post(
        f"/api/admin/notifications/{n1['id']}/toggle", json={"is_active": True}
    )
    assert toggled_on.json()["notification"]["is_active"] is True
    assert client.post("/api/admin/notifications/9999/toggle").status_code == 404

    # DELETE 物理删除后 404
    deleted = client.delete(f"/api/admin/notifications/{n1['id']}")
    assert deleted.status_code == 200
    assert deleted.json()["ok"] is True
    assert client.get(f"/api/admin/notifications/{n1['id']}").status_code == 404
    assert client.delete("/api/admin/notifications/9999").status_code == 404


def test_user_notification_unread_filtering_isolation_idempotent(client: TestClient):
    login_admin(client)
    n1 = client.post(
        "/api/admin/notifications",
        json={"title": "第一条公告", "content": "公告正文一", "level": "info"},
    ).json()["notification"]
    n2 = client.post(
        "/api/admin/notifications",
        json={"title": "第二条公告", "content": "公告正文二", "level": "success"},
    ).json()["notification"]
    n3 = client.post(
        "/api/admin/notifications",
        json={
            "title": "停用公告",
            "content": "不该出现在未读列表",
            "level": "warning",
            "is_active": False,
        },
    ).json()["notification"]

    # 游客：返回全部启用通知，按创建顺序 ASC；停用不返回；不暴露 read_count/is_active
    client.post("/api/auth/logout")
    guest = client.get("/api/notifications/unread")
    assert guest.status_code == 200
    g_items = guest.json()["items"]
    assert guest.json()["total"] == 2
    assert [item["id"] for item in g_items] == [n1["id"], n2["id"]]
    assert "read_count" not in g_items[0]
    assert "is_active" not in g_items[0]
    # 游客标记已读 -> 401
    assert client.post(f"/api/notifications/{n1['id']}/read").status_code == 401

    # 用户 A：看到两条启用
    register_and_verify(client, "瓜友A", "notif-a@example.com")
    a_unread = client.get("/api/notifications/unread")
    assert [item["id"] for item in a_unread.json()["items"]] == [n1["id"], n2["id"]]

    # 标记第一条已读
    read1 = client.post(f"/api/notifications/{n1['id']}/read")
    assert read1.status_code == 200
    assert read1.json()["ok"] is True
    assert read1.json()["notification_id"] == n1["id"]
    assert read1.json()["already_read"] is False
    a_after = client.get("/api/notifications/unread")
    assert [item["id"] for item in a_after.json()["items"]] == [n2["id"]]

    # 幂等：重复标记 200，already_read=True，reads 仅 1 行
    read_again = client.post(f"/api/notifications/{n1['id']}/read")
    assert read_again.status_code == 200
    assert read_again.json()["already_read"] is True

    with app.state.testing_session() as db:
        rows = db.scalars(
            select(NotificationRead).where(NotificationRead.notification_id == n1["id"])
        ).all()
        assert len(rows) == 1

    # 标记不存在通知 -> 404
    assert client.post("/api/notifications/9999/read").status_code == 404

    # 用户 B 隔离：仍看到两条
    client.post("/api/auth/logout")
    register_and_verify(client, "瓜友B", "notif-b@example.com")
    b_unread = client.get("/api/notifications/unread")
    assert [item["id"] for item in b_unread.json()["items"]] == [n1["id"], n2["id"]]

    # admin 列表 read_count：第一条为 1，其余为 0
    client.post("/api/auth/logout")
    login_admin(client)
    listing = client.get("/api/admin/notifications")
    by_id = {item["id"]: item for item in listing.json()["items"]}
    assert by_id[n1["id"]]["read_count"] == 1
    assert by_id[n2["id"]]["read_count"] == 0
    assert by_id[n3["id"]]["read_count"] == 0


def test_notification_toggle_visibility_and_cascade_cleanup(client: TestClient):
    login_admin(client)
    n1 = client.post(
        "/api/admin/notifications",
        json={"title": "可见公告", "content": "正文一", "level": "info"},
    ).json()["notification"]
    n2 = client.post(
        "/api/admin/notifications",
        json={"title": "待停用公告", "content": "正文二", "level": "info"},
    ).json()["notification"]

    # 用户 C 读掉 n1
    register_and_verify(client, "瓜友C", "notif-c@example.com")
    assert client.post(f"/api/notifications/{n1['id']}/read").status_code == 200
    assert [item["id"] for item in client.get("/api/notifications/unread").json()["items"]] == [n2["id"]]

    # 停用 n2：未读用户不再看到；n1 对未读用户仍可见
    client.post("/api/auth/logout")
    login_admin(client)
    off = client.post(f"/api/admin/notifications/{n2['id']}/toggle", json={"is_active": False})
    assert off.status_code == 200
    assert off.json()["notification"]["is_active"] is False

    client.post("/api/auth/logout")
    register_and_verify(client, "瓜友D", "notif-d@example.com")
    d_unread = client.get("/api/notifications/unread")
    assert d_unread.json()["total"] == 1
    assert [item["id"] for item in d_unread.json()["items"]] == [n1["id"]]

    # 重新启用 n2 后，未读用户再次可见
    client.post("/api/auth/logout")
    login_admin(client)
    on = client.post(f"/api/admin/notifications/{n2['id']}/toggle", json={"is_active": True})
    assert on.status_code == 200
    assert on.json()["notification"]["is_active"] is True

    client.post("/api/auth/logout")
    guest_unread = client.get("/api/notifications/unread")
    assert guest_unread.json()["total"] == 2
    assert [item["id"] for item in guest_unread.json()["items"]] == [n1["id"], n2["id"]]

    # 删除 n1：详情 404，相关 notification_reads 级联清理
    client.post("/api/auth/logout")
    login_admin(client)
    assert client.delete(f"/api/admin/notifications/{n1['id']}").status_code == 200
    assert client.get(f"/api/admin/notifications/{n1['id']}").status_code == 404

    with app.state.testing_session() as db:
        remaining = db.scalar(
            select(func.count()).select_from(NotificationRead).where(
                NotificationRead.notification_id == n1["id"]
            )
        )
        assert remaining == 0


# --------------------------------------------------------------------------- #
# E. 通知时间窗口 / 有效状态 / 图片上传与 OSS 清理 / 旧数据兼容
# --------------------------------------------------------------------------- #


def _iso(dt: datetime) -> str:
    return dt.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def _notif_key(admin_id: int, digest: str) -> str:
    return f"notifications/{admin_id}/2026/01/{digest}.jpg"


def test_notification_time_window_visibility(client: TestClient):
    login_admin(client)
    now = datetime.now(timezone.utc).replace(tzinfo=None)

    def create(title: str, start: datetime | None, end: datetime | None):
        payload: dict[str, object] = {"title": title, "content": "正文内容", "level": "info"}
        if start is not None:
            payload["start_at"] = _iso(start)
        if end is not None:
            payload["end_at"] = _iso(end)
        return client.post("/api/admin/notifications", json=payload).json()["notification"]

    n_no_window = create("无起止", None, None)
    n_future_start = create("未开始", now + timedelta(hours=1), None)
    n_active = create("进行中", now - timedelta(hours=1), now + timedelta(hours=1))
    n_past_end = create("已结束", None, now - timedelta(hours=1))
    n_only_end = create("仅结束未来", None, now + timedelta(hours=1))
    n_only_start = create("仅开始过去", now - timedelta(hours=1), None)
    n_end_boundary = create("结束临界", None, now - timedelta(seconds=1))
    n_start_boundary = create("开始临界", now - timedelta(seconds=1), None)

    # 游客：仅展示中（start 空或 <= now，end 空或 > now）
    client.post("/api/auth/logout")
    guest = client.get("/api/notifications/unread").json()
    guest_ids = {item["id"] for item in guest["items"]}
    assert guest_ids == {
        n_no_window["id"],
        n_active["id"],
        n_only_end["id"],
        n_only_start["id"],
        n_start_boundary["id"],
    }
    assert n_future_start["id"] not in guest_ids
    assert n_past_end["id"] not in guest_ids
    assert n_end_boundary["id"] not in guest_ids

    # 登录用户：同样的窗口规则
    register_and_verify(client, "窗口读者", "window-reader@example.com")
    member = client.get("/api/notifications/unread").json()
    member_ids = {item["id"] for item in member["items"]}
    assert member_ids == guest_ids


def test_notification_window_and_time_validation(client: TestClient):
    login_admin(client)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    start = now - timedelta(hours=1)
    end = now + timedelta(hours=1)

    # end == start -> 422
    eq = client.post(
        "/api/admin/notifications",
        json={
            "title": "时间相等",
            "content": "正文内容",
            "level": "info",
            "start_at": _iso(now),
            "end_at": _iso(now),
        },
    )
    assert eq.status_code == 422

    # end < start -> 422
    earlier = client.post(
        "/api/admin/notifications",
        json={
            "title": "结束早于开始",
            "content": "正文内容",
            "level": "info",
            "start_at": _iso(end),
            "end_at": _iso(start),
        },
    )
    assert earlier.status_code == 422

    # 非法时间字符串 -> 422
    bad_time = client.post(
        "/api/admin/notifications",
        json={
            "title": "坏时间",
            "content": "正文内容",
            "level": "info",
            "start_at": "not-a-datetime",
        },
    )
    assert bad_time.status_code == 422

    # 创建一条带窗口的通知
    created = client.post(
        "/api/admin/notifications",
        json={
            "title": "窗口通知",
            "content": "正文内容",
            "level": "info",
            "start_at": _iso(start),
            "end_at": _iso(end),
        },
    )
    assert created.status_code == 201
    n = created.json()["notification"]
    assert n["start_at"] is not None and n["end_at"] is not None

    # PATCH 只改 end_at 使其早于已有 start_at -> 422，库中数据未被改
    conflict = client.patch(
        f"/api/admin/notifications/{n['id']}",
        json={"end_at": _iso(now - timedelta(hours=2))},
    )
    assert conflict.status_code == 422
    after = client.get(f"/api/admin/notifications/{n['id']}").json()["notification"]
    assert after["start_at"] == n["start_at"]
    assert after["end_at"] == n["end_at"]

    # PATCH 只改 start，end 不受影响
    move_start = client.patch(
        f"/api/admin/notifications/{n['id']}",
        json={"start_at": _iso(now - timedelta(minutes=30))},
    )
    assert move_start.status_code == 200
    moved = move_start.json()["notification"]
    assert moved["end_at"] == n["end_at"]

    # PATCH 显式 null 清空时间 -> 返回 null，unread 重新可见
    cleared = client.patch(
        f"/api/admin/notifications/{n['id']}",
        json={"start_at": None, "end_at": None},
    )
    assert cleared.status_code == 200
    c = cleared.json()["notification"]
    assert c["start_at"] is None and c["end_at"] is None
    client.post("/api/auth/logout")
    guest = client.get("/api/notifications/unread").json()
    assert n["id"] in {item["id"] for item in guest["items"]}


def test_notification_effective_status(client: TestClient):
    login_admin(client)
    now = datetime.now(timezone.utc).replace(tzinfo=None)

    n_active = client.post(
        "/api/admin/notifications",
        json={"title": "展示中", "content": "正文内容", "level": "info"},
    ).json()["notification"]
    n_scheduled = client.post(
        "/api/admin/notifications",
        json={
            "title": "未开始",
            "content": "正文内容",
            "level": "info",
            "start_at": _iso(now + timedelta(hours=1)),
        },
    ).json()["notification"]
    n_ended = client.post(
        "/api/admin/notifications",
        json={
            "title": "已结束",
            "content": "正文内容",
            "level": "info",
            "end_at": _iso(now - timedelta(hours=1)),
        },
    ).json()["notification"]
    n_inactive = client.post(
        "/api/admin/notifications",
        json={
            "title": "已停用",
            "content": "正文内容",
            "level": "info",
            "is_active": False,
            "end_at": _iso(now - timedelta(hours=1)),
        },
    ).json()["notification"]

    listing = {item["id"]: item for item in client.get("/api/admin/notifications").json()["items"]}
    assert listing[n_active["id"]]["effective_status"] == "active"
    assert listing[n_scheduled["id"]]["effective_status"] == "scheduled"
    assert listing[n_ended["id"]]["effective_status"] == "ended"
    # 停用优先于时间窗口：即使时间已过，状态仍为 inactive
    assert listing[n_inactive["id"]]["effective_status"] == "inactive"

    detail = client.get(f"/api/admin/notifications/{n_scheduled['id']}").json()["notification"]
    assert detail["effective_status"] == "scheduled"


def test_notification_images_validation_and_serialization(
    client: TestClient, fake_oss: dict, monkeypatch: pytest.MonkeyPatch
):
    admin_id = login_admin(client)["id"]
    key_a = _notif_key(admin_id, "a" * 32)
    key_b = _notif_key(admin_id, "b" * 32).replace(".jpg", ".png")
    other_key = _notif_key(admin_id + 1, "c" * 32)

    monkeypatch.setattr(
        "app.oss_storage.signed_get_url", lambda key: f"https://oss.example/{key}"
    )

    # 非本人 key -> 403
    stolen = client.post(
        "/api/admin/notifications",
        json={
            "title": "盗用图片",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": other_key, "original_name": "x.jpg"}],
        },
    )
    assert stolen.status_code == 403

    # 非 notifications 前缀 -> 422
    bad_prefix = client.post(
        "/api/admin/notifications",
        json={
            "title": "前缀错",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": f"posts/{admin_id}/2026/01/{'d' * 32}.jpg"}],
        },
    )
    assert bad_prefix.status_code == 422

    # 非图片扩展名 -> 422
    bad_ext = client.post(
        "/api/admin/notifications",
        json={
            "title": "扩展名错",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": f"notifications/{admin_id}/2026/01/{'e' * 32}.pdf"}],
        },
    )
    assert bad_ext.status_code == 422

    # 重复 object_key -> 422
    dup = client.post(
        "/api/admin/notifications",
        json={
            "title": "重复图",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": key_a}, {"object_key": key_a}],
        },
    )
    assert dup.status_code == 422

    # 超过 9 张 -> 422
    many = client.post(
        "/api/admin/notifications",
        json={
            "title": "图太多",
            "content": "正文内容",
            "level": "info",
            "images": [
                _notif_key(admin_id, f"{i:032x}") for i in range(10)
            ],
        },
    )
    assert many.status_code == 422

    # head_object 返回 None -> 400
    missing = client.post(
        "/api/admin/notifications",
        json={
            "title": "未上传",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": key_a, "original_name": "a.jpg"}],
        },
    )
    assert missing.status_code == 400

    fake_oss["heads"][key_a] = {"size": 1234, "content_type": "image/jpeg"}
    fake_oss["heads"][key_b] = {"size": 2048, "content_type": "image/png"}
    created = client.post(
        "/api/admin/notifications",
        json={
            "title": "带图公告",
            "content": "正文内容",
            "level": "info",
            "images": [
                {"object_key": key_a, "original_name": "a.jpg", "size_bytes": 1234},
                {"object_key": key_b, "original_name": "b.png", "size_bytes": 2048},
            ],
        },
    )
    assert created.status_code == 201, created.text
    n = created.json()["notification"]
    assert len(n["images"]) == 2
    admin_img = {img["object_key"]: img for img in n["images"]}
    assert admin_img[key_a]["url"] == f"https://oss.example/{key_a}"
    assert admin_img[key_a]["original_name"] == "a.jpg"
    assert admin_img[key_a]["mime_type"] == "image/jpeg"
    assert admin_img[key_b]["mime_type"] == "image/png"

    # 用户端：仅 url + original_name，过滤空 url
    client.post("/api/auth/logout")
    guest = client.get("/api/notifications/unread").json()
    user_item = next(item for item in guest["items"] if item["id"] == n["id"])
    assert len(user_item["images"]) == 2
    for img in user_item["images"]:
        assert set(img.keys()) == {"url", "original_name"}
        assert img["url"].startswith("https://oss.example/")


def test_notification_images_require_oss_enabled(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    admin_id = login_admin(client)["id"]
    # 未带图片 -> 201
    ok = client.post(
        "/api/admin/notifications",
        json={"title": "无图公告", "content": "正文内容", "level": "info"},
    )
    assert ok.status_code == 201

    # 模拟 OSS 未配置：带图片 -> 503
    monkeypatch.setattr("app.oss_storage.is_enabled", lambda: False)
    key = _notif_key(admin_id, "1" * 32)
    disabled = client.post(
        "/api/admin/notifications",
        json={
            "title": "图片公告",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": key}],
        },
    )
    assert disabled.status_code == 503


def test_notification_images_patch_remove_and_delete_cleanup(
    client: TestClient, fake_oss: dict
):
    admin_id = login_admin(client)["id"]
    key_a = _notif_key(admin_id, "a" * 32)
    key_b = _notif_key(admin_id, "b" * 32).replace(".jpg", ".png")
    key_c = _notif_key(admin_id, "c" * 32)
    fake_oss["heads"][key_a] = {"size": 100, "content_type": "image/jpeg"}
    fake_oss["heads"][key_b] = {"size": 200, "content_type": "image/png"}
    fake_oss["heads"][key_c] = {"size": 300, "content_type": "image/jpeg"}

    n = client.post(
        "/api/admin/notifications",
        json={
            "title": "图集公告",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": key_a}, {"object_key": key_b}],
        },
    ).json()["notification"]

    # PATCH 保留 A、移除 B：仅删除 B
    patched = client.patch(
        f"/api/admin/notifications/{n['id']}",
        json={"images": [{"object_key": key_a}]},
    )
    assert patched.status_code == 200
    assert fake_oss["deleted"] == [key_b]
    body = patched.json()["notification"]
    assert [img["object_key"] for img in body["images"]] == [key_a]

    # 新增 C：校验通过，不影响已删除记录
    patched2 = client.patch(
        f"/api/admin/notifications/{n['id']}",
        json={"images": [{"object_key": key_a}, {"object_key": key_c}]},
    )
    assert patched2.status_code == 200
    assert set(fake_oss["deleted"]) == {key_b}

    # images: [] 清空并清理全部旧 OSS
    cleared = client.patch(
        f"/api/admin/notifications/{n['id']}",
        json={"images": []},
    )
    assert cleared.status_code == 200
    assert cleared.json()["notification"]["images"] == []
    assert set(fake_oss["deleted"]) == {key_a, key_b, key_c}

    # DELETE 通知：逐张删除 OSS 对象，之后详情 404
    n2 = client.post(
        "/api/admin/notifications",
        json={
            "title": "待删公告",
            "content": "正文内容",
            "level": "info",
            "images": [{"object_key": key_a}, {"object_key": key_b}],
        },
    ).json()["notification"]
    assert client.delete(f"/api/admin/notifications/{n2['id']}").status_code == 200
    assert {key_a, key_b} <= set(fake_oss["deleted"])
    assert client.get(f"/api/admin/notifications/{n2['id']}").status_code == 404


def test_notification_legacy_data_compatibility(client: TestClient):
    login_admin(client)
    with app.state.testing_session() as db:
        legacy = Notification(
            title="旧版公告",
            content="这是一段纯文本旧正文，没有 Markdown 标记。",
            level="info",
            is_active=True,
            images=None,
            start_at=None,
            end_at=None,
        )
        db.add(legacy)
        db.commit()
        legacy_id = legacy.id
        str_images = Notification(
            title="字符串图片旧数据",
            content="旧正文",
            level="info",
            is_active=True,
            images=[_notif_key(1, "f" * 32)],
        )
        db.add(str_images)
        db.commit()
        str_id = str_images.id

    detail = client.get(f"/api/admin/notifications/{legacy_id}").json()["notification"]
    assert detail["images"] == []
    assert detail["start_at"] is None and detail["end_at"] is None
    assert detail["effective_status"] == "active"
    assert detail["content"] == "这是一段纯文本旧正文，没有 Markdown 标记。"

    client.post("/api/auth/logout")
    guest = client.get("/api/notifications/unread").json()
    legacy_item = next(item for item in guest["items"] if item["id"] == legacy_id)
    assert legacy_item["content"] == "这是一段纯文本旧正文，没有 Markdown 标记。"
    assert legacy_item["images"] == []

    # 字符串元素兼容：管理端把字符串当作 object_key
    client.post("/api/auth/logout")
    login_admin(client)
    admin_detail = client.get(f"/api/admin/notifications/{str_id}").json()["notification"]
    assert admin_detail["images"][0]["object_key"].endswith(".jpg")


def test_upload_presign_purpose_notification(client: TestClient, fake_oss: dict):
    register_and_verify(client, "通知上传者", "notif-upload@example.com")
    uid = client.get("/api/auth/me").json()["user"]["id"]

    resp = client.post(
        "/api/uploads/presign",
        json={
            "filename": "n.png",
            "content_type": "image/png",
            "size_bytes": 10,
            "media_type": "image",
            "purpose": "notification",
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    key = data["object_key"]
    assert key.startswith(f"notifications/{uid}/") and key.endswith(".png")
    assert data["purpose"] == "notification"

    # 通知用途不允许视频 -> 422
    bad_video = client.post(
        "/api/uploads/presign",
        json={
            "filename": "v.mp4",
            "content_type": "video/mp4",
            "size_bytes": 10,
            "media_type": "video",
            "purpose": "notification",
        },
    )
    assert bad_video.status_code == 422

    # 未知用途 -> 422
    unknown = client.post(
        "/api/uploads/presign",
        json={
            "filename": "x.png",
            "content_type": "image/png",
            "size_bytes": 10,
            "media_type": "image",
            "purpose": "avatar",
        },
    )
    assert unknown.status_code == 422

    config = client.get("/api/uploads/config").json()
    assert config["max_notification_images"] == 9

# --------------------------------------------------------------------------- #
# 机器人秘钥 + /api/bot/* 接口
# --------------------------------------------------------------------------- #


def test_bot_guide_is_public_and_machine_readable(client: TestClient):
    index = client.get("/api/bot")
    assert index.status_code == 200
    assert index.json()["guide"] == "/api/bot/guide"
    assert index.json()["guide_json"] == "/api/bot/guide?format=json"

    root = client.get("/api").json()
    assert root["bot_guide"] == "/api/bot/guide"

    # 公开可读，不需要机器人秘钥
    md = client.get("/api/bot/guide")
    assert md.status_code == 200
    assert md.headers["content-type"].startswith("text/markdown")
    text = md.text
    for needle in (
        "X-Bot-Key",
        "/api/uploads/presign",
        "/api/bot/me",
        "/api/bot/posts",
        "/api/bot/posts/{id}",
        "系统机器人",
        "circle",
        "20-5000",
        "9 张图片",
        "完整替换",
        "ngrok-skip-browser-warning",
    ):
        assert needle in text
    assert "trycloudflare.com" not in text

    structured = client.get("/api/bot/guide", params={"format": "json"})
    assert structured.status_code == 200
    assert structured.headers["content-type"].startswith("application/json")
    guide = structured.json()
    assert guide["auth"]["header"] == "X-Bot-Key"
    assert guide["auth"]["format"] == "gtbot_..."
    assert guide["transport_notes"]
    paths = {item["path"] for item in guide["endpoints"]}
    assert {
        "/api/bot/guide",
        "/api/uploads/presign",
        "/api/bot/me",
        "/api/bot/posts",
        "/api/bot/posts/{id}",
    }.issubset(paths)
    allowed = [item["key"] for item in guide["payload_rules"]["category"]["allowed"]]
    assert allowed == ["drama", "work", "campus", "neighbor", "circle", "midnight"]
    assert guide["payload_rules"]["title"]["min_length"] == 4
    assert guide["payload_rules"]["title"]["max_length"] == 80
    assert guide["payload_rules"]["content"]["min_length"] == 20
    assert guide["payload_rules"]["content"]["max_length"] == 5000
    assert guide["payload_rules"]["tags"]["max_count"] == 4
    assert guide["payload_rules"]["media"]["supported"] is True
    assert guide["payload_rules"]["media"]["max_images"] == 9
    assert guide["payload_rules"]["media"]["max_videos"] == 1
    assert set(guide["post_status_values"]) == {"active", "takedown", "deleted"}
    assert guide["error_codes"]["401"]
    assert guide["error_codes"]["409"]

    bad_format = client.get("/api/bot/guide", params={"format": "html"})
    assert bad_format.status_code == 400


def test_bot_key_admin_lifecycle_and_auth(client: TestClient):
    admin = login_admin(client)
    baseline_stats = client.get("/api/admin/stats").json()
    baseline_meta = client.get("/api/meta").json()["stats"]["users"]

    created = client.post("/api/admin/bot-keys", json={"name": "舆情机器人"})
    assert created.status_code == 201, created.text
    body = created.json()
    raw_key = body["key"]
    assert raw_key.startswith("gtbot_")
    meta_key = body["bot_key"]
    assert meta_key["name"] == "舆情机器人"
    assert meta_key["is_active"] is True
    assert raw_key.startswith(meta_key["key_prefix"])
    assert "key_hash" not in meta_key and "key" not in meta_key

    listed = client.get("/api/admin/bot-keys").json()
    assert listed["total"] == 1
    assert listed["items"][0]["id"] == meta_key["id"]
    assert "key" not in listed["items"][0]

    # 普通用户无权管理秘钥
    client.post("/api/auth/logout")
    register_and_verify(client, "普通秘钥测试", "botkey-normal@example.com")
    assert client.get("/api/admin/bot-keys").status_code == 403
    assert client.post("/api/admin/bot-keys", json={"name": "越权"}).status_code == 403

    # 缺少 / 错误的秘钥
    assert client.get("/api/bot/me").status_code == 401
    assert client.get("/api/bot/me", headers={"X-Bot-Key": "gtbot_wrong"}).status_code == 401

    # 正确秘钥：返回系统机器人身份
    me = client.get("/api/bot/me", headers={"X-Bot-Key": raw_key})
    assert me.status_code == 200, me.text
    me_data = me.json()
    assert me_data["author"]["username"] == "系统机器人"
    assert me_data["author"]["is_bot"] is True
    assert me_data["bot_key"]["id"] == meta_key["id"]

    # 系统机器人不出现在管理端用户列表、统计与站点用户数里
    client.post("/api/auth/logout")
    login_admin(client)
    stats = client.get("/api/admin/stats").json()
    assert stats["users"] == baseline_stats["users"] + 1  # 只多了普通秘钥测试用户
    assert stats["active_users"] == baseline_stats["active_users"] + 1
    users = client.get("/api/admin/users").json()["items"]
    assert all(u["username"] != "系统机器人" and u["role"] != "bot" for u in users)
    assert client.get("/api/meta").json()["stats"]["users"] == baseline_meta + 1
    # 管理员不能手动改机器人账号
    assert (
        client.patch(f"/api/admin/users/{me_data['author']['id']}", json={"is_active": False}).status_code
        == 400
    )

    # 停用后调用被拒绝，恢复后可继续调用
    key_id = meta_key["id"]
    stopped = client.post(f"/api/admin/bot-keys/{key_id}/toggle", json={"is_active": False})
    assert stopped.status_code == 200
    assert stopped.json()["bot_key"]["is_active"] is False
    assert client.get("/api/bot/me", headers={"X-Bot-Key": raw_key}).status_code == 403

    restored = client.post(f"/api/admin/bot-keys/{key_id}/toggle", json={"is_active": True})
    assert restored.status_code == 200
    assert restored.json()["bot_key"]["is_active"] is True
    touch = client.get("/api/bot/me", headers={"X-Bot-Key": raw_key})
    assert touch.status_code == 200
    keys_after = client.get("/api/admin/bot-keys").json()["items"]
    assert keys_after[0]["last_used_at"] is not None

    # 删除秘钥后立即失效
    deleted = client.delete(f"/api/admin/bot-keys/{key_id}")
    assert deleted.status_code == 200
    assert client.get("/api/bot/me", headers={"X-Bot-Key": raw_key}).status_code == 401
    assert client.get("/api/admin/bot-keys").json()["total"] == 0

    # 创建名称校验
    assert client.post("/api/admin/bot-keys", json={"name": "  "}).status_code == 422


def test_bot_post_crud_and_public_author_display(client: TestClient):
    login_admin(client)
    created_key = client.post("/api/admin/bot-keys", json={"name": "舆情同步"})
    assert created_key.status_code == 201
    raw_key = created_key.json()["key"]
    headers = {"X-Bot-Key": raw_key}
    client.post("/api/auth/logout")

    payload = {
        "title": "某地突发新闻热点速览",
        "content": "这是一条由舆情机器人自动同步的新闻摘要，正文长度超过二十个字，用于验证发帖和展示。",
        "category": "circle",
        "tags": ["#舆情", "热点", "新闻", "测试"],
    }
    created = client.post("/api/bot/posts", headers=headers, json=payload)
    assert created.status_code == 201, created.text
    post = created.json()["post"]
    post_id = post["id"]
    assert post["author"]["username"] == "系统机器人"
    assert post["author"]["is_bot"] is True
    assert post["content"] == payload["content"]
    assert post["tags"] == ["舆情", "热点", "新闻", "测试"]
    assert post["is_owner"] is True

    # 公开列表与详情显示为「系统机器人」+ 机器人标识
    public_list = client.get("/api/posts", params={"q": "突发新闻热点速览"}).json()["items"]
    item = next(p for p in public_list if p["id"] == post_id)
    assert item["author"]["username"] == "系统机器人"
    assert item["author"]["is_bot"] is True
    assert item["following_author"] is False

    detail = client.get(f"/api/posts/{post_id}")
    assert detail.status_code == 200
    assert detail.json()["post"]["author"]["is_bot"] is True

    # 机器人列表 / 搜索 / 详情
    bot_list = client.get("/api/bot/posts", headers=headers, params={"q": "舆情"}).json()
    assert bot_list["total"] == 1
    assert bot_list["items"][0]["id"] == post_id
    assert bot_list["items"][0]["content"] == payload["content"]

    bot_detail = client.get(f"/api/bot/posts/{post_id}", headers=headers)
    assert bot_detail.status_code == 200
    assert bot_detail.json()["post"]["title"] == payload["title"]

    # 更新
    updated = client.patch(
        f"/api/bot/posts/{post_id}",
        headers=headers,
        json={
            "title": "突发新闻热点更新版",
            "content": "更新后的正文内容依然超过二十个字，用于验证机器人编辑接口和公开页面同步生效。",
            "category": "work",
            "tags": ["更新"],
        },
    )
    assert updated.status_code == 200, updated.text
    up = updated.json()["post"]
    assert up["title"] == "突发新闻热点更新版"
    assert up["category"] == "work"
    assert up["tags"] == ["更新"]
    public_detail = client.get(f"/api/posts/{post_id}").json()["post"]
    assert public_detail["title"] == "突发新闻热点更新版"
    assert public_detail["category"] == "work"

    # 机器人接口支持媒体字段；媒体类型与扩展名不匹配时返回 422
    media_attempt = client.post(
        "/api/bot/posts",
        headers=headers,
        json={
            **payload,
            "media": [
                {
                    "object_key": "posts/1/2026/12/" + "a" * 32 + ".jpg",
                    "media_type": "video",
                }
            ],
        },
    )
    assert media_attempt.status_code == 422

    # 普通用户发的帖子不能被机器人秘钥读取 / 修改 / 删除
    register_and_verify(client, "普通人发帖", "human-post@example.com")
    human_post = create_post(client, title="普通用户发的测试瓜").json()["post"]
    assert client.get(f"/api/bot/posts/{human_post['id']}", headers=headers).status_code == 404
    assert (
        client.patch(
            f"/api/bot/posts/{human_post['id']}", headers=headers, json={"title": "越权修改测试"}
        ).status_code
        == 404
    )
    assert client.delete(f"/api/bot/posts/{human_post['id']}", headers=headers).status_code == 404

    # 普通用户不能关注系统机器人；推荐关注也不包含系统机器人
    me = client.get("/api/bot/me", headers=headers).json()
    assert client.post(f"/api/users/{me['author']['id']}/follow").status_code == 400
    suggestions = client.get("/api/users/suggestions").json()["items"]
    assert all(u["username"] != "系统机器人" and not u["is_bot"] for u in suggestions)

    # 删除（软删）：公开不可见，机器人仍可读状态，不能继续编辑
    client.post("/api/auth/logout")
    assert client.delete(f"/api/bot/posts/{post_id}", headers=headers).status_code == 200
    assert client.get(f"/api/posts/{post_id}").status_code == 404
    deleted_detail = client.get(f"/api/bot/posts/{post_id}", headers=headers).json()["post"]
    assert deleted_detail["status"] == "deleted"
    assert client.get("/api/bot/posts", headers=headers).json()["total"] == 1  # 默认 all
    assert (
        client.get("/api/bot/posts", headers=headers, params={"status": "active"}).json()["total"]
        == 0
    )
    assert (
        client.patch(
            f"/api/bot/posts/{post_id}", headers=headers, json={"title": "删除后还想改标题"}
        ).status_code
        == 409
    )

    # 管理员下架后机器人不能编辑，前台隐藏
    second = client.post("/api/bot/posts", headers=headers, json=payload)
    assert second.status_code == 201
    second_id = second.json()["post"]["id"]
    login_admin(client)
    takedown = client.post(f"/api/admin/posts/{second_id}/takedown", json={"reason": "测试下架"})
    assert takedown.status_code == 200
    client.post("/api/auth/logout")
    assert client.get(f"/api/posts/{second_id}").status_code == 404
    assert (
        client.patch(
            f"/api/bot/posts/{second_id}", headers=headers, json={"title": "下架后还想改标题"}
        ).status_code
        == 409
    )
    # 管理端帖子列表中机器人作者正常带 is_bot
    login_admin(client)
    admin_posts = client.get("/api/admin/posts", params={"q": "突发新闻热点速览"}).json()["items"]
    bot_admin_post = next(p for p in admin_posts if p["id"] == second_id)
    assert bot_admin_post["author"]["username"] == "系统机器人"
    assert bot_admin_post["author"]["is_bot"] is True


def test_bot_media_presign_create_and_patch(client: TestClient, fake_oss):
    login_admin(client)
    created_key = client.post("/api/admin/bot-keys", json={"name": "媒体机器人"})
    assert created_key.status_code == 201
    raw_key = created_key.json()["key"]
    headers = {"X-Bot-Key": raw_key}
    client.post("/api/auth/logout")

    image_payload = {
        "filename": "现场图.png",
        "content_type": "image/png",
        "media_type": "image",
        "size_bytes": 1234,
    }
    assert client.post("/api/uploads/presign", json=image_payload).status_code == 401

    me = client.get("/api/bot/me", headers=headers).json()
    bot_id = me["author"]["id"]
    assert me["author"]["is_bot"] is True

    presign1 = client.post("/api/uploads/presign", headers=headers, json=image_payload)
    assert presign1.status_code == 200, presign1.text
    key1 = presign1.json()["object_key"]
    assert key1.startswith(f"posts/{bot_id}/") and key1.endswith(".png")

    # Authorization: Bearer gtbot_... 同样可用
    presign2 = client.post(
        "/api/uploads/presign",
        headers={"Authorization": f"Bearer {raw_key}"},
        json={
            "filename": "第二张.jpg",
            "content_type": "image/jpeg",
            "media_type": "image",
            "size_bytes": 2345,
        },
    )
    assert presign2.status_code == 200, presign2.text
    key2 = presign2.json()["object_key"]

    presign_video = client.post(
        "/api/uploads/presign",
        headers=headers,
        json={
            "filename": "现场视频.mp4",
            "content_type": "video/mp4",
            "media_type": "video",
            "size_bytes": 4096,
        },
    )
    assert presign_video.status_code == 200, presign_video.text
    video_key = presign_video.json()["object_key"]

    # 机器人秘钥不能申请通知图片上传
    bad_purpose = client.post(
        "/api/uploads/presign",
        headers=headers,
        json={**image_payload, "purpose": "notification"},
    )
    assert bad_purpose.status_code == 400

    fake_oss["heads"].update(
        {
            key1: {"size": 1234, "content_type": "image/png"},
            key2: {"size": 2345, "content_type": "image/jpeg"},
            video_key: {"size": 4096, "content_type": "video/mp4"},
        }
    )

    def media_item(key: str, media_type: str, mime_type: str, size: int, name: str) -> dict:
        return {
            "object_key": key,
            "media_type": media_type,
            "mime_type": mime_type,
            "size_bytes": size,
            "original_name": name,
        }

    item1 = media_item(key1, "image", "image/png", 1234, "现场图.png")
    item2 = media_item(key2, "image", "image/jpeg", 2345, "第二张.jpg")
    item_video = media_item(video_key, "video", "video/mp4", 4096, "现场视频.mp4")

    created = client.post(
        "/api/bot/posts",
        headers=headers,
        json={
            "title": "机器人带图发帖测试",
            "content": "这是一条至少二十个字的测试正文，用来验证机器人接口可以正常上传并发布图片和视频。",
            "category": "circle",
            "tags": ["媒体"],
            "media": [item1, item_video],
        },
    )
    assert created.status_code == 201, created.text
    post = created.json()["post"]
    post_id = post["id"]
    assert post["author"]["username"] == "系统机器人"
    assert [m["object_key"] for m in post["media"]] == [key1, video_key]
    assert all(m["url"].endswith("?sig=get") for m in post["media"])

    # PATCH media 为完整替换：保留旧图 + 增加第二张图
    patched = client.patch(
        f"/api/bot/posts/{post_id}",
        headers=headers,
        json={"title": "机器人带图发帖更新版", "media": [item1, item2, item_video]},
    )
    assert patched.status_code == 200, patched.text
    patched_post = patched.json()["post"]
    assert patched_post["title"] == "机器人带图发帖更新版"
    assert [m["object_key"] for m in patched_post["media"]] == [key1, key2, video_key]

    # 不传 media 时保持现有媒体不变
    title_only = client.patch(
        f"/api/bot/posts/{post_id}",
        headers=headers,
        json={"content": "只改正文内容，媒体列表应该保持不变，正文仍然超过二十个字用于通过校验。"},
    )
    assert title_only.status_code == 200
    assert [m["object_key"] for m in title_only.json()["post"]["media"]] == [key1, key2, video_key]

    # 不能引用其他用户名下的 object_key
    foreign_key = f"posts/{bot_id + 1}/2026/12/{'b' * 32}.png"
    assert (
        client.patch(
            f"/api/bot/posts/{post_id}",
            headers=headers,
            json={"media": [media_item(foreign_key, "image", "image/png", 100, "别人的图.png")]},
        ).status_code
        == 403
    )

    # 传 [] 清空媒体并清理被移除的 OSS 对象
    cleared = client.patch(
        f"/api/bot/posts/{post_id}",
        headers=headers,
        json={"media": []},
    )
    assert cleared.status_code == 200
    assert cleared.json()["post"]["media"] == []
    assert set(fake_oss["deleted"]) == {key1, key2, video_key}
