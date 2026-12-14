// End-to-end check of a rain/snow line: daily snowfall forecasts (the evening before) against the truth.
//   Japan: factory replay (live corrections) + MSM blend vs JMA 降雪   Korea: factory replay + MSM blend vs KMA depth rises
//   node scripts/backtest/phase-e2e.mjs            -> runs every candidate line in its own process
//   PHASE_LINE=-0.5,1 node scripts/backtest/phase-e2e.mjs one
import { readFile, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
const ROOT = new URL('../../', import.meta.url).pathname;
const CANDIDATES = ['-0.5,1', '-0.5,1.25', '-0.5,1.5', '0,1.5', '0.25,1.5', '0,1.25', '0.5,1.5', '0.5,2'];

if (process.argv[2] !== 'one') {
  for (const c of CANDIDATES) process.stdout.write(execFileSync(process.execPath, [new URL(import.meta.url).pathname, 'one'], { env: { ...process.env, PHASE_LINE: c } }));
  process.exit(0);
}
const { dailyAt, regionOf, inRegimeBox, SNOW_WB, RAIN_WB } = await import('../forecast/score.mjs');
const { corrected } = await import('./replay.mjs');
const { dayForecast } = await import('./history.mjs');
const rj = async p => JSON.parse(await readFile(p, 'utf8'));
const cal = await rj(ROOT + 'scores/calibration.json');

async function country(dir, live) {
  const { stations } = await rj(ROOT + dir + 'stations.json');
  const obsBy = {}; for (const f of await readdir(ROOT + dir + 'obs')) { const o = await rj(ROOT + dir + 'obs/' + f); obsBy[o.sid] = o; }
  const msm = {}; for (const f of await readdir(ROOT + dir + 'fc/jma_msm')) { const x = await rj(ROOT + dir + 'fc/jma_msm/' + f); msm[x.sid] = x; }
  const rows = [];
  for (const f of (await readdir(ROOT + dir + 'replay')).sort()) {
    const day = await rj(ROOT + dir + 'replay/' + f), D = day.date;
    for (const [sid, s] of Object.entries(stations)) {
      const e = day.stations[sid], o = obsBy[sid]?.days?.[D]; if (!e || !o || o.snow === null || !msm[sid]) continue;
      const opt = live(s); const a = dailyAt(corrected(e, opt), s.alt)[D]; const m = dayForecast(msm[sid], D, s.alt, opt.wc || 0);
      if (!a || !m) continue;
      rows.push({ season: D < '2025-07' ? '24-25' : '25-26', obs: o.snow, f: (a[0] + m.snow) / 2, hill: s.alt >= 300 });
    }
  }
  return rows;
}
const st = l => { const sn = l.filter(r => Math.max(r.obs, r.f) >= 3), big = l.filter(r => r.obs >= 10);
  return `MAE ${(sn.reduce((a, r) => a + Math.abs(r.f - r.obs), 0) / sn.length).toFixed(2)} total ${Math.round(sn.reduce((a, r) => a + r.f, 0))}/${Math.round(sn.reduce((a, r) => a + r.obs, 0))} big ${big.filter(r => r.f >= 5).length}/${big.length} false ${l.filter(r => r.obs < 1 && r.f >= 5).length}`; };
const jp = await country('backtest/', s => ({ wc: cal.wetCooling?.value || 0, cold: cal.regimes?.hokkaidoWestCold?.factor || 1, box: inRegimeBox([s.lat, s.lon]) && s.alt >= 150 }));
const kr = await country('backtest/kr/', () => ({ wc: 0 }));
const out = [`line (${SNOW_WB}, ${RAIN_WB})`];
for (const [name, rows] of [['JP', jp], ['KR', kr]]) for (const season of ['24-25', '25-26']) {
  const l = rows.filter(r => r.season === season);
  out.push(`  ${name} ${season} all: ${st(l)} | hills: ${st(l.filter(r => r.hill))}`);
}
console.log(out.join('\n'));
