import os
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from uuid import UUID

import jwt
from fastapi.encoders import jsonable_encoder
from mcp.server.fastmcp import FastMCP
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.settings import load_settings
from app.db.database import database_engine
from app.modules.assistant.actions import open_approval, read_tool
from app.modules.assistant.mcp_tools import AUDIENCE
from app.modules.assistant.models import Approval, Run
from app.modules.auth.models import Role, User
from app.modules.policies.service import search

server = FastMCP("CareCompanion private tools")


@contextmanager
def actor_session(*, mutation: bool = False) -> Iterator[tuple[Session, User, Run]]:
    config = load_settings()
    if config.database_url is None or config.jwt_secret is None:
        raise PermissionError("Private tool access denied.")
    try:
        claims = jwt.decode(
            os.environ.get("CARE_MCP_ACTOR_TOKEN", ""),
            config.jwt_secret.get_secret_value(),
            algorithms=["HS256"],
            audience=AUDIENCE,
            issuer=config.jwt_issuer,
            options={"require": ["sub", "run", "exp", "iat", "aud", "iss"]},
        )
        actor_id, run_id = UUID(claims["sub"]), UUID(claims["run"])
    except (jwt.InvalidTokenError, TypeError, ValueError, AttributeError) as error:
        raise PermissionError("Private tool access denied.") from error
    engine = database_engine(str(config.database_url))
    try:
        with Session(engine) as db, db.begin():
            user = db.get(User, actor_id)
            run = db.get(Run, run_id, with_for_update=mutation)
            if (
                user is None
                or not user.active
                or user.role != Role.PATIENT
                or run is None
                or run.actor_id != actor_id
                or run.status != "running"
            ):
                raise PermissionError("Private tool access denied.")
            yield db, user, run
    finally:
        engine.dispose()


def read(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    with actor_session() as (db, user, _):
        return {"items": jsonable_encoder(read_tool(db, user, name, arguments))}


def propose(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    with actor_session(mutation=True) as (db, user, run):
        proposal = db.scalar(select(Approval).where(Approval.run_id == run.id))
        if proposal is None:
            proposal = open_approval(db, user, run.id, name, arguments)
            db.flush()
        return {"proposal_id": str(proposal.id), "status": proposal.status}


@server.tool()
def list_doctors() -> dict[str, Any]:
    """List active doctors and their departments."""
    return read("list_doctors", {})


@server.tool()
def list_specialties() -> dict[str, Any]:
    """List every specialty with active doctors and the count for each specialty."""
    return read("list_specialties", {})


@server.tool()
def find_slots(doctor_id: UUID) -> dict[str, Any]:
    """List real available slots for an active doctor."""
    return read("find_slots", {"doctor_id": doctor_id})


@server.tool()
def get_my_appointments() -> dict[str, Any]:
    """List the authenticated patient's appointments."""
    return read("get_my_appointments", {})


@server.tool()
def search_policies(query: str) -> dict[str, Any]:
    """Find cited excerpts from currently published hospital policies."""
    if not 1 <= len(query) <= 400:
        raise ValueError("Enter a policy query up to 400 characters.")
    with actor_session() as (db, user, _):
        return {"items": jsonable_encoder(search(db, load_settings(), user.role, query))}


@server.tool()
def propose_booking(slot_id: UUID) -> dict[str, Any]:
    """Prepare an appointment proposal. The patient must confirm it separately."""
    return propose("propose_booking", {"slot_id": slot_id})


@server.tool()
def propose_reschedule(appointment_id: UUID, slot_id: UUID) -> dict[str, Any]:
    """Prepare a proposal to move the patient's appointment."""
    return propose("propose_reschedule", {"appointment_id": appointment_id, "slot_id": slot_id})


@server.tool()
def propose_cancellation(appointment_id: UUID) -> dict[str, Any]:
    """Prepare a proposal to cancel the patient's appointment."""
    return propose("propose_cancellation", {"appointment_id": appointment_id})


@server.tool()
def propose_ticket(subject: str, description: str) -> dict[str, Any]:
    """Prepare a support ticket for patient confirmation."""
    return propose("propose_ticket", {"subject": subject, "description": description})


@server.tool()
def propose_escalation(subject: str, description: str) -> dict[str, Any]:
    """Prepare an operational staff escalation for patient confirmation."""
    return propose("propose_escalation", {"subject": subject, "description": description})


if __name__ == "__main__":
    server.run(transport="stdio")
