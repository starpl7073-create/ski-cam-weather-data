#!/usr/bin/env python3
"""Collect KMA ASOS snow depth near each Korean ski resort.

Writes kma-snow.json. Standard library only. Needs the KMA API Hub key in the
KMA_API_KEY environment variable (a GitHub Actions secret); without it the
script exits quietly so the workflow stays green until the key is added.

Source: 기상청 API허브 (stn_snow.php for snow-measuring stations,
kma_sfctm2.php for ASOS hourly observations). 공공누리 제1유형: 출처 표시.
Korean resorts run mostly on machine-made snow, so these are natural-snow
reference values near the resort, not slope conditions.
"""
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = os.environ.get("KMA_BASE", "https://apihub.kma.go.kr/api/typ01/url")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESORTS = os.path.join(ROOT, "data", "resorts_kr.json")
OUTPUT = os.environ.get("KMA_OUTPUT", os.path.join(ROOT, "kma-snow.json"))
MAX_KM = float(os.environ.get("KMA_MAX_KM", "40"))
KST = timezone(timedelta(hours=9))
RECENT_HOURS = int(os.environ.get("KMA_RECENT_HOURS", "3"))
ATTRIBUTION = "출처: 기상청 API허브 (종관기상관측 ASOS)"
# kma_sfctm2.php column positions (whitespace separated)
# (TM STN WD WS GST_WD GST_WS GST_TM PA PS PT PR TA TD HM PV RN RN_DAY RN_JUN RN_INT SD_HR3 SD_DAY SD_TOT WC WP WW CA_TOT ...)
COL = {"tm": 0, "stn": 1, "ws": 3, "ta": 11, "hm": 13, "rn": 15, "rn_day": 16, "sd_hr3": 19, "sd_day": 20, "sd_tot": 21, "ww": 24, "ca_tot": 25}


def fetch(endpoint, params, key, retries=3):
    query = urllib.parse.urlencode({**params, "authKey": key})
    url = f"{BASE.rstrip('/')}/{endpoint}?{query}"
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ski-cam-weather-data (GitHub Actions)"})
            with urllib.request.urlopen(req, timeout=30) as res:
                text = res.read().decode("euc-kr", errors="replace")
            if text.lstrip().startswith("{"):
                # The hub answers errors as JSON (e.g. 403 when the API is not applied for).
                raise RuntimeError(f"{endpoint}: {text.strip()[:200]}")
            return text
        except Exception as error:  # noqa: BLE001
            last = error
            time.sleep(3 * (attempt + 1))
    # Never print the URL: it carries the key.
    raise RuntimeError(f"fetch failed: {endpoint}: {last}")


def air_temperature(token):
    """Preserve sub-zero TA readings, including -9.0. Exclude missing codes such as -99."""
    try:
        value = float(token)
    except (ValueError, TypeError):
        return None
    return value if -60 <= value <= 60 else None


def number(token):
    try:
        value = float(token)
    except (TypeError, ValueError):
        return None
    return None if value <= -9 else value


def precip(token):
    try:
        value = float(token)
    except (TypeError, ValueError):
        return None
    return 0.0 if value < 0 else value


def km(lat1, lon1, lat2, lon2):
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(a))


def data_lines(text):
    return [line for line in text.splitlines() if line.strip() and not line.lstrip().startswith("#")]


def main():
    key = os.environ.get("KMA_API_KEY", "").strip()
    if not key:
        print("KMA_API_KEY not set; skipping Korean snow collection.")
        return

    resorts = json.load(open(RESORTS, encoding="utf-8"))

    stations = {}
    for line in data_lines(fetch("stn_snow.php", {"stn": "", "mode": "0", "help": "0"}, key)):
        parts = line.split()
        if len(parts) < 7:
            continue
        try:
            stations[parts[0]] = {"lon": float(parts[1]), "lat": float(parts[2]), "alt": float(parts[4]), "name": parts[6]}
        except ValueError:
            continue

    observed, observations = read_hour(fetch("kma_sfctm2.php", {"stn": "0", "help": "0"}, key), stations)
    if len(observations) < 30 or not observed:
        raise RuntimeError(f"only {len(observations)} ASOS snow stations found; refusing to publish")
    observed_at = datetime.strptime(observed, "%Y%m%d%H%M").replace(tzinfo=KST)
    out = match(resorts, stations, observations)

    # The workflow runs every 30 min but GitHub delays or drops runs (Dec 12: 03, 05, 07, 11 missing), and a lost
    # hour loses its precipitation. The previous hours are fetched again so the hourly record has no holes.
    recent = []
    for back in range(1, RECENT_HOURS + 1):
        tm = (observed_at - timedelta(hours=back)).strftime("%Y%m%d%H%M")
        try:
            obs_tm, obs = read_hour(fetch("kma_sfctm2.php", {"tm": tm, "stn": "0", "help": "0"}, key), stations)
        except Exception as error:  # noqa: BLE001
            print(f"hour {tm} not refetched: {error}")
            continue
        if obs_tm == tm and len(obs) >= 30:
            recent.append({"observed_at_kst": datetime.strptime(obs_tm, "%Y%m%d%H%M").replace(tzinfo=KST).isoformat(),
                           "resorts": match(resorts, stations, obs)})

    payload = {
        "source": "KMA ASOS hourly snow depth (기상청 종관기상관측 적설)",
        "attribution": ATTRIBUTION,
        "note": "인근 기상청 관측소의 자연 적설이며, 인공설 슬로프 상황과 다릅니다. 값이 없으면 적설 없음 또는 미관측입니다.",
        "observed_at_kst": observed_at.isoformat(),
        "generated_at_kst": datetime.now(KST).isoformat(timespec="seconds"),
        "max_station_km": MAX_KM,
        "resorts": out,
        "recent_hours": recent,
    }
    tmp = OUTPUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    os.replace(tmp, OUTPUT)
    matched = sum(1 for v in out.values() if v["status"] == "ok")
    print(f"observed {observed_at.isoformat()} · {len(observations)} stations · {matched}/{len(out)} resorts matched · {len(recent)} earlier hours refetched")


def read_hour(text, stations):
    observations, observed = {}, None
    for line in data_lines(text):
        parts = line.split()
        if len(parts) <= COL["sd_tot"] or parts[COL["stn"]] not in stations:
            continue
        observed = observed or parts[COL["tm"]]
        observations[parts[COL["stn"]]] = {
            "snow_depth_cm": number(parts[COL["sd_tot"]]),
            "snowfall_day_cm": number(parts[COL["sd_day"]]),
            "snowfall_3h_cm": number(parts[COL["sd_hr3"]]),
            "temperature_c": air_temperature(parts[COL["ta"]]),
            "humidity_pct": number(parts[COL["hm"]]),
            "wind_ms": number(parts[COL["ws"]]),
            # how much fell, as water: the depth alone hides wet snow that settles as it falls.
            # KMA writes -9 for an hour without precipitation.
            "precip_1h_mm": precip(parts[COL["rn"]]),
            "precip_day_mm": precip(parts[COL["rn_day"]]),
            "weather_code": parts[COL["ww"]] if len(parts) > COL["ww"] else None,
            # total cloud amount in tenths (0-10); stations without a cloud observation write -9 (kept as None)
            "cloud_total": number(parts[COL["ca_tot"]]) if len(parts) > COL["ca_tot"] else None,
        }
    return observed, observations


def match(resorts, stations, observations):
    out = {}
    for rid, resort in sorted(resorts.items()):
        sid = min(observations, key=lambda s: km(resort["lat"], resort["lon"], stations[s]["lat"], stations[s]["lon"]))
        meta = stations[sid]
        distance = km(resort["lat"], resort["lon"], meta["lat"], meta["lon"])
        if distance > MAX_KM:
            out[rid] = {"status": "no_station_within_range", "nearest_km": round(distance, 1)}
            continue
        out[rid] = {
            "status": "ok",
            "station_id": sid,
            "station_name": meta["name"],
            "station_alt_m": round(meta["alt"]),
            "distance_km": round(distance, 1),
            **observations[sid],
        }
    return out


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
