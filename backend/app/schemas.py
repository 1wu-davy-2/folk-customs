from __future__ import annotations

import re
from datetime import datetime, timezone

from .config import settings
from .constants import (
    EMAIL_RE,
    EXT_MIME,
    HEX_COLOR_RE,
    IMAGE_EXTS,
    IMAGE_MIME_EXT,
    MAX_IMAGES_PER_POST,
    MAX_NOTIFICATION_IMAGES,
    MAX_VIDEOS_PER_POST,
    MEDIA_KEY_RE,
    MEDIA_TOKEN_RE,
    NOTIFICATION_IMAGE_KEY_RE,
    USERNAME_RE,
    VIDEO_EXTS,
    VIDEO_MIME_EXT,
)
from pydantic import BaseModel, field_validator, model_validator


def _clean_username(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("用户名格式不正确")
    value = value.strip()
    if not (2 <= len(value) <= 20):
        raise ValueError("用户名长度需为 2-20 个字符")
    if not USERNAME_RE.match(value):
        raise ValueError("用户名只能包含中文、字母、数字、下划线或短横线")
    return value


def _clean_email(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("邮箱格式不正确")
    value = value.strip().lower()
    if len(value) > 255 or not EMAIL_RE.match(value):
        raise ValueError("请输入有效的邮箱地址")
    return value


def _clean_password(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("密码格式不正确")
    if len(value) < 8:
        raise ValueError("密码至少需要 8 个字符")
    if len(value.encode("utf-8")) > 72:
        raise ValueError("密码过长（最多 72 字节）")
    return value


def _clean_bio(value: object) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValueError("简介格式不正确")
    value = value.strip()
    if len(value) > 100:
        raise ValueError("个人简介最多 100 个字符")
    return value


def _clean_tags(value: object) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        items = value.replace("，", ",").replace(" ", ",").split(",")
    elif isinstance(value, list):
        items = value
    else:
        raise ValueError("标签格式不正确")
    cleaned: list[str] = []
    for item in items:
        if not isinstance(item, str):
            continue
        tag = item.strip().lstrip("#").strip()
        if not tag:
            continue
        if len(tag) > 12:
            raise ValueError("单个标签最多 12 个字符")
        if tag not in cleaned:
            cleaned.append(tag)
    if len(cleaned) > 4:
        raise ValueError("最多添加 4 个标签")
    return cleaned


def _clean_category(value: object) -> str:
    from .constants import CATEGORY_MAP

    if not isinstance(value, str) or value not in CATEGORY_MAP:
        raise ValueError("请选择有效的瓜田分区")
    return value


def _clean_phone(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("请输入有效的 11 位手机号")
    value = value.strip()
    if not re.fullmatch(r"1[3-9]\d{9}", value):
        raise ValueError("请输入有效的 11 位手机号")
    return value


class RegisterIn(BaseModel):
    username: str
    email: str
    phone: str
    password: str

    _v_username = field_validator("username")(_clean_username)
    _v_email = field_validator("email")(_clean_email)
    _v_phone = field_validator("phone")(_clean_phone)
    _v_password = field_validator("password")(_clean_password)


class LoginIn(BaseModel):
    email: str
    password: str

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        return value.strip().lower()

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        if not value:
            raise ValueError("请输入密码")
        return value


def _clean_code(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("请输入 6 位数字验证码")
    value = value.strip()
    if not re.fullmatch(r"\d{6}", value):
        raise ValueError("请输入 6 位数字验证码")
    return value


def _clean_purpose(value: object) -> str:
    if value not in {"register", "reset"}:
        raise ValueError("验证码用途不正确")
    return str(value)


class VerifyEmailIn(BaseModel):
    email: str
    code: str

    _v_email = field_validator("email")(_clean_email)
    _v_code = field_validator("code")(_clean_code)


class ResendCodeIn(BaseModel):
    email: str
    purpose: str = "register"

    _v_email = field_validator("email")(_clean_email)
    _v_purpose = field_validator("purpose")(_clean_purpose)


class ForgotPasswordIn(BaseModel):
    email: str

    _v_email = field_validator("email")(_clean_email)


class ResetPasswordIn(BaseModel):
    email: str
    code: str
    password: str

    _v_email = field_validator("email")(_clean_email)
    _v_code = field_validator("code")(_clean_code)
    _v_password = field_validator("password")(_clean_password)


class PresignUploadIn(BaseModel):
    filename: str
    content_type: str
    media_type: str
    size_bytes: int
    purpose: str = "post"

    @field_validator("filename")
    @classmethod
    def validate_filename(cls, value: str) -> str:
        name = value.replace("\\", "/").split("/")[-1].strip()
        if not name:
            name = "未命名文件"
        return name[:180]

    @field_validator("content_type")
    @classmethod
    def validate_content_type(cls, value: str) -> str:
        cleaned = value.strip().lower().split(";")[0].strip()
        if cleaned not in {**IMAGE_MIME_EXT, **VIDEO_MIME_EXT}:
            raise ValueError("只支持 JPG/PNG/WebP/GIF 图片或 MP4/WebM 视频")
        return cleaned

    @field_validator("media_type")
    @classmethod
    def validate_media_type(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in {"image", "video"}:
            raise ValueError("媒体类型不正确")
        return cleaned

    @field_validator("purpose")
    @classmethod
    def validate_purpose(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in {"post", "notification"}:
            raise ValueError("上传用途不正确")
        return cleaned

    @model_validator(mode="after")
    def validate_upload(self) -> "PresignUploadIn":
        allowed = IMAGE_MIME_EXT if self.media_type == "image" else VIDEO_MIME_EXT
        if self.content_type not in allowed:
            raise ValueError("文件格式与媒体类型不匹配")
        if self.size_bytes <= 0:
            raise ValueError("文件大小不正确")
        max_mb = settings.oss_max_image_mb if self.media_type == "image" else settings.oss_max_video_mb
        if self.size_bytes > max_mb * 1024 * 1024:
            raise ValueError(f"单个{'图片' if self.media_type == 'image' else '视频'}不能超过 {max_mb}MB")
        if self.purpose == "notification" and self.media_type != "image":
            raise ValueError("通知仅支持上传图片")
        return self


class PostMediaIn(BaseModel):
    object_key: str
    media_type: str
    mime_type: str = ""
    size_bytes: int = 0
    original_name: str = ""

    @field_validator("object_key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        value = value.strip()
        match = MEDIA_KEY_RE.fullmatch(value)
        if not match:
            raise ValueError("媒体文件标识不正确")
        return value

    @field_validator("media_type")
    @classmethod
    def validate_media_type(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if cleaned not in {"image", "video"}:
            raise ValueError("媒体类型不正确")
        return cleaned

    @field_validator("original_name")
    @classmethod
    def validate_original_name(cls, value: str) -> str:
        return value.replace("\\", "/").split("/")[-1].strip()[:180]

    @model_validator(mode="after")
    def normalize_and_check(self) -> "PostMediaIn":
        ext = "." + self.object_key.rsplit(".", 1)[-1].lower()
        media_type = "image" if ext in IMAGE_EXTS else "video" if ext in VIDEO_EXTS else ""
        if media_type != self.media_type:
            raise ValueError("媒体类型与文件格式不匹配")
        self.mime_type = EXT_MIME.get(ext, "")
        if self.size_bytes < 0:
            raise ValueError("文件大小不正确")
        return self


class ProfileUpdateIn(BaseModel):
    username: str | None = None
    phone: str | None = None
    bio: str | None = None
    avatar_color: str | None = None

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str | None) -> str | None:
        return None if value is None else _clean_username(value)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        return None if value is None else _clean_phone(value)

    @field_validator("bio")
    @classmethod
    def validate_bio(cls, value: str | None) -> str | None:
        return None if value is None else _clean_bio(value)

    @field_validator("avatar_color")
    @classmethod
    def validate_avatar_color(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not HEX_COLOR_RE.match(value):
            raise ValueError("头像颜色格式不正确")
        return value.upper()


def _validate_media_items(media: list[PostMediaIn]) -> None:
    keys: set[str] = set()
    images = 0
    videos = 0
    for item in media:
        if item.object_key in keys:
            raise ValueError("不能重复添加同一个媒体文件")
        keys.add(item.object_key)
        if item.media_type == "image":
            images += 1
        else:
            videos += 1
    if images > MAX_IMAGES_PER_POST:
        raise ValueError(f"每颗瓜最多上传 {MAX_IMAGES_PER_POST} 张图片")
    if videos > MAX_VIDEOS_PER_POST:
        raise ValueError(f"每颗瓜最多上传 {MAX_VIDEOS_PER_POST} 个视频")


class PostCreateIn(BaseModel):
    title: str
    content: str
    category: str
    tags: list[str] = []
    media: list[PostMediaIn] = []

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        value = value.strip()
        if not (4 <= len(value) <= 80):
            raise ValueError("标题长度需为 4-80 个字符")
        return value

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        value = value.strip()
        plain = MEDIA_TOKEN_RE.sub("", value).strip()
        if not (20 <= len(plain) <= 5000):
            raise ValueError("正文长度需为 20-5000 个字符")
        return value

    @field_validator("category")
    @classmethod
    def validate_category(cls, value: str) -> str:
        return _clean_category(value)

    @field_validator("tags", mode="before")
    @classmethod
    def validate_tags(cls, value: object) -> list[str]:
        return _clean_tags(value)

    @model_validator(mode="after")
    def validate_media(self) -> "PostCreateIn":
        _validate_media_items(self.media)
        return self


class PostUpdateIn(BaseModel):
    title: str | None = None
    content: str | None = None
    category: str | None = None
    tags: list[str] | None = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not (4 <= len(value) <= 80):
            raise ValueError("标题长度需为 4-80 个字符")
        return value

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        plain = MEDIA_TOKEN_RE.sub("", value).strip()
        if not (20 <= len(plain) <= 5000):
            raise ValueError("正文长度需为 20-5000 个字符")
        return value

    @field_validator("category")
    @classmethod
    def validate_category(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _clean_category(value)

    @field_validator("tags", mode="before")
    @classmethod
    def validate_tags(cls, value: object) -> list[str] | None:
        if value is None:
            return None
        return _clean_tags(value)


class BotPostUpdateIn(PostUpdateIn):
    media: list[PostMediaIn] | None = None

    @model_validator(mode="after")
    def validate_media(self) -> "BotPostUpdateIn":
        if self.media is not None:
            _validate_media_items(self.media)
        return self


class CommentCreateIn(BaseModel):
    content: str
    parent_id: int | None = None

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("评论内容不能为空")
        if len(value) > 500:
            raise ValueError("评论最多 500 个字符")
        return value


NOTIFICATION_LEVELS = {"info", "success", "warning"}


def _clean_notification_title(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("请输入通知标题")
    value = value.strip()
    if not value:
        raise ValueError("请输入通知标题")
    if len(value) > 80:
        raise ValueError("标题最多 80 个字符")
    return value


def _clean_notification_content(value: object) -> str:
    if not isinstance(value, str):
        raise ValueError("请输入通知正文")
    value = value.strip()
    if not value:
        raise ValueError("请输入通知正文")
    if len(value) > 2000:
        raise ValueError("正文最多 2000 个字符")
    return value


def _clean_notification_level(value: object) -> str:
    if not isinstance(value, str) or value not in NOTIFICATION_LEVELS:
        raise ValueError("通知级别不正确")
    return value


def _normalize_utc_naive(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


class NotificationImageIn(BaseModel):
    object_key: str
    original_name: str = ""
    mime_type: str = ""
    size_bytes: int = 0

    @field_validator("object_key")
    @classmethod
    def validate_key(cls, value: str) -> str:
        value = value.strip()
        if not NOTIFICATION_IMAGE_KEY_RE.fullmatch(value):
            raise ValueError("通知图片标识不正确")
        return value

    @field_validator("original_name")
    @classmethod
    def validate_original_name(cls, value: str) -> str:
        return value.replace("\\", "/").split("/")[-1].strip()[:180]

    @field_validator("size_bytes")
    @classmethod
    def validate_size(cls, value: int) -> int:
        if value < 0:
            raise ValueError("图片大小不正确")
        return value

    @model_validator(mode="after")
    def fill_mime(self) -> "NotificationImageIn":
        ext = "." + self.object_key.rsplit(".", 1)[-1].lower()
        mime = EXT_MIME.get(ext, "")
        if not mime.startswith("image/"):
            raise ValueError("通知图片标识不正确")
        self.mime_type = mime
        return self


def _check_notification_images(images: list[NotificationImageIn]) -> None:
    keys = [img.object_key for img in images]
    if len(keys) > MAX_NOTIFICATION_IMAGES:
        raise ValueError("最多上传 9 张图片")
    if len(set(keys)) != len(keys):
        raise ValueError("不能重复添加同一张图片")


class NotificationCreateIn(BaseModel):
    title: str
    content: str
    level: str = "info"
    is_active: bool = True
    start_at: datetime | None = None
    end_at: datetime | None = None
    images: list[NotificationImageIn] = []

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        return _clean_notification_title(value)

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        return _clean_notification_content(value)

    @field_validator("level")
    @classmethod
    def validate_level(cls, value: str) -> str:
        return _clean_notification_level(value)

    @field_validator("start_at", "end_at")
    @classmethod
    def normalize_time(cls, value: datetime | None) -> datetime | None:
        return _normalize_utc_naive(value)

    @model_validator(mode="after")
    def validate_images_window(self) -> "NotificationCreateIn":
        _check_notification_images(self.images)
        if self.start_at is not None and self.end_at is not None and self.end_at <= self.start_at:
            raise ValueError("结束时间必须晚于开启时间")
        return self


class NotificationUpdateIn(BaseModel):
    title: str | None = None
    content: str | None = None
    level: str | None = None
    is_active: bool | None = None
    start_at: datetime | None = None
    end_at: datetime | None = None
    images: list[NotificationImageIn] | None = None

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str | None) -> str | None:
        return None if value is None else _clean_notification_title(value)

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str | None) -> str | None:
        return None if value is None else _clean_notification_content(value)

    @field_validator("level")
    @classmethod
    def validate_level(cls, value: str | None) -> str | None:
        return None if value is None else _clean_notification_level(value)

    @field_validator("start_at", "end_at")
    @classmethod
    def normalize_time(cls, value: datetime | None) -> datetime | None:
        return _normalize_utc_naive(value)

    @model_validator(mode="after")
    def validate_images_window(self) -> "NotificationUpdateIn":
        _check_notification_images(self.images or [])
        if self.start_at is not None and self.end_at is not None and self.end_at <= self.start_at:
            raise ValueError("结束时间必须晚于开启时间")
        return self


class BotKeyCreateIn(BaseModel):
    name: str

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        value = (value or "").strip()
        if not (1 <= len(value) <= 30):
            raise ValueError("秘钥备注名称需为 1-30 个字符")
        return value