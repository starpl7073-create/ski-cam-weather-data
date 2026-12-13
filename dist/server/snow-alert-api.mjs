import { snowAlertStore } from './snow-alert-server.mjs';

const PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  'wns2-par02p.notify.windows.com'
]);
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function validSubscription(subscription) {
  if (typeof subscription?.endpoint !== 'string' || subscription.endpoint.length > 2048) return false;
  let endpoint;
  try {
    endpoint = new URL(subscription.endpoint);
  } catch {
    return false;
  }
  if (endpoint.protocol !== 'https:' || endpoint.port || endpoint.username ||
      endpoint.password || endpoint.hash || !PUSH_HOSTS.has(endpoint.hostname)) return false;
  const { p256dh, auth } = subscription.keys ?? {};
  return typeof p256dh === 'string' && p256dh.length === 87 && BASE64URL.test(p256dh) &&
    typeof auth === 'string' && auth.length === 22 && BASE64URL.test(auth);
}

async function deviceId(subscription) {
  const bytes = new TextEncoder().encode(subscription.endpoint + '\n' + subscription.keys.auth);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function handleSnowAlertApi(request, env, resortCatalog) {
  const url = new URL(request.url);
  if (url.pathname === '/api/snow-alerts/public-key' && request.method === 'GET') {
    return env.SNOW_ALERT_PUBLIC_KEY
      ? Response.json({ publicKey: env.SNOW_ALERT_PUBLIC_KEY })
      : new Response(null, { status: 503 });
  }
  if (url.pathname !== '/api/snow-alerts/subscriptions') return new Response(null, { status: 404 });
  if (request.method !== 'PUT' && request.method !== 'DELETE') {
    return new Response(null, { status: 405, headers: { Allow: 'PUT, DELETE' } });
  }
  if (request.headers.get('Origin') !== url.origin) return new Response(null, { status: 403 });
  if (!env.DB || !env.SNOW_ALERT_PUBLIC_KEY) return new Response(null, { status: 503 });
  let payload;
  try {
    const body = await request.text();
    if (body.length > 16000) return new Response(null, { status: 413 });
    payload = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!validSubscription(payload?.subscription)) return new Response(null, { status: 400 });

  const id = await deviceId(payload.subscription);
  const store = snowAlertStore(env.DB);
  if (request.method === 'DELETE') {
    await store.removeDevice(id);
  } else {
    if (!Array.isArray(payload.resorts) ||
        payload.resorts.some(id => typeof id !== 'string')) return new Response(null, { status: 400 });
    const resorts = [...new Set(payload.resorts)].map(id => resortCatalog.get(id)).filter(Boolean);
    await store.registerDevice(id, {
      endpoint: payload.subscription.endpoint,
      keys: payload.subscription.keys
    }, resorts);
  }
  return new Response(null, { status: 204 });
}
