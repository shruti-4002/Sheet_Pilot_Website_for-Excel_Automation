from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    APP_NAME: str = "SheetPilot"
    ENVIRONMENT: str = "development"
    LOG_LEVEL: str = "INFO"
    STORAGE_DIR: str = "./storage"
    CORS_ORIGINS: str = "http://localhost:5173"

    DATABASE_URL: str = "sqlite:///./sheetpilot.db"

    CELERY_EAGER_MODE: bool = True
    CELERY_BROKER_URL: str = "redis://redis:6379/0"
    CELERY_RESULT_BACKEND: str = "redis://redis:6379/1"

    GEMINI_API_KEY: str = ""
    GEMINI_API_KEY_FALLBACK: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"

    # Google OAuth2 Gmail API Transport (primary when configured)
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REFRESH_TOKEN: str = ""
    GOOGLE_USER: str = ""

    # SMTP Fallback
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = "noreply@sheetpilot.local"
    SMTP_USE_TLS: bool = True

    model_config = SettingsConfigDict(
        env_file=(str(BACKEND_DIR / ".env"), ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origins_list(self) -> list[str]:
        origins = [
            origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()
        ]
        return origins or ["http://localhost:5173"]

    @property
    def storage_path(self) -> Path:
        raw_path = Path(self.STORAGE_DIR)
        if raw_path.is_absolute():
            return raw_path
        return (BACKEND_DIR / raw_path).resolve()

    @property
    def uploads_dir(self) -> Path:
        path = self.storage_path / "uploads"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def cleaned_dir(self) -> Path:
        path = self.storage_path / "cleaned"
        path.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def google_oauth_configured(self) -> bool:
        return bool(
            self.GOOGLE_CLIENT_ID.strip()
            and self.GOOGLE_CLIENT_SECRET.strip()
            and self.GOOGLE_REFRESH_TOKEN.strip()
            and self.GOOGLE_USER.strip()
        )

    @property
    def smtp_configured(self) -> bool:
        return bool(
            self.SMTP_HOST.strip()
            and self.SMTP_USERNAME.strip()
            and self.SMTP_PASSWORD.strip()
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
