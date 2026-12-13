// One-time copy of the old site's database rows (season dates, season notices, official webcams)
// from its public APIs into SQL for the new D1 database. Usage: node scripts/import-old-d1.mjs OUT.sql
// The old site hides the real links behind /api/catalog/... redirects (60 reads per 10 minutes per IP),
// so each link is resolved with redirect: 'manual' and the script waits out 429s.
import { writeFileSync } from 'node:fs';

const OLD = process.env.OLD_SITE || 'https://snow-eye-resorts.starpl7073.chatgpt.site';
const out = process.argv[2] || 'import.sql';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const q = v => v === null || v === undefined ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'";

async function json(path) {
  const r = await fetch(OLD + path, { headers: { 'User-Agent': 'snow-eye-migration' } });
  if (!r.ok) throw new Error(path + ' HTTP ' + r.status);
  return r.json();
}
async function resolve(path) {
  if (/^https?:\/\//i.test(path)) return path;
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetch(OLD + path, { redirect: 'manual', headers: { 'User-Agent': 'snow-eye-migration' } });
    if (r.status === 302 || r.status === 301) return r.headers.get('location');
    if (r.status === 429) {
      const wait = Number(r.headers.get('retry-after')) || 60;
      console.log('rate limited, waiting', wait, 's');
      await sleep((wait + 2) * 1000);
      continue;
    }
    if (r.status === 404) return null;
    await sleep(3000);
  }
  return null;
}

const seasons = await json('/api/resort-seasons');
const notices = await json('/api/resort-season-notices');
const webcams = await json('/api/resort-webcams');
console.log('rows: seasons', seasons.length, 'notices', notices.length, 'webcams', webcams.length);

const sql = [];
for (const s of seasons) {
  const source = await resolve(s.source);
  if (!source) { console.log('skip season', s.id); continue; }
  sql.push(`INSERT OR REPLACE INTO resort_season_dates VALUES (${q(s.id)}, ${q(s.season)}, ${q(s.openingDate)}, ${q(s.closingDate)}, ${q(s.openedDate)}, ${q(source)}, ${q(s.checkedAt)});`);
}
// The insert trigger above wrote fresh notices; replace them with the old history (same notice numbers).
sql.push('DELETE FROM resort_season_notices;');
for (const n of [...notices].reverse()) {
  const num = Number(String(n.source).match(/notice\/(\d+)$/)?.[1]);
  const source = await resolve(n.source);
  if (!source || !Number.isSafeInteger(num)) { console.log('skip notice', n.id); continue; }
  sql.push(`INSERT OR REPLACE INTO resort_season_notices (notice_id, resort_id, opening_date, closing_date, opened_date, source, checked_at) VALUES (${num}, ${q(n.id)}, ${q(n.openingDate)}, ${q(n.closingDate)}, ${q(n.openedDate)}, ${q(source)}, ${q(n.checkedAt)});`);
}
for (const w of webcams) {
  const url = await resolve(w.url);
  if (!url) { console.log('skip webcam', w.id); continue; }
  sql.push(`INSERT OR REPLACE INTO resort_official_webcams VALUES (${q(w.id)}, ${q(url)}, ${q(w.checkedAt)});`);
}
writeFileSync(out, sql.join('\n') + '\n');
console.log('wrote', sql.length, 'statements to', out);
