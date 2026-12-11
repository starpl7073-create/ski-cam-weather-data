"""SNOW EYE 20차 화면 수정: 눈 순위 카드를 '가장 많이 온 고도' 기준으로.
- 시즌 누적 카드(17차): 스키장마다 상단·중단·하단 중 가장 많이 내린 고도의 값 (예: 용평은 상단 1440m).
- 예상 강설량 카드(18차가 이미 들어가 있으면): 앞으로 며칠 가장 많이 오는 고도의 값.
- 카드 설명도 '가장 많이 온 고도' / '가장 많이 오는 고도'로.
- 고침: 같은 시간 안에 페이지를 다시 열면 숫자는 우리 값인데 설명이 'Open-Meteo'로 나오던 것 (출처 정보를 숫자와 함께 저장).
usage: python apply_page.py <repo root>"""
import sys, pathlib
root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')

SEASON = [
 # the source of each season total was kept only in memory: after a reload in the same hour the totals came
 # back from the browser cache (ours) but the card said 'Open-Meteo'. Keep it with the totals.
 ("const seasonSource=new Map();",
  "const seasonSource=new Map();\ntry{const saved=JSON.parse(localStorage.getItem('snow-eye-season-source-v1')||'null');if(saved&&Array.isArray(saved.entries))for(const [id,v] of saved.entries)if(v&&Number.isFinite(v.through))seasonSource.set(id,v)}catch{}\nfunction saveSeasonSource(){try{const cutoff=seasonSnowCutoff();localStorage.setItem('snow-eye-season-source-v1',JSON.stringify({entries:[...seasonSource].filter(([,v])=>v.through===cutoff)}))}catch{}}"),
 ("    ids.forEach((id,i)=>seasonSource.set(id,{ours:ours[i],om:Number.isFinite(om[i])?om[i]:null,from,through:cutoff}));",
  "    ids.forEach((id,i)=>seasonSource.set(id,{ours:ours[i],om:Number.isFinite(om[i])?om[i]:null,from,through:cutoff}));\n    saveSeasonSource();"),
 ("    const ours=rows.map(r=>{let v=r.ours[2];(r.next||[]).forEach((x,k)=>{if(Number.isFinite(nextFrom)&&nextFrom+k*hour<=cutoff&&Number.isFinite(x?.[2]))v+=x[2]});return v});",
  "    // the height (top/mid/base) where the most snow fell\n    const ours=rows.map(r=>Math.max(...[0,1,2].map(l=>{let v=Number(r.ours[l])||0;(r.next||[]).forEach((x,k)=>{if(Number.isFinite(nextFrom)&&nextFrom+k*hour<=cutoff&&Number.isFinite(x?.[l]))v+=x[l]});return v})));"),
 ("    ? 'SNOW EYE own forecast (base height) · Open-Meteo before '", "    ? 'SNOW EYE own forecast (snowiest height) · Open-Meteo before '"),
 ("    : 'SNOW EYE 자체 예보 (하단 고도) · '", "    : 'SNOW EYE 자체 예보 (가장 많이 온 고도) · '"),
]
DAILY_OLD = [
 ("          const days=fd.resorts[item.id];\n          const values=Array.isArray(days)?days.map(d=>d?.[2]):null;",
  "          const days=fd.resorts[item.id];\n          // the height (top/mid/base) that gets the most snow over the coming days\n          const level=Array.isArray(days)?[0,1,2].reduce((b,l)=>days.reduce((a,d)=>a+(Number(d?.[l])||0),0)>days.reduce((a,d)=>a+(Number(d?.[b])||0),0)?l:b,2):2;\n          const values=Array.isArray(days)?days.map(d=>d?.[level]):null;"),
 ("'SNOW EYE own forecast (ECMWF, base height) · Forecast snowfall over the next '", "'SNOW EYE own forecast (ECMWF, snowiest height) · Forecast snowfall over the next '"),
 ("'SNOW EYE 자체 예보 (ECMWF, 하단 고도) · 향후 '", "'SNOW EYE 자체 예보 (ECMWF, 가장 많이 오는 고도) · 향후 '"),
]
hit = 0
for p in [root / 'dist' / 'index.html', root / 'index.html']:
    if not p.exists():
        continue
    raw = p.read_text(encoding='utf-8')
    crlf = '\r\n' in raw
    s = raw.replace('\r\n', '\n')
    if 'function factorySeasonData(' not in s:
        sys.exit(f'{p}: 17차(factorySeasonData)가 없어요. 17차를 먼저 적용하세요.')
    if "where the most snow fell" in s:
        print('already applied', p); hit += 1; continue
    for old, new in SEASON:
        n = s.count(old)
        if n != 1:
            sys.exit(f'{p}: anchor found {n} times (need 1): {old[:70]!r}')
        s = s.replace(old, new)
    # 18차가 예전(하단 고도) 판으로 들어가 있으면 같이 바꿈; 새 18차 판이면 이미 같은 내용
    if 'function factorySnowDaily(' in s and 'that gets the most snow over the coming days' not in s:
        for old, new in DAILY_OLD:
            n = s.count(old)
            if n != 1:
                sys.exit(f'{p}: 18차 anchor found {n} times (need 1): {old[:70]!r}')
            s = s.replace(old, new)
    p.write_text(s.replace('\n', '\r\n') if crlf else s, encoding='utf-8')
    print('applied', p); hit += 1
if not hit:
    sys.exit('no index.html found under ' + str(root))
