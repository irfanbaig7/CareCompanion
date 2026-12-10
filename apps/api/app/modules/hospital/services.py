import json
from datetime import UTC, datetime
from hashlib import sha256
from typing import Any
from uuid import UUID

from sqlalchemy import Select, exists, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.modules.auth.errors import AuthError
from app.modules.auth.models import Role, User
from app.modules.hospital.models import (
    Appointment,
    AppointmentEvent,
    AppointmentOperation,
    CareAssignment,
    Department,
    Doctor,
    Patient,
    Slot,
)
from app.modules.operations.jobs import schedule_appointment


def allowed(user: User, *roles: Role) -> None:
    if user.role not in roles:
        raise AuthError(403, "forbidden", "Your role cannot use this operation.")


def missing(noun: str) -> AuthError:
    return AuthError(404, "not_found", f"{noun} was not found.")


def conflict(message: str) -> AuthError:
    return AuthError(409, "conflict", message)


def owned_patient(db: Session, user: User) -> Patient:
    patient = db.scalar(select(Patient).where(Patient.user_id == user.id))
    if patient is None:
        raise missing("Patient profile")
    return patient


def owned_doctor(db: Session, user: User, *, lock: bool = False) -> Doctor:
    query = select(Doctor).where(Doctor.user_id == user.id, Doctor.active.is_(True))
    doctor = db.scalar(query.with_for_update() if lock else query)
    if doctor is None:
        raise missing("Doctor profile")
    return doctor


def patient_scope(user: User) -> Select[Patient]:
    query = select(Patient).join(User, User.id == Patient.user_id).where(User.active.is_(True))
    if user.role == Role.PATIENT:
        return query.where(Patient.user_id == user.id)
    if user.role == Role.DOCTOR:
        return query.where(
            exists(
                select(Doctor.id)
                .where(
                    Doctor.user_id == user.id,
                    Doctor.active.is_(True),
                    exists(
                        select(CareAssignment.id)
                        .where(
                            CareAssignment.patient_id == Patient.id,
                            CareAssignment.doctor_id == Doctor.id,
                            CareAssignment.active.is_(True),
                        )
                        .correlate(Patient, Doctor)
                    )
                    | exists(
                        select(Appointment.id)
                        .where(
                            Appointment.patient_id == Patient.id,
                            Appointment.doctor_id == Doctor.id,
                            Appointment.status.in_(("confirmed", "completed")),
                        )
                        .correlate(Patient, Doctor)
                    ),
                )
                .correlate(Patient)
            )
        )
    allowed(user, Role.STAFF)
    return query


def appointment_scope(user: User) -> Select[Appointment]:
    query = select(Appointment)
    if user.role == Role.PATIENT:
        return query.join(Patient, Patient.id == Appointment.patient_id).where(
            Patient.user_id == user.id
        )
    if user.role == Role.DOCTOR:
        return query.join(Doctor, Doctor.id == Appointment.doctor_id).where(
            Doctor.user_id == user.id
        )
    allowed(user, Role.STAFF)
    return query


def page_rows[T](db: Session, query: Select[T], page: int, limit: int) -> tuple[list[T], int]:
    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery())) or 0
    return list(db.scalars(query.limit(limit).offset((page - 1) * limit))), total


def slot_scope(doctor_id: UUID) -> Select[Slot]:
    return select(Slot).where(
        Slot.doctor_id == doctor_id,
        Slot.active.is_(True),
        Slot.starts_at > datetime.now(UTC),
        ~exists(
            select(Appointment.id).where(
                Appointment.slot_id == Slot.id, Appointment.status == "confirmed"
            )
        ),
    )


def directory_scope() -> Select[Doctor]:
    return (
        select(Doctor)
        .join(Department)
        .join(User, User.id == Doctor.user_id)
        .where(
            Doctor.active.is_(True),
            Department.active.is_(True),
            User.active.is_(True),
        )
    )


def lock_bookable_slot(db: Session, slot_id: UUID) -> Slot:
    slot = db.scalar(select(Slot).where(Slot.id == slot_id).with_for_update())
    if (
        slot is None
        or not slot.active
        or slot.starts_at <= datetime.now(UTC)
        or db.scalar(directory_scope().where(Doctor.id == slot.doctor_id)) is None
        or db.scalar(
            select(Appointment.id).where(
                Appointment.slot_id == slot_id, Appointment.status == "confirmed"
            )
        )
        is not None
    ):
        raise conflict("That slot is no longer available.")
    return slot


def booking_patient(db: Session, user: User, patient_id: UUID | None) -> Patient:
    allowed(user, Role.PATIENT, Role.STAFF)
    if user.role == Role.PATIENT:
        patient = owned_patient(db, user)
        if patient_id is not None and patient.id != patient_id:
            raise missing("Patient")
        return patient
    selected = db.scalars(patient_scope(user).where(Patient.id == patient_id)).one_or_none()
    if selected is None:
        raise missing("Active patient")
    return selected


def begin_operation(
    db: Session, user: User, key: str, payload: dict[str, Any]
) -> AppointmentOperation:
    fingerprint = sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
    db.execute(
        insert(AppointmentOperation)
        .values(actor_id=user.id, key=key, fingerprint=fingerprint)
        .on_conflict_do_nothing(index_elements=["actor_id", "key"])
    )
    operation = db.get(AppointmentOperation, (user.id, key), with_for_update=True)
    assert operation is not None
    if operation.fingerprint != fingerprint:
        raise conflict("This request key was already used with different details.")
    return operation


def find_appointment(db: Session, user: User, item_id: UUID, *, lock: bool = False) -> Appointment:
    query = appointment_scope(user).where(Appointment.id == item_id)
    item = db.scalar(query.with_for_update(of=Appointment) if lock else query)
    if item is None:
        raise missing("Appointment")
    return item


def record_change(
    db: Session,
    user: User,
    item: Appointment,
    old_status: str | None = None,
    old_slot: UUID | None = None,
) -> None:
    db.add(
        AppointmentEvent(
            appointment_id=item.id,
            actor_id=user.id,
            old_status=old_status,
            new_status=item.status,
            old_slot_id=old_slot,
            new_slot_id=item.slot_id,
        )
    )


def book(
    db: Session, user: User, *, slot_id: UUID, patient_id: UUID | None, reason: str | None, key: str
) -> Appointment:
    patient = booking_patient(db, user, patient_id)
    operation = begin_operation(
        db, user, key, {"action": "book", "slot": slot_id, "patient": patient.id, "reason": reason}
    )
    if operation.appointment_id is not None:
        return find_appointment(db, user, operation.appointment_id)
    slot = lock_bookable_slot(db, slot_id)
    item = Appointment(
        patient_id=patient.id,
        doctor_id=slot.doctor_id,
        slot_id=slot.id,
        created_by=user.id,
        reason=reason,
    )
    db.add(item)
    db.flush()
    operation.appointment_id = item.id
    record_change(db, user, item)
    schedule_appointment(db, patient.user_id, item.id, slot.starts_at)
    return item


def change_appointment(
    db: Session,
    user: User,
    *,
    item_id: UUID,
    action: str,
    key: str,
    slot_id: UUID | None = None,
    version: int | None = None,
) -> Appointment:
    if action in ("cancel", "reschedule"):
        allowed(user, Role.PATIENT, Role.STAFF)
    else:
        allowed(user, Role.DOCTOR, Role.STAFF)
    operation = begin_operation(
        db, user, key, {"action": action, "id": item_id, "slot": slot_id, "version": version}
    )
    if operation.appointment_id is not None:
        return find_appointment(db, user, operation.appointment_id)
    item = find_appointment(db, user, item_id, lock=True)
    if item.status != "confirmed" or (version is not None and item.version != version):
        raise conflict("The appointment changed. Refresh and try again.")
    previous_slot = db.get(Slot, item.slot_id)
    assert previous_slot is not None
    if action in ("cancel", "reschedule") and previous_slot.starts_at <= datetime.now(UTC):
        raise conflict("This appointment has already started.")
    if action in ("complete", "no-show") and previous_slot.starts_at > datetime.now(UTC):
        raise conflict("This appointment has not started.")
    old_slot = item.slot_id
    next_reminder = None
    if action == "reschedule":
        if slot_id is None:
            raise conflict("Choose a replacement slot.")
        slot = lock_bookable_slot(db, slot_id)
        item.slot_id, item.doctor_id = slot.id, slot.doctor_id
        next_reminder = slot.starts_at
    else:
        item.status = {"cancel": "cancelled", "complete": "completed", "no-show": "no_show"}[action]
    item.version += 1
    operation.appointment_id = item.id
    record_change(db, user, item, "confirmed", old_slot)
    patient = db.get(Patient, item.patient_id)
    assert patient is not None
    schedule_appointment(db, patient.user_id, item.id, next_reminder)
    db.flush()
    return item
