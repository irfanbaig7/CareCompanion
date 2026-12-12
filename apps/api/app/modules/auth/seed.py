import json
import re
from hashlib import sha256
from os import environ
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.settings import load_settings
from app.db.database import database_engine
from app.modules.auth.models import AuditLog, Role, User
from app.modules.auth.repository import create_user
from app.modules.auth.schemas import DEMO_DOMAIN, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH
from app.modules.auth.security import correct_password


def demo_email(role: Role, cohort: str | None = None) -> str:
    local_part = f"{role.value}-{cohort}" if cohort else role.value
    return f"{local_part}@{DEMO_DOMAIN}"


def demo_doctor_name(email: str) -> str:
    given_names = ("Meera", "Ananya", "Nisha", "Riya", "Arjun", "Karan", "Ishaan", "Neel")
    surnames = ("Patel", "Rao", "Iyer", "Shah", "Sen", "Nair", "Kapoor", "Mehta")
    name_key = sha256(email.encode()).digest()
    return (
        f"Dr. {given_names[name_key[0] % len(given_names)]} {surnames[name_key[1] % len(surnames)]}"
    )


def seed_demo_accounts(
    db: Session, passwords: dict[Role, str], cohort: str | None = None
) -> dict[Role, User]:
    if cohort and not re.fullmatch(r"[a-z0-9-]{1,40}", cohort):
        raise ValueError("The demo cohort must have 1–40 lowercase letters, digits or hyphens.")
    if set(passwords) != set(Role) or len(set(passwords.values())) != len(Role):
        raise ValueError("Provide a different password for each of the four roles.")
    if any(
        not MIN_PASSWORD_LENGTH <= len(password) <= MAX_PASSWORD_LENGTH
        for password in passwords.values()
    ):
        raise ValueError("Demo passwords must be 12–128 characters long.")

    users: dict[Role, User] = {}
    request_id = uuid4()
    for role, password in passwords.items():
        email = demo_email(role, cohort)
        user = db.scalars(select(User).where(User.email == email)).one_or_none()
        if user is None:
            user = create_user(
                db,
                email=email,
                display_name=demo_doctor_name(email)
                if role == Role.DOCTOR
                else f"Demo {role.value.title()}",
                password=password,
                role=role,
            )
            if user is None:
                raise ValueError("A demo account was created concurrently. Rerun the seed.")
            db.add(
                AuditLog(
                    action="auth.seed_demo",
                    entity_type="user",
                    entity_id=user.id,
                    outcome="success",
                    request_id=request_id,
                )
            )
        elif (
            user.role != role
            or not user.active
            or not correct_password(password, user.password_hash)
        ):
            raise ValueError("An existing demo account differs from the requested credentials.")
        users[role] = user
    return users


def main() -> None:
    settings = load_settings()
    if settings.app_env not in {"test", "demo"} or settings.database_url is None:
        raise SystemExit("Set APP_ENV to test or demo with its scoped DATABASE_URL before seeding.")
    cohort = environ.get("DEMO_SEED_COHORT")
    if settings.app_env == "test" and not cohort:
        raise SystemExit("Set DEMO_SEED_COHORT to isolate test accounts.")

    try:
        entries = json.loads(environ.get("DEMO_SEED_PASSWORDS", ""))
        if not isinstance(entries, dict) or any(
            not isinstance(value, str) for value in entries.values()
        ):
            raise ValueError
        passwords = {Role(key): value for key, value in entries.items()}
    except (TypeError, ValueError):
        raise SystemExit(
            "Set DEMO_SEED_PASSWORDS to a JSON object with one password per role."
        ) from None

    engine = database_engine(str(settings.database_url))
    try:
        with Session(engine) as db, db.begin():
            seed_demo_accounts(db, passwords, cohort)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    finally:
        engine.dispose()
    print("Verified all four synthetic demo accounts.")


if __name__ == "__main__":
    main()
