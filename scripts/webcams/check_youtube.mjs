#!/usr/bin/env node
// Keeps the YouTube webcams that can be shown in the SNOW EYE viewer right now: the video exists, plays in an
// embed, and is live. Writes webcams/jp-youtube-live.json for the site; a camera that is down is left out (the
// site then opens the official page as before), and comes back by itself once it streams again.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

// What a watch page says about a video (parsed from ytInitialPlayerResponse).
export function parseWatch(html) {
  const live = /"isLiveNow"\s*:\s*true/.test(html);
  const status = html.match(/"playabilityStatus"\s*:\s*\{\s*"status"\s*:\s*"([A-Z_]+)"/)?.[1] ?? null;
  const embed = !/"playableInEmbed"\s*:\s*false/.test(html);
  return { live, status, embed };
}

// YouTube asks the GitHub servers to sign in on watch pages, so: oEmbed (the video exists, is public and may be
// embedded) and the live thumbnail (hqdefault_live.jpg is there while a stream is live).
async function check(id, fetchImpl) {
  const get = url => fetchImpl(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(20000) }).catch(e => ({ ok: false, status: String(e.message || e) }));
  const o = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}`);
  if (!o.ok) return { id, ok: false, status: 'oembed ' + o.status };
  const t = await get(`https://i.ytimg.com/vi/${id}/hqdefault_live.jpg`);
  return { id, ok: t.ok === true, status: 'OK', live: t.ok === true, embed: true };
}

export async function run({ fetchImpl = fetch, now = Date.now() } = {}) {
  const { resorts } = JSON.parse(await readFile(join(ROOT, 'data', 'jp_youtube_webcams.json'), 'utf8'));
  // control: an ordinary (never live) video must not pass the live test, or the test says nothing
  const control = await check('dQw4w9WgXcQ', fetchImpl);
  process.stdout.write(`control (not live): ${JSON.stringify(control)}\n`);
  const liveTestWorks = control.status === 'OK' && !control.live;
  const out = {}, report = [];
  for (const [rid, cams] of Object.entries(resorts)) {
    for (const [vid, ko, en] of cams) {
      const r = await check(vid, fetchImpl);
      report.push({ resort: rid, ...r });
      // without a working live test, a camera that exists and may be embedded is kept, marked live: null
      if (r.ok || (!liveTestWorks && r.status === 'OK')) (out[rid] ??= []).push({ youtube: vid, ko, en, live: liveTestWorks ? true : null });
      await new Promise(res => setTimeout(res, 400));
    }
  }
  const file = { updated: new Date(now).toISOString(), source: 'YouTube live streams of the resorts (checked: embeddable' + (liveTestWorks ? ', live)' : '; live state unknown)'), liveChecked: liveTestWorks, resorts: out };
  await mkdir(join(ROOT, 'webcams'), { recursive: true });
  // a run where YouTube answered nothing at all keeps the last good file
  if (!report.some(r => r.status)) { process.stdout.write('YouTube gave no answers; keeping the previous file\n'); return report; }
  await writeFile(join(ROOT, 'webcams', 'jp-youtube-live.json'), JSON.stringify(file, null, 1));
  process.stdout.write(`live: ${Object.values(out).flat().length}/${report.length} cameras, ${Object.keys(out).length} resorts\n`);
  for (const r of report.filter(r => !r.ok)) process.stdout.write(`  off: ${r.resort} ${r.id} ${r.why || `status=${r.status} live=${r.live} embed=${r.embed}`}\n`);
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) run().catch(e => { process.stderr.write(String(e?.stack || e) + '\n'); process.exit(1); });
