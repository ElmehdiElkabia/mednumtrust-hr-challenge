"""From the definition of a company word to SQL conditions, and from there to a query that respects them.

HR teaches "un salarié embauché avant le 1er mars 2019 et toujours en poste". The dates and the presence in the company
are read here, without a model, so the answer does not depend on how the small model understood "avant". Everything
else in the definition stays in the prompt, and the names it contains must be in the query.
"""
from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass

import sqlglot
from sqlglot import exp

from company_words import mentions
from config import get_settings
from evidence import MONTHS
from guardrails import fold
from nl2sql.guard import SqlRejected, mentions_period

# --- Periods written in a definition ---

_MONTH = "|".join(MONTHS)
_DATE = (rf"(?:(?P<iso>(?:19|20)\d\d-\d\d-\d\d)|(?P<slash>\d{{1,2}}/\d{{1,2}}/(?:19|20)\d\d)"
         rf"|(?P<d1>\d{{1,2}})(?:er|st|nd|rd|th)? (?:of )?(?P<m1>{_MONTH}),? (?P<y1>(?:19|20)\d\d)"
         rf"|(?P<m2>{_MONTH}) (?P<d2>\d{{1,2}})(?:st|nd|rd|th)?,? (?P<y2>(?:19|20)\d\d)"
         rf"|(?P<m3>{_MONTH}) (?P<y3>(?:19|20)\d\d)|(?P<y4>(?:19|20)\d\d))(?!\d)")
_PLAIN_DATE = re.sub(r"\?P<\w+>", "?:", _DATE)
_FILLER = r"(?:(?:le|la|l'|the|en|in|annee|year|fin|end of|debut) )*"
_LINKS = (  # name, words before the date. The longest forms first: "on or after" before "after"
    ("from", r"(?:a partir (?:de|du|d')|a compter (?:de|du|d')|depuis|des|since|on or after|from|starting(?: from| on)?)"),
    ("until", r"(?:jusqu'(?:au|en|a)|au plus tard|on or before|until|up to|no later than)"),
    ("before", r"(?:avant|anterieure?s? (?:a|au)|before|prior to|earlier than)"),
    ("after", r"(?:apres|posterieure?s? (?:a|au)|after|later than)"),
    ("in", r"(?:au cours de|pendant|courant|durant|during|in|en|le|on)"),
)
_LINKED = re.compile("|".join(rf"(?P<{name}>\b{words} {_FILLER}(?={_PLAIN_DATE}))" for name, words in _LINKS))
_BETWEEN = re.compile(rf"\b(?:entre|between|from|du|de) {_FILLER}(?P<first>{_PLAIN_DATE}) (?:et|and|to|au|a) {_FILLER}(?P<last>{_PLAIN_DATE})")
_ONE_DATE = re.compile(_DATE)

_COLUMNS = (
    ("hire_date", re.compile(r"\b(embauch\w*|recrut\w*|arrive\w*|entre[es]*\b(?! le\b| \d)|rejoint\w*|joined|joining|hired|recruited|started|hire_date)\b")),
    ("termination_date", re.compile(r"\b(parti\w*|quitte\w*|sorti\w*|depart\w*|left|leaving|departed|termination_date(?! is))\b")),
    ("birth_date", re.compile(r"\b(nee?s?|naissance|born|birth\w*)\b")),
)
_STILL_HERE = re.compile(r"\b((toujours|encore|actuellement) (en poste|present\w*|salarie\w*|employe\w*|dans l'entreprise|chez)|en poste"
                         r"|actifs?|actives?|still (employed|working|here|with|in the company|at)|currently employed|termination_date is null)\b")
_SENIORITY = re.compile(
    r"\b(?P<sign>plus de|more than|over|au moins|at least|minimum|moins de|less than|under)"
    r" (?P<years>\d{1,2}) (?:ans|an|annees|years?) (?:\w+ ){0,2}?(?:d'anciennete|anciennete|of service|of seniority|seniority"
    r"|dans l'entreprise|chez|in the company|with the company|at)\b")
_NEGATION = re.compile(r"\b(sauf|hors|excepte|except|excluding|other than|autre que|pas|not|non|sans|without)\b")


@dataclass(frozen=True)
class Condition:
    """One condition on a date column of employees: low <= column < high. Without a bound: the column is empty."""
    column: str
    low: dt.date | None = None
    high: dt.date | None = None

    @property
    def is_empty(self) -> bool:
        return self.low is None and self.high is None

    def sql(self, alias: str) -> str:
        if self.is_empty:
            return f"{alias}.{self.column} IS NULL"
        parts = [f"{alias}.{self.column} >= '{self.low}'"] if self.low else []
        parts += [f"{alias}.{self.column} < '{self.high}'"] if self.high else []
        return " AND ".join(parts)


def _period(text: str) -> tuple[dt.date, dt.date] | None:
    """The first day of a date, a month or a year, and the day after its end."""
    if not (found := _ONE_DATE.search(text)):
        return None
    try:
        if found["iso"]:
            first = dt.date.fromisoformat(found["iso"])
        elif found["slash"]:
            day, month, year = map(int, found["slash"].split("/"))
            first = dt.date(year, month, day)
        elif found["y4"]:
            return dt.date(int(found["y4"]), 1, 1), dt.date(int(found["y4"]) + 1, 1, 1)
        elif found["y3"]:
            year, month = int(found["y3"]), MONTHS[found["m3"]]
            return dt.date(year, month, 1), dt.date(year + month // 12, month % 12 + 1, 1)
        else:
            first = dt.date(int(found["y1"] or found["y2"]), MONTHS[found["m1"] or found["m2"]], int(found["d1"] or found["d2"]))
    except ValueError:  # 31 February
        return None
    return first, first + dt.timedelta(days=1)


def _column_before(text: str, position: int) -> str | None:
    """The fact the date is about: the closest verb before it ("embauché avant ...")."""
    found = [(match.start(), column) for column, pattern in _COLUMNS for match in pattern.finditer(text, 0, position)]
    return max(found)[1] if found else None


def _years_before(day: dt.date, years: int) -> dt.date:
    try:
        return day.replace(year=day.year - years)
    except ValueError:  # 29 February
        return day.replace(year=day.year - years, day=28)


def conditions(definition: str) -> list[Condition]:
    """What the definition says about dates and presence. Nothing is guessed: an unclear date gives no condition."""
    text, found = fold(definition), []

    def add(position: int, low: dt.date | None, high: dt.date | None) -> None:
        if column := _column_before(text, position):
            found.append(Condition(column, low, high))

    rest = text
    for match in _BETWEEN.finditer(text):
        first, last = _period(match["first"]), _period(match["last"])
        if first and last:
            add(match.start(), first[0], last[1])
            rest = rest[:match.start()] + " " * len(match[0]) + rest[match.end():]
    for match in _LINKED.finditer(rest):
        if not (period := _period(rest[match.end():])):
            continue
        start, end = period
        low, high = {"from": (start, None), "until": (None, end), "before": (None, start), "after": (end, None),
                     "in": (start, end)}[match.lastgroup]
        add(match.start(), low, high)
    if match := _SENIORITY.search(text):
        limit = _years_before(get_settings().reference_date, int(match["years"]))
        day_after = limit + dt.timedelta(days=1)
        if re.match(r"plus|more|over", match["sign"]):
            found.append(Condition("hire_date", high=limit))
        elif re.match(r"moins|less|under", match["sign"]):
            found.append(Condition("hire_date", low=day_after))
        else:
            found.append(Condition("hire_date", high=day_after))
    if _STILL_HERE.search(text) and not any(c.column == "termination_date" for c in found):
        found.append(Condition("termination_date"))
    return list(dict.fromkeys(found))


def prompt_text(terms: dict[str, str]) -> str:
    """The learned words for the prompt, with the exact conditions when they are known."""
    lines = []
    for term, definition in terms.items():
        exact = " AND ".join(condition.sql("e") for condition in conditions(definition))
        lines.append(f"\"{term}\" is not a value in the database. It means: {definition.rstrip('.')}."
                     + (f" In SQL: employees e WHERE {exact}" if exact else ""))
    return "\n".join(lines)


# --- A query that respects the definition ---

def _conjuncts(node: exp.Expression) -> list[exp.Expression]:
    node = node.this if isinstance(node, exp.Paren) and isinstance(node.this, exp.And) else node
    return _conjuncts(node.left) + _conjuncts(node.right) if isinstance(node, exp.And) else [node]


def _only_column(node: exp.Expression, column: str) -> bool:
    columns = list(node.find_all(exp.Column))
    return bool(columns) and all(c.name.lower() == column for c in columns) and not node.find(exp.Select)


def _names_term(node: exp.Expression, terms: dict[str, str]) -> bool:
    """A filter such as title ILIKE '%Zéphyr%': the word is taken for a value."""
    if not isinstance(node, exp.EQ | exp.Like | exp.ILike | exp.In):
        return False
    return any(literal.is_string and any(mentions(literal.this, term) for term in terms) for literal in node.find_all(exp.Literal))


_LIST = re.compile(r"\b(et|ou|and|or|versus|vs)\b|,")


def apply_definitions(sql: str, question: str, terms: dict[str, str]) -> str:
    """The same query with the exact conditions of the learned words.

    A filter that takes the word for a value is removed. When the question gives no period of its own, the dates
    written by the model come from the definition: they are replaced by the exact ones.
    """
    if not terms:
        return sql
    asked = [term for term in terms if mentions(question, term)]
    if len(asked) > 1 and _LIST.search(fold(question)):
        raise SqlRejected(f"Only one of these words can be counted at a time: {', '.join(asked)}.", "several_definitions")
    try:
        query = sqlglot.parse_one(sql, dialect="postgres")
    except sqlglot.errors.SqlglotError:
        return sql  # check_sql gives the reason
    wanted = [condition for definition in terms.values() for condition in conditions(definition)]
    if not isinstance(query, exp.Select):
        if wanted:
            raise SqlRejected("Write one simple SELECT query.", "definition_shape")
        return sql
    where = query.args.get("where")
    kept = [node for node in _conjuncts(where.this) if not _names_term(node, terms)] if where else []
    aliases = [table.alias_or_name for table in (query.args["from_"].this, *(join.this for join in query.args.get("joins") or []))
               if isinstance(table, exp.Table) and table.name.lower() == "employees"] if query.args.get("from_") else []
    if wanted:
        if len(aliases) != 1:
            exact = " AND ".join(condition.sql("e") for condition in wanted)
            raise SqlRejected(f"Read the table employees e once and keep only: {exact}.", "definition_missing")
        own_period = mentions_period(question)
        for column in {condition.column for condition in wanted}:
            emptiness = [node for node in kept if _only_column(node, column) and node.find(exp.Is)]
            dates = [node for node in kept if _only_column(node, column) and node not in emptiness]
            kept = [node for node in kept if node not in emptiness and (own_period or node not in dates)]
        kept += [sqlglot.parse_one(condition.sql(aliases[0]), dialect="postgres") for condition in wanted]
    if kept:
        query.set("where", exp.Where(this=exp.and_(*kept)))
    elif where:
        query.set("where", None)
    return query.sql(dialect="postgres")


_VALUES = re.compile(r"\b(paris|lyon|tunis|cdi|cdd|g[1-8])\b")


def check_definitions(sql: str, terms: dict[str, str]) -> None:
    """The places, contracts and grades of a definition must be in the query too."""
    for term, definition in terms.items():
        text = fold(definition)
        if _NEGATION.search(text):  # "hors CDD": the query may list the others
            continue
        literals = " ".join(fold(literal.this) for literal in sqlglot.parse_one(sql, dialect="postgres").find_all(exp.Literal))
        if missing := sorted(set(_VALUES.findall(text)) - set(_VALUES.findall(literals))):
            raise SqlRejected(f"\"{term}\" means {definition} Filter on {', '.join(missing)} too.", "definition_missing")
