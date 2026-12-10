from collections.abc import AsyncIterator
from contextlib import ExitStack, asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from redis import Redis
from redis.backoff import NoBackoff
from redis.retry import Retry
from starlette.middleware.base import RequestResponseEndpoint

from app.core.settings import Settings, load_settings
from app.db.database import database_engine
from app.health import router as health_router
from app.modules.assistant.routes import router as assistant_router
from app.modules.auth.errors import AuthError
from app.modules.auth.routes import router as auth_router
from app.modules.documents.routes import router as documents_router
from app.modules.hospital.routes import router as hospital_router
from app.modules.operations.routes import router as operations_router
from app.modules.policies.routes import router as policies_router


def create_app(settings: Settings | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        config = settings if settings is not None else load_settings()

        with ExitStack() as resources:
            database = None
            if config.database_url is not None:
                database = database_engine(str(config.database_url))
                resources.callback(database.dispose)

            redis = None
            if config.redis_url is not None:
                redis = Redis.from_url(
                    str(config.redis_url),
                    socket_connect_timeout=2,
                    socket_timeout=2,
                    ssl_cert_reqs="required",
                    ssl_check_hostname=True,
                    retry=Retry(NoBackoff(), 0),
                )
                resources.callback(redis.close)

            app.state.database = database
            app.state.redis = redis
            app.state.settings = config
            yield

    app = FastAPI(title="CareCompanion API", version="0.1.0", lifespan=lifespan)

    @app.middleware("http")
    async def request_metadata(request: Request, call_next: RequestResponseEndpoint) -> Response:
        request.state.request_id = uuid4()
        response = await call_next(request)
        response.headers["X-Request-ID"] = str(request.state.request_id)
        if request.url.path.startswith("/api/v1/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(AuthError)
    async def auth_error(request: Request, error: AuthError) -> JSONResponse:
        return JSONResponse(
            {
                "code": error.code,
                "message": error.message,
                "request_id": str(request.state.request_id),
            },
            status_code=error.status_code,
            headers=error.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, error: RequestValidationError) -> JSONResponse:
        return JSONResponse(
            {
                "code": "invalid_request",
                "message": "Check the submitted fields and try again.",
                "request_id": str(request.state.request_id),
                "details": [
                    {"field": item["loc"], "type": item["type"]} for item in error.errors()
                ],
            },
            status_code=422,
        )

    app.include_router(health_router)
    app.include_router(auth_router)
    app.include_router(hospital_router)
    app.include_router(documents_router)
    app.include_router(operations_router)
    app.include_router(policies_router)
    app.include_router(assistant_router)
    return app


app = create_app()
