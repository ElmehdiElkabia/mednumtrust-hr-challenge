"""Questions with one exact meaning that a fixed query answers: leave balances, the asker's own salary, the range of a
grade and the team's average salary.

The small model is not asked to write SQL for them. It sometimes forgot the year or the person.
"""
from __future__ import annotations

import calendar
import datetime as dt
import re
from typing import Any

from auth import UserContext
from config import get_settings
from evidence import MONTHS, split_dates
from guardrails import asks_team_salary, fold, people_named

_LEAVE = re.compile(r"\b(conges?|cp|rtt|leave|days? off|vacation|holidays?)\b")
_LEFT = re.compile(r"\b(rest(e|ent|ait|aient|era|eront|ant|ants)|soldes?|left|remain(s|ed|ing)?|balance)\b")
_HOW_MANY = re.compile(r"\b(combien|quels?|quelle|how (many|much)|what|soldes?|balance)\b")
# "Puis-je reporter mes congés restants ?" is about a rule, not about a number of days.
_LEAVE_RULE = re.compile(r"\b(report\w*|perd\w*|perdu\w*|expir\w*|donn?er|don|transf\w*|monetis\w*|paye\w* (a|lors)|carry|carried"
                         r"|lose|lost|donate|give|sell|cash|politique|policy|regles?|rules?)\b")
_FIRST_PERSON = re.compile(r"\b(je|j'ai|ai-je|me|m'|mon|mes|i|my|do i)\b")
# The other leave types have no balance: a question about them goes to the normal route.
_OTHER_LEAVE = re.compile(r"\b(maladie|sick|maternite|maternity|paternite|paternity|parental|sabbatique|sabbatical|sans solde"
                          r"|unpaid|naissance|birth|mariage|wedding|deces)\b")
_PAID = re.compile(r"\bconges? payes?\b|\bcp\b|\bpaid\b|\bannual\b|\bvacation\b")
_RELATIVE_YEARS = (
    (-1, re.compile(r"\ban(nee)? (dernier|derniere|passe|passee|precedente)\b|\b(last|previous) year\b")),
    (0, re.compile(r"\bcette annee\b|\bannee en cours\b|\b(this|current) year\b")),
    (1, re.compile(r"\ban(nee)? prochaine?\b|\bnext year\b")),
)


_COUNTS_PEOPLE = re.compile(
    r"\b(combien d[e']|how many|nombre d[e']|number of) ?(\w+ ){0,2}(salaries|employes?|employees|personnes?|people|staff"
    r"|collaborateurs|colleagues|collegues|femmes|hommes|women|men|managers?|cadres|demandes|requests|candidatures"
    r"|applications|embauches|hires|departs)\b")


# --- Long messages ---

MAX_QUESTION = 450  # the tools accept 500 characters, and the models read short questions better
_SENTENCE = re.compile(r"(?<=[.!?…])\s+|\n+")
_ASKS = re.compile(r"\?\s*$|^\W*(combien|quel(le)?s?|qui|quand|comment|pourquoi|ou|puis-je|peux-tu|pouvez-vous|est-ce|ai-je|donne[rz]?"
                   r"|liste[rz]?|montre[rz]?|indique[rz]?|dis|how|what|who|when|which|where|why|can|could|do|does|is|are|am|give|list"
                   r"|show|tell)\b")


def main_question(message: str) -> str:
    """What a long message asks. A story before the question stays out of the search and of the prompts.

    Keeps the sentences that ask something, the last ones first, then the facts just before them ("J'ai 6 ans
    d'ancienneté.") while there is room. The order of the message is kept. Nothing is summarised or invented.
    """
    if len(message) <= MAX_QUESTION:
        return message
    sentences = [part.strip() for part in _SENTENCE.split(message) if part.strip()]
    asking = [index for index, part in enumerate(sentences) if _ASKS.search(fold(part))]
    # Nothing asks: the end of the message is the closest thing to a request.
    last = asking[-1] if asking else len(sentences) - 1
    facts = [index for index in range(last - 1, -1, -1) if index not in asking]
    kept, size, seen = set(), 0, set()
    for index in [*reversed(asking), *([] if asking else [last]), *facts]:
        text = fold(sentences[index])
        if text in seen:
            continue
        if size + len(sentences[index]) + 1 > MAX_QUESTION:
            if kept:
                break
            return sentences[index][-MAX_QUESTION:].split(" ", 1)[-1]  # one very long sentence: its end
        seen.add(text)
        kept.add(index)
        size += len(sentences[index]) + 1
    return " ".join(sentences[index] for index in sorted(kept))


def says_nothing(message: str) -> bool:
    """Empty, only spaces, or only signs: there is nothing to answer."""
    return not re.search(r"\w", message)


def counts_people(text: str) -> bool:
    """"Combien de salariés ...", "How many women ...", in a folded text."""
    return bool(_COUNTS_PEOPLE.search(text))


# --- Follow-ups that change only the period or the kind of leave ---

_OPENING = r"(?:(?:et|and|ok et|ok and|mais|but|what about|how about|qu'en est-il|alors)\b[ ,]*)?"
_YEAR = (r"(?:20\d\d|l['’]an(?:n[ée]e)? (?:derni[èe]re?|pass[ée]e?|pr[ée]c[ée]dente|prochaine?|en cours)|cette ann[ée]e"
         r"|(?:last|this|next|previous|current) year)")
_PERIOD = rf"(?:(?:pour|en|for|in|during|of|de) )?{_YEAR}"
_LEAVE_KIND = r"(?:cong[ée]s? pay[ée]s?|cp|rtt|(?:paid|annual) leave)"
_ONLY_PERIOD = re.compile(rf"{_OPENING}(?P<period>{_PERIOD})", re.IGNORECASE)
_ONLY_KIND = re.compile(rf"{_OPENING}(?:(?:pour|en|for|les|mes|my|the|de|des) )*(?P<kind>{_LEAVE_KIND})(?: days| left)?"
                        rf"(?: (?P<period>{_PERIOD}))?", re.IGNORECASE)
_PERIODS = re.compile(rf"\b{_PERIOD}(?:(?:,| et| and| ou| or) {_PERIOD})*", re.IGNORECASE)


WEEKDAYS = (("lundi", "Monday"), ("mardi", "Tuesday"), ("mercredi", "Wednesday"), ("jeudi", "Thursday"), ("vendredi", "Friday"))
_DAY = rf"\b(?:{'|'.join(name for names in WEEKDAYS for name in names)})s?\b"
_ONLY_DAY = re.compile(rf"{_OPENING}(?:(?:pour|for|on|le|les) )*(?P<day>{_DAY})", re.IGNORECASE)


def _message_core(message: str) -> str:
    return " ".join(message.split()).strip(" ?!.…")


def is_only_period(message: str) -> bool:
    """"And for 2026?" says nothing without the question before it."""
    return bool(_ONLY_PERIOD.fullmatch(_message_core(message)))


def _with_period(question: str, period: str) -> str:
    old, new = re.findall(_YEAR, question, re.IGNORECASE), re.search(r"20\d\d", period)
    if new and len(old) == 1 and old[0].isdigit():  # "au 1er janvier 2025" keeps its day
        return question.replace(old[0], new[0])
    if _PERIODS.search(question):
        return _PERIODS.sub(period, question, count=1)
    return f"{question.rstrip(' ?.')} {period}?"


def with_new_detail(message: str, previous: str) -> str | None:
    """"And for 2026?" keeps the previous question and changes only its period. The same for a kind of leave and
    for a day of the week. None for any other message.

    Nothing is taken from the previous answer: the completed question is checked and answered like a new one.
    """
    core = _message_core(message)
    if found := _ONLY_PERIOD.fullmatch(core):
        return _with_period(previous, found["period"])
    day = _ONLY_DAY.fullmatch(core)
    if day and len(re.findall(_DAY, previous, re.IGNORECASE)) == 1:  # with several days, is this one more or another one?
        return re.sub(_DAY, day["day"], previous, flags=re.IGNORECASE)
    # "Et les RTT ?" after a leave balance. "Et mes RTT ?" after the balance of somebody else changes the person too.
    kind, before = _ONLY_KIND.fullmatch(core), fold(previous)
    other_person = re.search(r"\b(mes|my)\b", core, re.IGNORECASE) and not _FIRST_PERSON.search(before)
    if kind and not other_person and _asks_leave_balance(before) and re.search(_LEAVE_KIND, previous, re.IGNORECASE):
        question = re.sub(_LEAVE_KIND, kind["kind"], previous, count=1, flags=re.IGNORECASE)
        return _with_period(question, kind["period"]) if kind["period"] else question
    return None


def asked_years(question: str) -> list[int]:
    """Years written in the question, or given relative to the reference date ("last year")."""
    text, today = fold(question), get_settings().reference_date.year
    years = {int(year) for year in re.findall(r"\b20\d\d\b", text)}
    years |= {today + shift for shift, pattern in _RELATIVE_YEARS if pattern.search(text)}
    return sorted(years)


def _asked_leave_type(text: str) -> str | None:
    paid, rtt = bool(_PAID.search(text)), bool(re.search(r"\brtt\b", text))
    return None if paid == rtt else "CP" if paid else "RTT"


def _asks_leave_balance(text: str) -> bool:
    return bool(_LEAVE.search(text) and _LEFT.search(text) and _HOW_MANY.search(text)
                and not _LEAVE_RULE.search(text) and not _OTHER_LEAVE.search(text))


# --- The asker's own salary ---

# Every word of the question must be here: "mon salaire minimum conventionnel" or "quand mon salaire augmente" is something else.
_OWN_SALARY_WORDS = set(
    "quel quelle est etait sera c'est combien est-ce que je j'ai ai ai-je gagne gagnais gagne-je gagner touche touchais percois "
    "percevais avais-je fin mon ma salaire remuneration de base annuel annuelle actuel actuelle actuellement brut brute fixe montant du le la l' "
    "ete paye payee par an en au a pour a-t-il a-t-elle moi peux-tu pouvez-vous me dire donner donne-moi dis-moi connaitre voir "
    "what what's is was were will be how much do did does i am are my salary pay base annual yearly current currently gross the "
    "amount of end earn earned earning make made get got paid received per year a in on at as for me tell show give can you please "
    "now today right aujourd'hui maintenant".split())
_OWN_SALARY = re.compile(r"\b(mon (salaire|remuneration)|ma remuneration|my (\w+ ){0,3}(salary|pay)"
                         r"|(gagne|gagnais|touche|touchais|percois|percevais)|ai-je (ete )?(gagne|touche|paye\w*|percu)"
                         r"|salaire (de base )?avais-je|i (earn|make|get paid)|(am|was) i (being )?paid)\b")
# "Combien ai-je gagné en 2024 ?" may be the money received, with raises and bonuses. Only the yearly rate is known here.
_MONEY_RECEIVED = re.compile(r"\b(ai-je|j'ai) (ete )?(gagne|touche|paye\w*|percu|recu)\b"
                             r"|\bdid i (earn|make|receive|get paid)\b|\bi (earned|made|received)\b|\bwas i paid\b")
_PER_YEAR = re.compile(r"\b(par an|per year|a year|annuel\w*|annual\w*|yearly|salaire|salary)\b")


def _asked_day(question: str) -> dt.date | None:
    """The day of a question about the past: the date, the end of the month, or the end of the year. None for today.

    Raises ValueError when the question gives several days.
    """
    today = get_settings().reference_date
    dates, rest = split_dates(question)
    years = asked_years(rest)
    months = {MONTHS[word] for word in re.findall(r"\w+", rest) if word in MONTHS}
    if len(dates) > 1 or len(years) > 1 or len(months) > 1 or dates and (years or months):
        raise ValueError("several periods")
    if dates:
        month, day, year = next(iter(dates))
        return dt.date(year or today.year, month, day)
    if not (years or months):
        return None
    year = years[0] if years else today.year
    month = next(iter(months), 12)
    if (year, month) == (today.year, today.month):
        return None
    return dt.date(year, month, calendar.monthrange(year, month)[1])


def own_salary_request(question: str) -> dict[str, Any] | None:
    """The arguments of get_my_salary, {"unclear_year": 2024} for the money received, or None for another question."""
    text = " ".join(split_dates(question)[1].split()).replace("’", "'")
    text = re.sub(rf"\b{_YEAR}\b", " ", text)
    words = set(re.findall(r"[a-z][a-z'-]*", text)) - set(MONTHS)
    if not _OWN_SALARY.search(text) and not _MONEY_RECEIVED.search(text) or not words <= _OWN_SALARY_WORDS:
        return None
    years = asked_years(question)
    if _MONEY_RECEIVED.search(text) and not _PER_YEAR.search(text):
        return {"unclear_year": years[0] if years else get_settings().reference_date.year - 1}
    if not years and words & {"fin", "end"}:  # the end of which year?
        return None
    try:
        return {"as_of": _asked_day(question)}
    except ValueError:
        return None


_GRADE_RANGE = re.compile(r"\b(fourchette|grille|bande|echelle|minimum|maximum|range|band|scale|min|max)\b")
_PAY = re.compile(r"\b(salaires?|salariale?|remuneration|salary|pay)\b")


def _asked_grade(question: str) -> str | None:
    """"Quelle est la fourchette de salaire du grade G5 ?" """
    text = fold(question)
    grades = set(re.findall(r"\bg\d\b", text))
    if len(grades) != 1 or not (_GRADE_RANGE.search(text) and _PAY.search(text)) or counts_people(text):
        return None
    about_people = re.search(r"\b(qui|who|whose|employes?|employees?|salaries?|people|mon|ma|my|moyen\w*|average)\b", text)
    return None if about_people else grades.pop().upper()


def fixed_tool(question: str, user: UserContext) -> tuple[str, dict[str, Any]] | None:
    """The tool and its arguments when the question is one of these, otherwise None."""
    if user.role == "manager" and asks_team_salary(question):
        return "get_my_team_salary", {}
    if grade := _asked_grade(question):
        return "get_grade_range", {"grade": grade}
    if (salary := own_salary_request(question)) is not None:
        return "get_my_salary", salary
    text = fold(question)
    if not _asks_leave_balance(text):
        return None
    arguments: dict[str, Any] = {"years": asked_years(question) or None, "leave_type": _asked_leave_type(text)}
    people = people_named(user, question)
    if len(people) == 1 and user.role != "employee":
        return "get_report_leave_balance", {"person": next(iter(people.values())), **arguments}
    if not people and _FIRST_PERSON.search(text) and not re.search(r"\b(equipe|team|collaborateurs|reports)\b", text):
        return "get_my_leave_balance", arguments
    return None
