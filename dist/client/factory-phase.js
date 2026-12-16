/* SNOW EYE 22: the cards' "now" weather comes from the SNOW EYE factory (now.json), not Open-Meteo's current values.
   Yongpyong, Dec 13 18:45: Open-Meteo said 1 °C and drizzle while it snowed at -0.2 °C (KMA Daegwallyeong) / -0.1 °C
   (resort); the factory had 0.0 °C and snow. Temperature: the factory's base height. Snow or rain, when Open-Meteo
   reports precipitation: the factory's snow share at the middle height (>= 50 % snow, above 0 % sleet, 0 % rain). */
(function () {
  const URL = 'https://raw.githubusercontent.com/starpl7073-create/ski-cam-weather-data/forecast/now.json';
  const PRECIP = c => (c >= 51 && c <= 67) || (c >= 71 && c <= 77) || (c >= 80 && c <= 86);
  const SNOW = c => (c >= 71 && c <= 77) || c === 85 || c === 86;
  let data = null, loadedAt = 0, loading = null, retryAt = 0;
  const original = window.drawWeather;
  if (typeof original !== 'function') return;
  function load() {
    if (loading || Date.now() < retryAt || (data && Date.now() - loadedAt < 30 * 60000)) return loading;
    retryAt = Date.now() + 60000;
    loading = fetch(URL, { cache: 'no-cache', signal: AbortSignal.timeout(15000) })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (j?.resorts && j.start) { data = j; loadedAt = Date.now(); } })
      .catch(e => console.warn('[SNOW EYE] now.json unavailable', e))
      .finally(() => { loading = null; if (data && typeof weatherCache !== 'undefined') for (const id of Object.keys(data.resorts)) if (weatherCache.has(id)) window.drawWeather(id); });
    return loading;
  }
  function hourOf(id) {
    const r = data?.resorts?.[id]; if (!r) return null;
    const start = Date.parse(data.start + ':00+09:00');
    // At exactly 18:00 the applicable interval is [18:00,19:00).
    const i = Math.floor((Date.now() - start) / 3600000) + 1;
    if (i < 0 || i >= r.t.length || Date.now() - loadedAt > 3 * 3600000) return null;
    return { t: r.t[i], s: r.s[i], p: r.p[i] };
  }
  window.drawWeather = function (id, ...rest) {
    const w = typeof weatherCache !== 'undefined' ? weatherCache.get(id)?.data : null;
    load();
    const h = w ? hourOf(id) : null;
    if (w && h) {
      if (w._omTemp === undefined) { w._omTemp = w.temperature_2m; w._omCode = w.weather_code; }
      if (Number.isFinite(h.t)) w.temperature_2m = h.t / 10;
      w.weather_code = w._omCode;
      const mm = Number.isFinite(h.p) ? h.p / 100 : 0;
      if (Number.isFinite(w._omCode) && PRECIP(w._omCode) && Number.isFinite(h.s)) {
        // s > 0 means the wet-bulb is below 1 °C (the snow share starts there): rain there is mostly sleet or snow
        // (KMA present weather, 2 seasons), so it is shown as sleet (68), plain rain only when s is 0.
        if (h.s >= 50) { if (!SNOW(w._omCode)) w.weather_code = mm >= 2 ? 75 : mm >= 0.5 ? 73 : 71; }
        else if (h.s > 0) w.weather_code = 68;
        else if (SNOW(w._omCode)) w.weather_code = mm >= 2 ? 65 : mm >= 0.5 ? 63 : 61;
      }
      w._factoryNow = true; // no visible source line: the factory is the site's own forecast (a visible line stays for the MET Norway backup only)
    }
    return original.call(this, id, ...rest);
  };
  load();
})();
