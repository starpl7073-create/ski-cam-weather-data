// Weekly caution candidates from the published ECMWF point files (agreed with ChatGPT review, 2026-12-21).
//   node scripts/forecast/cautions.mjs --out out [--today 2026-12-21]
// Reads <out>/ecmwf/<id>.json and data/resort_levels.json, writes <out>/cautions.json.
// These are only CANDIDATES: the site shows one only when an official forecast (JMA, KMA, tenki.jp...) for the
// same area, date and phenomenon agrees, and it never turns them into a probability or a snow depth.
// Rules (local day 00-24, liquid-equivalent precipitation, base height of the resort):
//   heavy: daily precipitation >= 20 mm                       -> "20mm 이상 강수 가능" (no snow wording)
//   rain : sum of hourly precipitation in hours with base wet-bulb >= 1.0 C and the 0 C level at least
//          300 m above the base >= 5 mm                       -> "산기슭 비 가능"
//          (daily max temperature is NOT used: rain is decided hour by hour, when it actually falls)
//   cold : daily minimum base temperature <= -15 C            -> "최저 -15℃ 이하 강추위 가능"
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const args = process.argv.slice(2);
const OUT = args[args.indexOf('--out') + 1] || 'out';
const todayArg = args.includes('--today') ? args[args.indexOf('--today') + 1] : null;
const LAPSE = 0.0065, DAYS = 7;
export const RULES = { heavyMm: 20, rainMm: 5, rainWetBulb: 1.0, rainMeltAboveBase: 300, coldC: -15 };

export function wetBulb(T, RH) { // Stull (2011), T in C, RH in %
  RH = Math.min(99, Math.max(5, RH));
  return T * Math.atan(0.151977 * Math.sqrt(RH + 8.313659)) + Math.atan(T + RH) - Math.atan(RH - 1.676331)
    + 0.00391838 * Math.pow(RH, 1.5) * Math.atan(0.023101 * RH) - 4.686035;
}

// Height (m) of the lowest 0 C crossing going up from the surface point, or null when it cannot be found.
export function freezingLevel(z, t2, pl, k) {
  const pts = [[z, t2]];
  for (let i = 0; i < pl.levels.length; i++) {
    const h = pl.gh?.[i]?.[k], t = pl.t?.[i]?.[k];
    if (h == null || t == null) continue;
    if (h > z) pts.push([h, t / 10]);
  }
  pts.sort((a, b) => a[0] - b[0]);
  if (pts[0][1] <= 0) return pts[0][0];
  for (let i = 1; i < pts.length; i++) {
    const [h0, t0] = pts[i - 1], [h1, t1] = pts[i];
    if (t1 <= 0) return h0 + (h1 - h0) * t0 / (t0 - t1);
  }
  return null;
}

export function dayCandidates(d, base, days) {
  const start = new Date(d.start + ':00Z'); // local wall clock kept as if UTC
  const byDay = new Map();
  for (let k = 0; k < d.t.length; k++) {
    if (d.t[k] == null) continue;
    const label = new Date(start.getTime() + (k - 1) * 3600e3); // hour ending -> the hour's own day
    const day = label.toISOString().slice(0, 10);
    if (!days.includes(day)) continue;
    const tBase = d.t[k] / 10 + (d.z - base) * LAPSE;
    const p = (d.p?.[k] || 0) / 100;
    const s = byDay.get(day) || { min: Infinity, sum: 0, rain: 0, n: 0 };
    s.min = Math.min(s.min, tBase); s.sum += p; s.n++;
    if (p > 0 && d.rh?.[k] != null) {
      const tw = wetBulb(tBase, d.rh[k]);
      const fl = d.pl ? freezingLevel(d.z, d.t[k] / 10, d.pl, k) : null;
      if (tw >= RULES.rainWetBulb && fl != null && fl >= base + RULES.rainMeltAboveBase) s.rain += p;
    }
    byDay.set(day, s);
  }
  const items = [];
  for (const [day, s] of [...byDay].sort()) {
    if (s.n < 20) continue; // a day must be (almost) fully covered by the run
    if (s.sum >= RULES.heavyMm) items.push({ date: day, type: 'heavy', mm: Math.round(s.sum) });
    if (s.rain >= RULES.rainMm) items.push({ date: day, type: 'rain', mm: Math.round(s.rain) });
    if (s.min <= RULES.coldC) items.push({ date: day, type: 'cold', c: Math.round(s.min) });
  }
  return items;
}

async function main() {
  const levels = JSON.parse(await readFile('data/resort_levels.json', 'utf8')).levels;
  const index = JSON.parse(await readFile(join(OUT, 'index.json'), 'utf8'));
  const today = todayArg || new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const days = Array.from({ length: DAYS }, (_, i) => new Date(Date.parse(today + 'T00:00:00Z') + (i + 1) * 864e5).toISOString().slice(0, 10));
  const items = {};
  for (const f of await readdir(join(OUT, 'ecmwf'))) {
    const d = JSON.parse(await readFile(join(OUT, 'ecmwf', f), 'utf8'));
    const lv = levels[d.id];
    const base = lv ? lv[2] : d.z;
    const list = dayCandidates(d, base, days);
    if (list.length) items[d.id] = list;
  }
  const out = { run: index.run, built: new Date().toISOString(), from: days[0], to: days[days.length - 1], rules: RULES,
    note: 'Candidates only. Shown on the site only when an official forecast for the same area, date and phenomenon agrees.', items };
  await writeFile(join(OUT, 'cautions.json'), JSON.stringify(out));
  console.log(`cautions: ${Object.keys(items).length} resorts, ${days[0]}..${days[days.length - 1]}`);
}
if (import.meta.url === `file://${process.argv[1]}`) main();
