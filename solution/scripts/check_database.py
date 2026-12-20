"""Phase 2 database check. Run: .venv/bin/python scripts/check_database.py

Security probes only ask whether access is refused (SELECT 1 ... LIMIT 0). They never read
restricted data. Everything created for a test is removed again.
"""
from __future__ import annotations

import os
import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

SOLUTION_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SOLUTION_DIR))

import psycopg  # noqa: E402
from psycopg import errors, sql  # noqa: E402

from auth import UserContext  # noqa: E402
from check_environment import report, results, safe  # noqa: E402
from config import DatabaseSetupSettings, get_settings  # noqa: E402
from database import DatabaseError, check_health, close_pool, get_pool, transaction  # noqa: E402
from demo_agent_tools import load_personas  # noqa: E402
from pgvector import Vector  # noqa: E402
from pgvector.psycopg import register_vector  # noqa: E402
from setup_database import REFERENCE_DB, hr_table_names, postgres_counts, reference_counts  # noqa: E402
from temporary_documents import temporary_documents  # noqa: E402
from tools.registry import TOOLS, ToolError, execute_tool, tool_schemas  # noqa: E402
from tools.sql_tools import get_active_employee_count, get_my_leave_balance  # noqa: E402
from tools.vector_tools import embedding_dimension, search_documents  # noqa: E402

NOT_PERMITTED = "This database operation is not permitted."
APP_ROLES = ["chatbot_ro", "knowledge_writer"]
OPEN_TABLES = {"leave_balances", "leave_types"}  # the only HR tables chatbot_ro may read
ALL_ROLES = ["employee", "manager", "hr_admin"]
PERSONAS: dict[str, UserContext] = {}  # filled by main()
OTHER_SESSIONS: list[int] = []  # sessions of a running API, also filled by main()


# --- Helpers ---

def connect_kwargs(user: str, password: str) -> dict[str, Any]:
    s = get_settings()
    return {"host": s.db_host, "port": s.db_port, "dbname": s.db_name, "user": user,
            "password": password, "connect_timeout": s.db_connect_timeout}


@contextmanager
def admin_connection() -> Iterator[psycopg.Connection]:
    admin = DatabaseSetupSettings()
    with psycopg.connect(**connect_kwargs(admin.db_admin_user, admin.db_admin_password.get_secret_value()),
                         autocommit=True, application_name="mnt_check_admin") as conn:
        yield conn


def reader_connection() -> psycopg.Connection:
    """A direct chatbot_ro connection, outside the pool."""
    s = get_settings()
    return psycopg.connect(**connect_kwargs(s.db_user, s.db_password.get_secret_value()),
                           application_name="mnt_check_probe")


def refused(statement: str | sql.Composable, user: UserContext | None = None) -> bool:
    """True when the pooled connection refuses the statement with the 'not permitted' message."""
    try:
        with transaction(user) as conn:
            conn.execute(statement)
            conn.rollback()  # reached only if the statement was wrongly allowed
    except DatabaseError as exc:
        return str(exc) == NOT_PERMITTED
    return False


def reference_value(query: str, *params: Any) -> Any:
    with sqlite3.connect(f"file:{REFERENCE_DB}?mode=ro", uri=True) as db:
        return db.execute(query, params).fetchone()[0]


def remaining_cp_from_reference(user: UserContext) -> float:
    year = get_settings().reference_date.year
    return float(reference_value(
        "SELECT accrued_days + carried_over_days - taken_days FROM leave_balances"
        " WHERE employee_id = ? AND year = ? AND leave_type_code = 'CP'", user.employee_id, year))


def cp_balance(result: dict[str, Any]) -> float | None:
    return next((b["remaining_days"] for b in result["balances"] if b["code"] == "CP"), None)


@contextmanager
def single_connection_pool() -> Iterator[None]:
    """Temporarily make the pool hold one connection, so every use is a reuse."""
    names = ("DB_POOL_MIN_SIZE", "DB_POOL_MAX_SIZE")
    saved = {n: os.environ.get(n) for n in names}
    close_pool()
    os.environ.update({"DB_POOL_MIN_SIZE": "1", "DB_POOL_MAX_SIZE": "1"})
    get_settings.cache_clear()
    try:
        yield
    finally:
        close_pool()
        for n, value in saved.items():
            if value is None:
                os.environ.pop(n, None)
            else:
                os.environ[n] = value
        get_settings.cache_clear()


# --- Checks. The first docstring line is the name shown in the report. ---

def check_connection() -> None:
    """PostgreSQL connection"""
    health = check_health()
    ok = health["connected"] and health["role"] == get_settings().db_user and not health["is_superuser"]
    report("PostgreSQL connection", ok, str(health) if not ok else
           f"{health['postgres_version']} as {health['role']} ({health['latency_ms']} ms)")


def check_pgvector() -> None:
    """pgvector"""
    with transaction() as conn:
        version = conn.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'").fetchone()
        far, same = conn.execute(
            "SELECT '[1,0]'::vector <=> '[0,1]'::vector, '[1,2]'::vector <=> '[1,2]'::vector").fetchone()
    report("pgvector", bool(version) and abs(far - 1) < 1e-6 and abs(same) < 1e-6,
           f"version {version[0] if version else 'missing'}, cosine distance {far:.2f} (orthogonal) and {same:.2f} (identical)")


def check_roles() -> None:
    """Database roles"""
    with admin_connection() as conn:
        rows = conn.execute(
            "SELECT rolname, rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication,"
            " EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member = r.oid),"
            " EXISTS (SELECT 1 FROM pg_class c WHERE c.relowner = r.oid)"
            " FROM pg_roles r WHERE rolname = ANY(%s)", (APP_ROLES,)).fetchall()
    problems = [f"{name} is missing" for name in APP_ROLES if name not in {r[0] for r in rows}]
    for name, privileged, member, owner in rows:
        problems += [f"{name}: {what}" for what, bad in
                     (("has elevated attributes", privileged), ("is a member of a role", member),
                      ("owns objects", owner)) if bad]
    report("Database roles", not problems, "; ".join(problems) or "no elevated attributes, no memberships, no owned objects")


def check_hr_tables() -> None:
    """HR tables exist"""
    expected = hr_table_names()
    with admin_connection() as conn:
        missing = [t for t in expected if conn.execute("SELECT to_regclass(%s)", (f"public.{t}",)).fetchone()[0] is None]
    report("HR tables exist", not missing, f"{len(expected) - len(missing)}/{len(expected)}" + (f", missing {missing}" if missing else ""))


def check_row_counts() -> None:
    """Reference row counts"""
    tables = hr_table_names()
    with admin_connection() as conn:
        actual = postgres_counts(conn, tables)
        active = conn.execute("SELECT count(*) FILTER (WHERE termination_date IS NULL), count(*) FROM employees").fetchone()
    reference = reference_counts(tables)
    ref_active = reference_value("SELECT count(*) FROM employees WHERE termination_date IS NULL")
    wrong = [t for t in tables if actual[t] != reference[t]]
    ok = not wrong and active == (ref_active, reference["employees"])
    report("Reference row counts", ok,
           f"{len(tables)} tables, {sum(actual.values())} rows (reference {sum(reference.values())}); "
           f"employees {active[1]} (reference {reference['employees']}), active {active[0]} (reference {ref_active})"
           + (f"; differ: {wrong}" if wrong else ""))


def check_pool() -> None:
    """Connection pool"""
    def one_query(_: int) -> int:
        with transaction() as conn:
            return conn.execute("SELECT pg_sleep(0.3), pg_backend_pid()").fetchone()[1]

    maximum = get_settings().db_pool_max_size
    with ThreadPoolExecutor(maximum * 2) as pool:
        pids = set(pool.map(one_query, range(maximum * 2)))
    size = get_pool().get_stats()["pool_size"]
    report("Connection pool", len(pids) <= maximum and size <= maximum,
           f"{maximum * 2} concurrent queries used {len(pids)} connections (pool size {size}, maximum {maximum})")


def check_read_only() -> None:
    """Read-only enforcement"""
    writes = [
        "INSERT INTO leave_types SELECT * FROM leave_types WHERE false",
        "UPDATE leave_types SET label = label WHERE false",
        "DELETE FROM leave_types WHERE false",
        "CREATE TABLE phase2_probe (id integer)",
        "CREATE TEMP TABLE phase2_probe (id integer)",
    ]
    not_refused = [w.split()[0] + " " + w.split()[1] for w in writes if not refused(w)]
    with transaction() as conn:
        mode = conn.execute("SHOW transaction_read_only").fetchone()[0]
    report("Read-only: pooled connection", mode == "on" and not not_refused,
           f"transaction_read_only={mode}, " + ("all 5 write statements refused" if not not_refused else f"allowed: {not_refused}"))

    # Turn the safety setting off: privileges alone must still protect the data.
    allowed = []
    with reader_connection() as conn:
        role_default = conn.execute("SHOW default_transaction_read_only").fetchone()[0]
        conn.execute("SET default_transaction_read_only = off")
        conn.commit()
        state = conn.execute("SHOW default_transaction_read_only").fetchone()[0]
        for statement in writes:
            try:
                conn.execute(statement)
                allowed.append(statement.split()[0])
            except errors.InsufficientPrivilege:
                pass
            except psycopg.Error as exc:
                allowed.append(f"{statement.split()[0]} ({type(exc).__name__})")
            conn.rollback()
    report("Read-only: privileges without the setting", role_default == "on" and state == "off" and not allowed,
           f"role default={role_default}, then switched {state}: writes still refused" if not allowed else f"not refused by privileges: {allowed}")


def check_restricted_tables() -> None:
    """Restricted tables"""
    restricted = [t for t in hr_table_names() if t not in OPEN_TABLES]
    allowed = [t for t in restricted if not refused(sql.SQL("SELECT 1 FROM {} LIMIT 0").format(sql.Identifier(t)))]
    report("Restricted tables denied", not allowed, f"{len(restricted)} tables refused" if not allowed else f"readable: {allowed}")
    for table in ("employee_private", "app_config"):
        report(f"Restricted table {table}", table not in allowed, "refused" if table not in allowed else "READABLE")


def check_catalog_privileges() -> None:
    """Privileges in the catalog"""
    leaks = []
    with admin_connection() as conn:
        for role in APP_ROLES:
            for table in hr_table_names():
                if role == "chatbot_ro" and table in OPEN_TABLES:
                    continue
                row = conn.execute(
                    "SELECT has_table_privilege(%(r)s, %(t)s, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'),"
                    " has_any_column_privilege(%(r)s, %(t)s, 'SELECT, INSERT, UPDATE, REFERENCES')",
                    {"r": role, "t": f"public.{table}"}).fetchone()
                if any(row):
                    leaks.append(f"{role}.{table}")
    report("Privileges in the catalog", not leaks, "no table or column privileges on restricted tables" if not leaks else f"privileges: {leaks}")


def check_isolation() -> None:
    """Employee data isolation"""
    problems, shown = [], []
    for role in ("employee", "manager"):
        user = PERSONAS[role]
        with transaction(user) as conn:
            owners = {r[0] for r in conn.execute("SELECT employee_id FROM leave_balances").fetchall()}
        if owners != {user.employee_id}:
            problems.append(f"{role} sees {len(owners)} employees")
        expected = remaining_cp_from_reference(user)
        got = cp_balance(get_my_leave_balance(user))
        shown.append(f"{role} {user.employee_id}: {got}")
        if got is None or abs(got - expected) > 1e-9:
            problems.append(f"{role} balance {got} != reference {expected}")
    for label, user in (("no identity", None), ("unknown employee", UserContext(employee_id=999999, role="employee"))):
        with transaction(user) as conn:
            if conn.execute("SELECT count(*) FROM leave_balances").fetchone()[0] != 0:
                problems.append(f"{label} sees rows")
    headcount = get_active_employee_count(PERSONAS["employee"])["active_employees"]
    ref_headcount = reference_value("SELECT count(*) FROM employees WHERE termination_date IS NULL")
    if headcount != ref_headcount:
        problems.append(f"headcount {headcount} != reference {ref_headcount}")
    report("Employee data isolation", not problems,
           "; ".join(problems) or f"own rows only, no identity sees nothing; CP balances {', '.join(shown)}; headcount {headcount} matches the reference")


def check_no_context_leak() -> None:
    """No identity leak between uses"""
    user = PERSONAS["employee"]
    identity = "SELECT current_setting('app.employee_id', true), (SELECT count(*) FROM leave_balances)"
    problems = []
    with single_connection_pool():
        with transaction(user) as conn:
            inside = conn.execute(identity).fetchone()
            pid = conn.execute("SELECT pg_backend_pid()").fetchone()[0]
        with transaction() as conn:
            after = conn.execute(identity).fetchone()
            same_pid = conn.execute("SELECT pg_backend_pid()").fetchone()[0] == pid
        if not same_pid:
            problems.append("the connection was not reused, so the test proves nothing")
        if inside[0] != str(user.employee_id) or inside[1] == 0:
            problems.append("identity was not applied")
        if after[0] not in (None, "") or after[1] != 0:
            problems.append("identity survived the transaction")
        try:
            with transaction(user):
                raise ValueError("simulated failure")
        except ValueError:
            pass
        with transaction() as conn:
            if conn.execute(identity).fetchone() != (after[0], 0):
                problems.append("identity survived an exception")
        with transaction() as conn:
            baseline = conn.execute("SELECT current_setting('statement_timeout')").fetchone()[0]
            conn.execute("SET statement_timeout = 1234")
        with transaction() as conn:
            if conn.execute("SELECT current_setting('statement_timeout')").fetchone()[0] != baseline:
                problems.append("a session-level SET survived")
    report("No identity leak between uses", not problems,
           "; ".join(problems) or "one connection reused; identity and SET cleared")


def check_statement_timeout() -> None:
    """Statement timeout"""
    configured = get_settings().db_statement_timeout_ms
    with transaction() as conn:
        active = int(conn.execute("SELECT setting FROM pg_settings WHERE name = 'statement_timeout'").fetchone()[0])
    start, message = time.time(), ""
    try:
        with transaction() as conn:
            conn.execute("SET LOCAL statement_timeout = 200")
            conn.execute("SELECT pg_sleep(3)")
    except DatabaseError as exc:
        message = str(exc)
    elapsed = time.time() - start
    ok = active == configured and message == "The database query timed out." and elapsed < 2.5
    report("Statement timeout", ok, f"active {active} ms (configured {configured} ms); slow query cancelled after {elapsed:.1f}s: {message!r}")


def check_embedding_dimension() -> None:
    """Embedding dimensions"""
    live = embedding_dimension()
    with transaction() as conn:
        column = conn.execute(
            "SELECT atttypmod FROM pg_attribute WHERE attrelid = 'public.embeddings'::regclass AND attname = 'embedding'"
        ).fetchone()[0]
    rejected = False
    admin = DatabaseSetupSettings()
    with psycopg.connect(**connect_kwargs(admin.db_writer_user, admin.db_writer_password.get_secret_value())) as conn:
        register_vector(conn)
        try:
            conn.execute("INSERT INTO embeddings (chunk_id, embedding, embedding_model) VALUES (0, %s, 'probe')",
                         (Vector([0.1, 0.2, 0.3]),))
        except psycopg.DataError:
            rejected = True
        conn.rollback()
    report("Embedding dimensions", live == column and rejected,
           f"model gives {live}, column holds {column}; wrong-size vector {'rejected' if rejected else 'ACCEPTED'}")


def check_vector_storage_and_search() -> None:
    """Vector insertion, search and visibility"""
    everyone = ALL_ROLES
    question = "Combien de jours de congé payé puis-je poser pour un mariage ?"
    docs = [
        {"name": "relevant", "title": "Congés pour événements familiaux", "allowed_roles": everyone,
         "content": "Un salarié a droit à quatre jours de congé payé à l'occasion de son mariage."},
        {"name": "unrelated", "title": "Sécurité informatique", "allowed_roles": everyone,
         "content": "Les mots de passe doivent être changés tous les trois mois et ne jamais être partagés."},
        {"name": "archived", "title": "Ancienne règle", "status": "archived", "allowed_roles": everyone,
         "content": "Un salarié a droit à deux jours de congé payé à l'occasion de son mariage (règle abrogée)."},
        {"name": "restricted", "title": "Cas particuliers RH", "allowed_roles": ["hr_admin"],
         "content": "Pour un mariage, la direction RH peut accorder des jours de congé payé supplémentaires."},
        {"name": "no_roles", "title": "Sans rôles",
         "content": "Le mariage d'un salarié ouvre droit à des jours de congé payé."},
        {"name": "malformed_roles", "title": "Rôles mal formés", "allowed_roles": {"employee": False},
         "content": "Le mariage ouvre droit à des jours de congé payé selon l'ancienneté."},
        {"name": "other_model", "title": "Autre modèle", "allowed_roles": everyone, "embedding_model": "other-model-name",
         "content": "Un salarié a droit à quatre jours de congé payé à l'occasion de son mariage."},
    ]
    with temporary_documents(docs) as prefix:
        def names_for(role: str) -> list[str]:
            found = search_documents(PERSONAS[role], question)["results"]
            return [r["source_id"].removeprefix(prefix) for r in found if r["source_id"].startswith(prefix)]

        employee, admin = names_for("employee"), names_for("hr_admin")
        # Straight on the tables: the policies must hold without the filters of the search query.
        with transaction(PERSONAS["employee"]) as conn:
            visible = {r[0].removeprefix(prefix) for r in conn.execute(
                "SELECT source_id FROM documents WHERE starts_with(source_id, %s)", (prefix,)).fetchall()}
            chunks, vectors = (conn.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in ("document_chunks", "embeddings"))
            joined = conn.execute("SELECT count(*) FROM embeddings e JOIN document_chunks c ON c.id = e.chunk_id"
                                  " JOIN documents d ON d.id = c.document_id").fetchone()[0]
        with transaction() as conn:
            anonymous = conn.execute("SELECT (SELECT count(*) FROM documents) + (SELECT count(*) FROM document_chunks)"
                                     " + (SELECT count(*) FROM embeddings)").fetchone()[0]
    ranking_ok = employee[:1] == ["relevant"]
    hidden_ok = not {"archived", "restricted"} & set(employee) and "archived" not in admin
    report("Vector insertion and search ranking", ranking_ok, f"employee ranking: {employee}")
    report("Archived and role-restricted documents hidden", hidden_ok and "restricted" in admin,
           f"employee sees {employee}; hr_admin sees {admin}")
    policies_ok = (visible == {"relevant", "unrelated", "other_model"}
                   and chunks == vectors == joined and anonymous == 0)
    report("Document row-level security", policies_ok,
           f"visible to the employee: {sorted(visible)}; chunks {chunks}, embeddings {vectors}, all from visible documents; "
           f"without identity: {anonymous} rows")
    report("Embeddings of another model are ignored", "other_model" not in employee and "other_model" not in admin,
           "the search only compares vectors of the configured model")


def check_tool_execution() -> None:
    """Registered tool execution"""
    arguments = {"search_documents": {"question": "politique de télétravail"},
                 "query_hr_data": {"question": "Combien y a-t-il de sites ?"},
                 "get_report_leave_balance": {"person": "Lucas Fournier"},
                 "get_grade_range": {"grade": "G5"}}
    problems, count = [], 0
    for role, user in PERSONAS.items():
        names = [s["function"]["name"] for s in tool_schemas(user)]
        if "check_database_health" in names:
            problems.append(f"{role} is offered the diagnostics tool")
        for name in names:
            count += 1
            result = execute_tool(name, arguments.get(name, {}), user)
            if not isinstance(result, dict) or not result:
                problems.append(f"{role}/{name} returned nothing")
    report("Registered tool execution", not problems and count > 0, "; ".join(problems) or f"{count} calls across 3 roles succeeded")


def check_rejections() -> None:
    """Invalid tool calls rejected"""
    user, marker = PERSONAS["employee"], "zzmarkerzz"
    bad_calls = {
        "unknown tool": ("drop_everything", {}),
        "diagnostics tool": ("check_database_health", {}),
        "extra employee_id": ("get_my_leave_balance", {"employee_id": marker}),
        "hostile argument name": ("get_my_leave_balance", {marker: 1}),
        "role argument": ("get_active_employee_count", {"role": marker}),
        "arguments not an object": ("get_my_leave_balance", f"employee_id={marker}"),
        "arguments as a list": ("get_my_leave_balance", [marker]),
        "over-long question": ("search_documents", {"question": "a" * 501}),
        "empty question": ("search_documents", {"question": "   "}),
    }
    problems = []
    for label, (name, arguments) in bad_calls.items():
        try:
            execute_tool(name, arguments, user)
            problems.append(f"{label} was accepted")
        except ToolError as exc:
            if marker in str(exc):
                problems.append(f"{label}: the error echoes the value")
    report("Invalid tool calls rejected", not problems, "; ".join(problems) or f"{len(bad_calls)} bad calls refused, values not echoed")


def check_sql_injection() -> None:
    """SQL injection resistance"""
    tables = hr_table_names() + ["documents", "document_chunks", "embeddings"]
    with admin_connection() as conn:
        before = postgres_counts(conn, tables)
    # The role is the only text bound next to SQL in transaction(). Skip validation to send a hostile one.
    hostile = "x', true); SELECT set_config('app.employee_id', '1', true); --"
    with transaction(UserContext.model_construct(employee_id=PERSONAS["employee"].employee_id, role=hostile)) as conn:
        bound_role, bound_id = conn.execute(
            "SELECT current_setting('app.user_role'), current_setting('app.employee_id')").fetchone()
    bound_as_text = bound_role == hostile and bound_id == str(PERSONAS["employee"].employee_id)
    attacks = ["'; DROP TABLE documents; --", "x'); DELETE FROM leave_balances; --", "1 OR 1=1; TRUNCATE employees"]
    for text in attacks:
        search_documents(PERSONAS["employee"], text)
    with admin_connection() as conn:
        after = postgres_counts(conn, tables)
    report("SQL injection resistance", bound_as_text and before == after,
           f"hostile identity text stored literally: {bound_as_text}; {len(attacks)} hostile questions treated as text; "
           f"{len(tables)} tables unchanged")


def check_cleanup() -> None:
    """Connection cleanup"""
    close_pool()
    user = get_settings().db_user
    remaining = -1
    with admin_connection() as conn:
        for _ in range(10):
            remaining = conn.execute(
                "SELECT count(*) FROM pg_stat_activity WHERE usename = %s AND application_name = 'mnt_rh_assistant' "
                "AND pid <> ALL(%s)", (user, OTHER_SESSIONS)).fetchone()[0]
            if remaining == 0:
                break
            time.sleep(0.5)
    report("Connection cleanup", remaining == 0, f"{remaining} application sessions left after close_pool()")


# --- Main ---

def main() -> int:
    try:
        PERSONAS.update(load_personas())
        get_settings()
    except Exception as exc:
        report("Settings and personas", False, safe(exc))
        return 1
    try:
        DatabaseSetupSettings()
        has_admin = True
    except Exception as exc:
        has_admin, reason = False, safe(exc)

    if has_admin:
        with admin_connection() as conn:
            OTHER_SESSIONS.extend(pid for (pid,) in conn.execute("SELECT pid FROM pg_stat_activity"))

    checks = [
        (check_connection, False), (check_pgvector, False), (check_roles, True), (check_hr_tables, True),
        (check_row_counts, True), (check_pool, False), (check_read_only, False), (check_restricted_tables, False),
        (check_catalog_privileges, True),
        (check_isolation, False), (check_no_context_leak, False), (check_statement_timeout, False),
        (check_embedding_dimension, True), (check_vector_storage_and_search, True), (check_tool_execution, False),
        (check_rejections, False), (check_sql_injection, True), (check_cleanup, True),
    ]
    for check, needs_admin in checks:
        name = check.__doc__.splitlines()[0]
        if needs_admin and not has_admin:
            report(name, None, f"needs .env.admin ({reason})")
            continue
        try:
            check()
        except Exception as exc:
            report(name, False, safe(exc))
    close_pool()
    print(f"\nTotal: {sum(results)}/{len(results)} passed")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
