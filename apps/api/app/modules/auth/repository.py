from datetime import UTC, datetime, timedelta
from hmac import compare_digest
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.core.settings import Settings
from app.modules.auth.dependencies import Actor
from app.modules.auth.models import LoginSession, Role, User
from app.modules.auth.security import (
    hash_password,
    new_refresh_token,
    refresh_session_id,
    token_digest,
)
from app.modules.hospital.models import Patient


def create_user(
    db: Session, *, email: str, display_name: str, password: str, role: Role
) -> User | None:
    statement = (
        insert(User)
        .values(
            email=email,
            display_name=display_name,
            password_hash=hash_password(password),
            role=role.value,
        )
        .on_conflict_do_nothing(index_elements=[User.email])
        .returning(User)
    )
    user = db.scalars(statement).one_or_none()
    if user is not None and role == Role.PATIENT:
        db.add(Patient(id=user.id, user_id=user.id, patient_number=f"P-{user.id.hex}"))
    return user


def start_session(db: Session, user: User, settings: Settings) -> tuple[LoginSession, str]:
    session_id = uuid4()
    refresh = new_refresh_token(session_id)
    session = LoginSession(
        id=session_id,
        user_id=user.id,
        refresh_token_hash=token_digest(refresh),
        expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_session_days),
    )
    db.add(session)
    return session, refresh


def lock_refresh_actor(db: Session, token: str) -> Actor | None:
    session_id = refresh_session_id(token)
    if session_id is None:
        return None

    statement = (
        select(User, LoginSession)
        .join(LoginSession, LoginSession.user_id == User.id)
        .where(LoginSession.id == session_id)
        .with_for_update(of=LoginSession)
    )
    row = db.execute(statement).one_or_none()
    if row is None:
        return None

    user, session = row
    if (
        not user.active
        or session.revoked_at is not None
        or session.expires_at <= datetime.now(UTC)
        or not compare_digest(session.refresh_token_hash, token_digest(token))
    ):
        return None
    return Actor(user, session)
