from typing import Any, TypedDict
from uuid import UUID

from langgraph.checkpoint.postgres import PostgresSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt
from sqlalchemy import Engine

from app.modules.assistant.coordinator import checkpointer


class ApprovalState(TypedDict, total=False):
    approval_id: str
    result: str


def approval_node(state: ApprovalState) -> ApprovalState:
    decision: dict[str, Any] = interrupt({"approval_id": state["approval_id"]})
    if decision.get("approval_id") != state["approval_id"]:
        raise ValueError("The persisted approval does not match this decision.")
    return {"result": str(decision["status"])}


def graph(saver: PostgresSaver) -> Any:
    workflow: StateGraph[ApprovalState, None, ApprovalState, ApprovalState] = StateGraph(
        ApprovalState
    )
    workflow.add_node("wait_for_decision", approval_node)
    workflow.add_edge(START, "wait_for_decision")
    workflow.add_edge("wait_for_decision", END)
    return workflow.compile(checkpointer=saver)


def change_wait(engine: Engine, run_id: UUID, approval_id: UUID, status: str | None = None) -> None:
    config = {"configurable": {"thread_id": f"approval:{run_id}"}, "recursion_limit": 4}
    with checkpointer(engine) as saver:
        workflow = graph(saver)
        state = workflow.get_state(config)
        if not state.values:
            workflow.invoke({"approval_id": str(approval_id)}, config)
            state = workflow.get_state(config)
        if status is not None and state.next:
            workflow.invoke(
                Command(resume={"approval_id": str(approval_id), "status": status}), config
            )
