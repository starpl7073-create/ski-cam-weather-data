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

async function check(id, fetchImpl) {
  try {
    const res = await fetchImpl(`https://www.youtube.com/watch?v=${id}&hl=en`, {
      headers: { 'user-agent': UA, 'accept-language': 'en', cookie: 'CONSENT=YES+1' }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return { id, ok: false, why: 'HTTP ' + res.status };
    const w = parseWatch(await res.text());
    return { id, ok: w.status === 'OK' && w.embed && w.live, ...w };
  } catch (error) { return { id, ok: false, why: String(error.message || error) }; }
}

export async function run({ fetchImpl = fetch, now = Date.now() } = {}) {
  const { resorts } = JSON.parse(await readFile(join(ROOT, 'data', 'jp_youtube_webcams.json'), 'utf8'));
  const out = {}, report = [];
  for (const [rid, cams] of Object.entries(resorts)) {
    for (const [vid, ko, en] of cams) {
      const r = await check(vid, fetchImpl);
      report.push({ resort: rid, ...r });
      if (r.ok) (out[rid] ??= []).push({ youtube: vid, ko, en });
      await new Promise(res => setTimeout(res, 400));
    }
  }
  const file = { updated: new Date(now).toISOString(), source: 'YouTube live streams of the resorts (checked: live and embeddable)', resorts: out };
  await mkdir(join(ROOT, 'webcams'), { recursive: true });
  // a run where YouTube answered nothing at all keeps the last good file
  if (!report.some(r => r.status)) { process.stdout.write('YouTube gave no answers; keeping the previous file\n'); return report; }
  await writeFile(join(ROOT, 'webcams', 'jp-youtube-live.json'), JSON.stringify(file, null, 1));
  process.stdout.write(`live: ${Object.values(out).flat().length}/${report.length} cameras, ${Object.keys(out).length} resorts\n`);
  for (const r of report.filter(r => !r.ok)) process.stdout.write(`  off: ${r.resort} ${r.id} ${r.why || `status=${r.status} live=${r.live} embed=${r.embed}`}\n`);
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) run().catch(e => { process.stderr.write(String(e?.stack || e) + '\n'); process.exit(1); });
