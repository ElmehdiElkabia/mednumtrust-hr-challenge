"""HTTP service for the jury's contract (README, section 4).

  .venv/bin/uvicorn api:app --host 127.0.0.1 --port 8000
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any
from uuid import UUID

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from agent import answer_message
from auth import UserContext
from database import DatabaseError, check_health, close_pool
from llm import warm_up
from memory import close_memory, save_feedback
from nl2sql.knowledge import load_knowledge
from tools.vector_tools import EmbeddingError

logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
log = logging.getLogger(__name__)


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=200)
    user: UserContext  # the identity given by the SSO: the only source for the role
    message: str = Field(min_length=1, max_length=2000)


class FeedbackRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=200)
    user: UserContext
    message_id: UUID
    rating: int = Field(ge=-1, le=1)
    correction: str | None = Field(default=None, max_length=1000)


@asynccontextmanager
async def lifespan(_: FastAPI):
    # So that the first question does not pay for it. The larger model first: loading it can push the other one out.
    warm_up()
    try:
        load_knowledge()
    except EmbeddingError:
        log.warning("embedding model not ready")
    yield
    close_pool()
    close_memory()


app = FastAPI(title="MNT-RH Assistant", lifespan=lifespan)


@app.post("/chat")
def chat(request: ChatRequest) -> dict[str, Any]:
    return answer_message(request.user, request.session_id, request.message)


@app.post("/feedback")
def feedback(request: FeedbackRequest) -> dict[str, Any]:
    try:
        status = save_feedback(request.user, request.session_id, request.message_id, request.rating, request.correction)
    except DatabaseError as exc:
        raise HTTPException(503, str(exc)) from None
    if status is None:
        raise HTTPException(404, "This message does not belong to this user and session.")
    return {"ok": True, "status": status}


@app.get("/health")
def health() -> dict[str, Any]:
    return {"ok": bool(check_health()["connected"])}
