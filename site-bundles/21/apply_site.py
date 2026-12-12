"""SNOW EYE 21차: 눈/비 기준선을 공장과 똑같이 (습구온도 -0.5°C 이하 전부 눈, +1.0°C 이상 전부 비; 예전 0.5 / 2.0).
- 서버 elevation-forecast.mjs (시간별 보기·고도별 예보)와 화면 index.html의 같은 계산을 바꿈.
- 0~2°C에서 비를 눈으로 세던 것(쿠사츠·닛코·나스·마다라오 헛예보)을 고침. 영하는 그대로.
usage: python apply_site.py <repo root>"""
import sys, pathlib, re
root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')
PATTERNS = [
    (re.compile(r'linear\(wetBulb\(t, ?rh\), ?0\.5, ?2\.0\)'), 'linear(wetBulb(t, rh), -0.5, 1.0)'),
    (re.compile(r'elevLinear\(elevWetBulb\(t, ?rh\), ?0\.5, ?2\.0\)'), 'elevLinear(elevWetBulb(t,rh),-0.5,1.0)'),
]
targets = [root / 'elevation-forecast.mjs', root / 'index.html', root / 'dist' / 'index.html']
changed = 0
for p in targets:
    if not p.exists():
        continue
    s = p.read_text(encoding='utf-8')
    n_total = 0
    for rx, rep in PATTERNS:
        s, n = rx.subn(rep, s)
        n_total += n
    if n_total:
        p.write_text(s, encoding='utf-8'); changed += 1
        print(f'{p}: {n_total} place(s) changed')
    elif '-0.5, 1.0' in s or '-0.5,1.0' in s:
        print(f'{p}: already applied')
    else:
        print(f'{p}: no snow/rain line found (check by hand: wet-bulb 0.5 / 2.0)')
if not changed:
    print('nothing changed')
