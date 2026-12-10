from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import Select, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.modules.auth.dependencies import AuthDB, CurrentActor, audit, require_csrf
from app.modules.auth.errors import AuthError
from app.modules.auth.models import Role, User
from app.modules.auth.repository import create_user
from app.modules.auth.schemas import RegistrationInput
from app.modules.hospital.models import (
    Appointment,
    Bill,
    BillItem,
    CareAssignment,
    Department,
    Doctor,
    Patient,
    Slot,
    Ticket,
    TicketEvent,
)
from app.modules.hospital.services import (
    allowed,
    appointment_scope,
    book,
    change_appointment,
    conflict,
    directory_scope,
    find_appointment,
    missing,
    owned_doctor,
    owned_patient,
    page_rows,
    patient_scope,
    slot_scope,
)

router = APIRouter(prefix="/api/v1", tags=["Hospital operations"])
mutation = [Depends(require_csrf)]
RequestKey = Annotated[str, Header(alias="Idempotency-Key", min_length=8, max_length=89)]
ShortText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Paging(BaseModel):
    page: int = Field(1, ge=1, le=1000)
    limit: int = Field(20, ge=1, le=50)


Page = Annotated[Paging, Depends()]


class Profile(Input):
    date_of_birth: date | None = None
    contact: str | None = Field(default=None, max_length=32)


class DepartmentInput(Input):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    active: bool = True


class DoctorInput(Input):
    user_id: UUID
    department_id: UUID
    specialty: ShortText
    active: bool = True


class AssignmentInput(Input):
    patient_id: UUID
    doctor_id: UUID
    active: bool = True


class SlotInput(Input):
    starts_at: AwareDatetime
    ends_at: AwareDatetime


class BookingInput(Input):
    slot_id: UUID
    patient_id: UUID | None = None
    reason: str | None = Field(default=None, max_length=240)


class VersionInput(Input):
    version: int = Field(ge=1)


class RescheduleInput(VersionInput):
    slot_id: UUID


class BillLine(Input):
    description: ShortText
    quantity: int = Field(ge=1, le=1000)
    unit_amount: Decimal = Field(ge=0, max_digits=9, decimal_places=2)


class BillInput(Input):
    patient_id: UUID
    appointment_id: UUID | None = None
    items: list[BillLine] = Field(min_length=1, max_length=20)


class BillStatus(Input):
    status: Literal["unpaid", "partially_paid", "paid", "void"]


class TicketInput(Input):
    subject: ShortText
    description: Note
    category: Literal["appointment", "billing", "general"]
    patient_id: UUID | None = None


class TicketUpdate(Input):
    status: Literal["open", "in_progress", "resolved", "closed"] | None = None
    priority: Literal["normal", "high"] | None = None
    assigned_to: UUID | None = None


class TicketNote(Input):
    note: Note


def fields(model: object, *keys: str) -> dict[str, Any]:
    return {key: getattr(model, key) for key in keys}


def payload(items: list[dict[str, Any]], total: int, paging: Paging) -> dict[str, Any]:
    return {"items": items, "total": total, "page": paging.page, "limit": paging.limit}


def patient_view(db: Session, patient: Patient) -> dict[str, Any]:
    user = db.get(User, patient.user_id)
    assert user is not None
    return fields(patient, "id", "patient_number", "date_of_birth", "contact") | {
        "display_name": user.display_name,
        "email": user.email,
    }


def doctor_view(db: Session, doctor: Doctor) -> dict[str, Any]:
    user, department = db.get(User, doctor.user_id), db.get(Department, doctor.department_id)
    assert user is not None and department is not None
    return fields(doctor, "id", "department_id", "specialty", "active") | {
        "display_name": user.display_name,
        "department": department.name,
    }


def slot_view(slot: Slot) -> dict[str, Any]:
    return fields(slot, "id", "doctor_id", "starts_at", "ends_at", "active")


def appointment_view(db: Session, item: Appointment) -> dict[str, Any]:
    slot = db.get(Slot, item.slot_id)
    doctor = db.get(Doctor, item.doctor_id)
    patient = db.get(Patient, item.patient_id)
    assert slot is not None and doctor is not None and patient is not None
    return fields(
        item, "id", "patient_id", "doctor_id", "slot_id", "status", "version", "reason"
    ) | {
        "starts_at": slot.starts_at,
        "ends_at": slot.ends_at,
        "doctor_name": doctor_view(db, doctor)["display_name"],
        "patient_name": patient_view(db, patient)["display_name"],
    }


def commit(db: Session, request: Request, actor: CurrentActor, action: str, item_id: UUID) -> None:
    audit(
        db,
        request,
        action,
        "success",
        actor_id=actor.user.id,
        entity_type=action.partition(".")[0],
        entity_id=item_id,
    )
    db.commit()


@router.get("/patients/me")
def my_profile(db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    allowed(actor.user, Role.PATIENT)
    return patient_view(db, owned_patient(db, actor.user))


@router.patch("/patients/me", dependencies=mutation)
def update_profile(
    body: Profile, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.PATIENT)
    if body.date_of_birth and body.date_of_birth > datetime.now(UTC).date():
        raise AuthError(422, "invalid_date", "The birth date cannot be in the future.")
    patient = owned_patient(db, actor.user)
    for name, value in body.model_dump(exclude_unset=True).items():
        setattr(patient, name, value)
    commit(db, request, actor, "patient.profile_updated", patient.id)
    return patient_view(db, patient)


@router.get("/patients")
@router.get("/doctor/patients")
def patients(
    db: AuthDB, actor: CurrentActor, paging: Page, query: Annotated[str, Query(max_length=100)] = ""
) -> dict[str, Any]:
    allowed(actor.user, Role.STAFF, Role.DOCTOR)
    scope = patient_scope(actor.user)
    phrase = query.strip().lower()
    if phrase:
        scope = scope.where(
            or_(
                func.lower(User.display_name).contains(phrase, autoescape=True),
                func.lower(Patient.patient_number).contains(phrase, autoescape=True),
            )
        )
    rows, total = page_rows(
        db, scope.order_by(Patient.created_at.desc(), Patient.id), paging.page, paging.limit
    )
    return payload([patient_view(db, row) for row in rows], total, paging)


@router.get("/patients/{patient_id}")
def patient_details(patient_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    row = db.scalar(patient_scope(actor.user).where(Patient.id == patient_id))
    if row is None:
        raise missing("Patient")
    return patient_view(db, row)


@router.post("/patients", status_code=201, dependencies=mutation)
def register_patient(
    body: RegistrationInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.STAFF)
    user = create_user(
        db,
        email=body.email.casefold(),
        display_name=body.display_name,
        password=body.password.get_secret_value(),
        role=Role.PATIENT,
    )
    if user is None:
        raise conflict("An account already uses that email.")
    patient = owned_patient(db, user)
    commit(db, request, actor, "patient.registered", patient.id)
    return patient_view(db, patient)


@router.get("/departments")
def departments(db: AuthDB, actor: CurrentActor, paging: Page) -> dict[str, Any]:
    query = select(Department).order_by(Department.name)
    if actor.user.role != Role.ADMIN:
        query = query.where(Department.active.is_(True))
    rows, total = page_rows(db, query, paging.page, paging.limit)
    return payload([fields(row, "id", "name", "active") for row in rows], total, paging)


@router.post("/admin/departments", status_code=201, dependencies=mutation)
def create_department(
    body: DepartmentInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.ADMIN)
    row = db.scalars(
        insert(Department)
        .values(**body.model_dump())
        .on_conflict_do_nothing(index_elements=["name"])
        .returning(Department)
    ).one_or_none()
    if row is None:
        raise conflict("That department already exists.")
    commit(db, request, actor, "department.created", row.id)
    return fields(row, "id", "name", "active")


@router.patch("/admin/departments/{department_id}", dependencies=mutation)
def edit_department(
    department_id: UUID, body: DepartmentInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.ADMIN)
    row = db.get(Department, department_id, with_for_update=True)
    if row is None:
        raise missing("Department")
    duplicate = db.scalar(
        select(Department.id).where(Department.name == body.name, Department.id != row.id)
    )
    if duplicate:
        raise conflict("That department already exists.")
    row.name, row.active = body.name, body.active
    commit(db, request, actor, "department.updated", row.id)
    return fields(row, "id", "name", "active")


@router.get("/doctors")
def doctors(
    db: AuthDB, actor: CurrentActor, paging: Page, department_id: UUID | None = None
) -> dict[str, Any]:
    query = (
        select(Doctor).join(User) if actor.user.role == Role.ADMIN else directory_scope()
    ).order_by(User.display_name, Doctor.id)
    if department_id is not None:
        query = query.where(Doctor.department_id == department_id)
    rows, total = page_rows(db, query, paging.page, paging.limit)
    return payload([doctor_view(db, row) for row in rows], total, paging)


@router.get("/doctors/{doctor_id}")
def doctor_details(doctor_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    query = select(Doctor) if actor.user.role == Role.ADMIN else directory_scope()
    row = db.scalar(query.where(Doctor.id == doctor_id))
    if row is None:
        raise missing("Doctor")
    return doctor_view(db, row)


@router.get("/doctors/{doctor_id}/slots")
def available_slots(
    doctor_id: UUID, db: AuthDB, actor: CurrentActor, paging: Page
) -> dict[str, Any]:
    doctor_details(doctor_id, db, actor)
    rows, total = page_rows(
        db, slot_scope(doctor_id).order_by(Slot.starts_at), paging.page, paging.limit
    )
    return payload([slot_view(row) for row in rows], total, paging)


@router.get("/admin/users")
def accounts(db: AuthDB, actor: CurrentActor, paging: Page) -> dict[str, Any]:
    allowed(actor.user, Role.ADMIN)
    rows, total = page_rows(
        db,
        select(User).where(User.role.in_(("doctor", "staff", "admin"))).order_by(User.display_name),
        paging.page,
        paging.limit,
    )
    return payload(
        [fields(row, "id", "display_name", "role", "active") for row in rows], total, paging
    )


@router.get("/overview")
def overview(db: AuthDB, actor: CurrentActor) -> dict[str, int]:
    user = actor.user
    counts: dict[str, Select[Any]] = {
        "doctors": select(Doctor) if user.role == Role.ADMIN else directory_scope()
    }
    if user.role == Role.ADMIN:
        counts["administration"] = select(Department)
    else:
        counts["appointments"] = appointment_scope(user)
    if user.role in (Role.PATIENT, Role.STAFF):
        counts["billing"] = bill_scope(user)
        counts["support"] = ticket_scope(user)
    columns = [
        select(func.count()).select_from(scope.subquery()).scalar_subquery().label(name)
        for name, scope in counts.items()
    ]
    return {key: int(value) for key, value in db.execute(select(*columns)).mappings().one().items()}


@router.post("/admin/doctors", status_code=201, dependencies=mutation)
def create_doctor(
    body: DoctorInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.ADMIN)
    user, dept = db.get(User, body.user_id), db.get(Department, body.department_id)
    if (
        user is None
        or user.role != Role.DOCTOR
        or not user.active
        or dept is None
        or not dept.active
    ):
        raise missing("Active doctor account or department")
    row = db.scalars(
        insert(Doctor)
        .values(**body.model_dump())
        .on_conflict_do_nothing(index_elements=["user_id"])
        .returning(Doctor)
    ).one_or_none()
    if row is None:
        raise conflict("This doctor already has a directory profile.")
    commit(db, request, actor, "doctor.created", row.id)
    return doctor_view(db, row)


@router.patch("/admin/doctors/{doctor_id}", dependencies=mutation)
def edit_doctor(
    doctor_id: UUID, body: DoctorInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.ADMIN)
    row, dept = (
        db.get(Doctor, doctor_id, with_for_update=True),
        db.get(Department, body.department_id),
    )
    if row is None or row.user_id != body.user_id or dept is None or not dept.active:
        raise missing("Doctor or active department")
    row.department_id, row.specialty, row.active = body.department_id, body.specialty, body.active
    commit(db, request, actor, "doctor.updated", row.id)
    return doctor_view(db, row)


@router.post("/admin/care-assignments", dependencies=mutation)
def assign_patient(
    body: AssignmentInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.STAFF)
    if db.get(Patient, body.patient_id) is None or db.get(Doctor, body.doctor_id) is None:
        raise missing("Patient or doctor")
    statement = insert(CareAssignment).values(**body.model_dump(), created_by=actor.user.id)
    row = db.scalars(
        statement.on_conflict_do_update(
            index_elements=["patient_id", "doctor_id"], set_={"active": body.active}
        ).returning(CareAssignment)
    ).one()
    commit(db, request, actor, "care_assignment.updated", row.id)
    return fields(row, "id", "patient_id", "doctor_id", "active")


@router.get("/doctor/slots")
def own_slots(db: AuthDB, actor: CurrentActor, paging: Page) -> dict[str, Any]:
    allowed(actor.user, Role.DOCTOR)
    doctor = owned_doctor(db, actor.user)
    rows, total = page_rows(
        db,
        select(Slot)
        .where(Slot.doctor_id == doctor.id, Slot.ends_at > datetime.now(UTC))
        .order_by(Slot.starts_at),
        paging.page,
        paging.limit,
    )
    return payload([slot_view(row) for row in rows], total, paging)


def validate_slot(
    db: Session, doctor_id: UUID, body: SlotInput, ignore: UUID | None = None
) -> None:
    if body.starts_at <= datetime.now(UTC) or body.ends_at <= body.starts_at:
        raise AuthError(422, "invalid_interval", "Set a future start time and a later end time.")
    query = select(Slot.id).where(
        Slot.doctor_id == doctor_id,
        Slot.active.is_(True),
        Slot.starts_at < body.ends_at,
        Slot.ends_at > body.starts_at,
    )
    if ignore is not None:
        query = query.where(Slot.id != ignore)
    if db.scalar(query.limit(1)) is not None:
        raise conflict("This interval overlaps an existing slot.")


@router.post("/doctor/slots", status_code=201, dependencies=mutation)
def create_slot(
    body: SlotInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.DOCTOR)
    doctor = owned_doctor(db, actor.user, lock=True)
    validate_slot(db, doctor.id, body)
    row = Slot(doctor_id=doctor.id, **body.model_dump())
    db.add(row)
    db.flush()
    commit(db, request, actor, "slot.created", row.id)
    return slot_view(row)


def slot_to_edit(db: Session, actor: CurrentActor, slot_id: UUID) -> Slot:
    allowed(actor.user, Role.DOCTOR)
    doctor = owned_doctor(db, actor.user, lock=True)
    row = db.get(Slot, slot_id, with_for_update=True)
    if row is None or row.doctor_id != doctor.id or not row.active:
        raise missing("Slot")
    if row.starts_at <= datetime.now(UTC) or db.scalar(
        select(Appointment.id).where(
            Appointment.slot_id == slot_id, Appointment.status == "confirmed"
        )
    ):
        raise conflict("Only future, unbooked slots can be changed.")
    return row


@router.patch("/doctor/slots/{slot_id}", dependencies=mutation)
def edit_slot(
    slot_id: UUID, body: SlotInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    row = slot_to_edit(db, actor, slot_id)
    validate_slot(db, row.doctor_id, body, ignore=slot_id)
    row.starts_at, row.ends_at = body.starts_at, body.ends_at
    commit(db, request, actor, "slot.updated", row.id)
    return slot_view(row)


@router.delete("/doctor/slots/{slot_id}", dependencies=mutation)
def close_slot(slot_id: UUID, request: Request, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    row = slot_to_edit(db, actor, slot_id)
    row.active = False
    commit(db, request, actor, "slot.closed", row.id)
    return slot_view(row)


@router.get("/appointments")
def appointments(db: AuthDB, actor: CurrentActor, paging: Page) -> dict[str, Any]:
    rows, total = page_rows(
        db,
        appointment_scope(actor.user).join(Slot).order_by(Slot.starts_at.desc(), Appointment.id),
        paging.page,
        paging.limit,
    )
    return payload([appointment_view(db, row) for row in rows], total, paging)


@router.get("/appointments/{item_id}")
def appointment_details(item_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    return appointment_view(db, find_appointment(db, actor.user, item_id))


@router.post("/appointments", status_code=201, dependencies=mutation)
def create_appointment(
    body: BookingInput, key: RequestKey, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    row = book(db, actor.user, **body.model_dump(), key=f"manual:{key}")
    commit(db, request, actor, "appointment.booked", row.id)
    return appointment_view(db, row)


@router.post("/appointments/{item_id}/reschedule", dependencies=mutation)
def reschedule(
    item_id: UUID,
    body: RescheduleInput,
    key: RequestKey,
    request: Request,
    db: AuthDB,
    actor: CurrentActor,
) -> dict[str, Any]:
    row = change_appointment(
        db,
        actor.user,
        item_id=item_id,
        action="reschedule",
        key=f"manual:{key}",
        slot_id=body.slot_id,
        version=body.version,
    )
    commit(db, request, actor, "appointment.rescheduled", row.id)
    return appointment_view(db, row)


@router.post("/appointments/{item_id}/{action}", dependencies=mutation)
def transition(
    item_id: UUID,
    action: Literal["cancel", "complete", "no-show"],
    body: VersionInput,
    key: RequestKey,
    request: Request,
    db: AuthDB,
    actor: CurrentActor,
) -> dict[str, Any]:
    row = change_appointment(
        db, actor.user, item_id=item_id, action=action, key=f"manual:{key}", version=body.version
    )
    commit(db, request, actor, f"appointment.{action}", row.id)
    return appointment_view(db, row)


def bill_scope(user: User) -> Select[Bill]:
    allowed(user, Role.PATIENT, Role.STAFF)
    query = select(Bill)
    return (
        query.join(Patient).where(Patient.user_id == user.id)
        if user.role == Role.PATIENT
        else query
    )


def bill_view(db: Session, row: Bill) -> dict[str, Any]:
    items = db.scalars(
        select(BillItem)
        .where(BillItem.bill_id == row.id)
        .order_by(BillItem.created_at, BillItem.id)
    )
    return fields(
        row, "id", "patient_id", "appointment_id", "bill_number", "status", "currency"
    ) | {
        "total": str(row.total),
        "items": [
            fields(item, "id", "description", "quantity") | {"unit_amount": str(item.unit_amount)}
            for item in items
        ],
    }


@router.get("/bills")
def bills(db: AuthDB, actor: CurrentActor, paging: Page) -> dict[str, Any]:
    rows, total = page_rows(
        db,
        bill_scope(actor.user).order_by(Bill.created_at.desc(), Bill.id),
        paging.page,
        paging.limit,
    )
    return payload([bill_view(db, row) for row in rows], total, paging)


@router.get("/bills/{bill_id}")
def bill_details(bill_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    row = db.scalar(bill_scope(actor.user).where(Bill.id == bill_id))
    if row is None:
        raise missing("Bill")
    return bill_view(db, row)


@router.post("/bills", status_code=201, dependencies=mutation)
def create_bill(
    body: BillInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.STAFF)
    patient_details(body.patient_id, db, actor)
    if (
        body.appointment_id
        and find_appointment(db, actor.user, body.appointment_id).patient_id != body.patient_id
    ):
        raise missing("Patient appointment")
    bill_id = uuid4()
    row = Bill(
        id=bill_id,
        bill_number=f"B-{bill_id.hex}",
        patient_id=body.patient_id,
        appointment_id=body.appointment_id,
        total=sum((item.unit_amount * item.quantity for item in body.items), Decimal("0.00")),
    )
    db.add(row)
    db.flush()
    db.add_all(BillItem(bill_id=row.id, **item.model_dump()) for item in body.items)
    commit(db, request, actor, "bill.created", row.id)
    return bill_view(db, row)


@router.patch("/bills/{bill_id}/status", dependencies=mutation)
def update_bill(
    bill_id: UUID, body: BillStatus, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.STAFF)
    row = db.get(Bill, bill_id, with_for_update=True)
    if row is None:
        raise missing("Bill")
    if row.status == "void" and body.status != "void":
        raise conflict("A void bill cannot be reopened.")
    row.status = body.status
    commit(db, request, actor, "bill.status_updated", row.id)
    return bill_view(db, row)


def ticket_scope(user: User) -> Select[Ticket]:
    allowed(user, Role.PATIENT, Role.STAFF)
    query = select(Ticket)
    return (
        query.join(Patient).where(Patient.user_id == user.id)
        if user.role == Role.PATIENT
        else query
    )


def find_ticket(db: Session, user: User, ticket_id: UUID, *, lock: bool = False) -> Ticket:
    query = ticket_scope(user).where(Ticket.id == ticket_id)
    row = db.scalar(query.with_for_update(of=Ticket) if lock else query)
    if row is None:
        raise missing("Support ticket")
    return row


def ticket_view(row: Ticket) -> dict[str, Any]:
    return fields(
        row,
        "id",
        "patient_id",
        "assigned_to",
        "subject",
        "description",
        "category",
        "status",
        "priority",
        "created_at",
    )


@router.get("/tickets")
def tickets(db: AuthDB, actor: CurrentActor, paging: Page) -> dict[str, Any]:
    rows, total = page_rows(
        db,
        ticket_scope(actor.user).order_by(Ticket.created_at.desc(), Ticket.id),
        paging.page,
        paging.limit,
    )
    return payload([ticket_view(row) for row in rows], total, paging)


@router.post("/tickets", status_code=201, dependencies=mutation)
def create_ticket(
    body: TicketInput, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.PATIENT, Role.STAFF)
    values = body.model_dump(exclude={"patient_id"})
    if actor.user.role == Role.PATIENT:
        patient = owned_patient(db, actor.user)
        if body.patient_id and patient.id != body.patient_id:
            raise missing("Patient")
    else:
        selected = db.scalar(patient_scope(actor.user).where(Patient.id == body.patient_id))
        if selected is None:
            raise missing("Patient")
        patient = selected
    row = Ticket(patient_id=patient.id, created_by=actor.user.id, **values)
    db.add(row)
    db.flush()
    db.add(
        TicketEvent(
            ticket_id=row.id, actor_id=actor.user.id, event_type="opened", note="Ticket opened."
        )
    )
    commit(db, request, actor, "ticket.opened", row.id)
    return ticket_view(row)


@router.get("/tickets/{ticket_id}")
def ticket_details(ticket_id: UUID, db: AuthDB, actor: CurrentActor) -> dict[str, Any]:
    row = find_ticket(db, actor.user, ticket_id)
    events = db.scalars(
        select(TicketEvent)
        .where(TicketEvent.ticket_id == row.id)
        .order_by(TicketEvent.created_at, TicketEvent.id)
        .limit(100)
    )
    return ticket_view(row) | {
        "events": [fields(event, "id", "event_type", "note", "created_at") for event in events]
    }


@router.post("/tickets/{ticket_id}/events", status_code=201, dependencies=mutation)
def add_ticket_note(
    ticket_id: UUID, body: TicketNote, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    row = find_ticket(db, actor.user, ticket_id, lock=True)
    if row.status == "closed":
        raise conflict("The ticket is closed.")
    event = TicketEvent(
        ticket_id=row.id, actor_id=actor.user.id, event_type="reply", note=body.note
    )
    db.add(event)
    commit(db, request, actor, "ticket.replied", row.id)
    return fields(event, "id", "event_type", "note", "created_at")


@router.patch("/tickets/{ticket_id}", dependencies=mutation)
def update_ticket(
    ticket_id: UUID, body: TicketUpdate, request: Request, db: AuthDB, actor: CurrentActor
) -> dict[str, Any]:
    allowed(actor.user, Role.STAFF)
    row = find_ticket(db, actor.user, ticket_id, lock=True)
    if row.status == "closed":
        raise conflict("The ticket is closed.")
    transitions = {
        "open": {"in_progress", "resolved"},
        "in_progress": {"open", "resolved"},
        "resolved": {"in_progress", "closed"},
    }
    changes: list[str] = []
    if body.status and body.status != row.status:
        if body.status not in transitions[row.status]:
            raise conflict("That ticket status change is not allowed.")
        changes.append(f"Status changed to {body.status.replace('_', ' ')}.")
        row.status = body.status
    if body.priority and body.priority != row.priority:
        changes.append(f"Priority changed to {body.priority}.")
        row.priority = body.priority
    if "assigned_to" in body.model_fields_set and body.assigned_to != row.assigned_to:
        if body.assigned_to is not None:
            staff = db.get(User, body.assigned_to)
            if staff is None or staff.role != Role.STAFF or not staff.active:
                raise missing("Staff member")
        changes.append("Assignment changed.")
        row.assigned_to = body.assigned_to
    if changes:
        db.add(
            TicketEvent(
                ticket_id=row.id,
                actor_id=actor.user.id,
                event_type="updated",
                note=" ".join(changes),
            )
        )
        commit(db, request, actor, "ticket.updated", row.id)
    return ticket_view(row)
