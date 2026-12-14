import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSteps, fileBase } from '../scripts/forecast/ecmwf-factory.mjs';
import { build, keepPast } from '../scripts/forecast/build.mjs';

// Synthetic simple-packed GRIB2 (template 5.0) on a 1-degree grid, so the whole pipeline runs offline.
function simpleGrib(value) {
  const ni = 360, nj = 181, nbits = 16, E = -6, R = value - 10; // raw * 2^-6 + R
  const raw = Math.round((value - R) * 2 ** 6);
  const s3 = new Uint8Array(72), d3 = new DataView(s3.buffer);
  d3.setUint32(0, 72); s3[4] = 3; d3.setUint32(6, ni * nj); d3.setUint16(12, 0);
  d3.setUint32(30, ni); d3.setUint32(34, nj); d3.setUint32(46, 90e6); d3.setUint32(50, 0);
  d3.setUint32(55, 0x80000000 | 90e6); d3.setUint32(59, 359e6); d3.setUint32(63, 1e6); d3.setUint32(67, 1e6); s3[71] = 0;
  const s5 = new Uint8Array(21), d5 = new DataView(s5.buffer);
  d5.setUint32(0, 21); s5[4] = 5; d5.setUint32(5, ni * nj); d5.setUint16(9, 0); d5.setFloat32(11, R);
  d5.setUint16(15, 0x8000 | -E); d5.setUint16(17, 0); s5[19] = nbits;
  const s6 = new Uint8Array([0, 0, 0, 6, 6, 255]);
  const data = new Uint8Array(ni * nj * 2);
  for (let i = 0; i < ni * nj; i++) { data[2 * i] = raw >> 8; data[2 * i + 1] = raw & 255; }
  const s7 = new Uint8Array(5 + data.length); new DataView(s7.buffer).setUint32(0, s7.length); s7[4] = 7; s7.set(data, 5);
  const body = [s3, s5, s6, s7], total = 16 + body.reduce((a, s) => a + s.length, 0) + 4;
  const out = new Uint8Array(total); out.set([71, 82, 73, 66, 0, 0, 0, 2]); new DataView(out.buffer).setUint32(12, total);
  let o = 16; for (const s of body) { out.set(s, o); o += s.length; } out.set([55, 55, 55, 55], o);
  return out;
}


function fakeEcmwf() {
  const fields = step => ({ '2t': 273.15 + 2 - step / 120, '2d': 273.15 + 1 - step / 120, tp: step * 0.0005, '10u': 3, '10v': 4, z: 1464 * 9.80665 });
  const files = new Map();
  for (const step of runSteps(0)) {
    const msgs = Object.entries(fields(step)).filter(([p]) => p !== 'z' || step === 0).map(([p, v]) => [p, simpleGrib(v)]);
    let offset = 0; const index = [], parts = [];
    for (const [param, bytes] of msgs) { index.push({ param, _offset: offset, _length: bytes.length }); parts.push(bytes); offset += bytes.length; }
    const grib = new Uint8Array(offset); let o = 0; for (const p of parts) { grib.set(p, o); o += p.length; }
    const base = fileBase('https://data.ecmwf.int/forecasts', '20261208', 0, '0p1', step);
    files.set(base + '.index', index.map(l => JSON.stringify(l)).join('\n'));
    files.set(base + '.grib2', grib);
    // pressure levels: t falls 6.5 K per km from 2 C at 1464 m, gh by level, r 95 %, wind 6/8 m/s
    const pl = [];
    for (const [L, gh] of [[1000, 100], [925, 750], [850, 1500], [700, 3000]]) {
      for (const [param, v] of [['t', 273.15 + 2 - (gh - 1464) * 0.0065], ['r', 95], ['gh', gh], ['u', 6], ['v', 8]]) pl.push([param, String(L), simpleGrib(v)]);
    }
    let off = 0; const pidx = [], pparts = [];
    for (const [param, levelist, bytes] of pl) { pidx.push({ param, levelist, _offset: off, _length: bytes.length }); pparts.push(bytes); off += bytes.length; }
    const pg = new Uint8Array(off); let q = 0; for (const b of pparts) { pg.set(b, q); q += b.length; }
    const pbase = fileBase('https://data.ecmwf.int/forecasts', '20261208', 0, '0p1', step, 'pl');
    files.set(pbase + '.index', pidx.map(l => JSON.stringify(l)).join('\n'));
    files.set(pbase + '.grib2', pg);
  }
  let gribRequests = 0;
  const fetchImpl = async (url, options = {}) => {
    url = String(url);
    if (!url.startsWith('https://data.ecmwf.int/')) return new Response(null, { status: 503 });
    if (!files.has(url)) return new Response(null, { status: 404 });
    if (options.method === 'HEAD') return new Response(null, { status: 200 });
    const body = files.get(url);
    if (typeof body === 'string') return new Response(body);
    gribRequests++;
    const [, a, b] = options.headers.Range.match(/bytes=(\d+)-(\d+)/);
    return new Response(body.slice(+a, +b + 1), { status: 206 });
  };
  return { fetchImpl, count: () => gribRequests };
}

test('one run gives every resort a compact hourly file, each field downloaded once', async () => {
  const out = await mkdtemp(join(tmpdir(), 'fc-'));
  const ecmwf = fakeEcmwf();
  const points = { goryu: [36.663, 137.838], ng_nozawa: [36.922, 138.451], yongpyong: [37.646, 128.681] };
  const now = Date.parse('2026-12-08T09:00:00Z');
  assert.equal(await build({ points, out, fetchImpl: ecmwf.fetchImpl, now, runId: undefined, concurrency: 2 }), 'built');
  const fields = runSteps(0).length * (5 + 20) + 1;
  assert.equal(ecmwf.count(), fields, 'points share the downloads');
  const g = JSON.parse(await readFile(join(out, 'ecmwf', 'goryu.json'), 'utf8'));
  assert.equal(g.run, '2026-12-08T00:00:00.000Z');
  assert.equal(g.start, '2026-12-08T10:00');
  assert.equal(g.z, 1464);
  assert.equal(g.t.length, 360);
  assert.equal(g.p[0], 50, '0.5 mm per hour as 0.01 mm');
  assert.equal(g.t[0], Math.round((2 - 1 / 120) * 10));
  assert.ok(g.rh.every(v => v > 85 && v <= 100));
  assert.equal(g.w[0], 50, '3/4 m/s components -> 5 m/s');
  assert.deepEqual(g.pl.levels, [1000, 925, 850, 700]);
  assert.equal(g.pl.gh[2][0], 1500);
  assert.equal(g.pl.ws[2][0], 100);
  assert.equal(g.pl.t[2].length, 360);
  assert.equal(g.g[0], null, 'no gusts in the fake data');
  const index = JSON.parse(await readFile(join(out, 'index.json'), 'utf8'));
  assert.equal(index.points, 3);
  assert.equal(index.hours, 360);
  assert.match(index.attribution, /CC BY 4\.0/);
  // same run again -> nothing downloaded
  const again = fakeEcmwf();
  assert.equal(await build({ points, out, fetchImpl: again.fetchImpl, now, runId: undefined }), 'unchanged');
  assert.equal(again.count(), 0);
});

test('every SNOW EYE point is listed with sane coordinates', async () => {
  const { points } = JSON.parse(await readFile(new URL('../data/forecast_points.json', import.meta.url), 'utf8'));
  const ids = Object.keys(points);
  assert.ok(ids.length >= 300);
  for (const id of ['goryu', 'ng_nozawa', 'hirafu', 'yongpyong', 'gh_takasu']) assert.ok(points[id], id);
  for (const [lat, lon] of Object.values(points)) assert.ok(lat > 30 && lat < 46 && lon > 125 && lon < 146);
});

test('earlier runs are kept in front as the past days (up to 96 h), only for the same grid point', () => {
  const prev = { z: 1464, start: '2026-12-07T10:00', t: Array(360).fill(-20), rh: Array(360).fill(80), p: Array(360).fill(5) };
  const next = { z: 1464, start: '2026-12-08T22:00', t: Array(360).fill(-10), rh: Array(360).fill(90), p: Array(360).fill(1) };
  const kept = keepPast(next, prev);
  assert.equal(kept.start, '2026-12-07T10:00');
  assert.equal(kept.past, 36);
  assert.equal(kept.t.length, 396);
  assert.equal(kept.t[35], -20);
  assert.equal(kept.t[36], -10);
  const longAgo = { ...prev, start: '2026-12-01T10:00', t: Array(900).fill(-20), rh: Array(900).fill(80), p: Array(900).fill(5) };
  assert.equal(keepPast(next, longAgo).past, 96, 'trimmed to 96 h');
  assert.equal(keepPast(next, { ...prev, z: 900 }), next, 'grid point changed');
  assert.equal(keepPast(next, { ...prev, start: '2026-11-20T10:00' }), next, 'gap between runs');
});

test('scoring: daily snow at the station height, paired with AMeDAS, snowy days counted', async () => {
  const { dailyAt, stationsFrom, archiveRun, summarize, snowCm } = await import('../scripts/forecast/score.mjs');
  assert.equal(snowCm(10, -5, 95), 12.5, '10 mm at -5 C -> 12.5 cm');
  assert.equal(snowCm(10, 8, 60), 0, 'rain');
  // 2026-12-09 00:00 JST hour belongs to 12-08; a full 12-09 day needs hours 01..24
  const entry = { z: 1000, start: '2026-12-08T22:00', t: Array(72).fill(-50), rh: Array(72).fill(95), p: Array(72).fill(100) };
  const days = dailyAt(entry, 1000);
  assert.deepEqual(Object.keys(days), ['2026-12-09', '2026-12-10']);
  assert.equal(days['2026-12-09'][1], 24, '24 mm');
  assert.equal(days['2026-12-09'][0], Math.round(24 * 1.25 * 10) / 10);
  const stations = stationsFrom({ resorts: {
    goryu: { status: 'ok', station_id: '48141', station_alt_m: 703, distance_km: 5, station_name_en: 'Hakuba' },
    happo: { status: 'ok', station_id: '48141', station_alt_m: 703, distance_km: 2, station_name_en: 'Hakuba' },
    x: { status: 'no_station_within_range' } } });
  assert.deepEqual(Object.keys(stations), ['48141']);
  assert.equal(stations['48141'].resort, 'happo', 'closest resort');
  const a = archiveRun({ run: '2026-12-08T12:00:00.000Z' }, { happo: entry }, stations);
  const s = summarize([a], { '2026-12-09': { '48141': 25 }, '2026-12-10': { '48141': 2 } });
  assert.equal(s.byLead['1'].n, 1);
  assert.equal(s.byLead['1'].ge20cm.hit, 1);
  assert.equal(s.byLead['2'].ge5cm.falseAlarm, 1);
  assert.equal(s.snowiestStations[0].station, '48141');
});

test('learning: regional factor from snowy days, shrunk, bounded, and only after enough cases; scoring undoes it', async () => {
  const { learnFactors, regionOf, archiveRun } = await import('../scripts/forecast/score.mjs');
  const points = { kiroro: [43.069, 140.989], ng_nozawa: [36.922, 138.451], kc_daisen: [35.386, 133.536], yongpyong: [37.646, 128.681], gh_takasu: [36.0006, 136.8632] };
  assert.equal(regionOf(points.kiroro), 'hokkaido');
  assert.equal(regionOf(points.ng_nozawa), 'central');
  assert.equal(regionOf(points.kc_daisen), 'west');
  assert.equal(regionOf(points.yongpyong), 'korea');
  assert.equal(regionOf(points.gh_takasu), 'hokuriku_gifu');
  const pair = (resort, fc, obs) => ({ lead: '1', resort, fc, obs });
  const few = learnFactors(Array(5).fill(pair('kiroro', 10, 20)), points);
  assert.equal(few.hokkaido.factor, 1, 'not enough snowy days yet');
  const many = learnFactors([...Array(30).fill(pair('kiroro', 10, 15)), ...Array(5).fill(pair('kiroro', 0, 0))], points);
  assert.equal(many.hokkaido.pairs, 30, 'dry days are not counted');
  assert.equal(many.hokkaido.raw, 1.5);
  assert.equal(many.hokkaido.factor, 1.25, 'shrunk halfway at 30 pairs');
  assert.equal(learnFactors(Array(300).fill(pair('ng_nozawa', 10, 40)), points).central.factor, 1.4, 'capped');
  assert.equal(many.korea.factor, 1);
  const entry = { z: 1000, start: '2026-12-08T22:00', t: Array(48).fill(-50), rh: Array(48).fill(95), p: Array(48).fill(125), pfactor: 1.25 };
  const a = archiveRun({ run: '2026-12-08T12:00:00.000Z' }, { kiroro: entry }, { '1': { resort: 'kiroro', alt: 1000, km: 1, name: 'x' } });
  assert.equal(a.stations['1'].days['2026-12-09'][1], 24, 'scored on the raw 1.00 mm per hour');
});

test('factory applies the learned factor to precipitation and records it', async () => {
  const out = await mkdtemp(join(tmpdir(), 'fc-'));
  const ecmwf = fakeEcmwf();
  const points = { kiroro: [43.069, 140.989], yongpyong: [37.646, 128.681] };
  const calibration = { regions: { hokkaido: { factor: 1.2 }, korea: { factor: 1.2 } } };
  await build({ points, out, fetchImpl: ecmwf.fetchImpl, now: Date.parse('2026-12-08T09:00:00Z'), runId: undefined, calibration });
  const k = JSON.parse(await readFile(join(out, 'ecmwf', 'kiroro.json'), 'utf8'));
  const y = JSON.parse(await readFile(join(out, 'ecmwf', 'yongpyong.json'), 'utf8'));
  // Hokkaido's region factor is not spread over all hours (only the cold-outbreak hours of the west box get it)
  assert.equal(k.pfactor, undefined);
  assert.equal(k.p[0], 50);
  assert.equal(y.pfactor, 1.2);
  assert.equal(y.p[0], 60);
});

test('resort reports: morning snapshot, paired with the run before, factor and temperature bias learned', async () => {
  const { collectReports, resortPairs, learnResorts, archiveRun } = await import('../scripts/forecast/score.mjs');
  const now = Date.parse('2026-12-09T00:30:00Z'); // 09:30 JST
  const weather = { resorts: {
    kiroro: { status: 'ok', reported_at: '2026-12-09 08:00', snowfall_24h_cm: 16, temperature_c: -5, source_name: 'Kiroro' },
    old: { status: 'ok', reported_at: '2026-12-03 09:16', snowfall_24h_cm: 0 },
    dateonly: { status: 'ok', reported_at: '2026-12-09', snowfall_24h_cm: 5, snow_depth_cm: 40 },
    wrong: { status: 'ok', reported_at: '2026-12-09 12:10', snowfall_24h_cm: 27, snow_depth_cm: 0, temperature_c: 2.8 },
    night: { status: 'ok', reported_at: '2026-12-09 02:00', snowfall_24h_cm: 5 },
    posted: { status: 'ok', reported_at: '2026-12-09 07:15', snowfall_24h_cm: 5, source_name: '마루누마 고원 공식 (게시 예보값)' } } };
  const reports = collectReports(weather, now);
  assert.deepEqual(Object.keys(reports), ['2026-12-09']);
  assert.deepEqual(Object.keys(reports['2026-12-09']).sort(), ['dateonly', 'kiroro', 'wrong']);
  assert.equal(reports['2026-12-09'].dateonly.at, '2026-12-09 08:00');
  assert.equal(reports['2026-12-09'].dateonly.assumedTime, true);
  assert.equal(reports['2026-12-09'].wrong.snow24, null, '27 cm new on a 0 cm base is dropped');
  assert.equal(reports['2026-12-09'].wrong.temp, 2.8);
  // forecast file at grid height 562 m, -10 C, 0.4 mm/h all the time; run 2026-12-07 12 UTC (21 JST)
  const file = { z: 562, start: '2026-12-07T22:00', t: Array(200).fill(-100), rh: Array(200).fill(90), p: Array(200).fill(40) };
  const run = archiveRun({ run: '2026-12-07T12:00:00.000Z' }, {}, {}, { kiroro: file });
  assert.equal(run.resorts.kiroro.start, '2026-12-07T22:00');
  assert.equal(run.resorts.kiroro.t.length, 72);
  const levels = { kiroro: [1184, 850, 525] };
  const pairs = resortPairs([run], reports, levels);
  assert.equal(pairs.kiroro.snow.length, 1);
  const fc = pairs.kiroro.snow[0].fc; // 24 h x 0.4 mm at about -11.9 C -> ratio 15 -> 14.4 cm
  assert.ok(Math.abs(fc - 14.4) < 0.2, String(fc));
  assert.equal(pairs.kiroro.temp[0].fc, Math.round((-10 + (562 - 525) * 0.0065) * 10) / 10);
  const one = learnResorts(pairs);
  assert.equal(one.kiroro.pfactor, 1, 'one report is not enough');
  const many = learnResorts({ kiroro: { snow: Array(8).fill({ obs: 20, fc: 10 }), temp: Array(10).fill({ obs: -5, fc: -7, level: 'base' }) } });
  assert.equal(many.kiroro.pfactor, 1.5, 'raw 2.0 shrunk halfway at 8 snowy reports');
  assert.equal(many.kiroro.tbias, 1, '+2 C shrunk halfway at 10 readings');
  assert.equal(learnResorts({ x: { snow: Array(100).fill({ obs: 50, fc: 5 }), temp: [] } }).x.pfactor, 2.5, 'capped');
});

test('factory applies a resort\'s own factor and temperature bias over the region; archive stays raw', async () => {
  const out = await mkdtemp(join(tmpdir(), 'fc-'));
  const ecmwf = fakeEcmwf();
  const points = { kiroro: [43.069, 140.989] };
  const calibration = { regions: { hokkaido: { factor: 1.1 } }, resorts: { kiroro: { pfactor: 1.6, tbias: -1.5 } } };
  await build({ points, out, fetchImpl: ecmwf.fetchImpl, now: Date.parse('2026-12-08T09:00:00Z'), runId: undefined, calibration });
  const k = JSON.parse(await readFile(join(out, 'ecmwf', 'kiroro.json'), 'utf8'));
  assert.equal(k.pfactor, 1.6);
  assert.equal(k.p[0], 80);
  assert.equal(k.tbias, -1.5);
  assert.equal(k.t[0], Math.round((2 - 1 / 120) * 10) - 15);
  const { rawEntry } = await import('../scripts/forecast/score.mjs');
  const raw = rawEntry(k);
  assert.equal(raw.p[0], 50);
  assert.equal(raw.t[0], Math.round((2 - 1 / 120) * 10));
});

test('region factor comes from resort reports (slopes), not from low AMeDAS stations', async () => {
  const { learnRegionsFromResorts } = await import('../scripts/forecast/score.mjs');
  const points = { kiroro: [43.069, 140.989], kokusai: [43.072, 141.082], yongpyong: [37.646, 128.681] };
  const pairs = { kiroro: { snow: Array(10).fill({ obs: 16, fc: 8 }), temp: [] }, kokusai: { snow: Array(5).fill({ obs: 15, fc: 7.5 }), temp: [] },
    yongpyong: { snow: Array(20).fill({ obs: 10, fc: 5 }), temp: [] } };
  const r = learnRegionsFromResorts(pairs, points);
  assert.equal(r.hokkaido.pairs, 15);
  assert.equal(r.hokkaido.resorts, 2);
  assert.equal(r.hokkaido.factor, 1.5, 'raw 2.0, 15 pairs, halfway');
  assert.equal(r.korea.factor, 1, 'korea never adjusted by region');
  assert.equal(learnRegionsFromResorts({ kiroro: { snow: Array(3).fill({ obs: 16, fc: 8 }), temp: [] } }, points).hokkaido.factor, 1);
});

// ---- GFS complex packing (5.3, order 2) ----
function bitWriter() {
  const bytes = []; let cur = 0, n = 0;
  const put = (v, nb) => { for (let b = nb - 1; b >= 0; b--) { cur = cur * 2 + (Math.floor(v / 2 ** b) & 1); if (++n === 8) { bytes.push(cur); cur = 0; n = 0; } } };
  const align = () => { while (n) put(0, 1); };
  return { put, align, bytes: () => { align(); return Uint8Array.from(bytes); } };
}
export function complexGrib(values, { ni, nj, E = 0, D = 1, groupLength = 7 }) {
  // values are physical; store x = round(value * 10^D) with R = 0 after differencing
  const ints = values.map(v => Math.round(v * 10 ** D));
  const d = ints.map((v, i) => (i < 2 ? 0 : v - 2 * ints[i - 1] + ints[i - 2]));
  const tail = d.slice(2), minsd = Math.min(...tail);
  const g = d.map((v, i) => (i < 2 ? 0 : v - minsd));
  const groups = [];
  for (let i = 0; i < g.length; i += groupLength) groups.push(g.slice(i, i + groupLength));
  const refs = groups.map(x => Math.min(...x));
  const widths = groups.map((x, k) => { const span = Math.max(...x) - refs[k]; return span ? Math.ceil(Math.log2(span + 1)) : 0; });
  const nbits = Math.max(1, Math.ceil(Math.log2(Math.max(...refs) + 1))), widthBits = Math.max(1, Math.ceil(Math.log2(Math.max(...widths) + 1)));
  const extra = 3;
  const w = bitWriter();
  const signed = (v, nb) => w.put(v < 0 ? 2 ** (nb - 1) + -v : v, nb);
  signed(ints[0], extra * 8); signed(ints[1], extra * 8); signed(minsd, extra * 8);
  refs.forEach(r => w.put(r, nbits)); w.align();
  widths.forEach(x => w.put(x, widthBits)); w.align();
  groups.forEach(() => w.put(0, 1)); w.align(); // scaled lengths all 0 -> groupLength (+ true last length)
  groups.forEach((x, k) => x.forEach(v => w.put(v - refs[k], widths[k])));
  const data = w.bytes();
  const s3 = new Uint8Array(72), d3 = new DataView(s3.buffer);
  d3.setUint32(0, 72); s3[4] = 3; d3.setUint32(6, ni * nj); d3.setUint16(12, 0);
  d3.setUint32(30, ni); d3.setUint32(34, nj); d3.setUint32(46, 90e6); d3.setUint32(50, 0);
  d3.setUint32(55, 0x80000000 | 90e6); d3.setUint32(59, (360 - 360 / ni) * 1e6); d3.setUint32(63, 360 / ni * 1e6); d3.setUint32(67, 180 / (nj - 1) * 1e6); s3[71] = 0;
  const s5 = new Uint8Array(49), d5 = new DataView(s5.buffer);
  d5.setUint32(0, 49); s5[4] = 5; d5.setUint32(5, ni * nj); d5.setUint16(9, 3); d5.setFloat32(11, 0);
  d5.setUint16(15, E < 0 ? 0x8000 | -E : E); d5.setUint16(17, D); s5[19] = nbits; s5[21] = 1; s5[22] = 0;
  d5.setUint32(31, groups.length); s5[35] = 0; s5[36] = widthBits; d5.setUint32(37, groupLength); s5[41] = 1;
  d5.setUint32(42, groups.at(-1).length); s5[46] = 1; s5[47] = 2; s5[48] = extra;
  const s6 = new Uint8Array([0, 0, 0, 6, 6, 255]);
  const s7 = new Uint8Array(5 + data.length); new DataView(s7.buffer).setUint32(0, s7.length); s7[4] = 7; s7.set(data, 5);
  const body = [s3, s5, s6, s7], total = 16 + body.reduce((a, x) => a + x.length, 0) + 4;
  const out = new Uint8Array(total); out.set([71, 82, 73, 66, 0, 0, 0, 2]); new DataView(out.buffer).setUint32(12, total);
  let o = 16; for (const x of body) { out.set(x, o); o += x.length; } out.set([55, 55, 55, 55], o);
  return out;
}

test('decodes GRIB2 complex packing with 2nd-order spatial differencing (GFS)', async () => {
  const { valuesAt, parseMessage } = await import('../scripts/forecast/grib2.mjs');
  const ni = 36, nj = 19; // 10-degree grid
  const values = Array.from({ length: ni * nj }, (_, k) => {
    const j = Math.floor(k / ni), i = k % ni;
    return Math.round((273.15 + 30 * Math.cos((90 - j * 10) * Math.PI / 180) - 0.3 * i + (k % 5) * 0.7) * 10) / 10;
  });
  const bytes = complexGrib(values, { ni, nj, D: 1 });
  assert.equal(parseMessage(bytes).packing, 3);
  const pts = [[90, 0], [40, 140], [0, 350], [-90, 10], [30, 120]];
  const got = valuesAt(bytes, pts).map(p => Math.round(p.value * 10) / 10);
  const want = pts.map(([lat, lon]) => values[Math.round((90 - lat) / 10) * ni + Math.round(lon / 10) % ni]);
  assert.deepEqual(got, want);
  // between nodes: bilinear (here halfway in both directions = mean of the four), and wrapping at 360°
  const mid = valuesAt(bytes, [[35, 125], [35, 355]]).map(p => Math.round(p.value * 100) / 100);
  const at = (lat, lon) => values[((90 - lat) / 10) * ni + ((lon / 10) % ni)];
  assert.equal(mid[0], Math.round((at(40, 120) + at(40, 130) + at(30, 120) + at(30, 130)) / 4 * 100) / 100);
  assert.equal(mid[1], Math.round((at(40, 350) + at(40, 0) + at(30, 350) + at(30, 0)) / 4 * 100) / 100);
  assert.deepEqual(valuesAt(bytes, [[35, 125]], { method: 'nearest' }).map(p => p.value), [at(30, 130)]);
});

test('GFS fills the hours after the ECMWF run (day 16), moved to the ECMWF grid height', async () => {
  const { gfsHourly, gfsUrl, parseIdx } = await import('../scripts/forecast/gfs.mjs');
  const { appendTail } = await import('../scripts/forecast/build.mjs');
  const ni = 36, nj = 19;
  const field = v => complexGrib(Array(ni * nj).fill(v), { ni, nj, D: 1 });
  const run = { date: '20261208', hour: 12, ms: Date.UTC(2026, 11, 8, 12) };
  const files = new Map();
  for (let step = 351; step <= 384; step += 3) {
    const bucket = Math.floor((step - 1) / 6) * 6;
    const recs = [['TMP', '2 m above ground', `${step} hour fcst`, field(263.15)], ['RH', '2 m above ground', `${step} hour fcst`, field(90)],
      ['APCP', 'surface', `${bucket}-${step} hour acc fcst`, field((step - bucket) * 1)], ['HGT', 'surface', `${step} hour fcst`, field(1000)],
      ['UGRD', '10 m above ground', `${step} hour fcst`, field(6)], ['VGRD', '10 m above ground', `${step} hour fcst`, field(8)]];
    let off = 0; const lines = [], parts = [];
    recs.forEach(([p, l, t, b], k) => { lines.push(`${k + 1}:${off}:d=2026120812:${p}:${l}:${t}:`); parts.push(b); off += b.length; });
    lines.push(`${recs.length + 1}:${off}:d=2026120812:END:x:y:`);
    const all = new Uint8Array(off); let o = 0; for (const b of parts) { all.set(b, o); o += b.length; }
    files.set(gfsUrl(run.date, run.hour, step) + '.idx', lines.join('\n')); files.set(gfsUrl(run.date, run.hour, step), all);
  }
  assert.equal(parseIdx(files.get(gfsUrl(run.date, run.hour, 360) + '.idx'))[2].time, '354-360 hour acc fcst');
  const fetchImpl = async (url, opt = {}) => {
    const body = files.get(String(url)); if (!body) return new Response(null, { status: 404 });
    if (typeof body === 'string') return new Response(body);
    const [, a, b] = opt.headers.Range.match(/bytes=(\d+)-(\d+)/); return new Response(body.slice(+a, +b + 1), { status: 206 });
  };
  const from = run.ms + 360 * 3600000, to = from + 24 * 3600000;
  const [g] = await gfsHourly([[36.66, 137.84]], from, to, { run, fetchImpl });
  assert.equal(g.times.length, 24);
  assert.equal(g.times[0], from + 3600000);
  assert.ok(g.p.every(v => Math.abs(v - 1) < 1e-9), '1 mm per hour from the 6 h buckets');
  assert.ok(Math.abs(g.t[0] + 10) < 0.1);
  const entry = { z: 1464, start: '2026-12-08T22:00', t: Array(360).fill(-50), rh: Array(360).fill(80), p: Array(360).fill(0), w: Array(360).fill(30) };
  const e = appendTail(entry, g, run);
  assert.equal(e.w.length, 384);
  assert.equal(e.w[383], 100, 'GFS 6/8 m/s -> 10 m/s');
  assert.equal(e.t.length, 384);
  assert.equal(e.t[360], Math.round((g.t[0] + (1000 - 1464) * 0.0065) * 10), 'GFS 1000 m -> ECMWF 1464 m');
  assert.equal(e.p[383], 100);
  assert.deepEqual(e.tail, { model: 'gfs', run: '2026-12-08T12:00:00.000Z', hours: 24 });
});

test('operator webcam check is scored at the height it was made (top) over its own hours', async () => {
  const { resortPairs, archiveRun } = await import('../scripts/forecast/score.mjs');
  const file = { z: 819, start: '2026-12-07T22:00', t: Array(200).fill(-80), rh: Array(200).fill(95), p: Array(200).fill(100) };
  const run = archiveRun({ run: '2026-12-07T12:00:00.000Z' }, {}, {}, { yongpyong: file });
  const levels = { yongpyong: [1440, 1100, 760] };
  const obs = { 'manual:2026-12-09': { yongpyong: { at: '2026-12-09 11:00', hours: 29, level: 'top', snow24: 2, manual: true } } };
  const p = resortPairs([run], obs, levels).yongpyong.snow[0];
  assert.equal(p.level, 'top');
  assert.equal(p.manual, true);
  assert.ok(p.fc > 30, 'about 29 mm at -12 C on top');
});

test('past and GFS tail hours keep the pressure-level arrays aligned (null where unknown)', async () => {
  const { keepPast, appendTail, seriesNames, getSeries } = await import('../scripts/forecast/build.mjs');
  const pl = n => ({ levels: [1000, 925, 850, 700], gh: Array(4).fill(0).map(() => Array(n).fill(1500)), t: Array(4).fill(0).map(() => Array(n).fill(-50)),
    r: Array(4).fill(0).map(() => Array(n).fill(90)), ws: Array(4).fill(0).map(() => Array(n).fill(80)) });
  const mk = (start, n) => ({ z: 1464, start, t: Array(n).fill(-50), rh: Array(n).fill(90), p: Array(n).fill(0), w: Array(n).fill(30), g: Array(n).fill(90), pl: pl(n) });
  const kept = keepPast(mk('2026-12-08T22:00', 360), mk('2026-12-08T10:00', 360));
  assert.equal(kept.past, 12);
  for (const name of seriesNames(kept)) assert.equal(getSeries(kept, name).length, 372, name);
  const tail = appendTail(kept, { z: 1000, times: [Date.UTC(2026, 11, 23, 13) ], t: [-5], rh: [80], p: [0.1], w: [4] }, { ms: Date.UTC(2026, 11, 8, 18) });
  for (const name of seriesNames(tail)) assert.equal(getSeries(tail, name).length, 373, name);
  assert.equal(tail.pl.t[2][372], null);
  assert.equal(tail.g[372], null);
});

test('scoring uses the same slope weather as the site (pressure levels above the model ground)', async () => {
  const { slopeAt } = await import('../scripts/forecast/score.mjs');
  const f = { z: 819, t: [-20], rh: [90], pl: { levels: [925, 850], gh: [[750], [1500]], t: [[-20], [10]], r: [[85], [99]] } };
  assert.ok(Math.abs(slopeAt(f, 0, 1440).t - 0.76) < 0.01, 'summit from the profile (inversion)');
  assert.equal(slopeAt(f, 0, 760).t, -2 + 59 * 0.0065, 'below the model ground: 2 m + lapse');
  assert.equal(slopeAt({ ...f, pl: undefined }, 0, 1440).t, -2 - 621 * 0.0065, 'old files: lapse only');
});

test('Korea: hourly KMA snow depth -> 24 h rises to 08:00 at the station height (scored, not a factor)', async () => {
  const { addKmaHour, kmaObservations, learnResorts } = await import('../scripts/forecast/score.mjs');
  const days = { '2026-12-08': { resorts: {} }, '2026-12-09': { resorts: {} } };
  const depth = [0, 0, 0.4, 1, 3, 6, 6, 5.5, 8, 10, 12, 13, 13.1, 14, 15, 15, 16, 16, 16.3, 16, 16, 16, 16, 16];
  for (let k = 0; k < 24; k++) {
    const h = 9 + k, date = h < 24 ? '2026-12-08' : '2026-12-09', hh = String(h % 24).padStart(2, '0');
    addKmaHour(days[date], { observed_at_kst: `${date}T${hh}:00:00+09:00`, resorts: { yongpyong: { status: 'ok', station_name: '대관령', station_id: '100', station_alt_m: 772, distance_km: 4.8, snow_depth_cm: depth[k], temperature_c: -0.5 } } });
  }
  const o = kmaObservations(days, '2026-12-09').yongpyong;
  assert.equal(o.height, 772);
  assert.equal(o.snow24, 16.8, 'rises add up, the 0.5 cm settling is not subtracted');
  assert.equal(o.temp, -0.5);
  addKmaHour(days['2026-12-09'], { observed_at_kst: '2026-12-09T08:00:00+09:00', resorts: { phoenix: { status: 'ok', station_name: '대관령', station_id: '100', station_alt_m: 772, distance_km: 36.2, snow_depth_cm: 16, temperature_c: -0.5 } } });
  assert.equal(kmaObservations(days, '2026-12-09').phoenix, undefined, 'a station 36 km away is not the resort');
  // 08:00 and 09:00 not collected: the rise from the 07:00 depth still counts
  const g = { '2026-12-09': { resorts: {} }, '2026-12-10': { resorts: {} } };
  const put = (date, hh, depth) => addKmaHour(g[date], { observed_at_kst: `${date}T${hh}:00:00+09:00`, resorts: { yongpyong: { status: 'ok', station_name: '대관령', station_id: '100', station_alt_m: 772, distance_km: 4.8, snow_depth_cm: depth, temperature_c: -1 } } });
  put('2026-12-09', '07', 8.6);
  for (let h = 10; h <= 23; h++) put('2026-12-09', String(h), 11.6 + (h - 10));
  for (let h = 0; h <= 8; h++) put('2026-12-10', '0' + h, 25 + h);
  assert.equal(kmaObservations(g, '2026-12-10').yongpyong.snow24, 24.4);
  assert.equal(kmaObservations(g, '2026-12-10').yongpyong.wet, undefined, 'cold day');
  put('2026-12-09', '13', 12);
  g['2026-12-09'].resorts.yongpyong.hours['14'][1] = 1.1;
  assert.equal(kmaObservations(g, '2026-12-10').yongpyong.wet, true, 'above 0.5 °C the depth settles');
  // what fell, from the hourly precipitation: 20 h of 1 mm at -2 °C, 4 h of 1 mm at +3 °C (rain)
  const g2 = { '2026-12-09': { resorts: {} }, '2026-12-10': { resorts: {} } };
  const put2 = (date, hh, t) => addKmaHour(g2[date], { observed_at_kst: `${date}T${hh}:00:00+09:00`, resorts: { yongpyong: { status: 'ok', station_name: '대관령', station_id: '100', station_alt_m: 772, distance_km: 4.8, snow_depth_cm: 30, temperature_c: t, precip_1h_mm: 1, humidity_pct: 95 } } });
  for (let h = 8; h <= 23; h++) put2('2026-12-09', String(h).padStart(2, '0'), h >= 20 ? 3 : -2);
  for (let h = 0; h <= 8; h++) put2('2026-12-10', '0' + h, -2);
  const k2 = kmaObservations(g2, '2026-12-10').yongpyong;
  assert.equal(k2.precip24, 24);
  assert.ok(k2.fell > 20 && k2.fell < 24, `snow from 20 mm at -2 °C plus rain, got ${k2.fell}`);
  assert.equal(k2.snow24, 0, 'depth never rose');
  const learned = learnResorts({ yongpyong: { snow: Array(10).fill({ obs: 16.8, fc: 30, kind: 'kma_depth' }), temp: [] } });
  assert.equal(learned.yongpyong.pfactor, 1, 'depth increase does not set the factor');
});

test('temperature bias only from readings at a known height; unknown ones say where they fit', async () => {
  const { learnResorts } = await import('../scripts/forecast/score.mjs');
  // Tomamu-like: -11.5 reported, base forecast -5.7, summit -9.9: looks like a summit reading
  const r = learnResorts({ tomamu: { snow: [], temp: Array(6).fill({ obs: -11.5, fc: -5.7, fcMid: -7.7, fcTop: -9.9, level: null }) } }).tomamu;
  assert.equal(r.tbias, 0, 'not applied');
  assert.equal(r.unknownHeightReadings, 6);
  assert.equal(r.thermometerFits[0].level, 'top');
  assert.equal(r.thermometerFits[0].meanDiff, -1.6);
});

test('AMeDAS daily weather and the snow-or-rain check', async () => {
  const { dailyWeather, phaseCheck } = await import('../scripts/forecast/score.mjs');
  // 24 hours: 12 wet hours of 2 mm at 1.5 °C, 12 dry at 3 °C
  const maps = Array.from({ length: 24 }, (_, i) => ({ '42121': { precipitation1h: [i < 12 ? 2 : 0, 0], temp: [i < 12 ? 1.5 : 3, 0], humidity: [98, 0] } }));
  const w = dailyWeather(maps, ['42121', '00000']);
  assert.deepEqual(w['42121'], { precip: 24, tMean: 2.3, tWet: 1.5, rh: 98 });
  assert.equal(w['00000'], undefined);
  const forecasts = [{ run: '2026-12-09T12:00:00.000Z', stations: { '42121': { name: 'Kusatsu', days: { '2026-12-10': [7.4, 14.8, 0, 1, 0.9] } } } }];
  const pc = phaseCheck(forecasts, { '2026-12-10': { '42121': 0 } }, { '2026-12-10': w });
  assert.equal(pc.wetDays, 1);
  assert.equal(pc.byWetTemp['1..2'].cmPerMm, 0);
  assert.equal(pc.rows[0].tempErr, -1.3, 'forecast 1.0 °C, observed mean 2.3 °C');
  assert.equal(pc.rows[0].wetTempErr, -0.6, 'forecast 0.9 °C while wet, observed 1.5 °C');
});

test('YouTube watch page: live, playable and embeddable', async () => {
  const { parseWatch } = await import('../scripts/webcams/check_youtube.mjs');
  assert.deepEqual(parseWatch('{"playabilityStatus":{"status":"OK","playableInEmbed":true},"isLiveNow":true}'), { live: true, status: 'OK', embed: true });
  assert.deepEqual(parseWatch('{"playabilityStatus":{"status":"OK","playableInEmbed":false}}'), { live: false, status: 'OK', embed: false });
  assert.equal(parseWatch('{"playabilityStatus":{"status":"ERROR"}}').status, 'ERROR');
});

test('resort report stamped later than it was collected takes the collection time', async () => {
  const { collectReports } = await import('../scripts/forecast/score.mjs');
  const now = Date.parse('2026-12-11T23:40:00Z');
  const got = collectReports({ resorts: { gh_dynaland: { status: 'ok', reported_at: '2026-12-12 19:00', fetched_at_jst: '2026-12-12T08:32:55+09:00', temperature_c: 5, snow_depth_cm: 60, source_name: '다이나랜드 공식' } } }, now);
  assert.equal(got['2026-12-12'].gh_dynaland.at, '2026-12-12 08:32');
  assert.equal(got['2026-12-12'].gh_dynaland.assumedTime, true);
});

test('resort factor: misses above freezing are rain against snow and do not set the factor', async () => {
  const { learnResorts } = await import('../scripts/forecast/score.mjs');
  const snow = [{ obs: 0, fc: 5, temp: 2.8 }, { obs: 0, fc: 4, temp: 0.5 }, { obs: 0, fc: 4, temp: 3.9 }];
  const r = learnResorts({ ng_madarao: { snow, temp: [] } }).ng_madarao;
  assert.equal(r.pfactor, 1);
  assert.equal(r.snowyPairs, 0);
  assert.equal(r.aboveFreezingDays, 3);
});

test('snow or rain line: all snow at wet bulb -0.5 °C, all rain at +1.0 °C', async () => {
  const { snowCm, SNOW_WB, RAIN_WB } = await import('../scripts/forecast/score.mjs');
  assert.deepEqual([SNOW_WB, RAIN_WB], [-0.5, 1.0]);
  assert.equal(snowCm(10, 1.5, 97), 0, 'rain at +1.5 °C');
  assert.ok(Math.abs(snowCm(10, -1, 97) - 10.5) < 0.01, 'snow at -1 °C, ratio 10.5');
  const half = snowCm(10, 0.5, 97);
  assert.ok(half > 4 && half < 7, `mixed at +0.5 °C, got ${half}`);
});

test('Hokkaido west cold outbreak: multiplier on cold hours, undone for scoring, learned from AMeDAS', async () => {
  const { regimeHours, rawEntry, learnRegime, inRegimeBox, REGIME } = await import('../scripts/forecast/score.mjs');
  assert.equal(inRegimeBox([43.0, 140.8]), true, 'Niseko');
  assert.equal(inRegimeBox([43.0, 144.4]), false, 'Kushiro side');
  const e = { p: [100, 100, 100], t: [-50, -50, -50], pl: { levels: [1000, 925, 850, 700], t: [[0, 0, 0], [0, 0, 0], [-150, -100, -130], [0, 0, 0]] } };
  assert.deepEqual(regimeHours(e), [1, 0, 1]);
  const pub = { ...e, regime: { name: REGIME.name, factor: 1.5 }, preg: [1, 0, 1], p: [150, 100, 150] };
  assert.deepEqual(rawEntry(pub).p, [100, 100, 100]);
  // too few cold station-days: the seed
  assert.equal(learnRegime([], {}, {}).factor, REGIME.seed);
  // 20 cold station-days at hill stations, observed 2.2 x the forecast: seed 2 + 0.2 * 20/35; coast stations ignored
  const points = { kiroro: [43.08, 140.98] };
  const stations = Object.fromEntries(Array.from({ length: 20 }, (_, k) => ['s' + k, { resort: 'kiroro', alt: 300, days: { '2026-12-12': [5, 4, -9, -6, -6, 12] } }]));
  stations.coast = { resort: 'kiroro', alt: 20, days: { '2026-12-12': [5, 4, -9, -6, -6, 12] } };
  const observed = { '2026-12-12': { ...Object.fromEntries(Object.keys(stations).map(k => [k, 11])), coast: 5 } };
  const r = learnRegime([{ run: '2026-12-11T12:00:00.000Z', stations }], observed, points);
  assert.equal(r.stationDays, 20); assert.equal(r.factor, 2.11); assert.equal(r.source, 'learned');
});

test('stuck thermometer and frozen depth are left out', async () => {
  const { stuckThermometer, learnResorts } = await import('../scripts/forecast/score.mjs');
  const flat = [4, 4, 4, 4].map((obs, i) => ({ obs, fc: [-3, 2, 5, -1][i] }));
  assert.equal(stuckThermometer(flat), true);
  assert.equal(stuckThermometer(flat.map((x, i) => ({ ...x, obs: x.fc + 0.5 }))), false);
  const snow = [0, 0, 0].map((obs, i) => ({ at: `2026-12-1${i} 08:00`, obs, fc: 5, kind: 'depth_rise', depth: 30 }));
  assert.equal(learnResorts({ b: { snow: snow.map(x => ({ ...x, depth: 0 })), temp: [] } }).b.depthFrozen, undefined);
  const out = learnResorts({ a: { snow, temp: [] } }).a;
  assert.equal(out.depthFrozen, 3);
  assert.equal(out.depthRise, undefined);
  assert.equal(out.pfactor, 1);
});

test('rawEntry undoes a temperature correction on the pressure levels too', async () => {
  const { rawEntry } = await import('../scripts/forecast/score.mjs');
  const pub = { t: [-50, -40], p: [10, 10], rh: [90, 90], tbias: 0.5, pl: { levels: [850], gh: [[1500, 1500]], t: [[-95, null]], r: [[90, 90]] } };
  const raw = rawEntry(pub);
  assert.deepEqual(raw.t, [-55, -45]);
  assert.deepEqual(raw.pl.t, [[-100, null]]);
});

test('wet cooling comes off precipitating hours and rawEntry puts it back', async () => {
  const { rawEntry, wetCoolingFrom } = await import('../scripts/forecast/score.mjs');
  const pub = { t: [-6, 4], p: [20, 0], rh: [95, 80], wetCool: 0.5, pwet: [1, 0], pl: { levels: [850], gh: [[1500, 1500]], t: [[-35, -30]], r: [[90, 90]] } };
  const raw = rawEntry(pub);
  assert.deepEqual(raw.t, [-1, 4]);
  assert.deepEqual(raw.pl.t, [[-30, -30]]);
  assert.equal(wetCoolingFrom({ rows: Array(10).fill({ wetTempErr: 1 }) }).value, 0.5);
  assert.equal(wetCoolingFrom({ rows: [{ wetTempErr: -2 }] }).value, 0);
});

test('MSM blend: half and half on MSM hours, ramp at its end, and rawEntry takes it back out', async () => {
  const { blendMsm, keepPast } = await import('../scripts/forecast/build.mjs');
  const { rawEntry } = await import('../scripts/forecast/score.mjs');
  const n = 40, e = { id: 'x', z: 500, start: '2026-12-14T10:00', t: Array(n).fill(-40), rh: Array(n).fill(90), p: Array(n).fill(100),
    pl: { levels: [850], gh: [Array(n).fill(1500)], t: [Array(n).fill(-100)], r: [Array(n).fill(80)], ws: [Array(n).fill(50)] } };
  const m = { z: 500, start: '2026-12-14T08:00', t: Array(30).fill(-20), rh: Array(30).fill(100), p: Array(30).fill(300),
    pl: { levels: [1000, 925, 850, 700], gh: [[], [], Array(30).fill(1520), []], t: [[], [], Array(30).fill(-60), []], r: [[], [], Array(30).fill(100), []] } };
  const b = blendMsm(e, m);
  assert.equal(b.p[0], 200); assert.equal(b.t[0], -30); assert.equal(b.pl.t[0][0], -80);
  assert.equal(b.msm.weight[27], 0.042); assert.equal(b.msm.weight[28], 0); // MSM ends at hour 27 of the entry
  const raw = rawEntry(b);
  assert.deepEqual(raw.p.slice(0, 3), [100, 100, 100]); assert.equal(raw.t[0], -40); assert.equal(raw.pl.t[0][0], -100);
  const joined = keepPast(b, { ...e, start: '2026-12-14T00:00', t: Array(n).fill(-40) });
  assert.equal(joined.msm.weight.length, joined.t.length);
  assert.equal(rawEntry(joined).p[joined.past], 100);
});
