#!/usr/bin/env node
// Rebuilds the season ledger's own hours from archived ECMWF runs (the AWS mirror keeps them): the first 12 h
// of every 00/12 UTC run from FROM to the latest, with today's factory (interpolation, formula, calibration).
// Open-Meteo `before` is kept; the comparison is refetched at the next build.
//   FROM=2026120612 node scripts/forecast/season_backfill.mjs
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';
import { latestRun } from './ecmwf-factory.mjs';
import { emptyLedger, addEntry, fold } from './season.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LEDGER = join(ROOT, 'scores', 'season.json');
const read = async (p, f) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return f; } };

const now = Date.now();
const { points } = await read(join(ROOT, 'data', 'forecast_points.json'));
const { levels } = await read(join(ROOT, 'data', 'resort_levels.json'));
const calibration = await read(join(ROOT, 'scores', 'calibration.json'), null);
const old = await read(LEDGER, null);
const ledger = emptyLedger(now);
if (old?.before) ledger.before = old.before;
const from = process.env.FROM || '2026120612';
let ms = Date.UTC(+from.slice(0, 4), +from.slice(4, 6) - 1, +from.slice(6, 8), +from.slice(8, 10));
const latest = await latestRun({ now });
const lastMs = Date.UTC(+latest.date.slice(0, 4), +latest.date.slice(4, 6) - 1, +latest.date.slice(6, 8), latest.hour);
process.env.ECMWF_MAX_STEP = '12';
process.env.FORECAST_MIN_HOURS = '12';
process.env.ECMWF_ATTEMPTS ??= '12'; // the S3 mirror answers 503 (slow down) to bursts on old runs
for (; ms <= lastMs; ms += 12 * 3600000) {
  const runId = new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '');
  const out = await mkdtemp(join(tmpdir(), 'season-'));
  try {
    await build({ points, out, runId, force: true, calibration, gfs: false, concurrency: Number(process.env.ECMWF_CONCURRENCY || 8) });
    let added = 0;
    for (const id of Object.keys(points)) {
      const entry = await read(join(out, 'ecmwf', id + '.json'), null); if (!entry) continue;
      added += addEntry(ledger, id, entry, levels[id] || [entry.z, entry.z, entry.z], ms);
    }
    process.stdout.write(`run ${runId}: ${added} hours\n`);
  } catch (error) { process.stdout.write(`run ${runId}: skipped (${error.message})\n`); }
  finally { await rm(out, { recursive: true, force: true }); }
  await new Promise(r => setTimeout(r, 15000));
}
fold(ledger, now);
ledger.run = new Date(lastMs).toISOString();
await writeFile(LEDGER, JSON.stringify(ledger));
const sum = id => { const r = ledger.resorts[id]; const s = [0, 0, 0]; for (const v of [...Object.values(r.days), ...Object.values(r.hours)]) for (let k = 0; k < 3; k++) s[k] += v[k]; return s.map(v => Math.round(v * 10) / 10); };
for (const id of ['yongpyong', 'alpensia', 'o2', 'high1', 'kiroro', 'hirafu']) process.stdout.write(`${id}: ${JSON.stringify(old?.resorts?.[id] ? 'was ' : '')}${JSON.stringify(sum(id))}\n`);
