// SNOW EYE forecast factory: builds the elevation grid straight from ECMWF IFS open data
// (CC BY 4.0, https://www.ecmwf.int/en/forecasts/datasets/open-data), with no API and no call limits.
// Output rows have the same shape as Open-Meteo hourly data (time in Japan local hours,
// temperature_2m, relative_humidity_2m, precipitation), so the page and the server formula use them as-is.
//
//   node ecmwf-factory.mjs goryu            -> prints the grid JSON for Hakuba Goryu
//   node ecmwf-factory.mjs goryu --res 0p25 -> coarser, ~4x less download
import { valuesAt } from './grib2.mjs';

export const FACTORY_RESORTS = {
  goryu: { latitude: 36.663, longitude: 137.838, levels: [1676, 1313, 950] }
};
export const MIRRORS = ['https://data.ecmwf.int/forecasts', 'https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com'];
const LAPSE = 0.0065; // K per metre, standard atmosphere

export function runSteps(hour) {
  const steps = [];
  const last = hour === 0 || hour === 12 ? 360 : 90;
  for (let s = 0; s <= Math.min(144, last); s += 3) steps.push(s);
  for (let s = 150; s <= last; s += 6) steps.push(s);
  return steps;
}

export function fileBase(mirror, date, hour, resolution, step, kind = 'sfc') {
  const hh = String(hour).padStart(2, '0');
  const stream = hour === 0 || hour === 12 ? 'oper' : 'scda';
  return `${mirror}/${date}/${hh}z/ifs/${resolution}/${stream}/${date}${hh}0000-${step}h-${stream}-fc${resolution === '0p1' ? '-' + kind : ''}`;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// GET with retries across mirrors. ECMWF and the S3 mirror both answer 429/503 when pushed.
async function fetchWithRetry(urls, options, check, { fetchImpl = fetch, attempts = Number(process.env.ECMWF_ATTEMPTS) || 6 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const url = urls[attempt % urls.length];
    try {
      const response = await fetchImpl(url, options);
      if (response.status === 404) { lastError = new Error('404 ' + url); continue; }
      if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + url);
      return await check(response);
    } catch (error) {
      lastError = error;
      await sleep(Math.min(20000, 700 * 1.8 ** attempt));
    }
  }
  throw lastError;
}

async function readIndex(date, hour, resolution, step, opts, kind = 'sfc') {
  const urls = MIRRORS.map(m => fileBase(m, date, hour, resolution, step, kind) + '.index');
  return fetchWithRetry(urls, {}, async r => (await r.text()).trim().split('\n').map(line => JSON.parse(line)), opts);
}

async function readField(date, hour, resolution, step, entry, opts, kind = 'sfc') {
  const urls = MIRRORS.map(m => fileBase(m, date, hour, resolution, step, kind) + '.grib2');
  const range = `bytes=${entry._offset}-${entry._offset + entry._length - 1}`;
  return fetchWithRetry(urls, { headers: { Range: range } }, async r => {
    if (r.status !== 206) throw new Error('Range not honoured');
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length !== entry._length || String.fromCharCode(...bytes.subarray(0, 4)) !== 'GRIB') throw new Error('Bad GRIB body');
    return bytes;
  }, opts);
}

// Newest run whose final step is published (00/12 UTC runs reach 360 h).
export async function latestRun({ now = Date.now(), resolution = '0p1', fetchImpl = fetch } = {}) {
  for (let back = 0; back < 4; back++) {
    const t = new Date(now - back * 12 * 3600000);
    const date = t.toISOString().slice(0, 10).replaceAll('-', '');
    const hour = t.getUTCHours() >= 12 ? 12 : 0;
    const urls = MIRRORS.map(m => fileBase(m, date, hour, resolution, 360) + '.index');
    for (const url of urls) {
      try { const r = await fetchImpl(url, { method: 'HEAD' }); if (r.ok) return { date, hour }; } catch {}
    }
  }
  throw new Error('No complete ECMWF run found');
}

// Pressure levels that cover ski slopes (about 100 m, 750 m, 1,500 m and 3,000 m) and what is read on them.
export const PRESSURE_LEVELS = [1000, 925, 850, 700];
export const PRESSURE_PARAMS = ['t', 'r', 'gh', 'u', 'v'];

// Collect 2t, 2d, 10 m wind (10u/10v), gusts (10fg) and accumulated tp at every step for every point, plus model
// orography; with `pressure`, also t/r/gh/u/v on the pressure levels (stored as e.g. 't850').
export async function collectPoints(points, { date, hour, resolution = '0p1', fetchImpl = fetch, concurrency = 2, log = () => {},
  pressure = [], gusts = false, maxStep = Infinity, minStep = 0, sfcParams = ['2t', '2d', 'tp', '10u', '10v'], pressureParams = PRESSURE_PARAMS } = {}) {
  // minStep > 0 (replays of past runs): step 0 is kept for the orography only
  const steps = runSteps(hour).filter(step => step <= maxStep && (step >= minStep || step === 0));
  const opts = { fetchImpl };
  const series = points.map(() => ({ z: null, steps: {} }));
  const jobs = [];
  for (const step of steps) {
    if (step === 0 && minStep > 0) { jobs.push([step, 'sfc', 'z', null]); continue; }
    for (const param of [...sfcParams, ...(step === 0 ? ['z'] : []), ...(gusts && step > 0 ? ['10fg'] : [])]) jobs.push([step, 'sfc', param, null]);
    for (const level of pressure) for (const param of pressureParams) jobs.push([step, 'pl', param, level]);
  }
  const indexes = new Map();
  let next = 0, done = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const [step, kind, param, level] = jobs[next++];
      const key = step + kind;
      if (!indexes.has(key)) indexes.set(key, readIndex(date, hour, resolution, step, opts, kind));
      const entry = (await indexes.get(key)).find(line => line.param === param && (level === null || String(line.levelist) === String(level)));
      if (!entry) {
        if (param === '10fg' || param === 'tcc') continue; // gusts and cloud cover are optional
        throw new Error(`Missing ${param}${level ?? ''} at step ${step}`);
      }
      const bytes = await readField(date, hour, resolution, step, entry, opts, kind);
      valuesAt(bytes, points).forEach((p, i) => {
        if (param === 'z') { series[i].z = p.value / 9.80665; series[i].grid = [p.lat, p.lon]; }
        else (series[i].steps[step] ??= {})[level === null ? param : param + level] = p.value;
      });
      if (++done % 20 === 0) log(`${done}/${jobs.length}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { steps: minStep > 0 ? steps.filter(st => st >= minStep) : steps, series };
}

const relativeHumidity = (t, td) => Math.min(100, 100 * Math.exp(17.625 * td / (243.04 + td)) / Math.exp(17.625 * t / (243.04 + t)));
const jst = ms => new Date(ms + 9 * 3600000).toISOString().slice(0, 13) + ':00';

// Hourly rows per slope height. Temperature and dew point are interpolated between steps and moved
// from the model's grid height to the slope height; accumulated precipitation is spread evenly
// over each step interval (Open-Meteo convention: the value at hh:00 is the preceding hour).
export function toHourlyRows(point, steps, levels, runMs) {
  const at = s => point.steps[s];
  return levels.map(level => {
    const row = { time: [], temperature_2m: [], relative_humidity_2m: [], precipitation: [] };
    for (let k = 1; k < steps.length; k++) {
      const a = steps[k - 1], b = steps[k], A = at(a), B = at(b);
      const rain = Math.max(0, (B.tp - A.tp) * 1000) / (b - a);
      for (let h = a + 1; h <= b; h++) {
        const w = (h - a) / (b - a);
        const t = (A['2t'] + (B['2t'] - A['2t']) * w) - 273.15;
        const td = (A['2d'] + (B['2d'] - A['2d']) * w) - 273.15;
        row.time.push(jst(runMs + h * 3600000));
        row.temperature_2m.push(Math.round((t + (point.z - level) * LAPSE) * 10) / 10);
        row.relative_humidity_2m.push(Math.round(relativeHumidity(t, td)));
        row.precipitation.push(Math.round(rain * 100) / 100);
      }
    }
    return row;
  });
}

export async function buildGrid(id, { resolution = '0p1', fetchImpl = fetch, now = Date.now(), log } = {}) {
  const resort = FACTORY_RESORTS[id];
  if (!resort) throw new Error('Unknown resort ' + id);
  const run = await latestRun({ now, resolution, fetchImpl });
  const runMs = Date.UTC(+run.date.slice(0, 4), +run.date.slice(4, 6) - 1, +run.date.slice(6, 8), run.hour);
  const { steps, series } = await collectPoints([[resort.latitude, resort.longitude]], { ...run, resolution, fetchImpl, log });
  const point = series[0];
  return {
    id, source: 'ecmwf', resolution, run: new Date(runMs).toISOString(), fetchedAt: Date.now(),
    modelElevation: Math.round(point.z), gridPoint: point.grid, levels: resort.levels,
    rows: toHourlyRows(point, steps, resort.levels, runMs),
    attribution: 'ECMWF IFS open data, CC BY 4.0 (modified: point extraction, height correction)'
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const id = process.argv[2] || 'goryu';
  const resolution = process.argv.includes('--res') ? process.argv[process.argv.indexOf('--res') + 1] : '0p1';
  buildGrid(id, { resolution, log: msg => process.stderr.write(msg + '\n') })
    .then(grid => process.stdout.write(JSON.stringify(grid) + '\n'))
    .catch(error => { process.stderr.write(String(error?.stack || error) + '\n'); process.exit(1); });
}
