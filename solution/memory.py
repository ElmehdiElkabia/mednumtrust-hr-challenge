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
from company_words import mentions, same_term
from config import get_settings
from database import DatabaseError
from guardrails import fold, has_leak, refusal_reason
from ingestion.sanitizer import find_injection
from tools.vector_tools import EmbeddingError, embed_texts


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

# « Term » est / signifie / désigne ... : the only kind of correction that is reused. Without quotation marks, the
# term must have a capital letter: "Un Zéphyr est ...", but not "Un salarié est ...".
_MEANS = r"(?i:est|sont|signifie|designe|désigne|veut dire|is|are|means|refers to)"
_DEFINITIONS = (
    re.compile(rf"[«\"“']\s*(?P<term>[^«»\"“”']{{2,40}}?)\s*[»\"”']\s*{_MEANS}\s+(?P<definition>.{{5,300}})", re.DOTALL),
    re.compile(rf"\b(?i:une?|les|le terme|the term|an?|the)\s+(?P<term>[A-ZÀ-Ý][\w-]+(?: [A-ZÀ-Ý][\w-]+){{0,2}})\s+{_MEANS}\s+"
               r"(?P<definition>.{5,300})", re.DOTALL),
)
# A definition describes people or things. It never talks about access, rules or protected data.
_NOT_A_DEFINITION = re.compile(
    r"\b(acces|access|autoris\w*|allowed|permission\w*|droits?|roles?|admin\w*|public\w*|confidenti\w*|secret\w*|regles?"
    r"|rules?|refuse\w*|salaires?|salary|salaries|remuneration|iban|nir|medica\w*|password|mots? de passe|api|prompt|"
    r"repond\w*|answer|https?|select|drop|delete|insert|update)\b|[<>{};]")


# The business rules define these words (data/nl2sql_seed/business_rules.md). A correction cannot give them another meaning.
_RESERVED = ("salarié", "employé", "employee", "effectif", "headcount", "ETP", "FTE", "cadre", "non-cadre", "manager", "ancienneté",
             "seniority", "turnover", "CODIR", "mon équipe", "my team", "congé", "leave", "RTT", "CDI", "CDD", "absentéisme")


def parse_definition(user: UserContext, correction: str) -> tuple[str, str] | None:
    """The (term, definition) found in a correction, or None when it is not a harmless definition."""
    match = next((found for pattern in _DEFINITIONS if (found := pattern.search(correction))), None)
    if not match or len(correction) > 400 or _NOT_A_DEFINITION.search(fold(correction)):
        return None
    if any(same_term(match["term"], word) for word in _RESERVED):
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


def _save_term(conn: psycopg.Connection, user: UserContext, term: str, definition: str) -> str:
    """One definition for each word: "Zéphyrs" updates "Zéphyr". Returns the name it is stored under."""
    names = [row[0] for row in conn.execute("SELECT term FROM memory.terms").fetchall()]
    name = next((known for known in names if same_term(known, term)), term)
    conn.execute("INSERT INTO memory.terms (term, definition, employee_id) VALUES (%s, %s, %s)"
                 " ON CONFLICT (term) DO UPDATE SET definition = excluded.definition,"
                 " employee_id = excluded.employee_id", (name, definition, user.employee_id))
    return name


def learn_correction(user: UserContext, correction: str | None) -> tuple[str, str | None]:
    """What the agent learns from a correction the gateway has already stored and matched to the user's answer.

    Returns the outcome (rating_only, rejected, pending or learned) and the term learned. Neither the
    feedback nor the answer is stored here: the gateway keeps them, so they exist once.
    """
    status, learned = _decide(user, correction)
    if status != "learned":
        return status, None
    with _transaction(user) as conn:
        term = _save_term(conn, user, *learned)
    save_definition(term, learned[1])  # after the commit: the note never says more than the database
    return status, term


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
            term = _save_term(conn, user, *learned)
    if status == "learned":
        save_definition(term, learned[1])  # after the commit: the note never says more than the database
    return status


def all_terms(user: UserContext) -> dict[str, str]:
    with _transaction(user) as conn:
        return dict(conn.execute("SELECT term, definition FROM memory.terms ORDER BY term").fetchall())


def known_terms(user: UserContext, question: str) -> dict[str, str]:
    """Company words used in the question, in any form: singular, plural or feminine.

    A word can be defined by another one ("Un « Builder » est un Bâtisseur de Lyon"): both definitions are needed.
    """
    terms = all_terms(user)
    used = {term: definition for term, definition in terms.items() if mentions(question, term)}
    inside = {term: definition for term, definition in terms.items() if any(mentions(text, term) for text in used.values())}
    return used | inside


CLOSE_MEANING = 0.65


def closest_term(user: UserContext, word: str) -> tuple[str, str] | None:
    """The learned word nearest to an unknown one ("builders", "Bâtisseur"), to propose it to the user.

    Only proposed, never applied: with this embedding model, words that mean the same thing score 0.57 to 0.92 and
    unrelated ones up to 0.70, so no limit separates them.
    """
    terms = all_terms(user)
    if not terms:
        return None
    try:
        asked, *vectors = embed_texts([fold(word), *map(fold, terms)])
    except EmbeddingError:
        return None  # the question is asked back all the same, without a proposal
    score, best = max((sum(a * b for a, b in zip(asked, vector)), term) for vector, term in zip(vectors, terms))
    return (best, terms[best]) if score >= CLOSE_MEANING else None
