from hashlib import sha256
from typing import Any
from uuid import UUID

from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.modules.auth.errors import AuthError
from app.modules.auth.models import Role, User
from app.modules.documents.models import DischargeSummary, Document
from app.modules.documents.storage import PrivateStorage
from app.modules.hospital.models import CareAssignment, Doctor, Patient
from app.modules.hospital.services import allowed, missing


def assigned_patients(actor: User) -> Select[Patient, User]:
    allowed(actor, Role.DOCTOR)
    return (
        select(Patient, User)
        .join(User, Patient.user_id == User.id)
        .join(CareAssignment, CareAssignment.patient_id == Patient.id)
        .join(Doctor, Doctor.id == CareAssignment.doctor_id)
        .where(
            Doctor.user_id == actor.id,
            Doctor.active.is_(True),
            User.active.is_(True),
            CareAssignment.active.is_(True),
        )
    )


def assigned_patient(db: Session, actor: User, patient_id: UUID) -> Patient:
    result = db.execute(
        assigned_patients(actor).where(Patient.id == patient_id).with_for_update(of=CareAssignment)
    ).one_or_none()
    if result is None:
        raise missing("Assigned patient")
    patient, _ = result
    return patient


def scoped_documents(actor: User) -> Select[Document]:
    allowed(actor, Role.DOCTOR, Role.PATIENT)
    if actor.role == Role.PATIENT:
        return (
            select(Document)
            .where(Document.status == "published")
            .join(Patient, Document.patient_id == Patient.id)
            .where(Patient.user_id == actor.id)
        )
    return select(Document).where(
        Document.patient_id.in_(assigned_patients(actor).with_only_columns(Patient.id))
    )


def find_document(db: Session, actor: User, document_id: UUID, *, lock: bool = False) -> Document:
    query = scoped_documents(actor).where(Document.id == document_id)
    document = db.scalar(query.with_for_update(of=Document) if lock else query)
    if document is None:
        raise missing("Document")
    return document


def verified_content(store: PrivateStorage, document: Document) -> bytes:
    data = store.get(document.storage_key, document.size_bytes)
    if len(data) != document.size_bytes or sha256(data).hexdigest() != document.content_hash:
        raise AuthError(503, "storage_integrity", "The stored PDF could not be verified.")
    return data


def summary_view(summary: DischargeSummary | None) -> dict[str, Any] | None:
    if summary is None:
        return None
    return {
        field: getattr(summary, field)
        for field in (
            "title",
            "discharge_date",
            "follow_up_date",
            "follow_up_at",
            "instructions",
            "department",
            "contact",
            "plain_language",
            "source_pages",
            "review_status",
            "review_updated_at",
            "published_at",
        )
    }


def document_view(document: Document, summary: DischargeSummary | None) -> dict[str, Any]:
    return {
        field: getattr(document, field)
        for field in (
            "id",
            "patient_id",
            "filename",
            "size_bytes",
            "status",
            "version",
            "page_count",
            "error_code",
            "created_at",
            "updated_at",
        )
    } | {"summary": summary_view(summary)}


def published_sources(
    db: Session, actor: User, *, limit: int = 5, document_id: UUID | None = None
) -> list[dict[str, Any]]:
    """Give patient chat only documents explicitly released to its owner."""
    allowed(actor, Role.PATIENT)
    query = scoped_documents(actor).order_by(Document.updated_at.desc(), Document.id)
    if document_id is not None:
        query = query.where(Document.id == document_id)
    return [
        document_view(row, db.get(DischargeSummary, row.id))
        for row in db.scalars(query.limit(max(1, min(limit, 5))))
    ]
