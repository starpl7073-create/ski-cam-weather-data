// NOAA GFS 0.25° (public domain) from the AWS open-data mirror, used to fill the hours after the ECMWF run ends
// (ECMWF open data stops at 360 h, GFS reaches 384 h), so the 16th day is not empty.
//   https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.YYYYMMDD/HH/atmos/gfs.tHHz.pgrb2.0p25.fFFF (+ .idx)
import { valuesAt } from './grib2.mjs';

export const GFS_BASE = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad = (n, w) => String(n).padStart(w, '0');

export function gfsUrl(date, hour, step, base = GFS_BASE) {
  return `${base}/gfs.${date}/${pad(hour, 2)}/atmos/gfs.t${pad(hour, 2)}z.pgrb2.0p25.f${pad(step, 3)}`;
}

async function get(url, options, fetchImpl, attempts = 5) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetchImpl(url, options);
      if (r.status === 404) throw Object.assign(new Error('404 ' + url), { notFound: true });
      if (!r.ok && r.status !== 206) throw new Error('HTTP ' + r.status + ' ' + url);
      return r;
    } catch (error) {
      last = error;
      if (error.notFound) throw error;
      await sleep(Math.min(15000, 800 * 1.8 ** i));
    }
  }
  throw last;
}

// idx lines: "12:3456789:d=2026120900:TMP:2 m above ground:384 hour fcst:"
export function parseIdx(text) {
  const lines = text.trim().split('\n').map(l => l.split(':'));
  return lines.map((f, k) => ({
    offset: Number(f[1]), end: k + 1 < lines.length ? Number(lines[k + 1][1]) - 1 : null,
    param: f[3], level: f[4], time: f[5]
  }));
}
const RECORDS = { t: ['TMP', '2 m above ground'], rh: ['RH', '2 m above ground'], p: ['APCP', 'surface'], z: ['HGT', 'surface'],
  u: ['UGRD', '10 m above ground'], v: ['VGRD', '10 m above ground'] };

// Newest run whose 384 h file is out (runs every 6 h, complete about 5 h later).
export async function latestGfsRun({ now = Date.now(), fetchImpl = fetch } = {}) {
  for (let back = 0; back < 8; back++) {
    const t = new Date(now - back * 6 * 3600000);
    const date = t.toISOString().slice(0, 10).replaceAll('-', ''), hour = Math.floor(t.getUTCHours() / 6) * 6;
    try {
      const r = await fetchImpl(gfsUrl(date, hour, 384) + '.idx', { method: 'HEAD' });
      if (r.ok) return { date, hour, ms: Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8), hour) };
    } catch {}
  }
  throw new Error('No complete GFS run found');
}

// Hourly t (°C), rh (%), p (mm) and model height at each point for valid times fromMs < h <= toMs.
// Steps are 3-hourly past 120 h; APCP is accumulated in 6 h buckets ("a-b hour acc").
export async function gfsHourly(points, fromMs, toMs, { run, fetchImpl = fetch, log = () => {} } = {}) {
  const first = Math.max(0, Math.floor((fromMs - run.ms) / 3600000 / 3) * 3 - 3);
  const last = Math.min(384, Math.ceil((toMs - run.ms) / 3600000 / 3) * 3);
  if (last <= first) return null;
  const steps = [];
  for (let s = first; s <= last; s += s < 120 ? 1 : 3) steps.push(s);
  const series = points.map(() => ({}));
  let z = null;
  for (const step of steps) {
    const url = gfsUrl(run.date, run.hour, step);
    const idx = parseIdx(await (await get(url + '.idx', {}, fetchImpl)).text());
    for (const [key, [param, level]] of Object.entries(RECORDS)) {
      if (key === 'z' && z) continue;
      // APCP: take the current (latest-starting) bucket if a file carries more than one accumulation
      const start = r => { const m = /(\d+)-\d+ hour acc/.exec(r.time || ''); return m ? +m[1] : -1; };
      const rec = idx.filter(r => r.param === param && r.level === level && (key !== 'p' || /acc/.test(r.time)))
        .sort((x, y) => start(y) - start(x))[0];
      if (!rec) { if (key === 'p' && step === 0) continue; throw new Error(`GFS ${param} missing at f${step}`); }
      const bytes = new Uint8Array(await (await get(url, { headers: { Range: `bytes=${rec.offset}-${rec.end}` } }, fetchImpl)).arrayBuffer());
      const values = valuesAt(bytes, points).map(v => v.value);
      if (key === 'z') z = values;
      else values.forEach((v, i) => { (series[i][step] ??= {})[key] = v; if (key === 'p') series[i][step].acc = rec.time; });
    }
    log(`GFS f${step}`);
  }
  return points.map((_, i) => {
    const out = { z: z[i], times: [], t: [], rh: [], p: [], w: [] };
    for (let k = 1; k < steps.length; k++) {
      const a = steps[k - 1], b = steps[k], A = series[i][a], B = series[i][b];
      // precipitation in (a, b]: B's bucket minus A's when both are in the same bucket
      const bucket = s => { const m = /(\d+)-(\d+) hour acc/.exec(s || ''); return m ? +m[1] : null; };
      const inc = B.p === undefined ? 0 : bucket(B.acc) !== null && bucket(B.acc) === bucket(A.acc) ? B.p - (A.p || 0) : B.p;
      for (let h = a + 1; h <= b; h++) {
        const ms = run.ms + h * 3600000;
        if (ms <= fromMs || ms > toMs) continue;
        const w = (h - a) / (b - a);
        out.times.push(ms);
        out.t.push(A.t + (B.t - A.t) * w - 273.15);
        out.rh.push(Math.max(0, Math.min(100, A.rh + (B.rh - A.rh) * w)));
        out.p.push(Math.max(0, inc) / (b - a));
        const u = A.u + (B.u - A.u) * w, v = A.v + (B.v - A.v) * w;
        out.w.push(Number.isFinite(u) && Number.isFinite(v) ? Math.hypot(u, v) : null);
      }
    }
    return out;
  });
}
