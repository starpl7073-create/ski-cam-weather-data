import { recall, remember } from './edge-cache.mjs';

const source='https://www.weather.go.kr/cgi-bin/aws/nph-aws_txt_min_guide_test';
const key='kma-minute-v2';
// Only the precipitation detector is instantaneous. 15/60 min totals can lag.
export function parseMinute(html,now=Date.now()){
  const date=html.match(/class=["']?ehead[^>]*>[^<]*?(\d{4})\.(\d\d)\.(\d\d)\.(\d\d:\d\d)/i);
  if(!date) throw Error('Missing KMA time');
  const at=Date.parse(date[1]+'-'+date[2]+'-'+date[3]+'T'+date[4]+':00+09:00');
  if(!(now-at>=0 && now-at<=600000)) throw Error('Stale KMA time');
  const stations={},conditions={};
  for(const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
    const cells=Array.from(row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>m[1].replace(/<[^>]*>/g,'').trim());
    const [id,,,symbol]=cells;
    if(!/^\d{2,4}$/.test(id)||cells.length<10||!row[1].includes('stn_select('+id+')'))continue;
    if(symbol!=='○'&&symbol!=='●')continue;
    stations[id]=symbol==='●';
    // AWS minute table: instantaneous air temperature and relative humidity.
    if(cells.length===20&&/^-?\d+(?:\.\d+)?$/.test(cells[10])){
      const t=Number(cells[10]),rh=/^\d+$/.test(cells[17])?Number(cells[17]):null;
      if(t>=-50&&t<=50)conditions[id]={t,rh:rh!==null&&rh<=100?rh:null};
    }
  }
  if(!Object.keys(stations).length)throw Error('Missing KMA stations');
  return Object.keys(conditions).length?{at,stations,conditions}:{at,stations};
}

// KMA sends CP949. Convert only the two detector glyphs for UTF-8-only runtimes.
export function decodeMinute(bytes){
  for(let i=0;i<bytes.length-1;i++){
    if(bytes[i]===161 && (bytes[i+1]===219||bytes[i+1]===220)){
      bytes[i]=32;
      bytes[i+1]=bytes[i+1]===219?79:88;
    }
  }
  return new TextDecoder().decode(bytes).replace(/> ([OX])<\/font>/gi,(_,x)=>'>'+(x==='O'?'○':'●')+'</font>');
}

export async function kmaNow(){
  try{
    let data=await recall(key);
    if(!data || Date.now()-data.at>600000){
      const r=await fetch(source,{signal:AbortSignal.timeout(7000),cf:{cacheTtl:0}});
      if(!r.ok)throw Error('KMA unavailable');
      data=parseMinute(decodeMinute(new Uint8Array(await r.arrayBuffer())));
      await remember(key,data,60);
    }
    return Response.json(data,{headers:{'Cache-Control':'public, max-age=30'}});
  }catch{
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
  }
}

// The 735 station is a lower-valley proxy. Do not reuse the summit detector.
export function lowerReading(html,stamp){
  if(!/\b735\s*\(660m\)/.test(html))return null;
  const row=Array.from(html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi),m=>m[1])
    .find(s=>s.includes('stn_tm_select(4135,'+stamp+')'));
  if(!row)return null;
  const cells=Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>m[1].replace(/<[^>]*>/g,'').trim());
  if(cells.length!==16||cells[0]!==stamp.slice(8,10)+':00'||![cells[2],cells[14]].every(x=>/^\d+(\.\d+)?$/.test(x)))return null;
  const mm=Number(cells[2]),rh=Number(cells[14]);
  return rh<=100?{station:735,stamp,mm,rh}:null;
}
// The individual AWS time series can still be blank when the station
// table already contains the same hour's reading. Require exact KST.
export function lowerTable(html,stamp){
  const header=html.match(/class=["']?ehead[^>]*>[^<]*?(\d{4})\.(\d\d)\.(\d\d)\.(\d\d):(\d\d)/i);
  if(header?.slice(1).join('')!==stamp)return null;
  const row=Array.from(html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi),m=>m[1]).find(s=>s.includes('stn_select(735)'));
  if(!row)return null;
  const c=Array.from(row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi),m=>m[1].replace(/<[^>]*>/g,'').trim());
  if(c.length!==20||c[0]!=='735'||c[2]!=='660m'||![c[5],c[17]].every(x=>/^\d+(\.\d+)?$/.test(x)))return null;
  return Number(c[17])<=100?{station:735,stamp,mm:Number(c[5]),rh:Number(c[17])}:null;
}
export async function mujuLower(){
  const stamp=new Date(Date.now()+9*3600000).toISOString().slice(0,13).replace(/\D/g,'')+'00';
  const key='muju735-'+stamp;
  try{
    let value=await recall(key);
    if(!value){
      const read=async(url,parse)=>{
        const r=await fetch(url,{signal:AbortSignal.timeout(10000)});
        if(!r.ok)throw Error();
        const v=parse(new TextDecoder().decode(await r.arrayBuffer()),stamp);
        if(!v)throw Error();
        return v;
      };
      value=await Promise.any([
        read(source+'?'+stamp,lowerTable),
        read('https://www.weather.go.kr/cgi-bin/aws/nph-aws_txt_min_cal_test?'+stamp+'&0&MINDB_60M&735&m&',lowerReading)
      ]);
      await remember(key,value,3600);
    }
    return Response.json(value,{headers:{'Cache-Control':'no-store'}});
  }catch{return new Response(null,{status:503})}
}
