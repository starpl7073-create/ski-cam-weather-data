#!/usr/bin/env node
// Season snowfall ledger: how much snow FELL at each resort this season (not the depth), from our own forecast.
//
// Every build adds the first 12 hours of the new run (the freshest forecast of those hours) for every resort, at
// its top, mid and base heights, by the same snow formula the site shows. Hours the new run does not cover are
// filled from the joined past hours (older runs) only where nothing better is stored. Hours are
// folded into daily totals (after 5 days), so the file stays small.
//
// Before our factory started, the season is taken from Open-Meteo (historical forecast, same window the site
// used to show): `before` holds that sum, from September 1 to the first hour of our own ledger.
// `compare` keeps Open-Meteo's sum for the same hours we cover, so the two can be read side by side.
//
//   node scripts/forecast/season.mjs update --out out     after a build: add the new run, write out/season.json and
//                                                          out/snow-daily.json (snow per day from today, for the ranking)
//   node scripts/forecast/season.mjs compare [--out out]   fetch Open-Meteo for our hours (and `before` if missing)
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slopeAt, snowCm, snowFraction } from './score.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LEDGER = join(ROOT, 'scores', 'season.json');
const hourMs = 3600000;
export const FRESH_HOURS = 12;   // hours of each run that count as its own
export const RECENT_DAYS = 5;    // hours kept one by one; older days are daily totals
export const PAST_RANK = 99;     // lead rank given to hours that only come from the joined past of older runs

const hourOf = s => Date.parse(s.length === 16 ? s + ':00Z' : s);
const hourKey = ms => new Date(ms).toISOString().slice(0, 13);
const jstDay = ms => new Date(ms + 9 * hourMs - 1).toISOString().slice(0, 10); // an hour ending 00:00 JST belongs to the day before
export const r1 = v => Math.round(v * 10) / 10;

export function seasonStart(nowMs) {
  const d = new Date(nowMs + 9 * hourMs);
  const year = d.getUTCFullYear() - (d.getUTCMonth() < 8 ? 1 : 0);
  return { year, startMs: Date.UTC(year, 8, 1) - 9 * hourMs, label: `${year}-${String((year + 1) % 100).padStart(2, '0')}` };
}

export function emptyLedger(nowMs) {
  const s = seasonStart(nowMs);
  return { season: s.label, start: new Date(s.startMs).toISOString(), heights: ['top', 'mid', 'base'], resorts: {} };
}

// snow (cm) that fell in hour i of `entry`, at the given heights; null where the hour is missing
export function snowAtHour(entry, i, levels) {
  if (!Number.isFinite(entry.p[i]) || !Number.isFinite(entry.t[i]) || !Number.isFinite(entry.rh[i])) return null;
  const p = entry.p[i] / 100;
  return levels.map(h => { if (p <= 0) return 0; const s = slopeAt(entry, i, h); return snowCm(p, s.t, s.rh); });
}

// Adds one built entry (one resort) to the ledger. `runMs`: the run time.
export function addEntry(ledger, id, entry, levels, runMs) {
  // the factory's entries count hours in Japan time (`start` is a JST stamp); the ledger keys are UTC
  const startMs = hourOf(ledger.start), first = hourOf(entry.start) - 9 * hourMs;
  const r = (ledger.resorts[id] ??= { days: {}, hours: {} });
  const past = Number.isFinite(entry.past) ? entry.past : 0;
  let added = 0;
  for (let i = 0; i < entry.p.length; i++) {
    const ms = first + i * hourMs;
    if (ms <= startMs) continue;
    const lead = (ms - runMs) / hourMs;
    if (i >= past && lead > FRESH_HOURS) break;
    const rank = i < past ? PAST_RANK : lead;
    if (rank !== PAST_RANK && lead < 1) continue;
    if (r.days[jstDay(ms)]) continue; // already folded
    const key = hourKey(ms), old = r.hours[key];
    if (old && old[3] <= rank) continue;
    const cm = snowAtHour(entry, i, levels);
    if (!cm) continue;
    r.hours[key] = [...cm.map(r1), rank];
    added++;
  }
  return added;
}


// Snow that falls each day (Japan time) from today on, at [top, mid, base], for the site's forecast ranking:
// the hours of today that have passed come from the joined past (fresh hours of earlier runs), the rest from
// this run (ECMWF, then the GFS tail). Days the forecast does not cover whole are left out (today excepted).
export function dailySnow(entry, levels, nowMs) {
  const first = hourOf(entry.start) - 9 * hourMs;
  const today = jstDay(nowMs + hourMs);
  const days = new Map();
  for (let i = 0; i < entry.p.length; i++) {
    const ms = first + i * hourMs, day = jstDay(ms);
    if (day < today) continue;
    const cm = snowAtHour(entry, i, levels);
    const d = days.get(day) ?? { cm: [0, 0, 0], hours: 0 };
    if (cm) { for (let k = 0; k < 3; k++) d.cm[k] += cm[k]; d.hours++; }
    days.set(day, d);
  }
  const list = [...days.entries()].sort(([a], [b]) => (a < b ? -1 : 1));
  const out = [];
  for (const [day, d] of list) {
    if (day !== today && d.hours < 24) break;
    out.push(d.cm.map(r1));
  }
  return { start: today, days: out };
}

export const NOW_HOURS = 36;
// hours ending from + 1 h onwards: base temperature, middle-height snow share, precipitation
export function nowSeries(entry, levels, from) {
  const first = hourOf(entry.start) - 9 * hourMs;
  const i0 = Math.round((from + hourMs - first) / hourMs);
  if (i0 < 0 || i0 >= entry.t.length) return null;
  const t = [], s = [], p = [];
  for (let i = i0; i < Math.min(entry.t.length, i0 + NOW_HOURS); i++) {
    const base = slopeAt(entry, i, levels[2]), mid = slopeAt(entry, i, levels[1]);
    const pr = Number.isFinite(entry.p[i]) ? entry.p[i] : null;
    t.push(Number.isFinite(base.t) ? Math.round(base.t * 10) : null);
    p.push(pr);
    s.push(pr > 0 && Number.isFinite(mid.t) ? Math.round(snowFraction(mid.t, mid.rh) * 100) : null);
  }
  return { start: new Date(first + i0 * hourMs + 9 * hourMs).toISOString().slice(0, 13) + ':00', series: { t, s, p } };
}

// Folds hours older than RECENT_DAYS (whole JST days only) into daily totals.
export function fold(ledger, nowMs) {
  const limit = jstDay(nowMs - RECENT_DAYS * 24 * hourMs);
  for (const r of Object.values(ledger.resorts)) {
    const byDay = {};
    for (const [key, v] of Object.entries(r.hours)) {
      const day = jstDay(hourOf(key + ':00'));
      if (day >= limit) continue;
      (byDay[day] ??= []).push([key, v]);
    }
    for (const [day, list] of Object.entries(byDay)) {
      const sum = [0, 0, 0];
      for (const [key, v] of list) { for (let k = 0; k < 3; k++) sum[k] += v[k]; delete r.hours[key]; }
      r.days[day] = sum.map(r1);
    }
  }
}

// Season totals per resort: ours (top/mid/base) for the hours up to `nowMs`, the later hours (at most 12, still a
// forecast when published) one by one in `next`, so a reader adds them as the clock passes; plus Open-Meteo `before`.
export function totals(ledger, nowMs = Infinity) {
  const out = {};
  for (const [id, r] of Object.entries(ledger.resorts)) {
    const sum = [0, 0, 0], next = [];
    for (const v of Object.values(r.days)) for (let k = 0; k < 3; k++) sum[k] += v[k];
    for (const [key, v] of Object.entries(r.hours)) {
      const ms = hourOf(key + ':00');
      if (ms <= nowMs) for (let k = 0; k < 3; k++) sum[k] += v[k];
      else next.push([ms, v.slice(0, 3)]);
    }
    const early = ledger.early?.cm?.[id], om = ledger.before?.cm?.[id];
    // the replay counts only when Open-Meteo fills the months before it exactly (or it starts with the season)
    const aligned = ledger.early && (Date.parse(ledger.early.from) <= hourOf(ledger.start)
      || (ledger.before && Date.parse(ledger.before.to) === Date.parse(ledger.early.from) && Number.isFinite(om)));
    const before = Array.isArray(early) && aligned ? early.map(v => r1(v + (Date.parse(ledger.early.from) <= hourOf(ledger.start) ? 0 : om))) : om;
    out[id] = { ours: sum.map(r1), next: next.sort((a, b) => a[0] - b[0]), ...(Array.isArray(before) || Number.isFinite(before) ? { before: Array.isArray(before) ? before : r1(before) } : {}) };
  }
  return out;
}

export function firstHour(ledger) {
  let first = null;
  for (const r of Object.values(ledger.resorts)) {
    for (const day of Object.keys(r.days)) { const ms = Date.parse(day + 'T00:00:00Z') - 9 * hourMs; if (first === null || ms < first) first = ms; }
    for (const key of Object.keys(r.hours)) { const ms = hourOf(key + ':00') - hourMs; if (first === null || ms < first) first = ms; }
  }
  return first;
}

// The early season replayed with our factory (scripts/forecast/season_early.mjs, one file per chunk of runs, the
// snow of each run's first 12 h). The archive keeps only ~2 months, so the replay covers the unbroken tail of runs
// that ends at the ledger: `from` is its first run, allowing MAX_EARLY_MISSING runs (12 h each) to be absent.
// Open-Meteo `before` then covers only the season start to `from`.
export const MAX_EARLY_MISSING = 4;
const runKey = ms => new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '');
const runOf = id => Date.UTC(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8), +id.slice(8, 10));
export async function loadEarly(ledger, dir = join(ROOT, 'scores', 'season_early'), { gate = true } = {}) {
  const first = firstHour(ledger);
  if (first === null) return null;
  // published only after the replay was checked against JMA/KMA observations (scores/season_early/verified.json)
  if (gate) { try { if (!JSON.parse(await readFile(join(dir, 'verified.json'), 'utf8')).ok) return null; } catch { return null; } }
  let names = [];
  try { names = (await readdir(dir)).filter(n => n.endsWith('.json') && n !== 'verified.json'); } catch { return null; }
  const firstDay = new Date(first + 9 * hourMs).toISOString().slice(0, 10);
  const byRun = {};
  for (const name of names) {
    const chunk = JSON.parse(await readFile(join(dir, name), 'utf8'));
    if (chunk.before !== firstDay || !chunk.byRun) continue; // made against another ledger start, or the old format
    for (const id of chunk.runs) if (chunk.byRun[id]) byRun[id] = chunk.byRun[id];
  }
  const last = Math.floor((first - 1) / (12 * hourMs)) * 12 * hourMs; // the last run with hours before the ledger
  const present = Object.keys(byRun).map(runOf).filter(ms => ms <= last).sort((x, y) => x - y);
  let from = null, missing = [];
  for (const start of present) {
    const gap = [];
    for (let ms = start; ms <= last; ms += 12 * hourMs) if (!byRun[runKey(ms)]) gap.push(runKey(ms));
    if (gap.length <= MAX_EARLY_MISSING) { from = start; missing = gap; break; }
  }
  if (from === null) return null;
  const cm = {};
  for (let ms = from; ms <= last; ms += 12 * hourMs) {
    for (const [id, v] of Object.entries(byRun[runKey(ms)] || {})) {
      const sum = (cm[id] ??= [0, 0, 0]);
      for (let k = 0; k < 3; k++) sum[k] += v[k];
    }
  }
  for (const id of Object.keys(cm)) cm[id] = cm[id].map(r1);
  return { source: 'SNOW EYE replay (archived ECMWF runs, first 12 h each)', from: new Date(from).toISOString(), to: new Date(first).toISOString(), missing, cm };
}

// The file the site reads: season totals and the comparison with Open-Meteo.
//   resorts[id].ours    cm that fell from oursFrom to `through`, [top, mid, base]
//   resorts[id].next    the hours after `through` (from `nextFrom`, one per hour), [top, mid, base] each
//   resorts[id].before  Open-Meteo, season start to oursFrom (when it could be fetched)
const earlyAligned = ledger => !!ledger.early && (Date.parse(ledger.early.from) <= hourOf(ledger.start)
  || (!!ledger.before && Date.parse(ledger.before.to) === Date.parse(ledger.early.from)));
export function publicSeason(ledger, nowMs = Date.now()) {
  const through = Math.floor(nowMs / hourMs) * hourMs;
  const t = totals(ledger, through);
  const ours0 = firstHour(ledger);
  const nextFrom = Math.min(...Object.values(t).map(v => v.next[0]?.[0] ?? Infinity));
  return {
    season: ledger.season, start: ledger.start, updated: new Date(nowMs).toISOString(), run: ledger.run,
    oursFrom: ours0 === null ? null : new Date(ours0).toISOString(), through: new Date(through).toISOString(),
    nextFrom: Number.isFinite(nextFrom) ? new Date(nextFrom).toISOString() : null,
    before: earlyAligned(ledger) ? { source: ledger.early.source + ' + ' + (ledger.before?.source || ''), from: ledger.start, to: ledger.early.to,
        heights: true, ours: ledger.early.from, missingRuns: ledger.early.missing }
      : ledger.before ? { source: ledger.before.source, from: ledger.before.from, to: ledger.before.to } : null,
    heights: ledger.heights,
    note: 'cm of snow that fell (not depth): `before` (season start to oursFrom: SNOW EYE replay [top, mid, base] when before.heights, else one Open-Meteo number) + SNOW EYE `ours` (to through) + `next` hours as they pass. [top, mid, base].',
    resorts: Object.fromEntries(Object.entries(t).map(([id, v]) => {
      const gap = v.next.length && Number.isFinite(nextFrom) ? (v.next[0][0] - nextFrom) / hourMs : 0;
      return [id, {
        ours: v.ours, ...(v.before !== undefined ? { before: v.before } : {}),
        ...(v.next.length ? { next: [...Array(gap).fill([0, 0, 0]), ...v.next.map(x => x[1])] } : {}),
        ...(ledger.compare?.om?.[id] !== undefined ? { omSameHours: ledger.compare.om[id] } : {})
      }];
    })),
    compare: ledger.compare ? { from: ledger.compare.from, to: ledger.compare.to, byRegion: ledger.compare.byRegion } : null
  };
}

// ---- Open-Meteo, for `before` and for the side-by-side comparison ----
const OM_URL = 'https://historical-forecast-api.open-meteo.com/v1/forecast';
const jstStamp = ms => new Date(ms + 9 * hourMs).toISOString().slice(0, 13) + ':00';

export async function omTotals(points, ids, fromMs, toMs, { fetchImpl = fetch, batch = 10, log = () => {} } = {}) {
  // hours ending after fromMs up to toMs (JST stamps, Asia/Tokyo like the site)
  const out = {};
  for (let k = 0; k < ids.length; k += batch) {
    const part = ids.slice(k, k + batch);
    const url = new URL(OM_URL);
    url.search = new URLSearchParams({
      latitude: part.map(id => points[id][0]).join(','), longitude: part.map(id => points[id][1]).join(','),
      timezone: 'Asia/Tokyo', hourly: 'snowfall', start_hour: jstStamp(fromMs + hourMs), end_hour: jstStamp(toMs)
    });
    let json = null;
    for (let attempt = 0; attempt < 3 && !json; attempt++) {
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(60000) }).catch(e => ({ ok: false, status: String(e) }));
      if (res.ok) json = await res.json(); else { log(`Open-Meteo ${res.status}, retry`); await new Promise(r => setTimeout(r, 60000 * (attempt + 1))); }
    }
    if (!json) throw new Error('Open-Meteo did not answer (shared GitHub address, often rate-limited; the site compares in the browser instead)');
    await new Promise(r => setTimeout(r, 3000));
    const rows = Array.isArray(json) ? json : [json];
    rows.forEach((row, i) => {
      const s = row.hourly?.snowfall;
      out[part[i]] = Array.isArray(s) && s.every(v => v === null || Number.isFinite(v)) ? r1(s.reduce((a, v) => a + (v || 0), 0)) : null;
    });
  }
  return out;
}

function regionOf([lat, lon]) {
  if (lon < 130) return 'korea';
  if (lat >= 41.4) return 'hokkaido';
  if (lat >= 37.7) return 'tohoku';
  if (lon >= 137.7) return 'central';
  if (lon >= 136.0) return 'hokuriku_gifu';
  return 'west';
}

// ours for the hours between fromMs and toMs (all three heights)
export function oursBetween(ledger, id, fromMs, toMs) {
  const r = ledger.resorts[id]; if (!r) return null;
  const sum = [0, 0, 0];
  for (const [key, v] of Object.entries(r.hours)) { const ms = hourOf(key + ':00'); if (ms > fromMs && ms <= toMs) for (let k = 0; k < 3; k++) sum[k] += v[k]; }
  for (const [day, v] of Object.entries(r.days)) {
    const end = Date.parse(day + 'T00:00:00Z') - 9 * hourMs + 24 * hourMs;
    if (end > fromMs && end - 24 * hourMs >= fromMs && end <= toMs) for (let k = 0; k < 3; k++) sum[k] += v[k];
  }
  return sum.map(r1);
}

export function compareByRegion(ledger, points) {
  const g = {};
  for (const [id, om] of Object.entries(ledger.compare?.om || {})) {
    const ours = ledger.compare.ours?.[id];
    if (!Number.isFinite(om) || !ours || !points[id]) continue;
    const x = (g[regionOf(points[id])] ??= { n: 0, om: 0, top: 0, mid: 0, base: 0 });
    x.n++; x.om += om; x.top += ours[0]; x.mid += ours[1]; x.base += ours[2];
  }
  for (const x of Object.values(g)) for (const k of ['om', 'top', 'mid', 'base']) x[k] = Math.round(x[k]);
  return g;
}

async function readJson(path, fallback) { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; } }

async function update(out) {
  const now = Date.now();
  const index = await readJson(join(out, 'index.json'), null);
  if (!index?.run) throw new Error('no built forecast in ' + out);
  const { points } = await readJson(join(ROOT, 'data', 'forecast_points.json'));
  const { levels } = await readJson(join(ROOT, 'data', 'resort_levels.json'));
  let ledger = await readJson(LEDGER, null);
  if (!ledger || ledger.season !== seasonStart(now).label) ledger = emptyLedger(now);
  const runMs = Date.parse(index.run);
  let added = 0, resorts = 0;
  for (const id of Object.keys(points)) {
    const entry = await readJson(join(out, 'ecmwf', id + '.json'), null); if (!entry) continue;
    // no known slope heights: the model ground for all three
    const lv = levels[id] || [entry.z, entry.z, entry.z];
    added += addEntry(ledger, id, entry, lv, runMs); resorts++;
  }
  fold(ledger, now);
  ledger.run = index.run;
  await mkdir(dirname(LEDGER), { recursive: true });
  ledger.early = await loadEarly(ledger) || undefined;
  await writeFile(LEDGER, JSON.stringify(ledger));
  await writeFile(join(out, 'season.json'), JSON.stringify(publicSeason(ledger, now)));
  // the forecast ranking (next days), same heights and formula
  const daily = { run: index.run, updated: new Date(now).toISOString(), start: null, heights: ledger.heights,
    note: 'cm of snow that falls each day (Japan time) from `start`, [top, mid, base] per day', resorts: {} };
  for (const id of Object.keys(points)) {
    const entry = await readJson(join(out, 'ecmwf', id + '.json'), null); if (!entry) continue;
    const d = dailySnow(entry, levels[id] || [entry.z, entry.z, entry.z], now);
    daily.start ??= d.start;
    if (d.start === daily.start && d.days.length) daily.resorts[id] = d.days;
  }
  await writeFile(join(out, 'snow-daily.json'), JSON.stringify(daily));
  // the site's cards: weather right now from our own forecast, hour by hour for the next day and a half
  const nowFile = { run: index.run, updated: new Date(now).toISOString(), start: null, hours: NOW_HOURS,
    note: 'hourly from `start` (JST, hour ending): t = temperature at the base height (0.1 °C), s = snow share at the middle height (0-100) when it rains or snows, p = precipitation (0.01 mm)',
    resorts: {} };
  const from = Math.floor(now / hourMs) * hourMs; // the hour now ends at from + 1 h
  for (const id of Object.keys(points)) {
    const entry = await readJson(join(out, 'ecmwf', id + '.json'), null); if (!entry) continue;
    const r = nowSeries(entry, levels[id] || [entry.z, entry.z, entry.z], from);
    if (!r) continue;
    nowFile.start ??= r.start;
    if (r.start === nowFile.start) nowFile.resorts[id] = r.series;
  }
  await writeFile(join(out, 'now.json'), JSON.stringify(nowFile));
  process.stdout.write(`season: ${resorts} resorts, ${added} hours added (run ${index.run})\n`);
}

async function compare(out) {
  const now = Date.now();
  const { points } = await readJson(join(ROOT, 'data', 'forecast_points.json'));
  const ledger = await readJson(LEDGER, null);
  if (!ledger) throw new Error('no ledger yet');
  const first = firstHour(ledger);
  const ids = Object.keys(ledger.resorts).filter(id => points[id]);
  const log = m => process.stdout.write(m + '\n');
  // `before` must end where our ledger begins: the ledger was rebuilt back to Dec 6 00:00 JST after `before` had been
  // fetched to Dec 6 21:00, so those 21 hours were counted twice. Fetched again whenever the two do not meet.
  ledger.early = await loadEarly(ledger) || undefined;
  const beforeTo = ledger.early ? Date.parse(ledger.early.from) : first;
  if (first !== null && beforeTo > Date.parse(ledger.start) && (!ledger.before || Date.parse(ledger.before.to) !== beforeTo)) {
    const start = Date.parse(ledger.start);
    log(`Open-Meteo before: ${new Date(start).toISOString()} -> ${new Date(beforeTo).toISOString()}`);
    try {
      ledger.before = { source: 'Open-Meteo historical forecast (snowfall)', from: new Date(start).toISOString(), to: new Date(beforeTo).toISOString(),
        cm: await omTotals(points, ids, start, beforeTo, { log }) };
      await writeFile(LEDGER, JSON.stringify(ledger));
    } catch (error) { log('before not refetched: ' + error.message); }
  }
  // the same hours on both sides: from our first hour to the last whole hour we hold everywhere (~ now)
  const to = Math.min(...ids.map(id => Math.max(...Object.keys(ledger.resorts[id].hours).map(k => hourOf(k + ':00')), first)));
  const end = Math.min(to, Math.floor(now / hourMs) * hourMs);
  log(`Open-Meteo compare: ${new Date(first).toISOString()} -> ${new Date(end).toISOString()}`);
  const om = await omTotals(points, ids, first, end, { log });
  ledger.compare = { from: new Date(first).toISOString(), to: new Date(end).toISOString(), om,
    ours: Object.fromEntries(ids.map(id => [id, oursBetween(ledger, id, first, end)])) };
  ledger.compare.byRegion = compareByRegion(ledger, points);
  ledger.early = await loadEarly(ledger) || undefined;
  await writeFile(LEDGER, JSON.stringify(ledger));
  if (out) { try { await writeFile(join(out, 'season.json'), JSON.stringify(publicSeason(ledger, now))); } catch {} }
  log(JSON.stringify(ledger.compare.byRegion));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : join(ROOT, 'out');
  (cmd === 'update' ? update(resolve(out)) : cmd === 'compare' ? compare(process.argv.includes('--out') ? resolve(out) : null) : Promise.reject(new Error('update --out <dir> | compare')))
    .catch(error => { process.stderr.write(String(error?.stack || error) + '\n'); process.exit(1); });
}
