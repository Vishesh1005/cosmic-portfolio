"""Central configuration. Every setting comes from an environment variable (or a local .env file).

Nothing secret is hard-coded here. See `.env.example` for the list of variables.
"""
from __future__ import annotations

import logging
import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger("portfolio")

BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent


def _load_dotenv() -> None:
    """Tiny .env reader (so we need no extra dependency). Real environment variables win."""
    for candidate in (BACKEND_DIR / ".env", ROOT_DIR / ".env"):
        if not candidate.exists():
            continue
        for line in candidate.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()


def _bool(name: str, default: bool) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


@dataclass
class Settings:
    env: str = field(default_factory=lambda: os.environ.get("APP_ENV", "development"))
    database_url: str = field(default_factory=lambda: os.environ.get(
        "DATABASE_URL", f"sqlite:///{(BACKEND_DIR / 'data' / 'portfolio.db').as_posix()}"))
    secret_key: str = field(default_factory=lambda: os.environ.get("SECRET_KEY", ""))
    token_ttl_minutes: int = field(default_factory=lambda: _int("TOKEN_TTL_MINUTES", 60))
    cors_origins: list = field(default_factory=lambda: [
        o.strip().rstrip("/") for o in os.environ.get("CORS_ORIGINS", "http://localhost:8000,http://127.0.0.1:8000").split(",")
        if o.strip()])
    seed_demo_content: bool = field(default_factory=lambda: _bool("SEED_DEMO_CONTENT", True))
    trust_proxy_headers: bool = field(default_factory=lambda: _bool("TRUST_PROXY_HEADERS", False))
    serve_frontend: bool = field(default_factory=lambda: _bool("SERVE_FRONTEND", True))
    upload_dir: str = field(default_factory=lambda: os.environ.get("UPLOAD_DIR", str(BACKEND_DIR / "data" / "uploads")))
    max_image_mb: int = field(default_factory=lambda: _int("MAX_IMAGE_MB", 5))
    max_document_mb: int = field(default_factory=lambda: _int("MAX_DOCUMENT_MB", 25))
    # Supabase Storage (persistent uploads when the host's disk is ephemeral, e.g. Render free). Server-side secrets only.
    supabase_url: str = field(default_factory=lambda: os.environ.get("SUPABASE_URL", "").strip().rstrip("/"))
    supabase_service_key: str = field(default_factory=lambda: os.environ.get("SUPABASE_SERVICE_KEY", "").strip())
    supabase_bucket: str = field(default_factory=lambda: os.environ.get("SUPABASE_BUCKET", "portfolio-uploads").strip())
    # Optional first-run admin creation for hosts without a shell (Render free). See README.
    admin_username: str = field(default_factory=lambda: os.environ.get("ADMIN_USERNAME", "").strip())
    admin_password: str = field(default_factory=lambda: os.environ.get("ADMIN_PASSWORD", ""))
    admin_force_reset: bool = field(default_factory=lambda: _bool("ADMIN_FORCE_RESET", False))

    @property
    def supabase_enabled(self) -> bool:
        return bool(self.supabase_url and self.supabase_service_key)

    def __post_init__(self) -> None:
        if not self.secret_key:
            if self.env == "production":
                raise RuntimeError("SECRET_KEY must be set when APP_ENV=production")
            self.secret_key = secrets.token_urlsafe(48)
            log.warning("SECRET_KEY not set: generated a temporary one (admin sessions end on restart).")
        elif self.env == "production" and len(self.secret_key) < 32:
            raise RuntimeError("SECRET_KEY must be at least 32 characters in production")


settings = Settings()
