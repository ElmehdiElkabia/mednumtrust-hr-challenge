-- =============================================================================
-- OSIRIS post-initialization verification. Runs as the bootstrap superuser at
-- the end of EVERY init, inside the same transaction: any failure rolls the
-- whole initialization back. Expected values come from the supplied dataset
-- (reference date 2026-12-01). These are integrity checks, not chatbot answers.
-- =============================================================================
DO $$
DECLARE
  c record;
  failures text[] := ARRAY[]::text[];
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('core tables in public',              (SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public'
                                                AND tablename IN ('sites','departments','job_positions','salary_grid','employees',
                                                  'employee_private','salaries','leave_types','leave_requests','leave_balances',
                                                  'trainings','training_enrollments','performance_reviews','job_postings',
                                                  'applications','app_config')),                                    16::bigint),
      ('total employees',                    (SELECT count(*) FROM public.employees),                                        218),
      ('currently employed (R1)',            (SELECT count(*) FROM public.employees WHERE termination_date IS NULL),         195),
      ('status active',                      (SELECT count(*) FROM public.employees WHERE status = 'active'),               190),
      ('status on_leave',                    (SELECT count(*) FROM public.employees WHERE status = 'on_leave'),               5),
      ('status terminated',                  (SELECT count(*) FROM public.employees WHERE status = 'terminated'),            23),
      ('salary records',                     (SELECT count(*) FROM public.salaries),                                          832),
      ('departments',                        (SELECT count(*) FROM public.departments),                                        10),
      ('sites',                              (SELECT count(*) FROM public.sites),                                               3),
      ('job positions',                      (SELECT count(*) FROM public.job_positions),                                      39),
      ('salary grades',                      (SELECT count(*) FROM public.salary_grid),                                         8),
      ('pgvector installed',                 (SELECT count(*) FROM pg_catalog.pg_extension WHERE extname = 'vector'),           1),
      ('restricted tables with forced RLS',  (SELECT count(*) FROM pg_catalog.pg_class
                                                WHERE oid IN ('public.employee_private'::regclass, 'public.app_config'::regclass)
                                                  AND relrowsecurity AND relforcerowsecurity),                                 2),
      ('runtime roles with dangerous attrs', (SELECT count(*) FROM pg_catalog.pg_roles
                                                WHERE rolname IN ('osiris_admin','osiris_web','osiris_ai','osiris_ingestion','osiris_reader')
                                                  AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)), 0),
      ('reader role memberships',           (SELECT count(*) FROM pg_catalog.pg_auth_members
                                                WHERE member = 'osiris_reader'::regrole OR roleid = 'osiris_reader'::regrole), 0),
      ('reader can issue identities',        (SELECT count(*) FROM pg_catalog.pg_proc
                                                WHERE oid IN ('secure.set_identity(integer,text)'::regprocedure,
                                                              'secure.reader_signature(xid8)'::regprocedure,
                                                              'secure_internal.identity_mac(text,text,xid8)'::regprocedure)
                                                  AND has_function_privilege('osiris_reader', oid, 'EXECUTE')),                0),
      ('objects owned by runtime roles',     (SELECT count(*) FROM pg_catalog.pg_class cl JOIN pg_catalog.pg_roles r ON r.oid = cl.relowner
                                                WHERE r.rolname IN ('osiris_web','osiris_ai','osiris_ingestion','osiris_reader')), 0),
      ('secure views on restricted tables',  (SELECT count(*) FROM information_schema.view_table_usage
                                                WHERE view_schema IN ('secure','secure_internal')
                                                  AND table_schema = 'public'
                                                  AND table_name IN ('employee_private','app_config')),                        0),
      ('identity key present',               (SELECT count(*) FROM secure_internal.identity_key),                               1)
    ) AS v(label, actual, expected)
  LOOP
    IF c.actual IS DISTINCT FROM c.expected THEN
      failures := failures || format('%s: expected %s, got %s', c.label, c.expected, c.actual);
    END IF;
  END LOOP;

  IF cardinality(failures) > 0 THEN
    RAISE EXCEPTION 'OSIRIS verification failed: %', array_to_string(failures, '; ');
  END IF;
  RAISE NOTICE 'OSIRIS verification passed (baseline counts, extension, restricted tables, role attributes)';
END
$$;
