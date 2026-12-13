#!/usr/bin/env node
// SNOW EYE forecast factory, all resorts.
// Downloads the newest complete ECMWF IFS open-data run (0.1°, CC BY 4.0), decodes each field once and
// samples every SNOW EYE weather point. Writes one small JSON per resort, at the model's own grid height:
//   <out>/ecmwf/<id>.json  { id, run, start, z, grid, t[], rh[], p[] }
//     start  first hour, Japan local time (YYYY-MM-DDTHH:00); one value per hour after that
//     past   how many of those hours come from earlier runs (up to 96 h before this run)
//     pfactor  learned precipitation multiplier already applied to p (scores/calibration.json), if not 1
//     tbias    learned temperature correction (°C) already added to t, if not 0
//     tail     the last hours come from NOAA GFS 0.25° (public domain): {model, run, hours}
//     z      model grid height (m): a slope at height h gets t + (z - h) * 0.0065
//     t      2 m temperature at the grid height, 0.1 °C (integer)
//     rh     2 m relative humidity, % (integer)
//     p      precipitation in the hour ending at that time, 0.01 mm (integer)
//     w      10 m wind speed, 0.1 m/s (integer; null where a source had none)
//     g      10 m wind gust (max over the model step), 0.1 m/s
//     pl     the air above, per pressure level: {levels:[1000,925,850,700], gh (m), t (0.1 °C), r (%), ws (0.1 m/s)},
//            each an array per level; lets SNOW EYE use the real temperature, humidity and wind at slope height
//   <out>/index.json  { run, built, model, points, attribution }
// The SNOW EYE page/server turns this into top/mid/base rows and snow with its own formula.
//
//   node scripts/forecast/build.mjs --out out [--res 0p1] [--force]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectPoints, latestRun, PRESSURE_LEVELS } from './ecmwf-factory.mjs';
import { regionOf, REGIME, inRegimeBox, regimeHours } from './score.mjs';
import { gfsHourly, latestGfsRun } from './gfs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const OUT = resolve(arg('--out', join(ROOT, 'out')));
const RES = arg('--res', '0p1');
const FORCE = process.argv.includes('--force');
const log = msg => process.stderr.write(`[${new Date().toISOString().slice(11, 19)}] ${msg}\n`);

const relativeHumidity = (t, td) =>
  Math.min(100, 100 * Math.exp(17.625 * td / (243.04 + td)) / Math.exp(17.625 * t / (243.04 + t)));
const jst = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 13) + ':00';

// Hourly values at the grid height. 2t/2d are interpolated between steps; accumulated tp is spread evenly
// over each step interval (the value at hh:00 is the preceding hour, as in Open-Meteo).
export function hourlyAtGrid(point, steps, runMs) {
  const out = { start: jst(runMs + (steps[0] + 1) * 3600000), t: [], rh: [], p: [], w: [], g: [] };
  const levels = PRESSURE_LEVELS.filter(L => Number.isFinite(point.steps[steps[0]]?.['t' + L]));
  if (levels.length) out.pl = { levels, gh: levels.map(() => []), t: levels.map(() => []), r: levels.map(() => []), ws: levels.map(() => []) };
  for (let k = 1; k < steps.length; k++) {
    const a = steps[k - 1], b = steps[k], A = point.steps[a], B = point.steps[b];
    if (!A || !B) throw new Error(`missing step ${a}/${b}`);
    const rain = Math.max(0, (B.tp - A.tp) * 1000) / (b - a);
    for (let h = a + 1; h <= b; h++) {
      const w = (h - a) / (b - a);
      const t = A['2t'] + (B['2t'] - A['2t']) * w - 273.15;
      const td = A['2d'] + (B['2d'] - A['2d']) * w - 273.15;
      out.t.push(Math.round(t * 10));
      out.rh.push(Math.round(relativeHumidity(t, td)));
      out.p.push(Math.round(rain * 100));
      const u = A['10u'] + (B['10u'] - A['10u']) * w, v = A['10v'] + (B['10v'] - A['10v']) * w;
      out.w.push(Number.isFinite(u) && Number.isFinite(v) ? Math.round(Math.hypot(u, v) * 10) : null);
      out.g.push(Number.isFinite(B['10fg']) ? Math.round(B['10fg'] * 10) : null); // max gust over the step
      levels.forEach((L, li) => {
        const lin = k => A[k + L] + (B[k + L] - A[k + L]) * w;
        out.pl.gh[li].push(Math.round(lin('gh')));
        out.pl.t[li].push(Math.round((lin('t') - 273.15) * 10));
        out.pl.r[li].push(Math.round(Math.max(0, Math.min(100, lin('r')))));
        out.pl.ws[li].push(Math.round(Math.hypot(lin('u'), lin('v')) * 10));
      });
    }
  }
  return out;
}

const hourMs = 3600000;
export const TAIL_HOURS = 36;

// GFS hours moved from the GFS grid height to the ECMWF grid height of the file; only hours right after the
// last ECMWF hour, without gaps.
export function appendTail(entry, g, gfsRun) {
  const lastStamp = hourOf(entry.start) + (entry.t.length - 1) * hourMs; // Japan time as UTC-stamped ms
  const t = [], rh = [], p = [], wind = [];
  let expect = lastStamp + hourMs;
  g.times.forEach((ms, k) => {
    if (ms + 9 * hourMs !== expect) return;
    t.push(Math.round((g.t[k] + (g.z - entry.z) * 0.0065) * 10)); rh.push(Math.round(g.rh[k])); p.push(Math.round(g.p[k] * 100));
    wind.push(Number.isFinite(g.w?.[k]) ? Math.round(g.w[k] * 10) : null);
    expect += hourMs;
  });
  if (!t.length) return entry;
  const add = { t, rh, p, w: wind };
  return { ...mapSeries(entry, (arr, name) => [...arr, ...(add[name] || Array(t.length).fill(null))]),
    tail: { model: 'gfs', run: new Date(gfsRun.ms).toISOString(), hours: t.length } };
}
const hourOf = stamp => Date.parse(stamp + ':00Z');
const stampOf = ms => new Date(ms).toISOString().slice(0, 13) + ':00';
export const PAST_HOURS = 96;
export const WET_P = 10; // 0.1 mm in the hour (p is in 0.01 mm)

// The past days: hours of earlier runs before the new run's first hour (the first 12 h of each run, the
// most accurate part) are kept in front, up to PAST_HOURS, so the page can show the last 3 days.
// Only kept when the grid point is the same.
// Every hourly array of a file, by name ('t', 'rh', 'p', 'w', 'g', 'pl.t.2', ...), so past/tail hours stay aligned.
export function seriesNames(entry) {
  const names = ['t', 'rh', 'p', 'w', 'g', 'preg', 'pwet'].filter(k => Array.isArray(entry[k]));
  if (entry.pl) for (const k of ['gh', 't', 'r', 'ws']) entry.pl.levels.forEach((_, li) => names.push(`pl.${k}.${li}`));
  return names;
}
export function getSeries(entry, name) {
  if (!name.startsWith('pl.')) return entry[name];
  const [, k, li] = name.split('.');
  return entry.pl?.[k]?.[Number(li)];
}
export function mapSeries(entry, fn) {
  const out = { ...entry };
  for (const k of ['t', 'rh', 'p', 'w', 'g', 'preg', 'pwet']) if (Array.isArray(entry[k])) out[k] = fn(entry[k], k);
  if (entry.pl) {
    out.pl = { ...entry.pl };
    for (const k of ['gh', 't', 'r', 'ws']) out.pl[k] = entry.pl[k].map((arr, li) => fn(arr, `pl.${k}.${li}`));
  }
  return out;
}

export function keepPast(entry, previous) {
  if (!previous || previous.z !== entry.z || !Array.isArray(previous.t)) return entry;
  const start = hourOf(entry.start), prevStart = hourOf(previous.start);
  if (!Number.isFinite(prevStart) || prevStart >= start) return entry;
  const from = Math.max(prevStart, start - PAST_HOURS * hourMs);
  const a = (from - prevStart) / hourMs, b = Math.min((start - prevStart) / hourMs, previous.t.length);
  if (b <= a || b < (start - prevStart) / hourMs) return entry; // gap between runs: do not join
  const samePl = JSON.stringify(previous.pl?.levels) === JSON.stringify(entry.pl?.levels);
  return { ...mapSeries(entry, (arr, name) => {
    const prev = name.startsWith('pl.') && !samePl ? null : getSeries(previous, name);
    return [...(Array.isArray(prev) && prev.length >= b ? prev.slice(a, b) : Array(b - a).fill(null)), ...arr];
  }), start: stampOf(from), past: b - a };
}

export function checkPoint(entry) {
  const n = entry.t.length;
  // a full build has >= 72 h; the season backfill builds only the first 12 h of old runs
  const min = Number(process.env.FORECAST_MIN_HOURS) || 72;
  if (n < min || entry.rh.length !== n || entry.p.length !== n) throw new Error(`${entry.id}: bad length ${n}`);
  if (!Number.isFinite(entry.z) || entry.z < -50 || entry.z > 4000) throw new Error(`${entry.id}: bad z ${entry.z}`);
  if (entry.t.some(v => !Number.isInteger(v) || v < -600 || v > 450)) throw new Error(`${entry.id}: bad t`);
  if (entry.rh.some(v => !Number.isInteger(v) || v < 0 || v > 100)) throw new Error(`${entry.id}: bad rh`);
  if (entry.p.some(v => !Number.isInteger(v) || v < 0 || v > 20000)) throw new Error(`${entry.id}: bad p`);
  for (const name of seriesNames(entry)) if (getSeries(entry, name).length !== n) throw new Error(`${entry.id}: ${name} length`);
  if (entry.w && (entry.w.length !== n || entry.w.some(v => v !== null && (!Number.isInteger(v) || v < 0 || v > 1000)))) throw new Error(`${entry.id}: bad w`);
}

export async function build({ points, out = OUT, res = RES, force = FORCE, fetchImpl = fetch, now = Date.now(),
  runId = process.env.ECMWF_RUN, concurrency = Number(process.env.ECMWF_CONCURRENCY || 4), calibration = null, gfs = process.env.GFS_TAIL !== 'off',
  gfsFetch = fetchImpl } = {}) {
  const OUT = out, RES = res, FORCE = force;
  const ids = Object.keys(points);
  const run = runId
    ? { date: runId.slice(0, 8), hour: Number(runId.slice(8, 10)) }
    : await latestRun({ resolution: RES, fetchImpl, now });
  const runMs = Date.UTC(+run.date.slice(0, 4), +run.date.slice(4, 6) - 1, +run.date.slice(6, 8), run.hour);
  const runIso = new Date(runMs).toISOString();
  let previous = null;
  try { previous = JSON.parse(await readFile(join(OUT, 'index.json'), 'utf8')); } catch {}
  if (!FORCE && previous?.run === runIso && previous?.points === ids.length) {
    log(`run ${runIso} already published, nothing to do`);
    return 'unchanged';
  }
  log(`building ECMWF ${RES} run ${runIso} for ${ids.length} points`);
  const { steps, series } = await collectPoints(ids.map(id => points[id]), {
    ...run, resolution: RES, concurrency, fetchImpl, log,
    pressure: process.env.ECMWF_PRESSURE === 'off' ? [] : PRESSURE_LEVELS, gusts: true,
    maxStep: Number(process.env.ECMWF_MAX_STEP) || Infinity // backfill for scoring only needs the first days
  });
  // GFS fills the 36 h after the ECMWF run ends (ECMWF open data stops at 360 h) so day 16 is complete.
  const lastMs = runMs + steps[steps.length - 1] * 3600000;
  let tail = null, gfsRun = null;
  if (gfs) {
    try {
      gfsRun = await latestGfsRun({ fetchImpl: gfsFetch, now });
      tail = await gfsHourly(ids.map(id => points[id]), lastMs, lastMs + TAIL_HOURS * 3600000, { run: gfsRun, fetchImpl: gfsFetch, log });
    } catch (error) { log('GFS tail skipped: ' + (error?.message || error)); tail = null; }
  }
  await mkdir(join(OUT, 'ecmwf'), { recursive: true });
  for (let i = 0; i < ids.length; i++) {
    const point = series[i];
    let entry = { id: ids[i], run: runIso, z: Math.round(point.z), grid: point.grid, ...hourlyAtGrid(point, steps, runMs) };
    if (tail?.[i]) entry = appendTail(entry, tail[i], gfsRun);
    // learned corrections (scores/calibration.json), undone by the scoring so they never learn from themselves.
    // Hokkaido: its snow misses come from the Sea of Japan bands in cold outbreaks (AMeDAS Dec 6-12: west side
    // on cold days 1.54, east side 0.91), so the region-wide factor is not spread over the whole island: points
    // of the west box get max(own, region, regime) on their cold hours (850 hPa <= -12 °C), their own factor
    // (or none) otherwise; points outside the box only their own.
    const own = calibration?.resorts?.[ids[i]];
    const region = regionOf(points[ids[i]]);
    const ok = f => Number.isFinite(f) && f >= 0.5 && f <= 2.5;
    let base = ok(own?.pfactor) ? own.pfactor : region === 'hokkaido' ? 1 : calibration?.regions?.[region]?.factor;
    if (!ok(base)) base = 1;
    if (base !== 1) entry = { ...entry, pfactor: base, p: entry.p.map(v => Math.round(v * base)) };
    if (region === 'hokkaido' && inRegimeBox(points[ids[i]])) {
      const regionF = calibration?.regions?.hokkaido?.factor, regimeF = calibration?.regimes?.[REGIME.name]?.factor;
      const cold = Math.min(REGIME.max, Math.max(base, ok(regionF) ? regionF : 1, ok(regimeF) ? regimeF : 1));
      const hours = regimeHours(entry);
      if (hours && cold > base) {
        const extra = Math.round(cold / base * 1000) / 1000;
        const preg = entry.p.map((_, k) => (hours[k] ? 1 : 0));
        if (preg.some(Boolean)) entry = { ...entry, regime: { name: REGIME.name, factor: extra, total: Math.round(cold * 100) / 100 }, preg,
          p: entry.p.map((v, k) => (preg[k] && Number.isFinite(v) ? Math.round(v * extra) : v)) };
      }
    }
    const tbias = own?.tbias;
    if (Number.isFinite(tbias) && tbias !== 0 && Math.abs(tbias) <= 3) {
      // the slope temperature above the model ground comes from the pressure levels, so they move too
      // (before Dec 13 only `t` moved, and a correction learned from a summit thermometer never reached the summit)
      const dt = Math.round(tbias * 10);
      entry = { ...entry, tbias, t: entry.t.map(v => (Number.isFinite(v) ? v + dt : v)),
        ...(entry.pl ? { pl: { ...entry.pl, t: entry.pl.t.map(row => row.map(v => (Number.isFinite(v) ? v + dt : v))) } } : {}) };
    }
    // While it rains or snows the model's air is too warm: melting and evaporation cool it towards 0 °C, which the
    // 9 km model only half does (AMeDAS while wet: forecast +0.6 °C; High1/O2 +0.6..0.7; Yongpyong Dec 13 18:00
    // snowing at 0 °C, forecast +0.4..0.7 and half rain). The learned amount comes off the precipitating hours.
    const wc = calibration?.wetCooling?.value;
    if (Number.isFinite(wc) && wc > 0 && wc <= 1.5) {
      const dt = Math.round(wc * 10), pwet = entry.p.map(v => (Number.isFinite(v) && v >= WET_P ? 1 : 0));
      if (pwet.some(Boolean)) entry = { ...entry, wetCool: Math.round(wc * 100) / 100, pwet,
        t: entry.t.map((v, k) => (pwet[k] && Number.isFinite(v) ? v - dt : v)),
        ...(entry.pl ? { pl: { ...entry.pl, t: entry.pl.t.map(row => row.map((v, k) => (pwet[k] && Number.isFinite(v) ? v - dt : v))) } } : {}) };
    }
    try { entry = keepPast(entry, JSON.parse(await readFile(join(OUT, 'ecmwf', ids[i] + '.json'), 'utf8'))); } catch {}
    checkPoint(entry);
    await writeFile(join(OUT, 'ecmwf', ids[i] + '.json'), JSON.stringify(entry));
  }
  const index = {
    run: runIso, built: new Date().toISOString(), model: `ECMWF IFS ${RES === '0p1' ? '0.1°' : '0.25°'} open data`,
    points: ids.length, hours: series.length ? steps[steps.length - 1] : 0,
    attribution: 'Contains modified ECMWF IFS open data (CC BY 4.0): point extraction, hourly interpolation. https://www.ecmwf.int/en/forecasts/datasets/open-data'
  };
  await writeFile(join(OUT, 'index.json'), JSON.stringify(index, null, 1));
  log(`done: ${ids.length} points, ${index.hours} h`);
  return 'built';
}

async function main() {
  const { points } = JSON.parse(await readFile(join(ROOT, 'data', 'forecast_points.json'), 'utf8'));
  let calibration = null;
  try { calibration = JSON.parse(await readFile(join(ROOT, 'scores', 'calibration.json'), 'utf8')); } catch {}
  process.stdout.write(await build({ points, calibration }) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => { process.stderr.write(String(error?.stack || error) + '\n'); process.exit(1); });
}
