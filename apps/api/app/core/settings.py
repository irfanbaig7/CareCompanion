from os import environ
from pathlib import Path
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit

from pydantic import Field, PostgresDsn, RedisDsn, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[4]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        extra="ignore", hide_input_in_errors=True, env_ignore_empty=True
    )

    app_env: Literal["development", "test", "demo"] = "development"
    database_url: PostgresDsn | None = None
    redis_url: RedisDsn | None = None
    jwt_secret: SecretStr | None = None
    jwt_issuer: str = "care-companion"
    jwt_audience: str = "care-companion-web"
    web_origin: str | None = None
    access_token_minutes: Annotated[int, Field(ge=1, le=30)] = 15
    refresh_session_days: Annotated[int, Field(ge=1, le=30)] = 14
    login_attempt_limit: Annotated[int, Field(ge=1, le=50)] = 8
    login_window_seconds: Annotated[int, Field(ge=10, le=3600)] = 60
    ai_provider: Literal["gemini", "fixture"] = "gemini"
    gemini_api_key: SecretStr | None = None
    groq_api_key: SecretStr | None = None
    gemini_model: Literal["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.1-flash-lite"] = (
        "gemini-3.5-flash-lite"
    )
    policy_similarity_threshold: Annotated[float, Field(ge=0.50, le=0.95)] = 0.68
    supabase_url: str | None = None
    supabase_service_role_key: SecretStr | None = None
    supabase_bucket: str | None = None

    @model_validator(mode="after")
    def fixture_is_test_only(self) -> Self:
        if self.ai_provider == "fixture" and self.app_env != "test":
            raise ValueError("The deterministic assistant fixture requires APP_ENV=test.")
        return self

    @field_validator("jwt_secret")
    @classmethod
    def require_long_signing_key(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None and len(value.get_secret_value().encode()) < 32:
            raise ValueError("JWT_SECRET must be at least 32 bytes.")
        return value

    @model_validator(mode="after")
    def require_web_origin(self) -> Self:
        if self.web_origin is None:
            return self

        self.web_origin = self.web_origin.rstrip("/")
        origin = urlsplit(self.web_origin)
        loopback_dev = (
            self.app_env != "demo"
            and origin.scheme == "http"
            and origin.hostname in {"localhost", "127.0.0.1"}
        )
        if (
            not origin.hostname
            or (origin.scheme != "https" and not loopback_dev)
            or origin.username is not None
            or origin.password is not None
            or origin.path
            or origin.query
            or origin.fragment
        ):
            raise ValueError("WEB_ORIGIN must be an HTTPS origin without a path or credentials.")
        return self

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
