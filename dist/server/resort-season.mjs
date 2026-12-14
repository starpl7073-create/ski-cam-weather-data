const officialHosts = {
  high1: ['www.high1.com','high1.com'],
  oak: ['oakvalley.co.kr','www.oakvalley.co.kr','api.oakvalley.co.kr'],
  o2: ['www.o2resort.com', 'o2resort.com'],
  muju: ['www.mdysresort.com', 'mdysresort.com'],
  ng_karuizawa: ['www.princehotels.co.jp'],
  yongpyong: ['www.yongpyong.co.kr'],
  phoenix: ['phoenixhnr.co.kr', 'www.phoenixhnr.co.kr'],
  rusutsu: ['rusutsu.com'],
  kiroro: ['www.kiroro.co.jp'],
  teine: ['sapporo-teine.com'],
  kurodake: ['www.rinyu.co.jp'],
  ...Object.fromEntries(['niseko','hirafu','hanazono','niseko_village','annupuri'].map(id => [id,['www.niseko.ne.jp']])),
  // Dec 14: Hanazono announces on its own site; the old site rejected that source ('SNOW EYE update failed')
  hanazono: ['www.niseko.ne.jp', 'hanazononiseko.com', 'www.hanazononiseko.com']
};

const officialSocial = new Map([
  ['o2', { instagram: 'o2_resort' }],
  ['rusutsu', { instagram: 'rusutsuresort_official' }],
  ...['niseko','hirafu','hanazono','niseko_village','annupuri']
    .map(id => [id, { instagram: 'nisekounited', facebook: 'nisekounited' }])
]);

function validOfficialSource(resortId, url) {
  if (officialHosts[resortId]?.includes(url.hostname)) return true;
  const accounts = officialSocial.get(resortId);
  if (!accounts) return false;
  const [handle, kind, post, ...rest] = url.pathname.split('/').filter(Boolean);
  if (rest.length || !post || !/^[A-Za-z0-9_-]+$/.test(post)) return false;
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'instagram.com') return handle?.toLowerCase() === accounts.instagram && ['p','reel'].includes(kind);
  if (host === 'facebook.com' && accounts.facebook) return handle?.toLowerCase() === accounts.facebook && kind === 'posts';
  return false;
}

export const seasonUpdateTool = {
  name: 'update_resort_season',
  description: 'Merge officially verified dates for one supported resort. Omitted fields keep the prior value. A closing date means the scheduled last day of operation.',
  inputSchema: {
    type: 'object', required: ['resortId','season','source'], additionalProperties: false,
    properties: {
      resortId: { type: 'string', enum: Object.keys(officialHosts) },
      season: { type: 'string', description: 'Starting year, for example 2026 for winter 2026/27' },
      source: { type: 'string', description: 'Official website notice or public post. Accepted social accounts: Rusutsu Instagram rusutsuresort_official; Niseko United Instagram and Facebook nisekounited. For Instagram, include the verified handle in /{handle}/p/{post} or /{handle}/reel/{post}; for Facebook use /{handle}/posts/{post}. Verify author and date from the actual public post before saving.' },
      openingDate: { type: 'string', description: 'Announced opening date, YYYY-MM-DD' },
      closingDate: { type: 'string', description: 'Announced last operating day, YYYY-MM-DD' },
      openedDate: { type: 'string', description: 'Actual opening date, only when officially confirmed, YYYY-MM-DD' }
    }
  }
};

export async function readResortSeasons(db) {
  const { results } = await db.prepare('SELECT resort_id AS id, season, opening_date AS openingDate, closing_date AS closingDate, opened_date AS openedDate, source, checked_at AS checkedAt FROM resort_season_dates').all();
  return results;
}

export async function updateResortSeason(db, args, now = new Date()) {
  const { resortId, season, source, openingDate, closingDate, openedDate } = args ?? {};
  const url = new URL(source);
  const dates = [openingDate, closingDate, openedDate].filter(value => value !== undefined);
  const today = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0,10);
  const startYear=Number(season);
  const year=Number(today.slice(0,4));
  if (url.protocol !== 'https:' || url.username || url.password ||
      !Object.hasOwn(officialHosts,resortId) || !validOfficialSource(resortId, url) ||
      typeof season !== 'string' || !/^\d{4}$/.test(season) ||
      startYear < year-1 || startYear > year || !dates.length ||
      dates.some(date => typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date < season+'-07-01' || date >= (startYear+1)+'-07-01' ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date) ||
      (openedDate && openedDate > today)) throw new Error('Invalid or unverified season data');
  await db.prepare(`
    INSERT INTO resort_season_dates VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(resort_id) DO UPDATE SET
      opening_date=CASE WHEN excluded.season=resort_season_dates.season THEN COALESCE(excluded.opening_date,resort_season_dates.opening_date) ELSE excluded.opening_date END,
      closing_date=CASE WHEN excluded.season=resort_season_dates.season THEN COALESCE(excluded.closing_date,resort_season_dates.closing_date) ELSE excluded.closing_date END,
      opened_date=CASE WHEN excluded.season=resort_season_dates.season THEN COALESCE(excluded.opened_date,resort_season_dates.opened_date) ELSE excluded.opened_date END,
      season=excluded.season, source=excluded.source, checked_at=excluded.checked_at
    WHERE excluded.season>=resort_season_dates.season
  `).bind(resortId,season,openingDate??null,closingDate??null,openedDate??null,url.href,now.toISOString()).run();
}
