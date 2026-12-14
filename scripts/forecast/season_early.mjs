#!/usr/bin/env node
// The early season (September 1 until our own season ledger begins) replayed with today's factory, so the season
// totals no longer lean on Open-Meteo for those months. Same method as season_backfill.mjs: the first 12 h of every
// 00/12 UTC ECMWF run from the AWS archive, today's interpolation, snow formula and calibration (no MSM blend:
// Open-Meteo keeps no archive of MSM runs). Each chunk of runs writes its own file, so chunks can run side by side:
//   scores/season_early/<FROM>.json   { from, to, before, runs: [ok runs], skipped: [runs], byRun: { run: { id: [top, mid, base] } } }
// byRun: the snow of the run's own first 12 hours, only hours before the ledger's first hour.
// The archive does not reach back to September (0p1 files are kept ~2 months), so the reader uses the unbroken
// tail of runs that ends at the ledger and Open-Meteo before it.
//   FROM=2026083112 TO=2026091500 node scripts/forecast/season_early.mjs
import { readFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';
import { firstHour, snowAtHour } from './season.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = async (p, f) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return f; } };
const hourMs = 3600000;
const runMs = id => Date.UTC(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8), +id.slice(8, 10));
const runId = ms => new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '');

const now = Date.now();
// STATIONS=1: the same replay at the JMA snow stations (backtest/stations.json, each at its own height) to check
// it against what the stations measured -> scores/season_early_st/
const STATIONS = process.env.STATIONS === '1';
let points, levels;
if (STATIONS) {
  const { stations } = await read(join(ROOT, 'backtest', 'stations.json'));
  points = {}; levels = {};
  for (const [sid, st] of Object.entries(stations)) { points['st' + sid] = [st.lat, st.lon]; levels['st' + sid] = [st.alt, st.alt, st.alt]; }
} else {
  ({ points } = await read(join(ROOT, 'data', 'forecast_points.json')));
  ({ levels } = await read(join(ROOT, 'data', 'resort_levels.json')));
}
const calibration = await read(join(ROOT, 'scores', 'calibration.json'), null);
const main = await read(join(ROOT, 'scores', 'season.json'), null);
const first = main ? firstHour(main) : null;
if (first === null) throw new Error('the season ledger has no first hour');
const lastDay = new Date(first + 9 * hourMs).toISOString().slice(0, 10); // first day of the ledger: kept out
const FROM = process.env.FROM, TO = process.env.TO;
if (!/^\d{10}$/.test(FROM || '') || !/^\d{10}$/.test(TO || '')) throw new Error('FROM and TO: YYYYMMDDHH');
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null; // retry just these runs

const file = join(ROOT, 'scores', STATIONS ? 'season_early_st' : 'season_early', FROM + '.json');
await mkdir(dirname(file), { recursive: true });
let old = await read(file, null);
if (old && !old.byRun) old = null; // the first format kept days only: replay again
const byRun = old?.byRun || {};
// a retry keeps what the chunk already had and adds the runs that were skipped
const done = new Set(old?.runs || []);
const skipped = [];
process.env.ECMWF_MAX_STEP = '12';
process.env.FORECAST_MIN_HOURS = '12';
process.env.ECMWF_ATTEMPTS ??= '12';
for (let ms = runMs(FROM); ms <= runMs(TO); ms += 12 * hourMs) {
  const id = runId(ms);
  if (done.has(id) || (ONLY && !ONLY.has(id))) continue;
  if (ms + 12 * hourMs > first + 12 * hourMs) break; // nothing of this run is before the ledger
  const out = await mkdtemp(join(tmpdir(), 'early-'));
  try {
    // 0.1° files are kept ~2 months; the archive keeps 0.25° much longer: use it for older runs
    const opts = { points, out, runId: id, force: true, calibration, gfs: false, concurrency: Number(process.env.ECMWF_CONCURRENCY || 3) };
    const old = now - ms > 50 * 24 * hourMs; // 0.1° is gone by then: straight to 0.25°
    if (old) await build({ ...opts, res: '0p25' });
    else try { await build({ ...opts, res: '0p1' }); }
    catch (error) { if (!/\b404 /.test(String(error.message))) throw error; await build({ ...opts, res: '0p25' }); process.stdout.write(`run ${id}: 0.25°\n`); }
    let added = 0;
    const totals = {};
    for (const pid of Object.keys(points)) {
      const entry = await read(join(out, 'ecmwf', pid + '.json'), null); if (!entry) continue;
      const lv = levels[pid] || [entry.z, entry.z, entry.z];
      const t0 = Date.parse(entry.start.length === 16 ? entry.start + ':00Z' : entry.start) - 9 * hourMs;
      const sum = [0, 0, 0]; let n = 0;
      for (let i = 0; i < entry.p.length; i++) {
        const h = t0 + i * hourMs, lead = (h - ms) / hourMs; // value of the hour ending at h
        if (lead < 1 || lead > 12 || h > first) continue;
        const cm = snowAtHour(entry, i, lv); if (!cm) continue;
        for (let k = 0; k < 3; k++) sum[k] += cm[k]; n++;
      }
      if (n) { totals[pid] = sum.map(v => Math.round(v * 100) / 100); added += n; }
    }
    byRun[id] = totals;
    if (!added) throw new Error('no hours');
    done.add(id);
    process.stdout.write(`run ${id}: ${added} hours\n`);
  } catch (error) { skipped.push(id); process.stdout.write(`run ${id}: skipped (${error.message})\n`); }
  finally { await rm(out, { recursive: true, force: true }); }
  await new Promise(r => setTimeout(r, 5000));
}
const oldSkipped = (old?.skipped || []).filter(id => !done.has(id));
await writeFile(file, JSON.stringify({ from: FROM, to: TO, before: lastDay, runs: [...done].sort(),
  skipped: [...new Set([...oldSkipped, ...skipped])].sort(), byRun }));
process.stdout.write(`chunk ${FROM}-${TO}: ${done.size} runs, skipped ${skipped.join(' ') || 'none'}\n`);
