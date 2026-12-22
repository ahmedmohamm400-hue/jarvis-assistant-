-- J.A.R.V.I.S. 2.0 foundation schema.
-- Apply only after the dedicated D1 database is created and bound as JARVIS_DB.
-- D1 is the source of truth; Vectorize is a rebuildable search index.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'primary',
  category TEXT NOT NULL CHECK (category IN ('preference','personal_context','project','goal','decision','knowledge')),
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 5000),
  canonical_hash TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 1.0 CHECK (confidence >= 0.0 AND confidence <= 1.0),
  fact_status TEXT NOT NULL DEFAULT 'confirmed' CHECK (fact_status IN ('confirmed','inferred','superseded')),
  source TEXT NOT NULL DEFAULT 'user',
  tags_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0,1)),
  vector_id TEXT,
  last_used_at TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at TEXT,
  UNIQUE(owner_id, canonical_hash)
);
CREATE INDEX IF NOT EXISTS memories_owner_category_updated ON memories(owner_id, category, updated_at DESC);
CREATE INDEX IF NOT EXISTS memories_owner_status ON memories(owner_id, fact_status, deleted_at);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'primary',
  title TEXT NOT NULL DEFAULT 'New conversation',
  summary TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  archived_at TEXT
);
CREATE INDEX IF NOT EXISTS conversations_owner_updated ON conversations(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL DEFAULT 'primary',
  client_message_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system','tool')),
  content TEXT NOT NULL CHECK (length(content) <= 20000),
  source_refs_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(source_refs_json)),
  token_count INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(owner_id, client_message_id)
);
CREATE INDEX IF NOT EXISTS messages_conversation_created ON conversation_messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'primary',
  title TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  storage_key TEXT,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','ready','failed','deleted')) ,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(owner_id, content_hash)
);
CREATE INDEX IF NOT EXISTS documents_owner_status ON knowledge_documents(owner_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL DEFAULT 'primary',
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  vector_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(document_id, chunk_index)
);
CREATE INDEX IF NOT EXISTS chunks_document_index ON knowledge_chunks(document_id, chunk_index);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'primary',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires_at, revoked_at);

CREATE TABLE IF NOT EXISTS auth_attempts (
  ip_hash TEXT NOT NULL,
  attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  succeeded INTEGER NOT NULL DEFAULT 0 CHECK (succeeded IN (0,1))
);
CREATE INDEX IF NOT EXISTS auth_attempts_ip_time ON auth_attempts(ip_hash, attempted_at DESC);

CREATE TABLE IF NOT EXISTS tool_audit_events (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'primary',
  tool_name TEXT NOT NULL,
  action TEXT NOT NULL,
  approval_status TEXT NOT NULL CHECK (approval_status IN ('not_required','pending','approved','rejected','executed','failed')) ,
  request_summary TEXT NOT NULL DEFAULT '',
  result_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  executed_at TEXT
);
CREATE INDEX IF NOT EXISTS tool_audit_owner_created ON tool_audit_events(owner_id, created_at DESC);
