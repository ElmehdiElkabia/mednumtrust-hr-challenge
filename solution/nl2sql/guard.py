"""Check generated SQL before it runs. Only plain SELECT queries on the hr views are accepted.

This is the second lock. The first one is in the database: the hr views filter rows on the identity
of the transaction, and the chatbot account can read neither the HR tables nor the private ones.
"""
from __future__ import annotations

import re
from collections.abc import Iterable

import sqlglot
from sqlglot import exp
from sqlglot.errors import SqlglotError

from auth import UserContext
from config import get_settings
from guardrails import fold
from intents import counts_people
from nl2sql.groups import UnsupportedStatistic, limit_to_groups

MAX_ROWS = 200
TABLES = {
    "sites", "departments", "job_positions", "salary_grid", "employees", "salaries", "leave_types",
    "leave_requests", "leave_balances", "trainings", "training_enrollments", "performance_reviews",
    "job_postings", "applications", "my_profile", "current_salaries", "turnover",
}
# Tables about individuals. The views return only the rows the user may read, so a general question
# ("average salary") would silently be answered from a few rows. It is refused instead.
OWN_ROWS_ONLY = {
    "employee": {"salaries", "current_salaries", "leave_requests", "leave_balances",
                 "training_enrollments", "performance_reviews"},
    "manager": {"salaries", "current_salaries"},
}
# Columns of hr.employees that are empty for colleagues unless the user is HR.
HR_COLUMNS = {"gender", "birth_date", "hire_date", "termination_reason", "contract_type", "work_mode", "fte"}

# sqlglot also represents AND, OR, EXISTS and CASE as functions.
_FUNCTIONS = (
    exp.And, exp.Or, exp.Exists, exp.Case, exp.If, exp.Coalesce, exp.Nullif, exp.Cast,
    exp.Count, exp.Sum, exp.Avg, exp.Min, exp.Max, exp.Round, exp.Abs, exp.Ceil, exp.Floor,
    exp.Lower, exp.Upper, exp.Trim, exp.Concat, exp.Extract, exp.TimestampTrunc, exp.DateTrunc,
    exp.RowNumber, exp.Rank, exp.DenseRank, exp.CurrentDate,
)
_CAST_TYPES = set(exp.DataType.NUMERIC_TYPES) | set(exp.DataType.TEXT_TYPES) | {exp.DataType.Type.DATE}
_FORBIDDEN = (exp.Into, exp.Lock, exp.Parameter, exp.Placeholder, exp.Command, exp.DDL, exp.DML)


class SqlRejected(Exception):
    """The query is not acceptable. The message goes back to the model so that it can correct it.

    `reason` is a short code for the logs. It never contains a value.
    """

    def __init__(self, message: str, reason: str = "not_allowed") -> None:
        super().__init__(message)
        self.reason = reason


class AccessDenied(Exception):
    """The question needs data this user may not read."""


class GroupTooSmall(AccessDenied):
    """The statistic exists, but for fewer than five people."""


def _check_functions(query: exp.Expression) -> None:
    for node in query.walk():
        if isinstance(node, exp.Select | exp.SetOperation | exp.Subquery):
            continue
        if isinstance(node, _FORBIDDEN):
            raise SqlRejected("Only a simple SELECT query is allowed.")
        if isinstance(node, exp.Func) and not isinstance(node, _FUNCTIONS):
            raise SqlRejected(f"The function {node.sql_name()} is not allowed.")
        if isinstance(node, exp.Cast) and node.to.this not in _CAST_TYPES:
            raise SqlRejected("This type conversion is not allowed.")


def _check_tables(query: exp.Expression) -> set[str]:
    """Accept known tables only and point each of them to the hr schema. Returns their names."""
    ctes = {cte.alias.lower() for cte in query.find_all(exp.CTE)}
    if ctes & TABLES:
        raise SqlRejected("A WITH query must not have the name of a table.")
    if any(clause.args.get("recursive") for clause in query.find_all(exp.With)):
        raise SqlRejected("Recursive queries are not allowed.")
    used = set()
    for table in query.find_all(exp.Table):
        name = table.name.lower()
        if table.catalog or table.db.lower() not in ("", "hr"):
            raise SqlRejected("Do not write a schema before the table name.")
        if name in ctes and not table.db:
            continue
        if name not in TABLES:
            raise SqlRejected(f"Unknown table. Use only: {', '.join(sorted(TABLES))}.", "unknown_table")
        used.add(name)
        table.set("db", exp.to_identifier("hr"))
    if not used:
        raise SqlRejected("The query must read a table.")
    return used


def _check_grouping(query: exp.Expression) -> None:
    """"SELECT AVG(x) ... GROUP BY y" returns numbers without their meaning: usually a copied GROUP BY."""
    group = query.args.get("group")
    if not isinstance(query, exp.Select) or group is None:
        return
    # "AVG(x) AS average ... GROUP BY average" is never valid: the small model means one value.
    totals = {column.alias for column in query.expressions if column.alias and column.find(exp.AggFunc)}
    totals |= {str(place) for place, column in enumerate(query.expressions, 1) if column.find(exp.AggFunc)}
    group.set("expressions", [part for part in group.expressions if part.sql() not in totals])
    if not group.expressions:
        query.set("group", None)
        return
    shown = {part.sql() for column in query.expressions for part in (column, column.unalias())}
    shown |= {column.alias for column in query.expressions if column.alias}
    missing = [part.sql() for part in group.expressions if part.sql() not in shown and not part.is_int]
    if len(missing) == len(group.expressions):
        raise SqlRejected(f"The query groups by {missing[0]} but does not return it. "
                          "Remove GROUP BY if the question asks for one value, or return this column.", "grouping")


def _filters_on(query: exp.Expression, employee_id: int) -> bool:
    for condition in query.find_all(exp.EQ):
        sides = (condition.left, condition.right)
        column = next((s for s in sides if isinstance(s, exp.Column)), None)
        value = next((s for s in sides if isinstance(s, exp.Literal)), None)
        if column is not None and value is not None:
            if column.name.lower() == "employee_id" and value.this == str(employee_id):
                return True
    return False


def _check_access(query: exp.Expression, tables: set[str], user: UserContext) -> None:
    if user.role == "hr_admin":
        return
    if tables & {"applications", "turnover"}:
        raise AccessDenied
    if tables & OWN_ROWS_ONLY[user.role] and not _filters_on(query, user.employee_id):
        raise AccessDenied
    columns = {column.name.lower() for column in query.find_all(exp.Column)}
    if columns & HR_COLUMNS and "my_profile" not in tables and not _filters_on(query, user.employee_id):
        raise AccessDenied


# Not the domain of an e-mail address.
_COMPANY = re.compile(r"(?:\b(?P<where>chez|à|a)\s+|\b(?P<english>at|in|of|for|from|within|by|does|is|has)\s+)?(?<![@\w.-])MedNumTrust(?!\w|\.\w)",
                      re.IGNORECASE)


def without_company_name(question: str) -> str:
    """"chez MedNumTrust" becomes "dans l'entreprise": the small model cut the name into "Med" and "NumTrust", a person."""
    return _COMPANY.sub(lambda found: "dans l'entreprise" if found["where"] else
                        f"{found['english']} the company" if found["english"] else "l'entreprise", question)


def check_names(sql: str, question: str, terms: Iterable[str] = ()) -> None:
    """Refuse a filter on a person the question does not name: the small model sometimes invents one.

    Whole words are compared: "Dub" is not a name of the question about Dubois.
    """
    asked = fold(question)
    for term in terms:  # a learned word is not a name
        asked = asked.replace(fold(term), "")
    for condition in sqlglot.parse_one(sql, dialect="postgres").find_all(exp.EQ, exp.In, exp.Like, exp.ILike):
        columns = {column.name.lower() for column in condition.find_all(exp.Column)}
        if columns and columns <= {"first_name", "last_name"}:
            for value in condition.find_all(exp.Literal):
                name = fold(value.this).strip("% ")
                if not re.search(rf"(?<!\w){re.escape(name)}(?!\w)", asked):
                    raise SqlRejected(f"The question does not name {value.this}. Remove this filter.", "invented_name")


_PERIOD = re.compile(
    r"\b((19|20)\d\d|annees?|ans?|years?|mois|months?|trimestres?|quarters?|semestres?|semaines?|weeks?|hier|yesterday|today"
    r"|aujourd'hui|actuel\w*|current\w*|now|maintenant|moment|derniere?s?|last|prochaine?s?|next|recent\w*|depuis|since"
    r"|avant|before|apres|after|cours|venir|upcoming|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre"
    r"|novembre|decembre|january|february|march|april|may|june|july|august|september|october|november|december)\b")
_DATE_LITERAL = re.compile(r"\d{4}-\d\d-\d\d")


def mentions_period(question: str) -> bool:
    return bool(_PERIOD.search(fold(question)))


def check_period(sql: str, question: str) -> None:
    """Refuse a date range when the question gives no period: copied from an example, it silently drops rows."""
    if mentions_period(question):
        return
    today = get_settings().reference_date.isoformat()
    for condition in sqlglot.parse_one(sql, dialect="postgres").find_all(exp.GT, exp.GTE, exp.LT, exp.LTE, exp.Between):
        dates = [literal.this for literal in condition.find_all(exp.Literal) if _DATE_LITERAL.fullmatch(literal.this)]
        if any(date != today for date in dates):
            raise SqlRejected("The question gives no period. Remove the filter on dates.", "invented_period")


_EARNS = re.compile(
    r"\b(?:gagn\w+|touch\w+|percoiv\w+|paye\w*|salaires?(?: \w+){0,2}|earn\w*|mak(?:e|es|ing)|paid|salar(?:y|ies)(?: \w+){0,2})"
    r" (?P<sign>plus de|plus que|more than|over|above|superieurs? a|higher than|greater than"
    r"|moins de|moins que|less than|under|below|inferieurs? a|lower than)"
    r" ?(?:€|eur)? ?(?P<amount>\d{1,3}(?:[ ,.]\d{3})+|\d+)(?P<thousands> ?k\b)?")
_LESS = re.compile(r"moins|less|under|below|inferieur|lower")
_EXECUTIVE = re.compile(r"(?<!non-)(?<!non )\bcadres?\b")


def pay_condition(question: str) -> tuple[str, int] | None:
    """(">", 120000) for "qui gagne plus de 120 000 euros ?"."""
    if not (found := _EARNS.search(fold(question))):
        return None
    amount = int(re.sub(r"\D", "", found["amount"])) * (1000 if found["thousands"] else 1)
    return ("<" if _LESS.search(found["sign"]) else ">"), amount


def check_pay(sql: str, question: str) -> None:
    """What people earn is their own base salary, not a limit of their grade. Such a query runs and gives wrong names."""
    if not (condition := pay_condition(question)):
        return
    sign, amount = condition
    query = sqlglot.parse_one(sql, dialect="postgres")
    right = {">": exp.GT, "<": exp.LT}[sign]
    compared = any(isinstance(test.this, exp.Column) and test.this.name.lower() == "base_salary"
                   and isinstance(test.expression, exp.Literal) and float(test.expression.this) == amount
                   for test in query.find_all(right))
    columns = {column.name.lower() for column in query.find_all(exp.Column)}
    if not compared or columns & {"min_salary", "max_salary"}:
        raise SqlRejected(f"Compare the salary of each person: cur.base_salary {sign} {amount}. Do not use salary_grid.", "pay_meaning")
    if _EXECUTIVE.search(fold(question)) and not ({"grade", "status_label"} & columns):
        raise SqlRejected("Keep only cadres: job_positions.grade IN ('G5','G6','G7','G8').", "pay_meaning")


_HOW_MANY = re.compile(r"\b(combien|how many|nombre (total )?d)\b")
_WHICH = re.compile(r"\b(which|quel(le)?s?)\b")
_BY_GROUP = re.compile(r"\b(par|by|per|each|every|chaque|chacune?|selon|repartition|breakdown|split)\b")


def total_only(sql: str, question: str) -> str:
    """Drop a GROUP BY that the question does not ask for, instead of asking the model for a new query.

    "How many people finished X?" asks for one number. So does "What is the average salary of managers?" when
    the query returns only numbers, without saying which group each one is about.
    """
    asked = fold(question)
    if _BY_GROUP.search(asked):
        return sql
    try:
        query = sqlglot.parse_one(sql, dialect="postgres")
    except sqlglot.errors.SqlglotError:
        return sql  # check_sql gives the reason
    if not isinstance(query, exp.Select) or not query.args.get("group") or query.args.get("having"):
        return sql
    totals = [column for column in query.expressions if column.find(exp.AggFunc)]
    ranked = query.args.get("order") or query.args.get("limit")  # "Which grade earns the most?" needs its groups
    unnamed = len(totals) == len(query.expressions) and not ranked
    if len(totals) != 1 or not (unnamed or _HOW_MANY.search(asked) and not _WHICH.search(asked)):
        return sql
    query.set("expressions", totals)
    for part in ("group", "order", "limit"):
        query.set(part, None)
    return query.sql(dialect="postgres")


# Tables with one row or more for each person, and the columns that only the table employees has.
_ABOUT_A_PERSON = {"salaries", "current_salaries", "leave_requests", "leave_balances", "training_enrollments", "performance_reviews"}
_ONLY_IN_EMPLOYEES = {"site_id", "department_id", "position_id", "manager_id", "gender", "birth_date", "hire_date",
                      "termination_date", "contract_type", "work_mode", "fte", "first_name", "last_name"}
# A department and a job have no site: the person has one. Not for job postings, which have their own.
_PLACES = {"departments": {"site_id", "position_id"}, "job_positions": {"site_id", "department_id"}}
_POSTINGS = {"job_postings", "applications"}


def join_employees(sql: str) -> str:
    """Add the join that the small model forgets: "performance_reviews r JOIN sites s ON s.site_id = r.site_id".

    A review, a leave request or a salary belongs to a person, and the person to a site. The same for the site of a
    department ("d.site_id"), a column that does not exist. The rest of the query is unchanged.
    """
    try:
        query = sqlglot.parse_one(sql, dialect="postgres")
    except sqlglot.errors.SqlglotError:
        return sql  # check_sql gives the reason
    source = query.args.get("from_")
    if not isinstance(query, exp.Select) or source is None or not isinstance(source.this, exp.Table):
        return sql
    joins = query.args.get("joins") or []
    tables = {table.alias_or_name: table.name.lower() for table in (source.this, *(join.this for join in joins))
              if isinstance(table, exp.Table)}
    places = {} if _POSTINGS & set(tables.values()) else _PLACES
    lost = [column for column in query.find_all(exp.Column)
            if column.name.lower() in (_ONLY_IN_EMPLOYEES if (name := tables.get(column.table)) in _ABOUT_A_PERSON else places.get(name, ()))]
    people = [alias for alias, name in tables.items() if name == "employees"]
    if not lost or len(people) > 1:  # two people: which one is meant is not known
        return sql
    person = people[0] if people else None
    if person is None:
        owner = source.this.alias_or_name
        if tables[owner] not in _ABOUT_A_PERSON or "e" in tables:
            return sql
        person = "e"
        join = sqlglot.parse_one(f"SELECT 1 FROM x JOIN employees e ON e.employee_id = {owner}.employee_id", dialect="postgres")
        query.set("joins", [*join.args["joins"], *joins])
    for column in lost:
        column.set("table", exp.to_identifier(person))
    return query.sql(dialect="postgres")


def check_count(sql: str, question: str) -> None:
    """"How many women ...?" is answered by a count, never by an average or a gap copied from a rule."""
    if not counts_people(fold(question)):
        return
    query = sqlglot.parse_one(sql, dialect="postgres")
    columns = {column.name.lower() for column in query.find_all(exp.Column)}
    if not query.find(exp.Count, exp.Sum) and not columns & {"headcount_january_1", "departures", "headcount"}:
        raise SqlRejected("The question asks how many: return COUNT(*) with the filters of the question, and no average.", "not_a_count")


_HIRED = re.compile(r"\b(embauche\w*|recrutee?s?|recrues?|arrive(e|s|es)|hired|hires|joined|joiners?)\b")
_STILL_HERE = re.compile(r"\b(actifs?|actives?|active|encore|toujours|still|actuel\w*|current\w*|now|en poste|present(e?s)?)\b")


def hired_then(sql: str, question: str) -> str:
    """"How many people were hired in 2025?" also counts those who left since: a hire is an event.

    The small model adds "termination_date IS NULL" to every question about employees. The filter stays when the
    question asks for people who are still here, and in a headcount at a date (there it is inside an OR).
    """
    asked = fold(question)
    if not _HIRED.search(asked) or _STILL_HERE.search(asked):
        return sql
    try:
        query = sqlglot.parse_one(sql, dialect="postgres")
    except sqlglot.errors.SqlglotError:
        return sql  # check_sql gives the reason
    for where in list(query.find_all(exp.Where)):
        tests = list(where.this.flatten()) if isinstance(where.this, exp.And) else [where.this]
        if not any(column.name.lower() == "hire_date" for test in tests for column in test.find_all(exp.Column)):
            continue
        kept = [test for test in tests if not (isinstance(test, exp.Is) and isinstance(test.expression, exp.Null)
                                               and isinstance(test.this, exp.Column) and test.this.name.lower() == "termination_date")]
        if kept and len(kept) < len(tests):
            where.set("this", exp.and_(*kept, copy=False))
    return query.sql(dialect="postgres")


def check_sql(sql: str, user: UserContext) -> str:
    """Return the query to run, rebuilt from its syntax tree, or raise."""
    try:
        statements = sqlglot.parse(sql, dialect="postgres")
    except SqlglotError:
        raise SqlRejected("The SQL could not be parsed.", "syntax") from None
    if len(statements) != 1 or not isinstance(statements[0], exp.Select | exp.SetOperation):
        raise SqlRejected("Write exactly one SELECT query.")
    query = statements[0]
    _check_functions(query)
    _check_grouping(query)
    tables = _check_tables(query)
    _check_access(query, tables, user)
    if user.role != "hr_admin":
        try:
            limit_to_groups(query, user.employee_id)
        except UnsupportedStatistic as exc:
            raise SqlRejected(str(exc), "statistic_shape") from None
    limit = query.args.get("limit")
    size = limit.expression if limit is not None else None
    if not (isinstance(size, exp.Literal) and size.is_int and int(size.this) <= MAX_ROWS):
        query = query.limit(MAX_ROWS)
    return query.sql(dialect="postgres", comments=False)
