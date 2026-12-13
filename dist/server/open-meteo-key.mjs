// Open-Meteo paid API (customer-api.open-meteo.com) when the OPEN_METEO_API_KEY secret is set.
// Without the secret every call goes to the free api.open-meteo.com exactly as before. With it, the paid
// server is tried first and the free server is used only if the paid call fails (bad key, outage), so
// cancelling the subscription or a wrong key never breaks the weather.
// The Standard plan covers the Forecast API only; set OPEN_METEO_KEY_ALL_APIS=1 on a Professional plan to send
// ensemble / historical-forecast calls to their customer- servers too.
export function openMeteoKey(env) {
  const key = typeof env?.OPEN_METEO_API_KEY === 'string' ? env.OPEN_METEO_API_KEY.trim() : '';
  return key ? { key, allApis: env.OPEN_METEO_KEY_ALL_APIS === '1' } : null;
}

export function paidOpenMeteoUrl(url, access) {
  if (!access) return null;
  const paid = new URL(url);
  if (paid.hostname === 'api.open-meteo.com') paid.hostname = 'customer-api.open-meteo.com';
  else if (access.allApis && /^[a-z-]+-api\.open-meteo\.com$/.test(paid.hostname) && !paid.hostname.startsWith('customer-')) {
    paid.hostname = 'customer-' + paid.hostname;
  } else return null;
  paid.searchParams.set('apikey', access.key);
  return paid;
}

// Paid first, then free. A paid answer is kept unless it is an auth/limit/server problem (401, 403, 429, 5xx).
export async function fetchOpenMeteoWithKey(url, init, access, fetchImpl = fetch) {
  const paid = paidOpenMeteoUrl(url, access);
  if (paid) {
    try {
      const response = await fetchImpl(paid, init);
      if (response.ok || (response.status < 500 && ![401, 403, 429].includes(response.status))) {
        return response;
      }
    } catch {}
  }
  return fetchImpl(url, init);
}
