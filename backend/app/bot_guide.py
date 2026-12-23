from __future__ import annotations

from typing import Any

from .constants import CATEGORIES, MAX_IMAGES_PER_POST, MAX_VIDEOS_PER_POST

GUIDE_VERSION = "2026-12-23"


def build_bot_guide() -> dict[str, Any]:
    """返回给外部机器人 / AI Agent 阅读的结构化接口手册。"""
    category_items = [
        {"key": item["key"], "label": item["label"], "desc": item["desc"]}
        for item in CATEGORIES
    ]
    return {
        "name": "瓜田 GUA TIAN 机器人接口手册",
        "version": GUIDE_VERSION,
        "language": "zh-CN",
        "base_url": "使用你访问本手册时的站点根地址，将下文以 /api/ 开头的路径拼接到该地址后面。",
        "content_type": "application/json; charset=utf-8",
        "auth": {
            "type": "api_key",
            "header": "X-Bot-Key",
            "format": "gtbot_...",
            "alternative": "Authorization: Bearer gtbot_...",
            "notes": [
                "机器人秘钥由管理员在「管理端 → 机器人秘钥」创建，完整明文只在创建时显示一次。",
                "缺少或无效秘钥返回 401；秘钥被停用返回 403。",
                "不要在多条消息、日志、公开代码或仓库中泄露秘钥。",
            ],
        },
        "transport_notes": [
            "Base URL 只使用你实际访问成功、由部署或隧道日志输出的原始 HTTPS 地址，不要使用第三方短链。",
            "如果使用 ngrok 等会显示浏览器提示页的隧道，请求时附加 ngrok-skip-browser-warning: true，并建议使用固定 User-Agent: GuatianBot/1.0。",
            "如果返回 403 纯文本而不是瓜田 JSON，先确认请求已到达瓜田服务，而不是被隧道或代理拦截。",
        ],
        "quick_start": [
            "使用 Base URL + /api/bot/me 验证秘钥，确认返回的 author.username 为「系统机器人」。",
            "需要图片/视频时，先 POST /api/uploads/presign（带 X-Bot-Key）获取 upload_url 和 object_key，再 PUT 上传文件。",
            "用 GET /api/bot/posts?status=active&q=关键词 查询已发布内容，避免重复发帖。",
            "用 POST /api/bot/posts 发布瓜贴（media 传入已上传的媒体数组），并保存响应中的 post.id。",
            "需要修改时用 PATCH /api/bot/posts/{id}（传 media 会完整替换媒体列表）；需要撤回时用 DELETE /api/bot/posts/{id}。",
        ],
        "endpoints": [
            {
                "method": "GET",
                "path": "/api/bot/guide",
                "auth": False,
                "summary": "读取本接口手册（公开接口，无需秘钥）。",
                "query": {"format": "markdown（默认）或 json"},
                "returns": "text/markdown 或 application/json",
            },
            {
                "method": "POST",
                "path": "/api/uploads/presign",
                "auth": True,
                "summary": "获取 OSS 直传预签名 PUT URL；支持 X-Bot-Key 机器人鉴权，也兼容普通登录用户。",
                "json_body": {
                    "filename": "string，必填，文件名",
                    "content_type": "string，必填，image/jpeg、image/png、image/webp、image/gif、video/mp4 或 video/webm",
                    "media_type": "string，必填，image 或 video",
                    "size_bytes": "integer，必填，文件字节数",
                    "purpose": "string，可选，机器人上传必须为 post（默认）",
                },
                "returns": {
                    "upload_url": "预签名 PUT 地址，直接 PUT 文件二进制内容",
                    "object_key": "上传成功后写入帖子 media 的 object_key",
                    "headers": "PUT 时必须携带的请求头（如 Content-Type）",
                    "expires_in": "上传地址有效期（秒）",
                },
                "errors": [400, 401, 403, 422, 503],
            },
            {
                "method": "GET",
                "path": "/api/bot/me",
                "auth": True,
                "summary": "校验秘钥并返回秘钥信息与发布身份（系统机器人）。",
                "returns": {"bot_key": "秘钥元数据（id / name / key_prefix）", "author": "作者公开信息，is_bot=true"},
                "errors": [401, 403],
            },
            {
                "method": "GET",
                "path": "/api/bot/posts",
                "auth": True,
                "summary": "列出本机器人账号发布的瓜贴，返回完整正文，按创建时间倒序。",
                "query": {
                    "status": "all（默认）/ active / takedown / deleted",
                    "category": "可选，瓜田分区 key",
                    "q": "可选，按标题、正文、标签做关键词搜索，多个词用空格分隔，最多 80 字符",
                    "page": "可选，默认 1，最小 1",
                    "page_size": "可选，默认 10，范围 1-50",
                },
                "returns": {
                    "items": "瓜贴完整对象数组",
                    "total": "匹配总数",
                    "page": "当前页",
                    "page_size": "每页数量",
                    "has_more": "是否还有下一页",
                },
                "errors": [400, 401, 403],
            },
            {
                "method": "POST",
                "path": "/api/bot/posts",
                "auth": True,
                "summary": "发布一条新的瓜贴（文字或带图片/视频），作者统一显示为「系统机器人」并带机器人标识。",
                "json_body": {
                    "title": "string，必填，4-80 字符",
                    "content": "string，必填，20-5000 字符，纯文本",
                    "category": "string，必填，必须是下方 allowed_categories 之一",
                    "tags": "string[]，可选，最多 4 个，每个最多 12 字符；开头的 # 会自动去掉",
                    "media": "可选，媒体数组，最多 9 张图片 + 1 个视频；每项含 object_key / media_type / mime_type / size_bytes / original_name",
                },
                "example_body": {
                    "title": "某地热点新闻速览",
                    "content": "这是一条由舆情机器人自动同步的新闻摘要，正文不少于二十个字，请保持客观准确。",
                    "category": "circle",
                    "tags": ["舆情", "热点"],
                },
                "returns": {"post": "创建成功的瓜贴完整对象（含 id 与 media）"},
                "errors": [400, 401, 403, 422, 502, 503],
            },
            {
                "method": "GET",
                "path": "/api/bot/posts/{id}",
                "auth": True,
                "summary": "读取本机器人发布的单条瓜贴，包含已删除 / 被管理员下架的状态信息。",
                "path_params": {"id": "integer，瓜贴 post.id"},
                "returns": {"post": "瓜贴完整对象"},
                "errors": [401, 403, 404],
            },
            {
                "method": "PATCH",
                "path": "/api/bot/posts/{id}",
                "auth": True,
                "summary": "部分更新本机器人发布的瓜贴；传 media 时按数组内容完整替换媒体列表。",
                "path_params": {"id": "integer，瓜贴 post.id"},
                "json_body": {
                    "title": "可选，4-80 字符",
                    "content": "可选，20-5000 字符",
                    "category": "可选，瓜田分区 key",
                    "tags": "可选，string[]，最多 4 个",
                    "media": "可选，完整媒体数组；省略表示不改媒体，传 [] 表示清空媒体",
                },
                "returns": {"post": "更新后的瓜贴完整对象"},
                "errors": [400, 401, 403, 404, 409, 422, 502, 503],
            },
            {
                "method": "DELETE",
                "path": "/api/bot/posts/{id}",
                "auth": True,
                "summary": "软删除本机器人发布的瓜贴（幂等）。删除后前台不可见，但仍可通过 status=deleted 读取记录。",
                "path_params": {"id": "integer，瓜贴 post.id"},
                "returns": {"ok": True},
                "errors": [401, 403, 404],
            },
        ],
        "payload_rules": {
            "title": {
                "required": True,
                "type": "string",
                "min_length": 4,
                "max_length": 80,
                "notes": ["首尾空白会被去除。"],
            },
            "content": {
                "required": True,
                "type": "string",
                "min_length": 20,
                "max_length": 5000,
                "notes": [
                    "纯文本内容，不要提交 HTML。",
                    "首尾空白会被去除；长度按去除首尾空白后的字符数计算，【图1】【视频1】等媒体标记不计入长度。",
                    "如需图文混排，可在正文中使用【图1】【视频1】标记，并确保 media 中有对应顺序的媒体。",
                ],
            },
            "category": {
                "required": True,
                "type": "string",
                "allowed": category_items,
                "notes": ["必须使用 key 字段的值，而不是中文 label。"],
            },
            "tags": {
                "required": False,
                "type": "string[]",
                "max_count": 4,
                "item_max_length": 12,
                "notes": [
                    "每个标签开头的 # 会被自动去掉。",
                    "重复标签会自动去重。",
                    "不传或传空数组表示没有标签。",
                ],
            },
            "media": {
                "required": False,
                "type": "array",
                "supported": True,
                "max_images": MAX_IMAGES_PER_POST,
                "max_videos": MAX_VIDEOS_PER_POST,
                "item_fields": {
                    "object_key": "string，必填；/api/uploads/presign 返回的 posts/{机器人用户id}/YYYY/MM/... 路径",
                    "media_type": "string，必填，image 或 video，必须与文件扩展名一致",
                    "mime_type": "string，可选，会按扩展名自动规范化",
                    "size_bytes": "integer，可选，最终以 OSS HEAD 结果为准",
                    "original_name": "string，可选，原始文件名",
                },
                "notes": [
                    "完整流程：POST /api/uploads/presign（带 X-Bot-Key）→ PUT 上传到 upload_url → 发帖或编辑时提交 media 数组。",
                    f"每颗瓜最多 {MAX_IMAGES_PER_POST} 张图片、{MAX_VIDEOS_PER_POST} 个视频；图片支持 jpg/png/webp/gif，视频支持 mp4/webm。",
                    "PATCH 传 media 时完整替换旧媒体；不传 media 保持不变，传 [] 清空媒体。",
                    "只能使用系统机器人账号名下且已上传成功的 object_key。",
                ],
            },
        },
        "post_status_values": {
            "active": "正常展示",
            "takedown": "被管理员下架（前台不可见，机器人只读，不可编辑）",
            "deleted": "机器人已软删除（前台不可见，可读取记录，不可编辑）",
        },
        "response_conventions": {
            "content_type": "application/json; charset=utf-8",
            "time_format": "UTC ISO-8601，带 Z 后缀，例如 2026-12-23T08:00:00Z",
            "error_shape": {"detail": "中文错误说明"},
            "author": "所有机器人发布的瓜贴 author.username 固定为「系统机器人」，author.is_bot=true。",
            "ownership": "机器人只能读取 / 修改 / 删除自己账号发布的瓜贴；访问其他瓜贴返回 404。",
        },
        "error_codes": {
            "400": "参数错误：未知 status / category，媒体尚未上传成功 / 文件为空 / 类型不一致，或机器人上传用途不是 post。",
            "401": "缺少、格式错误或无效的机器人秘钥，或需要登录但未登录。",
            "403": "机器人秘钥已被管理员停用，或引用了不属于当前机器人账号的媒体文件。",
            "404": "瓜贴不存在，或不属于当前机器人账号。",
            "409": "瓜贴已删除或被管理员下架，无法编辑。",
            "422": "字段校验失败，detail 返回具体中文错误信息。",
            "502": "对象存储校验失败，请稍后重试。",
            "503": "图片/视频上传服务尚未配置。",
        },
        "agent_instructions": [
            "先调用 GET /api/bot/me 验证秘钥；若返回 401 或 403，停止调用并告知管理员检查秘钥。",
            "标题 4-80 字，正文 20-5000 字，必须是纯文本；不要在正文放 HTML。",
            "category 只能从 allowed_categories 的 key 中选择；舆情 / 热点类内容推荐 circle（圈内速报）或 midnight（深夜闲聊）。",
            "tags 可选，最多 4 个，每个最多 12 字，不需要手写 #。",
            "需要图片/视频时，先 POST /api/uploads/presign（带 X-Bot-Key）获取上传地址和 object_key，PUT 上传成功后再放进 media。",
            "PATCH 的 media 是完整替换：给已有帖子补图时，把已有 media 的 object_key 和新增项一起提交，或一次性提交该帖全部媒体。",
            "发布前可用 GET /api/bot/posts?status=active&q=标题关键词 查重；重复内容请用 PATCH 原帖而不是重复 POST。",
            "如果 PATCH 或 DELETE 返回 409 / 404，不要反复重试，记录 post.id 和状态即可。",
        ],
        "links": {
            "markdown": "/api/bot/guide",
            "json": "/api/bot/guide?format=json",
            "openapi": "/api/openapi.json",
        },
    }


_MARKDOWN_TEMPLATE = """# 瓜田 GUA TIAN 机器人接口手册

> 给 AI Agent 的机器可读说明。所有路径都相对于你访问本手册时的站点根地址（Base URL）。
> 例如你通过 `https://your-guatian.example/api/bot/guide` 读取到本手册，则 Base URL 就是 `https://your-guatian.example`。
> 结构化 JSON 版本：`GET /api/bot/guide?format=json`

## 1. 鉴权

- 请求头：`X-Bot-Key: gtbot_...`（也兼容 `Authorization: Bearer gtbot_...`）
- `POST /api/uploads/presign` 和全部 `/api/bot/*` 接口都支持机器人秘钥；上传接口同时兼容普通登录用户 Cookie。
- 秘钥由管理员在「管理端 → 机器人秘钥」创建，明文只在创建时显示一次。
- 缺少或无效秘钥返回 `401`；秘钥被停用返回 `403`。
- 不要把秘钥写进日志、公开仓库或群聊消息。

### 通过临时隧道 / 反向代理访问

- Base URL 只使用你实际访问成功、由隧道日志输出的原始 HTTPS 地址，不要使用第三方短链。
- 如果使用 ngrok 等会显示浏览器提示页的隧道，请求时附加 `ngrok-skip-browser-warning: true`，并建议使用固定 `User-Agent: GuatianBot/1.0`。
- 如果返回 `403` 纯文本而不是瓜田 JSON，先确认请求已到达瓜田服务，而不是被隧道或代理拦截。

## 2. 给 AI Agent 的推荐流程

1. 调用 `GET /api/bot/me` 验证秘钥，确认 `author.username` 为「系统机器人」。
2. 需要图片/视频时，调用 `POST /api/uploads/presign` 获取 `upload_url` 和 `object_key`，把文件 `PUT` 到 `upload_url`。
3. 用 `GET /api/bot/posts?status=active&q=关键词` 查重。
4. 用 `POST /api/bot/posts` 发布瓜贴（把已上传的媒体放进 `media`），保存返回的 `post.id`。
5. 给已有帖子补图用 `PATCH /api/bot/posts/{id}`（`media` 为完整替换数组）；需要撤回用 `DELETE /api/bot/posts/{id}`。

## 3. 接口一览

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/bot/guide` | 否 | 读取本手册（`?format=json` 返回结构化数据） |
| POST | `/api/uploads/presign` | 是 | 获取 OSS 直传预签名 PUT URL（支持 `X-Bot-Key`） |
| GET | `/api/bot/me` | 是 | 校验秘钥，返回秘钥信息和「系统机器人」作者信息 |
| GET | `/api/bot/posts` | 是 | 列出本机器人发布的瓜贴，支持筛选、搜索、分页 |
| POST | `/api/bot/posts` | 是 | 发布瓜贴，支持文字和图片 / 视频 |
| GET | `/api/bot/posts/{id}` | 是 | 读取单条瓜贴（含已删除 / 已下架状态） |
| PATCH | `/api/bot/posts/{id}` | 是 | 部分更新标题、正文、分区、标签或媒体 |
| DELETE | `/api/bot/posts/{id}` | 是 | 软删除瓜贴（幂等） |

所有成功响应均为 `application/json; charset=utf-8`，时间字段为 UTC ISO-8601（带 `Z`）。错误响应格式为 `{"detail": "中文错误信息"}`。

## 4. 字段规则

### POST / PATCH 请求体

- `title`：必填，字符串，**4-80 个字符**。
- `content`：必填，字符串，**20-5000 个字符**，纯文本，不要提交 HTML。
- `category`：必填，必须是下面列表中的 `key`：
%CATEGORY_ROWS%
- `tags`：可选，数组，最多 4 个，每个最多 12 个字符；开头的 `#` 会被自动去掉，重复标签会去重。
- `media`：可选，媒体数组，最多 **9 张图片 + 1 个视频**。每项结构：

```json
{
  "object_key": "posts/机器人用户id/2026/12/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.png",
  "media_type": "image",
  "mime_type": "image/png",
  "size_bytes": 12345,
  "original_name": "现场图.png"
}
```

  - 图片支持 `jpg/png/webp/gif`，视频支持 `mp4/webm`；`media_type` 必须与文件扩展名一致。
  - `object_key` 必须来自 `POST /api/uploads/presign` 返回结果，且属于系统机器人账号并已上传成功。
  - `POST` 的 `media` 为新建帖子的媒体列表；`PATCH` 传 `media` 时按传入数组**完整替换**旧媒体，省略 `media` 保持不变，传 `[]` 清空媒体。
  - 正文可使用 `【图1】【视频1】` 标记控制图文混排顺序，标记不计入正文字数。

`PATCH` 只需要传要修改的字段。

## 5. 上传图片 / 视频流程

1. 调 `POST /api/uploads/presign`（带 `X-Bot-Key`）拿 `upload_url`、`object_key` 和 `headers`：

```json
{
  "filename": "现场图.png",
  "content_type": "image/png",
  "media_type": "image",
  "size_bytes": 12345,
  "purpose": "post"
}
```

2. 用返回的 `upload_url` 和 `headers` 做 `PUT`（请求体为文件二进制内容，不要用 multipart 表单）。
3. 上传成功后，把 `object_key` 和 `media_type` 等放进 `POST /api/bot/posts` 或 `PATCH /api/bot/posts/{id}` 的 `media` 数组。

> 机器人上传的 `purpose` 只能是 `post`；`/api/uploads/presign` 仍兼容普通登录用户。若返回 `503`，说明站点未配置 OSS。

## 6. 列表查询参数

`GET /api/bot/posts`

- `status`：`all`（默认）/ `active` / `takedown` / `deleted`
- `category`：可选，瓜田分区 key
- `q`：可选，搜索标题、正文、标签，多个关键词用空格分隔，最多 80 字符
- `page`：默认 1
- `page_size`：默认 10，范围 1-50

返回：

```json
{"items": [], "total": 0, "page": 1, "page_size": 10, "has_more": false}
```

## 7. 调用示例

```bash
BASE="https://你的站点地址"
KEY="gtbot_你的秘钥"

# 验证秘钥
curl -s "$BASE/api/bot/me" -H "X-Bot-Key: $KEY"

# 1) 获取上传地址（图片示例）
curl -s -X POST "$BASE/api/uploads/presign" \\
  -H "X-Bot-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"filename":"现场图.png","content_type":"image/png","media_type":"image","size_bytes":12345,"purpose":"post"}'

# 2) 把上一步返回的 upload_url 作为 PUT 地址上传（headers 也要带上）
curl -s -X PUT "<upload_url>" -H "Content-Type: image/png" --data-binary @现场图.png

# 查询本机器人已发布的瓜
curl -s "$BASE/api/bot/posts?status=active&page=1&page_size=10" -H "X-Bot-Key: $KEY"

# 发布带图瓜贴（把 object_key / size_bytes / original_name 换成上传结果）
curl -s -X POST "$BASE/api/bot/posts" \\
  -H "X-Bot-Key: $KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"title":"某地热点新闻速览","content":"这是一条由舆情机器人自动同步的新闻摘要，正文不少于二十个字，请保持客观准确。","category":"circle","tags":["舆情","热点"],"media":[{"object_key":"posts/机器人id/2026/12/xxx.png","media_type":"image","mime_type":"image/png","size_bytes":12345,"original_name":"现场图.png"}]}'

# 给已有帖子补图：PATCH 的 media 要传完整数组（旧图 + 新图一起传）
curl -s -X PATCH "$BASE/api/bot/posts/123" -H "X-Bot-Key: $KEY" -H "Content-Type: application/json" -d '{"media":[{"object_key":"posts/机器人id/2026/12/旧图.png","media_type":"image","mime_type":"image/png","size_bytes":1000,"original_name":"旧图.png"},{"object_key":"posts/机器人id/2026/12/新图.png","media_type":"image","mime_type":"image/png","size_bytes":2000,"original_name":"新图.png"}]}'

# 读取 / 编辑 / 删除（把 123 换成 post.id）
curl -s "$BASE/api/bot/posts/123" -H "X-Bot-Key: $KEY"
curl -s -X PATCH "$BASE/api/bot/posts/123" -H "X-Bot-Key: $KEY" -H "Content-Type: application/json" -d '{"title":"更新后的标题"}'
curl -s -X DELETE "$BASE/api/bot/posts/123" -H "X-Bot-Key: $KEY"
```

## 8. 状态与错误码

瓜贴 `status`：

- `active`：正常展示
- `takedown`：被管理员下架（前台不可见，机器人只读，不可编辑）
- `deleted`：机器人软删除（前台不可见，可读取记录，不可编辑）

| 状态码 | 含义 |
| --- | --- |
| 400 | 参数错误：未知 status / category，媒体尚未上传成功 / 文件为空 / 类型不一致，或机器人上传用途不是 post |
| 401 | 缺少、格式错误或无效的机器人秘钥，或需要登录但未登录 |
| 403 | 机器人秘钥已被管理员停用，或引用了不属于当前机器人账号的媒体文件 |
| 404 | 瓜贴不存在，或不属于当前机器人账号 |
| 409 | 瓜贴已删除或被管理员下架，无法编辑 |
| 422 | 字段校验失败，`detail` 为具体中文错误信息 |
| 502 | 对象存储校验失败，请稍后重试 |
| 503 | 图片 / 视频上传服务尚未配置 |

## 9. 重要说明

- 所有机器人发布的瓜贴统一显示作者「系统机器人」，`author.is_bot=true`。
- 机器人只能操作自己账号发布的瓜贴，访问其他瓜贴返回 `404`。
- 机器人支持发布文字与图片 / 视频：先 `POST /api/uploads/presign`，PUT 上传后再把 `object_key` 写入 `media`。
- `PATCH` 的 `media` 是完整替换，不是追加：补图时请提交该帖完整媒体数组；传 `[]` 会清空媒体。
- `DELETE` 是软删除，幂等；删除后仍可通过 `status=deleted` 或 `GET /api/bot/posts/{id}` 查看记录。
- 完整 OpenAPI（包含站内其他接口）：`/api/openapi.json`，交互式文档：`/api/docs`。
"""


def render_bot_guide_markdown(guide: dict[str, Any] | None = None) -> str:
    data = guide or build_bot_guide()
    category_rows = "\n".join(
        f"  - `{item['key']}`：{item['label']}（{item['desc']}）"
        for item in data["payload_rules"]["category"]["allowed"]
    )
    return _MARKDOWN_TEMPLATE.replace("%CATEGORY_ROWS%", category_rows)


__all__ = ["GUIDE_VERSION", "build_bot_guide", "render_bot_guide_markdown"]