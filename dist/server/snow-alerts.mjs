export const SNOW_ALERT_THRESHOLD_CM = 10;

const HOUR_MS = 60 * 60 * 1000;

// Request Open-Meteo hourly snowfall in centimeters with timeformat=unixtime.
export function next24HoursSnow(hourly, now = Date.now()) {
  if (!Number.isFinite(now)) return null;
  const { time, snowfall } = hourly ?? {};
  if (!Array.isArray(time) || !Array.isArray(snowfall)) return null;

  // Each hourly snowfall value covers the hour ending at its timestamp.
  const firstEnd = (Math.floor(now / HOUR_MS) + 1) * HOUR_MS;
  const first = time.indexOf(firstEnd / 1000);
  if (first < 0) return null;

  const windowEnd = now + 24 * HOUR_MS;
  let total = 0;
  for (let index = first, end = firstEnd; end - HOUR_MS < windowEnd; index++, end += HOUR_MS) {
    const amount = snowfall[index];
    if (time[index] !== end / 1000 || !Number.isFinite(amount) || amount < 0) return null;
    const overlap = Math.min(end, windowEnd) - Math.max(end - HOUR_MS, now);
    total += amount * overlap / HOUR_MS;
  }
  return total;
}

export function qualifiesForSnowAlert(total) {
  return Number.isFinite(total) && total >= SNOW_ALERT_THRESHOLD_CM;
}
