"""Outbound email. `console` keeps messages in a development outbox (no secrets logged); `smtp` sends for real."""

from __future__ import annotations

import asyncio
import logging
import smtplib
import ssl
from email.message import EmailMessage

from app.core.config import get_settings

logger = logging.getLogger(__name__)

# Development-only inbox so tests and local runs can read links without logging them.
DEV_OUTBOX: list[EmailMessage] = []


def build_message(to: str, subject: str, body: str, html: str | None = None) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = get_settings().smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    if html is not None:
        msg.add_alternative(html, subtype="html")
    return msg


def _smtp_send(msg: EmailMessage) -> None:
    s = get_settings()
    if s.smtp_security == "ssl":
        smtp: smtplib.SMTP = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=15, context=ssl.create_default_context())
    else:
        smtp = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15)
    with smtp:
        if s.smtp_security == "starttls":
            smtp.starttls(context=ssl.create_default_context())
        if s.smtp_username:
            smtp.login(s.smtp_username, s.smtp_password)
        smtp.send_message(msg)


async def send_email(to: str, subject: str, body: str, html: str | None = None) -> None:
    settings = get_settings()
    msg = build_message(to, subject, body, html)

    if settings.mail_backend == "console":
        if settings.is_production:
            logger.error("MAIL_BACKEND=console in production; email to a user was not delivered")
            return
        DEV_OUTBOX.append(msg)
        del DEV_OUTBOX[:-50]
        # The body may contain a single-use token, so it isn't logged.
        logger.info("Email queued in development outbox: %s", subject)
        return

    await asyncio.to_thread(_smtp_send, msg)
