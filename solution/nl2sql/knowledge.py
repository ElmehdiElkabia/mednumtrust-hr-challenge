"""What the model needs to write SQL: table descriptions, business rules and question/SQL examples.

Everything comes from data/nl2sql_seed, plus our own rules.json, examples.json and table_topics.json.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from guardrails import fold
from nl2sql.guard import TABLES
from tools.keyword_search import bm25_ranking, fuse
from tools.vector_tools import embed_texts

SEED = Path(__file__).resolve().parent.parent.parent / "data" / "nl2sql_seed"
HERE = Path(__file__).resolve().parent
DIRECT_TABLES = 3  # tables always kept because their own description matches the question
MAX_TABLES = 6
MY_PROFILE = ("my_profile(hire_date, contract_type, job_title, job_family, grade, status_label, is_manager, "
              "department, site, country, work_mode, fte) -- one row: the person asking")
# "note moyenne par site": without the table sites, the model looks for the site where it is not. Employees and
# departments are always given.
_BY = r"\b(?:par|by|per|chaque|each|every) "
_DIMENSIONS = {
    "sites": re.compile(rf"\bsites?\b|{_BY}(?:ville|pays|city|country|office|location)\b"),
    "job_positions": re.compile(rf"{_BY}(?:poste|metier|famille|grade|job|position)\b"),
}


def grouping_tables(question: str) -> set[str]:
    """The tables that hold the names a question groups by."""
    return {table for table, pattern in _DIMENSIONS.items() if pattern.search(fold(question))}


@dataclass(frozen=True)
class Entry:
    text: str  # what is compared with the question
    sql: str
    tables: frozenset[str]
    vector: tuple[float, ...]


@dataclass(frozen=True)
class Table:
    document: str  # name and columns, for the prompt
    topics: str  # what the table is about, in both languages
    vector: tuple[float, ...]


@dataclass(frozen=True)
class Knowledge:
    tables: dict[str, Table]
    examples: list[Entry]
    rules: list[Entry]


@dataclass(frozen=True)
class Context:
    """The part of the knowledge selected for one question."""
    tables: list[str]
    examples: list[Entry]
    rules: list[Entry]
    best_similarity: float


def _with_current_salaries(sql: str) -> str:
    """The seed examples compute the current salary with a long subquery. The view gives it directly."""
    shorter = re.sub(r"^WITH cur AS \(.+?\)\) SELECT", "SELECT", sql)
    return sql if shorter == sql else shorter.replace("FROM cur ", "FROM current_salaries cur ")


def _tables_in(sql: str) -> frozenset[str]:
    return frozenset(TABLES & set(re.findall(r"\w+", sql.lower())))


def _table_documents() -> dict[str, str]:
    """One compact line per table. Restricted tables are not in TABLES, so they are never described."""
    documents = {}
    text = (SEED / "data_dictionary.md").read_text(encoding="utf-8")
    for section in re.split(r"^## ", text, flags=re.MULTILINE)[1:]:
        name = section.split("\n", 1)[0].strip()
        if name not in TABLES:
            continue
        columns = []
        for column, description in re.findall(r"^\| (\w+) \| [^|]+ \| (.+?) \|$", section, re.MULTILINE):
            if (name, column) == ("employees", "status"):  # not in the view, see 004_hr_views.sql
                continue
            if column == "Field" or column.endswith("_id"):
                if column != "Field":
                    columns.append(column)
                continue
            short = description if len(description) <= 75 else description[:75].rsplit(" ", 1)[0]
            columns.append(f"{column} ({short.rstrip('.')})")
        documents[name] = f"{name}({', '.join(columns)})"
    documents["my_profile"] = MY_PROFILE
    documents["trainings"] += " -- find one with title ILIKE '%word%'"
    documents["turnover"] = "turnover(year (number), departures, headcount_january_1, turnover_pct) -- one row per year, whole company"
    documents["current_salaries"] = "current_salaries(employee_id, base_salary (gross annual EUR), bonus_target_pct)"
    return documents


@lru_cache(maxsize=1)
def load_knowledge() -> Knowledge:
    seed = [json.loads(line) for line in (SEED / "examples.jsonl").read_text(encoding="utf-8").splitlines() if line]
    for example in seed:
        example["sql"] = _with_current_salaries(example["sql"])
    examples = seed + json.loads((HERE / "examples.json").read_text(encoding="utf-8"))
    rules = json.loads((HERE / "rules.json").read_text(encoding="utf-8"))
    rules = [rule for key, rule in rules.items() if key != "_comment"]
    documents = _table_documents()
    topics = json.loads((HERE / "table_topics.json").read_text(encoding="utf-8"))
    texts = [e["question"] for e in examples] + [r["topics"] for r in rules] + [topics[name] for name in documents]
    vectors = [tuple(v) for v in embed_texts(texts)]
    return Knowledge(
        tables={name: Table(document, topics[name], vector)
                for (name, document), vector in zip(documents.items(), vectors[len(examples) + len(rules):])},
        examples=[Entry(e["question"], e["sql"].rstrip(";"), _tables_in(e["sql"]), v)
                  for e, v in zip(examples, vectors)],
        rules=[Entry(r["topics"], r["sql"], _tables_in(r["sql"]), v)
               for r, v in zip(rules, vectors[len(examples):])],
    )


def tables_with_column(column: str) -> list[str]:
    """Where a column is, to correct a query that looks for it in the wrong table."""
    return [name for name, table in load_knowledge().tables.items()
            if re.search(rf"[(,] ?{re.escape(column)}\b(?=[ ,)])", table.document)]


def _similarity(first: tuple[float, ...], second: list[float]) -> float:
    # The embedding model returns unit vectors, so the dot product is the cosine similarity.
    return sum(a * b for a, b in zip(first, second))


def _closest(entries: list[Entry], vector: list[float], count: int) -> list[tuple[float, Entry]]:
    scored = [(_similarity(entry.vector, vector), entry) for entry in entries]
    return sorted(scored, key=lambda pair: pair[0], reverse=True)[:count]


def _rank_tables(question: str, vector: list[float], tables: dict[str, Table]) -> list[str]:
    """Tables whose own description matches the question, by meaning and by words."""
    names = list(tables)
    by_meaning = sorted(range(len(names)), key=lambda i: _similarity(tables[names[i]].vector, vector), reverse=True)
    by_word = bm25_ranking(question, {i: f"{name} {tables[name].topics}" for i, name in enumerate(names)})
    return [names[i] for i in fuse(by_word, by_meaning)]


def retrieve(question: str, personal: bool = True) -> Context:
    """personal: the question is about the person asking. Their own row, my_profile, is a trap for the other questions."""
    knowledge = load_knowledge()
    vector = embed_texts([question])[0]
    examples = _closest(knowledge.examples, vector, 3)
    # Rules are found by meaning and by the words they define ("cadre", "turnover").
    by_meaning = [knowledge.rules.index(rule) for _, rule in _closest(knowledge.rules, vector, 4)]
    by_word = bm25_ranking(question, {i: rule.text for i, rule in enumerate(knowledge.rules)})
    rules = [knowledge.rules[i] for i in fuse(by_word, by_meaning)[:4]]
    names = [rule for rule in knowledge.rules if "departments.code" in rule.sql]  # department names: always useful
    ranking = _rank_tables(question, vector, knowledge.tables)
    suggested = set(ranking[:DIRECT_TABLES]) | examples[0][1].tables
    for entry in [example for _, example in examples[1:]] + rules:
        suggested |= entry.tables
    # The best of all suggestions, in the order of their own descriptions. Employees and departments are in most queries.
    tables = {"employees", "departments", *examples[0][1].tables,
              *[name for name in ranking if name in suggested][:MAX_TABLES], *grouping_tables(question)}
    if not personal:
        tables.discard("my_profile")
    return Context(
        tables=[table.document for name, table in knowledge.tables.items() if name in tables],
        examples=[entry for _, entry in examples],
        rules=[rule for rule in rules if rule not in names] + names,
        best_similarity=round(examples[0][0], 3),
    )
