from datetime import date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import Date, DateTime, ForeignKey, Numeric, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.database import Base


class Identified:
    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=uuid4)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Patient(Identified, Base):
    __tablename__ = "patients"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True)
    patient_number: Mapped[str] = mapped_column(String(40), unique=True)
    date_of_birth: Mapped[date | None] = mapped_column(Date)
    contact: Mapped[str | None] = mapped_column(String(32))


class Department(Identified, Base):
    __tablename__ = "departments"
    name: Mapped[str] = mapped_column(String(100), unique=True)
    active: Mapped[bool] = mapped_column(default=True)


class Doctor(Identified, Base):
    __tablename__ = "doctors"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), unique=True)
    department_id: Mapped[UUID] = mapped_column(ForeignKey("departments.id"))
    specialty: Mapped[str] = mapped_column(String(120))
    active: Mapped[bool] = mapped_column(default=True)


class CareAssignment(Identified, Base):
    __tablename__ = "care_assignments"
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("patients.id"))
    doctor_id: Mapped[UUID] = mapped_column(ForeignKey("doctors.id"))
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    active: Mapped[bool] = mapped_column(default=True)


class Slot(Identified, Base):
    __tablename__ = "availability_slots"
    doctor_id: Mapped[UUID] = mapped_column(ForeignKey("doctors.id"))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    active: Mapped[bool] = mapped_column(default=True)


class Appointment(Identified, Base):
    __tablename__ = "appointments"
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("patients.id"))
    doctor_id: Mapped[UUID] = mapped_column(ForeignKey("doctors.id"))
    slot_id: Mapped[UUID] = mapped_column(ForeignKey("availability_slots.id"))
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(16), default="confirmed")
    reason: Mapped[str | None] = mapped_column(String(240))
    version: Mapped[int] = mapped_column(default=1)


class AppointmentEvent(Identified, Base):
    __tablename__ = "appointment_events"
    appointment_id: Mapped[UUID] = mapped_column(ForeignKey("appointments.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    old_status: Mapped[str | None] = mapped_column(String(16))
    new_status: Mapped[str] = mapped_column(String(16))
    old_slot_id: Mapped[UUID | None] = mapped_column(ForeignKey("availability_slots.id"))
    new_slot_id: Mapped[UUID] = mapped_column(ForeignKey("availability_slots.id"))


class AppointmentOperation(Base):
    __tablename__ = "appointment_operations"
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    key: Mapped[str] = mapped_column(String(96), primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String(64))
    appointment_id: Mapped[UUID | None] = mapped_column(ForeignKey("appointments.id"))


class Bill(Identified, Base):
    __tablename__ = "bills"
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("patients.id"))
    appointment_id: Mapped[UUID | None] = mapped_column(ForeignKey("appointments.id"))
    bill_number: Mapped[str] = mapped_column(String(40), unique=True)
    status: Mapped[str] = mapped_column(String(20), default="unpaid")
    total: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    currency: Mapped[str] = mapped_column(String(3), default="INR")


class BillItem(Identified, Base):
    __tablename__ = "bill_items"
    bill_id: Mapped[UUID] = mapped_column(ForeignKey("bills.id"))
    description: Mapped[str] = mapped_column(String(180))
    quantity: Mapped[int]
    unit_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))


class Ticket(Identified, Base):
    __tablename__ = "tickets"
    patient_id: Mapped[UUID] = mapped_column(ForeignKey("patients.id"))
    created_by: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    assigned_to: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    category: Mapped[str] = mapped_column(String(32))
    priority: Mapped[str] = mapped_column(String(16), default="normal")
    status: Mapped[str] = mapped_column(String(16), default="open")
    subject: Mapped[str] = mapped_column(String(150))
    description: Mapped[str] = mapped_column(Text)


class TicketEvent(Identified, Base):
    __tablename__ = "ticket_events"
    ticket_id: Mapped[UUID] = mapped_column(ForeignKey("tickets.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    event_type: Mapped[str] = mapped_column(String(32))
    note: Mapped[str] = mapped_column(Text)
