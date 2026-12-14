import test from 'node:test';
import assert from 'node:assert/strict';
import { dailySnow, addEntry, emptyLedger, fold, totals, firstHour, oursBetween, publicSeason, FRESH_HOURS, PAST_RANK } from '../scripts/forecast/season.mjs';

const H = 3600000;
// a flat entry: 2 m air at z=1000, 1 mm/h; t in 0.1 °C
// `start` is a JST stamp, like the factory's entries
const entry = (startIso, n, t, past = 0) => ({ start: new Date(Date.parse(startIso.slice(0, 16) + ':00Z') + 9 * 3600000).toISOString().slice(0, 16), z: 1000, past,
  t: Array(n).fill(t), rh: Array(n).fill(95), p: Array(n).fill(100) });

function L2b() { const L = emptyLedger(Date.parse('2026-12-11T00:00:00Z')); addEntry(L, 'z', entry('2026-12-10T01:00', 30, -50), [1000, 1000, 1000], Date.parse('2026-12-10T00:00:00Z')); return L; }

test('season ledger: fresh hours win, past hours only fill gaps, folding keeps the total', () => {
  const now = Date.parse('2026-12-11T00:00:00Z');
  const L = emptyLedger(now);
  assert.equal(L.season, '2026-27');
  assert.equal(L.start, '2026-08-31T15:00:00.000Z');
  // run 12-10 00z: 30 h, hours 1..30 after the run, -5 °C -> snow
  const run1 = Date.parse('2026-12-10T00:00:00Z');
  const n1 = addEntry(L, 'x', entry('2026-12-10T01:00', 30, -50), [1500, 1000, 500], run1);
  assert.equal(n1, FRESH_HOURS, 'only the first 12 h of a run count');
  // run 12-10 12z joined with 6 past hours (from the older run) at +5 °C (rain), then its own hours at -5 °C
  const run2 = Date.parse('2026-12-10T12:00:00Z');
  const e2 = entry('2026-12-10T07:00', 30, -50, 6);
  for (let i = 0; i < 6; i++) e2.t[i] = 50;
  addEntry(L, 'x', e2, [1500, 1000, 500], run2);
  const h = L.resorts.x.hours;
  assert.ok(h['2026-12-10T07'][1] > 1, 'a fresh (lead 7) hour is not replaced by a past hour');
  assert.equal(h['2026-12-10T07'][3], 7);
  assert.equal(h['2026-12-10T13'][3], 1, 'the new run takes its own first hours');
  assert.equal(Object.keys(h).length, 24);
  const before = totals(L).x.ours;
  fold(L, Date.parse('2026-12-20T00:00:00Z'));
  assert.equal(Object.keys(L.resorts.x.hours).length, 0);
  assert.deepEqual(totals(L).x.ours, before);
  const pub = publicSeason(L2b(), Date.parse('2026-12-10T05:30:00Z'));
  assert.equal(pub.through, '2026-12-10T05:00:00.000Z');
  assert.equal(pub.resorts.z.next.length, 7, 'hours 06..12 still ahead');
  assert.equal(pub.nextFrom, '2026-12-10T06:00:00.000Z');
  assert.equal(new Date(firstHour(L)).toISOString(), '2026-12-09T15:00:00.000Z', 'folded: the start of that JST day');
  assert.ok(publicSeason(L).resorts.x.ours[0] > 0);
  // a past hour fills a gap nobody covered
  const L2 = emptyLedger(now);
  addEntry(L2, 'y', entry('2026-12-10T07:00', 30, -50, 6), [1000, 1000, 1000], run2);
  assert.equal(L2.resorts.y.hours['2026-12-10T07'][3], PAST_RANK);
  assert.deepEqual(oursBetween(L2, 'y', Date.parse('2026-12-10T06:00:00Z'), Date.parse('2026-12-10T08:00:00Z')).length, 3);
});

test('daily snow from today: past hours of today count, a partly covered day at the end is left out', () => {
  // JST: 2026-12-11 00:00 .. 2026-12-13 05:00 (54 h), now 12-11 10:30 JST
  const e = entry('2026-12-10T15:00', 54, -50, 10);
  const d = dailySnow(e, [1000, 1000, 1000], Date.parse('2026-12-11T01:30:00Z'));
  assert.equal(d.start, '2026-12-11');
  assert.equal(d.days.length, 2, '12-11 and 12-12 whole; 12-13 has 5 h');
  assert.ok(Math.abs(d.days[0][0] - d.days[1][0]) < 0.01);
});

test('early season replay: the unbroken tail of runs before the ledger, Open-Meteo before it', async () => {
  const { loadEarly, totals, emptyLedger, publicSeason } = await import('../scripts/forecast/season.mjs');
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const L = emptyLedger(Date.UTC(2026, 8, 20));
  L.resorts.x = { days: { '2026-09-20': [1, 1, 1] }, hours: {} }; // ledger starts 09-20 00:00 JST = 09-19 15Z
  const dir = await mkdtemp(join(tmpdir(), 'early-'));
  const r = v => ({ x: v });
  // an isolated early run (09-05) and an unbroken tail 09-17 12Z .. 09-19 12Z with one run missing (09-18 12Z)
  await writeFile(join(dir, 'a.json'), JSON.stringify({ before: '2026-09-20', runs: ['2026090500', '2026091712', '2026091800'],
    byRun: { '2026090500': r([50, 50, 50]), '2026091712': r([2, 1, 0]), '2026091800': r([1, 1, 1]) } }));
  await writeFile(join(dir, 'b.json'), JSON.stringify({ before: '2026-09-20', runs: ['2026091900', '2026091912'],
    byRun: { '2026091900': r([3, 2, 1]), '2026091912': r([1, 0, 0]) } }));
  assert.equal(await loadEarly(L, dir), null); // not verified yet
  L.early = await loadEarly(L, dir, { gate: false });
  assert.equal(L.early.from, '2026-09-17T12:00:00.000Z');
  assert.deepEqual(L.early.missing, ['2026091812']);
  assert.deepEqual(L.early.cm.x, [7, 4, 2]);
  // Open-Meteo not yet aligned with the replay: the old single number stays
  L.before = { to: L.early.to, cm: { x: 9 } };
  assert.equal(totals(L).x.before, 9);
  // aligned: replay per height + Open-Meteo for the months before it
  L.before = { to: L.early.from, cm: { x: 5 } };
  assert.deepEqual(totals(L).x.before, [12, 9, 7]);
  assert.equal(publicSeason(L, Date.UTC(2026, 8, 21)).before.heights, true);
});
