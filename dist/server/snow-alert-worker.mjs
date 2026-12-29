import { precipMap } from './precip-map.mjs';
import { jpSensor } from './jp-sensors.mjs';
import { krCloud } from './kr-cloud.mjs';
import { resortNow } from './resort-now.mjs';
import { hirafuNow } from './hirafu-now.mjs';
import { kmaNow, mujuLower } from './kma-now.mjs';
import { webcamMedia } from './webcam-media.mjs';
import { fetchOpenMeteoWithKey, openMeteoKey } from './open-meteo-key.mjs';
import { fetchElevationGrid, recordForecasts, saveElevationGridTool, saveFactoryGrid } from './elevation-forecast.mjs';
import { catalogLink } from './catalog-access.mjs';
import { readThrough } from './edge-cache.mjs';
import { fetchSeasonSnow } from './season-snow.mjs';
import { handleSnowAlertApi } from './snow-alert-api.mjs';
import { runSnowAlertScan } from './snow-alert-server.mjs';
import { listMissingWebcams, readResortWebcams, saveOfficialWebcam, webcamTools } from './resort-webcam.mjs';
import { readResortSeasons, seasonUpdateTool, updateResortSeason } from './resort-season.mjs';
import { syncSeasonsFromOldSite } from './season-sync.mjs';

const scanTool = {
  name: 'check_snow_alerts',
  description: 'Check the next 24 hours of snowfall and send due alerts to subscribed devices.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false }
};

async function handleMcp(request, env, catalog) {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  let call;
  try {
    call = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  const reply = data => Response.json({ jsonrpc: '2.0', id: call?.id ?? null, ...data });
  if (call?.method === 'server/discover') {
    return reply({ result: { supportedVersions: ['2026-07-28'], capabilities: { tools: {} } } });
  }
  const tools = [scanTool, seasonUpdateTool, saveElevationGridTool, ...webcamTools];
  if (call?.method === 'tools/list') return reply({ result: { tools } });
  if (call?.method !== 'tools/call' || !tools.some(tool => tool.name === call.params?.name)) {
    return reply({ error: { code: -32601, message: 'Unknown method or tool' } });
  }
  const caller = request.headers.get('oai-authenticated-user-email')?.toLowerCase();
  if (!caller || caller !== env.SNOW_ALERT_OWNER_EMAIL?.toLowerCase()) {
    return reply({ error: { code: -32001, message: 'Site owner authorization required' } });
  }
  try {
    if (call.params.name === 'list_missing_webcams') {
      const rows = await listMissingWebcams(env.DB, catalog);
      return reply({ result: { content: [{ type: 'text', text: JSON.stringify(rows) }] } });
    }
    if (call.params.name === 'save_official_webcam') {
      await saveOfficialWebcam(env.DB, catalog, call.params.arguments);
      return reply({ result: { content: [{ type: 'text', text: 'Official webcam saved.' }] } });
    }
    if (call.params.name === saveElevationGridTool.name) {
      await saveFactoryGrid(env.DB, call.params.arguments);
      return reply({ result: { content: [{ type: 'text', text: 'Elevation grid saved.' }] } });
    }
    if (call.params.name === seasonUpdateTool.name) {
      await updateResortSeason(env.DB, call.params.arguments);
      return reply({ result: { content: [{ type: 'text', text: 'Official resort season dates saved.' }] } });
    }
    await runSnowAlertScan(env);
    return reply({ result: { content: [{ type: 'text', text: 'Snow alert scan completed.' }] } });
  } catch {
    return reply({ result: { isError: true, content: [{ type: 'text', text: 'SNOW EYE update failed.' }] } });
  }
}

export function createSnowAlertWorker(resorts, coordinates, targets = {}, archive = []) {
  const catalog = new Map();
  for (const { id, name, officialWebsite, webcamUrl } of resorts) {
    const location = coordinates[id];
    if (!Array.isArray(location) || !location.every(Number.isFinite) || location.length !== 2) continue;
    const [latitude, longitude] = location;
    catalog.set(id, { id, name, latitude, longitude, officialWebsite, webcamUrl });
  }

  return {
    async fetch(request, env) {
      const path = new URL(request.url).pathname;
      if (path === '/api/weather/precip-map') return precipMap(request);
      if (path === '/api/weather/jp-sensor') return jpSensor(request,catalog);
      if (path.startsWith('/api/webcam-media/')) return webcamMedia(request);
      if (path === '/api/catalog/archive') {
        const page = Number(new URL(request.url).searchParams.get('page')||0);
        if (request.method !== 'GET' || !Number.isSafeInteger(page) || page<0 || page>Math.ceil(archive.length/50)) return new Response(null,{status:400});
        return Response.json({rows:archive.slice(page*50,(page+1)*50),more:(page+1)*50<archive.length},{headers:{'Cache-Control':'private, no-store'}});
      }
      if (path.startsWith('/api/catalog/')) return catalogLink(request, env.DB, targets);
      if (path === '/api/weather/open-meteo/v1/forecast' || path === '/api/weather/open-meteo/v1/gfs') {
        return fetchOpenMeteo(request, env);
      }
      if (path === '/api/weather/kr-cloud' && request.method === 'GET') return krCloud(catalog,env);
      if (path === '/api/weather/resort-now' && request.method === 'GET') return resortNow();
      if (path === '/api/weather/kma-now' && request.method === 'GET') return kmaNow();
      if (path === '/api/weather/muju-lower' && request.method === 'GET') return mujuLower();
      if (path === '/api/weather/hirafu-now' && request.method === 'GET') return hirafuNow();
      if (path === '/api/weather/current-backup') {
        return fetchBackupWeather(request, catalog, env);
      }
      if (path === '/api/weather/elevation-grid') return fetchElevationGrid(request, env, catalog);
      if (path === '/api/weather/season-snow') return fetchSeasonSnow(request, catalog);
      if (path === '/api/weather/snow-rankings') return fetchSnowRankingBackup(request, catalog);
      if (path === '/api/resort-season-notices' && request.method === 'GET') {
        return readThrough('season-notices', 300, () => env.DB.prepare("SELECT resort_id AS id, opening_date AS openingDate, closing_date AS closingDate, opened_date AS openedDate, ('/api/catalog/notice/' || notice_id) AS source, checked_at AS checkedAt FROM resort_season_notices ORDER BY notice_id DESC LIMIT 100").all().then(r => r.results))
          .then(results => Response.json(results, { headers: { 'Cache-Control': 'public, max-age=300' } }))
          .catch(() => new Response(null, { status: 503 }));
      }
      if (path === '/api/resort-seasons' && request.method === 'GET') {
        return readThrough('resort-seasons', 300, () => readResortSeasons(env.DB))
          .then(rows => Response.json(rows.map(row=>({...row, source:'/api/catalog/season/'+row.id+'/'+row.season})), { headers: { 'Cache-Control': 'public, max-age=300' } }))
          .catch(() => new Response(null, { status: 503 }));
      }
      if (path === '/api/resort-webcams' && request.method === 'GET') {
        return readThrough('resort-webcams', 300, () => readResortWebcams(env.DB))
          .then(rows => Response.json(rows.map(row=>({...row, url:'/api/catalog/webcam/'+row.id})), { headers: { 'Cache-Control': 'public, max-age=300' } }))
          .catch(() => new Response(null, { status: 503 }));
      }
      if (path === '/mcp') return handleMcp(request, env, catalog);
      if (path.startsWith('/api/snow-alerts/')) return handleSnowAlertApi(request, env, catalog);
      return env.ASSETS.fetch(request);
    },
    scheduled(_event, env, context) {
      context.waitUntil(Promise.allSettled([
        Promise.resolve().then(() => runSnowAlertScan(env)),
        Promise.resolve().then(() => recordForecasts(env, catalog)),
        Promise.resolve().then(() => syncSeasonsFromOldSite(env)).then(r => console.log('season sync', JSON.stringify(r)), e => console.log('season sync failed', e.message))
      ]));
    }
  };
}

async function fetchBackupWeather(request, catalog, env) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const id = new URL(request.url).searchParams.get('id');
  const resort = catalog.get(id);
  if (!resort) return new Response(null, { status: 404 });
  const url = new URL('https://api.met.no/weatherapi/locationforecast/2.0/compact');
  url.searchParams.set('lat', resort.latitude.toFixed(4));
  url.searchParams.set('lon', resort.longitude.toFixed(4));
  const altitude=new URL(request.url).searchParams.get('altitude');
  if (altitude !== null && /^\d{1,4}$/.test(altitude) && Number(altitude) <= 9000) {
    url.searchParams.set('altitude', altitude);
  }
  try {
    const upstream = await fetch(url, {
      headers: { 'User-Agent': 'SNOW-EYE/1.0 (' + (env.SNOW_ALERT_CONTACT || new URL(request.url).origin) + ')' },
      signal: AbortSignal.timeout(4500)
    });
    if (!upstream.ok) return new Response(null, { status: 502 });
    const data = await upstream.json();
    delete data.geometry;
    return Response.json(data, { headers: { 'Cache-Control': 'public, max-age=300' } });
  } catch {
    return new Response(null, { status: 502 });
  }
}

async function fetchOpenMeteo(request, env) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const input = new URL(request.url);
  if (input.search.length > 2048) return new Response(null, { status: 400 });
  const coordinates = (key, limit) => {
    const values = input.searchParams.get(key)?.split(',') ?? [];
    return values.length <= 15 && values.every(value => value.trim() &&
      Number.isFinite(Number(value)) && Math.abs(Number(value)) <= limit) ? values.length : 0;
  };
  const count = coordinates('latitude', 90);
  if (!count || count !== coordinates('longitude', 180)) return new Response(null, { status: 400 });

  const upstream = new URL('https://api.open-meteo.com');
  upstream.pathname = input.pathname.slice('/api/weather/open-meteo'.length);
  upstream.search = input.search;
  try {
    // Workers supports manual/follow only; reject redirects without following them.
    const ttl = input.searchParams.has('current') ? 900 : 3600;
    const result = await fetchOpenMeteoWithKey(upstream, {
      redirect: 'manual', signal: AbortSignal.timeout(10000),
      cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': ttl, '300-599': -1 } }
    }, openMeteoKey(env));
    if (result.status >= 300 && result.status < 400) return new Response(null, { status: 502 });
    return new Response(result.body, {
      status: result.status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': result.ok ? 'public, max-age=120' : 'no-store' }
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}

async function fetchSnowRankingBackup(request, catalog) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const ids = new URL(request.url).searchParams.get('ids')?.split(',') ?? [];
  const resorts = ids.map(id => catalog.get(id));
  if (!resorts.length || resorts.length > 15 || resorts.some(resort => !resort)) {
    return new Response(null, { status: 400 });
  }
  const endpoint = new URL('https://ensemble-api.open-meteo.com/v1/ensemble');
  endpoint.search = new URLSearchParams({
    latitude: resorts.map(resort => resort.latitude).join(','),
    longitude: resorts.map(resort => resort.longitude).join(','),
    hourly: 'snow_depth', daily: 'snowfall_sum', models: 'gfs025',
    forecast_days: '8', timezone: 'Asia/Tokyo'
  });
  try {
    const upstream = await fetch(endpoint, { redirect: 'manual', signal: AbortSignal.timeout(8500) });
    if (!upstream.ok) return new Response(null, { status: upstream.status === 429 ? 429 : 502 });
    const data = await upstream.json();
    const rows = Array.isArray(data) ? data : [data];
    if (rows.length !== resorts.length) return new Response(null, { status: 502 });
    const hour = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 13) + ':00';
    return Response.json(rows.map(row => {
      const index = row.hourly?.time?.indexOf(hour) ?? -1;
      const value = row.hourly?.snow_depth?.[index];
      const snowDepth = row.hourly_units?.snow_depth === 'm' && Number.isFinite(value) ? value : null;
      return {
        current: { snow_depth: snowDepth }, current_units: { snow_depth: 'm' },
        daily: row.daily_units?.snowfall_sum === 'cm'
          ? { time: row.daily.time, snowfall_sum: row.daily.snowfall_sum } : null
      };
    }), { headers: { 'Cache-Control': 'public, max-age=300' } });
  } catch {
    return new Response(null, { status: 502 });
  }
}
