from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response
from redis import Redis
from sqlalchemy import select, update

from app.modules.auth.dependencies import (
    Actor,
    AuthDB,
    AuthSettings,
    CurrentActor,
    actor_from_access,
    audit,
    require_csrf,
    require_roles,
)
from app.modules.auth.errors import AuthError, unauthenticated
from app.modules.auth.models import LoginSession, Role, User
from app.modules.auth.rate_limit import enforce_login_limit
from app.modules.auth.repository import create_user, lock_refresh_actor, start_session
from app.modules.auth.schemas import (
    DEMO_DOMAIN,
    CsrfToken,
    LoginInput,
    OperationalAccountStatus,
    PrivilegedUserInput,
    RegistrationInput,
    UserView,
)
from app.modules.auth.security import (
    CSRF_COOKIE,
    CSRF_MAX_AGE,
    REFRESH_COOKIE,
    clear_session_cookies,
    correct_password,
    issue_csrf,
    new_refresh_token,
    set_browser_cookie,
    set_session_cookies,
    token_digest,
    valid_csrf,
)

router = APIRouter(prefix="/api/v1", tags=["Authentication"])


@router.get("/auth/csrf")
def csrf(request: Request, response: Response, settings: AuthSettings) -> CsrfToken:
    token = request.cookies.get(CSRF_COOKIE)
    if token is None or not valid_csrf(token, settings):
        token = issue_csrf(settings)
        set_browser_cookie(response, CSRF_COOKIE, token, CSRF_MAX_AGE)
    return CsrfToken(csrf_token=token)


@router.post("/auth/register", status_code=201, dependencies=[Depends(require_csrf)])
def register(
    body: RegistrationInput,
    request: Request,
    response: Response,
    db: AuthDB,
    settings: AuthSettings,
) -> UserView:
    email = body.email.casefold()
    if email.endswith(f"@{DEMO_DOMAIN}"):
        audit(db, request, "auth.register", "reserved_email", entity_type="user")
        db.commit()
        raise AuthError(422, "reserved_email", "Use an address outside the managed demo domain.")

    user = create_user(
        db,
        email=email,
        password=body.password.get_secret_value(),
        display_name=body.display_name,
        role=Role.PATIENT,
    )
    if user is None:
        audit(db, request, "auth.register", "duplicate", entity_type="user")
        db.commit()
        raise AuthError(409, "duplicate_email", "An account already uses this email address.")

    session, refresh = start_session(db, user, settings)
    audit(
        db,
        request,
        "auth.register",
        "success",
        actor_id=user.id,
        entity_type="user",
        entity_id=user.id,
    )
    db.commit()
    set_session_cookies(response, session, refresh, settings)
    return UserView.model_validate(user)


@router.post("/auth/login", dependencies=[Depends(require_csrf)])
def login(
    body: LoginInput, request: Request, response: Response, db: AuthDB, settings: AuthSettings
) -> UserView:
    email = body.email.casefold()
    cache: Redis | None = request.app.state.redis
    try:
        enforce_login_limit(cache, email, settings)
    except AuthError as error:
        audit(db, request, "auth.login", error.code)
        db.commit()
        raise

    user = db.scalars(select(User).where(User.email == email)).one_or_none()
    valid = correct_password(body.password.get_secret_value(), user.password_hash if user else None)
    if valid and user is not None:
        db.refresh(user, with_for_update=True)
    if not valid or user is None or not user.active:
        audit(db, request, "auth.login", "invalid_credentials", actor_id=user.id if user else None)
        db.commit()
        raise AuthError(401, "invalid_credentials", "Email or password is incorrect.")

    session, refresh = start_session(db, user, settings)
    audit(db, request, "auth.login", "success", actor_id=user.id, entity_id=session.id)
    db.commit()
    set_session_cookies(response, session, refresh, settings)
    return UserView.model_validate(user)


@router.post("/auth/refresh", dependencies=[Depends(require_csrf)])
def refresh_session(
    request: Request, response: Response, db: AuthDB, settings: AuthSettings
) -> UserView:
    actor = lock_refresh_actor(db, request.cookies.get(REFRESH_COOKIE, ""))
    if actor is None:
        audit(db, request, "auth.refresh", "invalid_token")
        db.commit()
        raise unauthenticated()

    refresh = new_refresh_token(actor.session.id)
    actor.session.refresh_token_hash = token_digest(refresh)
    actor.session.rotated_at = datetime.now(UTC)
    audit(
        db, request, "auth.refresh", "success", actor_id=actor.user.id, entity_id=actor.session.id
    )
    db.commit()
    set_session_cookies(response, actor.session, refresh, settings)
    return UserView.model_validate(actor.user)


@router.post(
    "/auth/logout", status_code=204, response_model=None, dependencies=[Depends(require_csrf)]
)
def logout(request: Request, response: Response, db: AuthDB, settings: AuthSettings) -> None:
    actor = lock_refresh_actor(db, request.cookies.get(REFRESH_COOKIE, ""))
    if actor is None:
        actor = actor_from_access(db, request, settings)

    if actor is not None:
        actor.session.revoked_at = datetime.now(UTC)
        audit(
            db,
            request,
            "auth.logout",
            "success",
            actor_id=actor.user.id,
            entity_id=actor.session.id,
        )
        db.commit()
    clear_session_cookies(response)


@router.get("/auth/me")
def me(actor: CurrentActor) -> UserView:
    return UserView.model_validate(actor.user)


AdminActor = Annotated[Actor, Depends(require_roles(Role.ADMIN))]


@router.patch("/admin/users/{user_id}", status_code=204, dependencies=[Depends(require_csrf)])
def update_operational_account(
    user_id: UUID, body: OperationalAccountStatus, request: Request, db: AuthDB, actor: AdminActor
) -> None:
    account = db.get(User, user_id, with_for_update=True)
    if account is None or account.role not in (Role.DOCTOR, Role.STAFF):
        raise AuthError(404, "not_found", "Operational account is unavailable.")
    if account.active == body.active:
        return
    account.active = body.active
    if not body.active:
        db.execute(
            update(LoginSession)
            .where(LoginSession.user_id == account.id, LoginSession.revoked_at.is_(None))
            .values(revoked_at=datetime.now(UTC))
        )
    audit(
        db,
        request,
        "auth.account_enabled" if body.active else "auth.account_disabled",
        "success",
        actor_id=actor.user.id,
        entity_type="user",
        entity_id=account.id,
    )
    db.commit()


@router.post("/admin/users", status_code=201, dependencies=[Depends(require_csrf)])
def provision_user(
    body: PrivilegedUserInput, request: Request, db: AuthDB, admin: AdminActor
) -> UserView:
    user = create_user(
        db,
        email=body.email.casefold(),
        password=body.password.get_secret_value(),
        display_name=body.display_name,
        role=Role(body.role),
    )
    if user is None:
        audit(
            db,
            request,
            "auth.provision_user",
            "duplicate",
            actor_id=admin.user.id,
            entity_type="user",
        )
        db.commit()
        raise AuthError(409, "duplicate_email", "An account already uses this email address.")

    audit(
        db,
        request,
        "auth.provision_user",
        "success",
        actor_id=admin.user.id,
        entity_type="user",
        entity_id=user.id,
    )
    db.commit()
    return UserView.model_validate(user)
