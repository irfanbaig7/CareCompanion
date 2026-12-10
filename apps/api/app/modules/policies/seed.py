"""Index and publish synthetic policies on the isolated cloud test database."""

from datetime import UTC, datetime
from hashlib import sha256
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.settings import load_settings
from app.db.database import database_engine
from app.modules.auth.models import Role, User
from app.modules.policies.models import Policy
from app.modules.policies.service import ingest

POLICIES = {
    "Visiting hours": (
        "Visitors may come from 4:00 PM to 7:00 PM daily in this fictional hospital."
        " One visitor per patient may stay on the ward at a time."
    ),
    "Billing FAQ": (
        "Ask the billing desk for an itemized invoice. In the patient portal, visit Billing"
        " to find your invoice total and status."
    ),
    "Appointment cancellation": (
        "You can cancel an upcoming appointment in the patient portal before it starts."
        " Open the Appointments section to cancel or choose a new available time."
    ),
    "Discharge process": (
        "Once a clinician publishes your discharge summary, open Documents in your patient"
        " portal to read the reviewed summary and any documented follow-up date."
    ),
    "Hospital contact directory": (
        "Use Support tickets in the patient portal to reach the fictional reception,"
        " scheduling and billing desks. This demo does not monitor real emergencies."
    ),
}


def main() -> None:
    settings = load_settings()
    if (
        settings.app_env != "test"
        or settings.database_url is None
        or settings.gemini_api_key is None
    ):
        raise SystemExit("Use the isolated test database and a Free-tier Gemini key.")
    engine = database_engine(str(settings.database_url))
    try:
        with Session(engine) as db:
            admin_id = db.scalar(
                select(User.id)
                .where(
                    User.role == Role.ADMIN,
                    User.active.is_(True),
                    User.email.like("%@demo.carecompanion.example.com"),
                )
                .order_by(User.created_at)
                .limit(1)
            )
            if admin_id is None:
                raise SystemExit("Seed an authorized fictional admin account first.")

        for title, paragraph in POLICIES.items():
            with Session(engine) as db, db.begin():
                row = db.scalar(
                    select(Policy)
                    .where(
                        Policy.title == title,
                        Policy.version == "fictional-v1",
                        Policy.audience == "all",
                    )
                    .with_for_update()
                )
                if row is not None and row.status in ("published", "archived"):
                    continue
                now = datetime.now(UTC)
                content = f"# {title}\n\n{paragraph}".encode()
                if row is None:
                    row = Policy(
                        title=title,
                        version="fictional-v1",
                        audience="all",
                        filename=title.lower().replace(" ", "-") + ".md",
                        source=content,
                        checksum=sha256(content).hexdigest(),
                        effective_at=now,
                    )
                    db.add(row)
                row.status, row.indexed_at = "indexing", now
                db.flush()
                row_id: UUID = row.id
            ingest(engine, settings, row_id, now)
            with Session(engine) as db, db.begin():
                row = db.get(Policy, row_id, with_for_update=True)
                if row is None or row.status != "ready":
                    raise SystemExit(
                        f"Indexing failed for {title}: {row.error_code if row else 'missing'}."
                    )
                published = db.scalar(
                    select(Policy.id).where(
                        Policy.title == title,
                        Policy.audience == "all",
                        Policy.status == "published",
                    )
                )
                if not published:
                    row.status, row.published_at, row.published_by = "published", now, admin_id
        print(f"Indexed and verified {len(POLICIES)} fictional policies.")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
