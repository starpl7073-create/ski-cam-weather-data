// Our factory, replayed on past seasons exactly as it runs: the real ECMWF runs from the open-data archive (with the
// pressure levels the slope temperature needs), the factory's own slope temperature and snow formula, and every
// correction learned only from the days before.
//   node scripts/backtest/replay.mjs fetch   -> backtest/replay/<YYYY-MM-DD>.json  (run D-1 00 UTC, steps 12..39 h)
//   node scripts/backtest/replay.mjs run     -> backtest/replay_summary.json
// The run of D-1 00 UTC is published about 09:35 UTC (18:35 JST) of D-1: the forecast one had the evening before D.
// The archive keeps 0.25° (the factory now reads 0.1°, only kept for recent days).
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectPoints } from '../forecast/ecmwf-factory.mjs';
import { hourlyAtGrid } from '../forecast/build.mjs';
import { dailyAt, regionOf, inRegimeBox, REGIME } from '../forecast/score.mjs';
import { SEASONS } from './history.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, process.env.BT_DIR || 'backtest');
const log = m => process.stderr.write(m + '\n');
const readJson = async p => JSON.parse(await readFile(p, 'utf8'));
const LEVELS = [925, 850, 700];
const WET_P = 10;

async function fetchAll() {
  const { stations } = await readJson(join(OUT, 'stations.json'));
  const ids = Object.keys(stations), pts = ids.map(id => [stations[id].lat, stations[id].lon]);
  await mkdir(join(OUT, 'replay'), { recursive: true });
  const have = new Set(await readdir(join(OUT, 'replay')));
  const only = process.env.REPLAY_SEASON;
  for (const season of SEASONS) {
    if (only && season.name !== only) continue;
    for (let d = Date.parse(season.from); d <= Date.parse(season.to); d += 86400000) {
      const D = new Date(d).toISOString().slice(0, 10);
      if (have.has(D + '.json')) continue;
      const runMs = d - 86400000, date = new Date(runMs).toISOString().slice(0, 10).replaceAll('-', '');
      try {
        const { steps, series } = await collectPoints(pts, { date, hour: 0, resolution: '0p25', concurrency: 8, pressure: LEVELS,
          minStep: 12, maxStep: 39, sfcParams: ['2t', '2d', 'tp'], pressureParams: ['t', 'r', 'gh'] });
        const out = {};
        ids.forEach((sid, i) => {
          const e = hourlyAtGrid(series[i], steps, runMs);
          out[sid] = { z: Math.round(series[i].z), start: e.start, t: e.t, rh: e.rh, p: e.p,
            pl: { levels: e.pl.levels, gh: e.pl.gh, t: e.pl.t, r: e.pl.r } };
        });
        await writeFile(join(OUT, 'replay', D + '.json'), JSON.stringify({ date: D, run: new Date(runMs).toISOString(), stations: out }));
        log(`replay ${D}`);
      } catch (error) { log(`replay ${D}: ${error.message}`); }
    }
  }
}

// the factory's corrections, as the build applies them (pfactor/regime on p, wet cooling on t and the levels)
export function corrected(e, { factor = 1, cold = 1, wc = 0, box = false }) {
  const li = e.pl ? e.pl.levels.indexOf(850) : -1;
  const isCold = i => box && li >= 0 && Number.isFinite(e.pl.t[li][i]) && e.pl.t[li][i] <= REGIME.t850 * 10;
  const p = e.p.map((v, i) => (Number.isFinite(v) ? v * (isCold(i) ? Math.max(factor, cold) : factor) : v));
  const dt = Math.round(wc * 10), wet = i => Number.isFinite(p[i]) && p[i] >= WET_P;
  const T = (v, i) => (Number.isFinite(v) && wet(i) ? v - dt : v);
  return { ...e, p, t: e.t.map(T), ...(e.pl ? { pl: { ...e.pl, t: e.pl.t.map(row => row.map(T)) } } : {}) };
}
const shrink = (ratio, n, k) => 1 + (ratio - 1) * n / (n + k);
export const RULES = { regionShrink: 15, regionMin: 0.6, regionMax: 2.2, wetShrink: 10, wetMax: 1.5, coldHours: 6, coldShrink: 15, coldMax: 2.2 };

export function replayWalk(stations, obsBy, days) {
  const hist = [], rows = [];
  for (const D of Object.keys(days).sort()) {
    const past = hist.filter(x => x.date < D);
    const wet = past.filter(x => x.pObs >= 5 && Number.isFinite(x.tObs) && Number.isFinite(x.tFc));
    const wcMean = wet.length ? wet.reduce((a, x) => a + (x.tFc - x.tObs), 0) / wet.length : 0;
    const wc = Math.max(0, Math.min(RULES.wetMax, wcMean * wet.length / (wet.length + RULES.wetShrink)));
    const regionF = {};
    for (const g of new Set(past.map(x => x.region))) {
      const sn = past.filter(x => x.region === g && !x.cold && Math.max(x.obs, x.raw) >= 3);
      const o = sn.reduce((a, x) => a + x.obs, 0), f = sn.reduce((a, x) => a + x.raw, 0);
      regionF[g] = f > 0 ? Math.max(RULES.regionMin, Math.min(RULES.regionMax, shrink(o / f, sn.length, RULES.regionShrink))) : 1;
    }
    const cp = past.filter(x => x.cold && Math.max(x.obs, x.raw) >= 3);
    const co = cp.reduce((a, x) => a + x.obs, 0), cf = cp.reduce((a, x) => a + x.raw, 0);
    const coldF = cf > 0 ? Math.max(1, Math.min(RULES.coldMax, shrink(co / cf, cp.length, RULES.coldShrink))) : REGIME.seed;
    for (const [sid, s] of Object.entries(stations)) {
      const e = days[D].stations[sid], o = obsBy[sid]?.days?.[D];
      if (!e || !o || o.snow === null) continue;
      const rawDay = dailyAt(e, s.alt)[D]; if (!rawDay) continue;
      const region = regionOf([s.lat, s.lon]), box = inRegimeBox([s.lat, s.lon]);
      const cold = box && (rawDay[5] ?? 0) >= RULES.coldHours;
      const learnedDay = dailyAt(corrected(e, { factor: regionF[region] ?? 1, cold: coldF, wc, box }), s.alt)[D];
      rows.push({ date: D, sid, region, cold, obs: o.snow, raw: rawDay[0], learned: learnedDay[0], wc, factor: regionF[region] ?? 1, coldF });
      hist.push({ date: D, sid, region, cold, obs: o.snow, raw: rawDay[0], pObs: o.p, tObs: o.t, tFc: rawDay[3] });
    }
  }
  return rows;
}
export function stats(rows, k) {
  const sn = rows.filter(r => Math.max(r.obs, r.raw) >= 3), big = sn.filter(r => r.obs >= 10);
  return { snowyDays: sn.length, observed: Math.round(sn.reduce((a, r) => a + r.obs, 0)), forecast: Math.round(sn.reduce((a, r) => a + r[k], 0)),
    mae: sn.length ? Math.round(sn.reduce((a, r) => a + Math.abs(r[k] - r.obs), 0) / sn.length * 100) / 100 : null,
    bigDays: big.length, bigCaught: big.filter(r => r[k] >= 5).length, falseAlarms: rows.filter(r => r.obs < 1 && r[k] >= 5).length };
}

async function run() {
  const { stations } = await readJson(join(OUT, 'stations.json'));
  const obsBy = {};
  for (const f of await readdir(join(OUT, 'obs'))) { const o = await readJson(join(OUT, 'obs', f)); obsBy[o.sid] = o; }
  const files = (await readdir(join(OUT, 'replay'))).sort();
  const summary = { updated: new Date().toISOString(), rules: RULES,
    note: 'Our factory replayed: ECMWF 0.25° archive runs (D-1 00 UTC), factory slope temperature with pressure levels, factory snow formula; learned = corrections from earlier days of the season only. Truth: JMA daily snowfall, clean values. MSM column: Open-Meteo jma_msm previous_day1, raw.',
    seasons: {} };
  for (const season of SEASONS) {
    const days = {};
    for (const f of files) { const D = f.slice(0, 10); if (D >= season.from && D <= season.to) days[D] = await readJson(join(OUT, 'replay', f)); }
    if (!Object.keys(days).length) continue;
    const rows = replayWalk(stations, obsBy, days);
    // MSM (raw) on the same station-days, and the blend
    const msm = {};
    try { for (const f of await readdir(join(OUT, 'fc', 'jma_msm'))) { const x = await readJson(join(OUT, 'fc', 'jma_msm', f)); msm[x.sid] = x; } } catch {}
    const { dayForecast } = await import('./history.mjs');
    for (const r of rows) { const m = msm[r.sid] ? dayForecast(msm[r.sid], r.date, stations[r.sid].alt) : null; r.msm = m ? m.snow : null; r.blend = m ? (r.learned + m.snow) / 2 : null; }
    const withMsm = rows.filter(r => r.msm !== null);
    summary.seasons[season.name] = { days: Object.keys(days).length,
      factoryRaw: stats(rows, 'raw'), factoryLearned: stats(rows, 'learned'),
      onMsmDays: { factoryRaw: stats(withMsm, 'raw'), factoryLearned: stats(withMsm, 'learned'), msm: stats(withMsm, 'msm'), blend: stats(withMsm, 'blend') },
      byRegion: Object.fromEntries([...new Set(withMsm.map(r => r.cold ? 'hokkaidoWestCold' : r.region))].map(g => {
        const l = withMsm.filter(r => (r.cold ? 'hokkaidoWestCold' : r.region) === g);
        return [g, { factoryLearned: stats(l, 'learned'), msm: stats(l, 'msm'), blend: stats(l, 'blend') }];
      })),
      learnedAtEnd: rows.length ? { wetCooling: Math.round(rows.at(-1).wc * 100) / 100, coldFactor: Math.round(rows.at(-1).coldF * 100) / 100 } : null };
  }
  await writeFile(join(OUT, 'replay_summary.json'), JSON.stringify(summary, null, 1));
  log(JSON.stringify(summary.seasons, null, 1).slice(0, 3000));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2];
  ({ fetch: fetchAll, run })[cmd]?.().catch(e => { log(e.stack); process.exit(1); }) ?? (log('fetch | run'), process.exit(1));
}
