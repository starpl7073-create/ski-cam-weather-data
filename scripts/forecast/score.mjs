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
//   node scripts/forecast/score.mjs resorts
//     Every half hour: resorts' own morning reports (jp-resort-weather.json: 24 h new snow, temperature) ->
//     scores/resort_observed/<date>.json. The summary then learns, per resort, how much more snow falls on
//     the slope than the 9 km model says and how much warmer/colder it really is (scores/calibration.json).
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
// Snow or rain by the wet-bulb temperature: all snow at or below SNOW_WB, all rain at or above RAIN_WB.
// Was 0.5 / 2.0 °C; AMeDAS station-days (Dec 4-12, >= 5 mm) settled 0.36 cm/mm at 0..1 °C and 0.07 at 1..2 °C
// while the old line gave 1.0 and 0.58 (Kusatsu, Oku-Nikko, Nasu, Madarao: rain called snow). Below 0 °C unchanged.
// The site's server and page use the same two numbers (SNOW EYE bundle 21).
// PHASE_LINE="a,b" overrides the two numbers for backtest experiments only (scripts/backtest/phase-e2e.mjs).
const PHASE_LINE = (process.env.PHASE_LINE || '').split(',').map(Number);
export const SNOW_WB = PHASE_LINE.length === 2 && PHASE_LINE.every(Number.isFinite) ? PHASE_LINE[0] : -0.5;
export const RAIN_WB = PHASE_LINE.length === 2 && PHASE_LINE.every(Number.isFinite) ? PHASE_LINE[1] : 1.0;
export const snowFraction = (t, rh) => linear(wetBulb(t, rh), SNOW_WB, RAIN_WB);
export function snowCm(precip, t, rh) {
  const fraction = snowFraction(t, rh);
  const ratio = t >= 0 ? 10 : t <= -10 ? 15 : 10 - t * 0.5;
  return precip * fraction * ratio / 10;
}

// Daily totals (Japan date) at a given height from one forecast file.
export function dailyAt(entry, height) {
  const start = Date.parse(entry.start + ':00Z');
  const cold = regimeHours(entry);
  const days = {};
  entry.t.forEach((tv, i) => {
    // the value at hh:00 is the hour before it, so 00:00 belongs to the previous day
    const date = new Date(start + (i - 1) * 3600000).toISOString().slice(0, 10);
    const t = tv / 10 + (entry.z - height) * LAPSE, p = entry.p[i] / 100;
    const d = (days[date] ??= { snow: 0, precip: 0, hours: 0, tmin: Infinity, tsum: 0, pt: 0, cold: 0, csum: 0, cn: 0 });
    if (Number.isFinite(entry.c?.[i])) { d.csum += entry.c[i]; d.cn++; }
    d.snow += snowCm(p, t, entry.rh[i]); d.precip += p; d.hours++; d.tmin = Math.min(d.tmin, t); d.tsum += t; d.pt += p * t;
    if (cold?.[i]) d.cold++;
  });
  // [snow cm, precipitation mm, min temp, mean temp, temp while it rained or snowed (null if dry), cold-outbreak hours,
  //  mean cloud cover % (null before Dec 14: collected to check it against observed cloud before the site uses it)]
  const r1 = v => Math.round(v * 10) / 10;
  return Object.fromEntries(Object.entries(days).filter(([, d]) => d.hours === 24)
    .map(([date, d]) => [date, [r1(d.snow), r1(d.precip), r1(d.tmin), r1(d.tsum / 24), d.precip > 0 ? r1(d.pt / d.precip) : null, d.cold, d.cn >= 20 ? Math.round(d.csum / d.cn) : null]]));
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

// The factory may have applied a learned factor/bias; scoring always uses the raw model.
export function rawEntry(entry0) {
  // the MSM blend first (applied last): ECMWF = (blend - w x MSM) / (1 - w) on the blended hours
  let entry = entry0;
  if (entry.msm?.weight) {
    const w = entry.msm.weight;
    const un = (v, m, k) => (w[k] > 0 && Number.isFinite(v) && Number.isFinite(m) ? Math.round((v - w[k] * m) / (1 - w[k])) : v);
    entry = { ...entry, t: entry.t.map((v, k) => un(v, entry.msm.t[k], k)), p: entry.p.map((v, k) => Math.max(0, un(v, entry.msm.p[k], k))),
      rh: entry.rh.map((v, k) => un(v, entry.msm.rh[k], k)),
      ...(entry.pl && entry.msm.pl ? { pl: { ...entry.pl, ...Object.fromEntries(['t', 'gh', 'r'].map(key =>
        [key, entry.pl[key].map((row, l) => row.map((v, k) => un(v, entry.msm.pl[key][l][k], k)))])) } } : {}) };
  }
  // wet cooling next, on the hours it marked
  if (entry.wetCool && Array.isArray(entry.pwet)) {
    const dt = Math.round(entry.wetCool * 10), w = entry.pwet;
    entry = { ...entry, t: entry.t.map((v, k) => (w[k] && Number.isFinite(v) ? v + dt : v)),
      ...(entry.pl ? { pl: { ...entry.pl, t: entry.pl.t.map(row => row.map((v, k) => (w[k] && Number.isFinite(v) ? v + dt : v))) } } : {}) };
  }
  if (!entry.pfactor && !entry.tbias && !entry.regime) return entry;
  const rf = entry.regime?.factor, rh = entry.preg;
  const p0 = rf && Array.isArray(rh) ? entry.p.map((v, i) => (rh[i] ? v / rf : v)) : entry.p;
  const dt = entry.tbias ? Math.round(entry.tbias * 10) : 0;
  return { ...entry, p: entry.pfactor ? p0.map(v => v / entry.pfactor) : p0,
    t: dt ? entry.t.map(v => (Number.isFinite(v) ? v - dt : v)) : entry.t,
    ...(dt && entry.pl ? { pl: { ...entry.pl, t: entry.pl.t.map(row => row.map(v => (Number.isFinite(v) ? v - dt : v))) } } : {}) };
}
export const RESORT_ARCHIVE_HOURS = 72;

export function archiveRun(index, files, stations, resortFiles = {}) {
  const out = { run: index.run, stations: {}, resorts: {} };
  // resorts that publish their own reports: first 72 h of the run, raw, so any window/height can be scored later
  for (const [id, entry0] of Object.entries(resortFiles)) {
    const entry = rawEntry(entry0);
    const offset = Math.max(0, (Date.parse(index.run) - Date.parse(entry.start + ':00Z')) / 3600000 + 9 + 1);
    const a = Math.round(offset), b = a + RESORT_ARCHIVE_HOURS;
    out.resorts[id] = { z: entry.z, start: new Date(Date.parse(entry.start + ':00Z') + a * 3600000).toISOString().slice(0, 13) + ':00',
      t: entry.t.slice(a, b), rh: entry.rh.slice(a, b), p: entry.p.map(v => Math.round(v)).slice(a, b),
      ...(entry.pl ? { pl: { levels: entry.pl.levels, gh: entry.pl.gh.map(x => x.slice(a, b)), t: entry.pl.t.map(x => x.slice(a, b)),
        r: entry.pl.r.map(x => x.slice(a, b)) } } : {}) };
  }
  for (const [sid, st] of Object.entries(stations)) {
    const entry = files[st.resort];
    if (!entry) continue;
    const raw = rawEntry(entry); // score the raw model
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

// Per-resort learning from the resorts' own reports. Snow: 24 h new snow at the report time vs the raw forecast
// at mid height for the same 24 h, from the newest run that covers the whole window (issued 25 h or more before the report).
// Temperature: reported temperature vs forecast at base height at that hour.
export const RESORT_RULE = { snowyCm: 3, minSnowPairs: 3, snowShrink: 8, minFactor: 0.5, maxFactor: 2.5,
  minTempPairs: 5, tempShrink: 10, maxBias: 3 };
const at = stamp => Date.parse(stamp.replace(' ', 'T') + ':00Z'); // Japan local stamps compared as-is
// Temperature/humidity at a slope height, the same way the SNOW EYE server does it (elevation-forecast.mjs
// snowEyeRows): 2 m value + 0.65 C/100 m near the model ground, the pressure-level profile from 500 m above it.
export function slopeAt(f, i, height) {
  const tS = f.t[i] / 10 + (f.z - height) * LAPSE, rhS = f.rh[i];
  if (!f.pl) return { t: tS, rh: rhS };
  const pts = f.pl.levels.map((_, li) => ({ gh: f.pl.gh[li]?.[i], t: f.pl.t[li]?.[i], r: f.pl.r[li]?.[i] }))
    .filter(x => [x.gh, x.t, x.r].every(Number.isFinite)).sort((a, b) => a.gh - b.gh);
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    if (height < a.gh || height > b.gh) continue;
    const q = (height - a.gh) / (b.gh - a.gh || 1), w = Math.max(0, Math.min(1, (height - f.z) / 500));
    return { t: w * (a.t + (b.t - a.t) * q) / 10 + (1 - w) * tS, rh: w * (a.r + (b.r - a.r) * q) + (1 - w) * rhS };
  }
  return { t: tS, rh: rhS };
}
function forecastWindow(f, endMs, hours, height, withPrecip = false) {
  const start = at(f.start);
  let snow = 0, precip = 0, n = 0;
  for (let i = 0; i < f.t.length; i++) {
    const h = start + i * 3600000;
    if (h <= endMs - hours * 3600000 || h > endMs) continue;
    const s = slopeAt(f, i, height);
    snow += snowCm(f.p[i] / 100, s.t, s.rh); precip += f.p[i] / 100; n++;
  }
  if (n !== hours) return null;
  return withPrecip ? { snow, precip } : snow;
}
function forecastAt(f, ms, height) {
  const i = Math.round((ms - at(f.start)) / 3600000);
  return i >= 0 && i < f.t.length ? slopeAt(f, i, height).t : null;
}
export function resortPairs(forecasts, resortObserved, levels) {
  const runs = forecasts.filter(f => f.resorts).sort((a, b) => (a.run < b.run ? 1 : -1)); // newest first
  const pairs = {};
  // resorts that post only the depth: the rise from the previous morning is new snow read low (settling), scored
  // as kind 'depth_rise' beside the others but never used for a factor
  const prevDepth = {};
  for (const [date, day] of Object.entries(resortObserved).sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const [id, o0] of Object.entries(day)) {
      let o = o0;
      const prev = prevDepth[id];
      if (Number.isFinite(o.depth)) prevDepth[id] = { date, depth: o.depth, depthAt: o.depthAt };
      if (!Number.isFinite(o.snow24) && Number.isFinite(o.depth) && prev && prev.depthAt === o.depthAt
        && Date.parse(date) - Date.parse(prev.date) === 86400000)
        o = { ...o, snow24: Math.max(0, o.depth - prev.depth), kind: 'depth_rise', depthNow: o.depth, ...(o.depthAt === 'top' ? { level: 'top' } : {}) };
      const lv = levels[id];
      if (!lv || !o.at) continue;
      const endMs = at(o.at);
      const hours = Number.isFinite(o.hours) ? o.hours : 24;
      const run = runs.find(f => f.resorts[id] && Date.parse(f.run) + 9 * 3600000 <= endMs - (hours + 1) * 3600000);
      if (!run) continue;
      const f = run.resorts[id], p = (pairs[id] ??= { snow: [], temp: [] });
      const at3 = { top: 0, mid: 1, base: 2 };
      const hOf = def => (Number.isFinite(o.height) ? o.height : lv[at3[o.level] ?? def]);
      if (Number.isFinite(o.snow24)) {
        const w = forecastWindow(f, endMs, Number.isFinite(o.hours) ? o.hours : 24, hOf(1), true);
        const r1 = v => Math.round(v * 10) / 10;
        if (w !== null) p.snow.push({ at: o.at, obs: o.snow24, fc: r1(w.snow), ...(o.level ? { level: o.level } : {}),
          ...(o.manual ? { manual: true } : {}), ...(o.kind ? { kind: o.kind } : {}), ...(Number.isFinite(o.depthNow) ? { depth: o.depthNow } : {}),
          // a depth with no stated place may be the summit's (Ryuo, Dec 10: +20 cm; top 7.5, mid 1.2 forecast)
          ...(o.kind === 'depth_rise' ? { fcTop: r1(forecastWindow(f, endMs, 24, lv[0]) ?? 0), fcBase: r1(forecastWindow(f, endMs, 24, lv[2]) ?? 0) } : {}), ...(o.wet ? { wet: true } : {}),
          ...(Number.isFinite(o.temp) ? { temp: o.temp } : {}),
          // how much fell: snow worked out from the measured precipitation, and the water amounts side by side
          ...(Number.isFinite(o.fell) ? { fell: o.fell, precipObs: o.precip24, precipFc: r1(w.precip) } : {}) });
      }
      const r1 = v => (v === null ? null : Math.round(v * 10) / 10);
      if (Number.isFinite(o.temp)) {
        const level = Number.isFinite(o.height) ? 'station' : o.tempLevel || null;
        const fc = forecastAt(f, endMs, hOf(2));
        if (fc !== null) p.temp.push({ at: o.at, obs: o.temp, fc: r1(fc), level,
          ...(Number.isFinite(o.height) ? {} : { fcTop: r1(forecastAt(f, endMs, lv[0])), fcMid: r1(forecastAt(f, endMs, lv[1])) }) });
      }
      if (Number.isFinite(o.tempTop)) {
        const fc = forecastAt(f, endMs, lv[0]);
        if (fc !== null) p.temp.push({ at: o.at, obs: o.tempTop, fc: r1(fc), level: 'top' });
      }
    }
  }
  return pairs;
}
// Region factor for resorts without their own reports: from the reporting resorts of that region (slope snow).
// AMeDAS stations sit low and measure snow-depth increase, which reads low in settling snow, so their ratio
// (learnFactors above) is kept as a diagnostic only and never lowers slope snow.
export const REGION_RULE = { minPairs: 5, shrink: 15, min: 0.7, max: 2.0 };
export function learnRegionsFromResorts(pairs, points) {
  const groups = {};
  for (const [id, { snow }] of Object.entries(pairs)) {
    if (!points[id]) continue;
    const g = (groups[regionOf(points[id])] ??= { n: 0, obs: 0, fc: 0, resorts: 0 });
    const snowy = snow.filter(x => !isDepthKind(x.kind) && (x.obs >= RESORT_RULE.snowyCm || x.fc >= RESORT_RULE.snowyCm));
    if (snowy.length) g.resorts++;
    for (const x of snowy) { g.n++; g.obs += x.obs; g.fc += x.fc; }
  }
  const out = {};
  for (const region of ['hokkaido', 'tohoku', 'central', 'hokuriku_gifu', 'west', 'korea']) {
    const g = groups[region] || { n: 0, obs: 0, fc: 0, resorts: 0 };
    const raw = g.fc > 0.5 ? g.obs / g.fc : 1;
    const factor = region !== 'korea' && g.n >= REGION_RULE.minPairs
      ? Math.min(REGION_RULE.max, Math.max(REGION_RULE.min, 1 + (raw - 1) * g.n / (g.n + REGION_RULE.shrink))) : 1;
    out[region] = { factor: Math.round(factor * 100) / 100, raw: Math.round(raw * 100) / 100, pairs: g.n, resorts: g.resorts,
      observedCm: Math.round(g.obs), forecastCm: Math.round(g.fc) };
  }
  return out;
}

// Daily self-check, so wrong data and big misses are listed every run instead of waiting to be noticed:
// resorts with nothing to learn from, stuck/frozen readings, and the days where we were off by 3x or more
export function auditResorts(pairs, learned, levels) {
  const noData = Object.keys(levels).filter(id => !/^(alpensia|high1|jisan|o2|oak|yongpyong|muju|phoenix|vivaldi|welli|elysian|konjiam|bears|eden|wellihilli)/.test(id)
    && !(pairs[id]?.snow?.length || pairs[id]?.temp?.length));
  const flagged = Object.entries(learned).filter(([, r]) => r.stuckThermometer || r.depthFrozen)
    .map(([id, r]) => ({ id, ...(r.stuckThermometer ? { stuckThermometer: true } : {}), ...(r.depthFrozen ? { depthFrozen: true } : {}) }));
  const misses = [];
  for (const [id, p] of Object.entries(pairs)) for (const x of p.snow) {
    if (x.kind === 'depth_rise' && learned[id]?.depthFrozen) continue;
    const lo = Math.min(x.fc, x.fcTop ?? x.fc, x.fcBase ?? x.fc), hi = Math.max(x.fc, x.fcTop ?? x.fc, x.fcBase ?? x.fc);
    if (Math.max(x.obs, hi) >= 5 && (x.obs >= 3 * Math.max(hi, 0.5) || lo >= 3 * Math.max(x.obs, 0.5)))
      misses.push({ id, at: x.at, obs: x.obs, fc: x.fc, ...(x.fcTop !== undefined ? { fcTop: x.fcTop, fcBase: x.fcBase } : {}), ...(x.kind ? { kind: x.kind } : {}), ...(Number.isFinite(x.temp) ? { temp: x.temp } : {}) });
  }
  misses.sort((a, b) => (a.at < b.at ? 1 : -1));
  return { rule: 'misses: obs or forecast >= 5 cm and one at least 3x the other', resortsWithoutData: noData.length,
    resortsWithData: Object.keys(levels).length - noData.length, flagged, misses: misses.slice(0, 40) };
}
// AMeDAS stations at 800 m and up: forecast daily mean temperature minus observed, lead 1 (for reading; the
// slope temperature above the model ground comes from the free atmosphere, which mountain surfaces can beat)
export function mountainTemp(forecasts, weather, minAlt = 800) {
  const best = {};
  for (const f of [...forecasts].sort((a, b) => (a.run < b.run ? -1 : 1))) {
    for (const [sid, st] of Object.entries(f.stations || {})) {
      if (!(st.alt >= minAlt)) continue;
      for (const [date, d] of Object.entries(st.days || {})) {
        const lead = (Date.parse(date + 'T00:00:00+09:00') - Date.parse(f.run)) / 86400000;
        if (lead >= 0.3 && lead <= 1.5 && Number.isFinite(d[3])) best[sid + date] = { sid, date, name: st.name, alt: st.alt, fc: d[3] };
      }
    }
  }
  const rows = Object.values(best).map(r => ({ ...r, obs: weather?.[r.date]?.[r.sid]?.tMean })).filter(r => Number.isFinite(r.obs));
  const err = rows.map(r => r.fc - r.obs);
  return { rule: `stations >= ${minAlt} m, forecast mean - observed mean, lead 1`, stationDays: rows.length,
    meanErr: err.length ? Math.round(err.reduce((a, v) => a + v, 0) / err.length * 10) / 10 : null,
    rows: rows.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 30).map(r => ({ date: r.date, name: r.name, alt: r.alt, obs: r.obs, fc: r.fc })) };
}
// how much to take off the temperature in precipitating hours: the forecast-minus-observed temperature while it
// rained or snowed (AMeDAS, lead 1), shrunk towards 0 by the number of station-days, 0..1.5 °C
export const WET_RULE = { shrink: 10, max: 1.5 };
export function wetCoolingFrom(phase) {
  const rows = (phase?.rows || []).filter(r => Number.isFinite(r.wetTempErr));
  if (!rows.length) return { value: 0, stationDays: 0 };
  const mean = rows.reduce((a, r) => a + r.wetTempErr, 0) / rows.length;
  const value = Math.max(0, Math.min(WET_RULE.max, mean * rows.length / (rows.length + WET_RULE.shrink)));
  return { value: Math.round(value * 100) / 100, stationDays: rows.length, meanErr: Math.round(mean * 100) / 100 };
}
// Honest test of the learning: each report day is forecast with factors learned only from the days before it
// (as it would have been live), and scored raw vs learned. If 'learned' does not beat 'raw', the factors are noise.
export function walkForward(pairs) {
  const all = [];
  for (const [id, p] of Object.entries(pairs)) for (const x of p.snow) if (!isDepthKind(x.kind)) all.push({ id, ...x });
  const days = [...new Set(all.map(x => x.at.slice(0, 10)))].sort(), rows = [];
  for (const d of days) {
    const past = {};
    for (const [id, p] of Object.entries(pairs)) past[id] = { snow: p.snow.filter(x => x.at.slice(0, 10) < d), temp: p.temp.filter(x => x.at.slice(0, 10) < d) };
    const L = learnResorts(past);
    for (const x of all.filter(x => x.at.slice(0, 10) === d)) rows.push({ obs: x.obs, raw: x.fc, learned: x.fc * (L[x.id]?.pfactor ?? 1) });
  }
  const snowy = rows.filter(r => Math.max(r.obs, r.raw, r.learned) >= 3);
  const mae = (l, k) => (l.length ? Math.round(l.reduce((a, r) => a + Math.abs(r[k] - r.obs), 0) / l.length * 100) / 100 : null);
  const sum = (l, k) => Math.round(l.reduce((a, r) => a + r[k], 0) * 10) / 10;
  return { rule: 'per-resort precipitation factor learned only from earlier days, applied to the next; snowy = any of the three >= 3 cm',
    days: days.length, reportDays: rows.length, snowyDays: snowy.length, observed: sum(snowy, 'obs'),
    raw: { total: sum(snowy, 'raw'), mae: mae(snowy, 'raw') }, learned: { total: sum(snowy, 'learned'), mae: mae(snowy, 'learned') } };
}
const isDepthKind = kind => kind === 'kma_depth' || kind === 'depth_rise';
// a thermometer that shows the same number day after day while the forecast swings is a placeholder
// (Shiga Shibutoge, Dec 10-13: 4, 4, 4, 4 °C, closed with no snow): its readings are left out
export function stuckThermometer(readings) {
  if (readings.length < 4) return false;
  const o = readings.map(x => x.obs), f = readings.map(x => x.fc);
  return Math.max(...o) - Math.min(...o) <= 1 && Math.max(...f) - Math.min(...f) >= 4;
}
export function learnResorts(pairs) {
  const out = {};
  for (const [id, { snow, temp }] of Object.entries(pairs)) {
    // snow-depth increase (Korean stations) reads low in settling snow: scored, but it does not set the factor
    // above freezing at the report, a miss is rain against snow, not too much or too little precipitation
    // (Madarao, Dec 10-13: 0 cm at +0.1..+3.9 °C against 13 cm forecast): those days do not set the factor
    const candidates = snow.filter(x => !isDepthKind(x.kind) && (x.obs >= RESORT_RULE.snowyCm || x.fc >= RESORT_RULE.snowyCm));
    const snowy = candidates.filter(x => !(Number.isFinite(x.temp) && x.temp > 0));
    const phaseDays = candidates.length - snowy.length;
    const sumO = snowy.reduce((a, x) => a + x.obs, 0), sumF = snowy.reduce((a, x) => a + x.fc, 0);
    const raw = sumF > 0.5 ? sumO / sumF : null;
    let pfactor = 1;
    if (raw !== null && snowy.length >= RESORT_RULE.minSnowPairs) {
      const w = snowy.length / (snowy.length + RESORT_RULE.snowShrink);
      pfactor = Math.min(RESORT_RULE.maxFactor, Math.max(RESORT_RULE.minFactor, 1 + (raw - 1) * w));
    }
    // the bias is learned only from readings whose height is known (base with a separate summit reading, the summit
    // reading itself, or a KMA station); for the others, report the height they fit best and leave them out
    const stuck = stuckThermometer(temp);
    const known = stuck ? [] : temp.filter(x => x.level);
    const unknown = stuck ? [] : temp.filter(x => !x.level && Number.isFinite(x.fcTop));
    // a depth that never moves (Shiga, Dec 9-13: 20, 30, 30 cm every day, areas not open yet) is not being measured
    const rises0 = snow.filter(x => x.kind === 'depth_rise');
    // (an unchanged depth through dry days, or 0 cm at a resort without snow, is real: only a positive depth that
    // stays put through days we forecast 5 cm or more counts)
    const depthFrozen = rises0.length >= 3 && new Set(rises0.map(x => x.depth)).size === 1 && rises0[0].depth > 0
      && rises0.reduce((a, x) => a + x.fc, 0) >= 5;
    const rises = depthFrozen ? [] : rises0;
    const fit = unknown.length ? ['top', 'mid', 'base'].map(lvl => {
      const key = { top: 'fcTop', mid: 'fcMid', base: 'fc' }[lvl];
      const d = unknown.map(x => x.obs - x[key]);
      return { level: lvl, meanDiff: Math.round(d.reduce((a, v) => a + v, 0) / d.length * 10) / 10 };
    }).sort((a, b) => Math.abs(a.meanDiff) - Math.abs(b.meanDiff)) : null;
    const diffs = known.map(x => x.obs - x.fc), mean = diffs.length ? diffs.reduce((a, v) => a + v, 0) / diffs.length : 0;
    const tbias = diffs.length >= RESORT_RULE.minTempPairs
      ? Math.max(-RESORT_RULE.maxBias, Math.min(RESORT_RULE.maxBias, mean * diffs.length / (diffs.length + RESORT_RULE.tempShrink))) : 0;
    out[id] = { pfactor: Math.round(pfactor * 100) / 100, tbias: Math.round(tbias * 10) / 10,
      snowyPairs: snowy.length, ...(phaseDays ? { aboveFreezingDays: phaseDays } : {}), observedCm: Math.round(sumO), forecastCm: Math.round(sumF), rawRatio: raw === null ? null : Math.round(raw * 100) / 100,
      tempPairs: diffs.length, rawTempDiff: diffs.length ? Math.round(mean * 10) / 10 : null,
      ...(fit ? { unknownHeightReadings: unknown.length, thermometerFits: fit } : {}),
      ...(stuck ? { stuckThermometer: temp.length } : {}), ...(depthFrozen ? { depthFrozen: rises0.length } : {}),
      ...(rises.length ? { depthRise: { days: rises.length, observedCm: Math.round(rises.reduce((a, x) => a + x.obs, 0)),
        forecastCm: Math.round(rises.reduce((a, x) => a + x.fc, 0)) } } : {}) };
  }
  return out;
}


// ---- regime: Hokkaido's Sea of Japan side in a cold outbreak ----
// Cold north-westerlies over the sea build narrow snow bands (Otaru, Sapporo, Niseko, Kiroro) that the 9 km model
// gives a third to a half of: Dec 9 117 vs 72 cm, Dec 12 95 vs 43 cm (AMeDAS), Hirafu 10 vs 3, Kiroro 15 vs 2.
// Hours whose 850 hPa temperature is at or below -12 °C at a point of this box get the learned multiplier.
// minAlt: learned only from stations at 150 m or higher. Two seasons of JMA truth (Dec 14, all 15 box stations):
// on cold days the coast is not under-forecast (Wakkanai 0.9-1.1, Rumoi 0.9, Otaru 0.9-1.1) while the hills are
// (Kutchan 2.0-2.5, Kimobetsu 2.1-2.5, Yubari 2.4-2.5); the coast diluted the factor the resorts (all in the hills) need.
// Blend of ECMWF x k with MSM at those hill stations: k 1 -> 5.31/4.73 cm, k 2 -> 5.04/4.44 cm. Not cold: no change.
export const REGIME = { name: 'hokkaidoWestCold', t850: -12, box: { latMin: 42.3, lonMax: 142.3, latMinAll: 41.4 },
  seed: 2.0, min: 1, max: 2.2, minDays: 10, shrink: 15, minAlt: 150 };
// The seed is the two-season answer (hill stations, cold days: obs/ECMWF 2.5 and 2.0, best k in the blend 2.0-2.25);
// this season's days move the factor away from it as they pile up (shrunk towards the seed, not towards 1).
export const inRegimeBox = ([lat, lon]) => lat >= REGIME.box.latMin && lon <= REGIME.box.lonMax;
// cold flag per hour from the 850 hPa temperature of an entry (0.1 °C units)
export function regimeHours(entry) {
  const li = entry.pl?.levels?.indexOf(850) ?? -1;
  if (li < 0) return null;
  return entry.pl.t[li].map(v => (Number.isFinite(v) && v <= REGIME.t850 * 10 ? 1 : 0));
}
// station-days of the box: AMeDAS snow against the raw forecast on days with >= 6 cold hours (day[5])
export function learnRegime(forecasts, observed, points) {
  let obs = 0, fc = 0, n = 0;
  for (const [date, o] of Object.entries(observed)) {
    const dayStart = Date.parse(date + 'T00:00:00Z') - 9 * 3600000;
    const run = [...forecasts].reverse().find(f => Date.parse(f.run) <= dayStart);
    if (!run) continue;
    for (const [sid, st] of Object.entries(run.stations)) {
      const d = st.days?.[date], v = o?.[sid];
      if (!d || !Number.isFinite(v) || !(d[5] >= 6) || !(st.alt >= REGIME.minAlt) || !points?.[st.resort] || !inRegimeBox(points[st.resort])) continue;
      obs += v; fc += d[0]; n++;
    }
  }
  const raw = fc > 1 ? obs / fc : null;
  const learned = raw !== null && n >= REGIME.minDays
    ? Math.min(REGIME.max, Math.max(REGIME.min, REGIME.seed + (raw - REGIME.seed) * n / (n + REGIME.shrink))) : null;
  return { name: REGIME.name, rule: `850 hPa <= ${REGIME.t850} °C, lat >= ${REGIME.box.latMin}, lon <= ${REGIME.box.lonMax}, learned at stations >= ${REGIME.minAlt} m`,
    stationDays: n, observedCm: Math.round(obs), forecastCm: Math.round(fc), rawRatio: raw === null ? null : Math.round(raw * 100) / 100,
    factor: Math.round((learned ?? REGIME.seed) * 100) / 100, source: learned === null ? 'seed (JMA 2024-25 and 2025-26, hill stations of the box on cold days)' : 'learned' };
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
  let reporting = [];
  try { reporting = Object.keys((await readJson(join(ROOT, 'jp-resort-weather.json'))).resorts || {}); } catch {}
  try { reporting = [...new Set([...reporting, ...(await readJson(join(ROOT, 'data', 'watch_resorts.json'))).resorts])]; } catch {}
  const resortFiles = {};
  for (const id of reporting) { try { resortFiles[id] = await readJson(join(out, 'ecmwf', id + '.json')); } catch {} }
  const result = archiveRun(index, files, stations, resortFiles);
  await mkdir(join(SCORES, 'forecast'), { recursive: true });
  const name = index.run.slice(0, 13).replace(/[-T:]/g, '');
  await writeFile(join(SCORES, 'forecast', name + '.json'), JSON.stringify(result));
  log(`archived ${Object.keys(result.stations).length} stations for run ${index.run}`);
}


// What the air did at each station on day D (JST): the 24 hourly AMeDAS maps (D 01:00 .. D+1 00:00).
//   precip   mm in the day
//   tWet     temperature while it rained or snowed (precipitation-weighted), the one that decides snow or rain
//   tMean    mean temperature, rh: mean humidity
// Kusatsu, Dec 10: 26.5 mm at 1.6 °C, 98 % and no snow on the ground: our forecast (1.0 °C) called 7 cm.
export function dailyWeather(maps, sids) {
  const out = {};
  for (const sid of sids) {
    let p = 0, pt = 0, t = 0, n = 0, rh = 0, nr = 0, hours = 0;
    for (const m of maps) {
      const r = m?.[sid]; if (!r) continue;
      const ok = v => Array.isArray(v) && Number.isFinite(v[0]) && [0, 1, undefined].includes(v[1]);
      const pv = ok(r.precipitation1h) ? r.precipitation1h[0] : null, tv = ok(r.temp) ? r.temp[0] : null, hv = ok(r.humidity) ? r.humidity[0] : null;
      if (pv !== null) { hours++; p += pv; if (pv > 0 && tv !== null) pt += pv * tv; }
      if (tv !== null) { t += tv; n++; }
      if (hv !== null) { rh += hv; nr++; }
    }
    if (hours < 20 || n < 20) continue;
    const r1 = v => Math.round(v * 10) / 10;
    out[sid] = { precip: r1(p), tMean: r1(t / n), ...(p > 0 ? { tWet: r1(pt / p) } : {}), ...(nr >= 20 ? { rh: Math.round(rh / nr) } : {}) };
  }
  return out;
}

// Snow or rain: for station-days with at least 5 mm of precipitation, the snow that settled per mm, by the
// temperature while it fell, next to our forecast's own temperature for that day (lead 1 run).
export function phaseCheck(forecasts, observed, weather) {
  const rows = [];
  for (const [date, w] of Object.entries(weather)) {
    for (const [sid, x] of Object.entries(w)) {
      if (!(x.precip >= 5) || !Number.isFinite(x.tWet)) continue;
      const obs = observed[date]?.[sid];
      if (!Number.isFinite(obs)) continue;
      // newest run that started before the day
      const dayStart = Date.parse(date + 'T00:00:00Z') - 9 * 3600000;
      const run = [...forecasts].reverse().find(f => Date.parse(f.run) <= dayStart && f.stations[sid]?.days?.[date]);
      const fc = run?.stations[sid].days[date];
      rows.push({ date, sid, name: run?.stations[sid].name, precip: x.precip, tWet: x.tWet, rh: x.rh, obsSnow: obs, cmPerMm: Math.round(obs / x.precip * 100) / 100,
        // older archives hold only the daily minimum: no temperature error from those
        ...(fc ? { fcSnow: fc[0], fcPrecip: fc[1], ...(Number.isFinite(fc[3]) ? { fcTemp: fc[3], tempErr: Math.round((fc[3] - x.tMean) * 10) / 10 } : {}),
          ...(Number.isFinite(fc[4]) ? { fcTWet: fc[4], wetTempErr: Math.round((fc[4] - x.tWet) * 10) / 10 } : {}) } : {}) });
    }
  }
  const bins = {};
  for (const r of rows) {
    const b = r.tWet < -2 ? '<-2' : r.tWet < 0 ? '-2..0' : r.tWet < 1 ? '0..1' : r.tWet < 2 ? '1..2' : r.tWet < 3 ? '2..3' : '>=3';
    const x = (bins[b] ??= { days: 0, precip: 0, obsSnow: 0, fcSnow: 0 });
    x.days++; x.precip += r.precip; x.obsSnow += r.obsSnow; x.fcSnow += r.fcSnow ?? 0;
  }
  for (const x of Object.values(bins)) { x.cmPerMm = Math.round(x.obsSnow / x.precip * 100) / 100; x.precip = Math.round(x.precip); x.fcSnow = Math.round(x.fcSnow); }
  const withT = rows.filter(r => Number.isFinite(r.tempErr));
  const tempErrWet = withT.length ? Math.round(withT.reduce((a, r) => a + r.tempErr, 0) / withT.length * 10) / 10 : null;
  const withW = rows.filter(r => Number.isFinite(r.wetTempErr));
  const wetTempErr = withW.length ? Math.round(withW.reduce((a, r) => a + r.wetTempErr, 0) / withW.length * 10) / 10 : null;
  return { rule: 'station-days with >= 5 mm; cmPerMm = AMeDAS snow24 / precipitation; tempErr = forecast mean temp - observed mean, wetTempErr = forecast temp while wet - observed (lead 1; runs archived from Dec 11)',
    byWetTemp: bins, wetDays: rows.length, meanTempErrOnWetDays: tempErrWet, meanTempErrWhileWet: wetTempErr, rows: rows.slice(-60) };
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
  // the air at each station (precipitation, temperature while it fell): 24 hourly maps per day, once per day
  await mkdir(join(SCORES, 'weather'), { recursive: true });
  const haveWeather = new Set((await readdir(join(SCORES, 'weather'))).map(f => f.slice(0, 10)));
  for (let back = 1; back <= days; back++) {
    const date = new Date(Date.parse(today + 'T00:00:00Z') - back * 86400000).toISOString().slice(0, 10);
    if (haveWeather.has(date)) continue;
    const maps = [];
    for (let h = 1; h <= 24; h++) {
      const ms = Date.parse(date + 'T00:00:00Z') + h * 3600000;
      const stamp = new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '');
      maps.push(await fetchJma(`data/map/${stamp}0000.json`));
    }
    if (maps.filter(Boolean).length < 20) { log(`weather ${date}: only ${maps.filter(Boolean).length} hourly maps, skipped`); continue; }
    const w = dailyWeather(maps, Object.keys(stations));
    if (Object.keys(w).length < 20) { log(`weather ${date}: only ${Object.keys(w).length} stations, skipped`); continue; }
    await writeFile(join(SCORES, 'weather', date + '.json'), JSON.stringify({ date, source: 'JMA AMeDAS hourly maps (precipitation1h, temp, humidity)', stations: w }));
    log(`weather ${date}: ${Object.keys(w).length} stations`);
  }
  const forecasts = [];
  try { for (const f of (await readdir(join(SCORES, 'forecast'))).sort()) forecasts.push(await readJson(join(SCORES, 'forecast', f))); } catch {}
  const observed = {};
  for (const f of (await readdir(join(SCORES, 'observed'))).sort()) { const o = await readJson(join(SCORES, 'observed', f)); observed[o.date] = o.stations; }
  const { points } = await readJson(join(ROOT, 'data', 'forecast_points.json'));
  const summary = summarize(forecasts, observed, points);
  const resortObserved = {};
  try {
    for (const f of (await readdir(join(SCORES, 'resort_observed'))).sort()) resortObserved[f.slice(0, 10)] = (await readJson(join(SCORES, 'resort_observed', f))).resorts;
  } catch {}
  // operator checks (webcam, visits): scores/manual_observed.json {entries: [{resort, at, snow24, hours, level, note}]}
  try {
    for (const e of (await readJson(join(SCORES, 'manual_observed.json'))).entries || []) {
      ((resortObserved['manual:' + e.at.slice(0, 10)] ??= {}))[e.resort] = { ...e, manual: true };
    }
  } catch {}
  try {
    const kmaDays = {};
    for (const f of (await readdir(join(SCORES, 'kr_observed'))).sort()) kmaDays[f.slice(0, 10)] = await readJson(join(SCORES, 'kr_observed', f));
    for (const date of Object.keys(kmaDays)) {
      const obs = kmaObservations(kmaDays, date);
      if (Object.keys(obs).length) resortObserved['kma:' + date] = obs;
    }
  } catch {}
  const { levels } = await readJson(join(ROOT, 'data', 'resort_levels.json'));
  const rPairs = resortPairs(forecasts, resortObserved, levels);
  summary.resorts = learnResorts(rPairs);
  // Korea: KMA station snow-depth rises vs our forecast at the station height (for reading, not applied)
  summary.koreaCheck = Object.fromEntries(Object.entries(rPairs).map(([id, p]) => [id, p.snow.filter(x => x.kind === 'kma_depth').slice(-10)])
    .filter(([, list]) => list.length));
  summary.resortRule = RESORT_RULE;
  summary.regionsFromResorts = learnRegionsFromResorts(rPairs, points);
  summary.amedasRatioDiagnostic = summary.learnedFactors; // not applied
  const weather = {};
  try {
    for (const f of (await readdir(join(SCORES, 'weather'))).sort()) { const w = await readJson(join(SCORES, 'weather', f)); weather[w.date] = w.stations; }
    summary.phaseCheck = phaseCheck(forecasts, observed, weather); // for reading: snow or rain, and our temperature error on wet days
  } catch (error) { log('phase check skipped: ' + error.message); }
  summary.regime = learnRegime(forecasts, observed, points);
  summary.audit = auditResorts(rPairs, summary.resorts, levels);
  summary.walkForward = walkForward(rPairs);
  try { summary.audit.mountainTemp = mountainTemp(forecasts, weather); } catch (error) { log('mountain check skipped: ' + error.message); }
  delete summary.learnedFactors;
  await writeFile(join(SCORES, 'summary.json'), JSON.stringify(summary, null, 1));
  // what the factory applies on its next build
  await writeFile(join(SCORES, 'calibration.json'), JSON.stringify({ updated: summary.updated, rule: CALIBRATION,
    note: 'Per resort: precipitation multiplier and temperature bias from the resort\'s own reports. Per region (resorts without reports): multiplier from the reporting resorts of the region. AMeDAS is scored but not applied.',
    wetCooling: wetCoolingFrom(summary.phaseCheck), regions: summary.regionsFromResorts, regimes: { [summary.regime.name]: { factor: summary.regime.factor, source: summary.regime.source } }, resorts: Object.fromEntries(Object.entries(summary.resorts).filter(([, r]) => r.pfactor !== 1 || r.tbias !== 0)
      .map(([id, r]) => [id, { pfactor: r.pfactor, tbias: r.tbias }])) }, null, 1));
  log(`summary from ${forecasts.length} runs, ${Object.keys(observed).length} observed days`);
}

// Morning reports: one per resort per day (the first report after 05:00 with a clock time), kept as given.
// One report per resort per day. The newest collection wins (some pages show the new date before the new numbers:
// Kiroro at 06:55 on Dec 11 dated Dec 11, still Dec 10's 16 cm; at 07:24 the real 5 cm), but only within the morning
// (Hirafu, Dec 13: 07:43 showed 10 cm, 17:12 showed 0 for '24H'), and a later look without a fresh temperature
// keeps the temperature read close to the report time. Returns the new entry, or null when nothing changes.
export function mergeReport(old, r) {
  if (old && !(r.fetched && (!old.fetched || r.fetched > old.fetched))) return null;
  if (old && isMorning(old.at) && !isMorning(r.at)) return null;
  let next = r;
  // the temperature is the one read closest to the report time (a live thermometer keeps moving)
  const tAt = e => at((e.tempFetched || e.fetched || e.at).slice(0, 16).replace('T', ' '));
  const hasT = e => Number.isFinite(e.temp) || Number.isFinite(e.tempTop);
  if (old && old.at === r.at && hasT(old) && (!hasT(r) || Math.abs(tAt(old) - at(r.at)) <= Math.abs(tAt(r) - at(r.at)))) {
    const { tempLate, tempTop, tempLevel, ...rest } = r;
    next = { ...rest, temp: old.temp ?? null, ...(Number.isFinite(old.tempTop) ? { tempTop: old.tempTop } : {}),
      ...(old.tempLevel ? { tempLevel: old.tempLevel } : {}), tempFetched: old.tempFetched || old.fetched };
  }
  if (old && JSON.stringify({ ...old, fetched: 0 }) === JSON.stringify({ ...next, fetched: 0 })) return null;
  return next;
}
const isMorning = stamp => { const h = Number(String(stamp).slice(11, 13)); return h >= 5 && h < 12; };
export function collectReports(weather, now = Date.now()) {
  const byDate = {};
  for (const [id, r] of Object.entries(weather.resorts || {})) {
    if (r.status !== 'ok') continue;
    const fetchedStamp = typeof r.fetched_at_jst === 'string' ? r.fetched_at_jst.slice(0, 16).replace('T', ' ') : null;
    // a page with no time on it (Sapporo Kokusai, Hakkoda, Sugadaira) shows what it shows when we look
    const reported = typeof r.reported_at === 'string' ? r.reported_at : fetchedStamp;
    if (!reported) continue;
    // date-only reports are the morning report of that day: taken as 08:00
    let stamp = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(reported) ? reported
      : /^\d{4}-\d{2}-\d{2}$/.test(reported) ? reported + ' 08:00' : null;
    if (!stamp) continue;
    // a time later than the collection itself is a slip on the page (Dynaland, Dec 12: 'PM7:00' read at 08:32):
    // the reading is the one shown when we looked, so take the collection time
    let slipped = false;
    if (fetchedStamp && at(stamp) - at(fetchedStamp) > 3600000) {
      if (stamp.slice(0, 10) !== fetchedStamp.slice(0, 10)) continue;
      stamp = fetchedStamp; slipped = true;
    }
    // measurements only: skip sources that post a forecast or someone else's value (e.g. '게시 예보값', '외부 값')
    if (/예보|외부|forecast/i.test(r.source_name || '')) continue;
    const ms = at(stamp), hour = Number(stamp.slice(11, 13));
    if (now + 9 * 3600000 - ms > 20 * 3600000 || hour < 5) continue;
    let snow24 = Number.isFinite(r.snowfall_24h_cm) && r.snowfall_24h_cm >= 0 && r.snowfall_24h_cm <= 200 ? r.snowfall_24h_cm : null;
    // thermometers on many pages are live while the report time stays put (Kamui, Dec 12: '08:10' all day, -5 at
    // 08:32, -8 at 20:07): a temperature read more than 3 h after the report time is not the report's
    const fresh = !fetchedStamp || at(fetchedStamp) - ms <= 3 * 3600000;
    const temp = fresh && Number.isFinite(r.temperature_c) && Math.abs(r.temperature_c) <= 40 ? r.temperature_c : null;
    // more new snow than snow on the ground is a wrong reading (e.g. 27 cm new on a 0 cm base)
    const depth = Math.max(...[r.snow_depth_cm, r.top_snow_depth_cm].filter(Number.isFinite));
    if (snow24 !== null && Number.isFinite(depth) && snow24 > depth + 5) snow24 = null;
    // where the thermometer is: a page that also gives a summit temperature shows the base in `temperature_c`;
    // otherwise unknown (a summit, mid-mountain or valley reading all look the same). A summit-only page
    // (Asahidake's Sugatami station) gives just the top.
    const tempTop = fresh && Number.isFinite(r.top_temperature_c) && Math.abs(r.top_temperature_c) <= 40 ? r.top_temperature_c : null;
    const depthOk = v => Number.isFinite(v) && v >= 0 && v <= 1000;
    const depthNow = depthOk(r.snow_depth_cm) ? r.snow_depth_cm : depthOk(r.top_snow_depth_cm) ? r.top_snow_depth_cm : null;
    if (snow24 === null && temp === null && tempTop === null && depthNow === null) continue;
    (byDate[stamp.slice(0, 10)] ??= {})[id] = { at: stamp, snow24, temp, ...(depthNow !== null ? { depth: depthNow, depthAt: depthOk(r.snow_depth_cm) ? 'base' : 'top' } : {}), ...(Number.isFinite(r.measure_height_m) ? { height: r.measure_height_m } : {}), ...(tempTop !== null ? { tempTop, ...(temp !== null ? { tempLevel: 'base' } : {}) } : {}),
      source: r.source_name, ...(stamp !== r.reported_at || slipped ? { assumedTime: true } : {}),
      ...(!fresh && (Number.isFinite(r.temperature_c) || Number.isFinite(r.top_temperature_c)) ? { tempLate: true } : {}),
      ...(typeof r.fetched_at_jst === 'string' ? { fetched: r.fetched_at_jst } : {}) };
  }
  return byDate;
}
// Korea: KMA ASOS station near each resort, hourly snow depth and temperature (one entry per hour).
export function addKmaHour(day, kma) {
  const hour = kma.observed_at_kst?.slice(11, 13);
  if (!hour) return 0;
  let added = 0;
  for (const [id, r] of Object.entries(kma.resorts || {})) {
    if (r.status !== 'ok' || !Number.isFinite(r.station_alt_m)) continue;
    const st = (day.resorts[id] ??= { station: r.station_name, station_id: r.station_id, alt: r.station_alt_m, km: r.distance_km, hours: {} });
    if (st.hours[hour]) continue;
    const v = x => (Number.isFinite(x) ? x : null);
    st.hours[hour] = [v(r.snow_depth_cm), v(r.temperature_c), v(r.precip_1h_mm), v(r.humidity_pct)];
    added++;
  }
  return added;
}
// New snow for the 24 h to 08:00 of `date`: the rises of the hourly snow depth added up (a lower bound: settling
// and melting hide some), plus the 08:00 temperature, at the station's height.
export const KMA_MAX_KM = 15;
export function kmaObservations(days, date) {
  const prev = new Date(Date.parse(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  const out = {};
  for (const id of new Set([...Object.keys(days[prev]?.resorts || {}), ...Object.keys(days[date]?.resorts || {})])) {
    const series = [];
    // KMA leaves the depth empty when there is no snow on the ground: an hour that was reported counts as 0
    const depthAt = (d, h) => { const e = days[d]?.resorts?.[id]?.hours?.[String(h).padStart(2, '0')]; return e ? (Number.isFinite(e[0]) ? e[0] : 0) : undefined; };
    // start from the 08:00 depth (07:00 if that hour was not collected) so a gap at the start is not lost
    series.push(depthAt(prev, 8) ?? depthAt(prev, 7));
    for (let h = 9; h <= 23; h++) series.push(depthAt(prev, h));
    for (let h = 0; h <= 8; h++) series.push(depthAt(date, h));
    const st = days[date]?.resorts?.[id] || days[prev]?.resorts?.[id];
    // A station far from the resort sees other weather (Daegwallyeong is 36 km from Phoenix, over the ridge)
    if (Number.isFinite(st?.km) && st.km > KMA_MAX_KM) continue;
    const known = series.filter(Number.isFinite);
    const temp8 = days[date]?.resorts?.[id]?.hours?.['08']?.[1];
    if (known.length < 18 && !Number.isFinite(temp8)) continue; // ~3/4 of the hours
    let rise = 0, last = null;
    for (const v of series) { if (!Number.isFinite(v)) continue; if (last !== null && v > last) rise += v - last; last = v; }
    // above 0.5 °C wet snow settles as it falls (Daegwallyeong, Dec 10 afternoon: 37.5 -> 33 cm at +1 °C):
    // the depth rise then says little about how much fell
    const temps = [...['08', ...Array.from({ length: 15 }, (_, i) => String(i + 9).padStart(2, '0'))].map(h => days[prev]?.resorts?.[id]?.hours?.[h]?.[1]),
      ...Array.from({ length: 9 }, (_, i) => days[date]?.resorts?.[id]?.hours?.['0' + i]?.[1])].filter(Number.isFinite);
    const wet = temps.some(t => t > 0.5);
    // what fell: the hourly precipitation (water) turned into snow with the measured temperature and humidity,
    // by the same formula as the forecast. Heated gauges catch less in wind, so this is a lower bound too.
    const hoursList = [...['09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23'].map(h => days[prev]?.resorts?.[id]?.hours?.[h]),
      ...Array.from({ length: 9 }, (_, i) => days[date]?.resorts?.[id]?.hours?.['0' + i])];
    const withRain = hoursList.filter(e => e && Number.isFinite(e[2]));
    let precip24 = null, fell = null;
    if (withRain.length >= 18) {
      precip24 = 0; fell = 0;
      for (const e of withRain) {
        precip24 += e[2];
        if (e[2] > 0 && Number.isFinite(e[1])) fell += snowCm(e[2], e[1], Number.isFinite(e[3]) ? e[3] : 95);
      }
      precip24 = Math.round(precip24 * 10) / 10; fell = Math.round(fell * 10) / 10;
    }
    out[id] = { at: date + ' 08:00', hours: 24, height: st.alt, kind: 'kma_depth', source: 'KMA ' + st.station,
      snow24: known.length >= 18 ? Math.round(rise * 10) / 10 : null, temp: Number.isFinite(temp8) ? temp8 : null, ...(wet ? { wet: true } : {}),
      ...(fell !== null ? { fell, precip24 } : {}) };
  }
  return out;
}

async function resorts({ now = Date.now() } = {}) {
  try {
    const kma = await readJson(join(ROOT, 'kma-snow.json'));
    // the newest hour and the earlier hours fetched again (a dropped run no longer leaves a hole)
    for (const hour of [kma, ...(kma.recent_hours || [])]) {
      const date = hour.observed_at_kst?.slice(0, 10);
      if (!date) continue;
      await mkdir(join(SCORES, 'kr_observed'), { recursive: true });
      const path = join(SCORES, 'kr_observed', date + '.json');
      let day = { date, note: 'KMA ASOS hourly snow depth (cm) and temperature (C) near Korean resorts: hours[HH] = [depth, temp, precip 1h, humidity]', resorts: {} };
      try { day = await readJson(path); } catch {}
      if (addKmaHour(day, hour)) await writeFile(path, JSON.stringify(day));
    }
  } catch (error) { log('KMA hours not kept: ' + error.message); }
  const weather = await readJson(join(ROOT, 'jp-resort-weather.json'));
  await mkdir(join(SCORES, 'resort_observed'), { recursive: true });
  for (const [date, reports] of Object.entries(collectReports(weather, now))) {
    const path = join(SCORES, 'resort_observed', date + '.json');
    let day = { date, resorts: {} };
    try { day = await readJson(path); } catch {}
    let added = 0;
    // the newest collection of the day wins: some pages show the new date before the new numbers
    // (Kiroro at 06:55 on Dec 11: dated Dec 11, still Dec 10's 16 cm; at 07:24 the real 5 cm)
    for (const [id, r] of Object.entries(reports)) {
      const next = mergeReport(day.resorts[id], r);
      if (next) { day.resorts[id] = next; added++; }
    }
    if (added) { await writeFile(path, JSON.stringify(day, null, 1)); log(`${date}: ${added} resort reports added or updated`); }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : join(ROOT, 'out');
  (cmd === 'archive' ? archive(resolve(out)) : cmd === 'observe' ? observe() : cmd === 'resorts' ? resorts() : Promise.reject(new Error('archive | observe | resorts')))
    .catch(error => { process.stderr.write(String(error?.stack || error) + '\n'); process.exit(1); });
}
