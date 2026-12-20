"""One small helper to get a validated JSON reply from the local chat model."""
from __future__ import annotations

import logging
from typing import TypeVar

import ollama
from pydantic import BaseModel, ValidationError

from config import get_settings
from timing import count, record, step

log = logging.getLogger(__name__)
Reply = TypeVar("Reply", bound=BaseModel)


class ModelError(RuntimeError):
    """The language model failed. The message is safe to show to a user."""


class UnreadableReply(ModelError):
    """The model answered, but not with the JSON asked for: often a reply that never ends and is cut."""


def warm_up() -> None:
    """Load the chat model before the first question, with the context size of the real calls."""
    settings = get_settings()
    try:
        ollama.Client(host=settings.ollama_base_url, timeout=settings.llm_timeout).generate(
            model=settings.llm_model, options={"num_ctx": settings.llm_context_length}, keep_alive=settings.model_keep_alive)
    except Exception as exc:
        log.warning("chat model not ready: %s", type(exc).__name__)


def ask_json(system: str, prompt: str, reply_type: type[Reply], max_tokens: int, temperature: float = 0) -> Reply:
    settings = get_settings()
    client = ollama.Client(host=settings.ollama_base_url, timeout=settings.llm_timeout)
    try:
        with step(f"model:{reply_type.__name__}"):
            response = client.chat(
                model=settings.llm_model,
                messages=[{"role": "system", "content": system}, {"role": "user", "content": prompt}],
                format=reply_type.model_json_schema(),
                options={"temperature": temperature, "num_ctx": settings.llm_context_length,
                         "num_predict": max_tokens},
                keep_alive=settings.model_keep_alive,
            )
        record("load", (response.load_duration or 0) / 1e9)
        count(response)
        return reply_type.model_validate_json(response.message.content or "")
    except ValidationError:
        raise UnreadableReply("The assistant returned an unreadable answer.") from None
    except Exception as exc:
        log.warning("model error: %s", type(exc).__name__)
        raise ModelError("The language model is unavailable.") from None
