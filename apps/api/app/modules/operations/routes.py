from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select, update
from sqlalchemy.engine import CursorResult

from app.modules.assistant.models import Approval, Run, ToolCall
from app.modules.auth.dependencies import (
    Actor,
    AuthDB,
    CurrentActor,
    audit,
    require_csrf,
    require_roles,
)
from app.modules.auth.models import AuditLog, Role
from app.modules.hospital.services import missing, page_rows
from app.modules.operations.evaluation import evaluate
from app.modules.operations.jobs import deliver_due
from app.modules.operations.models import Notification

router = APIRouter(prefix="/api/v1", tags=["Notifications and monitoring"])
Admin = Annotated[Actor, Depends(require_roles(Role.ADMIN))]
Page = Annotated[int, Query(ge=1, le=1000)]
Limit = Annotated[int, Query(ge=1, le=50)]
Days = Annotated[int, Query(ge=1, le=90)]
mutation = [Depends(require_csrf)]


@router.get("/notifications")
def notifications(
    db: AuthDB, actor: CurrentActor, page: Page = 1, limit: Limit = 20
) -> dict[str, Any]:
    user_id = actor.user.id
    deliver_due(db, user_id)
    scope = select(Notification).where(Notification.recipient_id == user_id)
    rows, total = page_rows(
        db, scope.order_by(Notification.created_at.desc(), Notification.id), page, limit
    )
    unread = db.scalar(
        select(func.count(Notification.id)).where(
            Notification.recipient_id == user_id, Notification.read_at.is_(None)
        )
    )
    return {
        "items": [
            {
                "id": row.id,
                "type": row.kind,
                "message": row.message,
                "due_at": row.due_at,
                "read_at": row.read_at,
                "target_id": row.target_id,
            }
            for row in rows
        ],
        "total": total,
        "unread": unread or 0,
        "page": page,
        "limit": limit,
        "delivery": "on_access",
    }


@router.post("/notifications/read-all", dependencies=mutation)
def read_all(db: AuthDB, actor: CurrentActor) -> dict[str, int]:
    result = db.execute(
        update(Notification)
        .where(Notification.recipient_id == actor.user.id, Notification.read_at.is_(None))
        .values(read_at=datetime.now(UTC))
    )
    assert isinstance(result, CursorResult)
    db.commit()
    return {"updated": result.rowcount}


@router.post("/notifications/{item_id}/read", dependencies=mutation)
def read_one(item_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, int]:
    row = db.scalar(
        select(Notification)
        .where(Notification.id == item_id, Notification.recipient_id == actor.user.id)
        .with_for_update()
    )
    if row is None:
        raise missing("Notification")
    if row.read_at is not None:
        return {"updated": 0}
    row.read_at = datetime.now(UTC)
    db.commit()
    return {"updated": 1}


def run_record(run: Run) -> dict[str, Any]:
    return {
        "id": run.id,
        "status": run.status,
        "provider": run.execution_provider,
        "model": run.model,
        "error_code": run.error_code,
        "created_at": run.created_at,
        "finished_at": run.finished_at,
        "latency_ms": (
            round((run.finished_at - run.created_at).total_seconds() * 1000)
            if run.finished_at
            else None
        ),
        "input_tokens": run.input_tokens,
        "output_tokens": run.output_tokens,
    }


@router.get("/admin/metrics")
def metrics(db: AuthDB, _: Admin, window_days: Days = 30) -> dict[str, Any]:
    threshold = datetime.now(UTC) - timedelta(days=window_days)
    since = Run.created_at >= threshold
    status_counts = {
        status: count
        for status, count in db.execute(
            select(Run.status, func.count()).where(since).group_by(Run.status)
        )
    }
    latency, input_tokens, output_tokens, token_samples = db.execute(
        select(
            func.avg(func.extract("epoch", Run.finished_at - Run.created_at) * 1000),
            func.sum(Run.input_tokens),
            func.sum(Run.output_tokens),
            func.count(Run.input_tokens),
        ).where(since)
    ).one()
    tools = db.scalar(
        select(func.count(ToolCall.id)).join(Run, ToolCall.run_id == Run.id).where(since)
    )
    approval_counts = {
        status: count
        for status, count in db.execute(
            select(Approval.status, func.count())
            .join(Run, Approval.run_id == Run.id)
            .where(since)
            .group_by(Approval.status)
        )
    }
    return {
        "window_days": window_days,
        "runs": sum(status_counts.values()),
        "completed": status_counts.get("completed", 0),
        "failed": status_counts.get("failed", 0),
        "cancelled": status_counts.get("cancelled", 0),
        "active": status_counts.get("queued", 0) + status_counts.get("running", 0),
        "avg_latency_ms": round(float(latency)) if latency is not None else None,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "token_samples": token_samples,
        "tool_calls": tools or 0,
        "approval_counts": approval_counts,
        "status_counts": status_counts,
    }


@router.get("/admin/agent-runs")
def agent_runs(db: AuthDB, _: Admin, page: Page = 1, limit: Limit = 20) -> dict[str, Any]:
    rows, total = page_rows(db, select(Run).order_by(Run.created_at.desc(), Run.id), page, limit)
    return {
        "items": [run_record(row) for row in rows],
        "total": total,
        "page": page,
        "limit": limit,
    }


@router.get("/admin/agent-runs/{run_id}")
def agent_run(run_id: UUID, db: AuthDB, _: Admin) -> dict[str, Any]:
    run = db.get(Run, run_id)
    if run is None:
        raise missing("Run")
    tool_calls = db.scalars(
        select(ToolCall)
        .where(ToolCall.run_id == run_id)
        .order_by(ToolCall.created_at, ToolCall.id)
        .limit(50)
    )
    approval = db.scalar(select(Approval.status).where(Approval.run_id == run_id))
    return run_record(run) | {
        "tools": [
            {
                "id": row.id,
                "name": row.name,
                "status": row.status,
                "created_at": row.created_at,
                "latency_ms": row.latency_ms,
                "transport": row.transport,
            }
            for row in tool_calls
        ],
        "approval_status": approval,
        "provider_attempts": run.provider_attempts,
    }


@router.get("/admin/audit-logs")
def audit_logs(db: AuthDB, _: Admin, page: Page = 1, limit: Limit = 20) -> dict[str, Any]:
    logs, total = page_rows(
        db, select(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id), page, limit
    )
    return {
        "items": [
            {
                "id": log.id,
                "action": log.action,
                "entity_type": log.entity_type,
                "outcome": log.outcome,
                "request_id": log.request_id,
                "created_at": log.created_at,
            }
            for log in logs
        ],
        "total": total,
        "page": page,
        "limit": limit,
    }


@router.post("/admin/evaluations/run", dependencies=mutation)
def run_evaluations(db: AuthDB, actor: Admin, request: Request) -> dict[str, Any]:
    report = evaluate()
    outcome = "success" if report["passed"] == report["total"] else "partial"
    audit(db, request, "evaluation.run", outcome, actor_id=actor.user.id, entity_type="evaluation")
    db.commit()
    return report
