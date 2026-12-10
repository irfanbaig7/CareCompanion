from datetime import date, datetime
from uuid import UUID

from sqlalchemy import Date, DateTime, ForeignKey, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.database import Base
from app.modules.hospital.models import Identified


class Document(Identified, Base):
    __tablename__ = "documents"
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("patients.id"))
    uploader_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    filename: Mapped[str] = mapped_column(String(160))
    storage_key: Mapped[str] = mapped_column(String(160), unique=True)
    mime_type: Mapped[str] = mapped_column(String(64))
    size_bytes: Mapped[int]
    content_hash: Mapped[str] = mapped_column(String(64))
    page_count: Mapped[int]
    status: Mapped[str] = mapped_column(String(20), default="uploaded")
    error_code: Mapped[str | None] = mapped_column(String(40))
    version: Mapped[int] = mapped_column(default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DischargeSummary(Base):
    __tablename__ = "discharge_summaries"
    document_id: Mapped[UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), primary_key=True
    )
    title: Mapped[str | None] = mapped_column(String(200))
    discharge_date: Mapped[date | None] = mapped_column(Date)
    follow_up_date: Mapped[date | None] = mapped_column(Date)
    follow_up_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    instructions: Mapped[list[str]] = mapped_column(JSONB, default=list)
    department: Mapped[str | None] = mapped_column(String(160))
    contact: Mapped[str | None] = mapped_column(String(180))
    plain_language: Mapped[str | None] = mapped_column(Text)
    source_pages: Mapped[list[int]] = mapped_column(JSONB, default=list)
    review_status: Mapped[str] = mapped_column(String(16), default="draft")
    reviewer_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    review_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
