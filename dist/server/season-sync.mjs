// Season dates are still written on the old ChatGPT site (the SNOW EYE plugin's update_resort_season runs there,
// checked against the ChatGPT login of the site owner). Every hour this site copies newer rows from the old
// site's public API, so both show the same dates. Rows here are only replaced by newer ones (checked_at), never
// deleted, and the notice history fills itself through the database triggers as on the old site.
export const SEASON_SOURCE_DEFAULT = 'https://snow-eye-resorts.starpl7073.chatgpt.site';

export async function syncSeasonsFromOldSite(env, fetchImpl = fetch) {
  const base = (env.SEASON_SOURCE_SITE || SEASON_SOURCE_DEFAULT).replace(/\/$/, '');
  if (!env.DB || base === 'off') return { copied: 0, skipped: 'off' };
  const res = await fetchImpl(base + '/api/resort-seasons', { headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('old site seasons ' + res.status);
  const remote = await res.json();
  if (!Array.isArray(remote)) throw new Error('old site seasons: not a list');
  const { results } = await env.DB.prepare('SELECT resort_id AS id, checked_at AS checkedAt FROM resort_season_dates').all();
  const mine = new Map(results.map(r => [r.id, r.checkedAt]));
  let copied = 0;
  for (const row of remote) {
    if (typeof row?.id !== 'string' || !/^\d{4}$/.test(String(row.season)) || typeof row.checkedAt !== 'string') continue;
    if (mine.has(row.id) && !(row.checkedAt > mine.get(row.id))) continue;
    // the public list hides the source behind a redirect: read it from the old site
    const link = await fetchImpl(base + '/api/catalog/season/' + encodeURIComponent(row.id) + '/' + row.season, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    const source = link.headers.get('location');
    if (!source || !/^https:\/\//.test(source)) continue;
    await env.DB.prepare(`
      INSERT INTO resort_season_dates VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(resort_id) DO UPDATE SET season=excluded.season, opening_date=excluded.opening_date,
        closing_date=excluded.closing_date, opened_date=excluded.opened_date, source=excluded.source, checked_at=excluded.checked_at
      WHERE excluded.checked_at > resort_season_dates.checked_at
    `).bind(row.id, String(row.season), row.openingDate ?? null, row.closingDate ?? null, row.openedDate ?? null, source, row.checkedAt).run();
    copied++;
  }
  return { copied };
}
