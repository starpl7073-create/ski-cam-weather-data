import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDaily, parsePrefecture, dayForecast, walk, score } from '../scripts/backtest/history.mjs';

test('JMA daily tables: clean values kept, marked values dropped', () => {
  const a = '<table class="data2_s"><tr class="mtx"><th>日</th></tr><tr class="mtx"><td><div>1</div></td><td>7.0</td><td>2.0</td><td>1.0</td><td>-3.2</td><td>-1.2</td><td>-5.3</td><td>83</td><td>57</td><td>1.3</td><td>3.0</td><td>西</td><td>7.3</td><td>西北西</td><td>西南西</td><td>1.1</td><td>12</td><td>40</td></tr>'
    + '<tr class="mtx"><td>2</td><td>0.5 )</td><td>0.5</td><td>0.5</td><td>-4.4</td><td>-2.1</td><td>-7.0</td><td>68</td><td>51</td><td>1.6</td><td>3.2</td><td>西</td><td>7.9</td><td>西</td><td>西</td><td>1.1</td><td>--</td><td>///</td></tr></table>';
  const r = parseDaily(a, 'a');
  assert.deepEqual(r[1], { p: 7, t: -3.2, snow: 12, depth: 40 });
  assert.deepEqual(r[2], { p: null, t: -4.4, snow: 0, depth: null });
  const pts = parsePrefecture("javascript:viewPoint('s','47433','倶知安','クツチヤン','42','54.0','140','45.4','176.1','1')");
  assert.equal(pts[0].block, '47433'); assert.equal(Math.round(pts[0].lat * 100), 4290);
});

test('walk forward learns only from earlier days', () => {
  const hours = {};
  for (let d = 1; d <= 3; d++) for (let h = 0; h <= 24; h++) hours[new Date(Date.parse(`2025-01-0${d}T00:00:00Z`) + h * 3600000).toISOString().slice(0, 13) + ':00'] = [0.5, -5, 90];
  const f = { z: 100, hours };
  assert.ok(dayForecast(f, '2025-01-01', 100).snow > 0);
  const st = { s: { lat: 37, lon: 139, alt: 100 } };
  const obs = { s: { days: { '2025-01-01': { snow: 20, p: 12, t: -5 }, '2025-01-02': { snow: 20, p: 12, t: -5 }, '2025-01-03': { snow: 20, p: 12, t: -5 } } } };
  const rows = walk(st, obs, { s: f }, { from: '2025-01-01', to: '2025-01-03' });
  assert.equal(rows[0].factor, 1);            // day 1 knows nothing
  assert.ok(rows[2].factor > rows[1].factor);  // more past, more learned
  assert.ok(score(rows, 'learned').mae < score(rows, 'raw').mae);
});

test('factory replay: corrections as the build applies them, learned from earlier days only', async () => {
  const { corrected, replayWalk } = await import('../scripts/backtest/replay.mjs');
  const n = 30, e = { z: 300, start: '2025-01-01T22:00', t: Array(n).fill(-50), rh: Array(n).fill(95), p: Array(n).fill(50),
    pl: { levels: [925, 850, 700], gh: [Array(n).fill(700), Array(n).fill(1400), Array(n).fill(2900)], t: [Array(n).fill(-80), Array(n).fill(-130), Array(n).fill(-200)], r: [Array(n).fill(90), Array(n).fill(90), Array(n).fill(90)] } };
  const c = corrected(e, { factor: 1.5, cold: 2, wc: 0.5, box: true });
  assert.equal(c.p[0], 100); assert.equal(c.t[0], -55); // cold hour: max(1.5, 2) = 2; wet: -0.5 °C
  const days = {}, obs = { s: { days: {} } };
  for (const D of ['2025-01-02', '2025-01-03', '2025-01-04']) {
    const start = new Date(Date.parse(D + 'T00:00:00Z') - 2 * 3600000).toISOString().slice(0, 13) + ':00';
    days[D] = { stations: { s: { ...e, start } } }; obs.s.days[D] = { snow: 40, p: 15, t: -5 };
  }
  const rows = replayWalk({ s: { lat: 37, lon: 139, alt: 300 } }, obs, days);
  assert.equal(rows.length, 3); assert.equal(rows[0].factor, 1); assert.ok(rows[2].factor > 1);
});

test('manned-station pages (single-quoted table class) parse', async () => {
  const { parseDaily } = await import('../scripts/backtest/history.mjs');
  const cells = ['<td><div class="a_print"><a href="x">1</a></div></td>', ...'1008.1|1011.5|3.5|2.0|1.0|-2.4|1.4|-4.6|77|48|2.1|6.6|北西|10.8|西北西|4.0|6|33|雪|晴'.split('|').map(v => `<td class="data_0_0">${v}</td>`)].join('');
  const html = `<table id='tablefix1' class='data2_s'><tr class="mtx"><th>日</th></tr><tr class="mtx" style="text-align:right;">${cells}</tr></table>`;
  const d = parseDaily(html, 's');
  assert.equal(d[1].snow, 6); assert.equal(d[1].depth, 33); assert.equal(d[1].p, 3.5); assert.equal(d[1].t, -2.4);
});
