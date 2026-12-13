import test from 'node:test';
import assert from 'node:assert/strict';
import { toEntry, msmUrl, headToHead, stationHeadToHead } from '../scripts/forecast/msm.mjs';

test('an Open-Meteo MSM location becomes an entry like the ECMWF ones', () => {
  const lv = [1000, 925, 850, 700], n = 30;
  const hourly = { time: Array.from({ length: n }, (_, i) => `2026-12-13T${String(i % 24).padStart(2, '0')}:00`),
    temperature_2m: Array(n).fill(-1.25), relative_humidity_2m: Array(n).fill(95), precipitation: [...Array(n - 2).fill(0.42), null, null] };
  for (const l of lv) { hourly[`temperature_${l}hPa`] = Array(n).fill(-5.5); hourly[`relative_humidity_${l}hPa`] = Array(n).fill(90); hourly[`geopotential_height_${l}hPa`] = Array(n).fill(l === 850 ? 1450 : 800); }
  const e = toEntry('yongpyong', { elevation: 760, hourly });
  assert.equal(e.z, 760); assert.equal(e.t.length, n - 2); assert.equal(e.t[0], -12); assert.equal(e.p[0], 42);
  assert.equal(e.pl.t[2][0], -55); assert.equal(e.pl.gh[2][0], 1450);
  assert.match(msmUrl([['a', [37.6, 128.7]]]), /models=jma_msm/);
});

test('head to head counts the closer model', () => {
  const pE = { a: { snow: [{ at: '2026-12-13 08:00', obs: 10, fc: 3 }] } }, pM = { a: { snow: [{ at: '2026-12-13 08:00', obs: 10, fc: 8 }] } };
  const h = headToHead(pE, pM);
  assert.equal(h.reports.msmCloser, 1); assert.equal(h.reports.maeEcmwf, 7); assert.equal(h.reports.maeMsm, 2);
  const s = stationHeadToHead([{ run: '2026-12-12T00:00:00Z', stations: { s1: { days: { '2026-12-13': [2] } } } }],
    [{ run: '2026-12-12T03:00:00Z', stations: { s1: { days: { '2026-12-13': [6] } } } }], { '2026-12-13': { s1: 5 } });
  assert.equal(s.msmCloser, 1);
});

test('previous-day series becomes one run per day, issued before the day before', async () => {
  const { previousRuns } = await import('../scripts/forecast/msm.mjs');
  const time = [], n = 72;
  for (let i = 0; i < n; i++) time.push(new Date(Date.parse('2026-12-10T00:00:00Z') + i * 3600000).toISOString().slice(0, 13) + ':00');
  const series = { a: { z: 300, time, t: Array(n).fill(-20), rh: Array(n).fill(90), p: Array(n).fill(50) } };
  const runs = previousRuns(series, { s1: { resort: 'a', alt: 300, km: 1, name: 'S' } }, ['a']);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].run, '2026-12-09T14:00:00.000Z'); // Dec 9 23:00 JST
  assert.ok(runs[0].stations.s1.days['2026-12-11']);
  assert.equal(runs[0].resorts.a.t.length, 49);
});
