#!/usr/bin/env python3
"""Collect the weather and snow depth that Japanese ski resorts publish on their official sites.

Writes jp-resort-weather.json, keyed by the resort ids used on the SNOW EYE site.
Standard library only. Only the resorts' own or official group sites are read
(no third-party weather feeds, nothing behind bot checks). Each source is parsed on
its own; a resort that fails keeps its last entry, marked stale.
"""
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTPUT = os.environ.get("JP_WEATHER_OUTPUT", os.path.join(ROOT, "jp-resort-weather.json"))
JST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (compatible; ski-cam-weather-data/1.0; +https://github.com/starpl7073-create/ski-cam-weather-data)"

# English weather words used by the official sites -> Korean label shown on SNOW EYE.
WEATHER_KO = [
    (r"heavy snow", "폭설"), (r"light snow", "약한 눈"), (r"snow", "눈"),
    (r"sleet", "진눈깨비"), (r"heavy rain", "강한 비"), (r"light rain", "약한 비"), (r"rain", "비"),
    (r"partly cloudy|mostly cloudy", "구름 조금"), (r"cloud", "흐림"), (r"overcast", "흐림"),
    (r"fine|sunny|clear", "맑음"), (r"fog|mist", "안개"), (r"storm|blizzard", "눈보라"),
    (r"大雪", "폭설"), (r"雪", "눈"), (r"みぞれ", "진눈깨비"), (r"雨", "비"), (r"曇", "흐림"), (r"晴", "맑음"), (r"霧", "안개"),
]


def weather_ko(label):
    low = (label or "").lower()
    for pattern, ko in WEATHER_KO:
        if re.search(pattern, low):
            return ko
    return label or None


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en,ja;q=0.8"})
    with urllib.request.urlopen(req, timeout=30) as res:
        raw = res.read()
        charset = res.headers.get_content_charset() or "utf-8"
    return raw.decode(charset, errors="replace")


def clean(value):
    return " ".join(re.sub(r"<[^>]+>", " ", value or "").split())


# --- Hakuba Valley: one official page for the ten Hakuba resorts -------------------------
HAKUBA_URL = "https://www.hakubavalley.com/en/weather_en/"
HAKUBA_IDS = {
    "jigatake": "ng_jiigatake",
    "kashimayari": "ng_kashimayari",
    "sanosaka": "ng_sanosaka",
    "goryu": "goryu",
    "hakuba47": "ng_hakuba47",
    "happo": "happo",
    "iwatake": "ng_iwatake",
    "tsugaike": "tsugaike",
    "norikura": "ng_norikura",
    "cortina": "cortina",
}


def parse_hakuba(html):
    out = {}
    for block in re.findall(r'(?s)<div class="report-item">(.*?)<!-- //report-item -->', html):
        def grab(pattern):
            m = re.search(pattern, block, re.S)
            return clean(m.group(1)) if m else ""
        name = grab(r'gelande_name">(.*?)</h3>')
        key = next((k for k in HAKUBA_IDS if k in re.sub(r"[^a-z0-9]", "", name.lower())), None)
        if not key:
            continue
        weather = grab(r'weather_status">.*?status-label">(.*?)</span>')
        depth = grab(r'snow_status">\s*<span class="status-item">(.*?)</span>')
        stamp = re.search(r"(\d{4})/(\d{2})/(\d{2})\s+(\d{2}:\d{2})", grab(r'class="date">(.*?)</span>'))
        if not weather and not depth:
            continue  # resort has not posted a report
        out[HAKUBA_IDS[key]] = {
            "weather": weather_ko(weather),
            "weather_raw": weather or None,
            "snow_depth_cm": float(depth) if re.fullmatch(r"\d+(\.\d+)?", depth) else None,
            "reported_at": f"{stamp.group(1)}-{stamp.group(2)}-{stamp.group(3)} {stamp.group(4)}" if stamp else None,
            "source_name": "Hakuba Valley 공식",
            "source_url": HAKUBA_URL,
        }
    if len(out) < 3:
        raise RuntimeError(f"only {len(out)} Hakuba resorts parsed")
    return out


# --- Official sites that load their resorts' reports from the yukiyama platform -----------
# Only the ski area ids that each official page itself requests are used.
YUKIYAMA_API = "https://web-api.yukiyama.biz/web-api/latest-weather/backward?lang=en&skiareaId={}"
YUKIYAMA_RESORTS = {
    # Niseko United official "Weather & Lift Status" page
    "hanazono": (379, "Niseko United 공식", "https://www.niseko.ne.jp/en/niseko-lift-status/"),
    "hirafu": (390, "Niseko United 공식", "https://www.niseko.ne.jp/en/niseko-lift-status/"),
    "annupuri": (393, "Niseko United 공식", "https://www.niseko.ne.jp/en/niseko-lift-status/"),
    "niseko_village": (394, "Niseko United 공식", "https://www.niseko.ne.jp/en/niseko-lift-status/"),
}
TOP_WORDS = re.compile(r"top|peak|summit|山頂|頂上|上部", re.I)


def number(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def parse_yukiyama(body, source_name, source_url):
    points = json.loads(body).get("results") or []
    if not points:
        raise RuntimeError("no weather points")
    top = next((p for p in points if TOP_WORDS.search(p.get("name") or "")), None)
    base = next((p for p in points if p is not top), None)
    main = base or top
    stamps = [p.get("updateDate") for p in points if p.get("updateDate")]
    reported = None
    if stamps:
        reported = datetime.fromisoformat(max(stamps).replace("Z", "+00:00")).astimezone(JST).strftime("%Y-%m-%d %H:%M")
    return {
        "weather": weather_ko(main.get("weather")),
        "weather_raw": main.get("weather"),
        "temperature_c": number(main.get("temperature")),
        "top_temperature_c": number(top.get("temperature")) if top and top is not main else None,
        "snow_depth_cm": number(main.get("snow_accumulation")),
        "top_snow_depth_cm": number(top.get("snow_accumulation")) if top and top is not main else None,
        "snowfall_24h_cm": number(main.get("snow_accumulation_difference")),
        "wind": (main.get("wind_speed") or "").strip("- ") or None,
        "reported_at": reported,
        "source_name": source_name,
        "source_url": source_url,
    }


def yukiyama_sources():
    for rid, (area, name, page) in YUKIYAMA_RESORTS.items():
        yield (f"yukiyama:{rid}", YUKIYAMA_API.format(area),
               lambda body, rid=rid, name=name, page=page: {rid: parse_yukiyama(body, name, page)})


SOURCES = [
    ("hakuba", HAKUBA_URL, parse_hakuba),
    *yukiyama_sources(),
]


def main():
    now = datetime.now(JST).isoformat(timespec="seconds")
    try:
        previous = json.load(open(OUTPUT, encoding="utf-8")).get("resorts", {})
    except (OSError, ValueError):
        previous = {}
    out = {rid: {**entry, "status": "stale"} for rid, entry in previous.items() if entry.get("status") in ("ok", "stale")}
    ok_sources = 0
    for name, url, parser in SOURCES:
        try:
            parsed = parser(fetch(url))
            for rid, entry in parsed.items():
                out[rid] = {"status": "ok", "fetched_at_jst": now, **entry}
            ok_sources += 1
            print(f"{name}: {len(parsed)} resorts")
        except Exception as error:  # noqa: BLE001 - keep going with the other sources
            print(f"{name}: ERROR {type(error).__name__}: {error}", file=sys.stderr)
        time.sleep(1)
    if not out:
        raise RuntimeError("no resort weather collected")
    payload = {
        "source": "일본 스키장 공식 사이트에 게시된 날씨·적설",
        "note": "각 스키장(또는 공식 그룹 사이트)이 게시한 값을 그대로 옮긴 것입니다.",
        "generated_at_jst": now,
        "resorts": dict(sorted(out.items())),
    }
    tmp = OUTPUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    os.replace(tmp, OUTPUT)
    print(f"{ok_sources}/{len(SOURCES)} sources updated · {sum(1 for v in out.values() if v['status'] == 'ok')} resorts fresh")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
