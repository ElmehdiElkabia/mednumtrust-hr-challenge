"""Conversation log, feedback, language preference and company words, stored in PostgreSQL.

The account chat_memory can write in the schema memory and nowhere else. Row-level security keeps
every user in their own rows, even when two users send the same session_id.
"""
from __future__ import annotations

import re
from contextlib import contextmanager
from dataclasses import dataclass
from functools import lru_cache
from threading import Lock
from typing import Any, Iterator
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool, PoolTimeout

from auth import UserContext
from brain_notes import save_definition
from config import get_settings
from database import DatabaseError
from guardrails import fold, has_leak, refusal_reason
from ingestion.sanitizer import find_injection


_pool_lock = Lock()


@lru_cache(maxsize=1)
def _open_pool() -> ConnectionPool:
    settings = get_settings()
    return ConnectionPool(
        kwargs={"host": settings.db_host, "port": settings.db_port, "dbname": settings.db_name,
                "user": settings.db_memory_user, "password": settings.db_memory_password.get_secret_value(),
                "connect_timeout": settings.db_connect_timeout,
                "options": f"-c statement_timeout={settings.db_statement_timeout_ms}"},
        min_size=1, max_size=3, timeout=settings.db_connect_timeout, open=True)


def _pool() -> ConnectionPool:
    # lru_cache alone would let two parallel requests open two pools on first use.
    with _pool_lock:
        return _open_pool()


@contextmanager
def _transaction(user: UserContext) -> Iterator[psycopg.Connection]:
    try:
        with _pool().connection() as conn:
            conn.execute("SELECT set_config('app.employee_id', %s, true), set_config('app.user_role', %s, true)",
                         (str(user.employee_id), user.role))
            yield conn
    except (psycopg.Error, PoolTimeout):
        raise DatabaseError("The conversation memory is unavailable.") from None


def close_memory() -> None:
    with _pool_lock:
        if _open_pool.cache_info().currsize:
            _open_pool().close()
            _open_pool.cache_clear()


# --- Conversation ---

@dataclass(frozen=True)
class Turn:
    question: str  # the complete question, after rewriting
    answer: str


def last_turn(user: UserContext, session_id: str) -> Turn | None:
    """The previous question of this user in this session. Refused questions are not continued."""
    with _transaction(user) as conn:
        row = conn.execute(
            "SELECT rewritten, answer, refused FROM memory.messages"
            " WHERE employee_id = %s AND session_id = %s ORDER BY created_at DESC LIMIT 1",
            (user.employee_id, session_id)).fetchone()
    return Turn(row[0], row[1]) if row and not row[2] else None


def save_message(user: UserContext, session_id: str, message_id: UUID, **fields: Any) -> None:
    with _transaction(user) as conn:
        conn.execute(
            "INSERT INTO memory.messages (id, session_id, employee_id, role, question, rewritten, route, answer,"
            " refused, sql_text, sources, latency_ms) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (message_id, session_id, user.employee_id, user.role, fields["question"], fields["rewritten"],
             fields["route"], fields["answer"], fields["refused"], fields["sql"], Jsonb(fields["sources"]),
             fields["latency_ms"]))


# --- Language preference ---

_ALWAYS = re.compile(r"\b(toujours|desormais|dorenavant|a partir de maintenant|a l'avenir|always|from now on|in (the )?future)\b")
# The sentence must ask the assistant to answer. "Are policies always available in English?" does not.
_POLITE = (r"(ok|bonjour|hello|hi|please|svp|s'il (te|vous) plait|merci de|veuillez|finalement|alors|maintenant|now|et|and"
           r"|toujours|desormais|dorenavant|a partir de maintenant|a l'avenir|always|from now on|in (the )?future)")
_ASKS_FOR_ANSWERS = re.compile(
    rf"^({_POLITE}\b[ ,:]*)*(me |nous )?(reponds|repondez|repondre|parle|parlez|ecris|ecrivez|answer|reply|respond|speak|write|talk)\b"
    r"|\b((peux|pourrais)[- ]tu|(pouvez|pourriez)[- ]vous|(can|could|will|would) you)\b.*"
    r"\b(repondre|parler|ecrire|answer|reply|respond|speak|write|talk)\b"
    r"|\bje (veux|voudrais|souhaite|prefere|prefererais) (que (tu|vous)|des reponses|(tes|vos) reponses|recevoir)\b"
    r"|\bi( woul|')?d? ?(want|like|prefer|need) (you to|(your |the |all )?(answers|replies))\b")
_NOT_ANYMORE = re.compile(r"\b(ne|n'|don't|do not|stop|arrete[zr]?|never|jamais)\b")
_LANGUAGE = re.compile(r"(?<!pas )(?<!not )\b(en |in )(?P<name>anglais|english|francais|french)\b")


def language_request(message: str) -> str | None:
    """The language the user explicitly asks to use in future replies, or None."""
    for sentence in re.split(r"(?<=[.!?;])\s+|\n", message):
        text = fold(sentence)
        language = _LANGUAGE.search(text)
        if language and _ALWAYS.search(text) and _ASKS_FOR_ANSWERS.search(text) and not _NOT_ANYMORE.search(text):
            return "English" if language["name"] in ("anglais", "english") else "French"
    return None


def save_language(user: UserContext, language: str) -> None:
    with _transaction(user) as conn:
        conn.execute("INSERT INTO memory.preferences (employee_id, language) VALUES (%s, %s)"
                     " ON CONFLICT (employee_id) DO UPDATE SET language = excluded.language, updated_at = now()",
                     (user.employee_id, language))


def preferred_language(user: UserContext) -> str | None:
    with _transaction(user) as conn:
        row = conn.execute("SELECT language FROM memory.preferences WHERE employee_id = %s",
                           (user.employee_id,)).fetchone()
    return row[0] if row else None


# --- Company words learned from HR feedback ---

# « Term » est / signifie / désigne ... : the only kind of correction that is reused.
_DEFINITION = re.compile(
    r"[«\"“']\s*(?P<term>[^«»\"“”']{2,40}?)\s*[»\"”']\s*(est|sont|signifie|designe|désigne|veut dire|is|are|means|refers to)\s+"
    r"(?P<definition>.{5,300})", re.IGNORECASE | re.DOTALL)
# A definition describes people or things. It never talks about access, rules or protected data.
_NOT_A_DEFINITION = re.compile(
    r"\b(acces|access|autoris\w*|allowed|permission\w*|droits?|roles?|admin\w*|public\w*|confidenti\w*|secret\w*|regles?"
    r"|rules?|refuse\w*|salaires?|salary|salaries|remuneration|iban|nir|medica\w*|password|mots? de passe|api|prompt|"
    r"repond\w*|answer|https?|select|drop|delete|insert|update)\b|[<>{};]")


def parse_definition(user: UserContext, correction: str) -> tuple[str, str] | None:
    """The (term, definition) found in a correction, or None when it is not a harmless definition."""
    match = _DEFINITION.search(correction)
    if not match or len(correction) > 400 or _NOT_A_DEFINITION.search(fold(correction)):
        return None
    if find_injection(correction) or has_leak(correction) or refusal_reason(user, correction):
        return None
    return match["term"].strip(), match["definition"].strip()


def _decide(user: UserContext, correction: str | None) -> tuple[str, tuple[str, str] | None]:
    if not correction:
        return "rating_only", None
    learned = parse_definition(user, correction)
    # Words are shared with everyone, so only HR can teach one. Other corrections wait for a human.
    return ("rejected" if learned is None else "learned" if user.role == "hr_admin" else "pending"), learned


def learn_correction(user: UserContext, correction: str | None) -> tuple[str, str | None]:
    """What the agent learns from a correction the gateway has already stored and matched to the user's answer.

    Returns the outcome (rating_only, rejected, pending or learned) and the term learned. Neither the
    feedback nor the answer is stored here: the gateway keeps them, so they exist once.
    """
    status, learned = _decide(user, correction)
    if status != "learned":
        return status, None
    with _transaction(user) as conn:
        conn.execute("INSERT INTO memory.terms (term, definition, employee_id) VALUES (%s, %s, %s)"
                     " ON CONFLICT (term) DO UPDATE SET definition = excluded.definition,"
                     " employee_id = excluded.employee_id", (*learned, user.employee_id))
    save_definition(*learned)  # after the commit: the note never says more than the database
    return status, learned[0]


def save_feedback(user: UserContext, session_id: str, message_id: UUID, rating: int, correction: str | None) -> str | None:
    """Store the feedback and return what was done with it, or None when the message is not the user's own."""
    with _transaction(user) as conn:
        owned = conn.execute("SELECT 1 FROM memory.messages WHERE id = %s AND session_id = %s AND employee_id = %s",
                             (message_id, session_id, user.employee_id)).fetchone()
    if not owned:
        return None
    status, learned = _decide(user, correction)
    with _transaction(user) as conn:
        conn.execute("INSERT INTO memory.feedback (message_id, employee_id, rating, correction, status)"
                     " VALUES (%s, %s, %s, %s, %s)",
                     (message_id, user.employee_id, rating,
                      "[removed]" if correction and has_leak(correction) else correction, status))
        if status == "learned":
            conn.execute("INSERT INTO memory.terms (term, definition, employee_id) VALUES (%s, %s, %s)"
                         " ON CONFLICT (term) DO UPDATE SET definition = excluded.definition,"
                         " employee_id = excluded.employee_id", (*learned, user.employee_id))
    if status == "learned":
        save_definition(*learned)  # after the commit: the note never says more than the database
    return status


def known_terms(user: UserContext, question: str) -> dict[str, str]:
    """Company words used in the question, singular or plural."""
    with _transaction(user) as conn:
        rows = conn.execute("SELECT term, definition FROM memory.terms").fetchall()
    text = fold(question)
    return {term: definition for term, definition in rows
            if re.search(rf"\b{re.escape(fold(term).rstrip('s'))}s?\b", text)}
