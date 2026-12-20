#!/usr/bin/env bash
# Real reader and trusted connections. Never assume the reader from a privileged login.
set -uo pipefail
source "$(dirname "$0")/lib.sh"

EMP="${OSIRIS_TEST_EMPLOYEE_ID:?}"
HR="${OSIRIS_TEST_HR_ADMIN_ID:?}"
FORMER="$(super_val "SELECT min(employee_id) FROM public.employees WHERE status = 'terminated'")"
LEAVE="$(super_val "SELECT min(employee_id) FROM public.employees WHERE status = 'on_leave'")"

section "Caller eligibility (R1)"
for login in osiris_web osiris_ai; do
  for id in "$FORMER" 999999999; do
    out="$(as_identity "$login" "$id" hr_admin "SELECT 1;")"; st=$?
    expect_error "$login rejects former or unknown caller $id even as HR" "$out" "$st" "unknown employee"
  done
  expect_eq "$login accepts a caller on leave" on_leave \
    "$(as_identity "$login" "$LEAVE" employee "SELECT status FROM secure.employees WHERE employee_id = $LEAVE;")"
done
expect_eq "on-leave reader has own salary access" "$LEAVE" \
  "$(as_reader "$LEAVE" employee "SELECT DISTINCT employee_id FROM salaries;")"

section "Reader login and authorization boundary"
expect_eq "reader defaults to read-only" on "$(sql_as osiris_reader <<<"SHOW transaction_read_only;")"
expect_eq "role reset stays on the reader login" "osiris_reader|osiris_reader" \
  "$(as_reader "$EMP" employee "RESET ROLE; SET ROLE NONE; SELECT session_user, current_user;")"
for role in osiris_ai osiris_admin osiris_web osiris_ingestion "$POSTGRES_SUPERUSER"; do
  out="$(sql_as osiris_reader <<<"SET ROLE $role;")"; st=$?
  expect_error "reader cannot assume $role" "$out" "$st"
done
out="$(sql_as osiris_ai <<<"SET ROLE osiris_reader;")"; st=$?
expect_error "AI cannot switch into reader" "$out" "$st"
out="$(sql_as osiris_reader <<<"SET SESSION AUTHORIZATION osiris_ai;")"; st=$?
expect_error "reader cannot become trusted session user" "$out" "$st"
expect_eq "reader lacks USAGE on all private schemas" 0 \
  "$(sql_as osiris_reader <<<"SELECT count(*) FROM pg_namespace WHERE nspname IN ('app','public','secure_internal','learning','knowledge','nl2sql','monitoring','evaluation','osiris_meta','extensions') AND has_schema_privilege(oid, 'USAGE');")"
out="$(as_reader "$EMP" employee "SELECT secure.reader_signature(pg_current_xact_id());")"; st=$?
expect_error "reader cannot issue signatures" "$out" "$st"
out="$(sql_as osiris_ai <<<"SELECT secure.reader_signature(pg_current_xact_id());")"; st=$?
expect_error "issuer requires a verified caller" "$out" "$st" "missing authorization context"
out="$(as_reader_no_identity "SELECT secure.bind_reader_identity($HR, 'hr_admin', NULL);")"; st=$?
expect_error "missing signature rejected" "$out" "$st" "invalid reader authorization"
out="$(sql_as osiris_reader <<SQL
BEGIN READ ONLY;
$(reader_authorization "$EMP" employee)
SELECT secure.bind_reader_identity($EMP, 'hr_admin', :'signature');
SQL
)"; st=$?
expect_error "signature cannot authorize another role" "$out" "$st" "invalid reader authorization"
out="$(sql_as osiris_reader <<SQL
BEGIN READ WRITE;
$(reader_authorization "$EMP" employee)
SELECT secure.bind_reader_identity($EMP, 'employee', :'signature');
SQL
)"; st=$?
expect_error "binding requires read-only transaction" "$out" "$st" "fresh read-only"
out="$(as_reader "$EMP" employee "SELECT secure.bind_reader_identity($HR, 'hr_admin', 'fake');")"; st=$?
expect_error "second binding rejected" "$out" "$st" "fresh read-only"

section "Pooled reader transaction isolation"
for finish in COMMIT ROLLBACK; do
  expect_eq "HR, replayed settings, employee, no identity after $finish" "t
0
$EMP
0" "$(sql_as osiris_reader <<SQL
$(reader_setup "$HR" hr_admin)
SELECT count(DISTINCT employee_id) > 1 FROM salaries;
$finish;
BEGIN READ ONLY;
SELECT pg_current_xact_id() \g /dev/null
SET LOCAL osiris.employee_id = '$HR';
SET LOCAL osiris.role = 'hr_admin';
SET LOCAL osiris.identity_signature = :'signature';
SELECT count(*) FROM salaries;
ROLLBACK;
$(reader_setup "$EMP" employee)
SELECT DISTINCT employee_id FROM salaries;
$finish;
SELECT count(*) FROM employee_directory;
SQL
)"
done
out="$(sql_as osiris_reader <<SQL
$(reader_setup "$HR" hr_admin)
ROLLBACK;
BEGIN READ ONLY;
SELECT pg_current_xact_id() \g /dev/null
SELECT secure.bind_reader_identity($HR, 'hr_admin', :'signature');
SQL
)"; st=$?
expect_error "binding a previous transaction's signature fails" "$out" "$st" "invalid reader authorization"

summary "reader identity"
