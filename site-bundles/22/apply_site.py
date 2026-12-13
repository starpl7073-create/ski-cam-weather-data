"""SNOW EYE 22차: 카드의 지금 기온·눈/비를 우리 공장 예보(now.json)로
- Open-Meteo 현재 날씨가 '이슬비'(1°C)인데 실제 용평은 눈 (12/13 18:45). 공장(슬로프 높이, 젖은 공기 냉각 보정)은 눈.
- Open-Meteo가 강수라고 할 때만, 공장의 지금 시간·중간 높이 값으로 눈(눈 비율 0.5 이상)/비(0.2 이하)를 정함.
- factory-phase.js 를 사이트에 넣고 index.html 끝에 <script> 한 줄 추가.
usage: python apply_site.py <repo root>"""
import sys, pathlib, shutil
root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')
here = pathlib.Path(__file__).resolve().parent
TAG = '<script src="/factory-phase.js?v=1"></script>'
done = 0
for page in [root / 'index.html', root / 'dist' / 'index.html']:
    if not page.exists():
        continue
    shutil.copyfile(here / 'factory-phase.js', page.parent / 'factory-phase.js')
    s = page.read_text(encoding='utf-8')
    if 'factory-phase.js' in s:
        print(f'{page}: already has the script tag'); done += 1; continue
    i = s.rfind('</body>')
    if i < 0:
        print(f'{page}: no </body> found (add {TAG} at the end by hand)'); continue
    page.write_text(s[:i] + TAG + '\n' + s[i:], encoding='utf-8')
    print(f'{page}: script tag added, factory-phase.js copied'); done += 1
for extra in [root / 'public']:
    if extra.is_dir():
        shutil.copyfile(here / 'factory-phase.js', extra / 'factory-phase.js'); print(f'{extra}/factory-phase.js copied')
print('done' if done else 'nothing changed')
