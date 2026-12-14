// Cloudflare's edge cache (free, no daily limit) in front of D1. The account's D1 daily limit is shared with
// another project and runs out most days, so nothing a visitor opens should depend on D1 answering:
// - remember(key, value, seconds): keep a copy at this edge location
// - recall(key): the copy, or null (also when the Cache API is unavailable)
const ORIGIN = 'https://snow-eye-cache.internal/';
const store = () => (typeof caches !== 'undefined' && caches.default) ? caches.default : null;
const url = key => ORIGIN + encodeURIComponent(key);

export async function remember(key, value, seconds) {
  const cache = store(); if (!cache) return;
  try {
    await cache.put(url(key), new Response(JSON.stringify(value), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + Math.max(60, Math.round(seconds)) }
    }));
  } catch {}
}
export async function recall(key) {
  const cache = store(); if (!cache) return null;
  try { const r = await cache.match(url(key)); return r ? await r.json() : null; } catch { return null; }
}

// D1 read with an edge copy: fresh copy for `fresh` seconds, D1 after that, and the last copy (up to a week)
// whenever D1 fails.
export async function readThrough(key, fresh, load) {
  const copy = await recall(key);
  if (copy && Date.now() - copy.at < fresh * 1000) return copy.value;
  try {
    const value = await load();
    await remember(key, { at: Date.now(), value }, 7 * 86400);
    return value;
  } catch (error) {
    if (copy) return copy.value;
    throw error;
  }
}
