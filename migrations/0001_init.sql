-- Leads database (Cloudflare D1)

-- One row per person (matched by email)
CREATE TABLE leads (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  email            TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name             TEXT,
  phone            TEXT,
  lang             TEXT NOT NULL DEFAULT 'en',        -- 'en' | 'fa'
  topic            TEXT,                              -- life | retirement | disability | other
  source           TEXT NOT NULL,                     -- 'form' | 'calendly'
  status           TEXT NOT NULL DEFAULT 'new',       -- new | contacted | booked | client | closed
  consent_at       TEXT,                              -- when they ticked the consent box
  unsubscribed_at  TEXT,
  unsub_token      TEXT NOT NULL UNIQUE,
  followup_step    INTEGER NOT NULL DEFAULT 0,        -- 0 none sent, 1 thank-you, 2 day-2, 3 day-7 (done)
  next_followup_at TEXT,
  notes            TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_leads_followup ON leads(status, next_followup_at);

-- Every message sent through the contact form
CREATE TABLE enquiries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id    INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  topic      TEXT,
  message    TEXT,
  page       TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Calendly bookings
CREATE TABLE bookings (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id          INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  invitee_uri      TEXT NOT NULL UNIQUE,
  event_uri        TEXT NOT NULL,
  event_name       TEXT,
  start_time       TEXT NOT NULL,
  end_time         TEXT,
  location         TEXT,
  status           TEXT NOT NULL DEFAULT 'active',    -- active | canceled
  cancel_url       TEXT,
  reschedule_url   TEXT,
  reminder_24h_at  TEXT,
  reminder_2h_at   TEXT,
  notified_at      TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_bookings_start ON bookings(status, start_time);

-- Every email the system sends
CREATE TABLE email_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id    INTEGER,
  kind       TEXT NOT NULL,
  to_email   TEXT NOT NULL,
  subject    TEXT,
  ok         INTEGER NOT NULL,
  error      TEXT,
  sent_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Chatbot rate limits (stores a salted hash, never the IP itself)
CREATE TABLE chat_usage (
  key   TEXT NOT NULL,
  day   TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key, day)
);

-- Small key/value settings (e.g. cached Calendly user id)
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);
