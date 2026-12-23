from __future__ import annotations

import html
import smtplib
import ssl
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

from .config import settings


class EmailSendError(RuntimeError):
    """Raised when an email could not be delivered."""


PURPOSE_META = {
    "register": {
        "subject": "【瓜田】欢迎搬进瓜田，验证邮箱开启吃瓜之旅",
        "preheader": "输入 6 位验证码，完成你的瓜田入驻验证。",
        "kicker": "WELCOME TO GUA TIAN",
        "title": "{username}，欢迎搬进瓜田",
        "lead": "只差最后一步，就能拥有自己的瓜田和瓜筐。",
        "body": "输入下方 6 位验证码，完成邮箱验证后即可登录发瓜、蹲前排、收藏喜欢的瓜。",
        "code_label": "你的入驻验证码",
        "note": "验证码 {expire} 分钟内有效，仅可使用一次。如果不是你本人注册，忽略这封邮件即可，账号不会生效。",
        "plain": "欢迎搬进瓜田！你的注册验证码是：{code}，{expire} 分钟内有效。",
    },
    "reset": {
        "subject": "【瓜田】重置密码验证码",
        "preheader": "输入 6 位验证码，重新设置你的瓜田密码。",
        "kicker": "PASSWORD RESET",
        "title": "重置你的瓜田密码",
        "lead": "我们收到了重置密码的申请。",
        "body": "输入下方 6 位验证码并设置新密码。重置成功后，所有设备上的登录状态都会失效，需要重新登录。",
        "code_label": "你的重置验证码",
        "note": "验证码 {expire} 分钟内有效，仅可使用一次。如果不是你本人申请，请忽略这封邮件，原密码仍然有效。",
        "plain": "你正在重置瓜田密码，验证码：{code}，{expire} 分钟内有效。如非本人操作请忽略。",
    },
}


def render_email_html(username: str, code: str, purpose: str, expire_minutes: int) -> tuple[str, str, str]:
    """Return (subject, html_body, plain_text_body) for an email verification code."""
    meta = PURPOSE_META.get(purpose, PURPOSE_META["register"])
    safe_name = html.escape(username or "瓜友")
    safe_code = html.escape(code)
    expire = f"{expire_minutes}"
    title = meta["title"].format(username=safe_name)
    note = meta["note"].format(expire=expire)
    plain = meta["plain"].format(code=code, expire=expire)
    subject = meta["subject"]

    html_body = f"""\
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="x-apple-disable-message-reformatting" />
  <title>{html.escape(meta['subject'])}</title>
</head>
<body style="margin:0;padding:0;width:100%;background-color:#F5F0E6;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#F5F0E6;font-size:1px;line-height:1px;">
    {html.escape(meta['preheader'])}
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F5F0E6;margin:0;padding:0;">
    <tr>
      <td align="center" style="padding:32px 14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#FFFDF8;border-radius:24px;overflow:hidden;border:1px solid #E7DECF;box-shadow:0 18px 44px rgba(23,63,52,0.12);">
          <!-- Brand header -->
          <tr>
            <td style="background-color:#173F34;padding:26px 30px 24px 30px;border-bottom:5px solid #F2C14E;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="left" style="vertical-align:middle;">
                    <div style="display:inline-block;width:40px;height:40px;border-radius:12px;background-color:#FFFDF8;text-align:center;line-height:40px;font-size:22px;vertical-align:middle;">🍉</div>
                    <span style="display:inline-block;vertical-align:middle;margin-left:10px;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:24px;font-weight:800;letter-spacing:2px;color:#FFFDF8;">瓜田</span>
                    <span style="display:inline-block;vertical-align:middle;margin-left:8px;font-family:Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:3px;color:#F2C14E;">GUA TIAN</span>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <span style="display:inline-block;padding:6px 12px;border:1px solid rgba(245,240,230,0.35);border-radius:999px;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:11px;color:#F5F0E6;letter-spacing:1px;">私人吃瓜小站</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main copy -->
          <tr>
            <td style="padding:34px 34px 8px 34px;">
              <p style="margin:0 0 10px 0;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2.4px;color:#E4573C;">{html.escape(meta['kicker'])}</p>
              <h1 style="margin:0 0 12px 0;font-family:'Songti SC','STSong','SimSun',Georgia,serif;font-size:28px;line-height:1.35;font-weight:800;color:#173F34;">{title}</h1>
              <p style="margin:0 0 14px 0;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:15px;line-height:1.8;color:#41554B;font-weight:600;">{html.escape(meta['lead'])}</p>
              <p style="margin:0;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:14px;line-height:1.85;color:#5E6E65;">{html.escape(meta['body'])}</p>
            </td>
          </tr>

          <!-- Code box -->
          <tr>
            <td align="center" style="padding:24px 34px 22px 34px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FFF4EF;border:1.5px dashed #E9A18F;border-radius:18px;">
                <tr>
                  <td align="center" style="padding:22px 12px 10px 12px;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:12px;letter-spacing:1.5px;color:#A45C4C;">{html.escape(meta['code_label'])}</td>
                </tr>
                <tr>
                  <td align="center" style="padding:0 12px 20px 12px;">
                    <div style="display:inline-block;padding:10px 22px 12px 30px;background-color:#FFFDF8;border-radius:14px;border:1px solid #F0D7CE;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:38px;font-weight:800;letter-spacing:10px;color:#173F34;line-height:1.2;">{safe_code}</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Notice -->
          <tr>
            <td style="padding:0 34px 28px 34px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F5F0E6;border-radius:14px;">
                <tr>
                  <td style="padding:14px 16px;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:12.5px;line-height:1.75;color:#6A756D;">
                    <strong style="color:#173F34;">安全提示：</strong>{html.escape(note)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Divider & footer -->
          <tr>
            <td style="padding:0 34px;">
              <div style="height:1px;background-color:#EAE1D3;line-height:1px;font-size:0;">&nbsp;</div>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 34px 30px 34px;">
              <p style="margin:0 0 6px 0;font-family:'Songti SC','STSong','SimSun',Georgia,serif;font-size:15px;font-weight:700;color:#173F34;">今天的瓜，趁热吃。</p>
              <p style="margin:0;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:11.5px;line-height:1.7;color:#929A92;">这是一封系统自动发送的邮件，请勿直接回复。验证码请勿转发给任何人。</p>
            </td>
          </tr>
        </table>
        <p style="margin:16px 0 0 0;font-family:'PingFang SC','Microsoft YaHei',Arial,sans-serif;font-size:11px;color:#A5A79D;letter-spacing:0.5px;">瓜田 GUA TIAN · 一个只讲保熟故事的小地方</p>
      </td>
    </tr>
  </table>
</body>
</html>
"""
    return subject, html_body, plain


def _send_smtp(to_email: str, subject: str, html_body: str, text_body: str) -> None:
    if not settings.smtp_user or not settings.smtp_password or not settings.smtp_host:
        raise EmailSendError("邮件服务尚未配置，请稍后再试")
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = Address(display_name=settings.smtp_from_name, addr_spec=settings.smtp_from)
    message["To"] = to_email
    message["Date"] = formatdate(localtime=True)
    sender_domain = settings.smtp_from.rsplit("@", 1)[-1] if "@" in settings.smtp_from else "guatian.local"
    message["Message-ID"] = make_msgid(domain=sender_domain)
    message.set_content(text_body)
    message.add_alternative(html_body, subtype="html")
    try:
        with smtplib.SMTP_SSL(
            settings.smtp_host,
            settings.smtp_port,
            timeout=20,
            context=ssl.create_default_context(),
        ) as server:
            server.ehlo()
            server.login(settings.smtp_user, settings.smtp_password)
            refused = server.send_message(message)
            if refused:
                raise EmailSendError("验证邮件发送失败，请稍后重试")
    except EmailSendError:
        raise
    except (smtplib.SMTPException, OSError) as exc:
        raise EmailSendError("验证邮件发送失败，请稍后重试") from exc


def send_email(to_email: str, subject: str, html_body: str, text_body: str) -> None:
    mode = settings.email_mode.strip().lower()
    if mode == "smtp":
        _send_smtp(to_email, subject, html_body, text_body)
        return
    if mode in {"console", "log"}:
        print(f"[email:console] to={to_email} subject={subject}")
        print(text_body)
        return
    raise EmailSendError("邮件服务尚未配置，请稍后再试")


def send_verification_email(to_email: str, username: str, code: str, purpose: str) -> None:
    subject, html_body, text_body = render_email_html(
        username=username,
        code=code,
        purpose=purpose,
        expire_minutes=settings.email_code_expire_minutes,
    )
    send_email(to_email, subject, html_body, text_body)