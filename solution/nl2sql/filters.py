"""Filters that the question does not ask for.

The small model copies conditions from the rules and the examples: "stage = 'applied'" when the question is about all the
applications, "contract_type IN ('CDI', 'CDD')" in a headcount. The query is valid and the number is wrong, so nothing shows
the mistake. The meaning of these columns leaves no doubt: without a word about them in the question, the filter goes away.
"""
from __future__ import annotations

import re

import sqlglot
from sqlglot import exp

from auth import UserContext
from database import transaction
from guardrails import fold
from nl2sql.guard import SqlRejected

# Column: the words of a question that can ask for a filter on it.
_ASKED_BY = {
    "contract_type": r"cdi|cdd|stag\w+|altern\w+|apprenti\w*|contrats?|contracts?|permanent\w*|fixed.term|interns?\w*|apprentic\w*|titulaires?",
    "work_mode": r"teletrav\w+|distance|distanciel|presentiel|hybrid\w*|remote\w*|sur site|on.?site|office|bureau|home|work modes?|mode de travail",
    "stage": r"etapes?|stades?|stages?|statuts?|status|refus\w*|reject\w*|rejet\w*|retenu\w*|embauch\w*|recrut\w*|hired?|hires|entretiens?"
             r"|interview\w*|offres?|offers?|present?selection\w*|screen\w*|cours|progress|attente|pending|process\w*|pipeline|abouti\w*",
    "is_manager": r"manag\w+|encadr\w+|responsables?|chefs?|lead\w*|dirige\w*|direct\w+|heads?|supervis\w+|boss\w*",
    "gender": r"femmes?|hommes?|women|woman|men|man|females?|males?|sexes?|genres?|genders?|feminin\w*|masculin\w*|parite|mixite",
    "termination_reason": r"demission\w*|resign\w*|licenci\w*|dismiss\w*|fired|laid|ruptures?|retrait\w*|retire\w*|fins? de|motifs?|raisons?"
                          r"|reasons?|volontaire\w*|voluntar\w*|pourquoi|why|quit|quitte\w*|cdd",
}
_ASKED = {column: re.compile(rf"\b(?:{words})\b") for column, words in _ASKED_BY.items()}
# Pay is compared between employees on CDI and CDD only: this is a rule of the company (R5, R14), not a filter too many.
_PAY = {"salaries", "current_salaries", "salary_grid"}
_TESTS = (exp.EQ, exp.NEQ, exp.In, exp.Like, exp.ILike, exp.GT, exp.GTE, exp.LT, exp.LTE, exp.Not, exp.Or, exp.Paren)


def _column(test: exp.Expression) -> str | None:
    """The only column of a test against fixed values."""
    names = {column.name.lower() for column in test.find_all(exp.Column)}
    return names.pop() if isinstance(test, _TESTS) and len(names) == 1 and not test.find(exp.Select) else None


def drop_unasked(sql: str, question: str) -> str:
    """The query without the filters on these columns that no word of the question asks for."""
    asked = fold(question)
    unasked = {column for column, words in _ASKED.items() if not words.search(asked)}
    try:
        query = sqlglot.parse_one(sql, dialect="postgres")
    except sqlglot.errors.SqlglotError:
        return sql  # check_sql gives the reason
    if {table.name.lower() for table in query.find_all(exp.Table)} & _PAY:
        unasked.discard("contract_type")
    changed = False
    for where in list(query.find_all(exp.Where)):
        tests = list(where.this.flatten()) if isinstance(where.this, exp.And) else [where.this]
        kept = [test for test in tests if _column(test) not in unasked]
        if len(kept) < len(tests):
            changed = True
            where.set("this", exp.and_(*kept, copy=False)) if kept else where.pop()
    return query.sql(dialect="postgres") if changed else sql


# --- A value looked for in the wrong place ---

_NAMES = {"sites": ("name", "city", "country"), "departments": ("name", "code"), "job_positions": ("title", "job_family", "grade")}
Values = dict[tuple[str, str], tuple[str, ...]]


_values: Values = {}


def reference_values(user: UserContext) -> Values:
    """The names of the sites, departments and jobs. They are the same for every role, so they are read once."""
    if not _values:
        with transaction(user) as conn:
            _values.update({(table, column): tuple(str(row[0]) for row in conn.execute(f"SELECT DISTINCT {column} FROM hr.{table}").fetchall())
                            for table, columns in _NAMES.items() for column in columns})
    return _values


def _matches(value: str, pattern: str) -> bool:
    parts = [re.escape(part) for part in fold(pattern).split("%")]
    return re.fullmatch(".*".join(parts), fold(value)) is not None


def _table_of(column: exp.Column, tables: dict[str, str]) -> str:
    """The table of a column. Without an alias, the only table of the query it is written in, which can be a nested one."""
    if column.table:
        return tables.get(column.table, "")
    query = column.find_ancestor(exp.Select)
    sources = [query.args["from_"].this, *(join.this for join in query.args.get("joins") or [])] if query and query.args.get("from_") else []
    return sources[0].name.lower() if len(sources) == 1 and isinstance(sources[0], exp.Table) else ""


def check_values(sql: str, question: str, values: Values) -> None:
    """Refuse "departments.name = 'Paris'": no row has it, and the answer would be a false zero.

    A word of the question that exists nowhere is accepted: for an unknown department, zero is the right count.
    """
    query, asked = sqlglot.parse_one(sql, dialect="postgres"), fold(question)
    tables = {table.alias_or_name: table.name.lower() for table in query.find_all(exp.Table)}
    for test in query.find_all(exp.EQ, exp.In, exp.Like, exp.ILike):
        column = next(test.find_all(exp.Column), None)
        if column is None or test.find(exp.Select):
            continue
        place = (_table_of(column, tables), column.name.lower())
        if place not in values:
            continue
        for literal in test.find_all(exp.Literal):
            word = literal.this
            if any(_matches(value, word) for value in values[place]):
                continue
            name = ".".join(place)
            if found := [".".join(other) for other, known in values.items() if any(_matches(value, word) for value in known)]:
                raise SqlRejected(f"'{word}' is a value of {found[0]}, not of {name}.", "wrong_place")
            if fold(word).strip("% ") not in asked:
                raise SqlRejected(f"{name} has no value '{word}', and the question does not give it. Remove this filter.", "invented_value")
