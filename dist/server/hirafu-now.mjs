import {recall,remember} from './edge-cache.mjs';

// The official LIVE widget has no observation timestamp. Its adjacent Snow
// timestamp only dates the snow report. Never use it to age the weather.
const url='https://www.grand-hirafu.jp/';
const key='hirafu-live-v1';
const codes=new Map([['晴れ',0],['快晴',0],['薄曇り',2],['曇り',3],['曇',3],
  ['雨',61],['小雨',61],['みぞれ雨',68],['みぞれ雪',68],['雪',71],['小雪',71]]);
function point(raw){
  // Only accept the widget's literal fields. Never run upstream JavaScript.
  const m=raw.match(/^\s*place:\s*"(山麓|山頂)",\s*condition:\s*"([^"]{1,10})",\s*celsius:\s*(-?\d{1,2}(?:\.\d+)?),\s*wind:\s*"([^"]{0,40})",?\s*$/u);
  if(!m||!codes.has(m[2])||+m[3]<-60||+m[3]>50)throw Error('Unknown LIVE reading');
  const speed=m[4].match(/^(?:[東西南北]{1,3}|静穏)?\s*(\d{1,2}(?:\.\d+)?)\s*m\/s$/u);
  return [m[1],{weather_code:codes.get(m[2]),temperature_2m:+m[3],wind_speed_10m:speed?+speed[1]:null}];
}
export function parseHirafu(html){
  const matches=[...html.matchAll(/\bvar\s+weatherData\s*=\s*\[([^\]]{1,1500})\]\s*;/g)];
  if(matches.length!==1||!html.includes('p-information-ski__live-badge'))throw Error('No LIVE weather');
  const parts=matches[0][1].match(/^\s*\{([^{}]*)\}\s*,\s*\{([^{}]*)\}\s*,?\s*$/);
  if(!parts)throw Error('Missing locations');
  const points=new Map([point(parts[1]),point(parts[2])]);
  if(points.size!==2)throw Error('Duplicate location');
  return {base:points.get('山麓'),top:points.get('山頂')};
}
export async function hirafuNow(){
  try{
    const old=await recall(key);
    let data=old;
    const now=Date.now();
    if(!old||!(now>=old.fetchedAt&&now-old.fetchedAt<120000)){
      const response=await fetch(url,{signal:AbortSignal.timeout(7000),cf:{cacheTtl:0}});
      if(!response.ok||Number(response.headers.get('age'))>300)throw Error('Source unavailable');
      const date=Date.parse(response.headers.get('date')||'');
      if(Number.isFinite(date)&&now-date>300000)throw Error('Old HTTP response');
      const live=parseHirafu(await response.text());
      const same=old&&old.fetchedAt<=now&&JSON.stringify(live)===JSON.stringify(old.live);
      data={live,fetchedAt:now,firstSeen:same?old.firstSeen:now};
      // Keep the first-seen time across refreshes at this edge location.
      await remember(key,data,14400);
    }
    // An unchanged reading is not evidence of a failed refresh.
    return Response.json(data,{headers:{'Cache-Control':'no-store'}});
  }catch{
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
  }
}
