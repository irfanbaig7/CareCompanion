import asyncio
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import jwt
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from pydantic import BaseModel, Field, ValidationError

from app.core.settings import Settings
from app.modules.assistant.actions import (
    AppointmentInput,
    DoctorInput,
    RescheduleInput,
    SlotInput,
    TicketProposal,
    ToolInput,
)
from app.modules.assistant.provider import ProviderError

AUDIENCE = "carecompanion-private-mcp"
READ_TOOLS = {"list_doctors", "list_specialties", "find_slots", "get_my_appointments"}
READ_RECOVERY_ERRORS = {"mcp_timeout", "mcp_transport_failed"}


class PolicySearchInput(ToolInput):
    query: str = Field(min_length=1, max_length=400)


TOOLS: dict[str, type[BaseModel]] = {
    "list_doctors": ToolInput,
    "list_specialties": ToolInput,
    "find_slots": DoctorInput,
    "get_my_appointments": ToolInput,
    "search_policies": PolicySearchInput,
    "propose_booking": SlotInput,
    "propose_reschedule": RescheduleInput,
    "propose_cancellation": AppointmentInput,
    "propose_ticket": TicketProposal,
    "propose_escalation": TicketProposal,
}


def actor_token(settings: Settings, actor_id: UUID, run_id: UUID) -> str:
    if settings.jwt_secret is None:
        raise ProviderError("mcp_unavailable", "The private tools are unavailable.")
    now = datetime.now(UTC)
    return jwt.encode(
        {
            "iss": settings.jwt_issuer,
            "aud": AUDIENCE,
            "sub": str(actor_id),
            "run": str(run_id),
            "iat": now,
            "exp": now + timedelta(seconds=30),
        },
        settings.jwt_secret.get_secret_value(),
        algorithm="HS256",
    )


async def exchange(
    settings: Settings, token: str, name: str, arguments: dict[str, Any]
) -> dict[str, Any]:
    if settings.database_url is None or settings.jwt_secret is None:
        raise ProviderError("mcp_unavailable", "The private tools are unavailable.")
    environment = {
        "CARE_MCP_ACTOR_TOKEN": token,
        "APP_ENV": settings.app_env,
        "DATABASE_URL": str(settings.database_url),
        "JWT_SECRET": settings.jwt_secret.get_secret_value(),
        "JWT_ISSUER": settings.jwt_issuer,
        "AI_PROVIDER": settings.ai_provider,
        "POLICY_SIMILARITY_THRESHOLD": str(settings.policy_similarity_threshold),
    }
    if settings.gemini_api_key:
        environment["GEMINI_API_KEY"] = settings.gemini_api_key.get_secret_value()
    if "SSL_CERT_FILE" in os.environ:
        environment["SSL_CERT_FILE"] = os.environ["SSL_CERT_FILE"]
    command = StdioServerParameters(
        command=sys.executable,
        args=["-m", "app.modules.assistant.mcp_server"],
        env=environment,
        cwd=Path(__file__).resolve().parents[3],
    )
    outcome = None
    timed_out = False
    with open(os.devnull, "w", encoding="utf-8") as quiet:
        async with stdio_client(command, errlog=quiet) as (receive, send):
            async with ClientSession(receive, send) as client:
                try:
                    # Let the transport shut down independently of the RPC deadline.
                    async with asyncio.timeout(18):
                        await client.initialize()
                        discovered = {tool.name for tool in (await client.list_tools()).tools}
                        if name in discovered:
                            outcome = await client.call_tool(name, arguments)
                except TimeoutError:
                    timed_out = True
    if timed_out:
        raise TimeoutError
    if outcome is None:
        raise ProviderError("mcp_tool_denied", "This private tool is unavailable.")
    if outcome.isError or not isinstance(outcome.structuredContent, dict):
        raise ProviderError("mcp_tool_failed", "The hospital request could not complete.")
    return outcome.structuredContent


def invoke(
    settings: Settings, actor_id: UUID, run_id: UUID, name: str, arguments: dict[str, Any]
) -> dict[str, Any]:
    if name not in TOOLS:
        raise ProviderError("mcp_tool_denied", "This private tool is unavailable.")
    try:
        arguments = TOOLS[name].model_validate(arguments).model_dump(mode="json")
    except ValidationError:
        raise ProviderError("invalid_tool_data", "The tool parameters were invalid.") from None
    try:
        return asyncio.run(
            exchange(settings, actor_token(settings, actor_id, run_id), name, arguments)
        )
    except ProviderError:
        raise
    except TimeoutError:
        raise ProviderError(
            "mcp_timeout", "The hospital lookup took too long to complete."
        ) from None
    except Exception:
        raise ProviderError(
            "mcp_transport_failed", "The hospital tools are temporarily unavailable."
        ) from None
