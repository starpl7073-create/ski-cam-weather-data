// The site's "업데이트" list is served by the worker (/api/catalog/archive) from the notice list built into
// dist/server/index.js, not read from the page. This copies the page's archivedSeasonNotices there:
// newest checkedAt first (same order the old build used), sources behind /api/catalog/link/<sha256 24>.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const PAGE = new URL('../dist/client/index.html', import.meta.url).pathname;
const SERVER = new URL('../dist/server/index.js', import.meta.url).pathname;
const IMPORT = 'import { createSnowAlertWorker } from "./snow-alert-worker.mjs";\n';

export function pageNotices(s = readFileSync(PAGE, 'utf8')) {
  const st = s.indexOf('const archivedSeasonNotices=[');
  const en = s.indexOf('\n];', st);
  const pre = s.slice(s.indexOf('const nisekoOperationIds'), st);
  return new Function('var resortOperationPages={};' + pre.replace(/\bconst /g, 'var ') + ';return ' + s.slice(st + 'const archivedSeasonNotices='.length, en + 3))();
}

function readServer() {
  const text = readFileSync(SERVER, 'utf8');
  if (!text.startsWith(IMPORT + 'export default createSnowAlertWorker(')) throw new Error('unexpected dist/server/index.js shape');
  const args = new Function('const createSnowAlertWorker=(...a)=>a;return ' + text.slice(IMPORT.length + 'export default '.length))();
  return { text, args };
}
const write = args => IMPORT + 'export default createSnowAlertWorker(' + args.map(a => JSON.stringify(a)).join(',') + ');\n';

export function syncServer() {
  const { text, args } = readServer();
  if (write(args).trimEnd() !== text.trimEnd()) throw new Error('dist/server/index.js would not round-trip; not touching it');
  const [resorts, coords, targets] = args;
  const rows = pageNotices().map((row, i) => [row, i])
    .sort((p, q) => (q[0].checkedAt || '').localeCompare(p[0].checkedAt || '') || p[1] - q[1])
    .map(([row]) => {
      const out = { ...row };
      if (/^https?:\/\//.test(row.source || '')) {
        const link = '/api/catalog/link/' + createHash('sha256').update(row.source).digest('hex').slice(0, 24);
        targets[link] = row.source;
        out.source = link;
      }
      return out;
    });
  const next = write([resorts, coords, targets, rows]);
  if (next.trimEnd() === text.trimEnd()) return { changed: false, rows: rows.length };
  writeFileSync(SERVER, next);
  return { changed: true, rows: rows.length };
}

if (import.meta.url === 'file://' + process.argv[1]) console.log(JSON.stringify(syncServer()));
