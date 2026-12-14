// Rain/snow line study on KMA hourly observations (backtest/kr/hourly/<season>.json).
// Uses OBSERVED temperature and humidity, so it tests the line itself, not the forecast temperature.
// Window: 3 hours ending at 03, 06, ... 24 KST (KMA fills RN every 3 hours in winter).
// Truth, two ways:
//   ww    present-weather code reported in the window (rain / mixed / snow)
//   depth snow depth change against precipitation on an existing snow cover (>= 0.5 cm per mm = snow, <= 0 = rain)
//   node scripts/backtest/phase-line.mjs
import { readFile } from 'node:fs/promises';
import { wetBulb, SNOW_WB, RAIN_WB } from '../forecast/score.mjs';
const DIR = new URL('../../backtest/kr/hourly/', import.meta.url).pathname;
const seasons = process.argv.slice(2).length ? process.argv.slice(2) : ['2024-25', '2025-26'];
const lin = (x, a, b) => x <= a ? 1 : x >= b ? 0 : (b - x) / (b - a);

// WW is KMA's domestic present-weather code: 2-digit codes joined (e.g. "1905" = 19 + 05).
// Read from the codes' own wet-bulb spread over both seasons (scripts/backtest/phase-line.mjs prints it):
//   01 rain (median wet-bulb 4.1, 1 % below 0), 02/04/13/14 rain types, 05 snow (median -1.9, 82 % below 0),
//   08 snow type (median -1.9), 06 sleet (median 0.8), 09/10/12 mixed or ice types (median 0.4-1.2).
//   19/40/42/43/16 are mist, haze, dust or fog: not precipitation.
const WW_RAIN = new Set(['01', '02', '04', '13', '14']), WW_SNOW = new Set(['05', '08']), WW_MIX = new Set(['06', '09', '10', '12']);
export function wwPhase(code) {
  const parts = String(code || '').match(/../g) || [];
  const v = parts.map(c => WW_SNOW.has(c) ? 1 : WW_MIX.has(c) ? 0.5 : WW_RAIN.has(c) ? 0 : null).filter(x => x !== null);
  return v.length ? v.reduce((a, b) => a + b) / v.length : null;
}

const windows = [], wwSeen = {};
for (const season of seasons) {
  let data; try { data = JSON.parse(await readFile(DIR + season + '.json', 'utf8')); } catch { console.log('no', season); continue; }
  const { stations, cols, hours } = data, I = Object.fromEntries(cols.map((c, i) => [c, i]));
  const stamps = Object.keys(hours).sort();
  const at = s => hours[s] || {};
  for (let k = 3; k < stamps.length; k++) {
    const h = Number(stamps[k].slice(11, 13)); if (h % 3 !== 0) continue;
    const s3 = stamps.slice(k - 2, k + 1), s0 = stamps[k - 3];
    for (const stn of Object.keys(at(stamps[k]))) {
      const rows = s3.map(s => at(s)[stn]); if (rows.some(r => !r)) continue;
      const end = rows[2], start = at(s0)[stn]; if (!start) continue;
      const P = end[I.rn]; if (!(P >= 1)) continue;
      const ta = rows.map(r => r[I.ta]), td = rows.map(r => r[I.td]);
      if (ta.some(v => v === null) || td.some(v => v === null)) continue;
      const T = ta.reduce((a, b) => a + b) / 3, Td = td.reduce((a, b) => a + b) / 3;
      const rh = Math.min(100, 100 * Math.exp(17.62 * Td / (243.12 + Td)) / Math.exp(17.62 * T / (243.12 + T)));
      const Tw = wetBulb(T, rh);
      if (Tw < -2 || Tw > 3) continue;
      const codes = rows.map(r => r[I.ww]).filter(v => v !== null);
      for (const c of codes) wwSeen[c] = (wwSeen[c] || 0) + 1;
      const ph = codes.map(wwPhase).filter(v => v !== null);
      const ww = ph.length ? ph.reduce((a, b) => a + b) / ph.length : null;
      const d0 = start[I.sdTot], d1 = end[I.sdTot];
      const dD = d0 !== null && d1 !== null ? d1 - d0 : null;
      // judged only on an existing snow cover (>= 1 cm), like a ski slope: wet snow on bare warm ground melts
      // away and would look like rain
      const depth = dD === null || !(d0 >= 1) ? null : dD / P >= 0.5 ? 1 : dD <= 0 ? 0 : 0.5;
      windows.push({ season, stn, alt: stations[stn].alt, T, rh, Tw, P, ww, depth, dD });
    }
  }
}
console.log('windows (3 h, >= 1 mm, wet-bulb -2..3):', windows.length);
console.log('present-weather codes seen:', Object.entries(wwSeen).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([c, n]) => c + ':' + n).join(' '));

const bins = [];
for (let x = -2; x < 3; x += 0.5) bins.push([x, x + 0.5]);
function table(label, truth, sel = () => true) {
  console.log(`\n${label}`);
  console.log('wet-bulb      n   truth-snow  ours   (light 1-3mm | heavy >=6mm per 3h)');
  for (const [a, b] of bins) {
    const l = windows.filter(w => w.Tw >= a && w.Tw < b && w[truth] !== null && sel(w));
    if (!l.length) continue;
    const f = l => l.length ? (l.reduce((s, w) => s + w[truth], 0) / l.length).toFixed(2) : '  - ';
    const ours = l.reduce((s, w) => s + lin(w.Tw, SNOW_WB, RAIN_WB), 0) / l.length;
    const lt = l.filter(w => w.P < 3), hv = l.filter(w => w.P >= 6);
    console.log(`${a.toFixed(1).padStart(5)}..${b.toFixed(1).padEnd(5)} ${String(l.length).padStart(5)}   ${f(l)}       ${ours.toFixed(2)}   (${f(lt)} n${lt.length} | ${f(hv)} n${hv.length})`);
  }
}
for (const season of [...seasons, null]) {
  const ss = w => season === null || w.season === season;
  table(`== ${season || 'both seasons'}: truth = present weather (ww)`, 'ww', ss);
  table(`== ${season || 'both seasons'}: truth = snow depth vs precipitation`, 'depth', ss);
}
// Best straight line (SNOW_WB, RAIN_WB): precipitation-weighted error of the snow share, per season and truth
function fit(truth, sel) {
  const l = windows.filter(w => w[truth] !== null && sel(w)); let best = null;
  for (let a = -2; a <= 1.5; a += 0.25) for (let b = a + 0.5; b <= 3; b += 0.25) {
    const e = l.reduce((s, w) => s + w.P * Math.abs(lin(w.Tw, a, b) - w[truth]), 0) / l.reduce((s, w) => s + w.P, 0);
    if (!best || e < best.e) best = { a, b, e };
  }
  const now = l.reduce((s, w) => s + w.P * Math.abs(lin(w.Tw, SNOW_WB, RAIN_WB) - w[truth]), 0) / l.reduce((s, w) => s + w.P, 0);
  return `n ${l.length}  now(${SNOW_WB},${RAIN_WB}) err ${now.toFixed(3)}  best (${best.a},${best.b}) err ${best.e.toFixed(3)}`;
}
console.log('\n== best line (precipitation-weighted error of the snow share)');
for (const truth of ['ww', 'depth']) for (const season of seasons) for (const [lab, sel] of [['all', () => true], ['heavy >=6mm/3h', w => w.P >= 6], ['light <3mm/3h', w => w.P < 3], ['hills >=500m', w => w.alt >= 500]])
  console.log(`${truth.padEnd(5)} ${season} ${lab.padEnd(15)} ${fit(truth, w => w.season === season && sel(w))}`);
