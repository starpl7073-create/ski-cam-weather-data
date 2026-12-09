#!/usr/bin/env node
// SNOW EYE forecast scoring against JMA AMeDAS snowfall, weighted towards snowy places and snowy days.
//
//   node scripts/forecast/score.mjs archive --out out
//     After a forecast build: daily snowfall forecast (Japan days 00-24) at each AMeDAS snow station near a
//     resort, at the station's own height, for every lead day -> scores/forecast/<run>.json (main branch).
//   node scripts/forecast/score.mjs observe
//     Daily: yesterday's observed snowfall (AMeDAS 24 h snowfall at 00:00 JST) at the same stations ->
//     scores/observed/<date>.json, then rebuilds scores/summary.json from everything archived.
//
// The station list comes from jma-snow.json (nearest snow station within 30 km of each resort).
// Snow uses the SNOW EYE formula v4.1 (same as the site), without the freezing-level term (no field).
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCORES = join(ROOT, 'scores');
const LAPSE = 0.0065;
const JMA = process.env.JMA_BASE || 'https://www.jma.go.jp/bosai/amedas';
const log = msg => process.stderr.write(msg + '\n');

// ---- SNOW EYE formula v4.1 (keep identical to the site) ----
export function wetBulb(t, rh) {
  if (!Number.isFinite(rh)) return t;
  return t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331)
    + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
}
const linear = (x, a, b) => (x <= a ? 1 : x >= b ? 0 : 1 - (x - a) / (b - a));
export function snowCm(precip, t, rh) {
  const fraction = linear(wetBulb(t, rh), 0.5, 2.0);
  const ratio = t >= 0 ? 10 : t <= -10 ? 15 : 10 - t * 0.5;
  return precip * fraction * ratio / 10;
}

// Daily totals (Japan date) at a given height from one forecast file.
export function dailyAt(entry, height) {
  const start = Date.parse(entry.start + ':00Z');
  const days = {};
  entry.t.forEach((tv, i) => {
    // the value at hh:00 is the hour before it, so 00:00 belongs to the previous day
    const date = new Date(start + (i - 1) * 3600000).toISOString().slice(0, 10);
    const t = tv / 10 + (entry.z - height) * LAPSE, p = entry.p[i] / 100;
    const d = (days[date] ??= { snow: 0, precip: 0, hours: 0, tmin: Infinity });
    d.snow += snowCm(p, t, entry.rh[i]); d.precip += p; d.hours++; d.tmin = Math.min(d.tmin, t);
  });
  return Object.fromEntries(Object.entries(days).filter(([, d]) => d.hours === 24)
    .map(([date, d]) => [date, [Math.round(d.snow * 10) / 10, Math.round(d.precip * 10) / 10, Math.round(d.tmin * 10) / 10]]));
}

// One resort per station: the closest one.
export function stationsFrom(jmaSnow) {
  const byStation = {};
  for (const [resort, s] of Object.entries(jmaSnow.resorts || {})) {
    if (s.status !== 'ok' || !s.station_id || !Number.isFinite(s.station_alt_m)) continue;
    const cur = byStation[s.station_id];
    if (!cur || s.distance_km < cur.km) {
      byStation[s.station_id] = { resort, alt: s.station_alt_m, km: s.distance_km, name: s.station_name_en || s.station_name_ja };
    }
  }
  return byStation;
}

export function archiveRun(index, files, stations) {
  const out = { run: index.run, stations: {} };
  for (const [sid, st] of Object.entries(stations)) {
    const entry = files[st.resort];
    if (!entry) continue;
    const raw = entry.pfactor ? { ...entry, p: entry.p.map(v => v / entry.pfactor) } : entry; // score the raw model
    out.stations[sid] = { resort: st.resort, alt: st.alt, km: st.km, name: st.name, days: dailyAt(raw, st.alt) };
  }
  return out;
}

// ---- regions and learned precipitation factors ----
// Regions by location (the factory only knows coordinates). Korea has no AMeDAS stations and keeps 1.
export function regionOf([lat, lon]) {
  if (lon < 130) return 'korea';
  if (lat >= 41.4) return 'hokkaido';
  if (lat >= 37.7) return 'tohoku';
  if (lon >= 137.7) return 'central';      // Niigata, Nagano, Gunma, Tochigi
  if (lon >= 136.0) return 'hokuriku_gifu'; // Toyama, Ishikawa, Fukui, Gifu
  return 'west';                            // Shiga, Hyogo, Tottori, Okayama, Hiroshima, Shimane
}
export const CALIBRATION = { minPairs: 10, shrink: 30, min: 0.7, max: 1.4, snowyCm: 3 };
// Learns how much more (or less) snow fell than the raw forecast said, per region, from snowy days at lead 1-3.
// Shrunk towards 1 (n / (n + 30)) and kept within 0.7-1.4 so one storm cannot swing it; 1 until 10 snowy pairs.
export function learnFactors(pairs, points) {
  const groups = {};
  for (const x of pairs) {
    if (!['1', '2', '3'].includes(x.lead) || (x.obs < CALIBRATION.snowyCm && x.fc < CALIBRATION.snowyCm) || !points[x.resort]) continue;
    const g = (groups[regionOf(points[x.resort])] ??= { n: 0, obs: 0, fc: 0 });
    g.n++; g.obs += x.obs; g.fc += x.fc;
  }
  const factors = {};
  for (const region of ['hokkaido', 'tohoku', 'central', 'hokuriku_gifu', 'west', 'korea']) {
    const g = groups[region] || { n: 0, obs: 0, fc: 0 };
    const raw = g.fc > 0 ? g.obs / g.fc : 1;
    const used = g.n >= CALIBRATION.minPairs
      ? Math.min(CALIBRATION.max, Math.max(CALIBRATION.min, 1 + (raw - 1) * g.n / (g.n + CALIBRATION.shrink))) : 1;
    factors[region] = { factor: Math.round(used * 100) / 100, raw: Math.round(raw * 100) / 100, pairs: g.n,
      observedCm: Math.round(g.obs), forecastCm: Math.round(g.fc) };
  }
  return factors;
}

// ---- scoring ----
const leadOf = (run, date) => Math.floor((Date.parse(date + 'T00:00:00+09:00') - Date.parse(run)) / 86400000) + 1;
const bucket = lead => (lead <= 1 ? '1' : lead <= 2 ? '2' : lead <= 3 ? '3' : lead <= 5 ? '4-5' : lead <= 7 ? '6-7' : '8+');

export function summarize(forecasts, observed, points = null) {
  // pairs: newest run per (station, date, lead bucket)
  const pairs = new Map();
  for (const f of forecasts) {
    for (const [sid, st] of Object.entries(f.stations)) {
      for (const [date, [snow, precip]] of Object.entries(st.days)) {
        const obs = observed[date]?.[sid];
        if (!Number.isFinite(obs)) continue;
        const lead = leadOf(f.run, date);
        if (lead < 1) continue;
        const key = `${sid}|${date}|${bucket(lead)}`;
        const prev = pairs.get(key);
        if (!prev || prev.run < f.run) pairs.set(key, { sid, date, lead: bucket(lead), run: f.run, fc: snow, precip, obs, resort: st.resort, name: st.name });
      }
    }
  }
  const all = [...pairs.values()];
  const stat = list => {
    if (!list.length) return null;
    const n = list.length, mae = list.reduce((a, x) => a + Math.abs(x.fc - x.obs), 0) / n;
    const sumF = list.reduce((a, x) => a + x.fc, 0), sumO = list.reduce((a, x) => a + x.obs, 0);
    const cat = th => {
      const hit = list.filter(x => x.fc >= th && x.obs >= th).length, miss = list.filter(x => x.fc < th && x.obs >= th).length;
      const false_ = list.filter(x => x.fc >= th && x.obs < th).length;
      return { observed: hit + miss, hit, miss, falseAlarm: false_, hitRate: hit + miss ? Math.round(hit / (hit + miss) * 100) : null };
    };
    return { n, maeCm: Math.round(mae * 10) / 10, totalForecastCm: Math.round(sumF), totalObservedCm: Math.round(sumO),
      ratioObsToForecast: sumF > 0 ? Math.round(sumO / sumF * 100) / 100 : null, ge5cm: cat(5), ge10cm: cat(10), ge20cm: cat(20) };
  };
  const byLead = {};
  for (const b of ['1', '2', '3', '4-5', '6-7', '8+']) byLead[b] = stat(all.filter(x => x.lead === b));
  // snowy days only (observed or forecast >= 5 cm), lead 1-3: where the forecast matters most
  const snowy = all.filter(x => ['1', '2', '3'].includes(x.lead) && (x.obs >= 5 || x.fc >= 5));
  const snowyStations = {};
  for (const x of snowy) (snowyStations[x.sid] ??= { name: x.name, resort: x.resort, days: [] }).days.push(x);
  const stations = Object.entries(snowyStations).map(([sid, s]) => ({ station: sid, name: s.name, resort: s.resort, ...stat(s.days) }))
    .sort((a, b) => b.totalObservedCm - a.totalObservedCm).slice(0, 40);
  const dates = Object.keys(observed).sort();
  return { updated: new Date().toISOString(), observedDays: dates.length, from: dates[0] || null, to: dates.at(-1) || null,
    note: 'Lead 1 = forecast for the next Japan day. Snowfall is AMeDAS 24 h snowfall (from snow-depth increase), so it reads low in settling snow. ratioObsToForecast > 1: forecast too low.',
    byLead, snowyDaysLead1to3: stat(snowy), snowiestStations: stations,
    ...(points ? { learnedFactors: learnFactors(all, points) } : {}),
    worstMisses: snowy.filter(x => x.lead === '1').sort((a, b) => Math.abs(b.fc - b.obs) - Math.abs(a.fc - a.obs)).slice(0, 15)
      .map(({ sid, name, resort, date, fc, obs, precip }) => ({ station: sid, name, resort, date, forecastCm: fc, observedCm: obs, precipMm: precip })) };
}

async function readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }

async function archive(out) {
  const index = await readJson(join(out, 'index.json'));
  const stations = stationsFrom(await readJson(join(ROOT, 'jma-snow.json')));
  const files = {};
  for (const st of Object.values(stations)) {
    if (files[st.resort]) continue;
    try { files[st.resort] = await readJson(join(out, 'ecmwf', st.resort + '.json')); } catch {}
  }
  const result = archiveRun(index, files, stations);
  await mkdir(join(SCORES, 'forecast'), { recursive: true });
  const name = index.run.slice(0, 13).replace(/[-T:]/g, '');
  await writeFile(join(SCORES, 'forecast', name + '.json'), JSON.stringify(result));
  log(`archived ${Object.keys(result.stations).length} stations for run ${index.run}`);
}

async function fetchJma(path) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${JMA}/${path}`, { headers: { 'User-Agent': 'ski-cam-weather-data (GitHub Actions)' } });
      if (r.ok) return r.json();
      if (r.status === 404) return null;
    } catch {}
    await new Promise(res => setTimeout(res, 3000 * (i + 1)));
  }
  return null;
}

async function observe({ now = Date.now(), days = Number(process.env.OBSERVE_DAYS || 7) } = {}) {
  await mkdir(join(SCORES, 'observed'), { recursive: true });
  const have = new Set((await readdir(join(SCORES, 'observed'))).map(f => f.slice(0, 10)));
  const stations = stationsFrom(await readJson(join(ROOT, 'jma-snow.json')));
  const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  // map file at 00:00 JST of day D+1 holds the 24 h snowfall of day D; the JMA site keeps recent days only
  for (let back = 1; back <= days; back++) {
    const date = new Date(Date.parse(today + 'T00:00:00Z') - back * 86400000).toISOString().slice(0, 10);
    if (have.has(date)) continue;
    const next = new Date(Date.parse(date + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10).replaceAll('-', '');
    const map = await fetchJma(`data/map/${next}000000.json`);
    if (!map) { log(`no map for ${date}`); continue; }
    const obs = {};
    for (const sid of Object.keys(stations)) {
      const v = map[sid]?.snow24h;
      if (Array.isArray(v) && Number.isFinite(v[0]) && [0, 1, undefined].includes(v[1])) obs[sid] = v[0];
    }
    if (Object.keys(obs).length < 20) { log(`only ${Object.keys(obs).length} stations for ${date}, skipped`); continue; }
    await writeFile(join(SCORES, 'observed', date + '.json'), JSON.stringify({ date, source: 'JMA AMeDAS snow24h at 00:00 JST next day', stations: obs }));
    log(`observed ${date}: ${Object.keys(obs).length} stations`);
  }
  const forecasts = [];
  try { for (const f of (await readdir(join(SCORES, 'forecast'))).sort()) forecasts.push(await readJson(join(SCORES, 'forecast', f))); } catch {}
  const observed = {};
  for (const f of (await readdir(join(SCORES, 'observed'))).sort()) { const o = await readJson(join(SCORES, 'observed', f)); observed[o.date] = o.stations; }
  const { points } = await readJson(join(ROOT, 'data', 'forecast_points.json'));
  const summary = summarize(forecasts, observed, points);
  await writeFile(join(SCORES, 'summary.json'), JSON.stringify(summary, null, 1));
  // what the factory applies on its next build
  await writeFile(join(SCORES, 'calibration.json'), JSON.stringify({ updated: summary.updated, rule: CALIBRATION,
    note: 'Precipitation multiplier per region, learned from AMeDAS snowfall on snowy days (lead 1-3).', regions: summary.learnedFactors }, null, 1));
  log(`summary from ${forecasts.length} runs, ${Object.keys(observed).length} observed days`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : join(ROOT, 'out');
  (cmd === 'archive' ? archive(resolve(out)) : cmd === 'observe' ? observe() : Promise.reject(new Error('archive | observe')))
    .catch(error => { process.stderr.write(String(error?.stack || error) + '\n'); process.exit(1); });
}
