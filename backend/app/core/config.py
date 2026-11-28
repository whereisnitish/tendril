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
    app_name: str = "Tendril API"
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
    #: Name shown in authenticator apps next to the account (two-factor authentication).
    mfa_issuer: str = "Tendril"
    #: How long the second sign-in step (code entry) may take.
    mfa_challenge_ttl_seconds: int = 300
    #: Fernet keys, newest first. Generate with `python scripts/generate_key.py`.
    credential_encryption_keys: Annotated[list[str], NoDecode] = Field(default_factory=list)
    cors_origins: Annotated[list[str], NoDecode] = Field(default_factory=lambda: ["http://localhost:3000"])
    max_request_bytes: int = 1_048_576
    rate_limit_enabled: bool = True
    rate_limit_auth_per_minute: int = 10
    rate_limit_default_per_minute: int = 240

    # --- Data stores -----------------------------------------------------
    database_url: str = "postgresql+asyncpg://tendril:tendril@localhost:5432/tendril"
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
    minio_bucket: str = "tendril-artifacts"
    minio_secure: bool = False
    artifact_url_ttl_seconds: int = 300
    max_artifact_bytes: int = 25 * 1024 * 1024

    # --- Browser runtime -------------------------------------------------
    browser_runtime: Literal["docker", "static"] = "docker"
    #: For `static`: an already running MCP server (development/testing only).
    browser_static_mcp_url: str = "http://localhost:3080/mcp"
    browser_static_novnc_url: str = "http://localhost:6080"
    docker_host: str = "unix:///var/run/docker.sock"
    browser_image: str = "tendril/browser:latest"
    browser_network: str = "tendril_browser"
    browser_mem_limit: str = "2g"
    browser_cpus: float = 1.5
    browser_pids_limit: int = 512
    browser_shm_size: str = "1g"
    browser_startup_timeout_seconds: int = 60
    browser_max_age_seconds: int = 3 * 3600
    #: A chat's browser stays open this long after its last activity, so follow-up messages
    #: continue on the same pages (logins, open tabs). 0 closes it after every message.
    chat_browser_idle_seconds: int = 600
    #: At most this many kept-open chat browsers per workspace (each uses ~2 GB); oldest close first.
    max_idle_browsers_per_workspace: int = 3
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
    smtp_from: str = "no-reply@tendril.local"
    #: `starttls` (port 587), `ssl` (port 465) or `none` (local test servers such as Mailpit).
    smtp_security: Literal["starttls", "ssl", "none"] = "starttls"
    #: Approval emails wait this long, so someone watching the run live isn't emailed.
    approval_email_delay_seconds: int = 60

    # --- Single sign-on (each provider is enabled when its client id is set) ---
    #: Create an account (and workspace) on first SSO sign-in. Off: only existing users can use SSO.
    sso_allow_signup: bool = True
    google_client_id: str = ""
    google_client_secret: str = ""
    github_client_id: str = ""
    github_client_secret: str = ""
    #: Any OpenID Connect provider (Okta, Microsoft Entra ID, Keycloak, Authentik, ...).
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    oidc_display_name: str = "SSO"
    oidc_scopes: str = "openid email profile"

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
