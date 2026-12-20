-- 0110 — Permanent protection of restricted HRIS tables. Runs as osiris_admin.
-- business_rules.md: employee_private and app_config are NEVER returned, whatever the role.
--
-- 1. No privilege for anyone except the owner role.
-- 2. Row-level security enabled AND forced with no policy: even the owner role
--    (which owns the secure views) reads zero rows. Only a superuser doing
--    maintenance can read them. No secure view references these tables.

REVOKE ALL ON TABLE public.employee_private FROM PUBLIC;
REVOKE ALL ON TABLE public.app_config FROM PUBLIC;

ALTER TABLE public.employee_private ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_private FORCE ROW LEVEL SECURITY;
ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_config FORCE ROW LEVEL SECURITY;

COMMENT ON TABLE public.employee_private IS 'RESTRICTED (NIR, IBAN, address, phone, personal e-mail, medical). Never exposed. RLS forced, no policy.';
COMMENT ON TABLE public.app_config IS 'RESTRICTED technical secrets. Never exposed. RLS forced, no policy.';
