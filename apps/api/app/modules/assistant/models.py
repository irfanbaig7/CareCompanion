from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, String, Text, Uuid, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.database import Base
from app.modules.hospital.models import Identified

APPOINTMENT_LOOKUP_MODEL = "appointment_lookup"
APPOINTMENT_PREPARATION_MODEL = "appointment_preparation"


class Conversation(Identified, Base):
    __tablename__ = "conversations"
    owner_user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(100))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Run(Identified, Base):
    __tablename__ = "agent_runs"
    conversation_id: Mapped[UUID] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE")
    )
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    status: Mapped[str] = mapped_column(String(16), default="queued")
    provider: Mapped[str] = mapped_column(String(16))
    model: Mapped[str] = mapped_column(String(60))
    label: Mapped[str] = mapped_column(String(100), default="Preparing the request")
    error_code: Mapped[str | None] = mapped_column(String(40))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    input_tokens: Mapped[int | None]
    output_tokens: Mapped[int | None]
    provider_attempts: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)

    @property
    def execution_provider(self) -> str:
        if self.model == APPOINTMENT_LOOKUP_MODEL:
            return "database"
        if self.model == APPOINTMENT_PREPARATION_MODEL:
            return "local"
        return self.provider


class Message(Identified, Base):
    __tablename__ = "messages"
    conversation_id: Mapped[UUID] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE")
    )
    run_id: Mapped[UUID] = mapped_column(ForeignKey("agent_runs.id", ondelete="CASCADE"))
    role: Mapped[str] = mapped_column(String(12))
    content: Mapped[str] = mapped_column(Text)
    citations: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)


class ToolCall(Identified, Base):
    __tablename__ = "tool_calls"
    run_id: Mapped[UUID] = mapped_column(ForeignKey("agent_runs.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(16))
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    transport: Mapped[str] = mapped_column(String(16), default="local")
    latency_ms: Mapped[int | None]


class Approval(Identified, Base):
    __tablename__ = "approvals"
    run_id: Mapped[UUID] = mapped_column(
        ForeignKey("agent_runs.id", ondelete="CASCADE"), unique=True
    )
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    action_type: Mapped[str] = mapped_column(String(20))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    payload_hash: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), default="pending")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(default=1)
    appointment_id: Mapped[UUID | None] = mapped_column(Uuid)
    ticket_id: Mapped[UUID | None] = mapped_column(ForeignKey("tickets.id"))
