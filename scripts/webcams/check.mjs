// Checks every webcam the site shows (webcams/inventory.json + the site's database list) and writes
// webcams/check.json: per camera ok / problem with the reason. Run in Actions (the internet is reachable there).
//   node scripts/webcams/check.mjs
import { readFile, writeFile } from 'node:fs/promises';
const ROOT = new URL('../../', import.meta.url).pathname;
const SITE = process.env.SITE || 'https://snow-eye.pages.dev';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const inv = JSON.parse(await readFile(ROOT + 'webcams/inventory.json', 'utf8'));
const items = [...inv.items];
for (const [id, c] of Object.entries(inv.cameraResorts || {})) {
  if (c.official && !items.some(i => i.id === id && i.url === c.official)) items.push({ id, name: c.ko, kind: 'link', url: c.official, label: 'camera-resorts' });
}

async function get(url, opts = {}) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: opts.redirect || 'follow', headers: { 'User-Agent': UA, 'Accept-Language': 'ko,ja;q=0.8,en;q=0.6' }, signal: AbortSignal.timeout(opts.timeout || 20000) });
    const body = opts.body === false ? null : Buffer.from(await r.arrayBuffer());
    return { status: r.status, url: r.url, type: r.headers.get('content-type') || '', modified: r.headers.get('last-modified'), location: r.headers.get('location'), body, ms: Date.now() - t0 };
  } catch (e) { return { status: 0, error: String(e.cause?.code || e.name || e.message), ms: Date.now() - t0 }; }
}
// The site's catalog links hide the real address: resolve them on the site (rate limited per IP).
async function resolve(path) {
  for (let k = 0; k < 6; k++) {
    const r = await get(SITE + path, { redirect: 'manual', body: false });
    if (r.status >= 300 && r.status < 400 && r.location) return r.location;
    if (r.status === 429) { await sleep(65000); continue; }
    return null;
  }
  return null;
}
// YouTube asks GitHub's servers to sign in on watch pages: oEmbed says the video exists and may be embedded,
// the live thumbnail (hqdefault_live.jpg) exists only while a stream is live (same as check_youtube.mjs).
async function checkYoutube(idOrUrl) {
  const id = /^[A-Za-z0-9_-]{11}$/.test(idOrUrl) ? idOrUrl : (idOrUrl.match(/(?:embed\/|v=|youtu\.be\/)([A-Za-z0-9_-]{11})/) || [])[1];
  if (!id) return { ok: true, why: 'youtube page (no single video)', warn: true };
  const o = await get('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
  if (o.status !== 200) return { ok: false, why: `video unavailable or not embeddable (oembed ${o.status || o.error})`, video: id };
  let title = ''; try { title = JSON.parse(o.body.toString('utf8')).title.slice(0, 60); } catch {}
  const t = await get(`https://i.ytimg.com/vi/${id}/hqdefault_live.jpg`, { body: false });
  if (t.status === 200) return { ok: true, why: 'live now', video: id, title };
  return { ok: false, why: 'not live now (stream offline or a plain video)', video: id, title };
}
async function checkStream(path) {
  const url = path.startsWith('/') ? await resolve(path) : path;
  if (!url) return { ok: false, why: 'site link did not resolve' };
  const host = new URL(url).host;
  const m = await get(url);
  const text = m.body ? m.body.toString('utf8') : '';
  if (m.status !== 200 || !text.includes('#EXTM3U')) return { ok: false, why: `playlist ${m.status || m.error}`, host };
  let media = text, mediaUrl = url;
  const variant = text.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#'));
  if (/#EXT-X-STREAM-INF/.test(text) && variant) {
    mediaUrl = new URL(variant, url).href;
    const v = await get(mediaUrl); media = v.body ? v.body.toString('utf8') : '';
    if (v.status !== 200) return { ok: false, why: `variant ${v.status || v.error}`, host };
  }
  const seg = media.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (!seg.length) return { ok: false, why: 'playlist has no segments', host };
  if (/#EXT-X-ENDLIST/.test(media)) return { ok: false, why: 'stream ended (ENDLIST)', host };
  const s = await get(new URL(seg[seg.length - 1], mediaUrl).href, { body: false });
  return { ok: s.status === 200, why: s.status === 200 ? 'live stream, newest segment loads' : `segment ${s.status || s.error}`, host };
}
async function checkImage(url) {
  const r = await get(url);
  if (r.status !== 200) return { ok: false, why: `HTTP ${r.status || r.error}` };
  if (!/image\//.test(r.type) || (r.body?.length || 0) < 2000) return { ok: false, why: `not a picture (${r.type || 'no type'}, ${r.body?.length || 0} B)` };
  const age = r.modified ? (Date.now() - Date.parse(r.modified)) / 3600000 : null;
  if (age !== null && age > 24) return { ok: false, why: `picture not updated for ${Math.round(age)} h`, modified: r.modified };
  return { ok: true, why: age === null ? 'picture ok (no date)' : `picture ok, ${age < 1 ? Math.round(age * 60) + ' min' : Math.round(age) + ' h'} old` };
}
async function checkPage(url) {
  if (/youtube\.com|youtu\.be/.test(url)) return checkYoutube(url);
  const r = await get(url);
  if (r.status === 0) return { ok: false, why: `no answer (${r.error})` };
  if (r.status >= 400) return { ok: false, why: `HTTP ${r.status}`, final: r.url };
  if (/image\//.test(r.type)) return checkImage(url);
  // an embed that forwards to a YouTube player (camstreamer): check that video is live
  if (/youtube\.com\/embed\//.test(r.url)) { const y = await checkYoutube(r.url); return { ...y, why: 'forwards to YouTube: ' + y.why }; }
  // a camera page that shows a picture (skiday.app and others): the newest .jpg on it must be fresh
  const html = r.body ? r.body.toString('utf8') : '';
  const pic = (html.match(/https?:\/\/[^"'\s)]+?\.(?:jpe?g|webp)(?:\?[^"'\s)]*)?/i) || [])[0];
  if (/skiday\.app/.test(url)) {
    // skiday draws the picture by script (checked in a browser on Dec 14); here only the page itself
    if (!pic) return { ok: true, why: 'skiday page reachable (picture not checkable here)', warn: true };
    const im = await checkImage(pic.replace(/&amp;/g, '&'));
    return { ...im, why: 'skiday camera: ' + im.why, picture: pic };
  }
  const moved = r.url && r.url.replace(/\/$/, '') !== url.replace(/\/$/, '');
  return { ok: true, why: `page ${r.status}${moved ? ' (moved to ' + r.url.slice(0, 90) + ')' : ''}`, moved: moved || undefined };
}

// Official webcam pages kept in the site's database
try {
  const list = JSON.parse((await get(SITE + '/api/resort-webcams')).body.toString('utf8'));
  for (const w of list) {
    const url = await resolve(w.url);
    if (url && !items.some(i => i.id === w.id && i.url === url)) items.push({ id: w.id, name: w.id, kind: 'link', url, label: 'site database' });
  }
} catch (e) { console.log('site database list failed:', e.message); }

const results = [];
let next = 0;
async function worker() {
  while (next < items.length) {
    const it = items[next++];
    const r = it.kind === 'youtube' ? await checkYoutube(it.url) : it.kind === 'stream' ? await checkStream(it.url)
      : it.kind === 'image' ? await checkImage(it.url) : await checkPage(it.url);
    results.push({ ...it, ...r });
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
results.sort((a, b) => (a.ok - b.ok) || a.id.localeCompare(b.id));
const bad = results.filter(r => !r.ok);
await writeFile(ROOT + 'webcams/check.json', JSON.stringify({ checked: new Date().toISOString(), total: results.length, problems: bad.length, results }, null, 1));
console.log(`checked ${results.length} cameras of ${new Set(results.map(r => r.id)).size} resorts: ${bad.length} problems`);
for (const r of bad) console.log(`PROBLEM ${r.id} [${r.kind}] ${r.label || ''} ${String(r.url).slice(0, 90)} -> ${r.why}`);
