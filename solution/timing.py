"""Where the time of one answer goes. Only step names, counts and seconds are logged: no question and no value.

Set DEBUG=true in .env to write one line per answer in the service log.
"""
from __future__ import annotations

import logging
import time
from collections import defaultdict
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator

from config import get_settings

log = logging.getLogger(__name__)
_steps: ContextVar[dict[str, list[float]] | None] = ContextVar("steps", default=None)


# Tokens Ollama reports for the model calls of one answer. Embedding calls are not counted.
_usage: ContextVar[dict[str, int] | None] = ContextVar("usage", default=None)


def start() -> None:
    _steps.set(defaultdict(list))
    _usage.set({"calls": 0, "prompt_tokens": 0, "completion_tokens": 0})


def count(response: Any) -> None:
    """Adds one chat call and the token counts the model server returned (prompt_eval_count, eval_count)."""
    usage = _usage.get()
    if usage is not None:
        usage["calls"] += 1
        usage["prompt_tokens"] += getattr(response, "prompt_eval_count", None) or 0
        usage["completion_tokens"] += getattr(response, "eval_count", None) or 0


def usage() -> dict[str, int] | None:
    return dict(u) if (u := _usage.get()) is not None else None


def durations_ms() -> dict[str, float]:
    """Measured time per step of the current answer, in milliseconds (step names only, no values)."""
    return {name: round(sum(times) * 1000, 1) for name, times in (_steps.get() or {}).items()}


def record(name: str, seconds: float) -> None:
    steps = _steps.get()
    if steps is not None:
        steps[name].append(seconds)


@contextmanager
def step(name: str) -> Iterator[None]:
    begin = time.perf_counter()
    try:
        yield
    finally:
        record(name, time.perf_counter() - begin)


def report(route: str, seconds: float) -> None:
    if get_settings().debug:
        log.setLevel(logging.INFO)
        steps = " ".join(f"{name}={len(times)}x{sum(times):.2f}s" for name, times in (_steps.get() or {}).items())
        log.info("route=%s total=%.2fs %s", route, seconds, steps)
