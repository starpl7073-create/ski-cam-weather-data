#!/usr/bin/env node
// Prints "yes" when ECMWF has a complete run newer than the one on the forecast branch, else "no".
// Cheap (two small requests), so the half-hourly snow-depth workflow can call it every time.
import { latestRun } from './ecmwf-factory.mjs';

const repo = process.env.GITHUB_REPOSITORY || 'starpl7073-create/ski-cam-weather-data';
try {
  const run = await latestRun({ resolution: '0p1' });
  const iso = new Date(Date.UTC(+run.date.slice(0, 4), +run.date.slice(4, 6) - 1, +run.date.slice(6, 8), run.hour)).toISOString();
  let published = null;
  try {
    const r = await fetch(`https://raw.githubusercontent.com/${repo}/forecast/index.json?t=${Date.now()}`);
    if (r.ok) published = (await r.json()).run;
  } catch {}
  process.stdout.write(published === iso ? 'no\n' : 'yes\n');
} catch (error) {
  process.stderr.write(String(error) + '\n');
  process.stdout.write('no\n');
}
