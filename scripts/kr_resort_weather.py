#!/usr/bin/env python3
"""Collect the weather that Korean ski resorts show on their own official homepages.

Writes resort-weather.json. Standard library only. Only values that the resort's own
site serves are read (no third-party weather endpoints, nothing behind bot checks).
Each resort is parsed on its own; a resort that fails keeps its last entry, marked stale.
"""
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTPUT = os.environ.get("WEATHER_OUTPUT", os.path.join(ROOT, "resort-weather.json"))
KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (compatible; ski-cam-weather-data/1.0; +https://github.com/starpl7073-create/ski-cam-weather-data)"
NUM = r"(-?\d+(?:\.\d+)?)"
SKY = {"1": "맑음", "3": "구름많음", "4": "흐림"}
PTY = {"1": "비", "2": "비/눈", "3": "눈", "4": "소나기", "5": "빗방울", "6": "빗방울/눈날림", "7": "눈날림"}

RESORTS = {
    "yongpyong": {"name": "모나 용평", "url": "https://www.yongpyong.co.kr/kor/index.do",
                  "page": "https://www.yongpyong.co.kr/kor/guide/realTimeNews/weatherInfo.do", "parser": "yongpyong"},
    "alpensia": {"name": "알펜시아", "url": "https://www.alpensia.com/quick-menu.do",
                 "page": "https://www.alpensia.com/main.do", "parser": "alpensia"},
    "muju": {"name": "무주 덕유산", "url": "https://www.mdysresort.com/2020_renewal/ax_weatherXML_2026.asp",
             "page": "https://www.mdysresort.com/", "parser": "muju"},
    "o2": {"name": "오투리조트", "url": "https://www.o2resort.com/main.xhtml",
           "page": "https://www.o2resort.com/main.xhtml", "parser": "o2"},
}


def fetch(url, ajax=False, referer=None):
    headers = {"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9"}
    if ajax:
        headers["X-Requested-With"] = "XMLHttpRequest"
        headers["Accept"] = "application/json, text/javascript, */*; q=0.01"
    if referer:
        headers["Referer"] = referer
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=30) as res:
        raw = res.read()
        charset = res.headers.get_content_charset() or "utf-8"
    return raw.decode(charset, errors="replace")


def text(html):
    return " ".join(re.sub(r"<[^>]+>", " ", html).split())


def parse_yongpyong(html):
    # <li class="yongpyong"> ... <span class="txt">용평</span> ... <span class="txt">3.0℃</span>
    block = re.search(r'(?is)<li class="yongpyong">(.*?)</li>', html)
    m = re.search(NUM + r"\s*℃", block.group(1) if block else "")
    if not m:
        raise RuntimeError("temperature not found")
    return {"temperature_c": float(m.group(1))}


def parse_alpensia(body):
    data = json.loads(body)
    items = data.get("WEATHER") or []
    if not items:
        raise RuntimeError("no weather in response")
    w = items[0]
    sky = PTY.get(str(w.get("PTY"))) or SKY.get(str(w.get("SKY")))
    out = {"temperature_c": float(w["TMP"]), "condition": sky}
    if w.get("FCSTDATE") and w.get("FCSTTIME"):
        out["valid_at"] = f"{w['FCSTDATE'][:4]}-{w['FCSTDATE'][4:6]}-{w['FCSTDATE'][6:8]} {int(w['FCSTTIME']):02d}:00"
    return out


def parse_muju(html):
    today = re.search(r'(?is)weather_day today.*?class="temp">\s*' + NUM, html)
    tomorrow = re.search(r'(?is)weather_day tomorrow.*?class="temp">\s*' + NUM, html)
    if not today:
        raise RuntimeError("temperature not found")
    out = {"temperature_c": float(today.group(1))}
    if tomorrow:
        out["tomorrow_c"] = float(tomorrow.group(1))
    return out


def parse_o2(html):
    temp = re.search(r'(?is)class="o2-weather-temp">\s*' + NUM, html)
    if not temp:
        raise RuntimeError("temperature not found")
    out = {"temperature_c": float(temp.group(1))}
    sky = re.search(r'(?is)class="o2-weather-sky">.*?<span>([^<]+)</span>', html)
    if sky:
        out["condition"] = sky.group(1).strip()
    label = re.search(r'(?is)class="o2-weather-title">([^<]+)<', html)
    if label:
        out["place"] = label.group(1).strip()
    stamp = re.search(r"(\d{2})\.(\d{2})\s+(\d{2}:\d{2})\s*조회", text(html))
    if stamp:
        out["valid_at"] = f"{datetime.now(KST).year}-{stamp.group(1)}-{stamp.group(2)} {stamp.group(3)}"
    return out


PARSERS = {"yongpyong": parse_yongpyong, "alpensia": parse_alpensia, "muju": parse_muju, "o2": parse_o2}


def main():
    now = datetime.now(KST).isoformat(timespec="seconds")
    try:
        previous = json.load(open(OUTPUT, encoding="utf-8")).get("resorts", {})
    except (OSError, ValueError):
        previous = {}
    out, ok = {}, 0
    for rid, conf in RESORTS.items():
        try:
            ajax = conf["parser"] == "alpensia"
            values = PARSERS[conf["parser"]](fetch(conf["url"], ajax=ajax, referer=conf["page"] if ajax else None))
            t = values.get("temperature_c")
            if t is None or not -40 <= t <= 45:
                raise RuntimeError(f"implausible temperature {t}")
            out[rid] = {"status": "ok", "name": conf["name"], "source_url": conf["page"], "fetched_at_kst": now, **values}
            ok += 1
            print(f"{rid}: {values}")
        except Exception as error:  # noqa: BLE001 - keep going with the other resorts
            print(f"{rid}: ERROR {type(error).__name__}: {error}", file=sys.stderr)
            if previous.get(rid, {}).get("status") in ("ok", "stale"):
                out[rid] = {**previous[rid], "status": "stale"}
        time.sleep(2)
    if not out:
        raise RuntimeError("no resort weather collected")
    payload = {
        "source": "스키장 공식 홈페이지에 표시된 날씨",
        "note": "각 스키장 공식 홈페이지에 나오는 날씨를 그대로 옮긴 값입니다.",
        "generated_at_kst": now,
        "resorts": out,
    }
    tmp = OUTPUT + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    os.replace(tmp, OUTPUT)
    print(f"{ok}/{len(RESORTS)} resorts updated")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:  # noqa: BLE001
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
