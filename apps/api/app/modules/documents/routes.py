import re
from collections.abc import AsyncGenerator
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.modules.auth.dependencies import AuthDB, CurrentActor, audit, require_csrf
from app.modules.auth.errors import AuthError
from app.modules.auth.models import Role, User
from app.modules.documents.models import DischargeSummary, Document
from app.modules.documents.pdf import MAX_PDF_BYTES, PdfError, extract_pdf, inspect_pdf
from app.modules.documents.service import (
    assigned_patient,
    assigned_patients,
    document_view,
    find_document,
    scoped_documents,
    verified_content,
)
from app.modules.documents.storage import PrivateStorage
from app.modules.documents.summary import SummaryFields, extract_summary
from app.modules.hospital.models import Patient
from app.modules.hospital.services import allowed, conflict, page_rows
from app.modules.operations.jobs import schedule_follow_up

router = APIRouter(prefix="/api/v1/documents", tags=["Discharge documents"])
mutation = [Depends(require_csrf)]
Page = Annotated[int, Query(ge=1, le=1000)]
Limit = Annotated[int, Query(ge=1, le=25)]
MAX_BODY = MAX_PDF_BYTES + 32768


class Version(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=1)


class Review(SummaryFields):
    version: int = Field(ge=1)


class BodyTooLarge(MultiPartException):
    pass


async def bounded_chunks(request: Request) -> AsyncGenerator[bytes, None]:
    received = 0
    async for chunk in request.stream():
        received += len(chunk)
        if received > MAX_BODY:
            raise BodyTooLarge("Upload exceeded the size limit.")
        yield chunk


async def request_upload(request: Request) -> tuple[UUID, str, bytes]:
    if not request.headers.get("content-type", "").lower().startswith("multipart/form-data;"):
        raise AuthError(415, "upload_type", "Use multipart form data to upload a PDF.")
    try:
        length = int(request.headers.get("content-length", "0"))
    except ValueError:
        length = 0
    if length > MAX_BODY:
        raise AuthError(413, "pdf_size", "Upload a PDF no larger than 10 MB.")
    try:
        parser = MultiPartParser(
            request.headers, bounded_chunks(request), max_files=1, max_fields=2, max_part_size=1024
        )
        form: FormData = await parser.parse()
    except BodyTooLarge:
        raise AuthError(413, "pdf_size", "Upload a PDF no larger than 10 MB.") from None
    except (MultiPartException, ValueError):
        raise AuthError(422, "invalid_upload", "The upload form could not be read.") from None
    try:
        if form.get("synthetic_confirmed") not in ("true", "1", "on"):
            raise AuthError(422, "synthetic_required", "Confirm that the PDF is fictional.")
        patient_id = form.get("patient_id")
        file = form.get("file")
        if not isinstance(patient_id, str) or not isinstance(file, UploadFile):
            raise AuthError(422, "invalid_upload", "Choose an assigned patient and a PDF.")
        if file.content_type not in ("application/pdf", "application/octet-stream", None):
            raise AuthError(415, "upload_type", "Only PDFs are supported.")
        name = file.filename or ""
        if not 5 <= len(name) <= 160 or not re.fullmatch(r"[\w .()-]+\.pdf", name, re.I):
            raise AuthError(422, "invalid_filename", "Use a PDF filename without path characters.")
        return UUID(patient_id), name, await file.read(MAX_PDF_BYTES + 1)
    except ValueError:
        raise AuthError(422, "invalid_upload", "Choose a valid assigned patient.") from None
    finally:
        await form.close()


def mutate(db: Session, request: Request, user: User, row: Document, event: str) -> None:
    row.updated_at = datetime.now(UTC)
    audit(
        db, request, event, row.status, actor_id=user.id, entity_type="document", entity_id=row.id
    )
    db.commit()


def pdf_failure(error: PdfError) -> AuthError:
    status = {"pdf_size": 413, "pdf_busy": 429, "pdf_timeout": 422}.get(error.code, 422)
    return AuthError(status, error.code, str(error))


@router.get("")
def list_documents(
    request: Request,
    db: AuthDB,
    actor: CurrentActor,
    page: Page = 1,
    limit: Limit = 15,
    patient_id: UUID | None = None,
) -> dict[str, Any]:
    scope = scoped_documents(actor.user)
    if patient_id is not None:
        scope = scope.where(Document.patient_id == patient_id)
    rows, total = page_rows(
        db, scope.order_by(Document.updated_at.desc(), Document.id), page, limit
    )
    summaries = {
        item.document_id: item
        for item in db.scalars(
            select(DischargeSummary).where(
                DischargeSummary.document_id.in_([row.id for row in rows])
            )
        )
    }
    result = {
        "items": [document_view(row, summaries.get(row.id)) for row in rows],
        "total": total,
        "page": page,
        "limit": limit,
    }
    audit(db, request, "document.list", "success", actor_id=actor.user.id, entity_type="document")
    db.commit()
    return result


@router.get("/patients")
def list_assigned_patients(
    db: AuthDB,
    actor: CurrentActor,
    page: Page = 1,
    limit: Limit = 15,
) -> dict[str, Any]:
    query = assigned_patients(actor.user)
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = db.execute(
        query.order_by(User.display_name, Patient.id).offset((page - 1) * limit).limit(limit)
    )
    return {
        "items": [
            {
                "id": patient.id,
                "patient_number": patient.patient_number,
                "display_name": user.display_name,
            }
            for patient, user in rows
        ],
        "total": total,
        "page": page,
        "limit": limit,
    }


def store_document(
    request: Request,
    db: Session,
    user: User,
    patient_id: UUID,
    name: str,
    data: bytes,
) -> dict[str, Any]:
    assigned_patient(db, user, patient_id)
    try:
        pages = inspect_pdf(data)
    except PdfError as error:
        raise pdf_failure(error) from None
    digest = sha256(data).hexdigest()
    row = db.scalar(
        select(Document).where(Document.patient_id == patient_id, Document.content_hash == digest)
    )
    if row is not None:
        return document_view(row, db.get(DischargeSummary, row.id))
    row = Document(
        patient_id=patient_id,
        uploader_id=user.id,
        filename=name,
        storage_key=f"documents/{patient_id}/{digest}.pdf",
        mime_type="application/pdf",
        size_bytes=len(data),
        content_hash=digest,
        page_count=pages,
    )
    db.add(row)
    db.flush()
    PrivateStorage(request.app.state.settings).put(row.storage_key, data)
    mutate(db, request, user, row, "document.upload")
    return document_view(row, None)


@router.post(
    "",
    status_code=201,
    dependencies=mutation,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file", "patient_id", "synthetic_confirmed"],
                        "properties": {
                            "file": {"type": "string", "format": "binary"},
                            "patient_id": {"type": "string", "format": "uuid"},
                            "synthetic_confirmed": {"type": "boolean"},
                        },
                    }
                },
            },
        }
    },
)
async def upload_document(request: Request, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    allowed(actor.user, Role.DOCTOR)
    fields = await request_upload(request)
    return await run_in_threadpool(store_document, request, db, actor.user, *fields)


@router.get("/{document_id}")
def read_document(
    document_id: UUID,
    request: Request,
    db: AuthDB,
    actor: CurrentActor,
) -> dict[str, Any]:
    row = find_document(db, actor.user, document_id)
    result = document_view(row, db.get(DischargeSummary, row.id))
    audit(
        db,
        request,
        "document.read",
        "success",
        actor_id=actor.user.id,
        entity_type="document",
        entity_id=row.id,
    )
    db.commit()
    return result


@router.get("/{document_id}/download")
def download_document(
    document_id: UUID, request: Request, db: AuthDB, actor: CurrentActor
) -> Response:
    row = find_document(db, actor.user, document_id)
    data = verified_content(PrivateStorage(request.app.state.settings), row)
    audit(
        db,
        request,
        "document.download",
        "success",
        actor_id=actor.user.id,
        entity_type="document",
        entity_id=row.id,
    )
    db.commit()
    name = (
        row.filename.encode("ascii", errors="ignore").decode("ascii").lstrip(".") or "discharge.pdf"
    )
    return Response(
        data,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'inline; filename="{name}"',
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            "Cache-Control": "private, no-store",
        },
    )


def changeable(
    db: Session,
    actor: User,
    document_id: UUID,
    version: int,
) -> Document:
    allowed(actor, Role.DOCTOR)
    row = find_document(db, actor, document_id, lock=True)
    assigned_patient(db, actor, row.patient_id)
    if row.version != version:
        raise conflict("This document changed. Refresh it before trying again.")
    return row


@router.post("/{document_id}/extract", dependencies=mutation)
def extract_document(
    document_id: UUID,
    body: Version,
    request: Request,
    db: AuthDB,
    actor: CurrentActor,
) -> dict[str, Any]:
    row = changeable(db, actor.user, document_id, body.version)
    stale = row.status == "processing" and row.updated_at < datetime.now(UTC) - timedelta(minutes=2)
    if row.status not in ("uploaded", "failed") and not stale:
        raise conflict("This document is already being processed or reviewed.")
    storage = PrivateStorage(request.app.state.settings)
    work_version = row.version + 1
    row.status, row.version, row.error_code = "processing", work_version, None
    mutate(db, request, actor.user, row, "document.extract")
    draft, error_code = None, None
    try:
        draft = extract_summary(extract_pdf(verified_content(storage, row)))
    except (PdfError, AuthError) as error:
        error_code = error.code
    row = changeable(db, actor.user, document_id, work_version)
    summary = None
    row.version += 1
    if draft is None:
        row.status, row.error_code = "failed", error_code
    else:
        summary = DischargeSummary(document_id=row.id, **draft.model_dump())
        db.add(summary)
        row.status = "review_required"
    mutate(db, request, actor.user, row, "document.extract_result")
    return document_view(row, summary)


@router.patch("/{document_id}/summary", dependencies=mutation)
def save_review(
    document_id: UUID,
    body: Review,
    request: Request,
    db: AuthDB,
    actor: CurrentActor,
) -> dict[str, Any]:
    row = changeable(db, actor.user, document_id, body.version)
    if row.status not in ("review_required", "failed"):
        raise conflict("This document is unavailable for review.")
    if not body.source_pages or max(body.source_pages) > row.page_count:
        raise AuthError(422, "invalid_source", "Select at least one valid page in this PDF.")
    if not (body.title or body.plain_language or body.instructions):
        raise AuthError(422, "empty_review", "Record the clinician-reviewed content.")
    summary = db.get(DischargeSummary, row.id)
    if summary is None:
        summary = DischargeSummary(document_id=row.id)
        db.add(summary)
    for name, value in body.model_dump(exclude={"version"}).items():
        setattr(summary, name, value)
    summary.source_pages = sorted(set(body.source_pages))
    summary.review_status = "reviewed"
    summary.reviewer_id, summary.review_updated_at = actor.user.id, datetime.now(UTC)
    row.status, row.error_code = "review_required", None
    row.version += 1
    mutate(db, request, actor.user, row, "document.review")
    return document_view(row, summary)


@router.post("/{document_id}/publish", dependencies=mutation)
def publish_document(
    document_id: UUID,
    body: Version,
    request: Request,
    db: AuthDB,
    actor: CurrentActor,
) -> dict[str, Any]:
    row = changeable(db, actor.user, document_id, body.version)
    summary = db.get(DischargeSummary, row.id)
    if (
        row.status != "review_required"
        or summary is None
        or summary.review_status != "reviewed"
        or summary.reviewer_id != actor.user.id
    ):
        raise conflict("Save your clinician review before publishing this document.")
    patient = assigned_patient(db, actor.user, row.patient_id)
    summary.review_status, summary.published_at = "published", datetime.now(UTC)
    row.status = "published"
    row.version += 1
    schedule_follow_up(
        db, patient.user_id, row.id, summary.follow_up_at, follow_up_date=summary.follow_up_date
    )
    mutate(db, request, actor.user, row, "document.publish")
    return document_view(row, summary)
