# SKI CAM Weather Data

Public weather data for SKI CAM.
No API keys or private information.

## jma-snow.json

Hourly snow depth from JMA AMeDAS at the nearest snow-measuring station (within 30 km) for each Japanese resort in `data/resorts_jp.json`.
Collected by `.github/workflows/jma-snow.yml` → `scripts/jma_snow.py` (Python standard library only).

- Station values, not slope measurements.
- 出典：気象庁ホームページ（アメダス）のデータを加工して作成
- To add or move a resort, edit `data/resorts_jp.json` (`lat`, `lon`).

## kma-snow.json

Hourly natural snow depth from KMA ASOS (기상청 종관기상관측) at the nearest snow-measuring station (within 40 km) for each Korean resort in `data/resorts_kr.json`.
Collected by `scripts/kma_snow.py`; needs the repository secret `KMA_API_KEY` (기상청 API허브 인증키). Without it the step is skipped.

- Korean resorts run mostly on machine-made snow: these are natural-snow reference values, not slope conditions.
- 출처: 기상청 API허브 (공공누리 제1유형)

## resort-status.json

Official slope open/close counts from Korean resort websites (하이원, 모나 용평, 곤지암, 휘닉스 평창, 오크밸리, 알펜시아, 지산; 비발디파크는 당일 운영 여부만), one request per resort per run.
Collected by `scripts/kr_resort_status.py`. A resort whose page cannot be read keeps its last entry, marked `stale`.
Shown with a link to each resort's official status page.
