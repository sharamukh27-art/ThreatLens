"""Runtime configuration. Every value can be set through the environment or `.env`."""
from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_SECRET = "dev-only-secret-change-me-before-deploying-0000"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    environment: str = "development"
    # Folder with the built frontend. When set, this process serves the whole site from one address.
    static_dir: str = ""
    database_url: str = "sqlite:///./threatlens.db"
    redis_url: str = ""
    # "inline": thread pool inside the API process. "celery": dispatch to workers.
    task_mode: str = "inline"

    jwt_secret: str = DEV_SECRET
    access_token_minutes: int = 15
    refresh_token_days: int = 7
    cookie_secure: bool = False
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    rate_limit_per_minute: int = 240
    auth_rate_limit_per_minute: int = 20

    # Lets anyone open the seeded, synthetic demo workspace. Turn off in production.
    demo_mode: bool = True

    synthetic_providers: bool = True
    live_providers: bool = False
    virustotal_api_key: str = ""
    abuseipdb_api_key: str = ""
    provider_timeout_seconds: float = 6.0
    provider_retries: int = 2
    provider_cache_minutes: int = 60

    anthropic_api_key: str = ""
    copilot_model: str = "claude-sonnet-5-6"

    @field_validator("database_url")
    @classmethod
    def _driver(cls, v: str) -> str:
        """Hosts hand out postgres:// URLs; SQLAlchemy needs the driver named."""
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @field_validator("jwt_secret")
    @classmethod
    def _default_secret(cls, v: str) -> str:
        return v or DEV_SECRET

    @property
    def origins(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def assert_safe(self) -> None:
        if self.environment == "production":
            if self.jwt_secret == DEV_SECRET or len(self.jwt_secret) < 32:
                raise RuntimeError("Set JWT_SECRET to a random value of 32+ characters in production.")
            if not self.cookie_secure:
                raise RuntimeError("Set COOKIE_SECURE=true in production (serve over HTTPS).")


@lru_cache
def get_settings() -> Settings:
    return Settings()
