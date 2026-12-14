import asyncio
import os
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from secrets import token_urlsafe
from uuid import UUID, uuid4

import jwt
import pytest
from httpx import ASGITransport, AsyncClient, Response
from pydantic import SecretStr
from sqlalchemy import Engine, delete, select
from sqlalchemy.orm import Session

from app.core.settings import Settings, load_settings
from app.db.database import database_engine
from app.main import create_app
from app.modules.assistant.models import Conversation, Message, Run, ToolCall
from app.modules.auth.models import AuditLog, LoginSession, Role, User
from app.modules.auth.security import (
    ACCESS_COOKIE,
    CSRF_COOKIE,
    REFRESH_COOKIE,
    signing_key,
    token_digest,
)
from app.modules.auth.seed import demo_email, seed_demo_accounts

pytestmark = [
    pytest.mark.integration,
    pytest.mark.anyio,
    pytest.mark.skipif(
        os.environ.get("RUN_INTEGRATION") != "1", reason="Cloud test services required"
    ),
]

ORIGIN = "https://auth-tests.example.com"
API = "/api/v1"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@dataclass
class AuthHarness:
    settings: Settings
    engine: Engine
    cohort: str = field(default_factory=lambda: uuid4().hex)
    emails: set[str] = field(default_factory=set)
    password: str = field(default_factory=lambda: token_urlsafe(24))

    def email(self, label: str = "patient") -> str:
        email = f"{label}-{self.cohort}@{ORIGIN.removeprefix('https://')}"
        self.emails.add(email)
        return email

    def seed_roles(self) -> dict[Role, str]:
        passwords = {role: token_urlsafe(24) for role in Role}
        self.emails.update(demo_email(role, self.cohort) for role in Role)
        with Session(self.engine) as db, db.begin():
            first = seed_demo_accounts(db, passwords, self.cohort)
            second = seed_demo_accounts(db, passwords, self.cohort)
            assert {role: user.id for role, user in first.items()} == {
                role: user.id for role, user in second.items()
            }
        return passwords

    @asynccontextmanager
    async def client(self) -> AsyncIterator[AsyncClient]:
        app = create_app(self.settings)
        async with (
            app.router.lifespan_context(app),
            AsyncClient(transport=ASGITransport(app=app), base_url=ORIGIN) as client,
        ):
            yield client


@pytest.fixture
def auth() -> Iterator[AuthHarness]:
    configuration = load_settings()
    assert configuration.app_env == "test" and configuration.database_url is not None
    assert configuration.database_url.path == "/carecompanion_test"
    assert configuration.redis_url is not None
    settings = configuration.model_copy(
        update={
            "jwt_secret": SecretStr(token_urlsafe(48)),
            "web_origin": ORIGIN,
            "login_attempt_limit": 3,
        }
    )
    engine = database_engine(str(settings.database_url))
    harness = AuthHarness(settings, engine)
    try:
        yield harness
    finally:
        with Session(engine) as db, db.begin():
            db.execute(delete(User).where(User.email.in_(harness.emails)))
        engine.dispose()


async def csrf_headers(client: AsyncClient) -> dict[str, str]:
    response = await client.get(f"{API}/auth/csrf")
    assert response.status_code == 200
    return {"Origin": ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


async def sign_in(client: AsyncClient, email: str, password: str) -> Response:
    return await client.post(
        f"{API}/auth/login",
        headers=await csrf_headers(client),
        json={"email": email, "password": password},
    )


async def create_patient(client: AsyncClient, auth: AuthHarness) -> Response:
    return await client.post(
        f"{API}/auth/register",
        headers=await csrf_headers(client),
        json={"email": auth.email(), "password": auth.password, "display_name": "Demo Patient"},
    )


def stored_cookie(client: AsyncClient, name: str) -> str:
    value = client.cookies.get(name)
    assert value is not None
    return value


async def test_public_registration_cannot_select_role_and_normalizes_duplicates(
    auth: AuthHarness,
) -> None:
    email = auth.email()
    body = {"email": email, "password": auth.password, "display_name": "Demo Patient"}
    async with auth.client() as client:
        headers = await csrf_headers(client)
        escalation = await client.post(
            f"{API}/auth/register", headers=headers, json={**body, "role": "admin"}
        )
        assert escalation.status_code == 422
        assert auth.password not in escalation.text
        assert (await client.get(f"{API}/auth/me")).status_code == 401

        reserved = await client.post(
            f"{API}/auth/register", headers=headers, json={**body, "email": demo_email(Role.ADMIN)}
        )
        assert reserved.status_code == 422 and reserved.json()["code"] == "reserved_email"

        created = await client.post(f"{API}/auth/register", headers=headers, json=body)
        assert created.status_code == 201
        assert created.json()["role"] == "patient"
        assert set(created.json()) == {"id", "display_name", "email", "role"}
        assert created.headers["cache-control"] == "no-store"
        cookies = created.headers.get_list("set-cookie")
        assert {cookie.split("=", 1)[0] for cookie in cookies} == {ACCESS_COOKIE, REFRESH_COOKIE}
        assert all(
            "HttpOnly" in cookie and "Secure" in cookie and "Path=/" in cookie for cookie in cookies
        )
        assert all("SameSite=lax" in cookie and "Domain=" not in cookie for cookie in cookies)
        assert (await client.get(f"{API}/auth/me")).json() == created.json()

        duplicate = await client.post(
            f"{API}/auth/register", headers=headers, json={**body, "email": email.upper()}
        )
        assert duplicate.status_code == 409

    with Session(auth.engine) as db:
        user = db.scalars(select(User).where(User.email == email)).one()
        assert (
            user.password_hash.startswith("$argon2id$") and auth.password not in user.password_hash
        )
        entry = db.scalars(
            select(AuditLog).where(AuditLog.request_id == UUID(created.headers["x-request-id"]))
        ).one()
        assert entry.actor_id == user.id and entry.outcome == "success"


async def test_csrf_rejects_missing_token_wrong_origin_and_tampered_header(
    auth: AuthHarness,
) -> None:
    body = {"email": auth.email(), "password": auth.password}
    async with auth.client() as client:
        url = f"{API}/auth/login"
        assert (await client.post(url, json=body)).status_code == 403
        headers = await csrf_headers(client)
        assert (
            await client.post(
                url, headers={**headers, "Origin": "https://attacker.example.com"}, json=body
            )
        ).status_code == 403
        assert (
            await client.post(url, headers={**headers, "X-CSRF-Token": "changed"}, json=body)
        ).status_code == 403
        assert (await client.post(url, headers=headers, json=body)).status_code == 401


async def test_invalid_credentials_are_generic_and_login_rate_limit_uses_redis(
    auth: AuthHarness,
) -> None:
    async with auth.client() as client:
        assert (await create_patient(client, auth)).status_code == 201
        known = await sign_in(client, auth.email(), "bad-password")
        unknown = await sign_in(client, auth.email("unknown"), "bad-password")
        assert known.status_code == unknown.status_code == 401
        assert known.json()["message"] == unknown.json()["message"]
        for _ in range(auth.settings.login_attempt_limit - 1):
            assert (await sign_in(client, auth.email(), "bad-password")).status_code == 401

        blocked = await sign_in(client, auth.email(), auth.password)
        assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 0
        assert blocked.json()["code"] == "login_rate_limited"
        assert not blocked.headers.get_list("set-cookie")


async def test_refresh_rotation_is_atomic_and_logout_revokes_access_and_refresh(
    auth: AuthHarness,
) -> None:
    async with auth.client() as client:
        assert (await create_patient(client, auth)).status_code == 201
        headers = await csrf_headers(client)
        initial = stored_cookie(client, REFRESH_COOKIE)
        captured = f"{CSRF_COOKIE}={stored_cookie(client, CSRF_COOKIE)}; {REFRESH_COOKIE}={initial}"
        two = await asyncio.gather(
            *(
                client.post(f"{API}/auth/refresh", headers={**headers, "Cookie": captured})
                for _ in range(2)
            )
        )
        assert sorted(response.status_code for response in two) == [200, 401]
        rotated = stored_cookie(client, REFRESH_COOKIE)
        access = stored_cookie(client, ACCESS_COOKIE)
        assert initial != rotated
        with Session(auth.engine) as db:
            session = db.get(LoginSession, UUID(rotated.split(".")[0]))
            assert session is not None and session.rotated_at is not None
            assert session.refresh_token_hash == token_digest(rotated)

        assert (await client.post(f"{API}/auth/logout", headers=headers)).status_code == 204
        assert (
            client.cookies.get(ACCESS_COOKIE) is None and client.cookies.get(REFRESH_COOKIE) is None
        )
        assert (
            await client.get(f"{API}/auth/me", headers={"Cookie": f"{ACCESS_COOKIE}={access}"})
        ).status_code == 401
        replay_cookies = f"{CSRF_COOKIE}={headers['X-CSRF-Token']}; {REFRESH_COOKIE}={rotated}"
        assert (
            await client.post(
                f"{API}/auth/refresh",
                headers={**headers, "Cookie": replay_cookies},
            )
        ).status_code == 401


async def test_access_expiry_refresh_session_expiry_and_disabled_accounts(
    auth: AuthHarness,
) -> None:
    async with auth.client() as client:
        created = await create_patient(client, auth)
        assert created.status_code == 201
        user_id = UUID(created.json()["id"])
        session_id = UUID(stored_cookie(client, REFRESH_COOKIE).split(".")[0])
        tampered = stored_cookie(client, ACCESS_COOKIE) + "invalid"
        assert (
            await client.get(f"{API}/auth/me", headers={"Cookie": f"{ACCESS_COOKIE}={tampered}"})
        ).status_code == 401
        now = datetime.now(UTC)
        expired = jwt.encode(
            {
                "sub": str(user_id),
                "sid": str(session_id),
                "iat": now - timedelta(hours=1),
                "exp": now - timedelta(minutes=1),
                "iss": auth.settings.jwt_issuer,
                "aud": auth.settings.jwt_audience,
            },
            signing_key(auth.settings),
            algorithm="HS256",
        )
        assert (
            await client.get(f"{API}/auth/me", headers={"Cookie": f"{ACCESS_COOKIE}={expired}"})
        ).status_code == 401
        headers = await csrf_headers(client)
        assert (await client.post(f"{API}/auth/refresh", headers=headers)).status_code == 200
        with Session(auth.engine) as db, db.begin():
            session = db.get(LoginSession, session_id)
            assert session is not None
            session.expires_at = now - timedelta(seconds=1)
        assert (await client.get(f"{API}/auth/me")).status_code == 401
        assert (await client.post(f"{API}/auth/refresh", headers=headers)).status_code == 401

        assert (await sign_in(client, auth.email(), auth.password)).status_code == 200
        with Session(auth.engine) as db, db.begin():
            user = db.get(User, user_id)
            assert user is not None
            user.active = False
        assert (await client.get(f"{API}/auth/me")).status_code == 401
        assert (await client.post(f"{API}/auth/refresh", headers=headers)).status_code == 401
        assert (await sign_in(client, auth.email(), auth.password)).status_code == 401


async def test_each_demo_role_and_privileged_provisioning_are_authorized(auth: AuthHarness) -> None:
    passwords = auth.seed_roles()
    provision = {
        "email": auth.email("new-doctor"),
        "display_name": "New Demo Doctor",
        "password": auth.password,
        "role": "doctor",
    }
    async with auth.client() as client:
        headers = await csrf_headers(client)
        assert (
            await client.post(f"{API}/admin/users", headers=headers, json=provision)
        ).status_code == 401
        for role in Role:
            result = await sign_in(client, demo_email(role, auth.cohort), passwords[role])
            assert result.status_code == 200 and result.json()["role"] == role
            assert (await client.get(f"{API}/auth/me")).json()["role"] == role
            provisioned = await client.post(f"{API}/admin/users", headers=headers, json=provision)
            if role != Role.ADMIN:
                assert provisioned.status_code == 403
            else:
                assert provisioned.status_code == 201 and provisioned.json()["role"] == "doctor"
                escalation = await client.post(
                    f"{API}/admin/users", headers=headers, json={**provision, "role": "admin"}
                )
                assert escalation.status_code == 422
        assert (await sign_in(client, provision["email"], auth.password)).json()["role"] == "doctor"


async def test_admin_monitoring_redacts_prompts_and_tool_data(auth: AuthHarness) -> None:
    passwords = auth.seed_roles()
    async with auth.client() as client:
        assert (await client.get(f"{API}/admin/metrics")).status_code == 401
        patient = await sign_in(
            client, demo_email(Role.PATIENT, auth.cohort), passwords[Role.PATIENT]
        )
        assert patient.status_code == 200
        assert (await client.get(f"{API}/admin/metrics")).status_code == 403
        actor_id = UUID(patient.json()["id"])
        marker = "Synthetic content excluded from operational telemetry"
        now = datetime.now(UTC)
        with Session(auth.engine) as db, db.begin():
            thread = Conversation(owner_user_id=actor_id, title=marker)
            db.add(thread)
            db.flush()
            run = Run(
                conversation_id=thread.id,
                actor_id=actor_id,
                provider="fixture",
                model="fixture",
                status="completed",
                created_at=now - timedelta(seconds=1),
                finished_at=now,
                input_tokens=42,
                output_tokens=8,
                provider_attempts=[
                    {
                        "provider": "gemini",
                        "model": "gemini-3.5-flash-lite",
                        "outcome": "failed",
                        "fallback": False,
                        "http_status": 503,
                        "latency_ms": 20,
                        "error_code": "provider_unavailable",
                    },
                    {
                        "provider": "groq",
                        "model": "openai/gpt-oss-20b",
                        "outcome": "completed",
                        "fallback": True,
                        "latency_ms": 50,
                        "input_tokens": 42,
                        "output_tokens": 8,
                    },
                ],
            )
            db.add(run)
            db.flush()
            run_id = run.id
            db.add_all(
                [
                    Message(conversation_id=thread.id, run_id=run.id, role="user", content=marker),
                    ToolCall(
                        run_id=run.id, name="list_doctors", status="ok", items=[{"text": marker}]
                    ),
                ]
            )
        admin = await sign_in(client, demo_email(Role.ADMIN, auth.cohort), passwords[Role.ADMIN])
        assert admin.status_code == 200
        metrics = await client.get(f"{API}/admin/metrics")
        assert metrics.status_code == 200 and metrics.json()["input_tokens"] >= 42
        detail = await client.get(f"{API}/admin/agent-runs/{run_id}")
        assert detail.status_code == 200
        assert detail.json()["latency_ms"] == 1000
        assert detail.json()["tools"][0]["name"] == "list_doctors"
        attempts = detail.json()["provider_attempts"]
        assert attempts[0]["http_status"] == 503 and attempts[0]["latency_ms"] == 20
        assert attempts[1]["provider"] == "groq" and attempts[1]["fallback"]
        assert marker not in detail.text and str(actor_id) not in detail.text
        audit = await client.get(f"{API}/admin/audit-logs")
        assert audit.status_code == 200
        assert all("actor_id" not in row for row in audit.json()["items"])
