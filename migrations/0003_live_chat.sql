-- Live chat between website visitors and Hanieh (via Telegram)

CREATE TABLE live_sessions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id          INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  token            TEXT NOT NULL,                  -- secret the visitor's browser uses
  name             TEXT,
  email            TEXT,
  status           TEXT NOT NULL DEFAULT 'open',   -- open | closed
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_visitor_at  TEXT,
  last_hanieh_at   TEXT
);

CREATE TABLE live_messages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     INTEGER NOT NULL REFERENCES live_sessions(id) ON DELETE CASCADE,
  sender         TEXT NOT NULL,                    -- visitor | hanieh | system
  text           TEXT NOT NULL,
  tg_message_id  INTEGER,                          -- the Telegram message this was sent as / came from
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_live_messages_session ON live_messages(session_id, id);
CREATE INDEX idx_live_messages_tg ON live_messages(tg_message_id);
