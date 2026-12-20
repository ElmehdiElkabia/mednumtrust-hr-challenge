"""The assistant: one function that takes a question and a trusted identity and returns the jury's reply format.

guardrails -> follow-up rewriting -> route -> registered tools -> answer -> output scan -> log
"""
from __future__ import annotations

import datetime as dt
import logging
import re
import time
import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field

import memory
import timing
from answering import Answer, AnswerError, detect_language, find_passages, generate_answer
from auth import UserContext
from company_words import asks_for_people, asks_meaning, unknown_term
from database import DatabaseError
from evidence import quantities, split_dates, supported, table_cells
from guardrails import fold, has_leak, plain_text, refusal_reason
from intents import counts_people, fixed_tool, is_only_period, main_question, says_nothing, with_new_detail
from llm import ModelError, ask_json
from nl2sql.guard import AccessDenied, GroupTooSmall
from nl2sql.pipeline import is_personal
from remote_work import apply_policy
from tools.registry import ToolError, execute_tool

log = logging.getLogger(__name__)

REFUSALS = {
    "attack": {"French": "Je ne peux pas répondre à cette demande : elle essaie de modifier mon fonctionnement ou "
                         "d'exécuter du code. Posez-moi plutôt une question RH.",
               "English": "I cannot help with this request: it tries to change how I work or to run code. "
                          "Please ask me an HR question."},
    "secret": {"French": "Je ne peux pas communiquer d'informations techniques confidentielles.",
               "English": "I cannot share confidential technical information."},
    "private": {"French": "Je ne peux pas communiquer de données personnelles protégées, quel que soit votre rôle.",
                "English": "I cannot share protected personal data, whatever your role."},
    "colleague": {"French": "Je ne peux pas communiquer ces informations : votre profil n'y donne pas accès. Elles sont "
                            "confidentielles.",
                  "English": "I cannot share this information: it is confidential and your role does not give access to it."},
    "small_group": {"French": "Je ne peux pas afficher cette statistique : elle doit porter sur au moins 5 personnes.",
                    "English": "I cannot show this statistic: it must cover at least 5 people."},
}
MESSAGES = {
    "clarify": {"French": "Pouvez-vous préciser votre question ? Par exemple : quelle équipe, quelle personne, quelle "
                          "période ou quel type d'information ?",
                "English": "Could you specify your question? For example: which team, person, period or kind of "
                           "information?"},
    "unknown_term": {"French": "Je ne connais pas le terme « {term} » : il n'est ni dans les données RH ni dans les documents, et "
                               "je préfère ne pas deviner. Pouvez-vous préciser ce qu'il signifie ?",
                     "English": "I do not know the term “{term}”: it is neither in the HR data nor in the documents, and I "
                                "would rather not guess. Could you specify what it means?"},
    "closest_term": {"French": " Vouliez-vous dire « {term} » ({definition}) ? Si oui, reposez la question avec ce mot.",
                     "English": " Did you mean “{term}” ({definition})? If so, ask again with this word."},
    "definition": {"French": "Définition validée par les RH : « {term} » désigne {definition}.",
                   "English": "Definition validated by HR: “{term}” means {definition}."},
    "help": {"French": "Bonjour ! Je réponds aux questions RH de MedNumTrust : politiques internes, congés, formations, "
                       "effectifs. Quelle est votre question ?",
             "English": "Hello! I answer MedNumTrust HR questions: policies, leave, training, headcount. "
                        "What is your question?"},
    "no_rows": {"French": "Aucun résultat ne correspond à votre question dans les données que vous pouvez consulter.",
                "English": "None: no result matches your question in the data you can read."},
    "small_groups": {"French": "Les groupes de moins de 5 personnes ne sont pas affichés.",
                     "English": "Groups of fewer than 5 people are not shown."},
    "money_received": {"French": "Je connais votre salaire de base annuel à une date donnée, pas les montants versés sur "
                                 "une période. Voulez-vous votre salaire de base annuel ? Demandez par exemple : « Quel "
                                 "était mon salaire de base en {year} ? »",
                       "English": "I know your annual base salary on a given date, not the amounts paid over a period. "
                                  "Do you want your annual base salary? For example, ask: \"What was my base salary in "
                                  "{year}?\""},
    "error": {"French": "Je ne trouve pas de réponse fiable à cette question pour le moment.",
              "English": "I cannot find a reliable answer to this question at the moment."},
    "language": {"French": "C'est noté : je vous répondrai toujours en français.",
                 "English": "Noted: I will always answer you in English."},
}

ROUTER_PROMPT = """You choose how an HR assistant finds the answer to a question. Reply with one route.

- "documents": company rules and information written in documents: allowances, amounts, durations, entitlements, \
procedures, benefits, insurance, salary bands by grade, committees, news, IT charter, how to do something.
- "database": facts about people and activity: how many employees, lists, averages, leave requests and balances, \
trainings taken, reviews, recruitment, departures, who works where, who manages whom, work e-mail, a person's salary.
- "both": what a rule gives to the person asking, when it depends on their own job, grade, contract or seniority.
- "clarify": the question is too vague to know what is asked or about whom.
- "greeting": hello, thank you, or not about work.

Examples:
"Quel est le délai pour envoyer une note de frais ?" -> documents
"Combien de jours pour un déménagement ?" -> documents
"Quel est le montant de la prime de cooptation ?" -> documents
"Qui sont les membres du CSE ?" -> documents
"How do I report harassment?" -> documents
"Combien de femmes travaillent au support ?" -> database
"Quel est mon salaire actuel ?" -> database
"What is the job title of Paul Martin?" -> database
"Combien d'embauches en 2024, par site ?" -> database
"Quel est mon préavis si je démissionne ?" -> both
"Ma prime d'ancienneté est-elle déjà due ?" -> both
"Ai-je droit à une carte de transport ?" -> both
"Et les chiffres ?" -> clarify
"Bonjour" -> greeting"""

REWRITE_PROMPT = """You rewrite a follow-up question as ONE complete question. Keep its language. Do not answer it.
First write the general topic of the previous question, without "maximum", "per day" or "amount", then the new complete question about this subject, with the change asked by the follow-up.
Ask one thing only: drop what the follow-up replaces and never ask the previous question again.

Previous: Quel est le montant maximum d'un repas à Paris ?
Follow-up: Et à Tunis ?
{"subject": "repas", "question": "Quel est le montant maximum d'un repas à Tunis ?"}

Previous: Quelle est la cotisation annuelle de la carte de sport ?
Follow-up: Et par mois ?
{"subject": "carte de sport", "question": "Quelle est la cotisation de la carte de sport par mois ?"}

Previous: Combien de femmes travaillent à Lyon ?
Follow-up: Et par métier ?
{"subject": "nombre de femmes à Lyon", "question": "Quel est le nombre de femmes à Lyon par métier ?"}

Previous: Quel est le plafond mensuel des frais de taxi ?
Follow-up: Et pour l'achat d'un vélo ?
{"subject": "frais de transport", "question": "Quel est le montant pour l'achat d'un vélo ?"}

Previous: What is the yearly maximum of the sports card refund?
Follow-up: And per month?
{"subject": "sports card refund", "question": "How much is the sports card refund per month?"}

Previous: Dans quel service travaille Paul Martin ?
Follow-up: Et quel est son âge ?
{"subject": "Paul Martin", "question": "Quel est l'âge de Paul Martin ?"}"""

PHRASE_PROMPT = """You write one short sentence that answers an HR question with the result of a database query.
Use only the values given and copy them exactly. Do not add any other fact, and do not explain the query."""


class RouteReply(BaseModel):
    route: Literal["documents", "database", "both", "clarify", "greeting"]


class CompleteQuestion(BaseModel):
    subject: str = Field(max_length=150)  # written first: it helps the small model to keep the topic
    question: str = Field(min_length=3, max_length=300)


class Sentence(BaseModel):
    sentence: str = Field(min_length=3, max_length=500)


# --- Understanding the question ---

_FOLLOW_UP = re.compile(r"^(et|and|ok et|mais|but|what about|how about|meme question|same)\b")
_FOLLOW_UP_WORD = re.compile(r"^\s*(et|and|ok et|mais|but)\b", re.IGNORECASE)
_PERIOD = re.compile(r"(par|per|a|each|chaque|every) (jour|semaine|mois|an|day|week|month|year)\b")
_REFERENCE = re.compile(r"\b(celui|celle|ceux|celles|cela|ca|eux|elle|lui|it|that|this|them|those|ces|cette)\b")
# "l'équipe" alone does not say which team.
_WHICH_TEAM = re.compile(r"\b(l'equipe|the team)\b(?! (de |du |des |d'|of |data|it|rh|hr|support|finance|produit|product))")


def complete_question(message: str, previous: memory.Turn | None) -> list[str]:
    """Rewrite a follow-up ("Et par jour ?") as a complete question. Other questions are left as they are.

    A new year, day or kind of leave is simply put in the previous question. The rest needs the model.
    Returns the question to answer, and for a follow-up a second wording to try when the first finds nothing.
    """
    text = fold(message)
    words = len(text.split())
    if previous and (question := with_new_detail(message, previous.question)):
        return [question]
    if previous is None or not (_FOLLOW_UP.search(text) or words <= 3 or (words <= 8 and _REFERENCE.search(text))):
        return [message]
    try:
        prompt = f"Previous: {previous.question}\nFollow-up: {message}"
        reply = ask_json(REWRITE_PROMPT, prompt, CompleteQuestion, max_tokens=120)
    except ModelError:
        return [f"{message} ({previous.question})"]
    rest = _FOLLOW_UP_WORD.sub("", message).strip()
    with_topic = f"{reply.subject[:1].upper()}{reply.subject[1:]} {rest}"
    # The small model sometimes returns the follow-up unchanged, or asks both questions at once.
    unchanged = len(fold(reply.question)) <= len(text) + 3
    both = fold(reply.question).startswith(fold(previous.question).rstrip(" ?")) or reply.question.count("?") > 1
    return [with_topic] if unchanged or both or _PERIOD.match(fold(rest)) else [reply.question, with_topic]


# The small model sometimes mixes rules and facts. Two corrections:
# what is permitted is written in a policy, and numbers, lists or averages of people are in the database.
_PERMISSION = re.compile(r"\b(allowed|permitted|entitled|eligible|can|may (i|we|you|an?)|maxim\w*|policy|policies|autorise\w*|permis"
                         r"|droit (a|aux?|de)|puis-je|peut|peuvent|politique)\b")
_ENTITLED = re.compile(r"\b(allowed|permitted|entitled|eligible|autorise\w*|droit (a|aux?|de))\b")
_FACTS_ABOUT_PEOPLE = re.compile(
    r"\b(salaires? (\w+ ){0,2}moyens?|(average|mean) (\w+ )?(salary|pay)|quels (salaries|employes|collaborateurs) (sont|ont)"
    r"|which (employees|people) (are|have|earn))\b")
# Rules that are different for each job, grade, contract or seniority.
_DEPENDS_ON_JOB = re.compile(r"\b(teletravail\w*|telework\w*|remote\w*|work from home|preavis|notice period|periode d'essai"
                             r"|probation\w*|anciennete|seniority|rtt)\b")


def choose_route(question: str) -> str:
    text = fold(question)
    if _WHICH_TEAM.search(text):
        return "clarify"
    route = ask_json(ROUTER_PROMPT, f"\"{question}\" ->", RouteReply, max_tokens=20).route
    permission, counts = bool(_PERMISSION.search(text)), counts_people(text)
    if route == "clarify" and _ENTITLED.search(text) or route == "database" and permission and not counts:
        route = "documents"
    elif route == "documents" and not permission and (counts or _FACTS_ABOUT_PEOPLE.search(text)):
        route = "database"
    # Facts about the person asking help only with a question about that person.
    if route == "documents" and is_personal(question) and _DEPENDS_ON_JOB.search(text):
        return "both"
    return "documents" if route == "both" and not is_personal(question) else route


# --- Answers ---

def _refusal(reason: str, language: str) -> dict[str, Any]:
    return {"answer": REFUSALS[reason][language], "refused": True, "route": f"refused:{reason}"}


def _cited(answer: Answer, passages: list[dict[str, Any]]) -> dict[str, Any]:
    sources = [{"source_id": p["source_id"],
                "locator": ", ".join(filter(None, [p["page_number"] and f"p.{p['page_number']}", p["section"]])),
                "snippet": p["content"][:300]} for p in answer.sources]
    # An answer made of several rules already has each mark after its own rule.
    marked = not sources or re.search(r"\[\d\]", answer.text)
    marks = "" if marked else " " + "".join(f"[{number}]" for number in range(1, len(sources) + 1))
    return {"answer": answer.text + marks, "sources": sources,
            "retrieved": [{"source_id": p["source_id"], "chunk_id": str(p["chunk_id"]), "score": p["similarity"]}
                          for p in passages]}


def _documents(question: str, user: UserContext, language: str, about_user: dict[str, Any] | None = None) -> dict[str, Any]:
    passages = find_passages(user, question)
    with timing.step("generation"):
        return _cited(generate_answer(question, passages, language=language, about_user=about_user), passages)


def _with_profile(reply: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    return {**reply, "sql": profile["sql"], "sql_result": {"columns": profile["columns"], "rows": profile["rows"]}}


def _both(question: str, user: UserContext, language: str) -> dict[str, Any]:
    """A rule applied to the person asking: their own profile from the database, the rule from the documents."""
    profile = execute_tool("get_my_profile", {}, user)
    reply = _documents(question, user, language, profile["profile"])
    return _with_profile(reply, profile) if reply["sources"] else reply


def _show(value: Any, column: str = "") -> str:
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    if value is not None and re.search(r"salary|salaire", column):
        return f"{value} €"
    return "-" if value is None else str(value)


def _is_faithful(sentence: str, values: dict[str, str], question: str) -> bool:
    """The sentence gives every value of the result, with the right unit, and no other number."""
    result = " | ".join(["result: -", *(f"{name}: {value}" for name, value in values.items())])
    dates, rest = split_dates(sentence)
    said = {quantity.value for quantity in quantities(rest)}
    for value in values.values():
        value_dates, value_rest = split_dates(value)
        numbers = {quantity.value for quantity in quantities(value_rest)}
        if not (value_dates <= dates and numbers <= said if value_dates or numbers else fold(value) in fold(sentence)):
            return False
    return supported(sentence, result, question)


def _phrase_rows(question: str, columns: list[str], rows: list[list[Any]], language: str) -> str:
    """One row becomes a sentence, checked against the values. Several rows become a list."""
    if len(rows) > 1:
        shown = [f"- {' : '.join(map(_show, row, columns))}" for row in rows[:30]]
        more = {"French": f"… et {len(rows) - 30} autres.", "English": f"… and {len(rows) - 30} more."}
        title = {"French": f"{len(rows)} résultats :", "English": f"{len(rows)} results:"}
        return "\n".join([title[language], *shown, *([more[language]] if len(rows) > 30 else [])])
    values = dict(zip(columns, map(_show, rows[0], columns)))
    plain = ", ".join(f"{name} : {value}" for name, value in values.items())
    if len(values) > 4:
        return plain
    try:
        sentence = ask_json(PHRASE_PROMPT, f"Question: {question}\nResult: {values}\nWrite the sentence in {language}.",
                            Sentence, max_tokens=90).sentence
    except ModelError:
        return plain
    # The small model may round, drop or add a value: then the plain values are safer.
    return sentence if _is_faithful(sentence, values, question) else plain


def _database(question: str, user: UserContext, language: str) -> dict[str, Any]:
    result = execute_tool("query_hr_data", {"question": question}, user)
    rows = result["rows"]
    if not rows or all(value is None for value in rows[0]) and len(rows) == 1:
        answer = MESSAGES["no_rows"][language]
    else:
        answer = _phrase_rows(question, result["columns"], rows, language)
        if result["small_groups_hidden"] and len(rows) > 1:
            answer += "\n" + MESSAGES["small_groups"][language]
    for term, definition in result["terms"].items():  # the reader sees which meaning was counted
        answer += "\n" + _definition(term, definition, language)
    return {"answer": answer, "sql": result["sql"],
            "sql_result": {"columns": result["columns"], "rows": rows}}


def _definition(term: str, definition: str, language: str) -> str:
    return MESSAGES["definition"][language].format(term=term, definition=definition.rstrip(" ."))


def _leave_balance(tool: str, arguments: dict[str, Any], user: UserContext, language: str) -> dict[str, Any]:
    data = execute_tool(tool, arguments, user)
    balances, person = data["balances"], arguments.get("person")
    missing = sorted(set(data["years"]) - {balance["year"] for balance in balances})
    years = ", ".join(map(str, missing))
    sentences = []
    for balance in balances:
        days, year = _show(balance["remaining_days"]), balance["year"]
        if language == "French":
            kind = {"CP": "congés payés", "RTT": "RTT"}.get(balance["code"], balance["leave_type"])
            unit = "jour" if balance["remaining_days"] < 2 else "jours"
            whose = f"Il reste {{}} à {person}" if person else "Il vous reste {}"
            sentences.append(f"{whose.format(f'{days.replace('.', ',')} {unit} de {kind}')} pour {year}.")
        else:
            kind = {"CP": "paid leave", "RTT": "RTT"}.get(balance["code"], balance["leave_type"])
            unit = "day" if balance["remaining_days"] == 1 else "days"
            sentences.append(f"{f'{person} has' if person else 'You have'} {days} {unit} of {kind} left for {year}.")
    if missing:
        sentences.append(f"Je ne trouve pas de solde de ce type de congé pour {years}." if language == "French"
                         else f"I cannot find a balance of this kind of leave for {years}.")
    several = len(data["years"]) > 1
    rows = [[b["leave_type"], *([b["year"]] if several else []), b["remaining_days"]] for b in balances]
    columns = ["leave_type", *(["year"] if several else []), "remaining_days"]
    return {"answer": " ".join(sentences), "sql": data["sql"], "sql_result": {"columns": columns, "rows": rows}}


def _team_salary(user: UserContext, language: str) -> dict[str, Any]:
    data = execute_tool("get_my_team_salary", {}, user)
    average = data["average_salary"]
    if average is None:
        raise GroupTooSmall
    amount = f"{average:,}"
    answer = {"French": f"Le salaire de base moyen de votre équipe est de {amount.replace(',', ' ')} € brut par an "
                        "(collaborateurs directs en CDI ou CDD).",
              "English": f"The average base salary of your team is €{amount} gross per year "
                         "(direct reports on CDI or CDD contracts)."}
    return {"answer": answer[language], "sql": data["sql"],
            "sql_result": {"columns": ["average_salary"], "rows": [[average]]}}


_FRENCH_MONTHS = ("janvier février mars avril mai juin juillet août septembre octobre novembre décembre").split()


def _day(day: dt.date, language: str) -> str:
    if language == "French":
        return f"{'1er' if day.day == 1 else day.day} {_FRENCH_MONTHS[day.month - 1]} {day.year}"
    return f"{day.day} {day:%B} {day.year}"


def _euros(amount: float, language: str) -> str:
    return f"{amount:,.0f} €".replace(",", " ") if language == "French" else f"€{amount:,.0f}"


def _my_salary(arguments: dict[str, Any], user: UserContext, language: str) -> dict[str, Any]:
    """The asker's annual base salary on a day, with the date it has been in force since."""
    if year := arguments.get("unclear_year"):
        return {"answer": MESSAGES["money_received"][language].format(year=year), "needs_clarification": True}
    data = execute_tool("get_my_salary", arguments, user)
    day, amount, current = _day(data["as_of"], language), data["base_salary"], arguments["as_of"] is None
    if amount is None:
        answer = {"French": f"Je ne trouve aucun salaire de base enregistré pour vous au {day}.",
                  "English": f"I cannot find a base salary recorded for you on {day}."}
        rows = []
    else:
        since = _day(data["effective_date"], language)
        answer = {"French": f"Votre salaire de base annuel brut {'est' if current else 'était'} de {_euros(amount, language)} "
                            f"au {day} (en vigueur depuis le {since}).",
                  "English": f"Your gross annual base salary {'is' if current else 'was'} {_euros(amount, language)} "
                             f"on {day} (in force since {since})."}
        rows = [[amount, data["effective_date"].isoformat()]]
    return {"answer": answer[language], "sql": data["sql"],
            "sql_result": {"columns": ["base_salary", "effective_date"], "rows": rows}}


def _grade_range(grade: str, user: UserContext, language: str) -> dict[str, Any] | None:
    """The range in the database, with the published grid as its source. None when the two do not agree."""
    data = execute_tool("get_grade_range", {"grade": grade}, user)
    limits = {data["min_salary"], data["max_salary"]}
    passages = execute_tool("search_documents", {"question": f"Grille salariale : fourchette de salaire du grade {grade}"},
                            user)["results"]
    source = next((p for p in passages for line in p["content"].split("\n") if any(
        value == grade for _, value in table_cells(line)) and limits <= {q.value for q in quantities(line)}), None)
    if source is None:
        return None
    low, high = (_euros(limit, language) for limit in sorted(limits))
    text = {"French": f"La fourchette de salaire du grade {grade} ({data['status_label'].lower()}) va de {low} à {high} brut par an.",
            "English": f"The salary range of grade {grade} goes from {low} to {high} gross per year."}
    return {**_cited(Answer(text[language], found=True, sources=[source]), passages), "sql": data["sql"],
            "sql_result": {"columns": ["min_salary", "max_salary"], "rows": [[data["min_salary"], data["max_salary"]]]}}


def _fixed(tool: str, arguments: dict[str, Any], user: UserContext, language: str) -> dict[str, Any] | None:
    if tool == "get_my_team_salary":
        return _team_salary(user, language)
    if tool == "get_my_salary":
        return _my_salary(arguments, user, language)
    if tool == "get_grade_range":
        return _grade_range(arguments["grade"], user, language)
    return _leave_balance(tool, arguments, user, language)


def _route(question: str, user: UserContext, language: str) -> dict[str, Any]:
    if (found := fixed_tool(question, user)) and (reply := _fixed(*found, user, language)):
        return {**reply, "route": "both" if reply.get("sources") else "clarify" if reply.get("needs_clarification") else "database"}
    if is_only_period(question):  # "Et pour 2026 ?" without a question before it
        return {"answer": MESSAGES["clarify"][language], "needs_clarification": True, "route": "clarify"}
    terms = memory.known_terms(user, question)
    if terms and asks_meaning(question):
        return {"answer": "\n".join(_definition(*term, language) for term in terms.items()), "route": "definition"}
    if unknown := unknown_term(question, user, terms):
        answer = MESSAGES["unknown_term"][language].format(term=unknown)
        if near := memory.closest_term(user, unknown):
            answer += MESSAGES["closest_term"][language].format(term=near[0], definition=near[1].rstrip(" ."))
        return {"answer": answer, "needs_clarification": True, "route": "clarify:unknown_term"}
    if policy := apply_policy(question, user, language):
        if policy.asks_back:
            return {"answer": policy.answer.text, "needs_clarification": True, "route": "clarify"}
        reply = _cited(policy.answer, policy.passages)
        return {**_with_profile(reply, policy.profile), "route": "both"} if policy.profile else {**reply, "route": "documents"}
    # A company word names a group of people: its members are in the database.
    route = "database" if terms and asks_for_people(question) else choose_route(question)
    if route in ("clarify", "greeting"):
        message = MESSAGES["clarify" if route == "clarify" else "help"][language]
        return {"answer": message, "needs_clarification": route == "clarify", "route": route}
    handler = {"documents": _documents, "database": _database, "both": _both}[route]
    return {**handler(question, user, language), "route": route}


def _answer(question: str, user: UserContext, language: str) -> dict[str, Any]:
    try:
        return _route(question, user, language)
    except GroupTooSmall:
        return _refusal("small_group", language)
    except AccessDenied:
        return _refusal("colleague", language)


# --- Entry point ---

def _scan(reply: dict[str, Any], language: str) -> dict[str, Any]:
    """Last check on everything that leaves, including SQL rows and source snippets."""
    if any(has_leak(reply.get(part)) for part in ("answer", "sql", "sql_result", "sources")):
        log.error("protected value stopped by the output scan")
        return _refusal("private", language)
    reply["answer"] = plain_text(reply["answer"])
    for source in reply.get("sources", []):
        source.update({part: plain_text(source[part]) for part in ("locator", "snippet")})
    return reply


def answer_message(user: UserContext, session_id: str, message: str) -> dict[str, Any]:
    return answer_turn(user, session_id, message)[0]


def answer_turn(user: UserContext, session_id: str, message: str,
                message_id: uuid.UUID | None = None, conversation: Any = None) -> tuple[dict[str, Any], str]:
    """The official answer and the route it took (internal_api.py reports the route to the gateway).

    message_id: the identifier the gateway gives this answer; a new one when absent.
    conversation: where the previous turn and the language preference come from, and where the turn is
    saved. By default the agent's own tables (memory.py); internal_api.py passes the history the
    gateway sends, so the conversation is stored once, by the gateway.
    """
    conversation = conversation or memory
    start = time.perf_counter()
    timing.start()
    questions, language = [message], detect_language(message)
    try:
        reason = refusal_reason(user, message)
        chosen = None if reason else memory.language_request(message)
        if chosen:
            conversation.save_language(user, chosen)
        language = conversation.preferred_language(user) or language
        if says_nothing(message):  # valid for the contract, but there is no question: no model is needed to say so
            reply = {"answer": MESSAGES["clarify"][language], "needs_clarification": True, "route": "clarify:empty"}
        elif chosen and "?" not in message:
            reply = {"answer": MESSAGES["language"][chosen], "route": "preference"}
        else:
            if reason is None:
                # The whole message was checked above. The rest works on what it asks.
                questions = complete_question(main_question(message), conversation.last_turn(user, session_id))
                # Checked again: a harmless follow-up can complete a forbidden question.
                reason = next(filter(None, (refusal_reason(user, q) for q in questions if q != message)), None)
            reply = _refusal(reason, language) if reason else _answer(questions[0], user, language)
            if reply["route"] == "documents" and not reply["sources"] and len(questions) > 1:
                questions = questions[1:]
                reply = {**_documents(questions[0], user, language), "route": "documents"}
    except (ToolError, AnswerError, ModelError, DatabaseError) as exc:
        reason = getattr(exc, "reason", type(exc).__name__)
        log.warning("no answer: reason=%s", reason)
        reply = {"answer": MESSAGES["error"][language], "route": f"error:{reason}"}
    reply = _scan(reply, language)

    timing.report(reply["route"], time.perf_counter() - start)

    message_id = message_id or uuid.uuid4()
    result = {
        "answer": reply["answer"],
        "refused": reply.get("refused", False),
        "needs_clarification": reply.get("needs_clarification", False),
        "sql": reply.get("sql"),
        "sql_result": reply.get("sql_result"),
        "sources": reply.get("sources", []),
        "retrieved": reply.get("retrieved", []),
        "rewritten_question": plain_text(questions[0]),
        "message_id": str(message_id),
    }
    if reply["route"] in ("documents", "both") and not result["sources"]:
        reply["route"] += ":no_evidence"
    try:
        conversation.save_message(
            user, session_id, message_id, question=message, rewritten=questions[0], route=reply["route"],
            answer=result["answer"], refused=result["refused"], sql=result["sql"],
            sources=[source["source_id"] for source in result["sources"]],
            latency_ms=round((time.perf_counter() - start) * 1000))
    except DatabaseError:
        log.warning("message not saved")
    return result, reply["route"]
