import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from operator import add
from typing import Annotated, Any, Protocol, TypedDict, cast
from uuid import UUID

from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.graph import END, START, StateGraph
from psycopg import Connection
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from app.core.settings import Settings
from app.modules.assistant.actions import read_tool
from app.modules.assistant.mcp_tools import invoke
from app.modules.assistant.provider import ProviderError
from app.modules.auth.models import Role, User
from app.modules.hospital.models import Bill, Patient, Ticket
from app.modules.policies.service import evidence_answer

PATTERNS = {
    "appointment": (
        r"\b(appointments?|booking|book|cancell?ing|reschedul\w*|slots?|schedule|doctors?)\b"
    ),
    "policy": (
        r"\b(polic(?:y|ies)|visiting|visitors?|opening hours|cancellation rules|"
        r"contact directory|hospital contacts?)\b"
    ),
    "document": (
        r"\b(documents?|discharge|summar(?:y|ies)|records?|pdf|follow[- ]up instructions)\b"
    ),
    "billing": r"\b(bills?|billing|invoices?|balance|paid|payment|charges|cost)\b",
    "support": r"\b(tickets?|support|escalat\w*|complaint|human help)\b",
}


def classify(message: str) -> list[str]:
    result = [intent for intent, pattern in PATTERNS.items() if re.search(pattern, message, re.I)]
    if "policy" in result and not re.search(
        r"\b(book|reschedule|cancel|schedule|available|availability|slots?|my)\b", message, re.I
    ):
        result = [intent for intent in result if intent != "appointment"]
    return result or ["unsupported"]


class TaskResult(TypedDict):
    name: str
    answer: str
    citations: list[dict[str, Any]]


class State(TypedDict, total=False):
    run_id: str
    actor_id: str
    intents: list[str]
    results: Annotated[list[TaskResult], add]


class Specialist(Protocol):
    def __call__(self, state: State) -> dict[str, Any]: ...


def result(
    name: str, answer: str = "", citations: list[dict[str, Any]] | None = None
) -> TaskResult:
    return {"name": name, "answer": answer, "citations": citations or []}


def patient_bills(db: Session, user: User) -> TaskResult:
    bills = db.scalars(
        select(Bill)
        .join(Patient, Patient.id == Bill.patient_id)
        .where(Patient.user_id == user.id)
        .order_by(Bill.created_at.desc())
        .limit(5)
    ).all()
    summary = "\n".join(
        f"{bill.bill_number}: {bill.currency} {bill.total:.2f} ({bill.status.replace('_', ' ')})."
        for bill in bills
    )
    return result("billing", summary or "There are no bills on your account.")


def patient_tickets(db: Session, user: User) -> TaskResult:
    tickets = db.scalars(
        select(Ticket)
        .join(Patient, Patient.id == Ticket.patient_id)
        .where(Patient.user_id == user.id)
        .order_by(Ticket.created_at.desc())
        .limit(5)
    ).all()
    summary = "\n".join(
        f"{ticket.subject} ({ticket.status.replace('_', ' ')})." for ticket in tickets
    )
    return result("support", summary or "There are no support tickets on your account.")


def patient_documents(db: Session, user: User) -> TaskResult:
    from app.modules.documents.assistant import published_documents

    items = published_documents(db, user)
    if not items:
        return result("document", "There are no clinician-published summaries on your account.")
    references = [
        {
            "document_id": str(item["id"]),
            "title": item["title"],
            "page": item["page"],
        }
        for item in items
    ]
    excerpts = [f"{item['title']} — {item['summary']}" for item in items]
    return result("document", "\n\n".join(excerpts)[:2200], references)


def coordinator(
    engine: Engine, settings: Settings, run_id: UUID, actor_id: UUID, query: str
) -> tuple[list[str], list[TaskResult]]:
    def route(state: State) -> dict[str, Any]:
        return {"intents": classify(query), "run_id": state["run_id"]}

    def specialist(name: str, operate: Callable[[Session, User], TaskResult]) -> Specialist:
        def execute(state: State) -> dict[str, Any]:
            with Session(engine) as db:
                user = db.get(User, UUID(state["actor_id"]))
                if user is None or user.role != Role.PATIENT or not user.active:
                    return {"results": [result(name, "Your session no longer has access.")]}
                return {"results": [operate(db, user)]}

        return execute

    def policy(_: Session, user: User) -> TaskResult:
        try:
            items: list[dict[str, Any]] = invoke(
                settings, user.id, run_id, "search_policies", {"query": query[:400]}
            )["items"][:3]
        except ProviderError:
            return result("policy", "Policy search is temporarily unavailable.")
        return result("policy", evidence_answer(items), items)

    def appointment(db: Session, user: User) -> TaskResult:
        if not re.search(r"\bmy appointments?\b", query, re.I):
            return result("appointment")
        items = read_tool(db, user, "get_my_appointments", {})
        answer = "\n".join(
            f"{item['doctor_name']} — {item['starts_at']:%d %b %Y, %H:%M UTC} ({item['status']})."
            for item in items
        )
        return result("appointment", answer or "There are no appointments on your account.")

    nodes = {
        "policy": policy,
        "appointment": appointment,
        "document": patient_documents,
        "billing": patient_bills,
        "support": patient_tickets,
    }
    builder: StateGraph[State, None, State, State] = StateGraph(State)
    builder.add_node("coordinator", route, input_schema=State)
    builder.add_edge(START, "coordinator")
    for name, operation in nodes.items():
        builder.add_node(name, specialist(name, operation), input_schema=State)
        builder.add_edge(name, END)
    builder.add_conditional_edges(
        "coordinator", lambda state: [name for name in state["intents"] if name in nodes] or [END]
    )
    with checkpointer(engine) as saver:
        compiled = builder.compile(checkpointer=saver)
        state = cast(
            "State",
            compiled.invoke(
                {"run_id": str(run_id), "actor_id": str(actor_id), "results": []},
                config={"configurable": {"thread_id": str(run_id)}, "recursion_limit": 12},
            ),
        )
    results = sorted(
        state.get("results", []), key=lambda item: state["intents"].index(item["name"])
    )
    return state["intents"], results


@contextmanager
def checkpointer(engine: Engine) -> Iterator[PostgresSaver]:
    proxy = engine.raw_connection()
    connection = cast("Connection[Any]", proxy.driver_connection)
    previous = connection.autocommit
    try:
        connection.autocommit = True
        yield PostgresSaver(connection)
    finally:
        connection.autocommit = previous
        proxy.close()
