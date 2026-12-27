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
    // A 503 on cold start also suppresses all Japanese radar checks. Retry
    // transient upstream failures once, shared by all cards, within the same timeout.
    const options = { cache: 'no-cache', signal: AbortSignal.timeout(15000) };
    loading = fetch(URL, options)
      .then(async r => {
        if (![502,503,504].includes(r.status)) return r;
        const after=Number(r.headers?.get('retry-after')||0);
        if(!Number.isFinite(after)||after>5||after<0)return r;
        await new Promise(resolve=>setTimeout(resolve,Math.max(1500,after*1000)));
        return fetch(URL, options);
      })
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (j?.resorts && j.start) { data = j; loadedAt = Date.now(); } })
      .catch(e => console.warn('[SNOW EYE] now.json unavailable', e))
      .finally(() => {
        loading = null;
        if (!data || typeof weatherCache === 'undefined') return;
        for (const id of weatherCache.keys()) window.drawWeather(id);
        if (typeof updatePrecipitationCounts === 'function') {
          updatePrecipitationCounts(cardCandidates(document.getElementById('search').value.trim().toLowerCase()));
          if (precipFilter) updatePrecipitationList();
        }
      });
    return loading;
  }
  function hourOf(id) {
    const r = data?.resorts?.[id]; if (!Array.isArray(r?.t)) return null;
    const start = Date.parse(data.start + ':00+09:00');
    // At exactly 18:00 the applicable interval is [18:00,19:00).
    const i = Math.floor((Date.now() - start) / 3600000) + 1;
    if (!Number.isInteger(i) || i < 0 || i >= r.t.length || Date.now() - loadedAt > 3 * 3600000) return null;
    return { t: r.t[i], s: r.s?.[i], p: r.p?.[i] };
  }
  // Temperature is instantaneous: the value stamped at a local hour ("2026-12-19T09:00"); the index page anchors it
  // to the latest observation the same way as its hourly table (unifiedNowTemp).
  window.snowEyeFactoryT = (id, stamp) => {
    const r = data?.resorts?.[id]; if (!Array.isArray(r?.t) || Date.now() - loadedAt > 3 * 3600000) return null;
    const k = Math.round((Date.parse(stamp + ':00+09:00') - Date.parse(data.start + ':00+09:00')) / 3600000);
    return Number.isInteger(k) && k >= 0 && k < r.t.length && Number.isFinite(r.t[k]) ? r.t[k] / 10 : null;
  };
  // Read through the current hour for AWS-backed cards and filters. Never persist
  // the sensor decision or reuse the previous hour after the clock rolls over.
  function snowWater(id) {
    const age = Date.now() - Date.parse(data?.updated);
    if (!(age >= 0 && age <= 12 * 3600000) || Date.now() < loadedAt) return 0;
    const h = hourOf(id);
    // p is hundredths of mm, s is a percentage. The live detector path requires 0.1 mm of snow water.
    if (!h || !Number.isFinite(h.t) || !Number.isFinite(h.s) || h.s < 50 || h.s > 100 ||
        !Number.isFinite(h.p) || h.p <= 0) return 0;
    return h.p * h.s;
  }
  if (typeof krSnowHour !== 'undefined') krSnowHour = id => snowWater(id) >= 1000;
  // Trace amounts may accompany the sky label as a forecast, never a live detection.
  if (typeof krHourlySnowForecast !== 'undefined') krHourlySnowForecast = id => snowWater(id) > 0;
  window.jpSnowPhase = id => {
    const now=Date.now(), updated=Date.parse(data?.updated), h=hourOf(id);
    if(!h||!(now>=updated&&now-updated<=12*3600000&&now>=loadedAt))return null;
    const r=data.resorts[id], i=Math.floor((now-Date.parse(data.start+':00+09:00'))/3600000)+1;
    const persistent=[i-1,i,i+1].every(k=>Number.isFinite(r.p?.[k])&&r.p[k]>=3&&r.p[k]<=100&&
      r.s?.[k]===100&&Number.isFinite(r.t[k])&&r.t[k]<=-20);
    return {...h,updated,persistent};
  };
  window.drawWeather = function (id, ...rest) {
    const w = typeof weatherCache !== 'undefined' ? weatherCache.get(id)?.data : null;
    load();
    const h = w ? hourOf(id) : null;
    if (w && h) {
      if (w._omTemp === undefined) { w._omTemp = w.temperature_2m; w._omCode = w.weather_code; }
      const start = Date.parse(data.start + ':00+09:00'), k = Math.floor((Date.now() - start) / 3600000);
      const tNow = k >= 0 ? data.resorts[id].t[k] : null; // the current hour's own (instantaneous) value
      if (Number.isFinite(tNow)) w.temperature_2m = tNow / 10;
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
