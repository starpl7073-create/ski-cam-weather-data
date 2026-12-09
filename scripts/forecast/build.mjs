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
//   <out>/index.json  { run, built, model, points, attribution }
// The SNOW EYE page/server turns this into top/mid/base rows and snow with its own formula.
//
//   node scripts/forecast/build.mjs --out out [--res 0p1] [--force]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectPoints, latestRun } from './ecmwf-factory.mjs';
import { regionOf } from './score.mjs';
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
  const out = { start: jst(runMs + (steps[0] + 1) * 3600000), t: [], rh: [], p: [], w: [] };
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
  return { ...entry, t: [...entry.t, ...t], rh: [...entry.rh, ...rh], p: [...entry.p, ...p],
    ...(entry.w ? { w: [...entry.w, ...wind] } : {}),
    tail: { model: 'gfs', run: new Date(gfsRun.ms).toISOString(), hours: t.length } };
}
const hourOf = stamp => Date.parse(stamp + ':00Z');
const stampOf = ms => new Date(ms).toISOString().slice(0, 13) + ':00';
export const PAST_HOURS = 96;

// The past days: hours of earlier runs before the new run's first hour (the first 12 h of each run, the
// most accurate part) are kept in front, up to PAST_HOURS, so the page can show the last 3 days.
// Only kept when the grid point is the same.
export function keepPast(entry, previous) {
  if (!previous || previous.z !== entry.z || !Array.isArray(previous.t)) return entry;
  const start = hourOf(entry.start), prevStart = hourOf(previous.start);
  if (!Number.isFinite(prevStart) || prevStart >= start) return entry;
  const from = Math.max(prevStart, start - PAST_HOURS * hourMs);
  const a = (from - prevStart) / hourMs, b = Math.min((start - prevStart) / hourMs, previous.t.length);
  if (b <= a || b < (start - prevStart) / hourMs) return entry; // gap between runs: do not join
  return { ...entry, start: stampOf(from), past: b - a,
    t: [...previous.t.slice(a, b), ...entry.t], rh: [...previous.rh.slice(a, b), ...entry.rh], p: [...previous.p.slice(a, b), ...entry.p],
    ...(entry.w ? { w: [...(Array.isArray(previous.w) ? previous.w.slice(a, b) : Array(b - a).fill(null)), ...entry.w] } : {}) };
}

export function checkPoint(entry) {
  const n = entry.t.length;
  if (n < 72 || entry.rh.length !== n || entry.p.length !== n) throw new Error(`${entry.id}: bad length ${n}`);
  if (!Number.isFinite(entry.z) || entry.z < -50 || entry.z > 4000) throw new Error(`${entry.id}: bad z ${entry.z}`);
  if (entry.t.some(v => !Number.isInteger(v) || v < -600 || v > 450)) throw new Error(`${entry.id}: bad t`);
  if (entry.rh.some(v => !Number.isInteger(v) || v < 0 || v > 100)) throw new Error(`${entry.id}: bad rh`);
  if (entry.p.some(v => !Number.isInteger(v) || v < 0 || v > 20000)) throw new Error(`${entry.id}: bad p`);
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
    ...run, resolution: RES, concurrency, fetchImpl, log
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
    // learned corrections (scores/calibration.json): the resort's own (from its reports) win over the region's.
    // The scoring undoes them, so they never learn from themselves.
    const own = calibration?.resorts?.[ids[i]];
    const factor = Number.isFinite(own?.pfactor) ? own.pfactor : calibration?.regions?.[regionOf(points[ids[i]])]?.factor;
    if (Number.isFinite(factor) && factor !== 1 && factor >= 0.5 && factor <= 2.5) {
      entry = { ...entry, pfactor: factor, p: entry.p.map(v => Math.round(v * factor)) };
    }
    const tbias = own?.tbias;
    if (Number.isFinite(tbias) && tbias !== 0 && Math.abs(tbias) <= 3) {
      entry = { ...entry, tbias, t: entry.t.map(v => v + Math.round(tbias * 10)) };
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
