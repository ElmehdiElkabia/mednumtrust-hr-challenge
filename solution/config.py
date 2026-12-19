"""Centralized, validated application settings (Pydantic Settings v2)."""
from __future__ import annotations

import datetime as dt
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit, urlunsplit

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent
PERSONAL_VAULT = Path("~/brain").expanduser().resolve()


def _mask_url(url: str) -> str:
    """Hide credentials (user:pass@) embedded in a URL."""
    parts = urlsplit(url)
    if "@" not in parts.netloc:
        return url
    host = parts.netloc.rsplit("@", 1)[1]
    return urlunsplit(parts._replace(netloc=f"***:***@{host}"))


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        frozen=True,
        hide_input_in_errors=True,
    )

    app_name: str = Field(min_length=1)
    app_env: Literal["development", "test", "production"]
    debug: bool = False

    ollama_base_url: str
    llm_model: str = Field(min_length=1)
    embedding_model: str = Field(min_length=1)

    llm_temperature: float = Field(ge=0, le=2)
    llm_context_length: int = Field(ge=512, le=32768)
    llm_timeout: float = Field(gt=0, le=600)

    obsidian_vault_path: Path
    obsidian_enabled: bool = True

    reference_date: dt.date

    @field_validator("app_name", "llm_model", "embedding_model", mode="before")
    @classmethod
    def _strip(cls, v: Any) -> Any:
        return v.strip() if isinstance(v, str) else v

    @field_validator("ollama_base_url")
    @classmethod
    def _check_url(cls, v: str) -> str:
        v = v.strip()
        parts = urlsplit(v)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ValueError("must be a valid http(s) URL")
        return v.rstrip("/")

    @field_validator("obsidian_vault_path")
    @classmethod
    def _resolve_vault(cls, v: Path) -> Path:
        p = v.expanduser()
        if not p.is_absolute():
            p = BASE_DIR / p
        p = p.resolve()
        if p == PERSONAL_VAULT or PERSONAL_VAULT in p.parents:
            raise ValueError("vault must be separate from the personal ~/brain vault")
        return p

    def safe_summary(self) -> dict[str, Any]:
        """Return settings safe to log: secrets and URL credentials are masked."""
        out: dict[str, Any] = {}
        for name in type(self).model_fields:
            value = getattr(self, name)
            if isinstance(value, SecretStr):
                value = "***"
            elif isinstance(value, str) and "://" in value:
                value = _mask_url(value)
            else:
                value = str(value) if isinstance(value, (Path, dt.date)) else value
            out[name] = value
        return out


@lru_cache
def get_settings() -> Settings:
    return Settings()
