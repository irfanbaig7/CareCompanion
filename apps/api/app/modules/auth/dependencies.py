from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from hmac import compare_digest
from typing import Annotated
from uuid import UUID

from fastapi import Depends, Request
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.core.settings import Settings
from app.modules.auth.errors import AuthError, unauthenticated, unavailable
from app.modules.auth.models import AuditLog, LoginSession, Role, User
from app.modules.auth.security import ACCESS_COOKIE, CSRF_COOKIE, access_identity, valid_csrf


def auth_settings(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    if settings.jwt_secret is None or settings.web_origin is None:
        raise unavailable()
    return settings


def database_session(request: Request) -> Iterator[Session]:
    engine: Engine | None = request.app.state.database
    if engine is None:
        raise unavailable()
    with Session(engine, expire_on_commit=False) as db:
        yield db


AuthSettings = Annotated[Settings, Depends(auth_settings)]
AuthDB = Annotated[Session, Depends(database_session)]


def audit(
    db: Session,
    request: Request,
    action: str,
    outcome: str,
    *,
    actor_id: UUID | None = None,
    entity_type: str = "session",
    entity_id: UUID | None = None,
) -> None:
    db.add(
        AuditLog(
            request_id=request.state.request_id,
            actor_id=actor_id,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            outcome=outcome,
        )
    )


def require_csrf(request: Request, settings: AuthSettings, db: AuthDB) -> None:
    cookie = request.cookies.get(CSRF_COOKIE)
    supplied = request.headers.get("x-csrf-token")
    if (
        request.headers.get("origin") != settings.web_origin
        or not cookie
        or not supplied
        or not supplied.isascii()
        or not valid_csrf(cookie, settings)
        or not compare_digest(cookie, supplied)
    ):
        audit(db, request, "auth.csrf_denied", "forbidden")
        db.commit()
        raise AuthError(403, "csrf_failed", "Session verification failed. Please try again.")


@dataclass(frozen=True, slots=True)
class Actor:
    user: User
    session: LoginSession


def actor_from_access(db: Session, request: Request, settings: Settings) -> Actor | None:
    identity = access_identity(request.cookies.get(ACCESS_COOKIE), settings)
    if identity is None:
        return None

    session_id, user_id = identity
    statement = (
        select(User, LoginSession)
        .join(LoginSession, LoginSession.user_id == User.id)
        .where(
            LoginSession.id == session_id,
            LoginSession.revoked_at.is_(None),
            LoginSession.expires_at > datetime.now(UTC),
            User.id == user_id,
            User.active.is_(True),
        )
    )
    row = db.execute(statement).one_or_none()
    if row is None:
        return None
    user, session = row
    return Actor(user, session)


def current_actor(db: AuthDB, request: Request, settings: AuthSettings) -> Actor:
    actor = actor_from_access(db, request, settings)
    if actor is None:
        raise unauthenticated()
    return actor


CurrentActor = Annotated[Actor, Depends(current_actor)]


def require_roles(*roles: Role) -> Callable[..., Actor]:
    def check(actor: CurrentActor, db: AuthDB, request: Request) -> Actor:
        if actor.user.role not in roles:
            audit(db, request, "auth.role_denied", "forbidden", actor_id=actor.user.id)
            db.commit()
            raise AuthError(403, "forbidden", "You do not have access to this operation.")
        return actor

    return check
