"""SNOW EYE 18차 화면 수정: '예상 강설량 상위 30곳' 카드를 우리 공장(SNOW EYE 자체 예보) 값으로.
- 공장 forecast/snow-daily.json: 오늘부터 날마다 내릴 눈 [상단, 중단, 하단] 16일치. 스키장마다 상·중·하단 중 가장 많이 오는 고도 값.
- 공장 파일을 못 받거나 18시간 넘게 오래되면 지금처럼 Open-Meteo로 자동 전환.
- 카드 설명: 'SNOW EYE 자체 예보 (ECMWF, 가장 많이 오는 고도) · 향후 N일 예상 신설량 합계'.
usage: python apply_page.py <repo root>"""
import sys, pathlib
root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')

FACTORY_JS = r"""/* Forecast ranking from the SNOW EYE factory: snow per day (Japan time) at base height. */
const SNOW_EYE_DAILY_URL='https://raw.githubusercontent.com/starpl7073-create/ski-cam-weather-data/forecast/snow-daily.json';
let factoryDaily=null,factoryDailyAt=0;
async function factorySnowDaily(){
  try{
    if(!factoryDaily||Date.now()-factoryDailyAt>30*60000){
      const r=await fetch(SNOW_EYE_DAILY_URL,{cache:'no-cache',signal:AbortSignal.timeout(15000)});
      if(!r.ok)return null;
      factoryDaily=await r.json();factoryDailyAt=Date.now();
    }
    const f=factoryDaily;
    if(!f?.resorts||!/^\d{4}-\d{2}-\d{2}$/.test(f.start||'')||Date.now()-Date.parse(f.updated)>18*3600000)return null;
    return f;
  }catch{return null}
}
function homeSnowFromFactory(){return homeSnowSelection().some(r=>homeSnowCache.get(r.id)?.factory)}
"""

LOAD_JS = r"""    async function loadBatch(batch){
      const fd=await factorySnowDaily();
      if(fd){
        const at=Date.now();let used=0;
        for(const item of batch){
          const days=fd.resorts[item.id];
          // the height (top/mid/base) that gets the most snow over the coming days
          const level=Array.isArray(days)?[0,1,2].reduce((b,l)=>days.reduce((a,d)=>a+(Number(d?.[l])||0),0)>days.reduce((a,d)=>a+(Number(d?.[b])||0),0)?l:b,2):2;
          const values=Array.isArray(days)?days.map(d=>d?.[level]):null;
          if(values&&values.length>=7&&values.every(v=>Number.isFinite(v)&&v>=0)){
            homeSnowCache.set(item.id,{values,forecastStart:fd.start,error:false,failures:0,at,lastSuccess:at,fetchedAt:at,retryAt:0,factory:true});used++;
          }
        }
        if(used===batch.length){renderRanking();homeSnowNeedsRender=false;return;}
      }
      if(Date.now()<homeSnowProviderCooldown)return;"""

EDITS = [
 ("let homeSnowUsesEnsemble=false;\nasync function loadHomeSnow(){", FACTORY_JS + "let homeSnowUsesEnsemble=false;\nasync function loadHomeSnow(){"),
 ("    async function loadBatch(batch){\n      if(Date.now()<homeSnowProviderCooldown)return;\n      const url='https://api.open-meteo.com/v1/forecast?latitude='",
  LOAD_JS + "\n      const url='https://api.open-meteo.com/v1/forecast?latitude='"),
 ("['예상 강설량 상위 30곳',english?'Open-Meteo · Standard/GFS models · Forecast snowfall over the next '+homeSnowDays+' days':'Open-Meteo · 일반/GFS 모델 · 향후 '+homeSnowDays+'일 예상 신설량 합계',forecast],",
  "['예상 강설량 상위 30곳',homeSnowFromFactory()?(english?'SNOW EYE own forecast (ECMWF, snowiest height) · Forecast snowfall over the next '+homeSnowDays+' days':'SNOW EYE 자체 예보 (ECMWF, 가장 많이 오는 고도) · 향후 '+homeSnowDays+'일 예상 신설량 합계'):(english?'Open-Meteo · Standard/GFS models · Forecast snowfall over the next '+homeSnowDays+' days':'Open-Meteo · 일반/GFS 모델 · 향후 '+homeSnowDays+'일 예상 신설량 합계'),forecast],"),
]
hit = 0
for p in [root / 'dist' / 'index.html', root / 'index.html']:
    if not p.exists():
        continue
    raw = p.read_text(encoding='utf-8')
    crlf = '\r\n' in raw
    s = raw.replace('\r\n', '\n')
    if 'function factorySnowDaily(' in s:
        print('already applied', p); hit += 1; continue
    for old, new in EDITS:
        n = s.count(old)
        if n != 1:
            sys.exit(f'{p}: anchor found {n} times (need 1): {old[:70]!r}')
        s = s.replace(old, new)
    p.write_text(s.replace('\n', '\r\n') if crlf else s, encoding='utf-8')
    print('applied', p); hit += 1
if not hit:
    sys.exit('no index.html found under ' + str(root))
