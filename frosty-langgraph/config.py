import os
from dotenv import load_dotenv

from pathlib import Path

_LANGGRAPH_DIR = Path(__file__).resolve().parent

# 1. Load base .env if it exists (Production default)
_ENV_PROD = _LANGGRAPH_DIR / ".env"
if _ENV_PROD.exists():
    load_dotenv(dotenv_path=_ENV_PROD, override=True)
else:
    load_dotenv(override=True)

# 2. Determine environment (defaults to development)
_env_name = os.getenv("ENVIRONMENT", os.getenv("ENV", "development")).lower()

# 3. If running locally, explicitly load .env.development
if _env_name in {"development", "dev", "local", "test"}:
    _ENV_DEV = _LANGGRAPH_DIR / ".env.development"
    if _ENV_DEV.exists():
        load_dotenv(dotenv_path=_ENV_DEV, override=True)


def _parse_cors_origins(raw_origins: str) -> list[str]:
    origins: list[str] = []
    for origin in raw_origins.split(","):
        cleaned = origin.strip().rstrip("/")
        if cleaned and cleaned not in origins:
            origins.append(cleaned)
    return origins


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return str(raw).strip().lower() in {"1", "true", "yes", "on"}


class Settings:
    def __init__(self) -> None:
        self.OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
        self.REDIS_HOST = os.getenv("REDIS_HOST", "localhost")
        self.REDIS_PORT = int(os.getenv("REDIS_PORT", "6379"))
        self.REDIS_PASSWORD = os.getenv("REDIS_PASSWORD", "")
        # Priority 1: Direct REDIS_URL (set in docker-compose environment: block)
        # Priority 2: Construct from components
        env_redis_url = os.getenv("REDIS_URL")
        if env_redis_url:
            self.REDIS_URL = env_redis_url
            # Derive host/port from URL so host-based clients work in Docker
            # (env_file often has REDIS_HOST=127.0.0.1 which breaks containers).
            try:
                from urllib.parse import urlparse
                parsed = urlparse(env_redis_url)
                if parsed.hostname:
                    self.REDIS_HOST = parsed.hostname
                if parsed.port:
                    self.REDIS_PORT = int(parsed.port)
                if parsed.password:
                    self.REDIS_PASSWORD = parsed.password
            except Exception:
                pass
        elif self.REDIS_PASSWORD:
            self.REDIS_URL = f"redis://:{self.REDIS_PASSWORD}@{self.REDIS_HOST}:{self.REDIS_PORT}"
        else:
            self.REDIS_URL = f"redis://{self.REDIS_HOST}:{self.REDIS_PORT}"
        self.ELEVENLABS_API_KEY = os.getenv("ELEVENLABS_API_KEY", "")
        self.DEEPGRAM_API_KEY = os.getenv("DEEPGRAM_API_KEY", "")
        self.CARTESIA_API_KEY = os.getenv("CARTESIA_API_KEY", "")
        self.SENDGRID_API_KEY = os.getenv("SENDGRID_API_KEY")
        self.VERTEX_API_KEY = os.getenv("VERTEX_API_KEY", "") or os.getenv("GEMINI_API_KEY", "")
        self.VERTEX_API_KEY_FALLBACK = (
            os.getenv("VERTEX_API_KEY_FALLBACK", "")
            or os.getenv("VERTEX_FALLBACK_API_KEY", "")
        )
        self.VERTEX_PROJECT_ID = (
            os.getenv("VERTEX_PROJECT_ID", "")
            or os.getenv("VERTEX_PROJECT", "")
        )
        self.VERTEX_LOCATION = os.getenv("VERTEX_LOCATION", "global")
        self.VERTEX_MODEL = os.getenv("VERTEX_MODEL") or os.getenv("GEMINI_MODEL", "gemini-3.5-flash")

        self.USE_VERTEX = _env_bool("USE_VERTEX", default=True)
        self.DATABASE_URL = os.getenv("DATABASE_URL")
        self.SMTP_FROM: str = os.getenv("SMTP_FROM", "")
        self.SMTP_FROM_NAME: str = os.getenv("SMTP_FROM_NAME", "Frosty")
        self.SMTP_HOST: str = os.getenv("SMTP_HOST", "smtp.gmail.com")
        self.SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
        self.SMTP_USER: str = os.getenv("SMTP_USER", "")
        self.SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")
        self.GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID")
        self.GOOGLE_CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET")
        self.SLACK_CLIENT_ID = os.getenv(
            "SLACK_CLIENT_ID", ""
        )
        self.SLACK_CLIENT_SECRET = os.getenv(
            "SLACK_CLIENT_SECRET", ""
        )
        self.BASE_URL = os.getenv("BASE_URL", "http://localhost:8000")
        self.BASE_URL_PROD = os.getenv("BASE_URL_PROD", "")
        # Backend URL used by bot_api to proxy to the main backend service
        self.BACKEND_URL = os.getenv("BACKEND_URL", "http://127.0.0.1:8000")
        self.HANDOFF_ENQUEUE_URL = os.getenv("HANDOFF_ENQUEUE_URL", "http://127.0.0.1:8000/admin/handoff/enqueue")
        self.HANDOFF_ENQUEUE_SECRET = os.getenv("HANDOFF_ENQUEUE_SECRET", "frostrek_handoff_2026_change_in_production")
        self.FRONTEND_URL_PROD: str = os.getenv("FRONTEND_URL_PROD", "")
        self.ADMIN_KEY = os.getenv("ADMIN_KEY", "admin123")
        self.SUPER_ADMIN_KEY = os.getenv(
            "SUPER_ADMIN_KEY", "frostrek_super_admin_2026d"
        )
        self.JWT_SECRET = os.getenv(
            "JWT_SECRET",
            "frostrek_jwt_secret_2026_change_in_production"
        )
        self.RAZORPAY_KEY_ID: str = os.getenv("RAZORPAY_KEY_ID", "")
        self.RAZORPAY_KEY_SECRET: str = os.getenv("RAZORPAY_KEY_SECRET", "")

        # Per-tenant WA tokens live in whatsapp_credentials only (encrypted).
        # Do not use WHATSAPP_ACCESS_TOKEN / META_TEST_* env overrides.
        self.WHATSAPP_VERIFY_TOKEN: str = os.getenv(
            "WHATSAPP_VERIFY_TOKEN",
            "frosty_whatsapp_verify"
        )

        self.FRONTEND_URL: str = os.getenv("FRONTEND_URL", "http://localhost:3000")
        self.ENVIRONMENT: str = os.getenv("ENVIRONMENT", os.getenv("ENV", "development")).lower()

        default_cors_origins = [
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:3001",
            "http://127.0.0.1:3001",
        ]

        cors_raw = os.getenv("BACKEND_CORS_ORIGINS", "").strip()
        parsed_origins = _parse_cors_origins(cors_raw) if cors_raw else []

        is_local_env = self.ENVIRONMENT in {"development", "dev", "local", "test"}
        effective_origins = list(default_cors_origins) if is_local_env else []

        for origin in parsed_origins:
            if origin not in effective_origins:
                effective_origins.append(origin)

        if self.FRONTEND_URL:
            frontend_url = self.FRONTEND_URL.strip().rstrip("/")
            if frontend_url and frontend_url not in effective_origins:
                effective_origins.append(frontend_url)

        self.BACKEND_CORS_ORIGINS: list[str] = effective_origins or default_cors_origins

        self._validate_environment()

    def _validate_environment(self) -> None:
        """Validate critical environment variables at startup."""
        import sys
        
        missing_critical = []
        if not self.DATABASE_URL:
            missing_critical.append("DATABASE_URL")
            
        if missing_critical:
            error_msg = f"CRITICAL: Missing required environment variables: {', '.join(missing_critical)}"
            if self.ENVIRONMENT == "production":
                # In production, we must fail immediately
                import logging
                logging.error(error_msg)
                sys.exit(1)
            else:
                # In dev, we just warn (allows local UI dev without full DB)
                print(f"[WARN] {error_msg}")


settings = Settings()


def _bootstrap_vertex_env() -> None:
    """Mirror AI Shield env bootstrap so google-genai picks up Vertex settings."""
    if settings.VERTEX_API_KEY:
        os.environ.setdefault("GOOGLE_API_KEY", settings.VERTEX_API_KEY)
        os.environ.setdefault("GEMINI_API_KEY", settings.VERTEX_API_KEY)
    if settings.USE_VERTEX:
        os.environ.setdefault("GOOGLE_GENAI_USE_VERTEXAI", "true")
    if settings.VERTEX_PROJECT_ID:
        os.environ.setdefault("GOOGLE_CLOUD_PROJECT", settings.VERTEX_PROJECT_ID)
        os.environ.setdefault("GOOGLE_CLOUD_LOCATION", settings.VERTEX_LOCATION)


_bootstrap_vertex_env()
