import re
from datetime import datetime, time, timedelta
from typing import Any, Literal

from sqlalchemy.orm import Session, aliased

from app.modules.auth.models import User
from app.modules.hospital.models import Appointment, Doctor, Slot
from app.modules.hospital.services import appointment_scope
from app.modules.operations.jobs import HOSPITAL_TIMEZONE

type AppointmentLookup = Literal["recent", "today", "tomorrow", "upcoming", "next"]

APPOINTMENT_LIST = re.compile(
    r"(?:(?:please )?(?:show(?: me)?|list|check|tell me|can you show me|do i have|have i got"
    r"|what (?:are|is)|which are) )?"
    r"(?:(?:all|any|an|the) )?(?:my )?(?:(next|upcoming|future) )?"
    r"appointments?(?: (?:on |for )?(today|tomorrow))?(?: please)?"
)
NEXT_APPOINTMENT = re.compile(r"(?:when|what time) is (?:my|the) next appointment")
APPOINTMENT_PREPARATION = re.compile(
    r"(?:(?:ok(?:ay)?|also|and)[,.]? )?(?:"
    r"(?:what should i bring|how (?:should|do) i prepare) (?:to|for)"
    r"|(?:are there )?any (?:pre[ -]?)?requ(?:irement|ment)s? for"
    r"|any prerequisites? for"
    r") (?:my |the |a |an )?(?:check[ -]?up|appointment|visit)(?: please)?"
)
LOOKUP_TITLES: dict[AppointmentLookup, str] = {
    "recent": "Your recent appointments",
    "today": "Your appointments today",
    "tomorrow": "Your appointments tomorrow",
    "upcoming": "Your upcoming appointments",
    "next": "Your next appointment",
}
EMPTY_RESULTS: dict[AppointmentLookup, str] = {
    "recent": "There are no appointments on your account.",
    "today": "You have no scheduled appointments today (IST).",
    "tomorrow": "You have no scheduled appointments tomorrow (IST).",
    "upcoming": "You have no upcoming confirmed appointments.",
    "next": "You have no upcoming confirmed appointments.",
}


def appointment_lookup(query: str) -> AppointmentLookup | None:
    """Only route standalone appointment questions without actions or extra instructions."""
    sentence = " ".join(query.strip().rstrip("?.!").lower().split())
    if NEXT_APPOINTMENT.fullmatch(sentence):
        return "next"
    match = APPOINTMENT_LIST.fullmatch(sentence)
    if match is None:
        return None
    period, day = match.groups()
    if period and day:
        return None
    if day == "today":
        return "today"
    if day == "tomorrow":
        return "tomorrow"
    if period == "next":
        return "next"
    if period in {"upcoming", "future"}:
        return "upcoming"
    return "recent"


def appointment_preparation(query: str) -> str | None:
    sentence = " ".join(query.strip().rstrip("?.!").lower().split())
    if APPOINTMENT_PREPARATION.fullmatch(sentence):
        return (
            "Preparation depends on your visit. Contact the clinic or open a support ticket "
            "to confirm what to bring and whether you need to do anything before your appointment."
        )
    return None


def appointment_records(
    db: Session, user: User, lookup: AppointmentLookup = "recent", *, limit: int = 8
) -> list[dict[str, Any]]:
    doctor = aliased(Doctor)
    query = (
        appointment_scope(user)
        .with_only_columns(
            Appointment.id,
            User.display_name.label("doctor_name"),
            Slot.starts_at,
            Appointment.status,
            Appointment.version,
        )
        .join(Slot, Slot.id == Appointment.slot_id)
        .join(doctor, doctor.id == Appointment.doctor_id)
        .join(User, User.id == doctor.user_id)
    )
    if lookup == "recent":
        query = query.order_by(Appointment.created_at.desc(), Appointment.id)
    else:
        now = datetime.now(HOSPITAL_TIMEZONE)
        if lookup in {"today", "tomorrow"}:
            day = now.date() + timedelta(days=lookup == "tomorrow")
            start = datetime.combine(day, time.min, HOSPITAL_TIMEZONE)
            query = query.where(
                Slot.starts_at >= start,
                Slot.starts_at < start + timedelta(days=1),
                Appointment.status.in_(("confirmed", "completed")),
            )
        else:
            query = query.where(Slot.starts_at >= now, Appointment.status == "confirmed")
        query = query.order_by(Slot.starts_at, Appointment.id)
    return [dict(row) for row in db.execute(query.limit(limit)).mappings()]


def appointment_reply(lookup: AppointmentLookup, records: list[dict[str, Any]]) -> str:
    if not records:
        return EMPTY_RESULTS[lookup]
    rows = [f"{LOOKUP_TITLES[lookup]} (IST)", ""]
    for record in records[:8]:
        starts_at = record["starts_at"].astimezone(HOSPITAL_TIMEZONE)
        status = record["status"].replace("_", " ")
        rows.append(f"{record['doctor_name']} · {starts_at:%d %b %Y, %H:%M} · {status}")
    if len(records) > 8:
        rows.extend(("", "Open Appointments to see the full list."))
    return "\n".join(rows)
