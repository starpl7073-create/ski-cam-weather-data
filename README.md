# SKI CAM Weather Data

Public weather data for SKI CAM.
No API keys or private information.

## jma-snow.json

Hourly snow depth from JMA AMeDAS at the nearest snow-measuring station (within 30 km) for each Japanese resort in `data/resorts_jp.json`.
Collected by `.github/workflows/jma-snow.yml` → `scripts/jma_snow.py` (Python standard library only).

- Station values, not slope measurements.
- 出典：気象庁ホームページ（アメダス）のデータを加工して作成
- To add or move a resort, edit `data/resorts_jp.json` (`lat`, `lon`).
