// Comparison only. Reuse current card weather and daily forecast caches.
(()=>{
const bar=document.getElementById('regionBar');
if(!bar||!document.getElementById('grid'))return;
const host=document.createElement('div');
host.hidden=true;
bar.after(host);
const root=host.attachShadow({mode:'open'});
const $=id=>root.getElementById(id);
const groups={
 '나가노': ['하쿠바밸리','Hakuba Valley','ng_jiigatake ng_kashimayari ng_sanosaka goryu ng_hakuba47 happo ng_iwatake tsugaike ng_norikura cortina','지이가타케 카시마야리 사노사카 고류 하쿠바47 핫포원 이와타케 츠가이케 노리쿠라 코르티나','Jiigatake Kashimayari Sanosaka Goryu Hakuba47 Happo-one Iwatake Tsugaike Norikura Cortina'],
 '홋카이도':['니세코','Niseko United','annupuri niseko_village hirafu hanazono','안누푸리 빌리지 히라후 하나조노','Annupuri Village Hirafu Hanazono']
};
const styles=`
*{box-sizing:border-box}
:host{display:block;color:#eefaff;font-size:14px;margin:8px 0}
:host([hidden]),[hidden]{display:none!important}
button,select,a{font:inherit;color:inherit;border:1px solid #305974;background:#0b2944;padding:9px;border-radius:10px;cursor:pointer;text-decoration:none;white-space:nowrap}
button:hover,a:hover{background:#165379}
button:focus-visible,a:focus-visible{outline:2px solid #56e2ff}
#enter{width:100%;color:#69e4ff;font-weight:700}
#panel{padding:9px;background:#061d34;border:1px solid #255779;border-radius:16px;margin-top:8px}
.tools{display:flex;align-items:center;gap:6px}
.end{margin-left:auto}
small{color:#b8d2e7;font-size:11px}
#map{position:relative;border-radius:18px;overflow:hidden;background:#17476a;height:280px;border:1px solid #36607d}#map:after{content:"";position:absolute;top:8%;left:71%;width:24px;height:24px;background:#fff9db;border-radius:50%;box-shadow:0 0 18px #fffce088;pointer-events:none}#map svg{width:100%;height:100%}#map button{position:absolute;transform:translate(-50%,-50%);font-size:13px;font-weight:700;padding:7px 10px;background:#062540ed;box-shadow:0 3px 9px #00183b44;border:1px solid #ecfbff9c}#map button:after{content:'';position:absolute;left:50%;top:100%;transform:translate(-50%,-1px);height:10px;width:10px;border:2px solid white;background:#00a5dc;border-radius:50%}#map button:hover{color:#07233f;background:#65deff}#map aside{position:absolute;bottom:10px;left:12px;font-size:11px;color:#e0f4ff}#map b{position:absolute;top:12px;left:13px;font:700 11px Arial;letter-spacing:2px} .tools{margin:14px 0 10px}.tools .on,.bar .on{color:#65e6ff;border-color:#42caef;background:#0b3755}.grid{display:grid;grid-template-columns: 1.6fr 1fr .8fr .8fr .8fr;align-items:center;width:100%;text-align:right;padding:14px 16px;gap:5px}.grid>:first-child{text-align:left}.grid b{font-size:15px}.grid i{color:#66e6ff;font-style:normal;font-weight:700}.grid span{display:flex;align-items:center;justify-content:flex-end;gap:4px}.grid svg{width:23px;height:23px}.head{color:#9cbad5;font-size:12px;background:#0c233b}.row{border-top:1px solid #203e57;border-radius:0;font-variant-numeric:tabular-nums}.row:nth-child(odd){background:#0d2a45}.row:hover{background:#154468}#list{background:#0a233d;border-radius:16px;overflow:hidden;border:1px solid #244660}.cams{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;padding:10px}.cams a{display:grid;gap:10px;white-space:normal}.cams img{width:100%;border-radius:8px}.cams small{color:#6ee0ff}@media(max-width:560px){main{padding:0 12px 26px}header{height:56px;margin-bottom:8px}h1{font-size:21px}#map{height:243px}#map button{font-size:11px;padding:7px 4px;border-radius:8px}.grid{padding:14px 9px;grid-template-columns:1.6fr 1fr .76fr .76fr .76fr;font-size:13px;gap:2px}.grid b{font-size:13px}.grid svg{width:19px}.head{font-size:11px}.tools button,select,.bar button{padding:9px 8px;font-size:12px}nav{gap:4px}nav button{padding:8px 10px;font-size:13px}#areas button{font-size:12px}.tools{gap:5px}}
@media(max-width:365px){#map button{font-size:10px;padding:7px 2px}.grid b{font-size:12px}.tools button,select{font-size:11px;padding:8px 5px}}

.grid{grid-template-columns:1.55fr 1fr .9fr .9fr .75fr;color:#f3faff}
.row{border:0;border-top:1px solid #284862;background:#0c2741}
.head{color:#b8d9f0}
#map button{min-height:34px}
#map aside{font-size:10px;left:6px}
@media(max-width:420px){#panel{padding:5px}.grid{gap:1px;padding:13px 4px}.grid b{font-size:12px}.tools{gap:3px}.tools button,select{padding:9px 5px;font-size:11px}.head{font-size:10px}.grid span{gap:1px}.grid svg{width:16px}.grid.row{font-size:12px}}
@container (max-width:330px){#map button{font-size:10px;padding:5px 2px}.grid b{font-size:11px}}
#panel{container-type:inline-size}
#review,#legend,#sources{display:block;text-align:center;line-height:1.55;margin-top:6px;word-break:keep-all;text-wrap:balance}
#sources:empty{display:none}
#sources a{display:inline-block;color:#86e4ff;padding:5px 6px;border:0;background:none;text-decoration:underline;text-underline-offset:3px}
.grid{grid-template-columns:minmax(0,1.58fr) minmax(0,1.13fr) repeat(3,minmax(0,1fr));text-align:center;padding-inline:8px}
.grid.row{height:60px;padding-block:0}
.grid.row b{display:flex;flex-direction:column;justify-content:center;line-height:1.35}
.grid.row b small{height:14px;line-height:14px}
.grid.row>span{display:grid;grid-template-columns:19px 3.4ch;gap:2px;justify-content:center;align-items:center;text-align:right}
.grid.row>span>em{display:grid;place-items:center;width:19px;font-style:normal}
.grid.row>span svg{width:18px;height:18px}
.grid.row>span>strong{font-weight:500}
.grid.head>div:not(:first-child){text-align:center}
@container(max-width:345px){.grid{padding-inline:5px;font-size:11px}.grid.head{font-size:10px}.grid.row b{font-size:11px}.grid.row>span{font-size:11px;gap:0}.grid.row>span svg{width:15px}}
.grid .weather-snow-mobile{display:none}
`;
function art(){
let s='<svg viewBox="0 0 720 280" preserveAspectRatio="none"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#12436c"/><stop offset=".5" stop-color="#91daff"/><stop offset="1" stop-color="#fcffff"/></linearGradient></defs><rect width="720" height="280" fill="url(#sky)"/>'
let a=91,rand=()=>((a=a*16807%2147483647)/2147483647)
for(let k=0;k<3;k++){
for(let x=-30;x<840;x+=55+rand()*75){
let y=22+rand()*58+k*37,w=80+rand()*86
s+='<g transform="translate('+x+' '+y+')"><path fill="'+['#a8cee6','#6c9bc1','#42789e'][k]+'" d="M-'+w+' 136L-40 33 -32 32 0 0 22 23 33 26 '+w+' 136Z"/><path fill="#e2f6ff" d="M0 0L-32 32 -40 33 -'+w+' 136 -58 80 -42 54 -50 73 -9 23 -22 53 3 15 30 40 22 23Z"/><path fill="#b6dbee" d="M0 0L8 32 4 28 34 91 23 51 55 82 35 42 27 39 33 26 22 23Z"/></g>'
}}
s+='<path fill="#9cc4dc" d="M0 165Q160 240 320 175T720 160V280H0Z"/>'
for(let i=0;i<700;i++){let x=rand()*720,y=174+rand()*95+17*Math.sin(x/60);s+='<path fill="#194f70" opacity=".65" d="M'+x+' '+y+'l3 10h-6Z"/>'}
s+='<path fill="#103756" d="M0 233Q170 210 340 238T720 220V280H0Z"/>'
return s+'</svg>'}
const bg=art()
let group,items=[],open=false,cam=false,en=false,timer,previous='';
const L=(ko,eng)=>en?eng:ko;
const valid=x=>Number.isFinite(x)&&x>=0?x:null;
const snowReports={
 ng_kashimayari:'https://www.kashimayari.net/snow/',
 ng_hakuba47:'https://hakuba47.co.jp/ja/mountain-report/',
 happo:'https://www.happo-one.jp/',
 ng_iwatake:'https://iwatake-mountain-resort.com/winter/'
};
function read(item){
 const {id}=item, card=document.getElementById('resort-card-'+id);
 const icon=card?.querySelector('.resort-summary-weather');
 const temp=card?.querySelector('.resort-summary-temp')?.textContent||'—';
 const o=snowState.jpWeather.data?.resorts?.[id];
 const stamp=Date.parse(o?.reported_at?.replace(' ','T')+':00+09:00');
 const age=Date.now()-Date.parse(o?.fetched_at_jst);
 const verified=group!==groups['나가노']||Object.hasOwn(o||{},'snowfall_reported_cm');
 const fresh=verified&&o?.status==='ok'&&stamp<=Date.now()&&o.reported_at.slice(0,10)===snowForecastDate()&&age>=0&&age<=6*3600000;
 const cache=homeSnowCache.get(id);
 const offset=homeSnowDayOffset(cache);
 const next=Number.isInteger(offset)&&offset>=0&&homeSnowTotal(id,2)!=null?valid(cache.values[offset+1]):null;
 return {...item,temp,review:fresh&&!!o.snowfall_review,stamp:fresh&&o.snowfall_review?o.reported_at.slice(11,16)+L(' 검토',' *'):fresh?o.reported_at.slice(11,16):'',icon:icon?.innerHTML||'',today:fresh?valid(o.snowfall_today_cm):null,
 next,depth:fresh?valid(o.snow_depth_cm):null,cam:!!webcamLink(item.r)};
}
function paint(){
 if(!open)return;
 const key=$('sort').value;
 const rows=items.filter(i=>document.getElementById('resort-card-'+i.id)).map(read);
 if(key!=='default')rows.sort((a,b)=>(b[key]??-1)-(a[key]??-1));
 const sig=JSON.stringify([cam,key,rows.map(({r,...v})=>v)]);
 if(sig===previous)return;
 previous=sig;
 const hak=group===groups['나가노'];
 $('map').innerHTML=bg+'<b>'+group[1].toUpperCase()+' · '+L('개념도','SCHEMATIC')+'</b><aside>'+
 (hak?L('슬로프 연결　고류 ↔ 47　·　노리쿠라 ↔ 코르티나','Goryu ↔ 47　·　Norikura ↔ Cortina'):'NISEKO UNITED')+'</aside>'+
 rows.map(({id,name,i})=>'<button data-id="'+id+'" style="left:'+(hak?11+i*8.65:16+i*22)+'%;top:'+(i%2?65:36)+'%">'+name+'</button>').join('');
 const missing=cam?[]:rows.filter(x=>snowReports[x.id]&&(x.today===null||x.depth===null));
 $('legend').hidden=cam;
 $('review').hidden=cam||!rows.some(x=>x.review);
 $('sources').innerHTML=missing.length?L('미확인 항목 공홈 확인','Check missing reports')+'<br>'+missing.map(x=>'<a target="_blank" rel="noopener noreferrer" href="'+snowReports[x.id]+'">'+x.name+' ↗</a>').join(''):'';
 const v=x=>x===null?'—':+x.toFixed(1);
 const head=(en?['Resort','Now','New','Tmrw','Depth']:['스키장','현재','오늘 신설','내일 예상','적설']);
 $('list').innerHTML=!rows.length?'—':cam?'<div class="cams">'+rows.map(x=>x.cam?
 '<button data-id="'+x.id+'">'+x.name+' ↗</button>':
 '<button data-site="'+x.id+'" '+(websiteLink(x.r)?'':'disabled')+'>'+x.name+' · '+(websiteLink(x.r)?L('공홈','Site'):'—')+'</button>').join('')+'</div>':
 '<div class="grid head">'+head.map(h=>'<div>'+h+'</div>').join('')+'</div>'+
 rows.map(x=>'<button class="grid row" data-id="'+x.id+'"><b>'+x.name+'<small style="font-weight:400;font-size:10px">'+x.stamp+'</small></b><span><em>'+x.icon+'</em><strong>'+x.temp+'</strong></span><i>'+v(x.today)+'</i><div>'+v(x.next)+'</div><div>'+v(x.depth)+'</div></button>').join('');
}
function refresh(){
 $('sort').hidden=cam;
 $('weather').className=cam?'':'on';
 $('cams').className=cam?'on':'';
 paint();
}
function sync(){
 clearInterval(timer);open=false;cam=false;previous='';window.snowValleyIds=null;
 group=groups[activeRegion];host.hidden=!group||country==='kr';
 if(host.hidden){root.replaceChildren();return}
 en=snowEyeLanguage.isEnglish();
 items=group[2].split(' ').map((id,i)=>({id,i,name:group[en?4:3].split(' ')[i],r:resorts.find(r=>r.id===id)})).filter(x=>x.r);
 const title=group[en?1:0]+' · '+items.length+L('곳',' resorts');
 root.innerHTML='<style>'+styles+'</style><button id="enter" aria-expanded="false">'+title+' ⌄</button><section id="panel" hidden><div id="map"></div><div class="tools"><button id="weather">'+L('날씨 비교','Weather')+'</button><button id="cams">'+L('웹캠 모아보기','Cams')+'</button><select class="end" id="sort" aria-label="'+L('정렬','Sort')+'">'+['default','today','next','depth'].map((k,i)=>'<option value="'+k+'">'+(en?['Map','New','Tomorrow','Depth']:['지도 순서','오늘 신설순','내일 예상순','적설량순'])[i]+'</option>').join('')+'</select><button id="fold" aria-expanded="true">'+L('지도','Map')+' −</button></div><div id="list"></div><small id="legend">'+L('cm · 이름 아래는 오늘 신설·적설 발표 시각 · — 미확인','cm · Times under names are today’s snow reports · — unavailable')+'</small><small id="review" hidden>'+L('검토 · 전일 누적과 맞지 않아 신설 표시 보류','* New snow pending a check against season totals')+'</small><small id="sources"></small></section>';
 $('enter').onclick=()=>{
  open=!open;clearInterval(timer);
  window.snowValleyIds=open?new Set(items.map(x=>x.id)):null;
  $('enter').textContent=title+(open?' ⌃':' ⌄');
  $('enter').setAttribute('aria-expanded',open);
  $('panel').hidden=!open;
  render();
  if(open){
   refresh();
   const hak=group===groups['나가노'];
   let retryAt=0;
   function updateReport(){
    if(document.hidden)return;
    if(hak&&Date.now()>=retryAt){
     retryAt=Date.now()+300000;
     loadSnow('jpWeather',true).then(paint).catch(()=>{});
    }
    paint();
   }
   if(!hak)loadSnow('jpWeather').then(paint).catch(()=>{});
   updateReport();
   timer=setInterval(updateReport,1500);
  }
 };
 $('fold').onclick=()=>{
  const map=$('map');map.hidden=!map.hidden;
  $('fold').textContent=L('지도','Map')+(map.hidden?' +':' −');
  $('fold').setAttribute('aria-expanded',!map.hidden);
 };
 $('weather').onclick=()=>{cam=false;refresh()};
 $('cams').onclick=()=>{cam=true;refresh()};
 $('sort').onchange=paint;
 $('panel').onclick=e=>{
  const btn=e.target.closest('[data-id],[data-site]');
  if(!btn)return;
  const id=btn.dataset.id||btn.dataset.site,r=items.find(x=>x.id===id)?.r;
  if(!r)return;
  if(btn.dataset.site)window.open(websiteLink(r),'_blank','noopener');
  else if(cam&&webcamLink(r))openViewer(id);
  else openForecast(id);
 };
}
window.syncSnowValley=sync;
sync();
})();
