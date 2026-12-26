import { recall, remember } from './edge-cache.mjs';

// Public, fixed sources only. Never derive freshness from a page download time.
const sources = {
  yongpyong:'https://hosts.weatheri.co.kr/yongpyong/weatherInfo_if.html',
  high1:'https://bn.weatheri.co.kr/kangwonland/weather3.php',
  happo:'https://www.happo-one.jp/',
  appi:'https://www.appi.co.jp/',
  hakuba:'https://www.hakubavalley.com/en/weather_en/'
};
const names = new Map([
  ['Jigatake Snow Resort','ng_jiigatake'], ['Kashimayari Ski Resort Family Park','ng_kashimayari'],
  ['White Resort HAKUBA SANOSAKA','ng_sanosaka'], ['ABLE Hakuba GORYU','goryu'],
  ['Hakuba47 Mountain Resort','ng_hakuba47'], ['Hakuba Happo-One Snow Resort','happo'],
  ['Hakuba Iwatake Snow Field','ng_iwatake'], ['Tsugaike Mountain Resort','tsugaike'],
  ['Hakuba Norikura Onsen Snow Resort','ng_norikura'], ['Hakuba Cortina Snow Resort','cortina']
]);
const jp = new Map([['Snow',71],['Light Snow',71],['雪',71],['小雪',71],
  ['Rain',61],['Light Rain',61],['雨',61],['小雨',61],['Cloudy',3],['曇',3],['曇り',3]]);
// Exact present-condition tokens only. Never substring-match a daily forecast or sleet.
const kr = new Map([['구름많음',2],['흐림',3],['눈',71],['약한눈',71],['소낙눈',71]]);
function stamp(ms){return new Date(ms+32400000).toISOString().slice(0,16)}
// Each station has its own clock. Never use a snow depth or a page fetch as a weather observation.
export function happoNow(html,now=Date.now()){
  const codes=new Map([['SNOW',71],['RAIN',61],['CLOUDY',3]]);
  const sites=new Map([['黒菱',1680],['兎平',1400],['ゴンドラ山麓駅',770]]);
  let newest=-Infinity, result;
  for(const part of html.split(/<div\s+class="condition-box"\s*>/).slice(1)){
    const row=part.split('<div class="livecam">')[0].slice(0,1600);
    const point=row.match(/<span class="jp">\s*([^<]+?)\s*<\/span>/)?.[1];
    const height=sites.get(point);
    const time=row.match(/<div class="update">\s*Update at (\d{4}\.\d\d\.\d\d) (\d\d:\d\d)\s*<\/div>/);
    if(!height||!time)continue;
    const iso=time[1].replaceAll('.','-')+'T'+time[2];
    const at=Date.parse(iso+':00+09:00');
    if(!Number.isFinite(at)||stamp(at)!==iso||iso.slice(0,10)!==stamp(now).slice(0,10)||
       at>now||now-at>=70*60000||at<newest)continue;
    const code=codes.get(row.match(/<div class="weather">\s*<span class="([A-Z]+)"/)?.[1]);
    if(at===newest){
      if(result?.code!==code)result=undefined;
      continue;
    }
    newest=at;
    result=code?{at,code,src:'happo',height}:undefined;
  }
  return result;
}
export function parseResortNow(source,text,now=Date.now()){
  const result={}, today=stamp(now).slice(0,10),seen=new Set();
  function put(id,time,code){
    if(!id)return;
    if(seen.has(id)){delete result[id];return}
    seen.add(id);
    const at=Date.parse(time+':00+09:00');
    if(!Number.isFinite(code)||!Number.isFinite(at)||stamp(at)!==time||time.slice(0,10)!==today)return;
    const maxAge=['high1','yongpyong'].includes(source)?(code===71?30:65):source==='hakuba'?70:30;
    if(now<at||now-at>=maxAge*60000)return;
    result[id]={at,code};
  }
  if(source==='happo'){
    const report=happoNow(text,now);
    return report?{happo:report}:{};
  }else if(source==='hakuba'){
    for(const [,row] of text.split('<!-- //report-item -->').map(part=>part.split('<div class="report-item">'))){
      if(!row)continue;
      const name=row.match(/class="gelande_name">\s*([^<]+)<\/h3>/)?.[1].trim();
      const time=row.match(/class="date">\s*(\d{4}\/\d\d\/\d\d)\s+(\d\d:\d\d)\s+update/);
      const weather=row.match(/weather_status">[^]*?class="status-label">([^<]*)<\/span>/)?.[1].trim();
      if(time)put(names.get(name),time[1].replaceAll('/','-')+'T'+time[2],jp.get(weather));
    }
  }else if(source==='appi'){
    const widget=text.split('id="weather-widget"')[1]?.split('toggle-weather-widget')[0];
    const t=widget?.match(/class="updatetime">更新:\s*(\d{1,2})\/(\d{1,2})\s+(\d{1,2}:\d\d)</);
    const w=widget?.match(/class="weather_txt">([^<]+)</)?.[1].trim();
    if(t)put(source,today.slice(0,5)+t[1].padStart(2,'0')+'-'+t[2].padStart(2,'0')+'T'+t[3].padStart(5,'0'),jp.get(w));
  }else if(source==='high1'){
    const t=text.match(/<now>(\d{4}-\d\d-\d\d) (\d\d:\d\d):00<\/now>/);
    if(t)put(source,t[1]+'T'+t[2],kr.get(text.match(/<weather>([^<]+)<\/weather>/)?.[1].replace(/\s/g,'')));
  }else if(source==='yongpyong'){
    const t=text.match(/관측시간\s+(\d\d)\/(\d\d) (\d\d):00/);
    const current=text.split('관측시간')[0];
    const hour=current.match(/class="nowTime">\s*(\d{1,2})시 현재</);
    if(t&&hour&&Number(hour[1])===Number(t[3])){
      put(source,today.slice(0,5)+t[1]+'-'+t[2]+'T'+t[3]+':00',kr.get(current.match(/class="nowWt">([^<]+)</)?.[1].replace(/\s/g,'')));
    }
  }
  return result;
}
// Nearest JMA AMeDAS precipitation gauge for each Hakuba Valley resort.
const hakubaGauge = {
  goryu:'48141', tsugaike:'48141', happo:'48141', ng_sanosaka:'48141', ng_hakuba47:'48141', ng_iwatake:'48141',
  ng_norikura:'48097', cortina:'48097', ng_jiigatake:'48191', ng_kashimayari:'48191'
};
// Hakuba Valley re-stamps its page every hour even when the weather cell is not re-entered.
// Keep its rain/snow/cloudy word only when the nearest gauge does not contradict it:
// rain or snow needs some precipitation in the last hour, cloudy needs none.
// A missing gauge value contradicts nothing, so the official word is kept.
export function confirmHakuba(data,obs){
  const out={};
  const ok=a=>Array.isArray(a)&&Number.isFinite(a[0])&&a[1]===0;
  for(const [id,v] of Object.entries(data)){
    const st=hakubaGauge[id];
    const r=st&&obs?.[st];
    if(!(r&&ok(r.precipitation1h)&&ok(r.precipitation10m))){out[id]=v;continue}
    const wet=r.precipitation1h[0]>0||r.precipitation10m[0]>0;
    const agree=wet?(v.code===61||v.code===71):v.code===3;
    if(agree){out[id]=v;continue}
    // The official word contradicts the gauge: show what the gauge says instead of falling back to the model.
    const temp=ok(r.temp)?r.temp[0]:ok(obs['48141']?.temp)?obs['48141'].temp[0]:null;
    if(!wet)out[id]={...v,code:3,src:'amedas'};
    else if(Number.isFinite(temp))out[id]={...v,code:temp>=1.5?61:71,src:'amedas'};
  }
  return out;
}
async function amedasLatest(){
  try{
    const base='https://www.jma.go.jp/bosai/amedas/data/';
    const t=await fetch(base+'latest_time.txt',{signal:AbortSignal.timeout(4000),cf:{cacheTtl:60}});
    if(!t.ok)return null;
    const at=new Date((await t.text()).trim());
    if(!Number.isFinite(at.getTime())||Date.now()-at.getTime()>40*60000)return null;
    const name=new Date(at.getTime()+32400000).toISOString().slice(0,16).replace(/[-T:]/g,'')+'00';
    const m=await fetch(base+'map/'+name+'.json',{signal:AbortSignal.timeout(5000),cf:{cacheTtl:300}});
    return m.ok?await m.json():null;
  }catch{return null}
}
export async function resortNow(){
  const key='resort-now-v5';
  let data=await recall(key);
  if(!data){
    const results=await Promise.all(Object.entries(sources).map(async ([name,url])=>{
      try{
        const response=await fetch(url,{signal:AbortSignal.timeout(5000),redirect:'manual',cf:{cacheTtl:0}});
        const parsed=response.ok?parseResortNow(name,await response.text()):{};
        return name==='hakuba'&&Object.keys(parsed).length?confirmHakuba(parsed,await amedasLatest()):parsed;
      }catch{return {}}
    }));
    // Prefer a valid Valley report. Use the resort's own station only when absent.
    const local=results[Object.keys(sources).indexOf('happo')];
    data=Object.assign({},...results.filter(r=>r!==local));
    if(!data.happo&&local.happo)data.happo=local.happo;
    await remember(key,data,Object.keys(data).length?180:60);
  }
  return Response.json(data,{headers:{'Cache-Control':'public, max-age=45'}});
}
