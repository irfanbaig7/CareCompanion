from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import Engine, text
from sqlalchemy.exc import SQLAlchemyError

router = APIRouter(prefix="/health", tags=["Operations"])


class Liveness(BaseModel):
    status: Literal["alive"] = "alive"


class DependencyChecks(BaseModel):
    database: bool
    redis: bool


class Readiness(BaseModel):
    status: Literal["ready", "unavailable"]
    checks: DependencyChecks


def database_ready(engine: Engine | None) -> bool:
    if engine is None:
        return False

    try:
        with engine.begin() as connection:
            connection.execute(text("SET LOCAL statement_timeout = '2s'"))
            vector_installed = connection.scalar(
                text("SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')")
            )
            return vector_installed is True
    except SQLAlchemyError:
        return False


def redis_ready(redis: Redis | None) -> bool:
    if redis is None:
        return False

    try:
        return redis.ping() is True
    except RedisError:
        return False


@router.get("/live")
def live() -> Liveness:
    return Liveness()


@router.get("/ready", responses={503: {"model": Readiness}})
def ready(request: Request, response: Response) -> Readiness:
    checks = DependencyChecks(
        database=database_ready(request.app.state.database),
        redis=redis_ready(request.app.state.redis),
    )
    if not (checks.database and checks.redis):
        response.status_code = 503
        return Readiness(status="unavailable", checks=checks)

    return Readiness(status="ready", checks=checks)
