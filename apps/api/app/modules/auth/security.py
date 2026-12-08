from datetime import UTC, datetime, timedelta
from hashlib import sha256
from hmac import compare_digest, digest
from secrets import token_urlsafe
from uuid import UUID

import jwt
from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Response
from jwt import InvalidTokenError

from app.core.settings import Settings
from app.modules.auth.errors import unavailable
from app.modules.auth.models import LoginSession

ACCESS_COOKIE = "__Host-cc-access"
REFRESH_COOKIE = "__Host-cc-refresh"
CSRF_COOKIE = "__Host-cc-csrf"
CSRF_MAX_AGE = 12 * 60 * 60
JWT_ALGORITHM = "HS256"

password_hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1, type=Type.ID)
dummy_password_hash = password_hasher.hash(token_urlsafe(32))


def signing_key(settings: Settings) -> str:
    if settings.jwt_secret is None:
        raise unavailable()
    return settings.jwt_secret.get_secret_value()


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def correct_password(password: str, stored: str | None) -> bool:
    try:
        verified = password_hasher.verify(stored or dummy_password_hash, password)
    except (VerificationError, InvalidHashError):
        return False
    return verified and stored is not None


def new_refresh_token(session_id: UUID) -> str:
    return f"{session_id}.{token_urlsafe(32)}"


def token_digest(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def refresh_session_id(token: str | None) -> UUID | None:
    if not token or len(token) > 120:
        return None
    session_id, separator, nonce = token.partition(".")
    if not separator or len(nonce) != 43:
        return None
    try:
        return UUID(session_id)
    except ValueError:
        return None


def access_identity(token: str | None, settings: Settings) -> tuple[UUID, UUID] | None:
    if not token or len(token) > 2048:
        return None
    try:
        claims = jwt.decode(
            token,
            signing_key(settings),
            algorithms=[JWT_ALGORITHM],
            issuer=settings.jwt_issuer,
            audience=settings.jwt_audience,
            options={"require": ["sub", "sid", "iat", "exp", "iss", "aud"]},
        )
        if not isinstance(claims["sid"], str) or not isinstance(claims["sub"], str):
            return None
        return UUID(claims["sid"]), UUID(claims["sub"])
    except (InvalidTokenError, ValueError):
        return None


def set_browser_cookie(response: Response, name: str, value: str, max_age: int) -> None:
    response.set_cookie(
        name, value, max_age=max_age, path="/", secure=True, httponly=True, samesite="lax"
    )


def set_session_cookies(
    response: Response, session: LoginSession, refresh_token: str, settings: Settings
) -> None:
    now = datetime.now(UTC)
    access_expires = min(session.expires_at, now + timedelta(minutes=settings.access_token_minutes))
    access_token = jwt.encode(
        {
            "sub": str(session.user_id),
            "sid": str(session.id),
            "iat": now,
            "exp": access_expires,
            "iss": settings.jwt_issuer,
            "aud": settings.jwt_audience,
        },
        signing_key(settings),
        algorithm=JWT_ALGORITHM,
    )
    set_browser_cookie(
        response, ACCESS_COOKIE, access_token, max(0, int((access_expires - now).total_seconds()))
    )
    set_browser_cookie(
        response,
        REFRESH_COOKIE,
        refresh_token,
        max(0, int((session.expires_at - now).total_seconds())),
    )


def clear_session_cookies(response: Response) -> None:
    for name in (ACCESS_COOKIE, REFRESH_COOKIE):
        response.delete_cookie(name, path="/", secure=True, httponly=True, samesite="lax")


def csrf_signature(payload: str, settings: Settings) -> str:
    return digest(signing_key(settings).encode(), f"csrf:{payload}".encode(), "sha256").hex()


def issue_csrf(settings: Settings) -> str:
    expires = int(datetime.now(UTC).timestamp()) + CSRF_MAX_AGE
    payload = f"{expires}.{token_urlsafe(32)}"
    return f"{payload}.{csrf_signature(payload, settings)}"


def valid_csrf(token: str | None, settings: Settings) -> bool:
    if token is None or len(token) > 160 or not token.isascii():
        return False
    payload, separator, signature = token.rpartition(".")
    expires, nonce_separator, nonce = payload.partition(".")
    return (
        bool(separator and nonce_separator)
        and len(nonce) == 43
        and expires.isdecimal()
        and int(expires) > datetime.now(UTC).timestamp()
        and compare_digest(signature, csrf_signature(payload, settings))
    )
