-- Atomic request counters and auth-attempt lookup improvements.
-- Apply to D1 database jarvis-memory (binding JARVIS_DB) before deploying
-- the matching application code. Chat and self-improvement fail closed if
-- rate_limits is missing or D1 is unavailable.

CREATE TABLE IF NOT EXISTS rate_limits (
  rate_key TEXT PRIMARY KEY,
  window_id TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rate_limits_updated_at ON rate_limits(updated_at);

CREATE INDEX IF NOT EXISTS auth_attempts_attempted_at ON auth_attempts(attempted_at);
