-- Preserve unknown languages on earlier turns and unmeasured requests.
ALTER TABLE monitoring.interactions
  ADD COLUMN detected_language text CHECK (detected_language IN ('fr', 'en')),
  ADD COLUMN selected_language text CHECK (selected_language IN ('fr', 'en'));

COMMENT ON COLUMN monitoring.interactions.detected_language IS
  'Input language reported by the AI service. NULL when absent. Exclude mock traffic from fairness metrics.';
COMMENT ON COLUMN monitoring.interactions.selected_language IS
  'Language selected for gateway messages. Does not measure the language of AI-generated prose.';

-- Reuse the same ownership, role and completion filters as conversation history.
ALTER TABLE app.messages
  ADD COLUMN selected_language text CHECK (
    selected_language IS NULL OR (author = 'assistant' AND selected_language IN ('fr', 'en'))
  );
