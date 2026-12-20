-- 0100 — Original HRIS core schema and data. Runs as osiris_admin, once.
--
-- Uses the supplied files directly (read-only mount at /osiris/data/hris):
--   data/hris/schema.sql   -> unchanged core tables and relationships
--   data/hris/csv/*.csv    -> original data (empty unquoted field = NULL)
-- Unlike scripts/load_postgres.py this never drops anything: if a core table
-- already exists without a ledger entry, initialization stops and nothing
-- is changed (the whole init runs in one transaction).

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sites', 'departments', 'job_positions', 'salary_grid', 'employees',
                           'employee_private', 'salaries', 'leave_types', 'leave_requests',
                           'leave_balances', 'trainings', 'training_enrollments',
                           'performance_reviews', 'job_postings', 'applications', 'app_config'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      RAISE EXCEPTION 'OSIRIS: core table public.% already exists but migration 0100 is not recorded. Refusing to import or reset automatically; use a fresh volume or reconcile manually (docs/database.md).', t;
    END IF;
  END LOOP;
END
$$;

SET LOCAL search_path = public;
\i /osiris/data/hris/schema.sql
RESET search_path;

-- Load order respects foreign keys (same order as scripts/load_postgres.py).
-- HEADER MATCH makes COPY fail if a CSV header does not match the table columns.
\copy public.sites                FROM '/osiris/data/hris/csv/sites.csv'                WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.departments          FROM '/osiris/data/hris/csv/departments.csv'          WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.job_positions        FROM '/osiris/data/hris/csv/job_positions.csv'        WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.salary_grid          FROM '/osiris/data/hris/csv/salary_grid.csv'          WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.employees            FROM '/osiris/data/hris/csv/employees.csv'            WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.employee_private     FROM '/osiris/data/hris/csv/employee_private.csv'     WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.salaries             FROM '/osiris/data/hris/csv/salaries.csv'             WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.leave_types          FROM '/osiris/data/hris/csv/leave_types.csv'          WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.leave_requests       FROM '/osiris/data/hris/csv/leave_requests.csv'       WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.leave_balances       FROM '/osiris/data/hris/csv/leave_balances.csv'       WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.trainings            FROM '/osiris/data/hris/csv/trainings.csv'            WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.training_enrollments FROM '/osiris/data/hris/csv/training_enrollments.csv' WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.performance_reviews  FROM '/osiris/data/hris/csv/performance_reviews.csv'  WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.job_postings         FROM '/osiris/data/hris/csv/job_postings.csv'         WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.applications         FROM '/osiris/data/hris/csv/applications.csv'         WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')
\copy public.app_config           FROM '/osiris/data/hris/csv/app_config.csv'           WITH (FORMAT csv, HEADER match, NULL '', ENCODING 'UTF8')

ANALYZE public.sites, public.departments, public.job_positions, public.salary_grid, public.employees,
        public.salaries, public.leave_types, public.leave_requests, public.leave_balances,
        public.trainings, public.training_enrollments, public.performance_reviews,
        public.job_postings, public.applications;
