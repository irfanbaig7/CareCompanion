from collections.abc import AsyncIterator
from contextlib import ExitStack, asynccontextmanager

from fastapi import FastAPI
from redis import Redis
from redis.backoff import NoBackoff
from redis.retry import Retry

from app.core.settings import Settings, load_settings
from app.db.database import database_engine
from app.health import router as health_router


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
            yield

    app = FastAPI(title="CareCompanion API", version="0.1.0", lifespan=lifespan)
    app.include_router(health_router)
    return app


app = create_app()
