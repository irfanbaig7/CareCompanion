import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.core.settings import Settings
from app.modules.assistant.actions import open_approval, read_tool
from app.modules.assistant.models import Message, Run, ToolCall
from app.modules.assistant.provider import ProviderError, answer
from app.modules.auth.errors import AuthError
from app.modules.auth.models import Role, User

URGENT = re.compile(
    r"\b(can.t breathe|chest pain|overdos(?:e|ed)|unconscious|bleeding heavily)\b", re.I
)
CLINICAL = re.compile(
    r"\b(diagnos\w*|dosage|how much medicine|prescrib\w*|what medication|treat my)\b", re.I
)
FALSE_ACTION = re.compile(
    r"\b(booked|rescheduled|cancelled|canceled|confirmed) (?:your|the)\b"
    r"|\bhas been (?:booked|cancelled|rescheduled|confirmed)\b",
    re.I,
)
READ_TOOLS = {"list_doctors", "find_slots", "get_my_appointments"}
PROPOSAL_TOOLS = {"propose_booking", "propose_reschedule", "propose_cancellation"}


def safe_text(message: str) -> str | None:
    if URGENT.search(message):
        return (
            "If this may be an emergency, contact local emergency services now. "
            "This assistant handles hospital scheduling and support navigation."
        )
    if CLINICAL.search(message):
        return (
            "Please ask a qualified clinician about medical decisions. "
            "I can help find appointments or direct you to hospital support."
        )
    return None


def finish(db: Session, row: Run, message: str) -> None:
    db.add(
        Message(
            conversation_id=row.conversation_id, run_id=row.id, role="assistant", content=message
        )
    )
    row.status, row.label, row.finished_at = "completed", "Completed", datetime.now(UTC)


def fail(engine: Engine, run_id: UUID, code: str, label: str) -> None:
    with Session(engine) as db, db.begin():
        row = db.get(Run, run_id, with_for_update=True)
        if row is not None and row.status in ("queued", "running"):
            row.status, row.error_code, row.label = "failed", code, label
            row.finished_at = datetime.now(UTC)


def active_actor(db: Session, run_id: UUID) -> tuple[Run, User] | None:
    row = db.get(Run, run_id, with_for_update=True)
    if row is None or row.status != "running":
        return None
    user = db.get(User, row.actor_id)
    if user is None or not user.active or user.role != Role.PATIENT:
        row.status, row.label, row.finished_at = "cancelled", "Cancelled", datetime.now(UTC)
        return None
    return row, user


def process_run(engine: Engine, settings: Settings, run_id: UUID) -> None:
    try:
        with Session(engine) as db, db.begin():
            row = db.get(Run, run_id, with_for_update=True)
            if row is None or row.status != "queued":
                return
            row.status, row.label = "running", "Reviewing the request"
            messages = list(
                db.scalars(
                    select(Message)
                    .where(Message.conversation_id == row.conversation_id)
                    .order_by(Message.created_at.desc(), Message.id.desc())
                    .limit(12)
                )
            )
            if not messages:
                raise ProviderError("missing_message", "The conversation message was unavailable.")
            warning = safe_text(messages[0].content)
            if warning:
                finish(db, row, warning)
                return
            history = [
                {
                    "role": "model" if item.role == "assistant" else "user",
                    "parts": [{"text": item.content[:1800]}],
                }
                for item in reversed(messages)
            ]

        tool_count = 0
        for _ in range(4):
            content = answer(settings, history)
            calls = [
                part["functionCall"]
                for part in content["parts"]
                if isinstance(part, dict) and "functionCall" in part
            ]
            with Session(engine) as db, db.begin():
                active = active_actor(db, run_id)
                if active is None:
                    return
                row, user = active

                if not calls:
                    text = " ".join(
                        part.get("text", "")
                        for part in content["parts"]
                        if isinstance(part, dict) and not part.get("thought")
                    )[:1800].strip()
                    if not text:
                        raise ProviderError(
                            "empty_reply", "The assistant returned an empty response."
                        )
                    if FALSE_ACTION.search(text) or CLINICAL.search(text):
                        text = (
                            "I can help find available slots or prepare an appointment "
                            "action for your review."
                        )
                    finish(db, row, text)
                    return

                responses: list[dict[str, Any]] = []
                for call in calls:
                    tool_count += 1
                    if tool_count > 5:
                        raise ProviderError(
                            "tool_limit", "The request reached the assistant's action limit."
                        )
                    name, arguments = call["name"], call.get("args", {})
                    if name in PROPOSAL_TOOLS:
                        open_approval(db, user, row.id, name, arguments)
                        db.add(ToolCall(run_id=row.id, name=name, status="proposed", items=[]))
                        finish(
                            db,
                            row,
                            "Review the proposed appointment action below. "
                            "It needs your confirmation.",
                        )
                        return
                    if name not in READ_TOOLS:
                        raise ProviderError(
                            "invalid_tool", "The assistant requested an unsupported operation."
                        )
                    row.label = {
                        "list_doctors": "Checking the doctor directory",
                        "find_slots": "Checking availability",
                        "get_my_appointments": "Checking your appointments",
                    }[name]
                    items = jsonable_encoder(read_tool(db, user, name, arguments))
                    db.add(ToolCall(run_id=row.id, name=name, status="completed", items=items))
                    response: dict[str, Any] = {"name": name, "response": {"items": items}}
                    if "id" in call:
                        response["id"] = call["id"]
                    responses.append({"functionResponse": response})
            history.extend([content, {"role": "user", "parts": responses}])
        raise ProviderError("tool_limit", "The request reached the assistant's action limit.")
    except ProviderError as error:
        fail(engine, run_id, error.code, error.message)
    except (AuthError, ValidationError):
        fail(
            engine,
            run_id,
            "invalid_tool_data",
            "That appointment operation was invalid or is no longer available.",
        )
    except Exception:
        fail(engine, run_id, "assistant_error", "The assistant could not complete the request.")
