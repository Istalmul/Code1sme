-- Orderline schema (D1 / SQLite). Timestamps are ISO-8601 TEXT, ids are random TEXT
-- except high-volume tables, which use INTEGER PRIMARY KEY.

CREATE TABLE workspaces (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  ai_enabled      INTEGER NOT NULL DEFAULT 1,
  ai_instructions TEXT NOT NULL DEFAULT '',   -- tone, rules, hand-off policy, set by the owner
  created_at      TEXT NOT NULL
);

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,               -- pbkdf2$<iterations>$<salt b64>$<hash b64>
  role          TEXT NOT NULL DEFAULT 'owner',
  created_at    TEXT NOT NULL
);

-- Login sessions. Only the SHA-256 of the cookie token is stored.
CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions (user_id);

CREATE TABLE login_attempts (
  key        TEXT NOT NULL,                  -- lower(email) or ip
  created_at TEXT NOT NULL
);
CREATE INDEX idx_login_attempts ON login_attempts (key, created_at);

-- Connected messaging channels. Only WhatsApp is live; other types are reserved.
CREATE TABLE channels (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  type             TEXT NOT NULL DEFAULT 'whatsapp',
  status           TEXT NOT NULL DEFAULT 'connected',  -- connected | disconnected
  business_id      TEXT,
  waba_id          TEXT,
  phone_number_id  TEXT UNIQUE,
  display_phone    TEXT,
  verified_name    TEXT,
  access_token_enc TEXT NOT NULL,            -- AES-GCM, key = ENCRYPTION_KEY secret
  two_step_pin_enc TEXT,                     -- PIN we set when registering the number (encrypted)
  connected_via    TEXT NOT NULL,            -- embedded_signup | coexistence | manual
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL
);
CREATE INDEX idx_channels_workspace ON channels (workspace_id);

-- One-time links for running "Connect WhatsApp" on another device (15 minutes).
CREATE TABLE connect_links (
  token_hash   TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  used_at      TEXT
);

CREATE TABLE contacts (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id   TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  wa_id        TEXT NOT NULL,
  name         TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  UNIQUE (channel_id, wa_id)
);

CREATE TABLE conversations (
  id              TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id      TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  contact_id      TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status          TEXT NOT NULL DEFAULT 'open',     -- open | escalated | resolved
  ai_paused       INTEGER NOT NULL DEFAULT 0,       -- 1 = a person has taken over
  was_escalated   INTEGER NOT NULL DEFAULT 0,
  unread          INTEGER NOT NULL DEFAULT 0,
  last_message    TEXT NOT NULL DEFAULT '',
  last_message_at TEXT NOT NULL,
  last_customer_at TEXT,                             -- WhatsApp 24h window starts here
  created_at      TEXT NOT NULL,
  resolved_at     TEXT
);
CREATE INDEX idx_conversations_ws_last ON conversations (workspace_id, last_message_at DESC);
CREATE INDEX idx_conversations_contact ON conversations (contact_id, created_at DESC);

CREATE TABLE messages (
  id              INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  workspace_id    TEXT NOT NULL,
  direction       TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  sender          TEXT NOT NULL,                     -- customer | ai | agent | system
  wa_message_id   TEXT,
  body            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'sent',      -- received | sent | failed
  response_ms     INTEGER,                           -- for AI replies: time since the customer's message
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_messages_conversation ON messages (conversation_id, id);
CREATE INDEX idx_messages_ws_created ON messages (workspace_id, created_at);

CREATE TABLE processed_messages (
  wa_message_id TEXT PRIMARY KEY,
  received_at   TEXT NOT NULL
);
CREATE INDEX idx_processed_received ON processed_messages (received_at);

-- Knowledge base: uploaded files, imported URLs and saved answers.
CREATE TABLE documents (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,                -- file | url | answer
  name         TEXT NOT NULL,
  source_url   TEXT,
  mime_type    TEXT,
  size_bytes   INTEGER NOT NULL DEFAULT 0,
  r2_key       TEXT,
  status       TEXT NOT NULL DEFAULT 'processing',  -- processing | indexed | failed
  progress     INTEGER NOT NULL DEFAULT 0,          -- 0-100
  error        TEXT,
  chunk_count  INTEGER NOT NULL DEFAULT 0,
  attempts     INTEGER NOT NULL DEFAULT 0,
  created_by   TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX idx_documents_ws ON documents (workspace_id, created_at DESC);

CREATE TABLE chunks (
  id           TEXT PRIMARY KEY,              -- also the Vectorize vector id
  document_id  TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  idx          INTEGER NOT NULL,
  text         TEXT NOT NULL
);
CREATE INDEX idx_chunks_doc ON chunks (document_id);
CREATE INDEX idx_chunks_ws ON chunks (workspace_id);

-- Questions the AI handed to a person: the "Knowledge Updates" tab.
CREATE TABLE knowledge_gaps (
  id              TEXT PRIMARY KEY,
  workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  question        TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'open',      -- open | answered | dismissed
  answer_doc_id   TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX idx_gaps_ws ON knowledge_gaps (workspace_id, status, created_at DESC);

CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id      TEXT,
  action       TEXT NOT NULL,
  detail       TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL
);
CREATE INDEX idx_audit_ws ON audit_log (workspace_id, id DESC);
