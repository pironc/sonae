"""Google OAuth 2.0 / OpenID Connect via Authlib.

Authorization-code flow with PKCE (S256): Authlib builds the consent URL,
exchanges the code (sending the PKCE verifier) and makes the authenticated
userinfo request for the verified email + stable `sub`. The `state` and PKCE
verifier are generated here and round-tripped by the router in short-lived,
HttpOnly cookies.
"""

from __future__ import annotations

from authlib.common.security import generate_token
from authlib.integrations.httpx_client import AsyncOAuth2Client

from app.config import get_settings

settings = get_settings()

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
SCOPE = "openid email profile"


def is_configured() -> bool:
    return bool(settings.google_client_id and settings.google_client_secret)


def new_state() -> str:
    return generate_token(32)


def new_code_verifier() -> str:
    # RFC 7636: 43-128 chars from the unreserved set.
    return generate_token(64)


def _client(redirect_uri: str) -> AsyncOAuth2Client:
    return AsyncOAuth2Client(
        client_id=settings.google_client_id,
        client_secret=settings.google_client_secret,
        scope=SCOPE,
        redirect_uri=redirect_uri,
        code_challenge_method="S256",
        timeout=15,
    )


async def authorize_url(state: str, redirect_uri: str, code_verifier: str) -> str:
    async with _client(redirect_uri) as client:
        url, _ = client.create_authorization_url(
            AUTH_URL,
            state=state,
            code_verifier=code_verifier,
            access_type="online",
            prompt="select_account",
        )
    return url


async def fetch_userinfo(code: str, redirect_uri: str, code_verifier: str) -> dict:
    """Exchange the authorization code (with its PKCE verifier) and return the
    OIDC userinfo claims. Raises on any provider/HTTP error."""
    async with _client(redirect_uri) as client:
        await client.fetch_token(TOKEN_URL, code=code, code_verifier=code_verifier)
        resp = await client.get(USERINFO_URL)
        resp.raise_for_status()
        return resp.json()
