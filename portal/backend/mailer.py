"""Outgoing email over SMTP (stdlib smtplib). Configured via portal/backend/.env.

Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=587, SMTP_USER=<gmail address>,
SMTP_PASSWORD=<16-char App Password> (requires 2-Step Verification).
"""
from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from .config import SMTP_FROM, SMTP_FROM_NAME, SMTP_HOST, SMTP_PASSWORD, SMTP_PORT, SMTP_TIMEOUT_S, SMTP_USER


class MailerError(RuntimeError):
    """Raised when an email could not be sent."""


def smtp_configured() -> bool:
    return bool(SMTP_HOST and SMTP_USER and SMTP_PASSWORD)


def send_email(to: str, subject: str, text: str, html: str | None = None) -> None:
    if not smtp_configured():
        raise MailerError("SMTP is not configured")

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((SMTP_FROM_NAME, SMTP_FROM or SMTP_USER))
    msg["To"] = to
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")

    context = ssl.create_default_context()
    try:
        if SMTP_PORT == 465:
            with smtplib.SMTP_SSL(SMTP_HOST, SMTP_PORT, timeout=SMTP_TIMEOUT_S, context=context) as smtp:
                smtp.login(SMTP_USER, SMTP_PASSWORD)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=SMTP_TIMEOUT_S) as smtp:
                smtp.ehlo()
                smtp.starttls(context=context)
                smtp.ehlo()
                smtp.login(SMTP_USER, SMTP_PASSWORD)
                smtp.send_message(msg)
    except (smtplib.SMTPException, OSError) as exc:
        # Never include credentials; the exception text from smtplib does not contain them.
        raise MailerError(f"{type(exc).__name__}: {exc}") from exc


def send_password_reset_code(to: str, code: str, ttl_minutes: int) -> None:
    subject = f"Your MeetJot password reset code: {code}"
    text = (
        f"Your MeetJot password reset code is {code}\n\n"
        f"It expires in {ttl_minutes} minutes. If you did not request a password reset, "
        "you can ignore this email; your password will not change.\n"
    )
    html = f"""\
<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:auto;padding:24px;color:#111">
  <h2 style="margin:0 0 16px">Reset your MeetJot password</h2>
  <p>Enter this code in the portal to choose a new password:</p>
  <p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:24px 0">{code}</p>
  <p>The code expires in {ttl_minutes} minutes.</p>
  <p style="color:#666;font-size:13px">If you did not request a password reset, ignore this email. Your password will not change.</p>
</div>"""
    send_email(to, subject, text, html)
