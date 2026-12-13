CREATE TABLE IF NOT EXISTS forecast_grid_cache (
  resort_id TEXT PRIMARY KEY,
  fetched_at INTEGER NOT NULL,
  body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS forecast_log (
  issue_date TEXT NOT NULL,
  resort_id TEXT NOT NULL,
  level_m INTEGER NOT NULL,
  target_date TEXT NOT NULL,
  lead_days INTEGER NOT NULL,
  om_snow_cm REAL,
  self_snow_cm REAL,
  rain_mm REAL,
  precip_mm REAL,
  t_min REAL,
  t_max REAL,
  freezing_min_m INTEGER,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (issue_date, resort_id, level_m, target_date)
);
