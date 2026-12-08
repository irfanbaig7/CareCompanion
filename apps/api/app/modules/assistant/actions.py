import json
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from hmac import compare_digest
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.modules.assistant.models import Approval
from app.modules.auth.errors import AuthError
from app.modules.auth.models import User
from app.modules.hospital.models import Appointment, Doctor, Slot
from app.modules.hospital.routes import appointment_view, doctor_view, slot_view
from app.modules.hospital.services import (
    appointment_scope,
    book,
    change_appointment,
    conflict,
    directory_scope,
    find_appointment,
    lock_bookable_slot,
    missing,
    slot_scope,
)


class ToolInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DoctorInput(ToolInput):
    doctor_id: UUID


class SlotInput(ToolInput):
    slot_id: UUID


class AppointmentInput(ToolInput):
    appointment_id: UUID


class RescheduleInput(SlotInput, AppointmentInput):
    pass


def read_tool(db: Session, user: User, name: str, args: dict[str, Any]) -> list[dict[str, Any]]:
    if name == "list_doctors":
        ToolInput.model_validate(args)
        return [doctor_view(db, row) for row in db.scalars(directory_scope().limit(8))]
    if name == "find_slots":
        doctor = DoctorInput.model_validate(args).doctor_id
        if db.scalar(directory_scope().where(Doctor.id == doctor)) is None:
            raise missing("Doctor")
        return [
            slot_view(row)
            for row in db.scalars(slot_scope(doctor).order_by(Slot.starts_at).limit(8))
        ]
    if name == "get_my_appointments":
        ToolInput.model_validate(args)
        results = []
        for row in db.scalars(
            appointment_scope(user).order_by(Appointment.created_at.desc()).limit(8)
        ):
            view = appointment_view(db, row)
            results.append(
                {key: view[key] for key in ("id", "doctor_name", "starts_at", "status", "version")}
            )
        return results
    raise AuthError(422, "unknown_tool", "That operation is not available to the assistant.")


def fingerprint(row: Approval) -> str:
    return sha256(
        json.dumps(
            [str(row.actor_id), str(row.run_id), row.action_type, row.payload],
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()


def open_approval(
    db: Session, user: User, run_id: UUID, name: str, args: dict[str, Any]
) -> Approval:
    payload: dict[str, Any] = {}
    slot_id = None
    if name == "propose_booking":
        action = "book"
        slot_id = SlotInput.model_validate(args).slot_id
    elif name in {"propose_reschedule", "propose_cancellation"}:
        action = "reschedule" if name == "propose_reschedule" else "cancel"
        if action == "reschedule":
            body = RescheduleInput.model_validate(args)
            item_id, slot_id = body.appointment_id, body.slot_id
        else:
            item_id = AppointmentInput.model_validate(args).appointment_id
        item = find_appointment(db, user, item_id)
        view = appointment_view(db, item)
        if item.status != "confirmed" or view["starts_at"] <= datetime.now(UTC):
            raise conflict("Only upcoming confirmed appointments can be changed.")
        payload.update(
            appointment_id=str(item.id),
            appointment_version=item.version,
            current_start=view["starts_at"].isoformat(),
            current_doctor=view["doctor_name"],
        )
    else:
        raise AuthError(422, "unknown_tool", "That appointment action is not available.")

    if slot_id is not None:
        slot = lock_bookable_slot(db, slot_id)
        payload.update(
            slot_id=str(slot.id),
            starts_at=slot.starts_at.isoformat(),
            ends_at=slot.ends_at.isoformat(),
            doctor_id=str(slot.doctor_id),
        )
        selected_doctor = db.get(Doctor, slot.doctor_id)
        assert selected_doctor is not None
        payload["doctor_name"] = doctor_view(db, selected_doctor)["display_name"]
    row = Approval(
        actor_id=user.id,
        run_id=run_id,
        action_type=action,
        payload=payload,
        expires_at=datetime.now(UTC) + timedelta(minutes=10),
    )
    row.payload_hash = fingerprint(row)
    db.add(row)
    return row


def execute_approval(db: Session, user: User, row: Approval) -> Appointment:
    if row.actor_id != user.id or not compare_digest(row.payload_hash, fingerprint(row)):
        raise conflict("The approval payload could not be verified.")
    payload = row.payload
    slot_id = UUID(payload["slot_id"]) if "slot_id" in payload else None
    if slot_id is not None:
        slot = lock_bookable_slot(db, slot_id)
        if (slot.starts_at.isoformat(), slot.ends_at.isoformat(), str(slot.doctor_id)) != (
            payload["starts_at"],
            payload["ends_at"],
            payload["doctor_id"],
        ):
            raise conflict("The slot changed. Request a new proposal.")
    key = f"approval:{row.id}"
    if row.action_type == "book":
        assert slot_id is not None
        return book(db, user, slot_id=slot_id, patient_id=None, reason=None, key=key)
    return change_appointment(
        db,
        user,
        item_id=UUID(payload["appointment_id"]),
        action=row.action_type,
        key=key,
        slot_id=slot_id,
        version=payload["appointment_version"],
    )
