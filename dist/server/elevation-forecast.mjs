// Elevation x date snow forecast (16 days), shared by every visitor.
// - GET /api/weather/elevation-grid?id=goryu: one Open-Meteo call for three slope heights, cached in D1
//   for 3 hours. If Open-Meteo fails, the last stored forecast is returned with stale=true.
// - Scheduled: refreshes the cache and, once per Japan date, records the daily forecast per height in
//   forecast_log so it can be scored later against observed snowfall (lead days 0-15).

import { fetchOpenMeteoWithKey, openMeteoKey } from './open-meteo-key.mjs';

export const ELEVATION_GRIDS = {
  goryu: [1676, 1313, 950]
};
export const GRID_TTL_MS = 60 * 60 * 1000;
// Open-Meteo answers are kept 3 h: the models behind it update every 3-6 h, and with every resort on the page a
// 60-minute cache ran past the free daily request limit (then the whole day fell back to MET Norway's ~10 days).
export const OM_TTL_MS = 3 * 60 * 60 * 1000;
const TAIL_MAX_AGE_MS = 48 * 3600000;

// MET Norway reaches about 10 days and has no past hours. Hours after its last one (days 11-16) and before its
// first one (the past 3 days) are taken from the last Open-Meteo forecast (up to 48 h old), so the grid keeps
// its full range during an Open-Meteo outage.
export function extendWithTail(rows, tailRows) {
  if (!Array.isArray(rows) || !Array.isArray(tailRows) || tailRows.length !== rows.length) return { rows, tail: 0 };
  let tail = 0;
  const out = rows.map((row, i) => {
    const src = tailRows[i], first = row.time?.[0], last = row.time?.[row.time.length - 1];
    if (!src?.time || !last) return row;
    const pick = test => src.time.map((t, j) => [t, j]).filter(([t]) => test(t));
    const before = pick(t => t < first), after = pick(t => t > last);
    if (!before.length && !after.length) return row;
    tail = Math.max(tail, before.length + after.length);
    const take = (k, list) => list.map(([, j]) => (Array.isArray(src[k]) && src[k][j] !== undefined ? src[k][j] : null));
    const next = { ...row, time: [...before.map(([t]) => t), ...row.time, ...after.map(([t]) => t)] };
    for (const k of Object.keys(row)) {
      if (k === 'time' || !Array.isArray(row[k])) continue;
      next[k] = [...take(k, before), ...row[k], ...take(k, after)];
    }
    return next;
  });
  return { rows: out, tail };
}

// Heights for a request: the configured ones, or for any other catalog resort the page's three heights
// (top, mid, base in metres, descending, 0-4500 m, at least 100 m apart top to base).
export function gridLevels(id, query) {
  if (ELEVATION_GRIDS[id]) return ELEVATION_GRIDS[id];
  if (typeof query !== 'string' || !/^\d{1,4},\d{1,4},\d{1,4}$/.test(query)) return null;
  const levels = query.split(',').map(Number);
  if (levels.some(v => v > 4500) || !(levels[0] > levels[1] && levels[1] > levels[2]) || levels[0] - levels[2] < 100) return null;
  return levels;
}
const cacheKeyOf = (id, levels) => ELEVATION_GRIDS[id] && levels.join() === ELEVATION_GRIDS[id].join() ? id : id + '@' + levels.join('-');
const HOURLY = 'temperature_2m,relative_humidity_2m,precipitation,rain,showers,snowfall,freezing_level_height,wind_speed_10m';

// SNOW EYE snow formula v4.1. Keep identical to elevSelfSplit() in dist/index.html (tests compare them).
export function wetBulb(t, rh) {
  if (!Number.isFinite(rh)) return t;
  return t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331)
    + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
}
const linear = (x, a, b) => x <= a ? 1 : x >= b ? 0 : 1 - (x - a) / (b - a);
export function selfSplit(precip, t, rh, fl, elevation) {
  if (!Number.isFinite(precip) || !Number.isFinite(t)) return null;
  const byTemp = linear(wetBulb(t, rh), -0.5, 1.0);
  const byLevel = Number.isFinite(fl) && Number.isFinite(elevation) ? linear(Math.max(fl, 0) - elevation, 600, 1300) : 1;
  const fraction = Math.min(byTemp, byLevel);
  const ratio = t >= 0 ? 10 : t <= -10 ? 15 : 10 - t * 0.5;
  return { snow: precip * fraction * ratio / 10, rain: precip * (1 - fraction) };
}

function gridUrl(resort, levels) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: levels.map(() => resort.latitude).join(','),
    longitude: levels.map(() => resort.longitude).join(','),
    elevation: levels.join(','),
    hourly: HOURLY, wind_speed_unit: 'ms', forecast_days: '16', past_days: '3', timezone: 'Asia/Tokyo'
  });
  return url;
}

export async function downloadGrid(resort, levels, fetchImpl = fetch, access = null) {
  const response = await fetchOpenMeteoWithKey(gridUrl(resort, levels), { redirect: 'manual', signal: AbortSignal.timeout(9000) }, access, fetchImpl);
  if (!response.ok) throw new Error('Open-Meteo HTTP ' + response.status);
  const data = await response.json();
  const rows = Array.isArray(data) ? data : [data];
  if (rows.length !== levels.length || rows.some(row => !Array.isArray(row?.hourly?.time) || !row.hourly.time.length)) {
    throw new Error('Incomplete elevation forecast');
  }
  return rows.map(row => row.hourly);
}

// MET Norway fallback, one request per height (temperature adjusted to that altitude). No snowfall field:
// the page computes snow with the SNOW EYE formula. Times are converted to Japan local hours like Open-Meteo.
export async function downloadBackupGrid(resort, levels, contact, fetchImpl = fetch) {
  return Promise.all(levels.map(async altitude => {
    const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/compact');
    url.search = new URLSearchParams({ lat: resort.latitude.toFixed(4), lon: resort.longitude.toFixed(4), altitude: String(altitude) });
    const response = await fetchImpl(url, { headers: { 'User-Agent': 'SNOW-EYE/1.0 (' + contact + ')' }, redirect: 'manual', signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('MET Norway HTTP ' + response.status);
    const hours = new Map();
    const local = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 13) + ':00';
    for (const item of (await response.json()).properties?.timeseries ?? []) {
      const at = Date.parse(item.time), details = item.data?.instant?.details;
      if (!Number.isFinite(at) || !details) continue;
      const slot = hours.get(local(at)) ?? {};
      Object.assign(slot, { t: details.air_temperature, rh: details.relative_humidity, w: details.wind_speed });
      const one = item.data?.next_1_hours?.details?.precipitation_amount, six = item.data?.next_6_hours?.details?.precipitation_amount;
      if (Number.isFinite(one)) slot.p = one;
      hours.set(local(at), slot);
      if (!Number.isFinite(one) && Number.isFinite(six)) for (let k = 0; k < 6; k++) {
        const next = hours.get(local(at + k * 3600000)) ?? {};
        if (!Number.isFinite(next.p)) next.p = six / 6;
        if (k && !Number.isFinite(next.t)) Object.assign(next, { t: details.air_temperature, rh: details.relative_humidity });
        hours.set(local(at + k * 3600000), next);
      }
    }
    const time = [...hours.keys()].sort();
    if (!time.length) throw new Error('Empty MET Norway forecast');
    const pick = key => time.map(hour => hours.get(hour)[key] ?? null);
    return { time, temperature_2m: pick('t'), relative_humidity_2m: pick('rh'), precipitation: pick('p'), wind_speed_10m: pick('w') };
  }));
}

async function readCache(db, id) {
  if (!db) return null;
  try {
    const row = await db.prepare('SELECT fetched_at, body FROM forecast_grid_cache WHERE resort_id = ?').bind(id).first();
    return row ? { fetchedAt: row.fetched_at, rows: JSON.parse(row.body) } : null;
  } catch { return null; }
}
async function writeCache(db, id, fetchedAt, rows) {
  if (!db) return;
  try {
    await db.prepare(`INSERT INTO forecast_grid_cache (resort_id, fetched_at, body) VALUES (?, ?, ?)
      ON CONFLICT (resort_id) DO UPDATE SET fetched_at = excluded.fetched_at, body = excluded.body`)
      .bind(id, fetchedAt, JSON.stringify(rows)).run();
  } catch {}
}

// Grids built by the SNOW EYE forecast factory (ecmwf-factory.mjs, ECMWF IFS open data) are pushed by
// the site owner through the save_elevation_grid MCP tool and used before MET Norway when Open-Meteo fails.
export const FACTORY_MAX_AGE_MS = 14 * 3600000;
export const saveElevationGridTool = {
  name: 'save_elevation_grid',
  description: 'Store an elevation grid built by the SNOW EYE forecast factory from ECMWF open data (node ecmwf-factory.mjs <resort>).',
  inputSchema: {
    type: 'object', required: ['id', 'run', 'levels', 'rows'], additionalProperties: true,
    properties: {
      id: { type: 'string' }, run: { type: 'string', description: 'Model run time, ISO 8601 UTC' },
      levels: { type: 'array', items: { type: 'integer' } },
      rows: { type: 'array', items: { type: 'object' } }
    }
  }
};
export function validFactoryGrid(grid, now = Date.now()) {
  const levels = ELEVATION_GRIDS[grid?.id];
  const run = Date.parse(grid?.run);
  if (!levels || JSON.stringify(grid.levels) !== JSON.stringify(levels)) return false;
  if (!Number.isFinite(run) || run > now + 3600000 || now - run > 2 * 86400000) return false;
  if (!Array.isArray(grid.rows) || grid.rows.length !== levels.length) return false;
  const finite = (list, lo, hi) => Array.isArray(list) && list.every(v => v === null || (Number.isFinite(v) && v >= lo && v <= hi));
  return grid.rows.every(row => Array.isArray(row?.time) && row.time.length >= 72 && row.time.length <= 400 &&
    row.time.every(t => /^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(t)) &&
    ['temperature_2m', 'relative_humidity_2m', 'precipitation'].every(k => row[k]?.length === row.time.length) &&
    finite(row.temperature_2m, -60, 45) && finite(row.relative_humidity_2m, 0, 100) && finite(row.precipitation, 0, 200));
}
export async function saveFactoryGrid(db, grid, now = Date.now()) {
  if (!validFactoryGrid(grid, now)) throw new Error('Invalid factory grid');
  const rows = grid.rows.map(row => ({ time: row.time, temperature_2m: row.temperature_2m, relative_humidity_2m: row.relative_humidity_2m, precipitation: row.precipitation }));
  await db.prepare(`INSERT INTO forecast_grid_cache (resort_id, fetched_at, body) VALUES (?, ?, ?)
    ON CONFLICT (resort_id) DO UPDATE SET fetched_at = excluded.fetched_at, body = excluded.body`)
    .bind(grid.id + '#ecmwf', Date.parse(grid.run), JSON.stringify(rows)).run();
}

// SNOW EYE forecast factory (ski-cam-weather-data repository, `forecast` branch): ECMWF IFS 0.1° for every resort,
// built twice a day by GitHub Actions. One small file per resort at the model grid height; the slope heights
// are applied here (0.65 °C per 100 m), so changing a resort's heights needs no rebuild.
export const SNOW_EYE_FORECAST_URL = 'https://raw.githubusercontent.com/starpl7073-create/ski-cam-weather-data/forecast/ecmwf/';
const SE_TTL_MS = 30 * 60000, SE_MAX_AGE_MS = 36 * 3600000;
const LAPSE_PER_M = 0.0065;
export function snowEyeRows(entry, levels) {
  const start = Date.parse(entry?.start + ':00Z'), n = entry?.t?.length;
  if (!Number.isFinite(start) || !n || entry.rh?.length !== n || entry.p?.length !== n || !Number.isFinite(entry.z)) return null;
  const time = Array.from({ length: n }, (_, i) => new Date(start + i * 3600000).toISOString().slice(0, 13) + ':00');
  const precipitation = entry.p.map(v => Math.round(v) / 100);
  // run time and the corrections the factory learned (shown on the page)
  const snoweye = { run: entry.run, pfactor: Number.isFinite(entry.pfactor) ? entry.pfactor : 1, tbias: Number.isFinite(entry.tbias) ? entry.tbias : 0 };
  const pl = entry.pl && Array.isArray(entry.pl.levels) ? entry.pl : null;
  if (pl) snoweye.profile = true;
  return levels.map(level => {
    const row = { time, precipitation, snoweye, temperature_2m: [], relative_humidity_2m: [], wind_speed_10m: [], wind_gusts_10m: [],
      freezing_level_height: [], visibility_class: [] };
    for (let i = 0; i < n; i++) {
      const tS = entry.t[i] / 10 + (entry.z - level) * LAPSE_PER_M, rhS = entry.rh[i];
      const wS = Number.isFinite(entry.w?.[i]) ? entry.w[i] / 10 : null;
      let t = tS, rh = rhS, wind = wS, fl = null;
      const free = pl ? profileAt(pl, i, level) : null;
      if (free) {
        // near the model ground the 2 m values fit best; 500 m above it, the free air (summits stick out into it)
        const k = Math.max(0, Math.min(1, (level - entry.z) / 500));
        t = k * free.t + (1 - k) * tS; rh = k * free.r + (1 - k) * rhS;
        wind = wS === null ? free.ws : k * free.ws + (1 - k) * wS;
      }
      if (pl) fl = freezingLevel(pl, i, entry.t[i] / 10, entry.z);
      const gust = Number.isFinite(entry.g?.[i]) ? Math.max(entry.g[i] / 10, (wind ?? 0) * 1.3) : wind === null ? null : wind * 1.4;
      const p = precipitation[i];
      // visibility estimate: inside cloud (humidity near 100 %) or in heavy snow -> poor
      const vis = rh >= 97 || (p >= 1 && t <= 1) ? 2 : rh >= 92 || p >= 0.3 ? 1 : 0;
      row.temperature_2m.push(Math.round(t * 10) / 10);
      row.relative_humidity_2m.push(Math.round(rh));
      row.wind_speed_10m.push(wind === null ? null : Math.round(wind * 10) / 10);
      row.wind_gusts_10m.push(gust === null ? null : Math.round(gust * 10) / 10);
      row.freezing_level_height.push(fl);
      row.visibility_class.push(vis);
    }
    return row;
  });
}
// Temperature, humidity and wind at a height from the pressure levels around it (linear in height).
export function profileAt(pl, i, height) {
  const pts = pl.levels.map((_, li) => ({ gh: pl.gh[li]?.[i], t: pl.t[li]?.[i], r: pl.r[li]?.[i], ws: pl.ws[li]?.[i] }))
    .filter(x => [x.gh, x.t, x.r, x.ws].every(Number.isFinite)).sort((a, b) => a.gh - b.gh);
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    if (height < a.gh || height > b.gh) continue;
    const f = (height - a.gh) / (b.gh - a.gh || 1);
    return { t: (a.t + (b.t - a.t) * f) / 10, r: a.r + (b.r - a.r) * f, ws: (a.ws + (b.ws - a.ws) * f) / 10 };
  }
  return null;
}
// Lowest height of 0 °C from the model ground (2 m) up through the pressure levels; 0 if already below zero.
export function freezingLevel(pl, i, t2, z) {
  const pts = [{ gh: z, t: t2 }, ...pl.levels.map((_, li) => ({ gh: pl.gh[li]?.[i], t: pl.t[li]?.[i] / 10 }))
    .filter(x => Number.isFinite(x.gh) && Number.isFinite(x.t) && x.gh > z)].sort((a, b) => a.gh - b.gh);
  if (!Number.isFinite(t2)) return null;
  if (t2 <= 0) return Math.round(z); // already freezing at the model ground
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    if (a.t > 0 && b.t <= 0) return Math.round(a.gh + (b.gh - a.gh) * a.t / (a.t - b.t));
  }
  return null;
}
async function loadSnowEye(id, key, levels, db, now, fetchImpl, baseUrl) {
  const cacheKey = key + '#se', cached = await readCache(db, cacheKey);
  if (cached?.rows?.[0]?.snoweye && Array.isArray(cached.rows[0].wind_gusts_10m) && now - cached.fetchedAt < SE_TTL_MS) return { ...cached, stale: false, source: 'ecmwf' };
  try {
    const response = await fetchImpl(baseUrl + encodeURIComponent(id) + '.json', { redirect: 'manual', signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const entry = await response.json(), run = Date.parse(entry?.run);
      const rows = entry?.id === id && Number.isFinite(run) && now - run < SE_MAX_AGE_MS ? snowEyeRows(entry, levels) : null;
      if (rows) {
        await writeCache(db, cacheKey, now, rows);
        return { fetchedAt: now, rows, stale: false, source: 'ecmwf', run: entry.run };
      }
    }
  } catch {}
  return cached && now - cached.fetchedAt < SE_MAX_AGE_MS ? { ...cached, stale: false, source: 'ecmwf' } : null;
}

const pending = new Map();
let openMeteoBlockedUntil = 0;
const STALE_OK_MS = 6 * 3600000;
// Returns {fetchedAt, rows, stale, source}. Order: SNOW EYE forecast factory (when enabled, see above) -> fresh Open-Meteo cache -> Open-Meteo -> Open-Meteo cache under 6 h
// -> SNOW EYE factory grid (ECMWF open data, run under 14 h old) -> MET Norway (cached 60 min) -> older Open-Meteo cache. After a 429, Open-Meteo is skipped for 30 minutes.
export async function loadGrid(id, resort, db, { now = Date.now(), fetchImpl = fetch, force = false, contact = 'snow-eye', levels = ELEVATION_GRIDS[id], access = null, snowEye = null } = {}) {
  const key = cacheKeyOf(id, levels);
  const cached = await readCache(db, key);
  const tailRows = cached && now - cached.fetchedAt < TAIL_MAX_AGE_MS ? cached.rows : null;
  const withTail = grid => {
    const { rows, tail } = extendWithTail(grid.rows, tailRows);
    return tail ? { ...grid, rows, tailFrom: 'om', tailFetchedAt: cached.fetchedAt } : grid;
  };
  // SNOW EYE's own forecast comes first when enabled; Open-Meteo (last copy under 48 h) only fills hours it lacks.
  if (snowEye) {
    const own = await loadSnowEye(id, key, levels, db, now, fetchImpl, snowEye.url || SNOW_EYE_FORECAST_URL);
    if (own) return withTail(own);
  }
  if (!force && cached && now - cached.fetchedAt < OM_TTL_MS) return { ...cached, stale: false, source: 'om' };
  if (access || now >= openMeteoBlockedUntil) {
    if (!pending.has(key)) {
      pending.set(key, downloadGrid(resort, levels, fetchImpl, access)
        .then(async rows => { await writeCache(db, key, now, rows); return { fetchedAt: now, rows, stale: false, source: 'om' }; })
        .finally(() => pending.delete(key)));
    }
    try {
      return await pending.get(key);
    } catch (error) {
      if (!access && /HTTP 429/.test(String(error?.message))) openMeteoBlockedUntil = now + 30 * 60000;
    }
  }
  if (cached && now - cached.fetchedAt < STALE_OK_MS) return { ...cached, stale: true, source: 'om' };
  const factory = await readCache(db, key + '#ecmwf');
  if (factory && now - factory.fetchedAt < FACTORY_MAX_AGE_MS) return { ...factory, stale: false, source: 'ecmwf' };
  const backupKey = key + '#backup', backup = await readCache(db, backupKey);
  if (backup && now - backup.fetchedAt < GRID_TTL_MS) return withTail({ ...backup, stale: false, source: 'backup' });
  try {
    const rows = await downloadBackupGrid(resort, levels, contact, fetchImpl);
    await writeCache(db, backupKey, now, rows);
    return withTail({ fetchedAt: now, rows, stale: false, source: 'backup' });
  } catch {}
  if (cached) return { ...cached, stale: true, source: 'om' };
  if (backup) return withTail({ ...backup, stale: true, source: 'backup' });
  throw new Error('No elevation forecast available');
}
export function resetOpenMeteoBlock() { openMeteoBlockedUntil = 0; }

export async function fetchElevationGrid(request, env, catalog, options) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const params = new URL(request.url).searchParams, id = params.get('id');
  const resort = catalog.get(id), levels = resort && gridLevels(id, params.get('levels'));
  if (!resort || !levels) return new Response(null, { status: 404 });
  try {
    const grid = await loadGrid(id, resort, env.DB, { contact: env.SNOW_ALERT_CONTACT || new URL(request.url).origin, levels, access: openMeteoKey(env),
      snowEye: env.SNOW_EYE_FORECAST === 'off' ? null : { url: env.SNOW_EYE_FORECAST_URL || SNOW_EYE_FORECAST_URL }, ...options });
    return Response.json({ id, levels, ...grid }, {
      headers: { 'Cache-Control': grid.stale ? 'no-store' : 'public, max-age=300' }
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}

// Daily totals per height in Japan days (00-24 local), the same day used by JMA observations.
export function dailyTotals(hourly, elevation) {
  const days = new Map();
  hourly.time.forEach((stamp, i) => {
    const date = stamp.slice(0, 10);
    const day = days.get(date) ?? { omSnow: 0, selfSnow: 0, rain: 0, precip: 0, tMin: null, tMax: null, flMin: null, hours: 0 };
    const t = hourly.temperature_2m?.[i], p = hourly.precipitation?.[i], fl = hourly.freezing_level_height?.[i];
    if (Number.isFinite(hourly.snowfall?.[i])) day.omSnow += hourly.snowfall[i];
    const split = selfSplit(p, t, hourly.relative_humidity_2m?.[i], fl, elevation);
    if (split) { day.selfSnow += split.snow; day.rain += split.rain; day.precip += p; day.hours++; }
    if (Number.isFinite(t)) { day.tMin = day.tMin === null ? t : Math.min(day.tMin, t); day.tMax = day.tMax === null ? t : Math.max(day.tMax, t); }
    if (Number.isFinite(fl)) day.flMin = day.flMin === null ? Math.max(fl, 0) : Math.min(day.flMin, Math.max(fl, 0));
    days.set(date, day);
  });
  return days;
}

const round = value => value === null ? null : Math.round(value * 10) / 10;
export async function recordForecasts(env, catalog, { now = Date.now(), fetchImpl = fetch } = {}) {
  if (!env.DB) return;
  const issueDate = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  for (const [id, levels] of Object.entries(ELEVATION_GRIDS)) {
    const resort = catalog.get(id);
    if (!resort) continue;
    const grid = await loadGrid(id, resort, env.DB, { now, fetchImpl, access: openMeteoKey(env) }).catch(() => null);
    if (!grid || grid.stale || grid.source !== 'om') continue;
    const done = await env.DB.prepare('SELECT 1 FROM forecast_log WHERE issue_date = ? AND resort_id = ? LIMIT 1')
      .bind(issueDate, id).first().catch(() => null);
    if (done) continue;
    const statements = [];
    grid.rows.forEach((hourly, index) => {
      for (const [target, day] of dailyTotals(hourly, levels[index])) {
        const lead = Math.round((Date.parse(target) - Date.parse(issueDate)) / 86400000);
        if (lead < 0 || day.hours < 24) continue;
        statements.push(env.DB.prepare(`INSERT OR IGNORE INTO forecast_log
          (issue_date, resort_id, level_m, target_date, lead_days, om_snow_cm, self_snow_cm, rain_mm, precip_mm, t_min, t_max, freezing_min_m, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(issueDate, id, levels[index], target, lead,
          round(day.omSnow), round(day.selfSnow), round(day.rain), round(day.precip), round(day.tMin), round(day.tMax),
          day.flMin === null ? null : Math.round(day.flMin), grid.fetchedAt));
      }
    });
    if (statements.length) await env.DB.batch(statements);
  }
}
