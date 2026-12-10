from datetime import UTC, date, datetime, time, timedelta, timezone
from uuid import UUID, uuid4

from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.modules.operations.models import Notification, ReminderJob

MAX_ATTEMPTS = 3
MAX_BATCH = 12
HOSPITAL_TIMEZONE = timezone(timedelta(hours=5, minutes=30))
REMINDERS = {
    "appointment_reminder": (
        timedelta(hours=1),
        "You have an upcoming appointment. Check the appointment page for details.",
    ),
    "follow_up_reminder": (
        timedelta(days=1),
        "A clinician-reviewed follow-up is approaching. Review your published summary.",
    ),
}


def _schedule(
    db: Session, kind: str, recipient_id: UUID, target_id: UUID, due_at: datetime | None
) -> None:
    key = f"{kind}:{target_id}"
    if due_at is None:
        db.execute(
            update(ReminderJob)
            .where(ReminderJob.dedupe_key == key)
            .values(status="cancelled", lease_until=None, lease_token=None)
        )
    else:
        if due_at.tzinfo is None:
            raise ValueError("A reminder requires a timezone-aware deadline.")
        lead, _ = REMINDERS[kind]
        schedule = {
            "due_at": due_at,
            "run_after": due_at - lead,
            "attempts": 0,
            "status": "pending",
            "lease_until": None,
            "lease_token": None,
        }
        db.execute(
            insert(ReminderJob)
            .values(
                recipient_id=recipient_id,
                target_id=target_id,
                kind=kind,
                dedupe_key=key,
                **schedule,
            )
            .on_conflict_do_update(index_elements=[ReminderJob.dedupe_key], set_=schedule)
        )
    db.execute(delete(Notification).where(Notification.dedupe_key == key))


def schedule_appointment(
    db: Session, recipient_id: UUID, appointment_id: UUID, starts_at: datetime | None
) -> None:
    _schedule(db, "appointment_reminder", recipient_id, appointment_id, starts_at)


def schedule_follow_up(
    db: Session,
    recipient_id: UUID,
    document_id: UUID,
    follow_up_at: datetime | None,
    *,
    follow_up_date: date | None = None,
) -> None:
    if follow_up_at is None and follow_up_date is not None:
        # Keep a date-only reminder eligible through the hospital's local day.
        follow_up_at = datetime.combine(follow_up_date, time.max, HOSPITAL_TIMEZONE)
    _schedule(db, "follow_up_reminder", recipient_id, document_id, follow_up_at)


def _claim(db: Session, recipient_id: UUID, now: datetime) -> list[tuple[UUID, UUID]]:
    leases = []
    eligible = or_(
        and_(ReminderJob.status == "pending", ReminderJob.run_after <= now),
        and_(ReminderJob.status == "running", ReminderJob.lease_until <= now),
    )
    jobs = db.scalars(
        select(ReminderJob)
        .where(ReminderJob.recipient_id == recipient_id, eligible)
        .order_by(ReminderJob.run_after, ReminderJob.id)
        .limit(MAX_BATCH)
        .with_for_update(skip_locked=True)
    )
    for job in jobs:
        if job.due_at <= now or job.attempts >= MAX_ATTEMPTS:
            job.status = "cancelled" if job.due_at <= now else "failed"
            job.lease_until = job.lease_token = None
            continue
        token = uuid4()
        job.status = "running"
        job.attempts += 1
        job.lease_token = token
        job.lease_until = now + timedelta(seconds=90)
        leases.append((job.id, token))
    db.commit()
    return leases


def _deliver(db: Session, job: ReminderJob, now: datetime) -> None:
    if job.due_at <= now:
        job.status = "cancelled"
        return
    _, message = REMINDERS[job.kind]
    db.execute(
        insert(Notification)
        .values(
            recipient_id=job.recipient_id,
            target_id=job.target_id,
            kind=job.kind,
            message=message,
            dedupe_key=job.dedupe_key,
            due_at=job.due_at,
        )
        .on_conflict_do_nothing(index_elements=[Notification.dedupe_key])
    )
    job.status = "done"


def deliver_due(db: Session, recipient_id: UUID) -> None:
    """Process a bounded personal batch when the notification inbox is opened."""
    leases = _claim(db, recipient_id, datetime.now(UTC))
    if not leases:
        return
    now = datetime.now(UTC)
    for job_id, token in leases:
        job = db.scalar(
            select(ReminderJob)
            .where(
                ReminderJob.id == job_id,
                ReminderJob.recipient_id == recipient_id,
                ReminderJob.status == "running",
                ReminderJob.lease_token == token,
            )
            .with_for_update()
        )
        if job is None:
            continue
        try:
            with db.begin_nested():
                _deliver(db, job, now)
        except SQLAlchemyError:
            job.status = "failed" if job.attempts >= MAX_ATTEMPTS else "pending"
            job.run_after = now + timedelta(minutes=2**job.attempts)
        job.lease_until = job.lease_token = None
    db.commit()
