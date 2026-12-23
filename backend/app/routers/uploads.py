from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status

from .. import oss_storage
from ..config import settings
from ..constants import (
    IMAGE_MIME_EXT,
    MAX_IMAGES_PER_POST,
    MAX_NOTIFICATION_IMAGES,
    MAX_VIDEOS_PER_POST,
    VIDEO_MIME_EXT,
)
from ..deps import get_current_uploader
from ..models import User, utcnow
from ..schemas import PresignUploadIn

router = APIRouter(prefix="/uploads", tags=["uploads"])


@router.get("/config")
def upload_config():
    return {
        "enabled": oss_storage.is_enabled(),
        "max_images": MAX_IMAGES_PER_POST,
        "max_videos": MAX_VIDEOS_PER_POST,
        "max_notification_images": MAX_NOTIFICATION_IMAGES,
        "max_image_mb": settings.oss_max_image_mb,
        "max_video_mb": settings.oss_max_video_mb,
        "accept": {
            "image": list(IMAGE_MIME_EXT.keys()),
            "video": list(VIDEO_MIME_EXT.keys()),
        },
        "presign_expire": settings.oss_presign_expire,
    }


@router.post("/presign")
def presign_upload(
    payload: PresignUploadIn,
    current: User = Depends(get_current_uploader),
):
    if current.is_system_bot and payload.purpose != "post":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="机器人秘钥仅支持上传帖子媒体",
        )
    if not oss_storage.is_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="图片/视频上传服务尚未配置",
        )
    ext_map = IMAGE_MIME_EXT if payload.media_type == "image" else VIDEO_MIME_EXT
    ext = ext_map[payload.content_type]
    now = utcnow()
    prefix = "notifications" if payload.purpose == "notification" else "posts"
    object_key = f"{prefix}/{current.id}/{now:%Y/%m}/{uuid.uuid4().hex}{ext}"
    try:
        upload_url, headers = oss_storage.presign_put(object_key, payload.content_type)
    except oss_storage.StorageError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {
        "upload_url": upload_url,
        "object_key": object_key,
        "method": "PUT",
        "headers": headers,
        "expires_in": settings.oss_presign_expire,
        "media_type": payload.media_type,
        "mime_type": payload.content_type,
        "purpose": payload.purpose,
        "original_name": payload.filename,
    }