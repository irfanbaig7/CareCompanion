import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import AsyncExitStack
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from secrets import token_urlsafe
from typing import Any
from uuid import UUID, uuid4

import pytest
from httpx import ASGITransport, AsyncClient, Response
from pydantic import SecretStr
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session

from app.core.settings import load_settings
from app.db.database import database_engine
from app.main import create_app
from app.modules.assistant.approval_flow import graph
from app.modules.assistant.coordinator import checkpointer
from app.modules.assistant.models import Approval
from app.modules.assistant.routes import snapshot
from app.modules.auth.models import LoginSession, Role
from app.modules.auth.seed import demo_email, seed_demo_accounts
from app.modules.hospital.models import Slot
from app.modules.hospital.seed import seed_hospital
from app.modules.operations.models import ReminderJob

pytestmark = [
    pytest.mark.integration,
    pytest.mark.anyio,
    pytest.mark.skipif(
        os.environ.get("RUN_INTEGRATION") != "1", reason="Requires cloud test database"
    ),
]

ORIGIN = "https://workspace-tests.example.com"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@dataclass
class Browser:
    http: AsyncClient
    csrf: str

    async def get(self, path: str) -> Response:
        return await self.http.get(f"/api/v1/{path}")

    async def change(
        self, path: str, body: dict[str, Any], method: str = "POST", key: str | None = None
    ) -> Response:
        return await self.http.request(
            method,
            f"/api/v1/{path}",
            json=body,
            headers={
                "Origin": ORIGIN,
                "X-CSRF-Token": self.csrf,
                "Idempotency-Key": key or str(uuid4()),
            },
        )


@dataclass
class Workspace:
    patient: Browser
    other: Browser
    doctor: Browser
    staff: Browser
    engine: Engine
    doctor_id: str
    slots: list[str]


@pytest.fixture
async def workspace() -> AsyncIterator[Workspace]:
    config = load_settings()
    assert (
        config.app_env == "test"
        and config.database_url is not None
        and config.redis_url is not None
    )
    settings = config.model_copy(
        update={
            "web_origin": ORIGIN,
            "jwt_secret": SecretStr(token_urlsafe(48)),
            "ai_provider": "fixture",
        }
    )
    engine = database_engine(str(config.database_url))
    cohort = uuid4().hex
    passwords = {role: token_urlsafe(24) for role in Role}
    try:
        with Session(engine) as db, db.begin():
            seed_demo_accounts(db, passwords, cohort)
            doctor = seed_hospital(db, cohort)
            doctor_id = str(doctor.id)
            slots = [
                str(slot.id)
                for slot in db.scalars(
                    select(Slot).where(Slot.doctor_id == doctor.id).order_by(Slot.starts_at)
                )
            ]

        app = create_app(settings)
        async with app.router.lifespan_context(app), AsyncExitStack() as stack:

            async def browser() -> Browser:
                client = await stack.enter_async_context(
                    AsyncClient(transport=ASGITransport(app=app), base_url=ORIGIN)
                )
                challenge = await client.get("/api/v1/auth/csrf")
                assert challenge.status_code == 200, challenge.text
                return Browser(client, challenge.json()["csrf_token"])

            async def login(role: Role) -> Browser:
                client = await browser()
                response = await client.change(
                    "auth/login", {"email": demo_email(role, cohort), "password": passwords[role]}
                )
                assert response.status_code == 200, response.text
                return client

            other = await browser()
            registered = await other.change(
                "auth/register",
                {
                    "email": f"other-{cohort}@example.com",
                    "password": token_urlsafe(24),
                    "display_name": "Other synthetic patient",
                },
            )
            assert registered.status_code == 201, registered.text
            yield Workspace(
                await login(Role.PATIENT),
                other,
                await login(Role.DOCTOR),
                await login(Role.STAFF),
                engine,
                doctor_id,
                slots,
            )
    finally:
        engine.dispose()


async def test_booking_race_rollback_billing_and_ticket_scope(workspace: Workspace) -> None:
    a, b = workspace.patient, workspace.other
    slot, alternative, occupied, _ = workspace.slots
    doctor_slots = await a.get(f"doctors/{workspace.doctor_id}/slots")
    assert doctor_slots.status_code == 200 and len(doctor_slots.json()["items"]) == 4
    results = await asyncio.gather(
        *(browser.change("appointments", {"slot_id": slot}) for browser in [a, b])
    )
    assert sorted(response.status_code for response in results) == [201, 409], [
        result.text for result in results
    ]
    index = next(i for i, response in enumerate(results) if response.status_code == 201)
    winner, other = [a, b][index], [b, a][index]
    item = results[index].json()
    assert (await other.get(f"appointments/{item['id']}")).status_code == 404
    assert (await other.change("appointments", {"slot_id": occupied})).status_code == 201
    rejected = await winner.change(
        f"appointments/{item['id']}/reschedule", {"slot_id": occupied, "version": 1}
    )
    assert rejected.status_code == 409
    assert (await winner.get(f"appointments/{item['id']}")).json()["slot_id"] == slot
    rescheduled = await winner.change(
        f"appointments/{item['id']}/reschedule", {"slot_id": alternative, "version": 1}
    )
    assert rescheduled.status_code == 200, rescheduled.text
    assert rescheduled.json()["slot_id"] == alternative and rescheduled.json()["version"] == 2
    profile = (await winner.get("patients/me")).json()
    assert (await other.get(f"patients/{profile['id']}")).status_code == 404
    assert (await workspace.doctor.get(f"patients/{profile['id']}")).status_code == 200
    bill = await workspace.staff.change(
        "bills",
        {
            "patient_id": profile["id"],
            "appointment_id": item["id"],
            "items": [
                {"description": "Fictional consultation", "quantity": 2, "unit_amount": "12.35"}
            ],
        },
    )
    assert bill.status_code == 201, bill.text
    assert bill.json()["total"] == "24.70"
    assert (await other.get(f"bills/{bill.json()['id']}")).status_code == 404
    ticket = await winner.change(
        "tickets",
        {
            "category": "billing",
            "subject": "Demo billing question",
            "description": "Please check the fictional invoice.",
        },
    )
    assert ticket.status_code == 201, ticket.text
    target = f"tickets/{ticket.json()['id']}"
    assert (await other.get(target)).status_code == 404
    assert (await winner.change(target, {"priority": "high"}, method="PATCH")).status_code == 403
    resolved = await workspace.staff.change(target, {"status": "resolved"}, method="PATCH")
    assert resolved.status_code == 200, resolved.text
    assert len((await winner.get(target)).json()["events"]) == 2


async def test_assistant_persists_read_and_requires_owned_idempotent_approval(
    workspace: Workspace,
) -> None:
    user, other = workspace.patient, workspace.other
    response = await user.change("conversations", {"title": "Fictional booking"})
    assert response.status_code == 201, response.text
    thread = response.json()["id"]
    assert (await other.get(f"conversations/{thread}/messages")).status_code == 404
    direct = await user.change(
        f"conversations/{thread}/runs", {"message": "fixture tool list_doctors"}
    )
    assert direct.status_code == 202, direct.text
    read = await user.get(f"runs/{direct.json()['id']}")
    assert read.json()["provider"] == "fixture" and read.json()["tools"][0]["items"]
    assert read.json()["tools"][0]["transport"] == "mcp"
    slot = workspace.slots[-1]
    response = await user.change(
        f"conversations/{thread}/runs",
        {"message": f'fixture tool propose_booking {{"slot_id": "{slot}"}}'},
    )
    assert response.status_code == 202, response.text
    run_id = response.json()["id"]
    run = await user.get(f"runs/{run_id}")
    assert run.json()["status"] == "completed", run.text
    approval = run.json()["approval"]
    assert approval["status"] == "pending"
    stream = await user.get(f"runs/{run_id}/events")
    assert "event: approval_required" in stream.text and "event: completed" in stream.text
    assert (await user.get("appointments")).json()["total"] == 0
    route = f"approvals/{approval['id']}/approve"
    decision = {"version": approval["version"], "payload_hash": approval["payload_hash"]}
    assert (await other.change(route, decision)).status_code == 404
    assert (await user.change(route, decision | {"version": 99})).status_code == 409
    assert (await user.change(route, decision | {"payload_hash": "0" * 64})).status_code == 409
    confirmed = await user.change(route, decision)
    assert confirmed.status_code == 200 and confirmed.json()["status"] == "executed", confirmed.text
    with checkpointer(workspace.engine) as saver:
        resumed = graph(saver).get_state({"configurable": {"thread_id": f"approval:{run_id}"}})
    assert resumed.values["result"] == "executed" and not resumed.next
    retried = await user.change(route, decision)
    assert retried.json()["appointment_id"] == confirmed.json()["appointment_id"]
    assert (await user.get("appointments")).json()["total"] == 1

    response = await user.change(
        f"conversations/{thread}/runs",
        {"message": f'fixture tool propose_booking {{"slot_id": "{workspace.slots[0]}"}}'},
    )
    pending = (await user.get(f"runs/{response.json()['id']}")).json()["approval"]
    with Session(workspace.engine) as db, db.begin():
        record = db.get(Approval, UUID(pending["id"]))
        assert record is not None
        record.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    expired = await user.change(
        f"approvals/{pending['id']}/approve",
        {"version": pending["version"], "payload_hash": pending["payload_hash"]},
    )
    assert expired.json()["status"] == "expired"
    assert (await user.get("appointments")).json()["total"] == 1


async def test_multi_intent_graph_uses_scoped_records_and_persists_state(
    workspace: Workspace,
) -> None:
    user = workspace.patient
    conversation = await user.change("conversations", {"title": "Fictional service check"})
    thread = conversation.json()["id"]
    request = await user.change(
        f"conversations/{thread}/runs", {"message": "Show my bills and support tickets."}
    )
    assert request.status_code == 202, request.text
    run_id = request.json()["id"]
    run = await user.get(f"runs/{run_id}")
    assert run.json()["status"] == "completed", run.text
    messages = (await user.get(f"conversations/{thread}/messages")).json()
    assert "no bills on your account" in messages[-1]["content"]
    assert "no support tickets on your account" in messages[-1]["content"]
    with Session(workspace.engine) as db:
        checkpoint = db.scalar(
            text("SELECT COUNT(*) FROM checkpoints WHERE thread_id = :thread"),
            {"thread": run_id},
        )
    assert checkpoint
    actor = (await user.get("auth/me")).json()
    actor_id = UUID(actor["id"])
    with Session(workspace.engine) as db:
        session_id = db.scalar(select(LoginSession.id).where(LoginSession.user_id == actor_id))
    assert session_id is not None
    assert snapshot(workspace.engine, UUID(run_id), actor_id, session_id) is not None
    assert (await user.change("auth/logout", {})).status_code == 204
    assert snapshot(workspace.engine, UUID(run_id), actor_id, session_id) is None


async def test_notification_lease_recovery_and_cancellation(workspace: Workspace) -> None:
    patient, other = workspace.patient, workspace.other
    upcoming = workspace.slots[0]
    with Session(workspace.engine) as db, db.begin():
        slot = db.get(Slot, UUID(upcoming))
        assert slot is not None
        slot.starts_at = datetime.now(UTC) + timedelta(minutes=25)
        slot.ends_at = slot.starts_at + timedelta(minutes=20)
    booked = await patient.change("appointments", {"slot_id": upcoming})
    assert booked.status_code == 201
    appointment = booked.json()
    with Session(workspace.engine) as db, db.begin():
        job = db.scalar(select(ReminderJob).where(ReminderJob.target_id == UUID(appointment["id"])))
        assert job is not None and job.status == "pending"
        job.status = "running"
        job.attempts = 1
        job.lease_until = datetime.now(UTC) - timedelta(minutes=1)
        job.lease_token = uuid4()
    assert (await other.get("notifications")).json()["items"] == []
    inbox = (await patient.get("notifications")).json()
    assert inbox["delivery"] == "on_access" and inbox["unread"] == 1
    alert = inbox["items"][0]
    assert alert["target_id"] == appointment["id"]
    assert (await patient.get("notifications")).json()["items"] == [alert]
    path = f"notifications/{alert['id']}/read"
    assert (await other.change(path, {})).status_code == 404
    assert (await patient.change(path, {})).json() == {"updated": 1}
    assert (await patient.change(path, {})).json() == {"updated": 0}
    cancelled = await patient.change(
        f"appointments/{appointment['id']}/cancel", {"version": appointment["version"]}
    )
    assert cancelled.status_code == 200
    assert (await patient.get("notifications")).json()["items"] == []


async def test_doctor_and_staff_can_finalize_only_started_visits(workspace: Workspace) -> None:
    slot_ids = workspace.slots[:2]
    booked = [
        await workspace.patient.change("appointments", {"slot_id": slot_id}) for slot_id in slot_ids
    ]
    assert all(response.status_code == 201 for response in booked)
    first, second = [response.json()["id"] for response in booked]
    complete = f"appointments/{first}/complete"
    missed = f"appointments/{second}/no-show"
    assert (await workspace.doctor.change(complete, {"version": 1})).status_code == 409
    assert (await workspace.patient.change(missed, {"version": 1})).status_code == 403
    with Session(workspace.engine) as db, db.begin():
        for slot_id in slot_ids:
            slot = db.get(Slot, UUID(slot_id))
            assert slot is not None
            slot.starts_at = datetime.now(UTC) - timedelta(hours=2)
            slot.ends_at = slot.starts_at + timedelta(minutes=30)
    completed = await workspace.doctor.change(complete, {"version": 1})
    no_show = await workspace.staff.change(missed, {"version": 1})
    assert completed.status_code == 200 and completed.json()["status"] == "completed"
    assert no_show.status_code == 200 and no_show.json()["status"] == "no_show"
    assert (await workspace.doctor.change(complete, {"version": 2})).status_code == 409
