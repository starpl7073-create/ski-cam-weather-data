import { next24HoursSnow, qualifiesForSnowAlert } from './snow-alerts.mjs';
import { sendSnowAlert } from './snow-alert-push.mjs';
import { fetchOpenMeteoWithKey, openMeteoKey } from './open-meteo-key.mjs';

const ALERT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function runSnowAlertScan(env) {
  if (!env.DB || !env.SNOW_ALERT_PUBLIC_KEY || !env.SNOW_ALERT_PRIVATE_KEY || !env.SNOW_ALERT_CONTACT) {
    throw new Error('Snow alert push configuration is incomplete');
  }
  return checkSnowAlerts({
    store: snowAlertStore(env.DB),
    forecast: point => fetchSnowAlertForecast(point, openMeteoKey(env)),
    push: (subscription, payload) => sendSnowAlert(subscription, payload, env)
  });
}

export function snowAlertStore(db) {
  return {
    async registerDevice(id, subscription, resorts) {
      await db.prepare(`
        INSERT INTO snow_alert_devices (id, subscription, resorts) VALUES (?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET subscription = excluded.subscription, resorts = excluded.resorts
      `).bind(id, JSON.stringify(subscription), JSON.stringify(resorts)).run();
    },
    async listDevices() {
      const { results } = await db.prepare('SELECT id, subscription, resorts FROM snow_alert_devices').all();
      return results.map(row => ({
        id: row.id,
        subscription: JSON.parse(row.subscription),
        resorts: JSON.parse(row.resorts)
      }));
    },
    async claim(deviceId, resortId, now, interval) {
      const result = await db.prepare(`
        INSERT INTO snow_alert_deliveries (device_id, resort_id, sent_at)
        SELECT id, ?, ? FROM snow_alert_devices WHERE id = ?
        ON CONFLICT (device_id, resort_id) DO UPDATE SET sent_at = excluded.sent_at
        WHERE snow_alert_deliveries.sent_at <= ?
      `).bind(resortId, now, deviceId, now - interval).run();
      return result.meta.changes === 1;
    },
    async release(deviceId, resortId, now) {
      await db.prepare('DELETE FROM snow_alert_deliveries WHERE device_id = ? AND resort_id = ? AND sent_at = ?')
        .bind(deviceId, resortId, now).run();
    },
    async removeDevice(id) {
      await db.prepare('DELETE FROM snow_alert_devices WHERE id = ?').bind(id).run();
    }
  };
}

export async function checkSnowAlerts({ store, forecast, push, now = Date.now() }) {
  const forecasts = new Map();
  for (const device of await store.listDevices()) {
    for (const resort of device.resorts) {
      if (!forecasts.has(resort.id)) {
        forecasts.set(resort.id, forecast(resort).catch(() => null));
      }
      const total = next24HoursSnow(await forecasts.get(resort.id), now);
      if (!qualifiesForSnowAlert(total)) continue;
      const claimed = await store.claim(device.id, resort.id, now, ALERT_WINDOW_MS);
      if (!claimed) continue;
      try {
        await push(device.subscription, {
          resortId: resort.id,
          resortName: resort.name,
          snowCm: total
        });
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          await store.removeDevice(device.id);
          break;
        }
        await store.release(device.id, resort.id, now);
      }
    }
  }
}

export async function fetchSnowAlertForecast({ latitude, longitude }, access = null) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude, longitude, hourly: 'snowfall', forecast_days: '3', timeformat: 'unixtime'
  });
  const response = await fetchOpenMeteoWithKey(url, { signal: AbortSignal.timeout(8000) }, access);
  if (!response.ok) throw new Error('Snowfall forecast unavailable');
  return (await response.json()).hourly;
}
