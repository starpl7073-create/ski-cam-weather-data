// JMA MSM (5 km, every 3 h, 4 days, Japan and Korea) as a second, separate forecast: archived and scored against the
// same observations as ECMWF, with its own learned factors. It does not touch the published forecast.
//   node scripts/forecast/msm.mjs collect   -> scores/forecast_msm/<YYYYMMDDHH>.json (same layout as scores/forecast)
//   node scripts/forecast/msm.mjs compare   -> scores/msm_summary.json (MSM vs ECMWF on the same days, and MSM's own factors)
// Why: ECMWF (9 km) misses narrow sea-effect bands (Kiroro Dec 13: 15 cm reported, 1.8 cm raw ECMWF); MSM is built
// for them. Whether it does better here is for the observations to say.
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveRun, stationsFrom, resortPairs, learnResorts, summarize, phaseCheck, kmaObservations, regionOf, walkForward } from './score.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCORES = join(ROOT, 'scores');
const API = process.env.MSM_API || 'https://api.open-meteo.com/v1/forecast';
const LEVELS = [1000, 925, 850, 700];
const BATCH = 40;
const log = msg => process.stderr.write(msg + '\n');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function msmUrl(batch) {
  const hourly = ['temperature_2m', 'relative_humidity_2m', 'precipitation',
    ...LEVELS.flatMap(l => [`temperature_${l}hPa`, `relative_humidity_${l}hPa`, `geopotential_height_${l}hPa`])];
  const q = new URLSearchParams({
    latitude: batch.map(([, p]) => p[0]).join(','), longitude: batch.map(([, p]) => p[1]).join(','),
    elevation: batch.map(() => 'nan').join(','), // no downscaling: the grid cell as it is, like the ECMWF entries
    hourly: hourly.join(','), models: 'jma_msm', timezone: 'Asia/Tokyo', past_days: '1', forecast_days: '4' });
  return `${API}?${q}`;
}

// one Open-Meteo location -> an entry like ecmwf/<id>.json (t 0.1 °C, p 0.01 mm, rh %, pl gh m / t 0.1 °C / r %)
export function toEntry(id, loc) {
  const h = loc?.hourly;
  if (!h?.time?.length || !Number.isFinite(loc.elevation)) return null;
  const n = h.time.length, int = (v, k) => (Number.isFinite(v) ? Math.round(v * k) : null);
  // the last hours of the 4 days come without data in MSM's shorter runs: cut where precipitation stops being given
  let last = n; while (last > 0 && !Number.isFinite(h.precipitation[last - 1])) last--;
  if (last < 24) return null;
  const cut = a => a.slice(0, last);
  return { id, model: 'jma_msm', z: Math.round(loc.elevation), start: h.time[0],
    t: cut(h.temperature_2m.map(v => int(v, 10))), rh: cut(h.relative_humidity_2m.map(v => int(v, 1))),
    p: cut(h.precipitation.map(v => int(v, 100))),
    pl: { levels: LEVELS, gh: LEVELS.map(l => cut((h[`geopotential_height_${l}hPa`] || []).map(v => int(v, 1)))),
      t: LEVELS.map(l => cut((h[`temperature_${l}hPa`] || []).map(v => int(v, 10)))),
      r: LEVELS.map(l => cut((h[`relative_humidity_${l}hPa`] || []).map(v => int(v, 1)))) } };
}

export async function fetchMsm(points, { fetchImpl = fetch, pause = 1500 } = {}) {
  const list = Object.entries(points), out = {};
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetchImpl(msmUrl(batch), { signal: AbortSignal.timeout(60000) });
        if (r.status === 429) { log('MSM 429, waiting'); await sleep(60000); continue; }
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json(), arr = Array.isArray(j) ? j : [j];
        batch.forEach(([id], k) => { const e = toEntry(id, arr[k]); if (e) out[id] = e; });
        break;
      } catch (error) { log(`MSM batch ${i / BATCH}: ${error.message}`); await sleep(5000); }
    }
    await sleep(pause);
  }
  return out;
}

async function collect(now = Date.now()) {
  const { points } = await readJson(join(ROOT, 'data', 'forecast_points.json'));
  const stations = stationsFrom(await readJson(join(ROOT, 'jma-snow.json')));
  let reporting = [];
  try { reporting = Object.keys((await readJson(join(ROOT, 'jp-resort-weather.json'))).resorts || {}); } catch {}
  try { reporting = [...new Set([...reporting, ...(await readJson(join(ROOT, 'data', 'watch_resorts.json'))).resorts])]; } catch {}
  const korea = Object.keys(points).filter(id => regionOf(points[id]) === 'korea');
  const wanted = [...new Set([...Object.values(stations).map(s => s.resort), ...reporting, ...korea])].filter(id => points[id]);
  const entries = await fetchMsm(Object.fromEntries(wanted.map(id => [id, points[id]])));
  if (Object.keys(entries).length < wanted.length * 0.8) throw new Error(`MSM: only ${Object.keys(entries).length}/${wanted.length} points`);
  // the run time is not given: the hour we looked is used, so a "lead 1" score never sees a forecast made later
  const run = new Date(Math.floor(now / 3600000) * 3600000).toISOString();
  const resortFiles = Object.fromEntries([...reporting, ...korea].filter(id => entries[id]).map(id => [id, entries[id]]));
  const result = { ...archiveRun({ run }, entries, stations, resortFiles), model: 'jma_msm' };
  await mkdir(join(SCORES, 'forecast_msm'), { recursive: true });
  await writeFile(join(SCORES, 'forecast_msm', run.slice(0, 13).replace(/[-T:]/g, '') + '.json'), JSON.stringify(result));
  log(`MSM ${run}: ${Object.keys(entries).length} points, ${Object.keys(result.stations).length} stations, ${Object.keys(result.resorts).length} resorts`);
}

// Past days at once: Open-Meteo keeps every MSM run since 2018 (Previous Runs API). `_previous_day1` is the value
// forecast 24 h before each hour, so a lead-1 forecast for every past day can be scored now instead of waiting.
// Surface only (2 m temperature, humidity, precipitation): slope heights then use the lapse rate.
const PREVIOUS_API = process.env.MSM_PREVIOUS_API || 'https://previous-runs-api.open-meteo.com/v1/forecast';
export function previousUrl(batch, days) {
  const q = new URLSearchParams({
    latitude: batch.map(([, p]) => p[0]).join(','), longitude: batch.map(([, p]) => p[1]).join(','),
    elevation: batch.map(() => 'nan').join(','),
    hourly: ['temperature_2m', 'relative_humidity_2m', 'precipitation'].map(v => v + '_previous_day1').join(','),
    models: 'jma_msm', timezone: 'Asia/Tokyo', past_days: String(days), forecast_days: '1' });
  return `${PREVIOUS_API}?${q}`;
}
// one continuous lead-24 h series -> one archive "run" per Japan day D, covering D-1 and D, issued just before D-1
export function previousRuns(series, stations, resortIds) {
  const days = new Set();
  for (const e of Object.values(series)) for (const t of e.time) days.add(t.slice(0, 10));
  const runs = [];
  for (const d of [...days].sort().slice(1)) {
    const from = new Date(Date.parse(d + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10) + 'T00:00';
    const entries = {};
    for (const [id, e] of Object.entries(series)) {
      const i0 = e.time.indexOf(from); if (i0 < 0) continue;
      const sl = a => a.slice(i0, i0 + 49); // two days and the hour ending at midnight that closes the second
      if (sl(e.p).filter(Number.isFinite).length < 49) continue;
      entries[id] = { id, model: 'jma_msm', z: e.z, start: from, t: sl(e.t), rh: sl(e.rh), p: sl(e.p) };
    }
    if (!Object.keys(entries).length) continue;
    const run = new Date(Date.parse(from + ':00+09:00') - 3600000).toISOString();
    const resortFiles = Object.fromEntries(resortIds.filter(id => entries[id]).map(id => [id, entries[id]]));
    runs.push({ ...archiveRun({ run }, entries, stations, resortFiles), model: 'jma_msm', kind: 'previous_day1' });
  }
  return runs;
}

async function backfill(days = Number(process.env.MSM_BACKFILL_DAYS || 12)) {
  const { points } = await readJson(join(ROOT, 'data', 'forecast_points.json'));
  const stations = stationsFrom(await readJson(join(ROOT, 'jma-snow.json')));
  let reporting = [];
  try { reporting = Object.keys((await readJson(join(ROOT, 'jp-resort-weather.json'))).resorts || {}); } catch {}
  try { reporting = [...new Set([...reporting, ...(await readJson(join(ROOT, 'data', 'watch_resorts.json'))).resorts])]; } catch {}
  const korea = Object.keys(points).filter(id => regionOf(points[id]) === 'korea');
  const resortIds = [...new Set([...reporting, ...korea])].filter(id => points[id]);
  const wanted = [...new Set([...Object.values(stations).map(s => s.resort), ...resortIds])].filter(id => points[id]);
  const list = wanted.map(id => [id, points[id]]), series = {};
  for (let i = 0; i < list.length; i += BATCH) {
    const batch = list.slice(i, i + BATCH);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(previousUrl(batch, days), { signal: AbortSignal.timeout(90000) });
        if (r.status === 429) { log('previous runs 429, waiting'); await sleep(60000); continue; }
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
        const j = await r.json(), arr = Array.isArray(j) ? j : [j];
        batch.forEach(([id], k) => {
          const h = arr[k]?.hourly; if (!h?.time || !Number.isFinite(arr[k].elevation)) return;
          const int = (v, f) => (Number.isFinite(v) ? Math.round(v * f) : null);
          series[id] = { z: Math.round(arr[k].elevation), time: h.time,
            t: h.temperature_2m_previous_day1.map(v => int(v, 10)), rh: h.relative_humidity_2m_previous_day1.map(v => int(v, 1)),
            p: h.precipitation_previous_day1.map(v => int(v, 100)) };
        });
        break;
      } catch (error) { log(`previous batch ${i / BATCH}: ${error.message}`); await sleep(5000); }
    }
    await sleep(1500);
  }
  if (Object.keys(series).length < wanted.length * 0.8) throw new Error(`previous runs: only ${Object.keys(series).length}/${wanted.length}`);
  await mkdir(join(SCORES, 'forecast_msm'), { recursive: true });
  for (const run of previousRuns(series, stations, resortIds)) {
    await writeFile(join(SCORES, 'forecast_msm', 'prev_' + run.run.slice(0, 13).replace(/[-T:]/g, '') + '.json'), JSON.stringify(run));
  }
  log(`MSM previous runs: ${Object.keys(series).length} points, ${days} days`);
}

async function loadRuns(dir) {
  const out = [];
  try { for (const f of (await readdir(join(SCORES, dir))).sort()) if (f.endsWith('.json')) out.push(await readJson(join(SCORES, dir, f))); } catch {}
  return out.sort((a, b) => (a.run < b.run ? -1 : a.run > b.run ? 1 : 0)); // newest last, whatever the file names
}

// the same resort-day judged by both models (each with its newest run issued a day ahead), and MSM's own factors
export function headToHead(pE, pM) {
  const rows = [];
  for (const [id, m] of Object.entries(pM)) {
    const e = pE[id]; if (!e) continue;
    const byAt = new Map(e.snow.map(x => [x.at + (x.kind || ''), x]));
    for (const x of m.snow) {
      const y = byAt.get(x.at + (x.kind || '')); if (!y) continue;
      rows.push({ id, at: x.at, kind: x.kind || 'report', obs: x.obs, ecmwf: y.fc, msm: x.fc });
    }
  }
  const sum = (list, k) => Math.round(list.reduce((a, r) => a + r[k], 0) * 10) / 10;
  const mae = (list, k) => (list.length ? Math.round(list.reduce((a, r) => a + Math.abs(r[k] - r.obs), 0) / list.length * 10) / 10 : null);
  const group = list => ({ days: list.length, observed: sum(list, 'obs'), ecmwf: sum(list, 'ecmwf'), msm: sum(list, 'msm'),
    maeEcmwf: mae(list, 'ecmwf'), maeMsm: mae(list, 'msm'),
    msmCloser: list.filter(r => Math.abs(r.msm - r.obs) < Math.abs(r.ecmwf - r.obs) - 0.5).length,
    ecmwfCloser: list.filter(r => Math.abs(r.ecmwf - r.obs) < Math.abs(r.msm - r.obs) - 0.5).length });
  const reports = rows.filter(r => r.kind === 'report');
  return { rule: 'raw models, lead 1, same resort and report window; closer = at least 0.5 cm nearer the observation',
    reports: group(reports), snowyReports: group(reports.filter(r => Math.max(r.obs, r.ecmwf, r.msm) >= 3)),
    depthRises: group(rows.filter(r => r.kind !== 'report')), rows: rows.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 60) };
}

// AMeDAS stations: the same station-day from each model's newest run issued before the (Japan) day began
export function stationHeadToHead(ecmwf, msm, observed) {
  const pick = (runs, sid, date) => {
    const dayStart = Date.parse(date + 'T00:00:00+09:00');
    const f = [...runs].reverse().find(r => Date.parse(r.run) <= dayStart && r.stations?.[sid]?.days?.[date]);
    return f ? f.stations[sid].days[date][0] : null;
  };
  const rows = [];
  for (const [date, obsDay] of Object.entries(observed)) for (const [sid, obs] of Object.entries(obsDay)) {
    const e = pick(ecmwf, sid, date), m = pick(msm, sid, date);
    if (Number.isFinite(e) && Number.isFinite(m)) rows.push({ date, sid, obs, ecmwf: e, msm: m });
  }
  const snowy = rows.filter(r => Math.max(r.obs, r.ecmwf, r.msm) >= 3);
  const sum = (l, k) => Math.round(l.reduce((a, r) => a + r[k], 0)), mae = (l, k) => (l.length ? Math.round(l.reduce((a, r) => a + Math.abs(r[k] - r.obs), 0) / l.length * 10) / 10 : null);
  return { stationDays: rows.length, snowyStationDays: snowy.length, observed: sum(snowy, 'obs'), ecmwf: sum(snowy, 'ecmwf'), msm: sum(snowy, 'msm'),
    maeEcmwf: mae(snowy, 'ecmwf'), maeMsm: mae(snowy, 'msm'),
    msmCloser: snowy.filter(r => Math.abs(r.msm - r.obs) < Math.abs(r.ecmwf - r.obs) - 0.5).length,
    ecmwfCloser: snowy.filter(r => Math.abs(r.ecmwf - r.obs) < Math.abs(r.msm - r.obs) - 0.5).length };
}

async function compare() {
  const ecmwf = await loadRuns('forecast'), msm = await loadRuns('forecast_msm');
  const observed = {};
  for (const o of await loadRuns('observed')) observed[o.date] = o.stations;
  const { points } = await readJson(join(ROOT, 'data', 'forecast_points.json'));
  const { levels } = await readJson(join(ROOT, 'data', 'resort_levels.json'));
  const resortObserved = {};
  try { for (const f of (await readdir(join(SCORES, 'resort_observed'))).sort()) resortObserved[f.slice(0, 10)] = (await readJson(join(SCORES, 'resort_observed', f))).resorts; } catch {}
  try {
    const kmaDays = {};
    for (const f of (await readdir(join(SCORES, 'kr_observed'))).sort()) kmaDays[f.slice(0, 10)] = await readJson(join(SCORES, 'kr_observed', f));
    for (const date of Object.keys(kmaDays)) { const o = kmaObservations(kmaDays, date); if (Object.keys(o).length) resortObserved['kma:' + date] = o; }
  } catch {}
  const weather = {};
  for (const w of await loadRuns('weather')) weather[w.date] = w.stations;
  const pE = resortPairs(ecmwf, resortObserved, levels), pM = resortPairs(msm, resortObserved, levels);
  const amedas = summarize(msm, observed, points);
  const out = { updated: new Date().toISOString(), model: 'JMA MSM 5 km via Open-Meteo (jma_msm)', runs: msm.length,
    note: 'Scored only: nothing here changes the published forecast.',
    headToHead: headToHead(pE, pM),
    walkForward: { ecmwf: walkForward(pE), msm: walkForward(pM) },
    amedas: { headToHead: stationHeadToHead(ecmwf, msm, observed), byLead: amedas.byLead, snowyDaysLead1to3: amedas.snowyDaysLead1to3,
      learnedFactors: amedas.learnedFactors },
    resorts: learnResorts(pM) };
  try { out.phaseCheck = phaseCheck(msm, observed, weather); } catch (error) { log('MSM phase check skipped: ' + error.message); }
  await writeFile(join(SCORES, 'msm_summary.json'), JSON.stringify(out, null, 1));
  const h = out.headToHead.reports;
  log(`MSM vs ECMWF on ${h.days} report days: observed ${h.observed}, ECMWF ${h.ecmwf} (MAE ${h.maeEcmwf}), MSM ${h.msm} (MAE ${h.maeMsm})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  (cmd === 'collect' ? collect() : cmd === 'compare' ? compare() : cmd === 'backfill' ? backfill() : Promise.reject(new Error('collect | compare | backfill')))
    .catch(error => { log(error.stack || String(error)); process.exit(1); });
}
