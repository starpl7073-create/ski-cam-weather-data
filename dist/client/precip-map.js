// The radar layer is display-only. It never updates conditions, totals or alerts.
(()=>{
'use strict';
const en=snowEyeLanguage.isEnglish(), tr=(ko,eng)=>en?eng:ko;
const api='/api/weather/precip-map?',minute=60000;
const icon=path=>'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg>';
const cross=icon('M6 6l12 12M18 6L6 18'), reset=icon('M12 2v4m0 12v4M2 12h4m12 0h4M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14M12 11v2');
const radar=icon('M15 3a9 9 0 1 0 6 9M14 7a5 5 0 1 0 3 6M12 12l9-9M11 12h2');
const playIcon='<svg viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="M4 2L18 10 4 18Z"/></svg>';
const open=document.createElement('button');
open.type='button';open.id='pm-open';open.setAttribute('aria-haspopup','dialog');
open.innerHTML=radar+tr('강수 지도','Radar');
function place(){
  if(desktopToolbar.matches)document.querySelector('.language-switch').before(open);
  else viewControls.prepend(open);
}
place();desktopToolbar.addEventListener('change',place);
const dlg=document.createElement('dialog');
dlg.id='pm';dlg.setAttribute('aria-labelledby','pm-title');
const closeLabel=tr('닫기','Close'), searchLabel=tr('스키장 검색','Search resorts');
dlg.innerHTML=`
<div class="pm-map"></div>
<div class="pm-top">
 <button class="pm-round pm-close" aria-label="${closeLabel}" autofocus>${cross}</button>
 <div class="pm-switch pm-glass"><button data-area="kr">${tr('한국','Korea')}</button><button data-area="jp">${tr('일본','Japan')}</button></div>
 <button class="pm-round pm-pins" aria-pressed="true" aria-label="${tr('스키장 위치 표시','Show resorts')}">${icon('M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 0-6 0 3 3 0 1 0 6 0')}</button>
</div>
<div class="pm-search pm-glass">
 <label>${icon('M16 16l5 5M18 10a8 8 0 1 0-16 0 8 8 0 1 0 16 0')}<input type="search" aria-label="${searchLabel}" autocomplete="off" placeholder="${searchLabel}"></label>
 <div class="pm-results" hidden></div>
</div>
<div class="pm-tools pm-glass">
 <button class="pm-fit" aria-label="${tr('전체 보기','Fit resorts')}">${reset}</button>
 <button class="pm-in" aria-label="${tr('확대','Zoom in')}">+</button>
 <button class="pm-out" aria-label="${tr('축소','Zoom out')}">−</button>
</div>
<div class="pm-legend pm-glass"><strong>${tr('강수량','Precip.')}</strong><div><span>${tr('강함','High')}</span><span>${tr('보통','Med')}</span><span>${tr('약함','Low')}</span></div></div>
<div class="pm-bottom">
 <div class="pm-pick pm-flex pm-glass" hidden><div><strong></strong><div class="pm-detail"></div></div><button aria-label="${closeLabel}">${cross}</button></div>
 <div class="pm-status pm-flex pm-glass" role="status" hidden><span></span><button aria-label="${tr('다시 시도','Retry')}">↻</button></div>
 <div class="pm-card pm-glass">
  <div class="pm-flex"><strong id="pm-title" class="pm-title">${tr('강수 지도','Precipitation')}</strong><span class="pm-flag"></span><time class="pm-time"></time></div>
  <div class="pm-player">
   <button data-mode="past">${tr('지난 1시간','Past 1h')}</button>
   <button data-mode="short">${tr('예보 1시간','Next 1h')}</button>
   <button data-mode="long"></button>
  </div>
  <div class="pm-flex pm-scan"><button class="pm-play"></button><div class="pm-track">
    <input type="range" min="0" max="0" step="1" value="0" aria-label="${tr('강수 시각','Map time')}">
    <div class="pm-flex pm-axis"><span></span><span></span><span></span></div>
  </div></div>
  <div class="pm-note"><a target="_blank" rel="noopener noreferrer"></a> · ${tr('가공 · 비·눈 포함','Adapted · Rain & snow')} · <span></span></div>
 </div>
 <span class="pm-credit">Terrain © Esri, USGS, TANA, DeLorme, NPS</span>
</div>`;
document.body.append(dlg);window.snowEyeDialogScroll?.bind(dlg);
const $=s=>dlg.querySelector(s), all=s=>[...dlg.querySelectorAll(s)];
const slider=$('input[type=range]'),search=$('.pm-search input'),results=$('.pm-results');
const spots=resorts.filter(r=>!r.closed&&!r.unverified&&weatherCoords[r.id]?.every(Number.isFinite));
const name=r=>en?englishResortNames[r.id]||r.name:r.name;
let map,pins,places,area,selected,mode,frames=[],index=0,playing=false,visible=true;
let generation=0,request=0,tick,refresh,controller,layer,ready=false;
const cache=new Map(), clock=t=>new Date(t+540*minute).toISOString().slice(11,16);
const stamp=t=>new Date(t+540*minute).toISOString().slice(5,16).replace('-','/').replace('T',' ');
const current=()=>spots.filter(r=>r.country===area);
function status(msg='',retry=false){
  $('.pm-status').hidden=!msg;$('.pm-status span').textContent=msg;$('.pm-status button').hidden=!retry;
}
function hideSearch(){results.hidden=true;search.blur()}
function closePick(){selected=null;$('.pm-pick').hidden=true}
function pick(r){
  hideSearch();search.value='';selected=r;visible=true;
  const w=currentPrecipitationWeather(r.id),kind=precipitationKind(w);
  $('.pm-pick strong').textContent=name(r);
  $('.pm-detail').textContent=[tr('현재 날씨','Current'),Number.isFinite(w?.temperature_2m)?Math.round(w.temperature_2m)+'°C':'—',
    kind==='snow'?tr('❄ 눈','❄ Snow'):kind==='rain'?tr('☂ 비','☂ Rain'):w?.weather_code===68?tr('진눈깨비','Sleet'):''].filter(Boolean).join('  ');
  $('.pm-pick').hidden=false;
  map.setView(weatherCoords[r.id],Math.max(map.getZoom(),10),{animate:false});
  mark();
}
function choices(list){
  results.replaceChildren();results.hidden=false;results.scrollTop=0;
  for(const r of list){
    const b=document.createElement('button');b.textContent=name(r);
    b.onclick=()=>pick(r);results.append(b);
  }
  if(!list.length)results.textContent=tr('검색 결과가 없어요','No results');
}
function searchList(){
  const q=search.value.toLowerCase().replace(/\s/g,'');
  choices(current().filter(r=>[r.name,r.id,englishResortNames[r.id]].join(' ').toLowerCase().replace(/\s/g,'').includes(q)));
}
search.onfocus=search.oninput=searchList;
search.onkeydown=e=>{
  if(e.key==='Enter')results.querySelector('button')?.click();
  if(e.key==='Escape'&&!results.hidden){e.preventDefault();hideSearch()}
};
dlg.addEventListener('pointerdown',e=>{if(!e.target.closest('.pm-search'))hideSearch()});
$('.pm-pick button').onclick=()=>{closePick();mark()};
function mark(){
  if(!map||!pins)return;
  pins.clearLayers();places.clearLayers();
  $('.pm-pins').setAttribute('aria-pressed',String(visible));
  const groups=[],bounds=map.getBounds().pad(.15);
  for(const r of visible?current().sort((a,b)=>Number(b===selected)-Number(a===selected)):[]){
    const ll=weatherCoords[r.id];if(!bounds.contains(ll))continue;
    const p=map.latLngToContainerPoint(ll);
    const near=groups.find(g=>g.p.distanceTo(p)<28);
    if(near&&!near.items.includes(selected)){near.items.push(r);continue}
    groups.push({p,ll,items:[r]});
  }
  const busy=groups.map(g=>g.p);
  for(const [lat,lon,ko,eng] of regionMapReferencePlaces){
    if(!bounds.contains([lat,lon]))continue;
    const p=map.latLngToContainerPoint([lat,lon]);
    if(p.x<24||p.x>map.getSize().x-24||p.x<92&&p.y<282)continue;
    if(busy.some(b=>Math.abs(b.x-p.x)<(en?44:31)&&Math.abs(b.y-p.y)<19))continue;
    busy.push(p);
    const city=L.divIcon({className:'pm-city',html:'<span>'+tr(ko,eng)+'</span>',iconSize:[0,0]});
    L.marker([lat,lon],{icon:city,interactive:false,keyboard:false}).addTo(places);
  }
  for(const g of groups){
    const size=g.items.length,active=g.items.includes(selected);
    const label=size===1?name(g.items[0]):size+tr('개 스키장',' resorts');
    const symbol=L.divIcon({className:'pm-pin'+(active?' pm-on':''),iconSize:[30,30],
      html:size===1?'<span></span>':'<b>'+size+'</b>'});
    if(active||size===1&&(area==='kr'||map.getZoom()>=10)&&g.p.x>35&&g.p.x<map.getSize().x-35&&!busy.some(b=>b!==g.p&&Math.abs(b.x-g.p.x)<70&&Math.abs(b.y-(g.p.y+19))<23)){
      const tag=document.createElement('span');
      tag.textContent=label;
      const icon=L.divIcon({className:'pm-city pm-tag',html:tag,iconSize:[0,0]});
      L.marker(g.ll,{icon,interactive:false,keyboard:false,zIndexOffset:active?1300:-50}).addTo(places);
    }
    L.marker(g.ll,{zIndexOffset:active?1200:0,icon:symbol,title:label,alt:label,keyboard:true}).addTo(pins).on('click',()=>{
      if(size===1)return pick(g.items[0]);
      if(map.getZoom()>=11)return choices(g.items);
      map.fitBounds(g.items.map(r=>weatherCoords[r.id]),{padding:[65,85],maxZoom:12,animate:false});
    }).on('add',e=>e.target.getElement().setAttribute('aria-label',label));
  }
}
function fit(){
  if(!map)return;
  closePick();
  map.fitBounds(current().map(r=>weatherCoords[r.id]),{paddingTopLeft:[area==='kr'?83:50,145],paddingBottomRight:[60,Math.min(227,innerHeight*.36)],maxZoom:9,animate:false});
}
$('.pm-pins').onclick=()=>{visible=!visible;if(!visible)closePick();mark()};
$('.pm-in').onclick=()=>map?.zoomIn();
$('.pm-out').onclick=()=>map?.zoomOut();
$('.pm-fit').onclick=fit;
$('.pm-close').onclick=()=>dlg.close();
// KMA kmap.bb.js radar.extent uses a WGS84 Lambert conformal conic, 30/60N, 126E.
// Inverse sample the source for each pixel on a Web Mercator canvas. Cache geometry only.
let krLookup;
const krBounds=[[30.6,120.5],[40.4,133.2]],side=768;
function koreaGrid(){
  const rad=Math.PI/180,e=.08181919084262149;
  const m=p=>Math.cos(p)/Math.sqrt(1-(e*Math.sin(p))**2);
  const t=p=>Math.tan(Math.PI/4-p/2)/Math.pow((1-e*Math.sin(p))/(1+e*Math.sin(p)),e/2);
  const a=30*rad,b=60*rad,n=Math.log(m(a)/m(b))/Math.log(t(a)/t(b));
  const origin=6378137*m(a)/(n*t(a)**n);
  const lookup=new Int32Array(side*side).fill(-1);
  const merc=y=>Math.asinh(Math.tan(y*rad)),top=merc(40.4),h=top-merc(30.6);
  const angles=Array.from({length:side},(_,x)=>n*rad*(120.5+(x+.5)*12.7/side-126));
  const sin=angles.map(Math.sin),cos=angles.map(Math.cos);
  for(let y=0;y<side;y++){
    const lat=Math.atan(Math.sinh(top-h*(y+.5)/side)),rho=origin*t(lat)**n;
    for(let x=0;x<side;x++){
      const u=(rho*sin[x]+440000)/1024000,v=(4821382.721216239-origin+rho*cos[x])/1024000;
      if(u>=0&&u<1&&v>=0&&v<1)lookup[y*side+x]=(Math.floor(u*65536)|(Math.floor(v*65536)<<16));
    }
  }
  return lookup;
}
// Keep the seven light KMA bands distinct. JMA uses the same blue scale
// at its three native levels. Leave dry and unknown pixels transparent.
const palette=[
  [59,211,255,188],[16,177,255,208],[0,140,255,224],
  [24,105,255,230],[48,80,255,232],[71,61,252,234],[94,53,248,235],
  [119,60,250,235],[159,74,247,226],[233,87,163,237],[255,174,90,246],[255,223,94,250],[255,250,211,255]];
const ramps=[
 ['00c8ff 009bf5 0033f5 00ff00 00be00 008c00 005a00 ffff00 ffe100 ffdc1f f9cd00 e0b900 ccaa00 ff6600 ff3200 d20000 b40000 e0a9ff c969ff b329ff 9300e4 b3b4de 4c4eb1 000390 333333',[0,1,2,3,4,5,6,7,7,7,7,7,7,8,8,9,9,10,10,11,11,11,12,12,12]],
 ['f2f2ff a0d2ff 218cff 0041ff faf500 ff9900 ff2800 b40068',[0,2,4,8,9,10,11,12]]
].map(([s,seq])=>new Map(s.split(' ').map((c,i)=>[parseInt(c,16),palette[seq[i]]])));
function paint(img,kr){
  const input=document.createElement('canvas'),output=document.createElement('canvas');
  const w=img.naturalWidth,size=kr?side:256;
  if(img.naturalHeight!==w||!(kr?[640,1453]:[256]).includes(w))throw Error('Unexpected grid');
  input.width=input.height=w;output.width=output.height=size;
  const src=input.getContext('2d'),ctx=output.getContext('2d');
  src.drawImage(img,0,0);
  const pixels=src.getImageData(0,0,w,w).data,rgba=ctx.createImageData(size,size);
  const ramp=ramps[kr?0:1];
  if(kr&&!krLookup)krLookup=koreaGrid();
  for(let i=0;i<size*size;i++){
    let j=i*4;
    if(kr){
      const pos=krLookup[i];if(pos===-1)continue;
      j=4*(Math.floor((pos&65535)*w/65536)+w*Math.floor((pos>>>16)*w/65536));
    }
    if(!pixels[j+3])continue;
    const rgb=pixels[j]*65536+pixels[j+1]*256+pixels[j+2];
    const color=ramp.get(rgb);
    if(color)rgba.data.set(color,4*i);
  }
  ctx.putImageData(rgba,0,0);input.width=input.height=0;
  return output;
}
function tiles(f){
  // Restrict requests to the provider footprint, never the user's viewport.
  const zoom=map.getZoom(),bounds=map.getBounds();
  const coverage=area==='kr'?krBounds:[[30,127],[46.8,147]];
  if(!bounds.intersects(coverage))return [];
  if(area==='kr')return [{bounds:krBounds,key:api+new URLSearchParams(f)}];
  let z=zoom<5.9?4:zoom<8?6:zoom>=10&&f.kind==='radar'?10:8;
  if(f.kind==='late')z=Math.min(6,z);
  const list=[];
  for(;;z-=2){
    const nw=map.project(bounds.getNorthWest(),z).divideBy(256).floor();
    const se=map.project(bounds.getSouthEast(),z).divideBy(256).floor();
    if((se.x-nw.x+1)*(se.y-nw.y+1)>16&&z>4)continue;
    for(let x=nw.x;x<=se.x;x++)for(let y=nw.y;y<=se.y;y++){
      const box=L.latLngBounds(map.unproject([x*256,y*256],z),map.unproject([(x+1)*256,(y+1)*256],z));
      if(!box.intersects(coverage))continue;
      list.push({bounds:box,key:api+new URLSearchParams({...f,z,x,y})});
    }
    return list;
  }
}
function raster(key){
  if(cache.has(key))return cache.get(key);
  const kr=area==='kr',signal=controller.signal;
  const pending=(async()=>{
    const response=await fetch(key,{signal});
    if(!response.ok)throw Error('Image failed');
    const src=URL.createObjectURL(await response.blob());
    try{
      const img=new Image();img.src=src;await img.decode();
      if(signal.aborted)throw Error('Cancelled');
      return paint(img,kr);
    }finally{URL.revokeObjectURL(src)}
  })();
  cache.set(key,pending);
  pending.catch(()=>{if(cache.get(key)===pending)cache.delete(key)});
  while(cache.size>(kr?15:130))cache.delete(cache.keys().next().value);
  return pending;
}
function stop(){
  playing=false;clearTimeout(tick);
  $('.pm-play').innerHTML=playIcon;$('.pm-play').setAttribute('aria-label',tr('재생','Play'));
}
function start(){
  if(!ready||frames.length<2)return;
  playing=true;
  $('.pm-play').innerHTML=icon('M8 5v14M16 5v14');$('.pm-play').setAttribute('aria-label',tr('일시 정지','Pause'));
  renderFrame((index+1)%frames.length);
}
function clearLayer(){
  if(layer)layer.remove();layer=null;
}
function progress(i){
  slider.value=String(i);slider.style.setProperty('--pct',100*i/Math.max(1,frames.length-1)+'%');
  slider.setAttribute('aria-valuetext',stamp(frames[i].at));
}
async function renderFrame(i){
  clearTimeout(tick);
  if(!map||!frames[i])return;
  const id=++request,f=frames[i],items=tiles(f);
  index=i;
  const delay=setTimeout(()=>{if(id===request)status(tr('강수 영상 불러오는 중…','Loading precipitation…'))},450);
  const data=await Promise.allSettled(items.map(o=>raster(o.key)));
  clearTimeout(delay);if(id!==request)return;
  clearLayer();status();
  const group=L.layerGroup();
  const Overlay=L.ImageOverlay.extend({_initImage(){
    this._image=this._url;
    this._image.className='leaflet-image-layer '+(this._zoomAnimated?'leaflet-zoom-animated':'');
    this._image.style.pointerEvents='none';
  }});
  data.forEach((d,j)=>{
    if(d.status==='fulfilled')group.addLayer(new Overlay(d.value,items[j].bounds));
  });
  const count=group.getLayers().length;
  if(count)layer=group.addTo(map);
  progress(i);$('.pm-time').textContent=stamp(f.at);
  $('.pm-note span').textContent=mode==='past'?tr('현지 시각','Local time'):clock(f.base)+tr(' 기준',' run');
  if(!items.length){
    status(tr('강수 자료 범위 밖입니다. 전체 보기로 돌아갈 수 있어요.','Outside radar coverage. Use Fit resorts to return.'));
    stop();return;
  }
  if(count!==items.length){
    status(count?tr('일부 구역 수신 실패','Partial coverage'):tr('강수 영상 수신 실패','Map data unavailable'),true);
    stop();return;
  }
  if(playing){
    for(let k=1;k<=2;k++)for(const p of tiles(frames[(i+k)%frames.length]))raster(p.key);
    tick=setTimeout(()=>renderFrame((i+1)%frames.length),i===frames.length-1?1400:680);
  }
}
function cancel(){
  ++generation;++request;stop();clearTimeout(refresh);
  controller?.abort();cache.clear();clearLayer();frames=[];ready=false;
}
function buttons(){
  all('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
  all('[data-area]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.area===area)));
  $('[data-mode=long]').textContent=tr('예보 ','Next ')+(area==='kr'?6:12)+tr('시간','h');
  const link=$('.pm-note a');
  link.textContent=area==='kr'?tr('기상청','KMA'):tr('일본 기상청','JMA');
  link.href=area==='kr'?'https://www.weather.go.kr/w/image/'+(mode==='past'?'radar.do':'vshrt/rain.do'):
    'https://www.jma.go.jp/bosai/'+(mode==='long'?'kaikotan':'nowc')+'/';
  $('.pm-flag').textContent=mode==='past'?tr('레이더','Radar'):tr('강수 예보','Forecast');
}
async function load(resume=false){
  cancel();buttons();
  const version=generation;
  controller=new AbortController();
  slider.disabled=$('.pm-play').disabled=true;
  slider.value='0';slider.style.setProperty('--pct','0%');
  $('.pm-time').textContent='—';$('.pm-note span').textContent='KST / JST';
  all('.pm-axis span').forEach(s=>s.textContent='—');
  status(tr('지도 불러오는 중…','Loading map…'));
  refresh=setTimeout(()=>{if(dlg.open)load(playing)},5*minute);
  try{
    const r=await fetch(api+'area='+area+'&mode='+mode,{signal:controller.signal,cache:'no-cache'});
    if(!r.ok)throw Error('No data');
    const payload=await r.json();
    if(version!==generation)return;
    frames=payload.frames;
    if(!frames?.length||Date.now()-payload.now>5*minute)throw Error('Stale');
    slider.max=frames.length-1;slider.disabled=$('.pm-play').disabled=frames.length<2;
    all('.pm-axis span').forEach((s,i)=>s.textContent=clock(frames[Math.round(i*(frames.length-1)/2)].at));
    ready=true;
    const initial=mode==='past'?frames.length-1:0;
    if(resume&&frames.length>1&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      index=(initial+frames.length-1)%frames.length;start();
    }else renderFrame(initial);
  }catch{
    if(version===generation){status(tr('최신 강수 자료를 받지 못했어요','No recent data'),true);stop()}
  }
}
function chooseArea(key){
  area=key;search.value='';hideSearch();visible=true;
  if(!map){buttons();return}
  ready=false;
  fit();mark();load();
}
all('[data-area]').forEach(b=>b.onclick=()=>chooseArea(b.dataset.area));
all('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;if(map)load(true);else buttons()});
slider.oninput=()=>{stop();renderFrame(Number(slider.value))};
$('.pm-play').onclick=()=>playing?stop():start();
$('.pm-status button').onclick=()=>map?load():init();
async function init(){
  const version=++generation;
  status(tr('지도 불러오는 중…','Loading map…'));buttons();
  slider.disabled=$('.pm-play').disabled=search.disabled=true;
  try{
    await loadRegionMapRenderer('raster');
    if(version!==generation||!dlg.open)return;
    map=L.map($('.pm-map'),{
      dragging:true,touchZoom:true,
      // Limit latitude to the Mercator grid. Adjacent world copies allow east/west wrapping.
      maxBounds:[[-85.05112878,-540],[85.05112878,540]],
      zoomControl:false,attributionControl:false,minZoom:4,maxZoom:13,zoomSnap:.25,zoomAnimation:false,fadeAnimation:false});
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Terrain_Base/MapServer/tile/{z}/{y}/{x}',{maxZoom:13,maxNativeZoom:9,className:'pm-base'}).addTo(map);
    pins=L.layerGroup().addTo(map);places=L.layerGroup().addTo(map);
    map.on('moveend',()=>{
      // Keep pins and radar in the same world copy after crossing the date line.
      const center=map.getCenter();
      if(Math.abs(center.lng)>180){
        map.setView(center.wrap(),map.getZoom(),{animate:false,reset:true});
        return;
      }
      mark();
      if(ready)renderFrame(index);
    });
    search.disabled=false;
    chooseArea(area);
  }catch{map?.remove();map=null;status(tr('지도를 불러오지 못했어요','Map unavailable'),true)}
}
open.onclick=()=>{
  area=country==='jp'?'jp':'kr';mode='past';stop();dlg.showModal();init();
};
dlg.onclose=()=>{cancel();map?.remove();map=null;closePick();hideSearch()};
document.addEventListener('visibilitychange',()=>{
  if(!dlg.open||!map)return;
  if(document.hidden)stop();else load();
});
function direct(){
  if(location.hash!=='#radar'&&location.hash!=='#radar-jp')return;
  if(!dlg.open)open.click();
  chooseArea(location.hash==='#radar-jp'?'jp':'kr');
}
window.addEventListener('hashchange',direct);
direct();
})();
