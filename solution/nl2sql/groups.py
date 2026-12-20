"""Statistics for employees and managers: every number needs at least five people behind it.

A count or an average is returned only when the database finds five different people in its group.
The shape of these queries is restricted, because a condition inside COUNT() or a subquery can hide
a small group behind a large one. Lists of the directory are not statistics and stay as they are.
"""
from __future__ import annotations

from sqlglot import exp

# Rows of these views belong to one person each, whose records the user may read one by one.
RECORDS = {"salaries", "current_salaries", "leave_requests", "leave_balances", "training_enrollments",
           "performance_reviews"}
PEOPLE = RECORDS | {"employees"}
GROUP_CHECK = "chatbot.enough_people"
_STATISTICS = (exp.Count, exp.Sum, exp.Avg)
_PLAIN = (exp.Star, exp.Column, exp.Identifier, exp.Literal, exp.Distinct, exp.Add, exp.Sub, exp.Paren)


class UnsupportedStatistic(ValueError):
    """The message tells the model what to write instead."""


def _conditions(node: exp.Expression | None) -> list[exp.Expression]:
    """The conditions joined by AND: all of them are true for every row."""
    if node is None:
        return []
    node = node.unnest()
    if isinstance(node, exp.And):
        return _conditions(node.left) + _conditions(node.right)
    return [node]


def _own_statistics(select: exp.Select) -> list[exp.AggFunc]:
    return [found for found in select.find_all(exp.AggFunc) if found.parent_select is select]


class _Statistic:
    """One SELECT with totals, and the tables about people it reads."""

    def __init__(self, select: exp.Select) -> None:
        self.select = select
        joins = select.args.get("joins") or []
        sources = [select.args["from_"].this, *(join.this for join in joins)]
        if not all(isinstance(source, exp.Table) for source in sources):
            raise UnsupportedStatistic("Read the tables directly: no subquery in FROM.")
        self.people = {s.alias_or_name.lower(): s.name.lower() for s in sources if s.name.lower() in PEOPLE}
        self.joins = joins
        where = select.args.get("where")
        self.conditions = _conditions(where.this if where else None)
        for join in joins:
            if not join.side:  # the condition of an outer join does not filter the rows
                self.conditions += _conditions(join.args.get("on"))

    def person_of(self, node: exp.Expression, column: str = "employee_id") -> str | None:
        """The alias when the node is <alias>.<column> of a table about people."""
        if not isinstance(node, exp.Column) or node.name.lower() != column:
            return None
        alias = node.table.lower() or (next(iter(self.people)) if len(self.people) == 1 else "")
        return alias if alias in self.people else None

    def _equalities(self) -> list[tuple[exp.Expression, exp.Expression]]:
        pairs = [(c.left, c.right) for c in self.conditions if isinstance(c, exp.EQ)]
        return pairs + [(right, left) for left, right in pairs]

    def is_about_one_person(self, employee_id: int) -> bool:
        """The user's own rows, or the records of one person, who can be read line by line anyway."""
        equalities = self._equalities()
        own = {self.person_of(left) for left, right in equalities
               if isinstance(right, exp.Literal) and right.this == str(employee_id)}
        named = {column: {self.person_of(left, column) for left, right in equalities if isinstance(right, exp.Literal)}
                 for column in ("employee_id", "first_name", "last_name")}
        one_found = {self.person_of(left) for left, right in equalities if isinstance(right, exp.Subquery)}
        known = (own | named["employee_id"] | one_found | (named["first_name"] & named["last_name"])) - {None}
        for _ in self.people:  # e.employee_id = l.employee_id: the same person in both tables
            known |= {self.person_of(left) for left, right in equalities if self.person_of(right) in known} - {None}
        return known == set(self.people) and bool(own - {None} or RECORDS & set(self.people.values()))

    def check_shape(self) -> None:
        for statistic in _own_statistics(self.select):
            if not isinstance(statistic, _STATISTICS) or isinstance(statistic.parent, exp.Filter):
                raise UnsupportedStatistic("Use only COUNT, SUM or AVG, without FILTER.")
            inside = [node for node in statistic.walk() if node is not statistic]
            if not all(isinstance(node, _PLAIN) for node in inside):
                raise UnsupportedStatistic("Use only a column inside COUNT, SUM or AVG: put conditions in WHERE.")
            if not isinstance(statistic, exp.Count) and any(
                    isinstance(node, exp.Column) and node.name.lower().endswith("_id") for node in inside):
                raise UnsupportedStatistic("Do not add up identifiers.")
        for join in self.joins:
            # "employees LEFT JOIN departments ON ... AND code = 'X'" counts a small group among everybody.
            if join.side and (join.side != "LEFT" or join.this.name.lower() not in PEOPLE):
                raise UnsupportedStatistic("Use JOIN instead of an outer join.")
        group = self.select.args.get("group")
        if group and group.find(exp.Rollup, exp.Cube, exp.GroupingSets):
            raise UnsupportedStatistic("Use a simple GROUP BY.")

    def counted(self) -> list[str]:
        """The tables whose people are counted. In "e JOIN m ON m.employee_id = e.manager_id", m is only a label."""
        used = {self.person_of(column, column.name.lower())
                for statistic in _own_statistics(self.select) for column in statistic.find_all(exp.Column)}
        labels = {self.person_of(left) for left, right in self._equalities()
                  if isinstance(right, exp.Column) and right.name.lower() in ("manager_id", "head_employee_id")}
        return sorted(set(self.people) - (labels - used)) or sorted(self.people)


def limit_to_groups(query: exp.Expression, employee_id: int) -> None:
    """Add the five-person condition to a query with totals about people. Raises UnsupportedStatistic."""
    if not any(table.name.lower() in PEOPLE for table in query.find_all(exp.Table)):
        return
    if query.find(exp.Window):
        raise UnsupportedStatistic("Do not use window functions.")
    with_totals = [select for select in query.find_all(exp.Select) if _own_statistics(select)]
    if not with_totals:
        return
    if with_totals != [query] or query.args.get("with_"):
        raise UnsupportedStatistic("Write one SELECT with the totals: no WITH, no UNION, no total in a subquery.")
    statistic = _Statistic(query)
    if not statistic.people:
        raise UnsupportedStatistic("Join the table about people instead of reading it in a subquery.")
    if statistic.is_about_one_person(employee_id):
        return
    statistic.check_shape()
    people = [exp.Count(this=exp.Distinct(expressions=[exp.column("employee_id", table=alias)]))
              for alias in statistic.counted()]
    smallest = people[0] if len(people) == 1 else exp.Least(this=people[0], expressions=people[1:])
    query.having(exp.func(GROUP_CHECK, smallest), copy=False)
