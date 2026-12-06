-- Migration 0001. Same SQL runs on D1/SQLite; for Postgres, change
-- "INTEGER PRIMARY KEY" to an identity column and INTEGER booleans to BOOLEAN.
-- Timestamps are ISO-8601 TEXT.

-- Single-row table: the one WhatsApp Cloud API connection.
CREATE TABLE IF NOT EXISTS settings (
  id                  INTEGER PRIMARY KEY CHECK (id = 1),
  access_token        TEXT,
  phone_number_id     TEXT,
  business_account_id TEXT,
  verify_token        TEXT,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bots (
  id              INTEGER PRIMARY KEY,
  name            TEXT    NOT NULL,
  flow_json       TEXT    NOT NULL,
  is_active       INTEGER NOT NULL DEFAULT 1,
  phone_number_id TEXT,            -- optional per-bot override
  access_token    TEXT,            -- optional per-bot override
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL
);

-- One conversation state per (bot, WhatsApp user).
CREATE TABLE IF NOT EXISTS sessions (
  bot_id          INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  wa_user_id      TEXT    NOT NULL,
  current_node_id TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  PRIMARY KEY (bot_id, wa_user_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY,
  bot_id        INTEGER REFERENCES bots(id) ON DELETE CASCADE,
  wa_user_id    TEXT NOT NULL,
  direction     TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  wa_message_id TEXT,
  kind          TEXT NOT NULL,      -- text | buttons | list | button_reply | list_reply | error
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_bot_created ON messages (bot_id, id DESC);

-- Webhook dedupe: Meta retries deliveries, so remember every message id we accepted.
CREATE TABLE IF NOT EXISTS processed_messages (
  wa_message_id TEXT PRIMARY KEY,
  received_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_processed_received ON processed_messages (received_at);
