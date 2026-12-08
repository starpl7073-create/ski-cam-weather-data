#!/usr/bin/env python3
"""Collect JMA AMeDAS snow-depth observations near each Japanese ski resort.

Writes jma-snow.json. Standard library only, so it runs on a bare GitHub runner.

Source: 気象庁ホームページ (AMeDAS). The JSON paths used here are the ones the
JMA website itself loads; they are not a documented API and may change, so every
step fails loudly and the previous jma-snow.json is kept when anything is off.
"""
import json
import math
import os
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = os.environ.get("JMA_BASE", "https://www.jma.go.jp/bosai/amedas")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESORTS = os.path.join(ROOT, "data", "resorts_jp.json")
OUTPUT = os.environ.get("JMA_OUTPUT", os.path.join(ROOT, "jma-snow.json"))
MAX_KM = float(os.environ.get("JMA_MAX_KM", "30"))
JST = timezone(timedelta(hours=9))
# Elements copied per station. Each value in the map file is [value, quality flag].
FIELDS = {
    "snow": "snow_depth_cm",
    "snow1h": "snowfall_1h_cm",
    "snow6h": "snowfall_6h_cm",
    "snow12h": "snowfall_12h_cm",
    "snow24h": "snowfall_24h_cm",
    "temp": "temperature_c",
}
# 0 = normal, 1 = near-normal (usable). Anything else is treated as missing.
GOOD_FLAGS = {0, 1}
ATTRIBUTION = "出典：気象庁ホームページ（アメダス）のデータを加工して作成"


def fetch(path, retries=3):
    url = BASE.rstrip("/") + "/" + path
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ski-cam-weather-data (GitHub Actions)"})
            with urllib.request.urlopen(req, timeout=30) as res:
                return res.read().decode("utf-8")
        except Exception as error:  # noqa: BLE001 - report and retry any network error
            last = error
            time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"fetch failed: {url}: {last}")


def degrees(value):
    """JMA stores coordinates as [degrees, minutes]."""
    if isinstance(value, (int, float)):
        return float(value)
    return float(value[0]) + float(value[1]) / 60


def km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def reading(record, key):
    item = record.get(key)
    if not isinstance(item, list) or not item:
        return None
    value = item[0]
    flag = item[1] if len(item) > 1 else 0
    if not isinstance(value, (int, float)) or flag not in GOOD_FLAGS:
        return None
    return value


def load_map(observed):
    return json.loads(fetch("data/map/" + observed.strftime("%Y%m%d%H%M") + "00.json"))


def main():
    resorts = json.load(open(RESORTS, encoding="utf-8"))
    table = json.loads(fetch("const/amedastable.json"))
    latest = datetime.fromisoformat(fetch("data/latest_time.txt").strip()).astimezone(JST)

    # Snow depth is reported on the hour at every snow station; use the latest full hour
    # so all stations share one observation time.
    observed = latest.replace(minute=0, second=0, microsecond=0)
    observations = load_map(observed)
    if not any(reading(v, "snow") is not None for v in observations.values()):
        observed -= timedelta(hours=1)
        observations = load_map(observed)

    stations = []
    for sid, record in observations.items():
        meta = table.get(sid)
        if not meta or reading(record, "snow") is None:
            continue
        try:
            lat, lon = degrees(meta["lat"]), degrees(meta["lon"])
        except (KeyError, TypeError, ValueError, IndexError):
            continue
        stations.append({"id": sid, "lat": lat, "lon": lon, "meta": meta, "record": record})
    if len(stations) < 50:
        raise RuntimeError(f"only {len(stations)} snow stations found; refusing to publish")

    out = {}
    for rid, resort in sorted(resorts.items()):
        best = min(stations, key=lambda s: km(resort["lat"], resort["lon"], s["lat"], s["lon"]))
        distance = km(resort["lat"], resort["lon"], best["lat"], best["lon"])
        if distance > MAX_KM:
            out[rid] = {"status": "no_station_within_range", "nearest_km": round(distance, 1)}
            continue
        meta = best["meta"]
        entry = {
            "status": "ok",
            "station_id": best["id"],
            "station_name_ja": meta.get("kjName"),
            "station_name_en": meta.get("enName"),
            "station_alt_m": meta.get("alt"),
            "distance_km": round(distance, 1),
        }
        for key, name in FIELDS.items():
            entry[name] = reading(best["record"], key)
        out[rid] = entry

    payload = {
        "source": "JMA AMeDAS snow depth (気象庁 アメダス 積雪深)",
        "attribution": ATTRIBUTION,
        "note": "인근 공식 관측소 값이며 슬로프 실측이 아닙니다.",
        "observed_at_jst": observed.isoformat(),
        "generated_at_jst": datetime.now(JST).isoformat(timespec="seconds"),
        "max_station_km": MAX_KM,
        "snow_station_count": len(stations),
        "resorts": out,
    }
    tmp = OUTPUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    os.replace(tmp, OUTPUT)
    matched = sum(1 for v in out.values() if v["status"] == "ok")
    print(f"observed {observed.isoformat()} · {len(stations)} snow stations · {matched}/{len(out)} resorts matched")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
