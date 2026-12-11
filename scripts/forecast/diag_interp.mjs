#!/usr/bin/env node
// Diagnostic: 5-day precipitation at a few resorts, nearest grid point vs bilinear (4 points).
import { readFile } from 'node:fs/promises';
import { latestRun, collectPoints } from './ecmwf-factory.mjs';
const ids = (process.env.IDS || 'alpensia,yongpyong,phoenix,o2,high1,kiroro,hirafu,annupuri,happo,goryu').split(',');
const { points } = JSON.parse(await readFile(new URL('../../data/forecast_points.json', import.meta.url), 'utf8'));
const run = await latestRun();
const snap = v => Math.round(v * 10) / 10;
const pts = [...ids.map(id => points[id]), ...ids.map(id => [snap(points[id][0]), snap(points[id][1])])];
const { steps, series } = await collectPoints(pts, { ...run, maxStep: 120, concurrency: 8, log: () => {} });
const last = steps[steps.length - 1];
console.log('run', run.date, run.hour, 'precip to step', last, 'h (mm): bilinear | nearest node');
ids.forEach((id, k) => {
  const b = series[k], n = series[k + ids.length];
  console.log(id.padEnd(10), (b.steps[last].tp * 1000).toFixed(1).padStart(6), '|', (n.steps[last].tp * 1000).toFixed(1).padStart(6), '  z', b.z.toFixed(0), n.z.toFixed(0));
});
