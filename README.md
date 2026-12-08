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

## resort-weather.json

Weather shown on Korean resorts' own official homepages (모나 용평, 알펜시아, 무주 덕유산, 오투리조트), read from the resort's own site only.
Collected by `scripts/kr_resort_weather.py`. A resort whose page cannot be read keeps its last entry, marked `stale`.

## jp-resort-weather.json

Weather and snow depth published on Japanese resorts' official sites, keyed by SNOW EYE resort id.
Sources so far: Hakuba Valley official weather page (10 resorts), Niseko United official weather page (4 areas; the same data endpoint the page itself loads).
Collected by `scripts/jp_resort_weather.py`. A source that fails keeps its resorts' last entries, marked `stale`.
