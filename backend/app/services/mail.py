"""Outbound email. `console` logs a notice (no secrets); `smtp` sends for real."""

from __future__ import annotations

import asyncio
import logging
import smtplib
from email.message import EmailMessage

from app.core.config import get_settings

logger = logging.getLogger(__name__)

# Development-only inbox so tests and local runs can read links without logging them.
DEV_OUTBOX: list[EmailMessage] = []


async def send_email(to: str, subject: str, body: str) -> None:
    settings = get_settings()
    msg = EmailMessage()
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)

    if settings.mail_backend == "console":
        if settings.is_production:
            logger.error("MAIL_BACKEND=console in production; email to a user was not delivered")
            return
        DEV_OUTBOX.append(msg)
        del DEV_OUTBOX[:-50]
        # The body may contain a single-use token, so it isn't logged.
        logger.info("Email queued in development outbox: %s", subject)
        return

    def _send() -> None:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
            smtp.starttls()
            if settings.smtp_username:
                smtp.login(settings.smtp_username, settings.smtp_password)
            smtp.send_message(msg)

    await asyncio.to_thread(_send)
