// Resort operation notices shown in the site's "업데이트" list (archivedSeasonNotices in dist/client/index.html).
// The daily notice task uses this instead of editing the page by hand.
//   node scripts/notice.mjs ids                 resorts that already have notices, with their latest date
//   node scripts/notice.mjs last <resortId>     the latest notice line of one resort
//   node scripts/notice.mjs add '<json>'        append one notice (season dates copied from the latest line when left out)
//   node scripts/notice.mjs check               every inline script of the page still parses; server notice list synced
//   node scripts/notice.mjs batch <n>           the resorts of morning batch n (scripts/notice-watch.json)
//   node scripts/notice.mjs setpage <id> <url>  remember a resort's official notice page (found by search)
//   node scripts/notice.mjs setsocial <id> <url> remember a resort's official Instagram / Facebook / X / LINE page
//   node scripts/notice.mjs needsocial <id> '<why>'  the official site could not be read today: queue it for the
//                                                SNS check (done in the owner's signed-in Chrome; cloud runs can't log in)
//   node scripts/notice.mjs socialqueue         the queue (scripts/notice-social-queue.json) + every Korean resort
//   node scripts/notice.mjs socialdone <id>     take a resort off the queue after its SNS was checked
//   node scripts/notice.mjs newposts <id>       browser script that returns only Instagram posts not read yet
//   node scripts/notice.mjs seen <acct> <codes> record post codes as read (scripts/notice-social-seen.json)
// A notice: {"id","noticeLabel","source","checkedAt"} (+ optional season, openingDate, closingDate, openedDate).
// noticeLabel: Korean, short, " · " between parts, starting with the date it is about (e.g. "12/14 ...").
import { readFileSync, writeFileSync } from 'node:fs';
import { syncServer as syncServerStrict } from './notice-server.mjs';
// The deploy also syncs the server list, so a checkout without dist/server (scheduled tasks) is fine.
const syncServer = () => { try { return syncServerStrict(); } catch (error) { console.log('server notice list not synced here (' + error.message.split('\n')[0] + '); the deploy syncs it'); return { changed: false }; } };

const FILE = new URL('../dist/client/index.html', import.meta.url).pathname;
const html = () => readFileSync(FILE, 'utf8');
const START = 'const archivedSeasonNotices=[';

function block(s) {
  const i = s.indexOf(START);
  if (i < 0) throw new Error('archivedSeasonNotices not found');
  const j = s.indexOf('\n];', i);
  return { i, j, text: s.slice(i, j) };
}
function linesOf(text, id) {
  const re = new RegExp(`(?:"id"|\\bid):\\s*["']${id}["']`);
  return text.split('\n').filter(l => re.test(l));
}
function field(line, name) {
  const m = line.match(new RegExp(`(?:"${name}"|\\b${name}):\\s*(?:"([^"]*)"|'([^']*)'|null)`));
  return m ? (m[1] ?? m[2] ?? null) : undefined;
}
function resortIds(s) {
  const m = s.match(/const resorts=(\[[\s\S]*?\]);\n/);
  return new Set(JSON.parse(m[1]).map(r => r.id));
}
function checkScripts(s) {
  const bad = [];
  for (const m of s.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)) {
    try { new Function(m[1]); } catch (e) { bad.push(e.message); }
  }
  return bad;
}

const [cmd, arg] = process.argv.slice(2);
const s = html();
const { j, text } = block(s);
if (cmd === 'ids') {
  const latest = {};
  for (const l of text.split('\n')) {
    const id = field(l, 'id'); if (!id) continue;
    const c = field(l, 'checkedAt') || '';
    if (!latest[id] || c > latest[id]) latest[id] = c;
  }
  console.log(Object.entries(latest).sort((a, b) => (b[1] > a[1] ? 1 : -1)).map(([id, c]) => `${id} ${c}`).join('\n'));
} else if (cmd === 'last') {
  const l = linesOf(text, arg);
  console.log(l.length ? l[l.length - 1].trim() : '(no notice yet)');
} else if (cmd === 'add') {
  const n = JSON.parse(arg);
  const ids = resortIds(s);
  if (!ids.has(n.id)) throw new Error('unknown resort id ' + n.id);
  if (typeof n.noticeLabel !== 'string' || n.noticeLabel.length < 6 || n.noticeLabel.length > 120 || /[<>`]/.test(n.noticeLabel)) throw new Error('noticeLabel: 6-120 chars, no < > `');
  if (!/^https:\/\/[^\s"'<>]+$/.test(n.source || '')) throw new Error('source must be an https link to the official notice');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(n.checkedAt || '')) throw new Error('checkedAt YYYY-MM-DD');
  const dup = linesOf(text, n.id).some(l => field(l, 'source') === n.source && field(l, 'noticeLabel') === n.noticeLabel);
  if (dup) { console.log('already there'); process.exit(0); }
  const prev = linesOf(text, n.id).pop();
  const out = { id: n.id };
  for (const k of ['season', 'openingDate', 'openedDate', 'closingDate']) {
    const v = n[k] !== undefined ? n[k] : prev ? field(prev, k) : undefined;
    if (v !== undefined) out[k] = v;
  }
  out.season = out.season || '2026';
  // A notice that says the resort is running, from a day on or after its announced opening, means it has opened.
  // Morning runs often forgot openedDate, so the card kept saying "공지된 개장일" for open resorts (Dec 20).
  if (!out.openedDate && out.openingDate && n.checkedAt && out.openingDate <= n.checkedAt
      && /영업 중|운영 중|운행 중|오픈 결정|영업 개시|운행 개시|정상 영업|정상 운영|OPEN/.test(n.noticeLabel || '')
      && !/연기|보류|중지|휴장|휴업|휴지|미정|예정/.test(n.noticeLabel || '')) {
    out.openedDate = out.openingDate;
    console.log('openedDate set to ' + out.openingDate + ' (notice says it is running)');
  }
  for (const k of ['openingDate', 'openedDate', 'closingDate']) if (out[k] != null && !/^\d{4}-\d{2}-\d{2}$/.test(out[k])) throw new Error(k + ' YYYY-MM-DD');
  Object.assign(out, { source: n.source, noticeLabel: n.noticeLabel, checkedAt: n.checkedAt });
  const next = s.slice(0, j) + '\n  ' + JSON.stringify(out) + ',' + s.slice(j);
  const bad = checkScripts(next);
  if (bad.length) throw new Error('page would break: ' + bad[0]);
  writeFileSync(FILE, next);
  syncServer(); // the 업데이트 list is served from dist/server/index.js
  console.log('added ' + JSON.stringify(out));
} else if (cmd === 'check') {
  const bad = checkScripts(s);
  const sv = syncServer();
  if (sv.changed) console.log('server notice list was behind the page; synced (' + sv.rows + ' rows)');
  console.log(bad.length ? 'BROKEN: ' + bad.join(' | ') : 'ok');
  process.exit(bad.length ? 1 : 0);
} else if (cmd === 'batch') {
  const w = JSON.parse(readFileSync(new URL('./notice-watch.json', import.meta.url), 'utf8'));
  for (const r of w.resorts.filter(r => String(r.batch) === String(arg))) console.log(`${r.id}\t${r.name}\t${r.page || '(official page unknown)'}${(r.social || []).length ? '\tSNS ' + r.social.join(' ') : ''}`);
} else if (cmd === 'setsocial') {
  const url = process.argv[4];
  if (!/^https:\/\/(www\.|m\.|ja-jp\.|ko-kr\.)?(instagram\.com|facebook\.com|x\.com|twitter\.com|line\.me|page\.line\.me)\/[^\s"'<>]+$/.test(url || '')) throw new Error('an https Instagram / Facebook / X / LINE page is needed');
  const f = new URL('./notice-watch.json', import.meta.url);
  const w = JSON.parse(readFileSync(f, 'utf8'));
  const r = w.resorts.find(x => x.id === arg); if (!r) throw new Error('unknown id ' + arg);
  const clean = url.split('?')[0].replace(/\/$/, '');
  r.social = [...new Set([...(r.social || []), clean])];
  writeFileSync(f, JSON.stringify(w, null, 1)); console.log('SNS of ' + arg + ' = ' + r.social.join(' '));
} else if (['needsocial', 'socialqueue', 'socialdone'].includes(cmd)) {
  const qf = new URL('./notice-social-queue.json', import.meta.url);
  let q = []; try { q = JSON.parse(readFileSync(qf, 'utf8')); } catch {}
  const w = JSON.parse(readFileSync(new URL('./notice-watch.json', import.meta.url), 'utf8'));
  const byId = Object.fromEntries(w.resorts.map(r => [r.id, r]));
  if (cmd === 'needsocial') {
    if (!byId[arg]) throw new Error('unknown id ' + arg);
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    q = q.filter(x => x.id !== arg).concat([{ id: arg, since: today, why: String(process.argv[4] || '').slice(0, 120) }]);
    writeFileSync(qf, JSON.stringify(q, null, 1)); console.log('queued for SNS: ' + arg);
  } else if (cmd === 'socialdone') {
    q = q.filter(x => x.id !== arg); writeFileSync(qf, JSON.stringify(q, null, 1)); console.log('done: ' + arg);
  } else {
    const ids = [...new Set([...q.map(x => x.id), ...w.resorts.filter(r => r.country === 'kr').map(r => r.id)])];
    for (const id of ids) { const r = byId[id] || {}; const x = q.find(y => y.id === id);
      console.log(`${id}\t${r.name || ''}\t${(r.social || []).join(' ') || '(SNS unknown)'}\t${r.page || ''}${x ? '\tqueued ' + x.since + ' ' + x.why : '\t(korea: every day)'}`); }
  }
} else if (['newposts', 'seen'].includes(cmd)) {
  // New-posts-only SNS check (Dec 20). notice-social-seen.json keeps, per Instagram/Facebook account, the post codes
  // already read. `newposts <id>` prints the browser script for that resort's account(s) with the seen list baked in:
  // run it on the account's profile page (javascript_tool) and it returns only posts not seen yet, with date and caption.
  // `seen <account> <code...>` records codes after reading (also call it with the codes the script listed as old).
  const sf = new URL('./notice-social-seen.json', import.meta.url);
  let seen = {}; try { seen = JSON.parse(readFileSync(sf, 'utf8')); } catch {}
  if (cmd === 'seen') {
    const acct = String(arg || '').replace(/^@/, '').toLowerCase(), codes = process.argv.slice(4).map(c => c.replace(/^.*\/(p|reel)\//, '').replace(/\/$/, ''));
    if (!/^[a-z0-9_.]+$/.test(acct) || !codes.length) throw new Error('seen <account> <code...>');
    seen[acct] = [...new Set([...codes, ...(seen[acct] || [])])].slice(0, 60);
    writeFileSync(sf, JSON.stringify(seen, null, 1)); console.log(acct + ': ' + seen[acct].length + ' seen');
  } else {
    const w = JSON.parse(readFileSync(new URL('./notice-watch.json', import.meta.url), 'utf8'));
    const r = w.resorts.find(x => x.id === arg); if (!r) throw new Error('unknown id ' + arg);
    for (const u of (r.social || []).filter(u => /instagram\.com\//.test(u))) {
      const acct = u.replace(/^.*instagram\.com\//, '').split('/')[0].toLowerCase();
      console.log('# ' + arg + ' @' + acct + '  open https://www.instagram.com/' + acct + '/ then run:');
      console.log(`const SEEN=${JSON.stringify(seen[acct] || [])};await new Promise(r=>setTimeout(r,3500));` +
        `const all=[...new Set([...document.querySelectorAll('a[href*="/p/"],a[href*="/reel/"]')].map(a=>a.getAttribute('href')))].filter(h=>h.toLowerCase().startsWith('/${acct}/')).slice(0,9);` +
        `const codes=all.map(h=>h.split('/')[3]);const fresh=all.filter((h,i)=>!SEEN.includes(codes[i]));const out=[];` +
        `for(const c of fresh){const t=new DOMParser().parseFromString(await (await fetch(c,{credentials:'include'})).text(),'text/html').querySelector('meta[property="og:description"]')?.content||'';` +
        `const m=t.match(/ - ([A-Za-z]+ \\d+, \\d{4}): "([\\s\\S]*)/);out.push({url:'https://www.instagram.com'+c,date:m?m[1]:'?',text:(m?m[2]:t).slice(0,900)})}` +
        `({account:'${acct}',checked:codes,new:out,login:!!document.querySelector('input[name="password"]')})`);
    }
  }
} else if (cmd === 'setpage') {
  const url = process.argv[4];
  if (!/^https:\/\/[^\s"'<>]+$/.test(url || '')) throw new Error('https url needed');
  const f = new URL('./notice-watch.json', import.meta.url);
  const w = JSON.parse(readFileSync(f, 'utf8'));
  const r = w.resorts.find(x => x.id === arg); if (!r) throw new Error('unknown id ' + arg);
  r.page = url; writeFileSync(f, JSON.stringify(w, null, 1)); console.log('page of ' + arg + ' = ' + url);
} else {
  console.log('ids | last <id> | add <json> | check | batch <n> | setpage <id> <url> | setsocial <id> <url> | needsocial <id> <why> | socialqueue | socialdone <id> | newposts <id> | seen <account> <code...>');
}
