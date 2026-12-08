from os import environ
from pathlib import Path
from typing import Literal, Self

from pydantic import PostgresDsn, RedisDsn, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[4]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        extra="ignore", hide_input_in_errors=True, env_ignore_empty=True
    )

    app_env: Literal["development", "test", "demo"] = "development"
    database_url: PostgresDsn | None = None
    redis_url: RedisDsn | None = None

    @field_validator("redis_url")
    @classmethod
    def require_verified_redis_tls(cls, value: RedisDsn | None) -> RedisDsn | None:
        if value is not None and (
            value.scheme != "rediss"
            or any(key.startswith("ssl_") for key, _ in value.query_params())
        ):
            raise ValueError("REDIS_URL must use rediss:// without SSL overrides.")
        return value

    @model_validator(mode="after")
    def require_environment_database(self) -> Self:
        if self.database_url is None or self.app_env == "development":
            return self

        required_path = "/carecompanion_test" if self.app_env == "test" else "/carecompanion"
        if self.database_url.path != required_path:
            raise ValueError(f"DATABASE_URL for {self.app_env} must target {required_path}.")
        return self


def load_settings() -> Settings:
    env_file = environ.get("CARE_COMPANION_ENV_FILE", ".env")
    return Settings(_env_file=ROOT / env_file)
