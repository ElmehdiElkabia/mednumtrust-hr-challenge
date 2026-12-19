-- The gateway accepts 4000 Unicode code points before redaction. The shortest
-- current matches (e.g. a@b.co) expand from 6 to 10 characters in [REDACTED].
-- Allow double the input limit, as in the internal feedback processing contract.
ALTER TABLE app.feedback
  DROP CONSTRAINT feedback_correction_check,
  ADD CONSTRAINT feedback_correction_check CHECK (length(correction) <= 8000);
