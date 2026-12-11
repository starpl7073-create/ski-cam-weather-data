"""SNOW EYE 19차 화면 수정: 일본 웹캠을 용평처럼 앱 안에서 바로 영상으로.
- 공장 webcams/jp-youtube-live.json: 일본 스키장 30곳의 YouTube 라이브 카메라(3시간마다 확인, 지워진 영상·임베드 금지는 자동 제외).
- 목록에 있는 스키장은 '웹캠'을 누르면 쿠로다케처럼 앱 안에 카메라 영상(여러 대면 여러 개)이 바로 뜸. 위쪽 '공식 사이트 열기'는 그대로.
- 목록에 없거나 파일을 못 받으면 지금과 똑같이 동작.
usage: python apply_page.py <repo root>"""
import sys, pathlib
root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')

JS = r"""/* Japanese resort webcams that stream on YouTube (SNOW EYE factory list, checked every 3 h). */
let jpYoutubeCams=null;
fetch('https://raw.githubusercontent.com/starpl7073-create/ski-cam-weather-data/main/webcams/jp-youtube-live.json',{cache:'no-cache'})
  .then(r=>r.ok?r.json():null).then(j=>{if(j?.resorts&&typeof j.resorts==='object')jpYoutubeCams=j.resorts}).catch(()=>{});
function openYoutubeCams(r,cams){
  const box=document.getElementById('kurodakeViewer');
  viewerFrame.hidden=true;viewerFrame.removeAttribute('src');
  viewerStill.hidden=true;viewerStill.removeAttribute('src');
  document.getElementById('viewerStillError').hidden=true;
  document.getElementById('viewerName').textContent=r.name+' · Webcam';
  document.getElementById('viewerExternal').href=webcamLink(r);
  box.replaceChildren();box.hidden=false;
  const english=snowEyeLanguage.isEnglish();
  for(const cam of cams.slice(0,4)){
    if(!/^[A-Za-z0-9_-]{11}$/.test(cam?.youtube||''))continue;
    const figure=document.createElement('figure');
    const frame=document.createElement('iframe');
    const caption=document.createElement('figcaption');
    caption.textContent=frame.title=(english?cam.en:cam.ko)||r.name;
    frame.allow='autoplay; fullscreen; picture-in-picture';
    frame.allowFullscreen=true;
    frame.referrerPolicy='strict-origin-when-cross-origin';
    frame.src='https://www.youtube.com/embed/'+cam.youtube+'?autoplay=1&mute=1&playsinline=1';
    figure.append(frame,caption);
    box.append(figure);
  }
  viewer.showModal();
}
"""

EDITS = [
 ("function openViewer(id){const r=resorts.find(x=>x.id===id);if(!r||!webcamLink(r))return;\nif(externalWebcamIds.has(id)||discoveredResortWebcams.has(id)){",
  JS + "function openViewer(id){const r=resorts.find(x=>x.id===id);if(!r||!webcamLink(r))return;\nif(id!=='kurodake'&&Array.isArray(jpYoutubeCams?.[id])&&jpYoutubeCams[id].length){openYoutubeCams(r,jpYoutubeCams[id]);return}\nif(externalWebcamIds.has(id)||discoveredResortWebcams.has(id)){"),
]
hit = 0
for p in [root / 'dist' / 'index.html', root / 'index.html']:
    if not p.exists():
        continue
    raw = p.read_text(encoding='utf-8')
    crlf = '\r\n' in raw
    s = raw.replace('\r\n', '\n')
    if 'function openYoutubeCams(' in s:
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
