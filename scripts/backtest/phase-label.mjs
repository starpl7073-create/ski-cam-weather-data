// Is the "rain" our forecast shows near 0 °C really rain? Forecast wet-bulb (the evening before, MSM and ECMWF,
// moved to the station height) against what KMA observers reported in that hour (present weather).
//   node scripts/backtest/phase-label.mjs   (needs backtest/kr-ww/fc and backtest/kr/hourly)
import { readFile } from 'node:fs/promises';
import { wetBulb, SNOW_WB, RAIN_WB } from '../forecast/score.mjs';
const ROOT = new URL('../../', import.meta.url).pathname;
const rj = async p => JSON.parse(await readFile(ROOT + p, 'utf8'));
const { stations } = await rj('backtest/kr-ww/stations.json');
const RAIN = new Set(['01', '02', '04', '13', '14']), SNOW = new Set(['05', '08']), MIX = new Set(['06', '09', '10', '12']);
const phaseOf = w => { const p = (w || '').match(/../g) || []; const s = p.some(c => SNOW.has(c)), r = p.some(c => RAIN.has(c)), m = p.some(c => MIX.has(c));
  return m || (s && r) ? 'sleet' : s ? 'snow' : r ? 'rain' : null; };
const obs = {};
for (const se of ['2024-25', '2025-26']) { const d = await rj(`backtest/kr/hourly/${se}.json`); const I = Object.fromEntries(d.cols.map((c, i) => [c, i]));
  for (const [s, row] of Object.entries(d.hours)) for (const sid of Object.keys(stations)) { const r = row[sid]; if (r) (obs[sid] ??= {})[s] = phaseOf(r[I.ww]); } }
const lin = (x, a, b) => x <= a ? 1 : x >= b ? 0 : (b - x) / (b - a);
const BINS = [[-9, -0.5, 'below -0.5 (we: snow)'], [-0.5, 0.25, '-0.5..0.25 (we: mostly snow)'], [0.25, 1.0, '0.25..1.0 (we: mostly rain)'], [1.0, 1.5, '1.0..1.5 (we: all rain)'], [1.5, 2.5, '1.5..2.5 (we: all rain)'], [2.5, 99, 'above 2.5 (we: all rain)']];
for (const model of ['jma_msm', 'ecmwf_ifs025', 'ecmwf_ifs']) {
  const agg = BINS.map(() => ({ rain: 0, sleet: 0, snow: 0, oursRainMm: 0, mm: 0 }));
  for (const [sid, s] of Object.entries(stations)) {
    let f; try { f = await rj(`backtest/kr-ww/fc/${model}/${sid}.json`); } catch { continue; }
    for (const [stamp, v] of Object.entries(f.hours)) {
      const [p, t, rh] = v; if (!(p >= 0.3) || !Number.isFinite(t)) continue;
      // KST stamp of the forecast -> observation hour (both local)
      const o = obs[sid]?.[stamp]; if (!o) continue;
      const T = t + 0.0065 * ((f.z ?? s.alt) - s.alt), tw = wetBulb(T, rh);
      const k = BINS.findIndex(([a, b]) => tw >= a && tw < b); if (k < 0) continue; const x = agg[k];
      x[o]++; x.mm += p; x.oursRainMm += p * (1 - lin(tw, SNOW_WB, RAIN_WB));
    }
  }
  console.log(`\n${model}: forecast wet-bulb -> what observers reported (hours with forecast >= 0.3 mm and a reported rain/sleet/snow)`);
  for (const [i, [, , label]] of BINS.entries()) { const x = agg[i], n = x.rain + x.sleet + x.snow; if (!n) continue;
    const pc = v => String(Math.round(100 * v / n)).padStart(3) + '%';
    console.log(`  ${label.padEnd(30)} n ${String(n).padStart(4)}  rain ${pc(x.rain)}  sleet ${pc(x.sleet)}  snow ${pc(x.snow)}   our rain share ${Math.round(100 * x.oursRainMm / x.mm)}%`); }
}
