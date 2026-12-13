CREATE TABLE IF NOT EXISTS resort_season_notices (
  notice_id INTEGER PRIMARY KEY,
  resort_id TEXT NOT NULL,
  opening_date TEXT,
  closing_date TEXT,
  opened_date TEXT,
  source TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS resort_season_notice_insert
AFTER INSERT ON resort_season_dates
BEGIN
  INSERT INTO resort_season_notices (resort_id, opening_date, closing_date, opened_date, source, checked_at)
  VALUES (NEW.resort_id, NEW.opening_date, NEW.closing_date, NEW.opened_date, NEW.source, NEW.checked_at);
END;

CREATE TRIGGER IF NOT EXISTS resort_season_notice_update
AFTER UPDATE ON resort_season_dates
WHEN NEW.season IS NOT OLD.season OR NEW.opening_date IS NOT OLD.opening_date
  OR NEW.closing_date IS NOT OLD.closing_date OR NEW.opened_date IS NOT OLD.opened_date
BEGIN
  INSERT INTO resort_season_notices (resort_id, opening_date, closing_date, opened_date, source, checked_at)
  VALUES (NEW.resort_id, NEW.opening_date, NEW.closing_date, NEW.opened_date, NEW.source, NEW.checked_at);
END;
