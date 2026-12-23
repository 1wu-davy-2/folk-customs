# 瓜田 GUA TIAN

一个个人八卦（吃瓜）分享社区：可以匿名感十足地发瓜、蹲前排、补充后续（支持图片与视频），也可以点赞、收藏、评论回复和关注喜欢的瓜友。

- 前端：React 18 + TypeScript + Vite + React Router
- 后端：Python 3.12 + FastAPI + SQLAlchemy 2 + PyMySQL
- 数据库：MariaDB / MySQL（远程 `customs` 库）
- 认证：邮箱 + 密码，bcrypt 哈希；短期 access token（30 分钟）+ 长期 refresh token（7 天，自动轮换）均存放于 httpOnly Cookie
- 邮件：QQ 邮箱 SMTP（`EMAIL_MODE=smtp`），用于注册邮箱验证码与重置密码，精美 HTML 邮件
- 对象存储：阿里云 OSS，后端签发预签名 URL，前端直传图片 / 视频，展示时下发 1 小时有效的签名 GET 链接
- 部署：Docker Compose（Nginx 托管前端并反向代理 `/api`）

视觉采用「暖纸底 + 深绿 + 珊瑚红 + 鹅黄」的瓜田手绘风，字体与插画全部本地资源。桌面端为三栏布局；移动端（320px 起）为紧凑单栏 + 底部五项导航，适配刘海安全区、触摸热区与 16px 输入字号（避免 iOS 聚焦缩放），分区条可横向滑动、发瓜分区选择为双列网格。

---

## 功能一览

- **账号体系**：注册需填写昵称、邮箱、11 位手机号和密码（6 位邮箱验证码）、登录（支持邮箱或用户名）、退出、静默续期；忘记密码 → 邮箱验证码 → 重置密码；昵称 / 邮箱 / 手机号唯一性校验。
- **超级管理员与管理端**：内置超管 `admin` / `admin123@`（邮箱 `admin@guatian.local`，`python -m app.bootstrap` 幂等创建，可通过 `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `ADMIN_EMAIL` 覆盖）。admin 登录后自动进入 `/admin` 管理端，包含概览、用户管理（搜索 / 停用启用）、帖子管理、评论管理（搜索、状态筛选、分页、软删 / 恢复 / 彻底删除）、通知管理（新增 / 编辑 / 删除 / 启停 / 已读人数）。
- **逻辑删除**：非管理员删除帖子 / 评论均为软删（记录 `deleted_at`、`deleted_by`），对其他用户与公开统计不可见；管理员在列表、详情与评论中仍可查看并带有「已删除」标记，可在管理端恢复或彻底删除（彻底删除帖子时同步清理 OSS 对象）。
- **违规下架（三态）**：帖子分为正常 / 已下架 / 已删除三态（优先级 deleted > takedown）。管理端可对违规帖执行「违规下架」（记录下架时间、操作人、原因）或「恢复上架」；已下架帖对普通用户与作者完全隐藏——详情 404、列表不可见、禁止互动与评论，可随时恢复；彻底删除同步清理 OSS 对象。
- **僵尸用户（机器人）**：机器人独立存于 `bot_users` 表，绝不写入真实 users 表；由环境变量 `BOT_ENABLED` 开关、`BOT_TICK_SECONDS` 控制调度间隔，首次补量后按 tick 产生少量点赞 / 评论；多 worker 通过数据库调度锁去重，机器人互动不影响真实用户与站点统计。
- **游客内容限制**：未登录游客在信息流只看到短摘要、不下发媒体；详情页仅返回截断预览并隐藏评论区，引导登录 / 注册后查看完整正文、图片视频与全部评论；已登录用户（含管理员）体验与第一轮完全一致。
- **系统通知 / 全局弹窗提醒**：管理端「通知管理」支持增删改查、启用 / 停用、搜索与状态筛选、分页，并展示每条通知的已读人数。通知支持**生效时间窗口**（`start_at` 为空=立即生效，`end_at` 为空=不自动结束，窗口外不推送给用户；管理端列表按服务端时间展示「展示中 / 未开始 / 已结束 / 已停用」）、**Markdown 正文**（工具栏 + 实时预览，旧纯文本通知兼容）、**附加照片**（最多 9 张，经 OSS 直传；编辑可增删，删除通知或移除图片时清理 OSS 对象）。启用且在时间窗内的未读通知会在站点主页面以全局弹窗逐条提醒（暖纸 + 深绿 + 珊瑚红风格，Markdown 安全渲染、照片图集与灯箱大图，适配手机端）；登录用户关闭 / 确认即调用后端写入已读记录、不再弹出；游客以 localStorage 记录已读 ID 兜底；登录 / 注册 / 管理端等独立页面不弹，切换账号后自动重新拉取。
- **管理端表格与状态展示**：帖子 / 评论表格带状态徽标（正常 / 已下架 / 已删除），窄屏横向滚动，按钮与徽标不换行；「违规下架 / 恢复上架」均有二次确认弹窗，概览展示已下架与已删除数量。
- **会话安全**：httpOnly Cookie 保存令牌（不写入 localStorage）；access token 30 分钟过期后前端自动无感刷新；refresh token 每次刷新都轮换并滑动续期 7 天；检测到旧 refresh 被复用会撤销整个登录会话族。
- **吃瓜信息流**：六个分区（情感抓马、职场人间、校园树洞、邻里奇谈、圈内速报、深夜闲聊），支持最新 / 最热 / 关注排序、分区筛选、关键词搜索、分页加载。
- **发瓜与媒体**：标题、分区、正文、最多 4 个标签；支持上传最多 9 张图片（JPG/PNG/WebP/GIF，单张 ≤10MB）和 1 个视频（MP4/WebM，≤200MB）；正文与图片 / 视频合并在同一个编辑区，点「插入正文」可在光标所在段落插入【图1】【视频1】标记实现图文混排（详情页按标记位置依次展示，未插入的媒体附在正文末尾），字数统计与摘要会忽略这些标记；填写时右侧实时预览；作者可编辑或删除自己的帖子，删除帖子时同步清理 OSS 对象。
- **互动**：点赞、收藏（我的瓜筐）、浏览量、一级评论与楼中楼回复；评论作者或帖子作者可删除评论（逻辑删除，删除根评论会同时标记其回复）。
- **社交**：关注 / 取消关注瓜友、关注动态流、推荐瓜友、个人主页（发布 / 获赞 / 粉丝 / 关注统计）、编辑昵称 / 简介 / 头像颜色。
- **其他**：今日头瓜、热榜、热门标签、吃瓜公约、404 页面、Toast 提示、删除确认弹窗。

---

## 目录结构

```text
Folk Customs/
├── backend/
│   ├── app/
│   │   ├── main.py           # FastAPI 入口、CORS、异常处理、路由注册
│   │   ├── config.py         # 环境变量配置（DB / Token / SMTP / OSS）
│   │   ├── database.py       # SQLAlchemy engine / session
│   │   ├── models.py         # users / posts / post_media / comments / likes / bookmarks / follows / refresh_tokens / email_codes
│   │   ├── schemas.py        # Pydantic 入参与中文校验提示
│   │   ├── serializers.py    # 返回结构、媒体签名 URL、热度计算
│   │   ├── security.py       # bcrypt、access JWT、refresh token、邮箱验证码 HMAC
│   │   ├── auth_tokens.py    # 双令牌签发、轮换、复用检测、Cookie 管理
│   │   ├── emailer.py        # HTML 验证码邮件模板 + SMTP 发送
│   │   ├── oss_storage.py    # OSS 预签名上传 / HEAD / 签名访问 / 删除
│   │   ├── seed.py           # 种子内容
│   │   ├── bootstrap.py      # 建表 + 增量列迁移 + 空库种子
│   │   └── routers/          # auth / users / posts / comments / meta / uploads
│   ├── tests/test_api.py     # pytest 接口测试（SQLite 内存库 + mock OSS）
│   ├── Dockerfile
│   ├── entrypoint.sh
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── pages/            # 首页 / 登录注册（含验证码与重置密码）/ 详情 / 发布 / 个人主页 / 404
│   │   ├── components/       # Header / PostCard / MediaGrid / HeroArt / 弹窗等
│   │   ├── context/          # AuthContext / ToastContext
│   │   └── api.ts            # 统一请求封装、401 自动刷新重试、OSS 直传
│   ├── Dockerfile
│   ├── nginx.conf            # SPA fallback + /api 反代 + gzip + /healthz
│   └── package.json
├── docker-compose.yml        # api + web 两个服务
├── .env.example              # 环境变量模板（不含真实凭据）
└── README.md
```

---

## 快速开始（本地开发）

### 1. 配置环境变量

项目根目录已提供 `.env.example`，复制为 `.env` 并填写真实值：

```powershell
Copy-Item .env.example .env
```

Linux / macOS 使用 `cp .env.example .env`。`.env` 已被 `.gitignore` 忽略，**不要提交到版本库**。

本地 `.env` 需要填写：数据库 `DB_*`、随机 `JWT_SECRET`、邮箱 SMTP 配置、阿里云 OSS 配置（详见下方「环境变量」与「邮箱与 OSS 配置」）。

### 2. 启动后端

Windows PowerShell：

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m app.bootstrap
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Linux / macOS 将 `.\.venv\Scripts\python.exe` 换成 `.venv/bin/python` 即可。

- 接口文档：<http://127.0.0.1:8000/api/docs>
- 健康检查：<http://127.0.0.1:8000/api/health>
- `python -m app.bootstrap` 会建表、执行增量字段迁移（`users.email_verified`、`users.token_version`），并在库为空时写入 24 个种子用户、14 篇帖子及配套评论 / 点赞 / 关注；重复执行不会重复写入。
- 新增的数据表：`post_media`（帖子媒体）、`refresh_tokens`（长期令牌，仅存 sha256 哈希）、`email_codes`（邮箱验证码，仅存 HMAC 哈希）。

### 3. 启动前端

```powershell
cd frontend
npm install
npm run dev
```

打开 <http://127.0.0.1:5173>。Vite 开发服务器已将 `/api` 代理到 `http://127.0.0.1:8000`。

### 4. 演示账号

- 超级管理员：用户名 `admin`（或邮箱 `admin@guatian.local`） / 密码 `admin123@`，登录后自动进入 `/admin` 管理端
- 普通演示用户：邮箱 `demo@guatian.local` / 密码 `demo1234` / 昵称 瓜田守夜人

> 旧数据已完成迁移：既有用户默认 `email_verified=true`，可直接用原密码登录。对外公开部署前请注册自己的账号并停用 / 修改演示账号，同时更换 `JWT_SECRET`。

### 5. 运行后端测试

```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest tests -q
```

测试使用 SQLite 内存库，不依赖远程数据库与外部服务：SMTP 发送通过 monkeypatch 捕获验证码，OSS 通过 mock 校验；覆盖注册 → 邮箱验证 → 登录 → refresh 轮换 / 宽限期 / 复用撤销 → 登出、验证码错误与冷却、密码重置与令牌失效、发帖权限、点赞收藏、评论回复与级联删除、关注、搜索排序、媒体签名上传与归属校验等流程。

---

## 登录令牌与会话机制

| 项目 | 说明 |
| --- | --- |
| access token | JWT（HS256），默认 30 分钟；Cookie `guatian_session`（`httpOnly`、`SameSite=Lax`、`path=/`）。载荷含 `sub`、`ver`、`type=access`、`jti`、`iat`、`exp` |
| refresh token | 随机高熵字符串（48 字节），默认 7 天；Cookie `guatian_refresh`（`httpOnly`、`SameSite=Lax`、`path=/api/auth`）；服务端只保存 sha256 哈希 |
| 滑动续期 | 每次调用 `POST /api/auth/refresh` 都会撤销旧 refresh 并签发同族新 refresh，有效期重新按 7 天计算 |
| 并发刷新 | 同一旧 refresh 在轮换后 10 秒宽限期内被并发使用返回 `409`（不撤销会话）；超出宽限期判定为令牌复用，撤销整个 family 并返回 `401` |
| 会话提示 | 非敏感 Cookie `guatian_has_session=1`（前端可读，7 天），仅用于避免未登录访客触发无意义的 `/auth/refresh` 请求 |
| 前端策略 | 不把 token 写入 localStorage；`api.ts` 对非 `/auth/` 请求收到 `401` 时 single-flight 调用 `/auth/refresh` 并重试一次；页面刷新时先查 `/auth/me`，为 `null` 且存在会话提示则静默刷新 |
| 退出 / 重置 | 登出撤销当前 refresh 并清除全部 Cookie；重置密码使 `token_version+1`、撤销该用户所有 refresh，从而让全部旧 access / refresh 失效 |

> 说明：长期令牌保存在浏览器 httpOnly Cookie 中（默认 7 天，每次活跃刷新自动续期），比 localStorage 更能防 XSS 窃取；请求自动携带，无需前端手动拼接 Authorization。

---

## 邮箱验证与重置密码

- `EMAIL_MODE=smtp`：通过 `SMTP_HOST:SMTP_PORT` 以 SSL 登录发件邮箱；QQ 邮箱请填写「授权码」到 `SMTP_PASSWORD`，不是 QQ 登录密码。
- 邮件内容：`emailer.py` 中的 `render_email_html` 生成 600px 表格内联样式 HTML（深绿页头、鹅黄底边、西瓜品牌、大号 6 位验证码框、安全提示、页脚），同时附带纯文本备选，兼容常见邮箱客户端。
- 验证码规则：6 位数字，10 分钟有效，单次使用；同一邮箱 + 用途只认最新一条未消费记录；单条最多允许 5 次错误，超出后作废；重新发送冷却 60 秒（返回 `429` 与剩余秒数）。
- 注册流程：`POST /api/auth/register` 创建未验证用户并发送验证码 → `POST /api/auth/verify-email` 校验通过后自动登录并写入双令牌 Cookie。未验证用户无法登录（`403`），可在登录页按提示重新发送验证邮件。
- 重置流程：`POST /api/auth/forgot-password` 对已注册邮箱发送验证码（无论邮箱是否存在都返回相同提示）→ `POST /api/auth/reset-password` 校验验证码并设置新密码、标记邮箱已验证、撤销全部旧会话。
- 开发 / 排查可用 `EMAIL_MODE=console` 或 `log`，验证码会打印到后端日志而不真正发信。

---

## 阿里云 OSS 图片 / 视频上传

1. 准备私有 Bucket（推荐）与同地域 Endpoint，例如华东 2（上海）`https://oss-cn-shanghai.aliyuncs.com`，在 `.env` 填入 `OSS_BUCKET`、`OSS_REGION`、`OSS_ENDPOINT`、`OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET` 并设置 `OSS_ENABLED=true`。
2. **RAM 权限最小化**：建议创建专用 RAM 子账号，仅授予该 Bucket 的读取（`oss:GetObject`）、写入（`oss:PutObject`）、删除（`oss:DeleteObject`）权限，不要使用主账号 AK。
3. **配置 Bucket CORS**（浏览器直传必需）：允许来源为站点访问源（开发用 `http://127.0.0.1:5173`、`http://localhost:5173`，上线后改为你的域名 / `http://服务器IP:8899`；排障阶段可临时 `*`），允许方法 `GET, PUT, POST, HEAD`，允许 Headers `*`，暴露 Headers `ETag, x-oss-request-id`，缓存时间 600 秒。
4. 工作流程：登录用户请求 `POST /api/uploads/presign`（声明文件名、MIME、大小、image/video）→ 后端校验类型与大小并返回 10 分钟有效的预签名 PUT URL 和 `object_key`（`posts/{user_id}/{YYYY}/{MM}/{uuid}{ext}`）→ 前端 `XMLHttpRequest` 直传 OSS 并显示进度 → 发布帖子时提交媒体元数据 → 后端 `HeadObject` 校验对象存在、大小、类型以及 key 属于当前用户 → 入库 `post_media`。
5. 展示：帖子列表 / 详情 / 发布预览中的媒体均展示；详情页与发布预览支持图文混排（正文里的【图1】【视频1】标记按顺序对应已上传媒体，解析为文字与媒体块交错渲染）；序列化时生成默认 1 小时有效的签名 GET URL。帖子删除时 best-effort 清理 OSS 对象。
6. 限制：图片 `image/jpeg`→`.jpg`、`image/png`→`.png`、`image/webp`→`.webp`、`image/gif`→`.gif`，单张 ≤10MB，最多 9 张；视频 `video/mp4`→`.mp4`、`video/webm`→`.webm`，≤200MB，最多 1 个（可用 `OSS_MAX_IMAGE_MB`、`OSS_MAX_VIDEO_MB` 调整）。

> 预签名 PUT URL 不经过后端与 Nginx，因此无需给 Nginx 配置超大请求体；浏览器与服务器都需要能访问 `https://<bucket>.<region>.aliyuncs.com`。

---

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DB_HOST` | `127.0.0.1` | 数据库主机 |
| `DB_PORT` | `3306` | 数据库端口 |
| `DB_USER` | `customs` | 数据库用户 |
| `DB_PASSWORD` | 无（必填） | 数据库密码 |
| `DB_NAME` | `customs` | 数据库名 |
| `DATABASE_URL` | 空 | 若填写则优先于上方 `DB_*` 配置（SQLAlchemy URL） |
| `JWT_SECRET` | 开发占位值 | JWT 与验证码 HMAC 签名密钥，生产必须替换为随机长字符串（`openssl rand -hex 32`） |
| `ACCESS_TOKEN_MINUTES` | `30` | access token 有效期（分钟） |
| `REFRESH_TOKEN_DAYS` | `7` | 长期 refresh token 有效期（天），每次刷新滑动续期 |
| `COOKIE_NAME` | `guatian_session` | access token Cookie 名 |
| `REFRESH_COOKIE_NAME` | `guatian_refresh` | refresh token Cookie 名 |
| `COOKIE_SECURE` | `false` | 仅 HTTPS 时设为 `true` |
| `CORS_ORIGINS` | 本地 Vite 地址 | 允许跨域的来源，逗号分隔；同源 Nginx 反代时可留空 |
| `EMAIL_MODE` | `smtp` | `smtp` / `console` / `log` |
| `SMTP_HOST` | `smtp.qq.com` | SMTP 服务器 |
| `SMTP_PORT` | `465` | SMTP SSL 端口 |
| `SMTP_USER` | 空 | 发件邮箱账号 |
| `SMTP_PASSWORD` | 空 | 邮箱 SMTP 授权码（非登录密码） |
| `SMTP_FROM` | 同 `SMTP_USER` | 发件地址 |
| `SMTP_FROM_NAME` | `瓜田 GUA TIAN` | 发件人显示名 |
| `EMAIL_CODE_EXPIRE_MINUTES` | `10` | 验证码有效分钟数 |
| `EMAIL_RESEND_COOLDOWN_SECONDS` | `60` | 验证码重发冷却秒数 |
| `OSS_ENABLED` | `false` | 是否启用图片 / 视频上传（`.env.example` 中为 `true`） |
| `OSS_ACCESS_KEY_ID` | 空 | 阿里云 AccessKey ID（建议 RAM 子账号） |
| `OSS_ACCESS_KEY_SECRET` | 空 | 阿里云 AccessKey Secret |
| `OSS_BUCKET` | 空 | Bucket 名称 |
| `OSS_REGION` | `cn-shanghai` | 地域 |
| `OSS_ENDPOINT` | `https://oss-cn-shanghai.aliyuncs.com` | OSS Endpoint |
| `OSS_PUBLIC_BASE_URL` | 空 | 可选，预留 CDN / 自定义域名（当前使用签名 GET URL） |
| `OSS_PRESIGN_EXPIRE` | `600` | 上传预签名有效期（秒） |
| `OSS_GET_URL_EXPIRE` | `3600` | 展示用签名 GET 有效期（秒） |
| `OSS_MAX_IMAGE_MB` | `10` | 单张图片大小上限 |
| `OSS_MAX_VIDEO_MB` | `200` | 单个视频大小上限 |
| `SEED_DATA` | `true` | 容器启动初始化时，空库是否写入示例内容 |
| `ADMIN_USERNAME` | `admin` | 内置超级管理员用户名（bootstrap 幂等创建，不覆盖已有密码） |
| `ADMIN_PASSWORD` | `admin123@` | 内置超级管理员初始密码（仅首次创建时生效） |
| `ADMIN_EMAIL` | `admin@guatian.local` | 内置超级管理员邮箱 |
| `WEB_PORT` | `8899` | Docker 部署时宿主机映射到前端容器（80）的端口 |
| `API_PORT` | `15555` | Docker 部署时宿主机映射到后端容器（8000）的端口 |
| `BOT_ENABLED` | `true` | 是否启用后台机器人（僵尸用户）线程 |
| `BOT_TICK_SECONDS` | `90` | 机器人增量动作间隔（秒），最小 10 |
| `BOT_INITIAL_ACTIONS` | `24` | 首次启动机器人补量动作数（0 表示不补量） |
| `BOT_ACTIONS_PER_TICK` | `4` | 每个 tick 机器人最多产生的动作数（1..10） |
| `UVICORN_WORKERS` | `2` | Docker 中后端 worker 数量 |

> 旧的 `JWT_EXPIRE_HOURS` 已废弃，不再使用。

---

## Docker 部署到服务器

`docker-compose.yml` 包含两个服务，数据库仍使用外部远程 MariaDB：

- `api`：`python:3.12-slim`，启动时先执行 `python -m app.bootstrap`（建表 + 增量列迁移 + 按需写种子），再启动 Uvicorn 多 worker；内部网络暴露 8000，并通过 `API_PORT`（默认 `15555`）映射到宿主机，供健康检查与接口文档直接访问；前端 Nginx 仍反代内部 `api:8000`。
- `web`：`node:22-alpine` 构建前端静态文件，`nginx:1.27-alpine` 托管；`/api/` 反向代理到 `api:8000`，带 SPA 路由 fallback、gzip、安全响应头和 `/healthz` 健康检查；通过 `WEB_PORT`（默认 `8899`）映射到宿主机 80。
- 国内镜像源：后端 `pip` 使用清华 PyPI 源（`https://pypi.tuna.tsinghua.edu.cn/simple`）；前端 `npm` 使用国内 `npmmirror`（清华源不提供 npm registry）。如需临时切换 npm 源，可在构建时传入 `--build-arg NPM_REGISTRY=https://registry.npmjs.org`。

### 部署步骤（复制即用）

1. **准备本地 `.env`**：在项目根目录复制 `.env.example` 为 `.env`，填写数据库 `DB_*`、随机 `JWT_SECRET`、SMTP、OSS 等真实值；`WEB_PORT=8899`、`API_PORT=15555` 可按需修改。生产环境建议 `chmod 600 .env`。
2. **复制整个项目文件夹到服务器**（例如 `/opt/guatian`）。建议排除依赖与构建产物：`backend/.venv`、`frontend/node_modules`、`frontend/dist`、`.logs`、`backend/.pytest_cache`、`.pytest_cache`。
   - Linux 服务器示例（scp）：

     ```bash
     scp -r ./guatian root@<服务器IP>:/opt/guatian
     ```

   - 或 rsync（排除依赖目录）：

     ```bash
     rsync -av --exclude='backend/.venv' --exclude='frontend/node_modules' --exclude='frontend/dist' --exclude='.logs' ./ root@<服务器IP>:/opt/guatian/
     ```

   - Windows 可在本地打包 zip 上传到服务器后解压；`.env` 含真实凭据，不要提交到版本库。
3. **校验配置**：在服务器上 `cd` 到项目目录，确认 `.env` 与 `docker-compose.yml` 存在，执行：

   ```bash
   ls -la .env docker-compose.yml
   docker compose config
   ```

   配置合法时退出码为 0；确认解析后的端口为 `8899:80`（web）与 `15555:8000`（api）。
4. **构建并启动**：

   ```bash
   docker compose up -d --build
   ```

   首次构建约数分钟。启动后查看状态：

   ```bash
   docker compose ps
   docker compose logs -f api
   ```

   两个服务均为 healthy；`api` 日志中可看到 bootstrap 增量迁移与内置管理员创建记录。
5. **验证**：

   ```bash
   curl http://127.0.0.1:15555/api/health      # 返回 status ok
   curl -I http://127.0.0.1:8899/healthz      # 返回 200
   ```

   - 站点首页：`http://<服务器IP>:8899`
   - 管理端：`http://<服务器IP>:8899/admin`（内置账号 `admin` / `admin123@`，首次登录后请改密）
   - 接口文档：`http://<服务器IP>:15555/api/docs`
   - 云服务器需在安全组 / 防火墙放行 TCP `8899` 与 `15555`。
6. **后续更新**：重新同步代码后在项目目录执行 `docker compose up -d --build`；容器 entrypoint 会自动运行 `python -m app.bootstrap` 做增量迁移（新增列 / 新表），用户、帖子、媒体记录都在远程数据库中，重建容器不会丢失。

### 可选：绑定域名与 HTTPS

建议在服务器上再放一层 Nginx / Caddy 做 80/443 终止 TLS，反代到 `127.0.0.1:${WEB_PORT}`。启用 HTTPS 后把 `.env` 中的 `COOKIE_SECURE` 改为 `true` 并重启：

```bash
docker compose up -d
```

反向代理需保留 `Host`、`X-Real-IP`、`X-Forwarded-For`、`X-Forwarded-Proto` 请求头；后端已开启 Uvicorn `--proxy-headers`。

> 说明：当前开发机上的 Docker Desktop 引擎存在本机故障，`docker compose config` 校验通过，但未在开发机实际完成镜像构建与容器运行；请在目标服务器上按上述步骤首次启动，并通过 `docker compose ps` 与两个健康检查确认。

---

## 机器人接口（外部机器人接入）

外部机器人（如部署在新加坡的舆情爬虫）无需登录账号，使用管理员在后台签发的机器人秘钥调用 `/api/bot/*` 接口。用秘钥发布的瓜贴统一挂在「系统机器人」账号下，前台自动显示 **系统机器人 + 机器人徽标**，且不参与推荐关注、不计入站点用户数。机器人同样支持图片 / 视频：用 `X-Bot-Key` 调 `/api/uploads/presign` 获取 OSS 直传地址，上传后再把 `object_key` 放进发帖或编辑请求的 `media` 数组。

### 使用流程

1. 管理员登录 → **管理后台 → 机器人秘钥 → 新建秘钥**，填写备注名称并复制完整秘钥（形如 `gtbot_xxx`，**仅创建时显示一次**，数据库只存 SHA-256 哈希）。
2. 机器人请求时携带请求头：`X-Bot-Key: gtbot_xxx`（也兼容 `Authorization: Bearer gtbot_xxx`）。
3. 需要图片 / 视频时，携带 `X-Bot-Key` 调 `POST /api/uploads/presign` 获取 `upload_url` 与 `object_key`，把文件 `PUT` 到 `upload_url`，再把 `object_key` 填入发帖或编辑的 `media` 数组。
4. 在管理端可随时**停用 / 启用 / 删除**秘钥；停用或删除后立即失效。秘钥列表会显示最近使用时间。

### 机器人接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/bot/guide` | 公开的机器人接口手册（默认 Markdown；`?format=json` 返回结构化 JSON，供 AI Agent 直接读取） |
| GET | `/api/bot/me` | 校验秘钥并返回秘钥信息与「系统机器人」作者信息 |
| GET | `/api/bot/posts` | 列出本机器人发布的瓜贴；支持 `status=all\|active\|takedown\|deleted`、`category`、`q`、`page`、`page_size`，返回完整正文 |
| POST | `/api/bot/posts` | 发布瓜贴；请求体：`title`、`content`、`category`、`tags`（可选，最多 4 个）、`media`（可选，最多 9 张图片 + 1 个视频） |
| GET | `/api/bot/posts/{id}` | 读取单条瓜贴（含已删除 / 已下架状态） |
| PATCH | `/api/bot/posts/{id}` | 编辑瓜贴（`title` / `content` / `category` / `tags` / `media` 任意部分字段）；`media` 为完整替换数组，省略则不变，`[]` 清空；已删除或被管理员下架的瓜返回 `409` |
| DELETE | `/api/bot/posts/{id}` | 软删除瓜贴（幂等） |

媒体字段与站内发帖一致：`media` 数组每项为 `{object_key, media_type, mime_type, size_bytes, original_name}`，图片支持 jpg/png/webp/gif（单张 ≤10MB，最多 9 张），视频支持 mp4/webm（单个 ≤200MB，最多 1 个）；`object_key` 必须属于系统机器人账号且已上传成功。其余校验规则与站内发帖一致：`title` 4-80 字、`content` 20-5000 字、`category` 为 `drama` / `work` / `campus` / `neighbor` / `circle` / `midnight` 之一。

### 给 AI Agent 的接口手册

外部机器人（AI Agent）可以直接读取公开手册，不需要秘钥：

- Markdown 手册：`GET /api/bot/guide`（`Content-Type: text/markdown; charset=utf-8`）
- 结构化 JSON：`GET /api/bot/guide?format=json`
- 接口索引：`GET /api/bot`

手册包含鉴权方式、全部接口、媒体上传流程、请求字段规则、分区列表、状态与错误码、curl 示例和给 AI Agent 的推荐调用流程。把 `https://你的瓜田地址/api/bot/guide` 直接发给对方机器人即可。

> 如果通过 ngrok 等临时隧道访问，Base URL 直接使用隧道日志输出的原始 HTTPS 地址，不要使用第三方短链；除 `X-Bot-Key` 外，建议携带 `User-Agent: GuatianBot/1.0`，并按隧道要求附加 `ngrok-skip-browser-warning: true`。若返回 `403` 纯文本而不是瓜田 JSON，先确认请求是到达了瓜田服务而不是被隧道 / 代理拦截。

### 调用示例

```bash
BASE="https://你的瓜田地址"
KEY="gtbot_你的秘钥"

# 校验秘钥
curl -s "$BASE/api/bot/me" -H "X-Bot-Key: $KEY"

# 发帖
curl -s -X POST "$BASE/api/bot/posts" \
  -H "X-Bot-Key: $KEY" \
  -H "Content-Type: application/json" \
  -d '{"title":"某地热点新闻速览","content":"这是一条由舆情机器人自动同步的新闻摘要，正文不少于二十个字。","category":"circle","tags":["舆情","热点"]}'

# 查询 / 编辑 / 删除（把 123 换成接口返回的 post.id）
curl -s "$BASE/api/bot/posts?status=active&page=1&page_size=10" -H "X-Bot-Key: $KEY"
curl -s -X PATCH "$BASE/api/bot/posts/123" -H "X-Bot-Key: $KEY" -H "Content-Type: application/json" -d '{"title":"更新后的标题"}'
curl -s -X DELETE "$BASE/api/bot/posts/123" -H "X-Bot-Key: $KEY"
```

### 管理端秘钥接口（仅 admin）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/bot-keys` | 秘钥列表（只含前缀、状态、最近使用时间，不返回明文与哈希） |
| POST | `/api/admin/bot-keys` | 新建秘钥，请求体 `{"name":"舆情机器人"}`；响应一次性返回明文 `key` |
| POST | `/api/admin/bot-keys/{id}/toggle` | 停用 / 启用秘钥，请求体 `{"is_active": true\|false}` |
| DELETE | `/api/admin/bot-keys/{id}` | 删除秘钥记录（已发布的瓜保留为「系统机器人」） |

---

## API 摘要

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 服务与数据库连接检查 |
| GET | `/api/meta` | 分区、热门标签、站点统计 |
| POST | `/api/auth/register` | 注册账号（`username` / `email` / `phone` / `password`）并发送邮箱验证码（不直接登录） |
| POST | `/api/auth/verify-email` | 校验 6 位验证码，成功后自动登录并写入双令牌 Cookie |
| POST | `/api/auth/resend-code` | 重发注册 / 重置验证码（60 秒冷却） |
| POST | `/api/auth/forgot-password` | 发送重置密码验证码（通用响应，不泄露邮箱是否注册） |
| POST | `/api/auth/reset-password` | 校验验证码并重置密码，撤销全部旧会话 |
| POST | `/api/auth/login` | 邮箱或用户名 + 密码登录（未验证邮箱 / 被停用返回 `403`） |
| POST | `/api/auth/refresh` | 用 refresh Cookie 轮换续期（旧令牌复用返回 `401`，并发宽限返回 `409`） |
| POST | `/api/auth/logout` | 退出登录并清除 Cookie |
| GET | `/api/auth/me` | 当前登录用户（未登录返回 `null`） |
| GET | `/api/uploads/config` | 上传开关、大小限制与允许的 MIME（公开） |
| POST | `/api/uploads/presign` | 获取 OSS 直传预签名 PUT URL（需登录或 `X-Bot-Key`；`purpose=notification` 时仅支持图片，object_key 前缀 `notifications/{user_id}/...`） |
| GET | `/api/posts` | 帖子列表：`sort=latest\|hot\|following`、`category`、`q`、`author_id`、`bookmarked`、`page`、`page_size` |
| POST | `/api/posts` | 发布帖子，可附带 `media` 元数据（需登录） |
| GET | `/api/posts/{id}` | 帖子详情（浏览数 +1，含 `media` 签名 URL） |
| PATCH / DELETE | `/api/posts/{id}` | 编辑 / 逻辑删除自己的帖子（admin 可删任意帖子；非 admin 仅软删，不再清理 OSS） |
| POST / DELETE | `/api/posts/{id}/like` | 点赞 / 取消点赞 |
| POST / DELETE | `/api/posts/{id}/bookmark` | 收藏 / 取消收藏 |
| GET / POST | `/api/posts/{id}/comments` | 评论列表 / 发表评论或回复（`parent_id`） |
| DELETE | `/api/comments/{id}` | 逻辑删除自己的评论或自己帖子下的评论（同时标记回复） |
| GET | `/api/users/suggestions` | 推荐瓜友 |
| GET | `/api/users/{id}` | 公开主页与统计 |
| POST / DELETE | `/api/users/{id}/follow` | 关注 / 取消关注 |
| PATCH | `/api/users/me` | 修改昵称、简介、头像颜色、手机号 |
| GET | `/api/admin/stats` | 管理端概览统计（仅 admin） |
| GET / PATCH | `/api/admin/users`、`/api/admin/users/{id}` | 管理端用户列表 / 启停与角色调整（仅 admin） |
| GET / DELETE | `/api/admin/posts`、`/api/admin/posts/{id}` | 管理端帖子列表（含已删）/ 彻底删除（仅 admin） |
| POST | `/api/admin/posts/{id}/soft-delete`、`/restore` | 管理端软删 / 恢复帖子（仅 admin） |
| POST | `/api/admin/posts/{id}/takedown`、`/untakedown` | 管理端违规下架 / 恢复上架（仅 admin） |
| GET / DELETE | `/api/admin/comments`、`/api/admin/comments/{id}` | 管理端评论列表（含已删）/ 彻底删除（仅 admin） |
| POST | `/api/admin/comments/{id}/soft-delete`、`/restore` | 管理端软删 / 恢复评论及回复（仅 admin） |
| GET / POST | `/api/admin/notifications` | 通知列表（`q`、`status=all\|active\|inactive`、分页，含 `read_count`、`start_at`、`end_at`、`effective_status`、`images`）/ 新建通知（支持 `start_at`/`end_at` ISO 时间、`images` 图片列表；仅 admin） |
| GET / PATCH / DELETE | `/api/admin/notifications/{id}` | 通知详情 / 编辑（部分更新，支持清空时间与图片、校验 `end_at > start_at`）/ 删除（仅 admin，清理关联 OSS 图片） |
| POST | `/api/admin/notifications/{id}/toggle` | 启用 / 停用通知（可传 `{is_active}`，不传取反；仅 admin） |
| GET | `/api/notifications/unread` | 获取未读的生效中通知（启用且当前 UTC 在 `[start_at, end_at)` 内）：登录用户过滤已读，游客返回全部生效通知；含 Markdown 正文与图片签名 URL；按发布时间升序 |
| POST | `/api/notifications/{id}/read` | 标记通知已读（需登录，幂等写入 `notification_reads`；不存在 404） |
| GET / POST | `/api/admin/bot-keys` | 机器人秘钥列表 / 新建（明文仅创建时返回一次，仅 admin） |
| POST / DELETE | `/api/admin/bot-keys/{id}/toggle`、`/api/admin/bot-keys/{id}` | 停用 / 启用 / 删除机器人秘钥（仅 admin） |
| GET | `/api/bot/guide` | 机器人接口手册（公开；`?format=json` 返回结构化数据） |
| GET | `/api/bot/me` | 机器人秘钥校验与作者信息（请求头 `X-Bot-Key`） |
| GET / POST | `/api/bot/posts` | 机器人瓜贴列表 / 发布（`X-Bot-Key`） |
| GET / PATCH / DELETE | `/api/bot/posts/{id}` | 机器人读取 / 编辑 / 软删除自己名下的瓜贴（`X-Bot-Key`） |

完整交互式文档见 `/api/docs`。

---

## 安全与运维提示

- `.env` 含数据库密码、`JWT_SECRET`、SMTP 授权码与阿里云 OSS AccessKey，**不要提交、不要打进镜像**（已通过 `.dockerignore` 与 `.gitignore` 排除）。若凭据曾在聊天或日志中明文出现，上线前请立即轮换阿里云 AccessKey（改用 RAM 子账号）并重新生成 QQ 邮箱 SMTP 授权码。
- 上线前更换 `JWT_SECRET`；使用 HTTPS 时设置 `COOKIE_SECURE=true`；建议禁用或修改演示账号。
- 密码使用 bcrypt 哈希存储；access / refresh token 均为 httpOnly + SameSite=Lax Cookie；验证码与 refresh token 在数据库只保存哈希；邮箱重置密码使 `token_version` 递增，旧 access 立即失效。
- 前端不使用 `dangerouslySetInnerHTML`，帖子正文与评论按纯文本渲染，媒体地址通过 React 属性安全输出。
- 作者权限在后端校验：仅作者可改 / 删帖子，仅评论作者或帖子作者可删评论；媒体 `object_key` 必须属于当前用户且通过 OSS HEAD 校验才可挂到帖子。
- 建议为远程数据库配置定期 `mysqldump` 备份，限制数据库安全组来源 IP；OSS Bucket 保持私有读写，仅通过签名 URL 访问。
- 站点定位为个人轻量分享；请勿发布真实姓名、联系方式等隐私信息，避免网络暴力。

---

## License

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

本项目采用 **MIT + NO CLAUDE License (MITNC-1.0)**（SPDX：`LicenseRef-MITNC-1.0`）：除 **Anthropic, PBC** 及其关联方外，任何人可自由使用、修改、分发和商用；Anthropic 及其关联方（含 Claude、Claude Code、ClaudeBot 等）不获任何授权。详见 [LICENSE](LICENSE)。