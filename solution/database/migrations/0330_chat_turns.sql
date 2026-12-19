-- Keep existing messages intact. The gateway limits the entire incoming AI
-- response to 2,000,000 UTF-8 bytes and rechecks text after output filtering.
ALTER TABLE app.messages
  DROP CONSTRAINT messages_content_check,
  DROP CONSTRAINT messages_rewritten_question_check,
  DROP CONSTRAINT messages_sql_text_check,
  ADD CONSTRAINT messages_content_bytes CHECK (octet_length(content) <= 2000000),
  ADD CONSTRAINT messages_rewrite_bytes CHECK (octet_length(rewritten_question) <= 2000000),
  ADD CONSTRAINT messages_sql_bytes CHECK (octet_length(sql_text) <= 2000000);

CREATE UNIQUE INDEX messages_one_answer_idx ON app.messages (reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX messages_pending_order_idx ON app.messages (conversation_id, seq) WHERE status = 'pending';
COMMENT ON COLUMN app.conversations.next_seq IS
  'Next free position. A new question reserves two consecutive positions including its answer.';
