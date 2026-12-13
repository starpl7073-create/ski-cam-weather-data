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
