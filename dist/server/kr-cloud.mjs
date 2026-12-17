import { recall, remember } from './edge-cache.mjs';
import { openMeteoKey, fetchOpenMeteoWithKey } from './open-meteo-key.mjs';

export const resorts = ['konjiam','jisan','elysian','vivaldi','phoenix','yongpyong','alpensia',
  'high1','welli','oak','o2','muju','eden'];
export const models = ['ecmwf_ifs025','gfs_seamless','icon_seamless','ukmo_seamless'];
const hour = 3600000;

export function cloudAgreement(values){
  return values.length === 4 && values.every(v => Number.isFinite(v) && v >= 0 && v <= 100)
    && values.filter(v => v >= 60).length >= 3 && values.filter(v => v >= 80).length >= 2;
}

export function parseCloud(rows, catalog, at){
  if(!Array.isArray(rows) || rows.length !== resorts.length) throw Error('Incomplete cloud grid');
  const expected = new Date(at + 9*hour).toISOString().slice(0,16);
  const ids = [];
  rows.forEach((row, i) => {
    const id = resorts[i], point = catalog.get(id);
    // Open-Meteo reports the centre of the first model's 0.25 degree cell.
    if(!point || row?.utc_offset_seconds !== 32400 || !Number.isFinite(row.latitude) ||
       !Number.isFinite(row.longitude) || Math.abs(row.latitude-point.latitude) > 0.14 ||
       Math.abs(row.longitude-point.longitude) > 0.14) throw Error('Cloud grid mismatch');
    const h = row.hourly;
    if(!Array.isArray(h?.time)) return;
    const j = h.time.indexOf(expected);
    if(j < 0 || h.time.lastIndexOf(expected) !== j) return;
    const values = models.map(m => {
      const key = 'cloud_cover_'+m;
      return row.hourly_units?.[key] === '%' && Array.isArray(h[key]) ? h[key][j] : null;
    });
    if(cloudAgreement(values)) ids.push(id);
  });
  return {at,ids};
}

export async function krCloud(catalog,env){
  const at = Math.floor(Date.now()/hour)*hour;
  const key = 'kr-cloud-v1-'+at;
  try {
    let data = await recall(key);
    if(!data){
      const params = new URLSearchParams({
        latitude:resorts.map(id=>catalog.get(id).latitude).join(','),
        longitude:resorts.map(id=>catalog.get(id).longitude).join(','),
        hourly:'cloud_cover', models:models.join(','), timezone:'Asia/Seoul', forecast_days:'1'
      });
      const r = await fetchOpenMeteoWithKey('https://api.open-meteo.com/v1/forecast?'+params,
        {redirect:'manual',signal:AbortSignal.timeout(6500)},openMeteoKey(env));
      if(!r.ok) throw Error('No model data');
      data = parseCloud(await r.json(),catalog,at);
      await remember(key,data,900);
    }
    return Response.json(data,{headers:{'Cache-Control':'public, max-age=120'}});
  }catch{
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
  }
}
