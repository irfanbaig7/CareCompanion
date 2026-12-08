from datetime import UTC, datetime, timedelta
from os import environ

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.settings import load_settings
from app.db.database import database_engine
from app.modules.auth.models import Role, User
from app.modules.auth.seed import demo_email
from app.modules.hospital.models import Department, Doctor, Slot


def seed_hospital(db: Session, cohort: str) -> Doctor:
    if not cohort or len(cohort) > 40 or not all(c.isalnum() or c == "-" for c in cohort):
        raise ValueError("Provide a valid synthetic demo cohort.")
    user = db.scalar(select(User).where(User.email == demo_email(Role.DOCTOR, cohort)))
    if user is None or user.role != Role.DOCTOR or not user.active:
        raise ValueError("Seed the synthetic accounts before the hospital directory.")
    name = f"General Medicine {cohort}"
    department = db.scalar(select(Department).where(Department.name == name))
    if department is None:
        department = Department(name=name, active=True)
        db.add(department)
        db.flush()
    doctor = db.scalar(select(Doctor).where(Doctor.user_id == user.id))
    if doctor is None:
        doctor = Doctor(
            user_id=user.id, department_id=department.id, specialty="General practice", active=True
        )
        db.add(doctor)
        db.flush()
    if db.scalar(select(Slot.id).where(Slot.doctor_id == doctor.id).limit(1)) is None:
        start = (datetime.now(UTC) + timedelta(days=2)).replace(minute=0, second=0, microsecond=0)
        for offset in range(4):
            when = start + timedelta(hours=offset)
            db.add(
                Slot(
                    doctor_id=doctor.id,
                    starts_at=when,
                    ends_at=when + timedelta(minutes=30),
                    active=True,
                )
            )
    return doctor


def main() -> None:
    settings = load_settings()
    cohort = environ.get("DEMO_SEED_COHORT", "")
    if settings.app_env != "test" or settings.database_url is None or not cohort:
        raise SystemExit(
            "The hospital fixture requires the isolated test database and a synthetic cohort."
        )
    engine = database_engine(str(settings.database_url))
    try:
        with Session(engine) as db, db.begin():
            seed_hospital(db, cohort)
    finally:
        engine.dispose()
    print("Verified a fictional department, doctor profile, and appointment slots.")


if __name__ == "__main__":
    main()
