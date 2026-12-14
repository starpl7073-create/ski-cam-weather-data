#!/usr/bin/env node
// The early season (September 1 until our own season ledger begins) replayed with today's factory, so the season
// totals no longer lean on Open-Meteo for those months. Same method as season_backfill.mjs: the first 12 h of every
// 00/12 UTC ECMWF run from the AWS archive, today's interpolation, snow formula and calibration (no MSM blend:
// Open-Meteo keeps no archive of MSM runs). Each chunk of runs writes its own file, so chunks can run side by side:
//   scores/season_early/<FROM>.json   { from, to, runs: [ok runs], skipped: [runs], resorts: { id: { 'YYYY-MM-DD': [top, mid, base] } } }
// Days are Japan days; only days before the ledger's first day are kept (the ledger starts at 00:00 JST).
//   FROM=2026083112 TO=2026091500 node scripts/forecast/season_early.mjs
import { readFile, writeFile, mkdtemp, rm, mkdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';
import { emptyLedger, addEntry, fold, firstHour } from './season.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = async (p, f) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return f; } };
const hourMs = 3600000;
const runMs = id => Date.UTC(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8), +id.slice(8, 10));
const runId = ms => new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '');

const now = Date.now();
const { points } = await read(join(ROOT, 'data', 'forecast_points.json'));
const { levels } = await read(join(ROOT, 'data', 'resort_levels.json'));
const calibration = await read(join(ROOT, 'scores', 'calibration.json'), null);
const main = await read(join(ROOT, 'scores', 'season.json'), null);
const first = main ? firstHour(main) : null;
if (first === null) throw new Error('the season ledger has no first hour');
const lastDay = new Date(first + 9 * hourMs).toISOString().slice(0, 10); // first day of the ledger: kept out
const FROM = process.env.FROM, TO = process.env.TO;
if (!/^\d{10}$/.test(FROM || '') || !/^\d{10}$/.test(TO || '')) throw new Error('FROM and TO: YYYYMMDDHH');
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null; // retry just these runs

const file = join(ROOT, 'scores', 'season_early', FROM + '.json');
await mkdir(dirname(file), { recursive: true });
const old = await read(file, null);
const ledger = emptyLedger(now);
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
    await build({ points, out, runId: id, force: true, calibration, gfs: false, concurrency: Number(process.env.ECMWF_CONCURRENCY || 3) });
    let added = 0;
    for (const pid of Object.keys(points)) {
      const entry = await read(join(out, 'ecmwf', pid + '.json'), null); if (!entry) continue;
      added += addEntry(ledger, pid, entry, levels[pid] || [entry.z, entry.z, entry.z], ms);
    }
    if (!added) throw new Error('no hours');
    done.add(id);
    process.stdout.write(`run ${id}: ${added} hours\n`);
  } catch (error) { skipped.push(id); process.stdout.write(`run ${id}: skipped (${error.message})\n`); }
  finally { await rm(out, { recursive: true, force: true }); }
  await new Promise(r => setTimeout(r, 5000));
}
fold(ledger, now + 400 * 24 * hourMs); // every hour into its Japan day
const resorts = old?.resorts || {};
for (const [id, r] of Object.entries(ledger.resorts)) {
  const days = (resorts[id] ??= {});
  for (const [day, v] of Object.entries(r.days)) {
    if (day >= lastDay) continue;
    days[day] = (days[day] || [0, 0, 0]).map((x, k) => Math.round((x + v[k]) * 10) / 10);
  }
}
const oldSkipped = (old?.skipped || []).filter(id => !done.has(id));
await writeFile(file, JSON.stringify({ from: FROM, to: TO, before: lastDay, runs: [...done].sort(),
  skipped: [...new Set([...oldSkipped, ...skipped])].sort(), resorts }));
process.stdout.write(`chunk ${FROM}-${TO}: ${done.size} runs, skipped ${skipped.join(' ') || 'none'}\n`);
