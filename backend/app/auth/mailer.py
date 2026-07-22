"""Transactional email via SMTP (Brevo relay by default).

Kept intentionally small: one async `send_mail` plus an `is_configured()`
guard. When SMTP isn't fully configured, sends are skipped and the message is
logged instead -- so local dev can copy a confirmation link straight out of the
backend logs without any Brevo credentials.
"""

from __future__ import annotations

import logging
from email.message import EmailMessage

from app.config import get_settings

logger = logging.getLogger("uvicorn.error")
settings = get_settings()


def is_configured() -> bool:
    """True when we have host, credentials, and a verified sender to send from."""
    return bool(
        settings.smtp_host
        and settings.smtp_user
        and settings.smtp_secret
        and settings.smtp_from
    )


async def send_mail(to: str, subject: str, html: str, text: str | None = None) -> bool:
    """Send one email. Returns True if actually dispatched, False if skipped
    (unconfigured) or if sending failed -- callers decide how to react."""
    if not is_configured():
        logger.warning(
            "SMTP not fully configured (need SMTP_USER, BREVO_API_KEY/SMTP_PASSWORD, "
            "and a verified SMTP_FROM); skipping send. Subject=%r To=%r",
            subject,
            to,
        )
        # Log the body so dev can act on it (e.g. copy a confirmation link).
        logger.warning("Email body (not sent):\n%s", text or html)
        return False

    message = EmailMessage()
    message["From"] = f"{settings.smtp_from_name} <{settings.smtp_from}>"
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text or "This message requires an HTML-capable client.")
    message.add_alternative(html, subtype="html")

    try:
        # Import lazily so the module (and the whole auth router) still loads in
        # environments where aiosmtplib isn't installed yet.
        import aiosmtplib

        await aiosmtplib.send(
            message,
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            username=settings.smtp_user,
            password=settings.smtp_secret,
            start_tls=settings.smtp_starttls,
        )
        return True
    except Exception:  # noqa: BLE001 -- never let a mail failure break the request
        logger.exception("Failed to send email to %r (subject=%r)", to, subject)
        return False
