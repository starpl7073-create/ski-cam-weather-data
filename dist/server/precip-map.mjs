// Read-only map. All origins, products, times and tile bounds are constrained here.
const min=60000, kst=540*min;
const kma='https://www.weather.go.kr', jma='https://www.jma.go.jp/bosai/jmatile/data/';
const digits=t=>new Date(t).toISOString().slice(0,16).replace(/\D/g,'');
function parse(s,zone=0){
  if(!/^\d{12}(00)?$/.test(s))return NaN;
  const t=Date.UTC(+s.slice(0,4),+s.slice(4,6)-1,+s.slice(6,8),+s.slice(8,10),+s.slice(10,12));
  return digits(t)===s.slice(0,12)?t-zone:NaN;
}
const fail=(status=503)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
async function remote(url,ttl){
  const request=(resource,timeout)=>fetch(resource,{redirect:'manual',signal:AbortSignal.timeout(timeout),
    cf:{cacheEverything:true,cacheTtlByStatus:{'200-299':ttl,'400-599':0}}});
  const qpf=url.startsWith('https://vapi.kma.go.kr/BUFD/qpf_ana_img_');
  let r;
  try{
    r=await request(url,qpf?5500:8500);
  }catch(error){
    if(!qpf)throw error;
    // Retry transport errors once with a separate, stable cache key. Same file, run and lead.
    r=await request(url+'?v=1',14000);
  }
  if(!r.ok)throw Error('upstream');
  return r;
}
export function timeline(area,mode,list,now){
  const past=mode==='past', long=mode==='long', kr=area==='kr';
  let frames=[];
  if(kr&&past){
    for(const r of list){
      const t=parse(r.tm,kst);
      if(r.url?.startsWith('/w/cgi-bin/rdr_new/nph-vs_rdr_cmp_img?tm='+r.tm+'&cmp=SFC&obs=HSR&'))frames.push({kind:'obs',base:t,at:t});
    }
  }else if(kr){
    if(list.data?.timetype!=='UTC')return [];
    for(const [day,hm,lead,exists] of list.data.times){
      const base=parse(day+hm);
      if(exists===1&&lead>0&&lead<=(long?360:60)&&lead%(long?30:10)===0)
        frames.push({kind:'qpf',base,at:base+lead*min});
    }
  }else{
    for(const r of list){
      const base=parse(r.basetime),at=parse(r.validtime);
      if(!r.elements?.includes(long?'rasrf':'hrpns'))continue;
      if(long){
        if(!['immed','none'].includes(r.member)||at<=base||(at-base)%(60*min))continue;
        frames.push({kind:r.member==='none'?'late':'early',base,at});
      }else if(past?at===base:at>base&&at<=base+60*min){
        frames.push({kind:past?'radar':'nowc',base,at});
      }
    }
  }
  const byTime=new Map();
  for(const f of frames){
    if(!Number.isFinite(f.at)||!Number.isFinite(f.base)||f.base>now||f.at%(5*min))continue;
    if(past?now-f.at>90*min:now-f.base>(long&&!kr?110:30)*min||f.at<=now||f.at>now+720*min)continue;
    if(!byTime.has(f.at)||byTime.get(f.at).base<f.base)byTime.set(f.at,f);
  }
  frames=[...byTime.values()].sort((a,b)=>a.at-b.at);
  if(past){
    const end=frames.at(-1)?.at;
    if(!end||now-end>20*min)return [];
    return frames.filter(f=>f.at>=end-60*min);
  }
  return frames;
}
export function imageURL(q,now){
  const kind=q.get('kind'),base=Number(q.get('base')),at=Number(q.get('at'));
  if(![base,at].every(t=>Number.isSafeInteger(t)&&t%(5*min)===0&&t>=now-150*min&&t<=now+780*min)||base>now||at<base)return;
  const lead=(at-base)/min;
  if(kind==='obs'&&!lead)
    return kma+'/w/cgi-bin/rdr_new/nph-vs_rdr_cmp_img?tm='+digits(at+kst)+'&cmp=SFC&obs=HSR&qcd=PTY&acc=&aws=1&map=HR&color=C4&legend=1&size=640&zoom_level=0&zoom_x=0000000&zoom_y=0000000&ZRa=200&ZRb=1.6&gis=&rnexdisp=0&griddisp=0&disp=X';
  if(kind==='qpf'&&lead>=10&&lead<=360&&lead%10===0)
    return 'https://vapi.kma.go.kr/BUFD/qpf_ana_img_'+digits(base+kst)+'_m'+String(lead).padStart(3,'0')+'_1453.png';
  const z=Number(q.get('z')),x=Number(q.get('x')),y=Number(q.get('y')),n=2**z;
  if(![4,6,8,10].includes(z)||![x,y].every(Number.isInteger)||x<Math.floor(n*.85)||x>Math.floor(n*.92)||y<Math.floor(n*.35)||y>Math.floor(n*.42))return;
  const hourly=kind==='early'||kind==='late';
  if(!(kind==='radar'&&!lead||kind==='nowc'&&lead>0&&lead<=60&&z<=8||
    hourly&&lead%60===0&&lead>=60&&lead<=(kind==='late'?900:360)&&z<=8))return;
  return jma+(hourly?'rasrf/':'nowc/')+digits(base)+'00/'+(kind==='early'?'immed':'none')+'/'+digits(at)+'00/surf/'+(hourly?'rasrf':'hrpns')+'/'+z+'/'+x+'/'+y+'.png';
}
export async function precipMap(request){
  if(request.method!=='GET')return fail(405);
  const q=new URL(request.url).searchParams,area=q.get('area'),mode=q.get('mode'),now=Date.now();
  try{
    if(q.has('kind')){
      const u=imageURL(q,now);
      if(!u)return fail(400);
      const r=await remote(u,900);
      if(!/^image\/png/i.test(r.headers.get('Content-Type')||''))return fail(502);
      return new Response(r.body,{headers:{'Content-Type':'image/png','Cache-Control':'public, max-age=900','X-Content-Type-Options':'nosniff'}});
    }
    if(!['kr','jp'].includes(area)||!['past','short','long'].includes(mode))return fail(400);
    const url=area==='jp'?jma+({past:'nowc/targetTimes_N1.json',short:'nowc/targetTimes_N2.json',long:'rasrf/targetTimes.json'})[mode]:
      mode==='past'?kma+'/w/wnuri-img/rest/radar/cmp/images.do?data=SFC-HSR&timeTerm=5&leaflet=1&wgis=1&ver='+Math.floor(now/min):
      'https://vapi.kma.go.kr/capi/url/vs_10minutes_rain_timeline.php?tm='+digits(now);
    let frames=timeline(area,mode,await (await remote(url,50)).json(),now);
    // KMA sometimes lists a new cycle while its PNGs are still publishing.
    // Keep an entire, recent run together. Never fill a gap with clear weather.
    if(frames[0]?.kind==='qpf'){
      const first=frames[0];
      try{
        const test=await remote(imageURL(new URLSearchParams(first),now),900);
        if(!/^image\/png/i.test(test.headers.get('Content-Type')||''))throw Error('Not ready');
        await test.arrayBuffer();
      }catch{
        const previous=url.split('?')[0]+'?tm='+digits(first.base-10*min);
        frames=timeline(area,mode,await (await remote(previous,50)).json(),now)
          .filter(f=>f.base===first.base-10*min);
      }
    }
    if(!frames.length)return fail();
    return Response.json({frames,now},{headers:{'Cache-Control':'public, max-age=45'}});
  }catch{return fail()}
}
