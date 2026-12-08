from types import SimpleNamespace

import pytest
from pydantic import PostgresDsn, RedisDsn, ValidationError

from app.core.settings import Settings
from app.db.database import database_engine


@pytest.mark.parametrize(
    "redis_url", ["redis://cache.example.com", "rediss://cache.example.com?ssl_cert_reqs=none"]
)
def test_redis_settings_reject_unverified_connections(redis_url: str) -> None:
    with pytest.raises(ValidationError, match="must use rediss:// without SSL overrides"):
        Settings(database_url=None, redis_url=RedisDsn(redis_url))


def test_test_environment_rejects_demo_database() -> None:
    with pytest.raises(ValidationError, match="must target /carecompanion_test"):
        Settings(
            app_env="test",
            database_url=PostgresDsn("postgresql://database.example.com/carecompanion"),
            redis_url=None,
        )


@pytest.mark.parametrize("ca_file", ["/etc/ssl/certs/ca-certificates.crt", None])
def test_postgres_connection_requires_certificate_and_hostname_verification(
    ca_file: str | None, monkeypatch: pytest.MonkeyPatch
) -> None:
    default_paths = SimpleNamespace(cafile=ca_file)
    monkeypatch.setattr("app.db.database.get_default_verify_paths", lambda: default_paths)
    engine = database_engine(
        "postgresql://database.example.com/carecompanion?sslmode=require&channel_binding=require"
    )
    try:
        assert engine.url.drivername == "postgresql+psycopg"
        assert engine.url.query == {
            "sslmode": "verify-full",
            "sslrootcert": ca_file or "system",
            "channel_binding": "require",
        }
    finally:
        engine.dispose()
