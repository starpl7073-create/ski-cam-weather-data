CREATE TABLE IF NOT EXISTS resort_season_dates (
  resort_id TEXT PRIMARY KEY,
  season TEXT NOT NULL,
  opening_date TEXT,
  closing_date TEXT,
  opened_date TEXT,
  source TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
