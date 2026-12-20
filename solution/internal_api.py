"""Internal HTTP service for the Next.js gateway (contracts/schemas/internal, contract version 0).

The gateway (apps/web) owns the official POST /chat and POST /feedback on port 8000. It calls this
service on an internal port with the X-Internal-Token header:

  POST /v1/chat            the answer for one question, with telemetry
  POST /v1/feedback/learn  what was learned from one feedback
  GET  /health             liveness: the process answers and says which mode it runs in
  GET  /ready              readiness: the databases and the models can be reached

  .venv/bin/uvicorn internal_api:app --host 127.0.0.1 --port 8001

api.py stays the agent's standalone service for local testing. This module only translates between
the gateway's contract and the agent: the answers come from agent.answer_turn unchanged.
"""
from __future__ import annotations

import hmac
import logging
import time
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import Any, Literal
from uuid import UUID

import ollama
from fastapi import Depends, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from starlette.exceptions import HTTPException as StarletteHTTPException

import memory
import timing
from agent import answer_turn
from answering import detect_language
from api import lifespan as agent_lifespan
from auth import Role, UserContext
from config import BASE_DIR, get_settings
from database import DatabaseError, check_health
from memory import Turn, learn_correction
from tools.vector_tools import EmbeddingError

log = logging.getLogger(__name__)

SERVICE = "osiris-hr-agent"
CONTRACT_VERSION = "0"
MAX_ROWS = 200
MAX_RETRIEVED = 10


class InternalSettings(BaseSettings):
    """Shared secret with apps/web. Read from the environment or solution/.env."""
    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", env_file_encoding="utf-8", extra="ignore",
                                      frozen=True, hide_input_in_errors=True)

    osiris_internal_api_token: str = Field(min_length=16)


@lru_cache(maxsize=1)
def internal_settings() -> InternalSettings:
    return InternalSettings()


# --- Contract models (contracts/schemas/internal) ---

Route = Literal["sql", "documents", "hybrid", "clarification", "refusal", "abstention", "conversational"]


class _Closed(BaseModel):
    model_config = ConfigDict(extra="forbid")


class InternalUser(_Closed):
    employee_id: StrictInt = Field(ge=1)
    role: Role


class HistoryItem(_Closed):
    role: Literal["user", "assistant"]
    content: StrictStr
    message_id: UUID | None = None
    rewritten_question: StrictStr | None = None
    route: Route | None = None
    sql: StrictStr | None = None
    refused: StrictBool | None = None


class Preferences(_Closed):
    answer_language: Literal["fr", "en"] | None


class ChatRequest(_Closed):
    contract_version: Literal["0"]
    request_id: UUID
    message_id: UUID
    channel: Literal["official_api", "web"]
    session_id: StrictStr = Field(min_length=1, max_length=256)
    user: InternalUser
    message: StrictStr = Field(max_length=8000)
    history: list[HistoryItem] = Field(max_length=20)
    preferences: Preferences
    reference_date: Literal["2026-12-01"]


class OriginalAnswer(_Closed):
    question: StrictStr
    rewritten_question: StrictStr | None = None
    answer: StrictStr
    route: Route | None = None
    sql: StrictStr | None = None
    refused: StrictBool | None = None


class FeedbackRequest(_Closed):
    contract_version: Literal["0"]
    request_id: UUID
    feedback_id: UUID
    session_id: StrictStr = Field(min_length=1, max_length=256)
    user: InternalUser
    message_id: UUID | None
    rating: float | None
    correction: StrictStr | None = Field(max_length=8000)
    original: OriginalAnswer | None


# --- Errors (contracts/schemas/internal/error.schema.json) ---

class InternalError(Exception):
    def __init__(self, status: int, code: str, message: str, retryable: bool) -> None:
        super().__init__(message)
        self.status, self.code, self.message, self.retryable = status, code, message, retryable


def _request_id(request: Request) -> str | None:
    """The gateway's X-Request-Id, only when it is a UUID: anything else is never echoed."""
    try:
        return str(UUID(request.headers.get("x-request-id", "")))
    except ValueError:
        return None


def _error(request: Request, status: int, code: str, message: str, retryable: bool) -> JSONResponse:
    body = {"contract_version": CONTRACT_VERSION,
            "error": {"code": code, "message": message, "retryable": retryable, "request_id": _request_id(request)}}
    return JSONResponse(body, status_code=status)


def require_token(request: Request) -> None:
    """Runs before the body is validated: without the token, nothing about the request is answered."""
    sent = request.headers.get("x-internal-token", "").encode()
    expected = internal_settings().osiris_internal_api_token.encode()
    if not hmac.compare_digest(sent, expected):
        raise InternalError(401, "unauthorized", "Invalid internal token.", False)


# --- Translation of the agent's answer ---

def _route(agent_route: str) -> Route:
    base = agent_route.split(":", 1)[0]
    return {"database": "sql", "documents": "documents", "both": "hybrid", "clarify": "clarification",
            "greeting": "conversational", "preference": "conversational", "definition": "conversational", "refused": "refusal"}.get(base, "abstention")


def _guardrails(agent_route: str) -> list[dict[str, Any]]:
    base, _, reason = agent_route.partition(":")
    if base == "refused":
        layer = "sql" if reason in ("colleague", "small_group") else "input"
        return [{"layer": layer, "decision": "block", "rule": f"agent:{reason or 'refused'}"}]
    if reason == "no_evidence":
        return [{"layer": "output", "decision": "flag", "rule": "agent:no_evidence"}]
    return []


def _official(result: dict[str, Any], message_id: UUID) -> dict[str, Any]:
    """The 9 official fields, with the rules the gateway enforces (contracts/README.md)."""
    refused = bool(result.get("refused"))
    sql = None if refused else (result.get("sql") or None)
    sql_result = result.get("sql_result") if sql else None
    if sql_result is not None:
        sql_result = {"columns": [str(c) for c in sql_result.get("columns") or []],
                      "rows": [list(row) for row in (sql_result.get("rows") or [])[:MAX_ROWS]]}
    sources = [{"source_id": s["source_id"], "locator": s.get("locator"), "snippet": s.get("snippet")}
               for s in result.get("sources") or [] if s.get("source_id")]
    retrieved = [{"source_id": r["source_id"],
                  "chunk_id": None if r.get("chunk_id") is None else str(r["chunk_id"]),
                  "score": None if r.get("score") is None else float(r["score"])}
                 for r in result.get("retrieved") or [] if r.get("source_id")][:MAX_RETRIEVED]
    return jsonable_encoder({
        "answer": str(result.get("answer") or ""),
        "refused": refused,
        "needs_clarification": bool(result.get("needs_clarification")),
        "sql": sql,
        "sql_result": sql_result,
        "sources": sources,
        "retrieved": retrieved,
        "rewritten_question": result.get("rewritten_question") or None,
        "message_id": str(message_id),
    })


# --- Conversation context from the gateway ---

_LANGUAGES = {"fr": "French", "en": "English"}


class GatewayConversation:
    """The conversation as the gateway sent it. The gateway stores every turn and the language preference
    (app.*), so nothing is written here: the agent reads the previous turn from `history` and reports a
    new language preference in memory_updates."""

    def __init__(self, body: ChatRequest) -> None:
        self._history = body.history
        self._language = _LANGUAGES.get(body.preferences.answer_language or "")
        self.chosen_language: str | None = None

    def last_turn(self, user: UserContext, session_id: str) -> Turn | None:
        # Same rule as memory.last_turn: the previous answer of this session, never a refused one.
        for i in range(len(self._history) - 1, -1, -1):
            item = self._history[i]
            if item.role != "assistant":
                continue
            if item.refused:
                return None
            question = item.rewritten_question
            if not question and i > 0 and self._history[i - 1].role == "user":
                question = self._history[i - 1].content
            return Turn(question, item.content) if question else None
        return None

    def preferred_language(self, user: UserContext) -> str | None:
        return self.chosen_language or self._language

    def save_language(self, user: UserContext, language: str) -> None:
        self.chosen_language = language

    def save_message(self, user: UserContext, session_id: str, message_id: UUID, **fields: Any) -> None:
        pass  # stored by the gateway (app.messages)

    def memory_updates(self) -> dict[str, Any]:
        if self.chosen_language is None:
            return {"preferences": None}
        code = next(code for code, name in _LANGUAGES.items() if name == self.chosen_language)
        return {"preferences": {"answer_language": code}}


def _llm_telemetry(model: str) -> dict[str, Any]:
    usage = timing.usage() or {}
    # Token counts come from the model server. A local model has no price: the cost is unknown, not zero.
    return {"provider": "ollama", "model": model, "calls": usage.get("calls", 0),
            "prompt_tokens": usage.get("prompt_tokens", 0), "completion_tokens": usage.get("completion_tokens", 0),
            "cost_usd": None}


# --- Service ---

@asynccontextmanager
async def lifespan(app: FastAPI):
    internal_settings()  # no token, no service
    async with agent_lifespan(app):
        yield


app = FastAPI(title="OSIRIS HR agent (internal)", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(InternalError)
async def _internal_error(request: Request, exc: InternalError) -> JSONResponse:
    return _error(request, exc.status, exc.code, exc.message, exc.retryable)


@app.exception_handler(RequestValidationError)
async def _invalid_request(request: Request, _: RequestValidationError) -> JSONResponse:
    # The details may quote the message: never returned or logged.
    return _error(request, 400, "bad_request", "The request does not match the internal contract.", False)


@app.exception_handler(StarletteHTTPException)
async def _http_error(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    if exc.status_code == 404:
        return _error(request, 404, "not_found", "Unknown endpoint.", False)
    return _error(request, exc.status_code, "bad_request", "The request was refused.", False)


@app.exception_handler(Exception)
async def _unexpected(request: Request, exc: Exception) -> JSONResponse:
    log.error("internal error: %s", type(exc).__name__)
    return _error(request, 500, "internal", "The agent failed.", True)


def _health(status: str, checks: dict[str, str] | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {"status": status, "service": SERVICE, "mode": "real",
                            "contract_version": CONTRACT_VERSION, "version": None}
    if checks is not None:
        body["ready"] = status == "ok"
        body["checks"] = checks
    return body


@app.get("/health")
def health() -> dict[str, Any]:
    return _health("ok")


def _model_names(names: list[str]) -> set[str]:
    return {name if ":" in name else f"{name}:latest" for name in names}


def _check_models() -> str:
    settings = get_settings()
    try:
        listed = ollama.Client(host=settings.ollama_base_url, timeout=3).list()
    except Exception:
        return "fail"
    available = _model_names([m.model for m in listed.models if m.model])
    return "ok" if _model_names([settings.llm_model, settings.embedding_model]) <= available else "fail"


def _check_memory() -> str:
    try:
        with memory._pool().connection(timeout=3) as conn:
            conn.execute("SELECT 1")
        return "ok"
    except Exception:
        return "fail"


@app.get("/ready")
def ready() -> JSONResponse:
    checks = {"database": "ok" if check_health()["connected"] else "fail", "memory": _check_memory(),
              "models": _check_models()}
    status = "ok" if all(value == "ok" for value in checks.values()) else "unavailable"
    return JSONResponse(_health(status, checks), status_code=200 if status == "ok" else 503)


# Everything worked, but no checked query answers the question, often because of a word the assistant does not know.
# Saying so is an answer: the user keeps a message_id, and HR can correct it with a definition.
_ABSTENTIONS = {"error:no_valid_query"}


@app.post("/v1/chat", dependencies=[Depends(require_token)])
def chat(body: ChatRequest, request: Request) -> dict[str, Any]:
    start = time.perf_counter()
    user = UserContext(employee_id=body.user.employee_id, role=body.user.role)
    conversation = GatewayConversation(body)
    try:
        result, agent_route = answer_turn(user, body.session_id, body.message, message_id=body.message_id,
                                          conversation=conversation)
    except (EmbeddingError, DatabaseError) as exc:
        log.warning("no answer: request_id=%s dependency=%s", _request_id(request), type(exc).__name__)
        raise InternalError(503, "upstream_unavailable", "A dependency of the agent is unavailable.", True) from None
    if agent_route.startswith("error:") and agent_route not in _ABSTENTIONS:
        # The agent could not answer (model, database or tool failure). Its fallback sentence is not an
        # answer: the gateway reports it as unavailable instead of scoring it as one.
        log.warning("no answer: request_id=%s route=%s", _request_id(request), agent_route)
        raise InternalError(503, "upstream_unavailable", "The agent could not produce an answer.", True)
    settings = get_settings()
    timings = {name: value for name, value in timing.durations_ms().items() if name != "total"}
    return {
        "contract_version": CONTRACT_VERSION,
        "response": _official(result, body.message_id),
        "telemetry": {
            "route": _route(agent_route),
            "detected_language": "en" if detect_language(body.message) == "English" else "fr",
            "guardrails": _guardrails(agent_route),
            "llm": _llm_telemetry(settings.llm_model),
            "timings_ms": {**timings, "total": round((time.perf_counter() - start) * 1000, 1)},
        },
        "memory_updates": conversation.memory_updates(),
    }


_FEEDBACK = {
    "rating_only": ("ignored", "Rating stored; nothing to learn."),
    "pending": ("ignored", "Correction stored for review; only HR administrators can teach terms."),
    "rejected": ("rejected", "The correction is not a safe term definition."),
    "learned": ("learned", "Term definition learned."),
}


@app.post("/v1/feedback/learn", dependencies=[Depends(require_token)])
def feedback_learn(body: FeedbackRequest) -> dict[str, Any]:
    if body.message_id is None or body.original is None:
        # The gateway could not match the answer to this user and session: never learn from it.
        status, reason = "ignored", "No answer of this user and session matches."
    else:
        # The gateway stored the feedback and checked the answer is this user's, in this session: only the
        # learning happens here, so the feedback is stored once and learned once.
        user = UserContext(employee_id=body.user.employee_id, role=body.user.role)
        try:
            outcome, term = learn_correction(user, body.correction)
        except DatabaseError:
            raise InternalError(503, "upstream_unavailable", "The conversation memory is unavailable.", True) from None
        status, reason = _FEEDBACK.get(outcome, ("ignored", "Nothing to learn."))
        if term:
            return {"contract_version": CONTRACT_VERSION, "status": status, "knowledge_ids": [f"memory.terms:{term}"],
                    "reason": reason}
    return {"contract_version": CONTRACT_VERSION, "status": status, "knowledge_ids": [], "reason": reason}
