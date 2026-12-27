// Same-origin, fixed upstreams only. No arbitrary URLs, historical queries or D1 writes.
const jma='https://www.jma.go.jp/bosai/jmatile/data/nowc/';
const cameras=new Map(Object.entries({
  cortina:'https://livecam-web.vill.otari.nagano.jp/pics/recent/cortinaL.jpg',
  ng_norikura:'https://livecam-web.vill.otari.nagano.jp/pics/recent/norikuraL.jpg',
  gt_norn:'https://www.norn.co.jp/home/tmp/norn.jpg',
  gt_kawaba:'https://livecam.kannet.ne.jp/kawaba-sky/kawaba-ch4.jpg',
  hk_karurus_onsen_sanlaiva_ski_area:'https://sanlaiva.com/livecam/cam1/sanlaivaimg01_bk.jpg',
  kc_biwako_valley:'https://www.biwako-valley.com/cameradata/livecamera01.jpg',
  ng_nozawa:'https://nozawaski.sakura.ne.jp/livecam/yamabiko.jpg',
  ni_yuzawa_kogen:'https://www.yuzawakogen.com/tips/livecam/nunobaEW1.jpg',
  ng_ninja:'https://rewild-ninja-snow-highland.com/131_suzaka-minenohara01.jpg',
  kc_manba:'https://www.manba-ski.jp/livecamera/livecamera.jpg',
  ni_tainai:'https://9ronin.jp/tainaiski/php/img/01/01/current.jpg',
  ng_kashimayari:'https://i.ytimg.com/vi/4F0Y_9SO3-0/maxresdefault_live.jpg',
  happo:'https://i.ytimg.com/vi/BHo4tHKIDow/maxresdefault_live.jpg',
  tsugaike:'https://i.ytimg.com/vi/2yuXHxRIBBY/maxresdefault_live.jpg',
  ng_jiigatake:'channel'
}));
function upstream(url,ttl){
  return fetch(url,{redirect:'manual',signal:AbortSignal.timeout(5000),
    cf:{cacheEverything:true,cacheTtlByStatus:{'200-299':ttl,'400-599':0}}});
}
const missing=()=>new Response(null,{status:204,headers:{'Cache-Control':'no-store'}});
export async function jpSensor(request,catalog){
  const q=new URL(request.url).searchParams, id=q.get('id'),place=catalog.get(id);
  if(request.method!=='GET'||!place||place.longitude<129||place.latitude<30)return new Response(null,{status:400});
  const now=Date.now(),type=q.get('type');
  let url,at,mime,ttl;
  try{
    if(type==='station')return await nearStation(id,now);
    if(type==='cam'){
      url=cameras.get(id);
      if(!url)return missing();
      if(url==='channel'){
        const page=await upstream('https://www.youtube.com/channel/UCku4SwzWL8LLDFm4f8twlsQ/live',600);
        const target=page.headers.get('location')||'';
        const direct=target.match(/^(?:https:\/\/www\.youtube\.com)?\/watch\?v=([\w-]{11})(?:&|$)/)?.[1];
        if(!page.ok&&!direct)return missing();
        const video=direct||(await page.text()).match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})"/)?.[1];
        if(!video)return missing();
        url='https://i.ytimg.com/vi/'+video+'/maxresdefault_live.jpg';
      }
      mime='image/jpeg';ttl=60;
    }else if(type==='radar'){
      const lag=q.get('lag');
      if(!['0','1'].includes(lag))return missing();
      // Accept adjoining tiles only if the five-pixel window actually crosses that edge.
      const px=Math.floor((place.longitude+180)/360*262144);
      const py=Math.floor((1-Math.asinh(Math.tan(place.latitude*Math.PI/180))/Math.PI)*131072);
      const dx=Number(q.get('dx')),dy=Number(q.get('dy'));
      const allowed=(p,d)=>d===0||(d===-1&&p%256<2)||(d===1&&p%256>253);
      if(!allowed(px,dx)||!allowed(py,dy))return missing();
      const latest=await upstream(jma+'targetTimes_N1.json',55);
      if(!latest.ok)return missing();
      const s=(await latest.json()).find(r=>r.elements?.includes('hrpns')&&r.basetime===r.validtime)?.basetime;
      if(!/^\d{14}$/.test(s))return missing();
      const top=Date.UTC(+s.slice(0,4),s.slice(4,6)-1,+s.slice(6,8),+s.slice(8,10),+s.slice(10,12));
      if(!(now>=top&&now-top<=720000))return missing();
      at=top-Number(lag)*300000;
      const t=new Date(at).toISOString().slice(0,19).replace(/\D/g,'');
      const x=Math.floor(px/256)+dx;
      const y=Math.floor(py/256)+dy;
      url=jma+t+'/none/'+t+'/surf/hrpns/10/'+x+'/'+y+'.png';
      mime='image/png';ttl=900;
    }else return missing();
    const r=await upstream(url,ttl);
    if(!r.ok||r.headers.get('content-type')?.split(';')[0]!==mime||Number(r.headers.get('content-length'))>1500000)return missing();
    if(type==='cam'){
      at=Date.parse(r.headers.get('last-modified'));
      if(!(at<=Date.now()&&Date.now()-at<480000))return missing();
    }
    const bytes=await r.arrayBuffer();
    if(bytes.byteLength>1500000)return missing();
    return new Response(bytes,{headers:{'Content-Type':mime,'X-Content-Type-Options':'nosniff',
      'Cross-Origin-Resource-Policy':'same-origin','X-Sample-Time':String(at),'Cache-Control':'private, max-age=45'}});
  }catch{return missing()}
}

// AMeDAS stations within 8 km with temperature, humidity and wind. Never substitute an adjacent resort.
const station=new Map(Object.entries({
  ng_jiigatake:48191,ng_kashimayari:48191,happo:48141,tsugaike:48141,
  gt_norn:42091,hk_karurus_onsen_sanlaiva_ski_area:21312,kc_biwako_valley:60116,
  ng_nozawa:48031,ni_yuzawa_kogen:54841
}));
export async function nearStation(id,now){
  const n=station.get(id);
  if(!n)return missing();
  const base='https://www.jma.go.jp/bosai/amedas/data/';
  const time=await upstream(base+'latest_time.txt',90);
  if(!time.ok)return missing();
  const at=Date.parse((await time.text()).trim());
  if(!(at<=now&&now-at<=1200000))return missing();
  const t=new Date(at+32400000).toISOString().slice(0,19).replace(/\D/g,'');
  const r=await upstream(base+'map/'+t+'.json',600);
  if(!r.ok)return missing();
  const row=(await r.json())[n];
  if(!['temp','humidity','wind'].every(k=>row?.[k]?.[1]===0&&Number.isFinite(row[k][0])))return missing();
  return Response.json({at,station:n,temp:row.temp[0],humidity:row.humidity[0],wind:row.wind[0]},
    {headers:{'Cache-Control':'private, max-age=90'}});
}
