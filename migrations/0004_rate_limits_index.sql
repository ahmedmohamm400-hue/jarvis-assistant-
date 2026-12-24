-- Index for sampled expiry pruning of free-tier D1 rate_limits rows.
-- Apply to D1 database jarvis-memory (binding JARVIS_DB) after 0001, 0002 and 0003.
-- Safe to re-run on an existing free-tier D1 database.

CREATE INDEX IF NOT EXISTS rate_limits_updated_at ON rate_limits(updated_at);
