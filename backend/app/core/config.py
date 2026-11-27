"""Application settings loaded from environment variables (and an optional .env file)."""

from __future__ import annotations

from functools import lru_cache
from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

_INSECURE_DEFAULT = "change-me-insecure-development-secret-0000000000"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # --- General ---------------------------------------------------------
    environment: Literal["development", "test", "production"] = "development"
    app_name: str = "Agentline API"
    api_v1_prefix: str = "/api/v1"
    public_app_url: str = "http://localhost:3000"
    log_level: str = "INFO"
    log_json: bool = True

    # --- Security --------------------------------------------------------
    jwt_secret: str = _INSECURE_DEFAULT
    jwt_algorithm: Literal["HS256"] = "HS256"
    access_token_ttl_minutes: int = 15
    refresh_token_ttl_days: int = 30
    # A just-rotated refresh token is still accepted for this long, as long as its
    # family is alive: two tabs refreshing at the same moment shouldn't look like theft.
    refresh_token_reuse_grace_seconds: int = 30
    password_reset_ttl_minutes: int = 30
    #: Fernet keys, newest first. Generate with `python scripts/generate_key.py`.
    credential_encryption_keys: Annotated[list[str], NoDecode] = Field(default_factory=list)
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["http://localhost:3000"])
    max_request_bytes: int = 1_048_576
    rate_limit_enabled: bool = True
    rate_limit_auth_per_minute: int = 10
    rate_limit_default_per_minute: int = 240

    # --- Data stores -----------------------------------------------------
    database_url: str = "postgresql+asyncpg://agentline:agentline@localhost:5432/agentline"
    database_pool_size: int = 10
    redis_url: str = "redis://localhost:6379/0"
    celery_broker_url: str | None = None
    celery_result_backend: str | None = None

    # --- Storage ---------------------------------------------------------
    storage_backend: Literal["local", "minio"] = "local"
    artifacts_dir: str = "./data/artifacts"
    minio_endpoint: str = "minio:9000"
    minio_access_key: str = ""
    minio_secret_key: str = ""
    minio_bucket: str = "agentline-artifacts"
    minio_secure: bool = False
    artifact_url_ttl_seconds: int = 300
    max_artifact_bytes: int = 25 * 1024 * 1024

    # --- Browser runtime -------------------------------------------------
    browser_runtime: Literal["docker", "static"] = "docker"
    #: For `static`: an already running MCP server (development/testing only).
    browser_static_mcp_url: str = "http://localhost:3080/mcp"
    browser_static_novnc_url: str = "http://localhost:6080"
    docker_host: str = "unix:///var/run/docker.sock"
    browser_image: str = "agentline/browser:latest"
    browser_network: str = "agentline_browser"
    browser_mem_limit: str = "2g"
    browser_cpus: float = 1.5
    browser_pids_limit: int = 512
    browser_shm_size: str = "1g"
    browser_startup_timeout_seconds: int = 60
    browser_max_age_seconds: int = 3 * 3600
    egress_proxy_url: str = "http://egress-proxy:3128"
    live_view_public_base: str = "ws://localhost:8080/live"
    live_view_token_ttl_seconds: int = 60

    # --- Execution -------------------------------------------------------
    execution_default_timeout_seconds: int = 900
    execution_max_timeout_seconds: int = 3600
    approval_timeout_seconds: int = 1800
    tool_call_timeout_seconds: int = 45
    llm_call_timeout_seconds: int = 120
    max_concurrent_executions_per_workspace: int = 5
    worker_heartbeat_seconds: int = 15
    stale_execution_seconds: int = 180
    ollama_allow_private_networks: bool = False

    # --- Mail ------------------------------------------------------------
    mail_backend: Literal["console", "smtp"] = "console"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "no-reply@agentline.local"

    @field_validator("cors_origins", "credential_encryption_keys", mode="before")
    @classmethod
    def _split_csv(cls, v: object) -> object:
        if isinstance(v, str):
            return [item.strip() for item in v.split(",") if item.strip()]
        return v

    @model_validator(mode="after")
    def _check_production(self) -> Settings:
        if self.environment == "production":
            if self.jwt_secret == _INSECURE_DEFAULT or len(self.jwt_secret) < 32:
                raise ValueError("JWT_SECRET must be set to a random value of at least 32 characters in production")
            if not self.credential_encryption_keys:
                raise ValueError("CREDENTIAL_ENCRYPTION_KEYS is required in production")
            if "*" in self.cors_origins:
                raise ValueError("CORS_ORIGINS must not contain '*' in production")
        return self

    @property
    def broker_url(self) -> str:
        return self.celery_broker_url or self.redis_url

    @property
    def result_backend(self) -> str:
        return self.celery_result_backend or self.redis_url

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


@lru_cache
def get_settings() -> Settings:
    return Settings()
