CREATE TABLE IF NOT EXISTS snow_alert_devices (
  id TEXT PRIMARY KEY,
  subscription TEXT NOT NULL,
  resorts TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snow_alert_deliveries (
  device_id TEXT NOT NULL REFERENCES snow_alert_devices(id) ON DELETE CASCADE,
  resort_id TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, resort_id)
);
