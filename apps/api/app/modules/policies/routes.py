import base64
import binascii
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from sqlalchemy import Engine, Select, select, text, update
from sqlalchemy.exc import IntegrityError

from app.core.settings import Settings
from app.modules.auth.dependencies import AuthDB, CurrentActor, audit, require_csrf
from app.modules.auth.errors import AuthError, unavailable
from app.modules.auth.models import Role
from app.modules.hospital.services import allowed, conflict, missing, page_rows
from app.modules.policies.models import Policy
from app.modules.policies.service import MAX_CHUNKS, MAX_SOURCE, audience, ingest, validate_filename

router = APIRouter(prefix="/api/v1", tags=["Hospital policies"])
mutation = [Depends(require_csrf)]
Page = Annotated[int, Query(ge=1, le=1000)]
Limit = Annotated[int, Query(ge=1, le=50)]


class Upload(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=3, max_length=160, pattern=r"^[^\x00-\x1f]+$")
    version: str = Field(min_length=1, max_length=32, pattern=r"^[a-zA-Z0-9._-]+$")
    filename: str = Field(min_length=1, max_length=180)
    content_base64: str = Field(min_length=4, max_length=((MAX_SOURCE + 2) // 3) * 4)
    audience: Literal["all", "patient", "staff"] = "all"
    effective_at: AwareDatetime | None = None


def view(item: Policy) -> dict[str, Any]:
    return {
        field: getattr(item, field)
        for field in (
            "id",
            "title",
            "version",
            "filename",
            "audience",
            "status",
            "effective_at",
            "published_at",
            "chunk_count",
            "error_code",
            "created_at",
        )
    }


def admin_policy(db: AuthDB, actor: CurrentActor, item_id: UUID, *, lock: bool = False) -> Policy:
    allowed(actor.user, Role.ADMIN)
    item = db.get(Policy, item_id, with_for_update=lock)
    if item is None:
        raise missing("Policy")
    return item


def sources(db: AuthDB, item_id: UUID, chunk: UUID | None = None) -> list[dict[str, Any]]:
    base = """SELECT id, content AS text, page, section FROM document_chunks
              WHERE policy_id = :id"""
    where = " AND id = :chunk" if chunk else ""
    rows = db.execute(
        text(base + where + " ORDER BY chunk_index LIMIT :limit"),
        {"id": item_id, "chunk": chunk, "limit": MAX_CHUNKS},
    ).mappings()
    return [dict(row) for row in rows]


def list_policies(db: AuthDB, query: Select[Policy], page: int, limit: int) -> dict[str, Any]:
    items, total = page_rows(db, query.order_by(Policy.created_at.desc(), Policy.id), page, limit)
    return {"items": [view(item) for item in items], "total": total, "page": page, "limit": limit}


@router.get("/policies")
def get_policies(
    db: AuthDB, actor: CurrentActor, page: Page = 1, limit: Limit = 25
) -> dict[str, Any]:
    return list_policies(
        db,
        select(Policy).where(
            Policy.status == "published",
            Policy.effective_at <= datetime.now(UTC),
            Policy.audience.in_(("all", audience(actor.user.role))),
        ),
        page,
        limit,
    )


@router.get("/policies/{item_id}")
def policy_detail(
    item_id: UUID, db: AuthDB, actor: CurrentActor, chunk: UUID | None = None
) -> dict[str, Any]:
    item = db.get(Policy, item_id)
    if (
        item is None
        or item.published_at is None
        or item.effective_at > datetime.now(UTC)
        or item.audience not in ("all", audience(actor.user.role))
    ):
        raise missing("Policy")
    rows = sources(db, item.id, chunk)
    if chunk:
        if not rows:
            raise missing("Policy source")
        return view(item) | {"source": rows[0]}
    return view(item) | {"sources": rows}


@router.get("/admin/policies")
def admin_policies(
    db: AuthDB, actor: CurrentActor, page: Page = 1, limit: Limit = 25
) -> dict[str, Any]:
    allowed(actor.user, Role.ADMIN)
    return list_policies(db, select(Policy), page, limit)


@router.post("/admin/policies", status_code=201, dependencies=mutation)
def upload_policy(
    body: Upload, db: AuthDB, actor: CurrentActor, request: Request
) -> dict[str, Any]:
    allowed(actor.user, Role.ADMIN)
    validate_filename(body.filename)
    try:
        payload = base64.b64decode(body.content_base64, validate=True)
    except binascii.Error:
        raise AuthError(422, "invalid_policy", "The policy file is invalid.") from None
    if not payload or len(payload) > MAX_SOURCE:
        raise AuthError(422, "invalid_policy", "Upload a nonempty policy of up to 2 MB.")
    if body.filename.lower().endswith(".pdf") and not payload.startswith(b"%PDF-"):
        raise AuthError(422, "invalid_policy", "This file does not have a PDF header.")
    item = Policy(
        title=body.title,
        version=body.version,
        audience=body.audience,
        filename=body.filename,
        source=payload,
        checksum=sha256(payload).hexdigest(),
        effective_at=body.effective_at or datetime.now(UTC),
    )
    db.add(item)
    try:
        db.flush()
    except IntegrityError:
        raise conflict("This policy version already exists.") from None
    record(db, request, actor, item, "uploaded")
    return view(item)


def record(db: AuthDB, request: Request, actor: CurrentActor, item: Policy, event: str) -> None:
    audit(
        db,
        request,
        f"policy.{event}",
        "success",
        actor_id=actor.user.id,
        entity_type="policy",
        entity_id=item.id,
    )
    db.commit()


@router.get("/admin/policies/{item_id}/status")
def policy_status(item_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    item = admin_policy(db, actor, item_id)
    return view(item) | {"sources": sources(db, item.id)}


@router.post("/admin/policies/{item_id}/ingest", status_code=202, dependencies=mutation)
def index_policy(
    item_id: UUID, db: AuthDB, actor: CurrentActor, request: Request, tasks: BackgroundTasks
) -> dict[str, Any]:
    item = admin_policy(db, actor, item_id, lock=True)
    if item.status in ("ready", "published"):
        return view(item)
    started = datetime.now(UTC)
    if (
        item.status == "indexing"
        and item.indexed_at
        and item.indexed_at > started - timedelta(minutes=8)
    ):
        return view(item)
    if item.status == "archived":
        raise conflict("Create a new version to update an archived policy.")
    config: Settings = request.app.state.settings
    engine: Engine | None = request.app.state.database
    if engine is None or config.gemini_api_key is None:
        raise unavailable()
    item.status, item.indexed_at, item.error_code = "indexing", started, None
    record(db, request, actor, item, "index_requested")
    tasks.add_task(ingest, engine, config, item.id, started)
    return view(item)


@router.post("/admin/policies/{item_id}/publish", dependencies=mutation)
def publish_policy(
    item_id: UUID, db: AuthDB, actor: CurrentActor, request: Request
) -> dict[str, Any]:
    item = admin_policy(db, actor, item_id, lock=True)
    if item.status == "published":
        return view(item)
    now = datetime.now(UTC)
    if item.status != "ready" or item.chunk_count < 1 or item.effective_at > now:
        raise conflict("Publish after indexing succeeds and the effective date arrives.")
    db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"policy:{item.audience}:{item.title}"},
    )
    db.execute(
        update(Policy)
        .where(
            Policy.title == item.title,
            Policy.audience == item.audience,
            Policy.status == "published",
        )
        .values(status="archived"),
    )
    item.status, item.published_at, item.published_by = "published", now, actor.user.id
    record(db, request, actor, item, "published")
    return view(item)


@router.post("/admin/policies/{item_id}/archive", dependencies=mutation)
def archive_policy(
    item_id: UUID, db: AuthDB, actor: CurrentActor, request: Request
) -> dict[str, Any]:
    item = admin_policy(db, actor, item_id, lock=True)
    if item.status != "archived":
        item.status = "archived"
        record(db, request, actor, item, "archived")
    return view(item)
