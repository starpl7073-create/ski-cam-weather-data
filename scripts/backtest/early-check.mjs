#!/usr/bin/env node
// Checks the early-season replay (scores/season_early_st, the factory at the JMA snow stations, each at its own
// height) against what those stations measured (backtest/obs2627, JMA daily snowfall 降雪合計, clean days only).
// Same hours on both sides: the replay's hours before the season ledger (Japan days up to the day before it).
//   node scripts/backtest/early-check.mjs [from YYYY-MM-DD]   -> backtest/early_check.txt
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regionOf } from '../forecast/score.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = async p => JSON.parse(await readFile(p, 'utf8'));
const FROM = process.argv[2] || '2026-09-01';
const hourMs = 3600000;

const byRun = {}; let before = null;
for (const n of (await readdir(join(ROOT, 'scores', 'season_early_st'))).filter(n => n.endsWith('.json'))) {
  const c = await read(join(ROOT, 'scores', 'season_early_st', n));
  before = c.before;
  for (const id of c.runs) if (c.byRun?.[id]) byRun[id] = c.byRun[id];
}
const runs = Object.keys(byRun).sort();
const runMs = id => Date.UTC(+id.slice(0, 4), +id.slice(4, 6) - 1, +id.slice(6, 8), +id.slice(8, 10));
// a run covers the 12 h after it; keep the runs whose hours fall in Japan days FROM .. before-1
const fromMs = Date.parse(FROM + 'T00:00:00+09:00'), toMs = Date.parse(before + 'T00:00:00+09:00');
const used = runs.filter(id => runMs(id) >= fromMs - 12 * hourMs && runMs(id) < toMs);
const missing = [];
for (let ms = Math.floor(fromMs / (12 * hourMs)) * 12 * hourMs; ms < toMs; ms += 12 * hourMs) {
  const id = new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '');
  if (!byRun[id]) missing.push(id);
}
// days touched by a missing run are left out on both sides (and every run that touches such a day)
const jday = ms => new Date(ms + 9 * hourMs - 1).toISOString().slice(0, 10); // the day of the hour ending at ms
const runDays = id => [...new Set([1, 12].map(k => jday(runMs(id) + k * hourMs)))];
const dropped = new Set(missing.flatMap(runDays));
const days = []; for (let ms = fromMs; ms < toMs; ms += 24 * hourMs) { const d = new Date(ms + 9 * hourMs).toISOString().slice(0, 10); if (!dropped.has(d)) days.push(d); }
const kept = used.filter(id => runDays(id).every(d => !dropped.has(d) && d >= FROM && d < before));

const rows = [];
for (const n of await readdir(join(ROOT, 'backtest', 'obs2627'))) {
  const o = await read(join(ROOT, 'backtest', 'obs2627', n));
  const sid = 'st' + o.sid;
  let obs = 0, clean = true;
  for (const d of days) { const v = o.days[d]?.snow; if (v === null || v === undefined) { clean = false; break; } obs += v; }
  if (!clean) continue;
  let fc = 0; for (const id of kept) fc += byRun[id][sid]?.[0] || 0;
  rows.push({ sid: o.sid, name: o.name, alt: o.alt, region: regionOf([o.lat, o.lon]), hill: o.alt >= 150, obs, fc });
}
const line = (label, list) => {
  const o = list.reduce((s, r) => s + r.obs, 0), f = list.reduce((s, r) => s + r.fc, 0);
  return `${label.padEnd(28)} stations ${String(list.length).padStart(3)}  measured ${o.toFixed(0).padStart(6)} cm  replay ${f.toFixed(0).padStart(6)} cm  ratio ${(o ? f / o : NaN).toFixed(2)}`;
};
const out = [
  `Early-season replay vs JMA stations, Japan days ${FROM} .. ${days[days.length - 1]} (${days.length} days kept, ${dropped.size} left out for missing runs; ${kept.length} runs, missing ${missing.length}${missing.length ? ': ' + missing.slice(0, 8).join(' ') : ''})`,
  'Only stations with every day clean. Replay = the factory at the station (its own height), first 12 h of each run.',
  '',
  line('all', rows),
  ...[...new Set(rows.map(r => r.region))].sort().map(g => line(g, rows.filter(r => r.region === g))),
  line('hokkaido hill (>=150 m)', rows.filter(r => r.region === 'hokkaido' && r.hill)),
  line('hokkaido coast (<150 m)', rows.filter(r => r.region === 'hokkaido' && !r.hill)),
  line('honshu >=500 m', rows.filter(r => r.region !== 'hokkaido' && r.alt >= 500)),
  '',
  'per station (measured / replay cm):',
  ...rows.sort((a, b) => b.obs - a.obs).map(r => `  ${r.name.padEnd(8)} ${String(r.alt).padStart(4)} m ${r.region.padEnd(9)} ${r.obs.toFixed(0).padStart(5)} / ${r.fc.toFixed(0).padStart(5)}`)
];
await writeFile(join(ROOT, 'backtest', 'early_check.txt'), out.join('\n') + '\n');
console.log(out.slice(0, 12).join('\n'));
