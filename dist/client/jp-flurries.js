// Auxiliary evidence for cards only. No changes to alerts, gauges, totals or live counts.
(function(){
  const minute=60000,sky=[0,1,2,3],pixels=new Set(['242,242,255','160,210,255','33,140,255','0,65,255','250,245,0','255,153,0','255,40,0','180,0,104']);
  const recent=(now,at,ms)=>Number.isFinite(at)&&at<=now&&now-at<ms;
  function radar(tile,coords,neighbors={}){
    if(!tile||tile.data.length!==256*256*4)return null;
    const [lat,lon]=coords;
    const x=Math.floor((lon+180)/360*262144)%256;
    const y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*131072)%256;

    let mask=0,near=0;
    for(let v=-2;v<=2;v++)for(let u=-2;u<=2;u++){
      const dx=Math.floor((x+u)/256),dy=Math.floor((y+v)/256);
      const source=dx||dy?neighbors[dx+','+dy]:tile;
      if(!source||source.at!==tile.at||source.data.length!==256*256*4)return null;
      const k=4*(((y+v)&255)*256+((x+u)&255)),d=source.data;
      if(!d[k+3])continue;
      if(d[k+3]!==255||!pixels.has([d[k],d[k+1],d[k+2]].join(',')))return null;
      mask|=1<<((v+2)*5+u+2);
      if(Math.abs(u)<=1&&Math.abs(v)<=1)near++;
    }
    return {at:tile.at,mask,near};
  }
  // Bright narrow vertical streaks appearing against a stable background.
  // Require dispersed changes in BOTH directions to reject stationary lights, timestamps and pans.
  function streaks(a,b){
    if(!a||!b||a.length!==480*270||a.length!==b.length)return false;
    const cells=new Set();let changes=0,count=0;
    for(let y=32;y<190;y++)for(let x=12;x<468;x++){
      const i=y*480+x;
      if(Math.abs(a[i]-b[i])>28)changes++;
      if(a[i]-b[i]<38||a[i]<95||a[i]-a[i-3]<25||a[i]-a[i+3]<25||
        a[i-480]-b[i-480]<28||a[i+480]-b[i+480]<28||
        a[i-960]-b[i-960]<20||a[i+960]-b[i+960]<20)continue;
      if(a[i-4]-b[i-4]>20||a[i+4]-b[i+4]>20)continue;
      count++;cells.add(Math.floor(x/80)+6*Math.floor((y-32)/53));
    }
    return count>=10&&cells.size>=5&&changes<3600;
  }
  function decide(now,item,w,h,a,b,cam,station,repeat){
    if(!w||w._hirafu||w.krFallback||w.krForecastOnly||item?.error||item?.failedAt||
      !recent(now,item?.at,30*minute)||!sky.includes(w.weather_code)||!sky.includes(item.data?.weather_code)||
      !Number.isFinite(w.temperature_2m)||w.temperature_2m> -1||
      !Number.isFinite(w.wind_speed_10m)||w.wind_speed_10m<0||w.wind_speed_10m>=6||
      !h||!Number.isFinite(h.t)||h.t> -10||!Number.isFinite(h.p)||h.p<1||h.p>100||
      !Number.isFinite(h.s)||h.s<90||h.s>100||!recent(now,a?.at,12*minute)||a.at-b?.at!==5*minute)return '';
    if(a.near>=1&&recent(now,cam,8*minute)&&Math.abs(cam-a.at)<=8*minute)return 'camera';
    if(a.near>=2&&b.near>=2&&a.mask!==b.mask)return 'radar';
    if(!a.mask&&!b.mask&&repeat&&recent(now,cam,8*minute)&&recent(now,station?.at,20*minute)&&
       Number.isFinite(station.temp)&&station.temp>=-50&&station.temp<=-1&&
       Number.isFinite(station.humidity)&&station.humidity>=85&&station.humidity<=100&&
       Number.isFinite(station.wind)&&station.wind>=0&&station.wind<6)return 'local';
    if(!a.mask&&!b.mask&&h.p>=5&&h.p<10&&h.s===100&&h.persistent&&w.temperature_2m<=-3)return 'trace';
    return '';
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={radar,streaks,decide};return}
  const observations=new Map(),tiles=new Map(),tracked=new Set();
  const ids=new Set(resorts.filter(x=>x.country==='jp').map(x=>x.id));
  const cams=new Set('cortina ng_norikura gt_norn gt_kawaba hk_karurus_onsen_sanlaiva_ski_area kc_biwako_valley ng_nozawa ni_yuzawa_kogen ng_ninja kc_manba ni_tainai ng_kashimayari happo tsugaike ng_jiigatake'.split(' '));
  async function sample(id,type,lag=0,dx=0,dy=0){
    try{
      const r=await fetch('/api/weather/jp-sensor?type='+type+'&id='+encodeURIComponent(id)+'&lag='+lag+'&dx='+dx+'&dy='+dy,{signal:AbortSignal.timeout(9000)});
      const at=Number(r.headers.get('X-Sample-Time')),cam=type==='cam';
      if(r.status!==200||!recent(Date.now(),at,(cam?8:18)*minute))return null;
      const bitmap=await createImageBitmap(await r.blob());
      const canvas=document.createElement('canvas');
      canvas.width=cam?480:256;canvas.height=cam?270:256;
      const ctx=canvas.getContext('2d');
      try{
        if(cam?(bitmap.width<480||bitmap.height<270||bitmap.width>4096||bitmap.height>3000):(bitmap.width!==256||bitmap.height!==256))return null;
        ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      }finally{bitmap.close()}
      const data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      if(!cam)return {at,data};
      const gray=new Uint8Array(480*270);
      for(let i=0;i<gray.length;i++)gray[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])/4;
      return {at,gray};
    }catch{return null}
  }
  function scan(id,coords,now){
    let o=observations.get(id);
    if(!o){o={};observations.set(id,o)}
    const [lat,lon]=coords;
    const x=Math.floor((lon+180)/360*262144),y=Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)*131072);
    const offsets=p=>p%256<2?[0,-1]:p%256>253?[0,1]:[0];
    const pairs=[];
    for(const dx of offsets(x))for(const dy of offsets(y)){
      const key=(Math.floor(x/256)+dx)+'/'+(Math.floor(y/256)+dy);
      let pair=tiles.get(key);
      if(!pair||!recent(now,pair.time,4*minute)){
        pair={time:now,images:Promise.all([sample(id,'radar',0,dx,dy),sample(id,'radar',1,dx,dy)])};
        tiles.set(key,pair);
      }
      pairs.push({key:dx+','+dy,...pair});
    }
    const version=pairs.map(p=>p.time).join('/');
    if(o.pair!==version){
      o.pair=version;
      Promise.all(pairs.map(p=>p.images)).then(images=>{
        if(o.pair!==version)return;
        const read=lag=>radar(images[0][lag],coords,Object.fromEntries(pairs.map((p,i)=>[p.key,images[i][lag]])));
        o.a=read(0);o.b=read(1);window.drawWeather(id);
      });
    }
    if(cams.has(id)&&!recent(now,o.check,90000)){
      o.check=now;
      sample(id,'cam').then(async frame=>{
        const prev=o.frame;
        if(!frame){o.cam=null;o.frame=null;o.repeat=false;o.before=null}
        else if(!prev||frame.at>prev.at){
          const last=o.cam;
          o.cam=prev&&frame.at-prev.at>=30000&&frame.at-prev.at<=6*minute&&
            streaks(prev.gray,frame.gray)&&streaks(frame.gray,prev.gray)?frame.at:null;
          o.repeat=!!(o.cam&&last&&o.before&&streaks(o.before,frame.gray)&&streaks(frame.gray,o.before));
          o.before=prev?.gray;
          o.frame=frame;
          o.station=null;
          if(o.repeat&&!o.a?.mask&&!o.b?.mask){
            try{
              const r=await fetch('/api/weather/jp-sensor?type=station&id='+encodeURIComponent(id),{signal:AbortSignal.timeout(8000)});
              if(r.status===200)o.station=await r.json();
            }catch{}
          }
        }
        window.drawWeather(id);
      });
    }
    return o;
  }
  function visible(id){
    if(document.hidden)return false;
    if(window.snowValleyIds?.has(id))return true;
    const box=document.getElementById('resort-card-'+id)?.getBoundingClientRect();
    return box&&box.height>0&&box.top<innerHeight+250&&box.bottom> -250;
  }
  window.jpFlurries=(id,item,w)=>{
    if(!ids.has(id)||!weatherCoords[id]||!sky.includes(w?.weather_code)||!item?.data||item.data._hirafu)return w;
    const h=window.jpSnowPhase?.(id),now=Date.now();
    if(!h||!(h.p>=1&&h.p<=100&&h.s>=90&&h.t<=-10&&w.temperature_2m<=-1))return w;
    tracked.add(id);
    const o=visible(id)?scan(id,weatherCoords[id],now):observations.get(id);
    const result=decide(now,item,w,h,o?.a,o?.b,o?.cam,o?.station,o?.repeat);
    if(!result)return w;
    const en=snowEyeLanguage.isEnglish(),trace=result==='trace';
    const label=trace?(en?'❄ Trace forecast':'❄ 미량 예보'):(en?'Flurries possible':'눈발 가능');
    const source=result==='local'?(en?'Webcam + AMeDAS':'웹캠 · AMeDAS'):trace?(en?'Model only':'시간 예보만 해당'):result==='camera'?(en?'Webcam + JMA radar':'웹캠 · JMA 레이더'):'JMA '+(en?'radar':'레이더');
    const hm=new Date((trace?h.updated:result==='local'?o.cam:o.a.at)+9*3600000).toISOString().slice(11,16);
    return {...w,weather_code:trace?w.weather_code:71,krForecastOnly:true,jpHint:label,
      krLabel:trace?(w.krLabel||weatherLabel(w.weather_code)):label,krBase:trace?label:source,krInfo:(trace?label+' · ':'')+source+' · '+hm+' JST'};
  };
  function refresh(){
    if(document.hidden)return;
    for(const id of tracked){
      if(!document.getElementById('resort-card-'+id)){tracked.delete(id);observations.delete(id)}
      else window.drawWeather(id);
    }
    for(const [key,pair] of tiles)if(!recent(Date.now(),pair.time,5*minute))tiles.delete(key);
  }
  setInterval(refresh,30000);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('pageshow',refresh);
})();
