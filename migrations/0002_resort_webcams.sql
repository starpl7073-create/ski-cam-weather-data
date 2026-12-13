CREATE TABLE IF NOT EXISTS resort_official_webcams (
  resort_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
