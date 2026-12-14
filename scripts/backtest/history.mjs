// Past seasons, clean data only, scored as if live (each day knows only the days before it).
//   node scripts/backtest/history.mjs stations  -> backtest/stations.json  (our AMeDAS snow stations -> JMA archive ids)
//   node scripts/backtest/history.mjs obs       -> backtest/obs/<sid>.json  (JMA daily values; flagged values dropped)
//   node scripts/backtest/history.mjs fc        -> backtest/fc/<model>/<sid>.json (Open-Meteo previous_day1, lead 24 h)
//   node scripts/backtest/history.mjs run       -> backtest/summary.json
// Truth: JMA's own archive (過去の気象データ). A value carrying any quality mark (")" quasi, "]" incomplete, "#"
// doubtful, "×" missing, "///", "--") is dropped, as are days with any dropped value we need.
// Forecasts: the value each model gave 24 h before each hour (Open-Meteo Previous Runs). ECMWF 9 km (ecmwf_ifs,
// what the factory uses) exists from Oct 2025, ECMWF 0.25° from Dec 2024, JMA MSM from 2018. No pressure levels in
// that archive: the station height uses the lapse rate from the grid cell.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snowCm, wetBulb, regionOf } from '../forecast/score.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, process.env.BT_DIR || 'backtest');
const JMA = 'https://www.data.jma.go.jp/stats/etrn';
const PREV = 'https://previous-runs-api.open-meteo.com/v1/forecast';
export const SEASONS = [
  { name: '2024-25', from: '2024-12-01', to: '2025-03-31', models: ['ecmwf_ifs025', 'jma_msm'] },
  { name: '2025-26', from: '2025-12-01', to: '2026-03-31', models: ['ecmwf_ifs', 'ecmwf_ifs025', 'jma_msm'] },
];
const LAPSE = 0.0065;
const log = m => process.stderr.write(m + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = async p => JSON.parse(await readFile(p, 'utf8'));
async function get(url, { tries = 4, json = false } = {}) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90000), headers: { 'user-agent': 'snow-eye-backtest (github.com/starpl7073-create)' } });
      if (r.status === 429) { await sleep(60000); continue; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return json ? await r.json() : await r.text();
    } catch (e) { log(`${url.slice(0, 120)}: ${e.message}`); await sleep(3000 * (i + 1)); }
  }
  return null;
}

// ---- 1. station ids in JMA's archive (prefecture pages list every point with its block number) ----
export function parsePrefecture(html) {
  const out = [];
  for (const m of html.matchAll(/viewPoint\('([as])','(\d+)','([^']+)','[^']*','(\d+)','([\d.]+)','(\d+)','([\d.]+)','([\d.-]+)'/g)) {
    const [, kind, block, name, latD, latM, lonD, lonM, alt] = m;
    out.push({ kind, block, name, lat: +latD + +latM / 60, lon: +lonD + +lonM / 60, alt: +alt });
  }
  return out;
}
async function stations() {
  const jma = await readJson(join(ROOT, 'jma-snow.json'));
  const table = await get('https://www.jma.go.jp/bosai/amedas/const/amedastable.json', { json: true });
  const ours = {};
  for (const r of Object.values(jma.resorts || {})) if (r.station_id) ours[r.station_id] = { name: r.station_name_ja, alt: r.station_alt_m };
  const byPrec = {};
  for (const sid of Object.keys(ours)) (byPrec[sid.slice(0, 2)] ??= []).push(sid);
  const out = {};
  for (const [prec, sids] of Object.entries(byPrec)) {
    const html = await get(`${JMA}/select/prefecture.php?prec_no=${prec}&block_no=&year=&month=&day=&view=`);
    const pts = html ? parsePrefecture(html) : [];
    for (const sid of sids) {
      const t = table?.[sid], name = ours[sid].name;
      const lat = t ? t.lat[0] + t.lat[1] / 60 : null, lon = t ? t.lon[0] + t.lon[1] / 60 : null;
      const p = pts.find(x => x.name === name) || (lat && pts.find(x => Math.abs(x.lat - lat) < 0.01 && Math.abs(x.lon - lon) < 0.01));
      if (!p || !lat) { log(`no archive id for ${sid} ${name}`); continue; }
      out[sid] = { name, prec, block: p.block, kind: p.kind, lat, lon, alt: ours[sid].alt };
    }
    await sleep(500);
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'stations.json'), JSON.stringify({ note: 'our AMeDAS snow stations and their ids in the JMA archive', stations: out }, null, 1));
  log(`stations: ${Object.keys(out).length}/${Object.keys(ours).length}`);
}

// ---- 2. truth: daily precipitation, mean temperature, snowfall (降雪合計), clean values only ----
// '--' is JMA's 'nothing happened' (0); any other mark or a blank -> null
const clean = v => (v === '--' ? 0 : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);
export function parseDaily(html, kind) {
  const rows = {};
  const table = html.match(/<table[^>]*class=['"]data2_s['"][\s\S]*?<\/table>/);
  if (!table) return rows;
  for (const tr of table[0].matchAll(/<tr class="mtx"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, '').trim());
    const day = Number(cells[0]); if (!day) continue;
    // s (manned): 日|気圧 現地|海面|降水 合計|1h|10m|気温 平均|最高|最低|湿度 平均|最小|...|雪 降雪|最深積雪
    // a (AMeDAS): 日|降水 合計|1h|10m|気温 平均|最高|最低|湿度 平均|最小|...|雪 降雪|最深積雪
    const idx = kind === 's' ? { p: 3, t: 6, snow: cells.length - 4, depth: cells.length - 3 } : { p: 1, t: 4, snow: cells.length - 2, depth: cells.length - 1 };
    rows[day] = { p: clean(cells[idx.p]), t: clean(cells[idx.t]), snow: clean(cells[idx.snow]), depth: clean(cells[idx.depth]) };
  }
  return rows;
}
async function obs() {
  const { stations: st } = await readJson(join(OUT, 'stations.json'));
  // OBS_FROM/OBS_TO (YYYY-MM-DD) + OBS_DIR: another period into another folder (this season's check of the replay)
  const seasons = process.env.OBS_FROM ? [{ from: process.env.OBS_FROM, to: process.env.OBS_TO }] : SEASONS;
  const dir = process.env.OBS_DIR ? join(ROOT, process.env.OBS_DIR) : join(OUT, 'obs');
  await mkdir(dir, { recursive: true });
  for (const [sid, s] of Object.entries(st)) {
    // OBS_ONLY_EMPTY=1: fetch only stations whose file has no days (Dec 14: manned stations were all empty —
    // their pages write class='data2_s' with single quotes and the parser only knew double quotes)
    if (process.env.OBS_ONLY_EMPTY) { try { if (Object.keys((await readJson(join(dir, sid + '.json'))).days).length) continue; } catch {} }
    const days = {};
    for (const season of seasons) {
      for (let m = new Date(season.from.slice(0, 8) + '01T00:00:00Z'); m <= new Date(season.to + 'T00:00:00Z'); m.setUTCMonth(m.getUTCMonth() + 1)) {
        const y = m.getUTCFullYear(), mo = m.getUTCMonth() + 1;
        const html = await get(`${JMA}/view/daily_${s.kind}1.php?prec_no=${s.prec}&block_no=${s.block}&year=${y}&month=${mo}&day=&view=`);
        if (!html) continue;
        for (const [d, v] of Object.entries(parseDaily(html, s.kind))) days[`${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`] = v;
        await sleep(400);
      }
    }
    await writeFile(join(dir, sid + '.json'), JSON.stringify({ sid, ...s, days }));
    log(`obs ${sid} ${s.name}: ${Object.values(days).filter(v => v.snow !== null).length} clean snow days`);
  }
}

// ---- 3. forecasts: lead 24 h, hourly, at each station's own coordinates ----
async function fc() {
  const { stations: st } = await readJson(join(OUT, 'stations.json'));
  const list = Object.entries(st);
  for (const season of SEASONS) for (const model of season.models) {
    await mkdir(join(OUT, 'fc', model), { recursive: true });
    for (let i = 0; i < list.length; i += 20) {
      const batch = list.slice(i, i + 20);
      const q = new URLSearchParams({ latitude: batch.map(([, s]) => s.lat.toFixed(4)).join(','), longitude: batch.map(([, s]) => s.lon.toFixed(4)).join(','),
        elevation: batch.map(() => 'nan').join(','), models: model, timezone: 'Asia/Tokyo', start_date: season.from,
        end_date: new Date(Date.parse(season.to) + 86400000).toISOString().slice(0, 10),
        hourly: ['temperature_2m', 'relative_humidity_2m', 'precipitation'].map(v => v + '_previous_day1').join(',') });
      const j = await get(`${PREV}?${q}`, { json: true });
      if (!j) continue;
      const arr = Array.isArray(j) ? j : [j];
      for (let k = 0; k < batch.length; k++) {
        const [sid] = batch[k], h = arr[k]?.hourly; if (!h) continue;
        const path = join(OUT, 'fc', model, sid + '.json');
        let prev = { sid, model, z: Math.round(arr[k].elevation), hours: {} };
        try { prev = await readJson(path); } catch {}
        h.time.forEach((t, n) => {
          const p = h.precipitation_previous_day1[n], T = h.temperature_2m_previous_day1[n], rh = h.relative_humidity_2m_previous_day1[n];
          if ([p, T].every(Number.isFinite)) prev.hours[t] = [Math.round(p * 100) / 100, Math.round(T * 10) / 10, rh];
        });
        await writeFile(path, JSON.stringify(prev));
      }
      await sleep(2000);
    }
    log(`fc ${season.name} ${model} done`);
  }
}

// ---- 4. the test: walk forward through each season ----
// A Japan day D is hours 01:00..24:00 (JMA's daily values). Forecast snow at the station height from the 2 m
// temperature with the lapse rate. Learned, each only from days before D: a precipitation factor per region, the
// wet cooling (forecast minus observed mean temperature on wet days), and the Hokkaido-west cold factor.
export function dayForecast(f, date, alt, wc = 0) {
  let snow = 0, precip = 0, tSum = 0, n = 0;
  const d0 = Date.parse(date + 'T00:00:00Z');
  for (let h = 1; h <= 24; h++) {
    const t = new Date(d0 + h * 3600000).toISOString().slice(0, 13) + ':00';
    const v = f.hours[t]; if (!v) return null;
    const [p, T, rh] = v, ta = T + (f.z - alt) * LAPSE - (p >= 0.1 ? wc : 0);
    snow += snowCm(p, ta, Number.isFinite(rh) ? rh : 90); precip += p; tSum += ta; n++;
  }
  return { snow, precip, tMean: tSum / n };
}
const shrink = (ratio, n, k) => 1 + (ratio - 1) * n / (n + k);
export const RULES = { regionShrink: 15, regionMin: 0.6, regionMax: 2.2, wetShrink: 10, wetMax: 1.5, coldT: -4, coldShrink: 15, coldMax: 2.2 };
const westBox = s => s.lat >= 42.3 && s.lon <= 142.3 && s.lat >= 41.4;

export function walk(stations, obsBy, fcBy, season) {
  const dates = [];
  for (let d = Date.parse(season.from); d <= Date.parse(season.to); d += 86400000) dates.push(new Date(d).toISOString().slice(0, 10));
  const hist = []; // {date, sid, region, west, obs, raw, rawPrecip, tObs, tFc, wetObs}
  const rows = [];
  for (const date of dates) {
    const past = hist.filter(x => x.date < date);
    // learned from the past only
    const wet = past.filter(x => x.pObs >= 5 && Number.isFinite(x.tObs));
    const wcMean = wet.length ? wet.reduce((a, x) => a + (x.tFc - x.tObs), 0) / wet.length : 0;
    const wc = Math.max(0, Math.min(RULES.wetMax, wcMean * wet.length / (wet.length + RULES.wetShrink)));
    const regionF = {};
    for (const r of new Set(past.map(x => x.region))) {
      const sn = past.filter(x => x.region === r && !x.cold && Math.max(x.obs, x.raw) >= 3);
      const o = sn.reduce((a, x) => a + x.obs, 0), f = sn.reduce((a, x) => a + x.raw, 0);
      regionF[r] = f > 0 ? Math.max(RULES.regionMin, Math.min(RULES.regionMax, shrink(o / f, sn.length, RULES.regionShrink))) : 1;
    }
    const coldPast = past.filter(x => x.cold && Math.max(x.obs, x.raw) >= 3);
    const co = coldPast.reduce((a, x) => a + x.obs, 0), cf = coldPast.reduce((a, x) => a + x.raw, 0);
    const coldF = cf > 0 ? Math.max(1, Math.min(RULES.coldMax, shrink(co / cf, coldPast.length, RULES.coldShrink))) : 1;
    for (const [sid, s] of Object.entries(stations)) {
      const o = obsBy[sid]?.days?.[date], f = fcBy[sid];
      if (!o || !f || o.snow === null) continue;
      const raw = dayForecast(f, date, s.alt, 0), wcF = dayForecast(f, date, s.alt, wc);
      if (!raw || !wcF) continue;
      const region = regionOf([s.lat, s.lon]), cold = westBox(s) && raw.tMean <= RULES.coldT;
      const factor = cold ? Math.max(regionF[region] ?? 1, coldF) : (regionF[region] ?? 1);
      const learned = wcF.snow * factor;
      rows.push({ date, sid, region, cold, obs: o.snow, raw: raw.snow, learned, wc, factor });
      hist.push({ date, sid, region, cold, obs: o.snow, raw: raw.snow, pObs: o.p, tObs: o.t, tFc: raw.tMean });
    }
  }
  return rows;
}
export function score(rows, k = 'raw') {
  const sn = rows.filter(r => Math.max(r.obs, r.raw) >= 3);
  const mae = l => (l.length ? Math.round(l.reduce((a, r) => a + Math.abs(r[k] - r.obs), 0) / l.length * 100) / 100 : null);
  const hit = sn.filter(r => r.obs >= 10), caught = hit.filter(r => r[k] >= 5).length;
  return { stationDays: rows.length, snowyDays: sn.length, observed: Math.round(sn.reduce((a, r) => a + r.obs, 0)),
    forecast: Math.round(sn.reduce((a, r) => a + r[k], 0)), mae: mae(sn),
    bigDays: hit.length, bigDaysCaught: caught }; // obs >= 10 cm, forecast at least 5 cm
}
async function run() {
  const { stations: st } = await readJson(join(OUT, 'stations.json'));
  const obsBy = {};
  for (const f of await readdir(join(OUT, 'obs'))) { const o = await readJson(join(OUT, 'obs', f)); obsBy[o.sid] = o; }
  const summary = { updated: new Date().toISOString(), rules: RULES,
    note: 'Lead 24 h forecasts vs JMA daily snowfall (clean values only). learned = factors from earlier days of the same season only. snowy = obs or raw >= 3 cm. bigDaysCaught: obs >= 10 cm and forecast >= 5 cm.',
    seasons: {} };
  for (const season of SEASONS) {
    const res = {};
    const learnedBy = {};
    for (const model of season.models) {
      const fcBy = {};
      try { for (const f of await readdir(join(OUT, 'fc', model))) { const x = await readJson(join(OUT, 'fc', model, f)); fcBy[x.sid] = x; } } catch { continue; }
      const rows = walk(st, obsBy, fcBy, season);
      learnedBy[model] = new Map(rows.map(r => [r.date + r.sid, r]));
      res[model] = { raw: score(rows, 'raw'), learned: score(rows, 'learned'),
        byRegion: Object.fromEntries([...new Set(rows.map(r => r.region))].map(g => [g, { raw: score(rows.filter(r => r.region === g), 'raw'), learned: score(rows.filter(r => r.region === g), 'learned') }])),
        hokkaidoWestCold: { raw: score(rows.filter(r => r.cold), 'raw'), learned: score(rows.filter(r => r.cold), 'learned') },
        finalFactors: rows.length ? { wetCooling: Math.round(rows.at(-1).wc * 100) / 100 } : null };
    }
    // a 50/50 blend of the learned ECMWF and learned MSM, on the days both have
    const e = learnedBy.ecmwf_ifs || learnedBy.ecmwf_ifs025, m = learnedBy.jma_msm;
    if (e && m) {
      const rows = [...e.values()].filter(r => m.has(r.date + r.sid)).map(r => ({ ...r, blend: (r.learned + m.get(r.date + r.sid).learned) / 2, raw: r.raw }));
      res.blendLearned = score(rows.map(r => ({ ...r, learned: r.blend })), 'learned');
    }
    summary.seasons[season.name] = res;
  }
  await writeFile(join(OUT, 'summary.json'), JSON.stringify(summary, null, 1));
  log(JSON.stringify(summary.seasons, null, 1).slice(0, 4000));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  ({ stations, obs, fc, run })[cmd]?.().catch(e => { log(e.stack); process.exit(1); }) ?? (log('stations | obs | fc | run'), process.exit(1));
}
