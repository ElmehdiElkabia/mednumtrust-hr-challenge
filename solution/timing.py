"""Where the time of one answer goes. Only step names, counts and seconds are logged: no question and no value.

Set DEBUG=true in .env to write one line per answer in the service log.
"""
from __future__ import annotations

import logging
import time
from collections import defaultdict
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Iterator

from config import get_settings

log = logging.getLogger(__name__)
_steps: ContextVar[dict[str, list[float]] | None] = ContextVar("steps", default=None)


def start() -> None:
    _steps.set(defaultdict(list))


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
