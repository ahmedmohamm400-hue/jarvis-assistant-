-- Monthly Google Cloud Neural2 character counter for the free-tier TTS cap.
-- Apply to D1 database jarvis-memory (binding JARVIS_DB) after 0001–0004.
-- Safe to re-run. /api/tts also creates this table if it is missing, and
-- refuses synthesis when the reservation cannot be recorded.

CREATE TABLE IF NOT EXISTS tts_usage (
  month TEXT PRIMARY KEY,
  chars INTEGER NOT NULL CHECK (chars >= 0)
);
