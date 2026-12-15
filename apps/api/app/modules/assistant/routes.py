import asyncio
import json
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from hmac import compare_digest
from time import monotonic
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.encoders import jsonable_encoder
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import Engine, Select, func, select, text, update
from sqlalchemy.orm import Session

from app.core.settings import Settings
from app.modules.assistant.actions import execute_approval
from app.modules.assistant.approval_flow import change_wait
from app.modules.assistant.models import Approval, Conversation, Message, Run, ToolCall
from app.modules.assistant.provider import RETRYABLE_ERRORS
from app.modules.assistant.worker import process_run
from app.modules.auth.dependencies import AuthDB, CurrentActor, audit, require_csrf
from app.modules.auth.errors import AuthError, unavailable
from app.modules.auth.models import LoginSession, Role, User
from app.modules.hospital.models import Ticket
from app.modules.hospital.services import allowed, conflict, missing

router = APIRouter(prefix="/api/v1", tags=["Care assistant"])
mutation = [Depends(require_csrf)]
active_states = ("queued", "running")


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ConversationInput(Input):
    title: str = Field("New conversation", min_length=1, max_length=100)


class RunInput(Input):
    message: str = Field(min_length=1, max_length=1800)

    @field_validator("message")
    @classmethod
    def reject_null(cls, value: str) -> str:
        if "\0" in value:
            raise ValueError("Text cannot contain null characters.")
        return value


class DecisionInput(Input):
    version: int = Field(ge=1)
    payload_hash: str = Field(pattern=r"^[0-9a-f]{64}$")


def view(row: object, *fields: str) -> dict[str, Any]:
    return {field: getattr(row, field) for field in fields}


def conversation_view(row: Conversation) -> dict[str, Any]:
    return view(row, "id", "title", "created_at", "updated_at")


def message_view(row: Message) -> dict[str, Any]:
    return view(row, "id", "role", "content", "created_at", "run_id", "citations")


def approval_view(row: Approval) -> dict[str, Any]:
    result = view(
        row,
        "id",
        "run_id",
        "action_type",
        "payload",
        "payload_hash",
        "status",
        "expires_at",
        "version",
        "appointment_id",
        "ticket_id",
    )
    if row.status == "pending" and row.expires_at <= datetime.now(UTC):
        result["status"] = "expired"
    return result


def run_view(
    db: Session, row: Run, *, known_approvals: dict[UUID, Approval] | None = None
) -> dict[str, Any]:
    result = view(row, "id", "conversation_id", "status", "model", "label", "error_code")
    result["provider"] = row.execution_provider
    approval = (
        db.scalar(select(Approval).where(Approval.run_id == row.id))
        if known_approvals is None
        else known_approvals.get(row.id)
    )
    results = db.scalars(
        select(ToolCall).where(ToolCall.run_id == row.id).order_by(ToolCall.created_at, ToolCall.id)
    )
    result["approval"] = approval_view(approval) if approval else None
    result["retryable"] = (
        row.status == "failed" and row.error_code in RETRYABLE_ERRORS and approval is None
    )
    result["tools"] = [view(item, "name", "status", "items", "transport") for item in results]
    return result


def find_conversation(
    db: Session, user: User, conversation_id: UUID, *, lock: bool = False
) -> Conversation:
    allowed(user, Role.PATIENT)
    query = select(Conversation).where(
        Conversation.id == conversation_id, Conversation.owner_user_id == user.id
    )
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise missing("Conversation")
    return row


def find_run(db: Session, user: User, run_id: UUID, *, lock: bool = False) -> Run:
    allowed(user, Role.PATIENT)
    query = select(Run).where(Run.id == run_id, Run.actor_id == user.id)
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise missing("Assistant run")
    return row


@router.get("/conversations")
def list_conversations(db: AuthDB, actor: CurrentActor) -> list[dict[str, Any]]:
    allowed(actor.user, Role.PATIENT)
    rows = db.scalars(
        select(Conversation)
        .where(Conversation.owner_user_id == actor.user.id)
        .order_by(Conversation.updated_at.desc(), Conversation.id)
        .limit(50)
    )
    return [conversation_view(row) for row in rows]


@router.post("/conversations", status_code=201, dependencies=mutation)
def create_conversation(body: ConversationInput, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    allowed(actor.user, Role.PATIENT)
    if "\0" in body.title:
        raise AuthError(422, "invalid_title", "Enter a valid title.")
    row = Conversation(owner_user_id=actor.user.id, title=body.title)
    db.add(row)
    db.commit()
    return conversation_view(row)


@router.delete("/conversations/{conversation_id}", status_code=204, dependencies=mutation)
def delete_conversation(
    conversation_id: UUID, db: AuthDB, actor: CurrentActor, request: Request
) -> Response:
    row = find_conversation(db, actor.user, conversation_id, lock=True)
    if db.scalar(
        select(Run.id).where(Run.conversation_id == row.id, Run.status.in_(active_states)).limit(1)
    ):
        raise conflict("Cancel or finish the active run before deleting this conversation.")
    audit(
        db,
        request,
        "conversation.deleted",
        "success",
        actor_id=actor.user.id,
        entity_type="conversation",
        entity_id=row.id,
    )
    for table in ("checkpoints", "checkpoint_blobs", "checkpoint_writes"):
        db.execute(
            text(f"""DELETE FROM {table} WHERE thread_id IN (
                SELECT id::text FROM agent_runs WHERE conversation_id = :conversation_id
                UNION ALL
                SELECT 'approval:' || id::text FROM agent_runs
                    WHERE conversation_id = :conversation_id
            )"""),
            {"conversation_id": row.id},
        )
    db.delete(row)
    db.commit()
    return Response(status_code=204)


def conversation_history(conversation_id: UUID) -> Select[tuple[Message, list[dict[str, Any]]]]:
    directory = (
        select(ToolCall.items)
        .where(
            ToolCall.run_id == Message.run_id,
            Message.role == "assistant",
            ToolCall.name == "list_doctors",
            ToolCall.status == "completed",
        )
        .order_by(ToolCall.created_at.desc(), ToolCall.id.desc())
        .limit(1)
        .scalar_subquery()
    )
    return (
        select(Message, directory)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(100)
    )


def conversation_message(item: Message, doctors: list[dict[str, Any]] | None) -> dict[str, Any]:
    return message_view(item) | ({"doctor_directory": doctors} if doctors is not None else {})


@router.get("/conversations/{conversation_id}/messages")
def messages(conversation_id: UUID, db: AuthDB, actor: CurrentActor) -> list[dict[str, Any]]:
    row = find_conversation(db, actor.user, conversation_id)
    items = db.execute(conversation_history(row.id)).all()
    return [conversation_message(item, doctors) for item, doctors in reversed(items)]


@router.get("/conversations/{conversation_id}")
def conversation_snapshot(conversation_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    row = find_conversation(db, actor.user, conversation_id)
    items = db.execute(
        conversation_history(row.id).add_columns(Run).join(Run, Run.id == Message.run_id)
    ).all()
    if not items:
        return {"messages": [], "approvals": [], "run": None}
    approvals = {
        approval.run_id: approval
        for approval in db.scalars(
            select(Approval)
            .where(
                Approval.actor_id == actor.user.id,
                Approval.run_id.in_({run.id for _, _, run in items}),
            )
            .order_by(Approval.created_at.desc())
        )
    }
    latest = run_view(db, items[0][2], known_approvals=approvals)
    if items[0][1] is not None:
        latest["tools"] = [tool for tool in latest["tools"] if tool["name"] != "list_doctors"]
    return {
        "messages": [conversation_message(item, doctors) for item, doctors, _ in reversed(items)],
        "approvals": [approval_view(approval) for approval in approvals.values()],
        "run": latest,
    }


def queue_run(
    db: Session, conversation: Conversation, user: User, settings: Settings, now: datetime
) -> Run:
    active = db.scalar(
        select(Run)
        .where(Run.conversation_id == conversation.id, Run.status.in_(active_states))
        .with_for_update()
    )
    if active is not None:
        if active.created_at > now - timedelta(minutes=2):
            raise conflict("This conversation already has an active request.")
        active.status, active.label, active.finished_at = (
            "failed",
            "The previous request timed out.",
            now,
        )
        active.error_code = "run_timeout"
        db.flush()
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    count = (
        db.scalar(
            select(func.count(Run.id)).where(
                Run.actor_id == user.id, Run.created_at > now - timedelta(days=1)
            )
        )
        or 0
    )
    if count >= 15:
        raise AuthError(429, "assistant_quota", "The daily assistant limit has been reached.")
    row = Run(
        conversation_id=conversation.id,
        actor_id=user.id,
        provider=settings.ai_provider,
        model=settings.gemini_model if settings.ai_provider == "gemini" else "fixture",
    )
    db.add(row)
    db.flush()
    return row


@router.post("/conversations/{conversation_id}/runs", status_code=202, dependencies=mutation)
def start_run(
    conversation_id: UUID,
    body: RunInput,
    db: AuthDB,
    actor: CurrentActor,
    request: Request,
    tasks: BackgroundTasks,
) -> dict[str, Any]:
    conversation = find_conversation(db, actor.user, conversation_id, lock=True)
    settings = request.app.state.settings
    now = datetime.now(UTC)
    row = queue_run(db, conversation, actor.user, settings, now)
    db.add(
        Message(conversation_id=conversation.id, run_id=row.id, role="user", content=body.message)
    )
    if conversation.title == "New conversation":
        conversation.title = body.message[:75]
    conversation.updated_at = now
    engine: Engine | None = request.app.state.database
    if engine is None:
        raise unavailable()
    db.commit()
    tasks.add_task(process_run, engine, settings, row.id)
    return run_view(db, row) | {"conversation_title": conversation.title}


@router.post("/runs/{run_id}/retry", status_code=202, dependencies=mutation)
def retry_run(
    run_id: UUID,
    db: AuthDB,
    actor: CurrentActor,
    request: Request,
    tasks: BackgroundTasks,
) -> dict[str, Any]:
    previous = find_run(db, actor.user, run_id)
    conversation = find_conversation(db, actor.user, previous.conversation_id, lock=True)
    if previous.status != "failed" or previous.error_code not in RETRYABLE_ERRORS:
        raise conflict("This request cannot be retried.")
    last = db.scalar(
        select(Message)
        .where(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(1)
    )
    if last is None or last.role != "user" or last.run_id != previous.id:
        raise conflict("Only the latest failed message can be retried.")
    if db.scalar(select(Approval.id).where(Approval.run_id == previous.id)) is not None:
        raise conflict("Review the saved approval before making another request.")
    engine: Engine | None = request.app.state.database
    if engine is None:
        raise unavailable()
    settings = request.app.state.settings
    now = datetime.now(UTC)
    row = queue_run(db, conversation, actor.user, settings, now)
    last.run_id = row.id
    conversation.updated_at = now
    db.commit()
    tasks.add_task(process_run, engine, settings, row.id)
    return run_view(db, row)


@router.get("/runs/{run_id}")
def run_details(run_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    return run_view(db, find_run(db, actor.user, run_id))


@router.post("/runs/{run_id}/cancel", dependencies=mutation)
def cancel_run(run_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    row = find_run(db, actor.user, run_id, lock=True)
    if row.status in active_states:
        now = datetime.now(UTC)
        row.status, row.label, row.finished_at = "cancelled", "Cancelled", now
        db.execute(
            update(Approval)
            .where(Approval.run_id == row.id, Approval.status == "pending")
            .values(status="rejected", version=Approval.version + 1, decided_at=now)
        )
        db.commit()
    return run_view(db, row)


def snapshot(
    engine: Engine, run_id: UUID, actor_id: UUID, session_id: UUID
) -> tuple[dict[str, Any], dict[str, Any] | None] | None:
    with Session(engine) as db:
        row = db.scalar(
            select(Run)
            .join(User, User.id == Run.actor_id)
            .join(LoginSession, LoginSession.user_id == User.id)
            .where(
                Run.id == run_id,
                Run.actor_id == actor_id,
                User.role == Role.PATIENT,
                User.active.is_(True),
                LoginSession.id == session_id,
                LoginSession.revoked_at.is_(None),
                LoginSession.expires_at > datetime.now(UTC),
            )
        )
        if row is None:
            return None
        message = db.scalar(
            select(Message).where(Message.run_id == row.id, Message.role == "assistant")
        )
        return run_view(db, row), message_view(message) if message else None


def event(name: str, data: dict[str, Any]) -> str:
    return f"event: {name}\ndata: {json.dumps(jsonable_encoder(data), ensure_ascii=False)}\n\n"


async def event_stream(
    engine: Engine, run_id: UUID, actor_id: UUID, session_id: UUID
) -> AsyncIterator[str]:
    previous: tuple[str, str] | None = None
    observed_tools = 0
    deadline = monotonic() + 76
    while monotonic() < deadline:
        state = await run_in_threadpool(snapshot, engine, run_id, actor_id, session_id)
        if state is None:
            yield event(
                "error", {"code": "not_found", "message": "The assistant run is unavailable."}
            )
            return
        run, message = state
        current = (run["status"], run["label"])
        if current != previous:
            yield event(
                "status", {"status": current[0], "label": current[1], "provider": run["provider"]}
            )
            previous = current
        for tool in run["tools"][observed_tools:]:
            yield event("tool_result", tool)
        observed_tools = len(run["tools"])
        if current[0] not in active_states:
            if run["approval"]:
                yield event("approval_required", {"approval": run["approval"]})
            if message is not None:
                for citation in message["citations"]:
                    yield event("citation", citation)
                content = message["content"]
                for offset in range(0, len(content), 100):
                    yield event("delta", {"text": content[offset : offset + 100]})
            if current[0] == "failed":
                yield event("error", {"code": run["error_code"], "message": current[1]})
            else:
                yield event(
                    "completed",
                    {"run_id": run_id, "message_id": message["id"] if message else None},
                )
            return
        yield ": waiting\n\n"
        await asyncio.sleep(1)
    yield event("status", {"status": "waiting", "label": "Reconnect to check the saved result."})


@router.get("/runs/{run_id}/events")
def run_events(
    run_id: UUID, db: AuthDB, actor: CurrentActor, request: Request
) -> StreamingResponse:
    find_run(db, actor.user, run_id)
    actor_id = actor.user.id
    session_id = actor.session.id
    engine: Engine | None = request.app.state.database
    if engine is None:
        raise unavailable()
    db.rollback()
    return StreamingResponse(
        event_stream(engine, run_id, actor_id, session_id),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )


def find_approval(db: Session, patient: User, approval_id: UUID, *, lock: bool = False) -> Approval:
    allowed(patient, Role.PATIENT)
    statement = select(Approval).where(Approval.id == approval_id, Approval.actor_id == patient.id)
    row = db.scalar(statement.with_for_update() if lock else statement)
    if row is None:
        raise missing("Approval")
    return row


@router.get("/approvals")
def approvals(db: AuthDB, actor: CurrentActor) -> list[dict[str, Any]]:
    allowed(actor.user, Role.PATIENT)
    rows = db.scalars(
        select(Approval)
        .where(Approval.actor_id == actor.user.id)
        .order_by(Approval.created_at.desc())
        .limit(50)
    )
    return [approval_view(row) for row in rows]


@router.get("/approvals/{approval_id}")
def approval_details(approval_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    return approval_view(find_approval(db, actor.user, approval_id))


@router.post("/approvals/{approval_id}/{decision}", dependencies=mutation)
def decide(
    approval_id: UUID,
    decision: Literal["approve", "reject"],
    body: DecisionInput,
    db: AuthDB,
    actor: CurrentActor,
    request: Request,
    tasks: BackgroundTasks,
) -> dict[str, Any]:
    row = find_approval(db, actor.user, approval_id, lock=True)
    engine: Engine | None = request.app.state.database
    if row.status != "pending":
        if engine is not None:
            tasks.add_task(change_wait, engine, row.run_id, row.id, row.status)
        return approval_view(row)
    if body.version != row.version or not compare_digest(body.payload_hash, row.payload_hash):
        raise conflict("The proposal changed. Reopen it before deciding.")
    if db.scalar(select(Run.status).where(Run.id == row.run_id)) != "completed":
        raise conflict("This proposal is unavailable until its assistant run completes.")
    now = datetime.now(UTC)
    if row.expires_at <= now:
        row.status = "expired"
    elif decision == "reject":
        row.status = "rejected"
    else:
        try:
            with db.begin_nested():
                record = execute_approval(db, actor.user, row)
                if isinstance(record, Ticket):
                    row.ticket_id = record.id
                else:
                    row.appointment_id = record.id
                row.status = "executed"
        except AuthError:
            row.status = "failed"
    row.version += 1
    row.decided_at = now
    audit(
        db,
        request,
        "approval.decision",
        row.status,
        actor_id=actor.user.id,
        entity_type="approval",
        entity_id=row.id,
    )
    db.commit()
    if engine is not None:
        tasks.add_task(change_wait, engine, row.run_id, row.id, row.status)
    return approval_view(row)
