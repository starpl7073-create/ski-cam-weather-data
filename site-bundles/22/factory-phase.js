/* SNOW EYE 22: the card's "now" weather follows the SNOW EYE factory for snow or rain.
   Open-Meteo's current weather code said drizzle at Yongpyong (1 °C, Dec 13 18:45) while it was snowing; the
   factory (slope heights, wet cooling learned from observations) had snow. When Open-Meteo reports precipitation,
   the factory's hour at the middle slope height decides: snow share >= 0.5 -> snow, <= 0.2 -> rain. */
(function () {
  const PRECIP = c => (c >= 51 && c <= 67) || (c >= 71 && c <= 77) || (c >= 80 && c <= 86);
  const SNOW = c => (c >= 71 && c <= 77) || c === 85 || c === 86;
  const phase = new Map(); // id -> {at, share, precip}
  const pending = new Set();
  const nowStamp = () => { const d = new Date(Math.ceil(Date.now() / 3600000) * 3600000 + 9 * 3600000); return d.toISOString().slice(0, 13) + ':00'; };
  async function load(id) {
    if (pending.has(id) || typeof elevGridFetchServer !== 'function' || typeof elevGridConfig !== 'function' || !elevGridConfig(id)) return;
    const old = phase.get(id); if (old && Date.now() - old.at < 30 * 60000) return;
    pending.add(id);
    try {
      const g = await elevGridFetchServer(id); if (g.source !== 'ecmwf') return;
      const levels = elevGridConfig(id).levels, k = Math.min(1, levels.length - 1), row = g.rows[k];
      const i = row.time.indexOf(nowStamp()); if (i < 0) return;
      const p = row.precipitation[i];
      const s = elevSelfSplit(p, row.temperature_2m[i], row.relative_humidity_2m?.[i], row.freezing_level_height?.[i], levels[k].m);
      const share = s && p > 0 ? Math.max(0, Math.min(1, (p - s.rain) / p)) : null;
      phase.set(id, { at: Date.now(), share, precip: p });
    } catch (e) { console.warn('[SNOW EYE] factory phase unavailable for', id, e); }
    finally { pending.delete(id); }
    if (typeof drawWeather === 'function') original(id);
  }
  const original = window.drawWeather;
  if (typeof original !== 'function') return;
  window.drawWeather = function (id, ...rest) {
    const item = typeof weatherCache !== 'undefined' ? weatherCache.get(id) : null, w = item?.data;
    if (w && Number.isFinite(w.weather_code) && PRECIP(w.weather_code)) {
      const f = phase.get(id);
      if (!f) load(id);
      else if (Number.isFinite(f.share)) {
        if (w._omCode === undefined) w._omCode = w.weather_code;
        const p = Number.isFinite(f.precip) ? f.precip : 0;
        if (f.share >= 0.5 && !SNOW(w._omCode)) w.weather_code = p >= 2 ? 75 : p >= 0.5 ? 73 : 71;
        else if (f.share <= 0.2 && SNOW(w._omCode)) w.weather_code = p >= 2 ? 65 : p >= 0.5 ? 63 : 61;
        else w.weather_code = w._omCode;
        if (w.weather_code !== w._omCode) w._weather_source = 'SNOW EYE 공장 (눈/비)';
      }
    }
    return original.call(this, id, ...rest);
  };
})();
