// Korea truth for the backtest: KMA ASOS hourly observations (API hub, kma_sfctm3.php), past seasons.
//   node scripts/backtest/kma.mjs stations -> backtest/kr/stations.json (ASOS points near our Korean resorts + snowy neighbours)
//   node scripts/backtest/kma.mjs obs      -> backtest/kr/obs/<stn>.json, the same layout as the JMA truth
// Needs KMA_API_KEY (Actions secret). URLs carry the key: never printed.
// A day D is hours 01:00..24:00 KST (the 24:00 reading is 00:00 of D+1), as the factory and JMA count it.
//   snow  = sum of the hourly rises of snow depth (SD_TOT): how JMA counts 降雪の深さ合計, the Japan truth.
//           (KMA's hourly SD_DAY new-snow column is empty at almost every station, so it cannot be the truth.)
//   kmaNew = SD_DAY where reported (kept for reference)
// A day keeps snow=null unless at least 20 of its 24 hours were reported (missing hours are not zero snow).
import { writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEASONS } from './history.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'backtest', 'kr');
const BASE = 'https://apihub.kma.go.kr/api/typ01/url';
const KEY = process.env.KMA_API_KEY;
const log = m => process.stderr.write(m + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// near our resorts (live kma-snow.json) plus the snowy ASOS of Gangwon and the inland mountains
export const STATIONS = ['100', '216', '101', '203', '284', '114', '212', '257', '211', '105', '104', '90', '95', '217', '121', '221', '202', '106', '127', '135', '248'];
// kma_sfctm2/3 columns (whitespace separated), as scripts/kma_snow.py reads them
const COL = { tm: 0, stn: 1, ta: 11, hm: 13, rn: 15, sd_day: 20, sd_tot: 21 };

async function get(endpoint, params) {
  const url = `${BASE}/${endpoint}?${new URLSearchParams({ ...params, authKey: KEY })}`;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
      const buf = await r.arrayBuffer(), text = new TextDecoder('euc-kr').decode(buf);
      if (!r.ok || text.trimStart().startsWith('{')) throw new Error(`${endpoint} HTTP ${r.status} ${text.slice(0, 120)}`);
      return text;
    } catch (e) { log(`${endpoint}: ${e.message}`); await sleep(4000 * (i + 1)); }
  }
  return null;
}
const num = v => { const x = Number(v); return Number.isFinite(x) && x > -9 ? x : null; };

async function stations() {
  if (!KEY) throw new Error('KMA_API_KEY missing');
  // stn_snow.php lists the stations that measure snow (the live collector uses the same list)
  const text = await get('stn_snow.php', { stn: '', mode: '0', help: '0' });
  const out = {};
  for (const line of (text || '').split('\n')) {
    if (line.startsWith('#')) continue;
    const t = line.trim().split(/\s+/);
    if (t.length < 7 || !STATIONS.includes(t[0])) continue;
    const lon = Number(t[1]), lat = Number(t[2]), alt = Number(t[4]);
    if (![lon, lat, alt].every(Number.isFinite)) continue;
    out[t[0]] = { name: t[6], lat, lon, alt };
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'stations.json'), JSON.stringify({ note: 'KMA ASOS snow stations for the Korea backtest', stations: out }, null, 1));
  for (const [id, s] of Object.entries(out)) log(`station ${id} ${s.name} ${s.lat.toFixed(3)} ${s.lon.toFixed(3)} ${s.alt} m`);
  log(`stations ${Object.keys(out).length}/${STATIONS.length}`);
}

export function parseHourly(text) {
  const hours = {};
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const t = line.trim().split(/\s+/);
    if (!/^\d{12}$/.test(t[COL.tm])) continue;
    const tm = t[COL.tm];
    const stamp = `${tm.slice(0, 4)}-${tm.slice(4, 6)}-${tm.slice(6, 8)}T${tm.slice(8, 10)}:00`;
    hours[stamp] = { ta: num(t[COL.ta]), rn: num(t[COL.rn]), sdDay: num(t[COL.sd_day]), sdTot: num(t[COL.sd_tot]) };
  }
  return hours;
}
// hours -> {D: {p, t, snow, gain, depth, hours}}
export function dailyFromHours(hours, measures = true) {
  const days = {};
  const stamps = Object.keys(hours).sort();
  let lastDepth = null;
  for (const s of stamps) {
    const h = hours[s];
    const d = new Date(Date.parse(s + ':00Z') - 3600000).toISOString().slice(0, 10); // 00:00 belongs to the day before
    const x = (days[d] ??= { n: 0, p: 0, pn: 0, tsum: 0, tn: 0, sd: null, gain: 0, depth: null, depthN: 0 });
    x.n++;
    if (h.rn !== null) { x.p += h.rn; x.pn++; } else x.pn++; // a blank hourly rain means none fell (KMA leaves it empty)
    if (h.ta !== null) { x.tsum += h.ta; x.tn++; }
    if (h.sdDay !== null) x.sd = Math.max(x.sd ?? 0, h.sdDay);
    if (h.sdTot !== null) {
      x.depthN++; x.depth = Math.max(x.depth ?? 0, h.sdTot);
      if (lastDepth !== null && h.sdTot > lastDepth) x.gain += h.sdTot - lastDepth;
      lastDepth = h.sdTot;
    }
  }
  const r1 = v => Math.round(v * 10) / 10;
  return Object.fromEntries(Object.entries(days).map(([d, x]) => {
    const full = x.n >= 20;
    // snow: KMA's own daily new snow when reported. KMA leaves the snow columns empty (-9) when there is no snow,
    // so a fully reported day without a figure is 0 — but only at a station that reports snow at all that season.
    const kmaNew = !full || !measures ? null : x.sd !== null ? x.sd : 0;
    const snow = full && measures ? r1(x.gain) : null;
    return [d, { p: full ? r1(x.p) : null, t: x.tn >= 20 ? r1(x.tsum / x.tn) : null, snow, gain: snow,
      kmaNew: kmaNew === null ? null : r1(kmaNew), depth: x.depth, hours: x.n }];
  }));
}

async function obs() {
  if (!KEY) throw new Error('KMA_API_KEY missing');
  const { stations: st } = JSON.parse(await (await import('node:fs/promises')).readFile(join(OUT, 'stations.json'), 'utf8'));
  await mkdir(join(OUT, 'obs'), { recursive: true });
  const ids = Object.keys(st), days = Object.fromEntries(ids.map(id => [id, {}]));
  let shown = false;
  for (const season of SEASONS) {
    const hours = Object.fromEntries(ids.map(id => [id, {}]));
    const stamps = [];
    for (let t = Date.parse(season.from + 'T01:00:00Z'); t <= Date.parse(season.to + 'T00:00:00Z') + 86400000; t += 3600000) stamps.push(t);
    // one call per hour for every station (kma_sfctm2.php, the endpoint the live collector is approved for)
    let missing = 0;
    for (let i = 0; i < stamps.length; i += 6) {
      await Promise.all(stamps.slice(i, i + 6).map(async t => {
        const tm = new Date(t).toISOString().slice(0, 16).replace(/[-T:]/g, '');
        const text = await get('kma_sfctm2.php', { tm, stn: '0', help: '0' });
        if (!text) { missing++; return; }
        if (!shown) { const line = text.split('\n').find(l => /^\s*\d{12}\s/.test(l)); log('sample row: ' + (line || '').trim().slice(0, 200)); shown = true; }
        for (const line of text.split('\n')) {
          const p = line.trim().split(/\s+/);
          if (!hours[p[COL.stn]] || p[COL.tm] !== tm) continue;
          Object.assign(hours[p[COL.stn]], parseHourly(line));
        }
      }));
      if (i % 480 === 0) log(`${season.name}: ${i}/${stamps.length} hours`);
    }
    log(`${season.name}: ${missing} hours without an answer`);
    for (const id of ids) {
      const measures = Object.values(hours[id]).some(h => h.sdDay !== null || h.sdTot !== null);
      if (!measures) log(`obs ${id}: no snow readings in ${season.name} -> snow unknown`);
      Object.assign(days[id], dailyFromHours(hours[id], measures));
    }
  }
  for (const [sid, s] of Object.entries(st)) {
    const d = Object.fromEntries(Object.entries(days[sid]).filter(([D]) => SEASONS.some(x => D >= x.from && D <= x.to)));
    await writeFile(join(OUT, 'obs', sid + '.json'), JSON.stringify({ sid, ...s, days: d }));
    const v = Object.values(d);
    log(`obs ${sid} ${s.name}: ${v.length} days, snow known ${v.filter(x => x.snow !== null).length}, snowy(>=1cm) ${v.filter(x => x.snow >= 1).length}, total ${Math.round(v.reduce((a, x) => a + (x.snow || 0), 0))} cm, depth-gain total ${Math.round(v.reduce((a, x) => a + (x.gain || 0), 0))} cm`);
  }
}

// Every snow-measuring ASOS station, every hour of both seasons, for the rain/snow line study:
//   node scripts/backtest/kma.mjs hours -> backtest/kr/hourly/<season>.json
//   { stations: {stn: {name, lat, lon, alt}}, cols: [...], hours: {"YYYY-MM-DDTHH:00": {stn: [ta, td, hm, rn, rnDay, sdHr3, sdTot, ww]}} }
// Missing values are null. rn is KMA's RN column (in winter it is filled every 3 hours); rnDay is the day's running total.
const HCOL = { ta: 11, td: 12, hm: 13, rn: 15, rnDay: 16, sdHr3: 19, sdTot: 21, ww: 24 };
async function hours() {
  if (!KEY) throw new Error('KMA_API_KEY missing');
  const text = await get('stn_snow.php', { stn: '', mode: '0', help: '0' });
  const st = {};
  for (const line of (text || '').split('\n')) {
    if (line.startsWith('#')) continue;
    const t = line.trim().split(/\s+/);
    if (t.length < 7 || !/^\d+$/.test(t[0])) continue;
    const lon = Number(t[1]), lat = Number(t[2]), alt = Number(t[4]);
    if ([lon, lat, alt].every(Number.isFinite)) st[t[0]] = { name: t[6], lat, lon, alt };
  }
  log(`snow stations: ${Object.keys(st).length}`);
  await mkdir(join(OUT, 'hourly'), { recursive: true });
  const cols = Object.keys(HCOL);
  let shown = false;
  for (const season of SEASONS) {
    const out = {}, stamps = [];
    for (let t = Date.parse(season.from + 'T00:00:00Z'); t <= Date.parse(season.to + 'T00:00:00Z') + 86400000; t += 3600000) stamps.push(t);
    let missing = 0;
    for (let i = 0; i < stamps.length; i += 6) {
      await Promise.all(stamps.slice(i, i + 6).map(async t => {
        const tm = new Date(t).toISOString().slice(0, 16).replace(/[-T:]/g, '');
        const body = await get('kma_sfctm2.php', { tm, stn: '0', help: '0' });
        if (!body) { missing++; return; }
        const row = {};
        for (const line of body.split('\n')) {
          const p = line.trim().split(/\s+/);
          if (p[0] !== tm || !st[p[1]]) continue;
          if (!shown) { log('columns sample: ' + p.slice(0, 26).join(' ')); shown = true; }
          row[p[1]] = cols.map(c => c === 'ww' ? (p[HCOL.ww] && p[HCOL.ww] !== '-9' && p[HCOL.ww] !== '-' ? p[HCOL.ww] : null) : num(p[HCOL[c]]));
        }
        out[`${tm.slice(0, 4)}-${tm.slice(4, 6)}-${tm.slice(6, 8)}T${tm.slice(8, 10)}:00`] = row;
      }));
      if (i % 720 === 0) log(`${season.name}: ${i}/${stamps.length} hours`);
    }
    log(`${season.name}: ${missing} hours without an answer`);
    await writeFile(join(OUT, 'hourly', season.name + '.json'), JSON.stringify({ stations: st, cols, hours: out }));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  ({ stations, obs, hours })[cmd]?.().catch(e => { log(e.stack); process.exit(1); }) ?? (log('stations | obs'), process.exit(1));
}
