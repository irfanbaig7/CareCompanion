import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import pytest
from httpx import ASGITransport, AsyncClient

from app.core.settings import Settings, load_settings
from app.main import create_app


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@asynccontextmanager
async def api_client(settings: Settings) -> AsyncIterator[AsyncClient]:
    app = create_app(settings)
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as client,
    ):
        yield client


@pytest.mark.anyio
async def test_liveness_does_not_require_infrastructure() -> None:
    async with api_client(Settings(database_url=None, redis_url=None)) as client:
        response = await client.get("/health/live")

    assert response.status_code == 200
    assert response.json() == {"status": "alive"}


@pytest.mark.anyio
async def test_readiness_fails_without_dependencies() -> None:
    async with api_client(Settings(database_url=None, redis_url=None)) as client:
        response = await client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {
        "status": "unavailable",
        "checks": {"database": False, "redis": False},
    }


@pytest.mark.integration
@pytest.mark.anyio
@pytest.mark.skipif(
    os.environ.get("RUN_INTEGRATION") != "1", reason="Dedicated test services required"
)
async def test_readiness_with_migrated_postgres_and_redis() -> None:
    settings = load_settings()
    assert settings.app_env == "test"
    assert settings.database_url is not None
    assert settings.database_url.path == "/carecompanion_test"
    assert settings.redis_url is not None

    async with api_client(settings) as client:
        response = await client.get("/health/ready")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ready",
        "checks": {"database": True, "redis": True},
    }
