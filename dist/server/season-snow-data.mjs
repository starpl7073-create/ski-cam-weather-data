const hourMs = 60 * 60 * 1000;
const localOffset = 9 * hourMs;
const stamp = time => new Date(time).toISOString().slice(0, 13) + ':00';

function snowfallTotals(row, from, through) {
  const { time, snowfall } = row.hourly ?? {};
  const length = (through - from) / hourMs + 1;
  if (row.hourly_units?.snowfall !== 'cm' || time?.length !== length || snowfall?.length !== length) return null;

  let total = 0;
  for (let i = 0; i < length; i++) {
    const value = snowfall[i];
    if (time[i] !== stamp(from + i * hourMs) || !Number.isFinite(value) || value < 0) return null;
    total += value;
  }
  return total;
}

export function seasonWindow(now) {
  const cutoff = Math.floor((now + localOffset) / hourMs) * hourMs;
  const local = new Date(cutoff);
  const year = local.getUTCFullYear() - (local.getUTCMonth() < 8 ? 1 : 0);
  const start = Date.UTC(year, 8, 1);
  // Weekly boundary keeps the season archive reusable while the recent hours stay current.
  const week = Math.floor((cutoff - start) / (7 * 24 * hourMs));
  const boundary = start + week * 7 * 24 * hourMs;

  return { start, boundary, cutoff, through: new Date(cutoff - localOffset).toISOString() };
}

export async function requestSnowfallTotals(resorts, from, through, fetchWeather = fetch) {
  if (from > through) return resorts.map(() => 0);
  const endpoint = new URL('https://historical-forecast-api.open-meteo.com/v1/forecast');
  endpoint.search = new URLSearchParams({
    latitude: resorts.map(resort => resort.latitude).join(','),
    longitude: resorts.map(resort => resort.longitude).join(','),
    timezone: 'Asia/Tokyo',
    hourly: 'snowfall',
    start_hour: stamp(from),
    end_hour: stamp(through)
  });
  const response = await fetchWeather(endpoint, { redirect: 'manual', signal: AbortSignal.timeout(18000) });
  if (!response.ok) throw new Error('Snowfall archive HTTP ' + response.status);
  const json = await response.json();
  const rows = Array.isArray(json) ? json : [json];
  if (rows.length !== resorts.length) throw new Error('Unexpected snowfall archive response length');

  return rows.map(row => snowfallTotals(row, from, through));
}

export async function fetchSeasonSnowDirect(resorts, now, fetchWeather) {
  const { start, boundary, cutoff, through } = seasonWindow(now);
  const key = 'snow-eye-season-archive-v1-' + resorts.map(resort => resort.id).join(',');
  const signature = JSON.stringify([boundary, resorts.map(({ latitude, longitude }) => [latitude, longitude])]);
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
  const savedTotals = saved?.signature === signature && Array.isArray(saved.totals) &&
    saved.totals.length === resorts.length && saved.totals.every(value => Number.isFinite(value) && value >= 0)
    ? saved.totals : null;
  const archiveRequest = savedTotals ?? requestSnowfallTotals(resorts, start + hourMs, boundary, fetchWeather)
    .then(totals => {
      if (totals.every(Number.isFinite)) {
        try { localStorage.setItem(key, JSON.stringify({ signature, totals })); } catch {}
      }
      return totals;
    });
  const [archive, recent] = await Promise.all([
    archiveRequest,
    requestSnowfallTotals(resorts, boundary + hourMs, cutoff, fetchWeather)
  ]);
  return seasonSnowResult(resorts, archive, recent, through);
}

export function seasonSnowResult(resorts, archive, recent, through) {
  return {
    through,
    totals: resorts.map(({ id }, index) => ({
      id,
      cm: archive[index] === null || recent[index] === null ? null : archive[index] + recent[index]
    }))
  };
}

export { hourMs, stamp };
