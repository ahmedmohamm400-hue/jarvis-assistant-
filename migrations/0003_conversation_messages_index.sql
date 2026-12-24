-- Composite index for conversation history reads and pruning.
-- Apply to D1 database jarvis-memory (binding JARVIS_DB) after 0001 and 0002.
-- Safe to re-run on an existing free-tier D1 database.

CREATE INDEX IF NOT EXISTS messages_conversation_owner_created
  ON conversation_messages (conversation_id, owner_id, created_at DESC);
