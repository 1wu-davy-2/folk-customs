from __future__ import annotations

from typing import Any
from urllib.parse import quote

import oss2

from .config import settings


class StorageError(RuntimeError):
    """Raised when OSS is unavailable or returns an unexpected error."""


def is_enabled() -> bool:
    return bool(
        settings.oss_enabled
        and settings.oss_access_key_id
        and settings.oss_access_key_secret
        and settings.oss_bucket
        and settings.oss_endpoint
    )


def _bucket() -> oss2.Bucket:
    auth = oss2.Auth(settings.oss_access_key_id, settings.oss_access_key_secret)
    return oss2.Bucket(
        auth,
        settings.oss_endpoint,
        settings.oss_bucket,
        connect_timeout=15,
    )


def presign_put(object_key: str, content_type: str) -> tuple[str, dict[str, str]]:
    if not is_enabled():
        raise StorageError("OSS 未配置")
    headers = {"Content-Type": content_type}
    try:
        url = _bucket().sign_url(
            "PUT",
            object_key,
            settings.oss_presign_expire,
            slash_safe=True,
            headers=headers,
        )
    except oss2.exceptions.OssError as exc:
        raise StorageError("生成上传地址失败，请稍后重试") from exc
    return url, headers


def head_object(object_key: str) -> dict[str, Any] | None:
    if not is_enabled():
        raise StorageError("OSS 未配置")
    try:
        result = _bucket().head_object(object_key)
        return {
            "size": int(result.content_length or 0),
            "content_type": (result.content_type or "").lower(),
        }
    except oss2.exceptions.NoSuchKey:
        return None
    except oss2.exceptions.OssError as exc:
        if exc.status == 404:
            return None
        raise StorageError("校验上传文件失败，请稍后重试") from exc


def signed_get_url(object_key: str) -> str:
    if not is_enabled():
        return ""
    if settings.oss_public_base_url:
        return f"{settings.oss_public_base_url.rstrip('/')}/{quote(object_key)}"
    try:
        return _bucket().sign_url(
            "GET",
            object_key,
            settings.oss_get_url_expire,
            slash_safe=True,
        )
    except oss2.exceptions.OssError:
        return ""


def delete_object(object_key: str) -> bool:
    if not is_enabled():
        return False
    try:
        _bucket().delete_object(object_key)
        return True
    except oss2.exceptions.OssError:
        return False