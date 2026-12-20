"""Centralized, validated application settings (Pydantic Settings v2)."""
from __future__ import annotations

import datetime as dt
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit, urlunsplit

from pydantic import Field, SecretStr, field_validator, model_validator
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
    # Longest text accepted by the embedding model, in tokens. Ollama reserves memory for all of it:
    # 1024 instead of its default 4096 saves 0.8 GB, which lets the chat model stay loaded.
    embedding_context_length: int = Field(default=1024, ge=256, le=32768)
    # Qwen3-Embedding expects a short task description before each question (documents get none).
    # Leave it empty for a model that does not use one.
    embedding_query_instruction: str = (
        "Given a question from an employee, retrieve passages of HR documents that answer it")

    # "hybrid" adds a keyword ranking to the search by meaning. "vector" is the fallback.
    search_mode: Literal["vector", "hybrid"] = "hybrid"

    llm_temperature: float = Field(ge=0, le=2)
    llm_context_length: int = Field(ge=512, le=32768)
    llm_timeout: float = Field(gt=0, le=600)
    # How long Ollama keeps the models in memory after a question. Loading them again takes about 6 seconds.
    model_keep_alive: str = Field(default="15m", pattern=r"^\d+[smh]$")

    obsidian_vault_path: Path
    obsidian_enabled: bool = True

    reference_date: dt.date

    # Database (runtime account only; administrator secrets live in DatabaseSetupSettings)
    db_host: str = Field(default="127.0.0.1", min_length=1)
    db_port: int = Field(default=5432, ge=1, le=65535)
    db_name: str = Field(default="mednumtrust", min_length=1)
    db_user: str = Field(default="chatbot_ro", min_length=1)
    # May be empty at load time so a fresh .env.example validates; the connection layer rejects it.
    db_password: SecretStr = SecretStr("")
    # Separate account that can only write the conversation tables (schema memory).
    db_memory_user: Literal["chat_memory"] = "chat_memory"
    db_memory_password: SecretStr = SecretStr("")
    db_pool_min_size: int = Field(default=1, ge=0, le=20)
    db_pool_max_size: int = Field(default=5, ge=1, le=20)
    db_connect_timeout: int = Field(default=5, ge=1, le=60)
    db_statement_timeout_ms: int = Field(default=5000, ge=100, le=60000)

    # Document ingestion
    chunk_strategy: Literal["structured", "fixed"] = "structured"
    chunk_max_tokens: int = Field(default=400, ge=50, le=2000)
    chunk_overlap_tokens: int = Field(default=60, ge=0, le=500)  # used by "fixed" only

    @field_validator("app_name", "llm_model", "embedding_model",
                     "db_host", "db_name", "db_user", mode="before")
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

    @field_validator("db_user")
    @classmethod
    def _check_db_user(cls, v: str) -> str:
        if v == "postgres":
            raise ValueError("the chatbot must not use the administrator account")
        return v

    @model_validator(mode="after")
    def _check_pool_sizes(self) -> "Settings":
        if self.db_pool_min_size > self.db_pool_max_size:
            raise ValueError("DB_POOL_MIN_SIZE must not exceed DB_POOL_MAX_SIZE")
        return self

    @model_validator(mode="after")
    def _check_chunk_sizes(self) -> "Settings":
        if self.chunk_overlap_tokens >= self.chunk_max_tokens:
            raise ValueError("CHUNK_OVERLAP_TOKENS must be smaller than CHUNK_MAX_TOKENS")
        return self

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


class DatabaseSetupSettings(BaseSettings):
    """Administrator and writer secrets from .env.admin.

    Only for setup, ingestion and test scripts. Runtime code (database/, tools/, answering.py)
    must never import it.
    """
    model_config = SettingsConfigDict(
        env_file=BASE_DIR / ".env.admin",
        env_file_encoding="utf-8",
        extra="ignore",
        frozen=True,
        hide_input_in_errors=True,
    )

    db_admin_user: str = Field(default="postgres", min_length=1)
    db_admin_password: SecretStr
    db_writer_user: str = Field(default="knowledge_writer", min_length=1)
    db_writer_password: SecretStr


@lru_cache
def get_settings() -> Settings:
    return Settings()
