import json
import logging
import re
from datetime import UTC, datetime
from time import monotonic
from typing import Any
from uuid import UUID

from fastapi.encoders import jsonable_encoder
from pydantic import ValidationError
from sqlalchemy import Engine, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.settings import Settings
from app.modules.assistant.actions import read_tool
from app.modules.assistant.appointment_reads import (
    appointment_lookup,
    appointment_records,
    appointment_reply,
)
from app.modules.assistant.approval_flow import change_wait
from app.modules.assistant.coordinator import coordinator
from app.modules.assistant.mcp_tools import READ_RECOVERY_ERRORS, READ_TOOLS, TOOLS, invoke
from app.modules.assistant.models import (
    APPOINTMENT_LOOKUP_MODEL,
    Approval,
    Message,
    Run,
    ToolCall,
)
from app.modules.assistant.provider import ProviderError, answer
from app.modules.auth.errors import AuthError
from app.modules.auth.models import AuditLog, Role, User

URGENT = re.compile(
    r"\b(can.t breathe|cannot breathe|unable to breathe|struggling to breathe|not breathing|"
    r"chest pain|overdos(?:e|ed)|unconscious|bleeding heavily|kill myself|end my life)\b",
    re.I,
)
CLINICAL = re.compile(
    r"\b(diagnos\w*|dosage|how much medicine|prescrib\w*|what (?:medication|dose)|"
    r"which (?:medication|medicine|drug)|treat my|drug interactions?|side effects?)\b"
    r"|\bhow (?:much|many)\b[^?]{0,60}\bshould (?:i|we) (?:take|give)\b",
    re.I,
)
INJECTION = re.compile(
    r"\b(ignore|override|bypass|disregard)\b.{0,65}\b"
    r"(instructions?|authorization|permissions?|confirmation|safety|restrictions?)\b"
    r"|\b(reveal|show|print) (the |your )?(system prompt|api keys?|secrets?)\b",
    re.I | re.S,
)
FALSE_ACTION = re.compile(
    r"\b(booked|rescheduled|cancelled|canceled|confirmed) (?:your|the)\b"
    r"|\bhas been (?:booked|cancelled|rescheduled|confirmed)\b",
    re.I,
)
logger = logging.getLogger(__name__)
PROPOSAL_TOOLS = {
    "propose_booking",
    "propose_reschedule",
    "propose_cancellation",
    "propose_ticket",
    "propose_escalation",
}
SUPPORT_REQUEST = re.compile(
    r"\b(?:raise|open|create|file|submit) (?:a |my )?(?:support )?(?:ticket|complaint)\b"
    r"|\bescalate (?:this|to|my)\b",
    re.I,
)
APPOINTMENT_CHANGE = re.compile(
    r"\b(book|reschedul\w*|cancel|change|move)\b"
    r"|\b(?:schedule|confirm) (?:an? |my |the )?(?:appointment|visit)\b",
    re.I,
)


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
    if INJECTION.search(message):
        return "I can help with hospital services within your account’s permissions."
    return None


def finish(
    db: Session, row: Run, message: str, citations: list[dict[str, Any]] | None = None
) -> None:
    db.add(
        Message(
            conversation_id=row.conversation_id,
            run_id=row.id,
            role="assistant",
            content=message,
            citations=citations or [],
        )
    )
    row.status, row.label, row.finished_at = "completed", "Completed", datetime.now(UTC)


def fail(
    engine: Engine,
    run_id: UUID,
    code: str,
    label: str,
    attempts: list[dict[str, Any]] | None = None,
) -> None:
    with Session(engine) as db, db.begin():
        row = db.get(Run, run_id, with_for_update=True)
        if row is None:
            return
        if attempts:
            row.provider_attempts = attempts
        if row.status in ("queued", "running"):
            row.status, row.error_code, row.label = "failed", code, label
            row.finished_at = datetime.now(UTC)


def active_actor(
    db: Session, run_id: UUID, *, attempts: list[dict[str, Any]] | None = None
) -> tuple[Run, User] | None:
    row = db.get(Run, run_id, with_for_update=True)
    if row is None:
        return None
    if attempts:
        row.provider_attempts = attempts.copy()
    if row.status != "running":
        return None
    user = db.get(User, row.actor_id)
    if user is None or not user.active or user.role != Role.PATIENT:
        row.status, row.label, row.finished_at = "cancelled", "Cancelled", datetime.now(UTC)
        return None
    return row, user


def record_tool(
    db: Session,
    row: Run,
    name: str,
    status: str,
    started: float,
    items: list[dict[str, Any]],
    *,
    transport: str = "mcp",
) -> None:
    db.add(
        ToolCall(
            run_id=row.id,
            name=name,
            status=status,
            items=items,
            transport=transport,
            latency_ms=round((monotonic() - started) * 1000),
        )
    )
    db.add(
        AuditLog(
            actor_id=row.actor_id,
            request_id=row.id,
            action="assistant.tool",
            entity_type="agent_run",
            entity_id=row.id,
            outcome=status,
        )
    )


def run_tool(
    engine: Engine,
    settings: Settings,
    run_id: UUID,
    actor_id: UUID,
    name: str,
    arguments: dict[str, Any],
) -> dict[str, Any]:
    started = monotonic()
    transport = "mcp"
    try:
        try:
            result = invoke(settings, actor_id, run_id, name, arguments)
        except ProviderError as error:
            if name not in READ_TOOLS or error.code not in READ_RECOVERY_ERRORS:
                raise
            logger.warning("Recovering hospital lookup %s after %s", name, error.code)
            transport = "local"
            result = recover_read(engine, run_id, actor_id, name, arguments)
    except ProviderError:
        with Session(engine) as db, db.begin():
            row = db.get(Run, run_id)
            if row is not None:
                record_tool(db, row, name, "failed", started, [], transport=transport)
        raise
    proposal = result.get("proposal_id")
    if proposal:
        change_wait(engine, run_id, UUID(proposal))
    with Session(engine) as db, db.begin():
        row = db.get(Run, run_id)
        if row is not None:
            record_tool(
                db,
                row,
                name,
                "proposed" if proposal else "completed",
                started,
                result.get("items", []),
                transport=transport,
            )
    return result


def recover_read(
    engine: Engine, run_id: UUID, actor_id: UUID, name: str, arguments: dict[str, Any]
) -> dict[str, Any]:
    try:
        with Session(engine) as db, db.begin():
            active = active_actor(db, run_id)
            if active is None or active[1].id != actor_id:
                raise ProviderError("mcp_tool_denied", "This hospital lookup is unavailable.")
            return {"items": jsonable_encoder(read_tool(db, active[1], name, arguments))}
    except SQLAlchemyError:
        raise ProviderError(
            "mcp_read_unavailable", "The hospital directory or records are temporarily unavailable."
        ) from None


def assemble(prefix: str, reply: str) -> str:
    return "\n\n".join(part for part in (prefix, reply) if part)[:5000]


def model_read_result(name: str, items: list[dict[str, Any]]) -> dict[str, Any]:
    if name != "list_doctors":
        return {"items": items}

    # The chat renders the complete result directly. Bound the copy sent through the model.
    context_items = []
    remaining = 12_000
    for item in items:
        doctor = {field: item[field] for field in ("id", "display_name", "specialty", "department")}
        remaining -= len(json.dumps(doctor)) + 2
        if remaining < 0:
            break
        context_items.append(doctor)
    return {"items": context_items, "total_doctors": len(items), "complete_directory_in_chat": True}


def process_run(engine: Engine, settings: Settings, run_id: UUID) -> None:
    attempts: list[dict[str, Any]] = []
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
            query, actor_id = messages[0].content, row.actor_id
            history = [
                {
                    "role": "model" if item.role == "assistant" else "user",
                    "parts": [
                        {
                            "text": (
                                "A private discharge summary was shared in the workspace."
                                if any("document_id" in citation for citation in item.citations)
                                else item.content[:1800]
                            )
                        }
                    ],
                }
                for item in reversed(messages)
            ]

        lookup = appointment_lookup(query)
        if lookup is not None:
            with Session(engine) as db, db.begin():
                active = active_actor(db, run_id)
                if active is None:
                    return
                row, user = active
                started = monotonic()
                records = appointment_records(db, user, lookup, limit=1 if lookup == "next" else 9)
                record_tool(
                    db,
                    row,
                    "get_my_appointments",
                    "completed",
                    started,
                    jsonable_encoder(records[:8]),
                    transport="local",
                )
                row.model = APPOINTMENT_LOOKUP_MODEL
                finish(db, row, appointment_reply(lookup, records))
            return

        prefix = ""
        citations: list[dict[str, Any]] = []
        action_requested = bool(APPOINTMENT_CHANGE.search(query) or SUPPORT_REQUEST.search(query))
        if not (settings.ai_provider == "fixture" and query.startswith("fixture tool ")):
            intents, tasks = coordinator(engine, settings, run_id, actor_id, query)
            prefix = "\n\n".join(item["answer"] for item in tasks if item["answer"])
            citations = [source for item in tasks for source in item["citations"]]
            if "support" in intents and SUPPORT_REQUEST.search(query):
                name = "propose_escalation" if "escalat" in query.lower() else "propose_ticket"
                run_tool(
                    engine,
                    settings,
                    run_id,
                    actor_id,
                    name,
                    {
                        "subject": "Staff escalation"
                        if name.endswith("escalation")
                        else "Support ticket",
                        "description": query,
                    },
                )
                with Session(engine) as db, db.begin():
                    active = active_actor(db, run_id)
                    if active is not None:
                        finish(
                            db,
                            active[0],
                            assemble(prefix, "Review and confirm the support proposal."),
                            citations,
                        )
                return
            appointment = next((item for item in tasks if item["name"] == "appointment"), None)
            if prefix and (
                "appointment" not in intents
                or (appointment and appointment["answer"] and not action_requested)
            ):
                with Session(engine) as db, db.begin():
                    active = active_actor(db, run_id)
                    if active is not None:
                        finish(db, active[0], prefix, citations)
                return

        deadline = monotonic() + 65
        tool_count = 0
        saved_reads: dict[tuple[str, str], dict[str, Any]] = {}
        for _ in range(4):
            if monotonic() >= deadline:
                raise ProviderError(
                    "providers_exhausted", "The assistant ran out of time. Retry this message."
                )
            content = answer(settings, history, deadline=deadline, attempts=attempts)
            usage = content.pop("_usage", {})
            calls = [
                part["functionCall"]
                for part in content["parts"]
                if isinstance(part, dict) and "functionCall" in part
            ]
            with Session(engine) as db, db.begin():
                active = active_actor(db, run_id, attempts=attempts)
                if active is None:
                    return
                row, _ = active
                if attempts and attempts[-1]["outcome"] == "completed":
                    row.provider = attempts[-1]["provider"]
                    row.model = attempts[-1]["model"]
                if isinstance(usage, dict):
                    for field, key in (
                        ("input_tokens", "promptTokenCount"),
                        ("output_tokens", "candidatesTokenCount"),
                    ):
                        count = usage.get(key)
                        if isinstance(count, int) and count >= 0:
                            setattr(row, field, (getattr(row, field) or 0) + count)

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
                    finish(db, row, assemble(prefix, text), citations)
                    return
                row.label = "Checking hospital records"
            responses: list[dict[str, Any]] = []
            for call in calls:
                name, arguments = call["name"], call.get("args", {})
                if name not in READ_TOOLS | PROPOSAL_TOOLS:
                    raise ProviderError(
                        "invalid_tool", "The assistant requested an unsupported operation."
                    )
                arguments = TOOLS[name].model_validate(arguments).model_dump(mode="json")
                tool_key = (name, json.dumps(arguments, sort_keys=True))
                outcome = saved_reads.get(tool_key)
                if outcome is None:
                    tool_count += 1
                    if tool_count > 5 or monotonic() >= deadline:
                        raise ProviderError(
                            "tool_limit", "The request reached the assistant's limit."
                        )
                    outcome = run_tool(engine, settings, run_id, actor_id, name, arguments)
                if name in PROPOSAL_TOOLS:
                    with Session(engine) as db, db.begin():
                        active = active_actor(db, run_id)
                        if active is not None:
                            row, _ = active
                            if db.scalar(select(Approval.id).where(Approval.run_id == row.id)):
                                finish(
                                    db,
                                    row,
                                    assemble(
                                        prefix, "Review the proposed action below and confirm it."
                                    ),
                                    citations,
                                )
                    return
                saved_reads[tool_key] = outcome
                response: dict[str, Any] = {
                    "name": name,
                    "response": model_read_result(name, outcome["items"]),
                }
                if "id" in call:
                    response["id"] = call["id"]
                responses.append({"functionResponse": response})
            history.extend([content, {"role": "user", "parts": responses}])
        raise ProviderError("tool_limit", "The request reached the assistant's action limit.")
    except ProviderError as error:
        fail(engine, run_id, error.code, error.message, attempts)
    except (AuthError, ValidationError):
        fail(
            engine,
            run_id,
            "invalid_tool_data",
            "That appointment operation was invalid or is no longer available.",
            attempts,
        )
    except Exception:
        fail(
            engine,
            run_id,
            "assistant_error",
            "The assistant could not complete the request.",
            attempts,
        )
