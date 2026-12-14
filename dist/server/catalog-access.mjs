const interval = 600;
const allowance = 60;
export async function catalogLink(request, db, targets) {
  const path = new URL(request.url).pathname;
  if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405});
  const known = Object.hasOwn(targets,path);
  const webcam = path.match(/^\/api\/catalog\/webcam\/([\w-]+)$/);
  const notice = path.match(/^\/api\/catalog\/notice\/(\d+)$/);
  const season = path.match(/^\/api\/catalog\/season\/([\w-]+)\/(\d{4})$/);
  if (!known && !webcam && !notice && !season) return new Response(null,{status:404});
  try {
    // camera streams: the player shows them anyway, so no counting (it spent a database write per camera);
    // other links baked into the worker still open when the database is out (daily limit)
    const stream = known && path.startsWith('/api/catalog/link/stream-');
    const denied = stream ? null : await limitCatalogReads(request, db);
    if (denied && !(known && denied.status === 503)) return denied;
    const headers = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
    let target = targets[path];
    if (webcam) target = await db.prepare('SELECT url FROM resort_official_webcams WHERE resort_id=?').bind(webcam[1]).first('url');
    if (notice) target = await db.prepare('SELECT source FROM resort_season_notices WHERE notice_id=?').bind(notice[1]).first('source');
    if (season) target = await db.prepare('SELECT source FROM resort_season_dates WHERE resort_id=? AND season=?').bind(season[1],season[2]).first('source');
    if (!target || !/^https?:\/\//i.test(target)) return new Response(null,{status:404,headers});
    return new Response(null,{status:302,headers:{...headers,Location:target}});
  } catch { return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}}); }
}

export async function limitCatalogReads(request, db, cost = 1) {
  try {
    const now = Math.floor(Date.now()/1000);
    const window = Math.floor(now/interval);
    const ip = request.headers.get('CF-Connecting-IP') || 'shared';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(window+'|'+ip));
    const key = Array.from(new Uint8Array(digest), b=>b.toString(16).padStart(2,'0')).join('');
    await db.prepare('CREATE TABLE IF NOT EXISTS catalog_reads (client TEXT PRIMARY KEY, window INTEGER NOT NULL, hits INTEGER NOT NULL)').run();
    const result = await db.prepare('INSERT INTO catalog_reads VALUES (?, ?, ?) ON CONFLICT(client) DO UPDATE SET hits=hits+excluded.hits WHERE hits+excluded.hits <= ? RETURNING hits').bind(key,window,cost,allowance).first();
    const headers = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
    if (!result) return new Response(null,{status:429,headers:{...headers,'Retry-After':String(interval-now%interval)}});
    if (result.hits===cost) await db.prepare('DELETE FROM catalog_reads WHERE window < ?').bind(window-1).run();
    return null;
  } catch { return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}}); }
}
