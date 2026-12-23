from __future__ import annotations

import re

CATEGORIES = [
    {
        "key": "drama",
        "label": "情感抓马",
        "emoji": "💔",
        "color": "#E4573C",
        "desc": "爱恨情仇，句句有回响",
    },
    {
        "key": "work",
        "label": "职场人间",
        "emoji": "💼",
        "color": "#1F6D52",
        "desc": "工位附近的魔幻现实主义",
    },
    {
        "key": "campus",
        "label": "校园树洞",
        "emoji": "🎒",
        "color": "#C58B22",
        "desc": "宿舍、食堂与青春小事",
    },
    {
        "key": "neighbor",
        "label": "邻里奇谈",
        "emoji": "🏘️",
        "color": "#67558F",
        "desc": "小区、电梯和热心街坊",
    },
    {
        "key": "circle",
        "label": "圈内速报",
        "emoji": "📣",
        "color": "#2F64A8",
        "desc": "片场、行业与道听途说",
    },
    {
        "key": "midnight",
        "label": "深夜闲聊",
        "emoji": "🌙",
        "color": "#3F3A4C",
        "desc": "凌晨两点，适合说点真心话",
    },
]

CATEGORY_MAP = {item["key"]: item for item in CATEGORIES}

AVATAR_COLORS = [
    "#E4573C",
    "#1F6D52",
    "#C58B22",
    "#67558F",
    "#2F64A8",
    "#C15E70",
    "#7A6247",
    "#3F3A4C",
]

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
USERNAME_RE = re.compile(r"^[A-Za-z0-9_\-\u4e00-\u9fff]+$")
HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}$")

# Uploads
IMAGE_MIME_EXT = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
VIDEO_MIME_EXT = {
    "video/mp4": ".mp4",
    "video/webm": ".webm",
}
EXT_MIME = {ext: mime for mime, ext in {**IMAGE_MIME_EXT, **VIDEO_MIME_EXT}.items()}
IMAGE_EXTS = set(IMAGE_MIME_EXT.values())
VIDEO_EXTS = set(VIDEO_MIME_EXT.values())
ALL_MEDIA_EXTS = IMAGE_EXTS | VIDEO_EXTS
MEDIA_KEY_RE = re.compile(
    r"^posts/(\d+)/\d{4}/\d{2}/[0-9a-f]{32}\.(jpg|jpeg|png|webp|gif|mp4|webm)$"
)
# 正文里的图文混排标记，例如 【图1】【视频1】，不参与摘要与字数统计
MEDIA_TOKEN_RE = re.compile(r"【(?:图|视频)\d+】")
MAX_IMAGES_PER_POST = 9
MAX_VIDEOS_PER_POST = 1
NOTIFICATION_IMAGE_KEY_RE = re.compile(
    r"^notifications/(\d+)/\d{4}/\d{2}/[0-9a-f]{32}\.(jpg|jpeg|png|webp|gif)$"
)
MAX_NOTIFICATION_IMAGES = 9

# 外部机器人专用接口：使用秘钥发帖时统一挂在「系统机器人」名下
SYSTEM_BOT_USERNAME = "系统机器人"
SYSTEM_BOT_EMAIL = "system-bot@guatian.local"
SYSTEM_BOT_BIO = "瓜田系统机器人，自动同步热点与舆情。"
SYSTEM_BOT_AVATAR_COLOR = "#2F64A8"
BOT_API_KEY_PREFIX = "gtbot_"