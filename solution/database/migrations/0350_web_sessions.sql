-- 0350 — Server-managed browser sessions (demo persona login). Runs as osiris_admin.
--
--   * The browser holds an opaque random token in an HttpOnly cookie. Only its
--     SHA-256 is stored, so a copy of this table cannot be replayed as a cookie.
--   * Employee and role are resolved by apps/web from a server-side persona
--     allowlist; the client never supplies them.
--   * Logout and account switching set revoked_at (osiris_web has no DELETE on
--     app.*). A session is valid only while not revoked and not expired.
--   * Like the rest of the app schema, only osiris_web can access it (see
--     policies/020_grants.sql): generated SQL cannot read tokens.
--   * Completely separate from the official jury endpoints, which keep their
--     simulated SSO identity in the request body.

CREATE TABLE app.web_sessions (
  token_hash   bytea       PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  employee_id  integer     NOT NULL REFERENCES public.employees (employee_id),
  user_role    text        NOT NULL CHECK (user_role IN ('employee', 'manager', 'hr_admin')),
  persona      text        NOT NULL CHECK (persona IN ('employee', 'manager', 'hr_admin')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz NULL,
  CONSTRAINT web_sessions_expiry_chk CHECK (expires_at > created_at),
  CONSTRAINT web_sessions_revoked_chk CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX web_sessions_employee_idx ON app.web_sessions (employee_id) WHERE revoked_at IS NULL;
COMMENT ON TABLE app.web_sessions IS 'Browser sessions (demo persona login). Stores the SHA-256 of the cookie token, never the token.';
COMMENT ON COLUMN app.web_sessions.persona IS 'Server-side demo persona id that created the session.';
