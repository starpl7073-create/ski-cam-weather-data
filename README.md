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
Sources so far: Hakuba Valley (10), Shiga Kogen (16), Niseko Grand Hirafu (new snow, depths), Rusutsu, Kiroro, Tomamu, Nozawa Onsen, Ryuoo, Zao Onsen, APPI, Geto Kogen and more — each from its official site.
Collected by `scripts/jp_resort_weather.py`. A source that fails keeps its resorts' last entries, marked `stale`.

## forecast branch — SNOW EYE forecast (ECMWF)

15-day hourly forecast for every SNOW EYE weather point (`data/forecast_points.json`), built from ECMWF IFS open data (0.1°) twice a day by `.github/workflows/ecmwf-forecast.yml` → `scripts/forecast/build.mjs` (Node, no dependencies).
Published to the `forecast` branch, replaced on every run:

- `index.json` — run time, build time, number of points
- `ecmwf/<resort id>.json` — `start` (first hour, Japan time), `z` (model grid height, m), `t` (2 m temperature at that height, 0.1 °C), `rh` (%), `p` (precipitation in the hour, 0.01 mm), `w` (10 m wind, 0.1 m/s), `g` (gust), and `pl`: the air above on the 1000/925/850/700 hPa levels (`gh` height m, `t`, `r` %, `ws` wind) so the slope heights get the model's real temperature, humidity and wind instead of a fixed 0.65 °C per 100 m.

The 36 h after the ECMWF run ends (its open data stops at 360 h) come from NOAA GFS 0.25° (public domain, AWS open-data mirror) moved to the same grid height (`tail` in the file), so day 16 is complete.

SNOW EYE turns this into top/mid/base snow with its own formula. The half-hourly snow-depth workflow starts the build when a new ECMWF run is out.

- 출처: Contains modified ECMWF IFS open data (CC BY 4.0) — https://www.ecmwf.int/en/forecasts/datasets/open-data

## scores/ — SNOW EYE forecast scoring

- `scores/forecast/<run>.json` — each forecast run's daily snowfall at the AMeDAS snow station near each resort (station height), written right after the build.
- `scores/observed/<date>.json` — AMeDAS 24 h snowfall for that Japan day (map at 00:00 JST next day).
- `scores/summary.json` — accuracy by lead day (mean error, observed/forecast ratio, hit rate for ≥5/10/20 cm days), snowy days only (lead 1–3), the snowiest stations and the worst misses. Rebuilt every half hour by the snow-depth workflow.
- `scores/calibration.json` — what the factory applies on its next build. Per resort: from the resort's own reports (below). Per region (hokkaido, tohoku, central, hokuriku_gifu, west; korea stays 1), for resorts without reports: from the reporting resorts of that region (snowy reports, 1 until 5, n / (n + 15), 0.7–2.0). AMeDAS stations sit low and measure snow-depth increase, so their ratio is only a diagnostic (`summary.json` → `amedasRatioDiagnostic`) and never lowers slope snow. The build records `pfactor`/`tbias`; scoring always uses the raw model, so nothing feeds on itself.
- `scores/resort_observed/<date>.json` — each resort's own morning report (24 h new snow, temperature) from `jp-resort-weather.json`, one per resort per day.
- Per resort (in `summary.json` → `resorts`, applied via `calibration.json` → `resorts`): precipitation multiplier from snowy reports (≥3 cm; 1 until 3 reports, pulled towards 1 by n / (n + 8), 0.5–2.5) and temperature bias from reported temperatures whose height is known (base when the page also gives a summit temperature, the summit reading, or a KMA station; 0 until 5 readings, n / (n + 10), ±3 °C). Readings of unknown height are not applied; `thermometerFits` says which height they match best (e.g. Tomamu's single temperature fits the summit, not the base). The 9 km model smooths the mountains away, so this is where slope snow is learned. A resort's own values win over its region's.
- `scores/kr_observed/<date>.json` — Korea: hourly snow depth and temperature at the KMA station near each resort. The rises up to 08:00 (a lower bound of new snow) are scored against the forecast at the station height (`summary.json` → `koreaCheck`); the 08:00 temperature counts for the temperature bias.
