import { hourMs, requestSnowfallTotals, seasonSnowResult, seasonWindow, stamp } from './season-snow-data.mjs';

async function loadTotals(resorts, from, through, cacheKey, ttl) {
  if (from > through) return resorts.map(() => 0);
  const cache = globalThis.caches?.default;
  const cached = await cache?.match(cacheKey).catch(() => null);
  if (cached) return cached.json();

  const totals = await requestSnowfallTotals(resorts, from, through);
  if (cache) {
    const cacheSeconds = totals.includes(null) ? 120 : ttl;
    await cache.put(cacheKey, Response.json(totals, {
      headers: { 'Cache-Control': 'public, max-age=' + cacheSeconds }
    })).catch(() => {});
  }
  return totals;
}

export async function fetchSeasonSnow(request, catalog, now = Date.now()) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const ids = url.searchParams.get('ids')?.split(',') ?? [];
  if (!ids.length || ids.length > 15 || new Set(ids).size !== ids.length || ids.some(id => !catalog.has(id))) {
    return new Response(null, { status: 400 });
  }

  const resorts = ids.map(id => catalog.get(id));
  const { start, boundary, cutoff, through } = seasonWindow(now);

  function dataKey(period, through) {
    const key = new URL('/api/weather/season-snow/cache-v1/' + period, url);
    key.search = new URLSearchParams({ ids: ids.join(','), through: stamp(through) });
    return key.href;
  }

  try {
    const [archive, recent] = await Promise.all([
      loadTotals(resorts, start + hourMs, boundary, dataKey('archive', boundary), 7 * 86400),
      loadTotals(resorts, boundary + hourMs, cutoff, dataKey('recent', cutoff), 3600)
    ]);
    return Response.json(seasonSnowResult(resorts, archive, recent, through), {
      headers: { 'Cache-Control': 'public, max-age=120' }
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
