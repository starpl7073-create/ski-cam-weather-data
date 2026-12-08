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
from concurrent.futures import ThreadPoolExecutor, as_completed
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
    (r"大雪", "폭설"), (r"小雪", "약한 눈"), (r"雪", "눈"), (r"小雨", "약한 비"), (r"みぞれ", "진눈깨비"), (r"雨", "비"), (r"曇", "흐림"), (r"晴", "맑음"), (r"霧", "안개"),
]


JA_PARTS = [("大雪", "폭설"), ("吹雪", "눈보라"), ("暴風雨", "폭풍우"), ("小雪", "약한 눈"), ("小雨", "약한 비"),
            ("晴れ", "맑음"), ("晴", "맑음"), ("くもり", "흐림"), ("曇り", "흐림"), ("曇", "흐림"),
            ("みぞれ", "진눈깨비"), ("雨", "비"), ("雪", "눈"), ("霧", "안개")]


def weather_ko(label):
    if label and re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", label):
        # Japanese, possibly compound ("曇り 時々 雪"): translate each part and keep the joiners.
        parts = []
        for chunk in re.split(r"\s*(時々|のち|一時|後)\s*", label.strip()):
            joiner = {"時々": "가끔", "一時": "한때", "のち": "후", "後": "후"}.get(chunk)
            if joiner:
                parts.append(joiner)
                continue
            ko = next((k for j, k in JA_PARTS if j in chunk), None)
            if ko:
                parts.append(ko)
        if parts:
            return " ".join(parts)
    low = (label or "").lower()
    for pattern, ko in WEATHER_KO:
        if re.search(pattern, low):
            return ko
    return label or None


def fetch(url, attempts=3):
    """Japanese resort sites sometimes stall on connections from overseas runners, so retry."""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "en,ja;q=0.8"})
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                raw = res.read()
                charset = res.headers.get_content_charset() or "utf-8"
            return raw.decode(charset, errors="replace")
        except OSError:
            if attempt == attempts - 1:
                raise
            time.sleep(5 * (attempt + 1))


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


# --- Shiga Kogen: one official page with weather, temperature and snow depth per ski area --
SHIGA_URL = "https://www.shigakogen-ski.or.jp/lift/index.php"
SHIGA_IDS = {
    "SUN VALLEY": "ng_shiga_sunvalley", "MARUIKE": "ng_shiga_maruiike", "HASUIKE": "ng_shiga_hasuiike",
    "GIANT": "ng_shiga_giant", "HOPPO BUNADAIRA": "ng_shiga_bunadaira", "NISHIDATEYAMA": "ng_shiga_nishidate",
    "HIGASHIDATEYAMA": "ng_shiga_higashidate", "TERAKOYA": "ng_shiga_terakoya", "TAKAMAGAHARA": "ng_shiga_takamagahara",
    "ICHINOSE FAMILY": "ng_shiga_ichinose", "YAKEBITAIYAMA": "ng_shiga_yakebitai", "OKUSHIGA": "ng_shiga_okushiga",
    "KUMANOYU": "ng_shiga_kumanoyu", "YOKOTEYAMA": "ng_shiga_yokoteyama", "SHIBUTOGE": "ng_shiga_shibutoge",
    "KIDOIKE": "ng_shiga_kidoike",
}
NOT_POSTED = re.compile(r"準備中|preparing|---", re.I)


def parse_shiga(html):
    out = {}
    pattern = r'(?s)<h3 class="sub-name-b[^"]*">.*?<span>([^<]*)</span>\s*</h3>\s*<p class="sub-data">([^<]*)</p>(.*?)<div class="live-r">'
    for name, updated, block in re.findall(pattern, html):
        key = next((k for k in SHIGA_IDS if k in name.upper()), None)
        values = [clean(v) for v in re.findall(r'live-k[^"]*">(.*?)</p>', block, re.S)]
        if not key or len(values) < 3:
            continue
        weather, temp, depth = values[:3]
        if NOT_POSTED.search(weather):
            continue  # the area has not posted today's report
        t = re.search(r"-?\d+(?:\.\d+)?", temp)
        d = re.search(r"\d+(?:\.\d+)?", depth)
        date = re.search(r"(\d{4})/(\d{2})/(\d{2})", updated)
        out[SHIGA_IDS[key]] = {
            "weather": weather_ko(weather),
            "weather_raw": weather,
            "temperature_c": float(t.group(0)) if t else None,
            "snow_depth_cm": float(d.group(0)) if d else None,
            "reported_at": f"{date.group(1)}-{date.group(2)}-{date.group(3)}" if date else None,
            "source_name": "시가고원 공식",
            "source_url": SHIGA_URL,
        }
    if not re.search(r"sub-name-b", html):
        raise RuntimeError("Shiga Kogen status blocks not found")
    return out


def num(value):
    m = re.search(r"-?\d+(?:\.\d+)?", value or "")
    return float(m.group(0)) if m else None


# --- Rusutsu: the official report page's own data file (three mountains; West is the main one)
RUSUTSU_URL = "https://rusutsu.com/assets/partial/ajax/weather-report/get-front.php"
RUSUTSU_PAGE = "https://rusutsu.com/snow-and-weather-report/"


def parse_rusutsu(body):
    data = json.loads(body)
    west = ((data.get("west") or {}).get("latest") or [None])[0]
    if not west:
        raise RuntimeError("no West Mountain report")
    sign = -1 if (west.get("s24o") or "").strip() == "-" else 1
    s24 = num(west.get("s24v"))
    return {"rusutsu": {
        "weather": weather_ko(west.get("w")),
        "weather_raw": west.get("w"),
        "temperature_c": num(west.get("t")),
        "snow_depth_cm": num(west.get("s")),
        "snowfall_24h_cm": sign * s24 if s24 is not None else None,
        "reported_at": west.get("d"),
        "source_name": "루스츠 리조트 공식 (웨스트 산)",
        "source_url": RUSUTSU_PAGE,
    }}


# --- Kiroro: official dashboard table (peak and base, updated 8:00 every morning) -----------
KIRORO_URL = "https://www.kiroro.co.jp/dashboard/"


def parse_kiroro(html):
    table = re.search(r'(?s)<table class="weather-table">(.*?)</table>', html)
    if not table:
        raise RuntimeError("weather table not found")
    rows = {}
    for head, cells in re.findall(r"(?s)<tr>\s*<th>(.*?)</th>(.*?)</tr>", table.group(1)):
        rows[clean(head).lower()] = [clean(c) for c in re.findall(r"(?s)<td>(.*?)</td>", cells)]

    def cell(key, i):
        values = next((v for k, v in rows.items() if key in k), [])
        return values[i] if len(values) > i else None
    date = re.search(r'class="current_date">\s*<p>([^<]+)</p>', html)
    reported = None
    if date:
        try:
            reported = datetime.strptime(date.group(1).strip(), "%B %d, %Y").strftime("%Y-%m-%d") + " 08:00"
        except ValueError:
            pass
    return {"kiroro": {
        "weather": weather_ko(cell("weather", 1)),
        "weather_raw": cell("weather", 1),
        "temperature_c": num(cell("temperature", 1)),
        "top_temperature_c": num(cell("temperature", 0)),
        "snow_depth_cm": num(cell("snow depth", 1)),
        "top_snow_depth_cm": num(cell("snow depth", 0)),
        "snowfall_24h_cm": num(cell("24 hours", 1)),
        "reported_at": reported,
        "source_name": "키로로 공식",
        "source_url": KIRORO_URL,
    }}


# --- Tomamu: today's conditions block on the official winter top page ----------------------
TOMAMU_URL = "https://www.snowtomamu.jp/winter/"


def parse_tomamu(html):
    block = re.search(r'(?s)<div id="today-ski".*?condition-item-comment', html)
    if not block:
        raise RuntimeError("conditions block not found")
    b = block.group(0)
    temp = re.search(r'(?s)condition-temp">.*?condition-item-detail[^>]*>\s*(-?\d+(?:\.\d+)?)', b)
    snow = re.search(r'(?s)condition-snowfall">(.*?)condition-quality', b)
    depths = re.findall(r'condition-item-detail[^>]*>\s*(\d+(?:\.\d+)?)', snow.group(1)) if snow else []
    stamp = re.search(r"(\d{4})\.(\d{1,2})\.(\d{1,2})\s+(\d{1,2}:\d{2})", b)
    return {"tomamu": {
        "temperature_c": float(temp.group(1)) if temp else None,
        "top_snow_depth_cm": float(depths[0]) if len(depths) > 1 else None,
        "snow_depth_cm": float(depths[-1]) if depths else None,
        "reported_at": f"{stamp.group(1)}-{int(stamp.group(2)):02d}-{int(stamp.group(3)):02d} {stamp.group(4)}" if stamp else None,
        "source_name": "호시노 리조트 토마무 공식",
        "source_url": TOMAMU_URL,
    }}


def jp_date(month, day, hm=None):
    """Build YYYY-MM-DD[ HH:MM] from a month/day shown without a year (around new year too)."""
    now = datetime.now(JST)
    year = now.year - 1 if int(month) > now.month + 1 else now.year
    out = f"{year}-{int(month):02d}-{int(day):02d}"
    return out + (f" {hm}" if hm else "")


# --- Nozawa Onsen: snow information table per area on the official course page ------------
NOZAWA_URL = "https://nozawaski.com/winter/course/"


def parse_nozawa(html):
    section = re.search(r'(?s)id="now_gelande"(.*?)</section>', html)
    if not section:
        raise RuntimeError("snow information section not found")
    areas = {}
    for item in re.findall(r'(?s)<div class="flex-item">(.*?)</table>', section.group(1)):
        name = clean((re.search(r"(?s)<h4[^>]*>(.*?)<br", item) or [None, ""])[1])
        rows = {clean(h): (c, clean(c)) for h, c in re.findall(r"(?s)<th>(.*?)</th>\s*<td[^>]*>(.*?)</td>", item)}
        stamp = re.search(r"(\d{1,2})/(\d{1,2})\s+(\d{1,2}:\d{2})", item)

        def val(key):
            return next((v for k, v in rows.items() if key in k), ("", ""))
        weather_html, weather_text = val("天気")
        alt = re.search(r'alt="([^"]+)"', weather_html)
        areas[name] = {
            "weather": (alt.group(1) if alt else weather_text) or None,
            "temp": num(val("気温")[1]),
            "depth": num(val("積雪量")[1]),
            "new": num(val("昨日15時")[1]),
            "stamp": jp_date(*stamp.groups()) if stamp else None,
        }
    top = next((v for k, v in areas.items() if "やまびこ" in k), None)
    base = next((v for k, v in areas.items() if "長坂" in k), None) or next(iter(areas.values()), None)
    if not base or (base["temp"] is None and base["depth"] is None):
        return {}  # the resort has not posted figures yet (e.g. before opening)
    return {"ng_nozawa": {
        "weather": weather_ko(base["weather"]), "weather_raw": base["weather"],
        "temperature_c": base["temp"], "snow_depth_cm": base["depth"], "snowfall_24h_cm": base["new"],
        "top_temperature_c": top["temp"] if top else None, "top_snow_depth_cm": top["depth"] if top else None,
        "reported_at": base["stamp"], "source_name": "노자와온천 스키장 공식", "source_url": NOZAWA_URL,
    }}


# --- Ryuoo Ski Park: "TODAY'S RYUOO" box on the official winter page -----------------------
RYUO_URL = "https://www.ryuoo.com/winter/"


def parse_ryuo(html):
    box = re.search(r'(?s)TODAY.{0,12}RYUOO(.*?)class="wrap-info"', html)
    if not box:
        raise RuntimeError("today box not found")
    b = box.group(1)
    date = re.search(r'class="date"><span>(\d{1,2})/(\d{1,2})', b)
    temp = re.search(r'(?s)class="temperature">.*?<span class="txt">([^<]*)</span>', b)
    snow = re.search(r'(?s)class="snow_cover">.*?<span class="txt">([^<]*)</span>', b)
    t, d = num(temp.group(1)) if temp else None, num(snow.group(1)) if snow else None
    if t is None and d is None:
        return {}
    return {"ng_ryuo": {"temperature_c": t, "snow_depth_cm": d,
                        "reported_at": jp_date(*date.groups()) if date else None,
                        "source_name": "류오 스키 파크 공식", "source_url": RYUO_URL}}


# --- Zao Onsen: weather box on the official top page ------------------------------------
ZAO_URL = "https://zaomountainresort.com/"


def parse_zao(html):
    box = re.search(r'(?s)<div class="weather">(.*?)</time>', html)
    if not box:
        raise RuntimeError("weather box not found")
    temp = re.search(r'(?s)class="temperature">\s*(-?\d+(?:\.\d+)?)', box.group(1))
    stamp = re.search(r"(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})", box.group(1))
    if not temp:
        return {}
    return {"zao_onsen": {"temperature_c": float(temp.group(1)),
                          "reported_at": f"{stamp.group(1)} {stamp.group(2)}" if stamp else None,
                          "source_name": "자오온천 스키장 공식", "source_url": ZAO_URL}}


# --- APPI: slope conditions widget embedded in the official top page --------------------
APPI_URL = "https://www.appi.co.jp/"


def parse_appi(html):
    box = re.search(r'(?s)id="weather-widget"(.*?)toggle-weather-widget', html)
    if not box:
        raise RuntimeError("conditions widget not found")
    b = box.group(1)
    stamp = re.search(r"(\d{1,2})/(\d{1,2})\s+(\d{1,2}:\d{2})", b)
    temp = re.search(r'(?s)class="temp">\s*(-?\d+(?:\.\d+)?)', b)
    weather = re.search(r'class="weather_txt">([^<]*)<', b)
    cond = {clean(k): clean(v) for k, v in re.findall(r'(?s)<span class="label">(.*?)</span>\s*<span[^>]*>(.*?)</span>\s*</li>', b)}
    w = weather.group(1).strip() if weather else None
    return {"appi": {"weather": weather_ko(w), "weather_raw": w,
                     "temperature_c": float(temp.group(1)) if temp else None,
                     "snow_depth_cm": num(cond.get("積雪")), "snowfall_24h_cm": num(cond.get("新雪")),
                     "reported_at": jp_date(*stamp.groups()) if stamp else None,
                     "source_name": "앗피고원 공식", "source_url": APPI_URL}}


# --- Geto Kogen: weather report box on the official top page -----------------------------
GETO_URL = "https://www.getokogen.com/"


def parse_geto(html):
    field = {k: clean(v) for k, v in re.findall(r'(?s)id="weather_(\d\d)">(.*?)</div>', html)}
    if not field:
        raise RuntimeError("weather report box not found")
    t, top, base = num(field.get("03")), num(field.get("05")), num(field.get("06"))
    if t is None and base is None and top is None:
        return {}
    w = field.get("02") if field.get("02") not in ("", "-") else None
    return {"geto": {"weather": weather_ko(w), "weather_raw": w, "temperature_c": t,
                     "snow_depth_cm": base, "top_snow_depth_cm": top,
                     "wind": field.get("04") if field.get("04") not in ("", "-") else None,
                     "source_name": "게토고원 공식", "source_url": GETO_URL}}


# --- Official sites that load their resorts' reports from the yukiyama platform -----------
# Only the ski area ids that each official page itself requests are used.
YUKIYAMA_API = "https://web-api.yukiyama.biz/web-api/latest-weather/backward?lang=en&skiareaId={}"
# The yukiyama data service does not answer requests from servers (only from the
# official pages in a browser), so no resorts are collected from it here.
YUKIYAMA_RESORTS = {}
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
    ("shiga", SHIGA_URL, parse_shiga),
    ("rusutsu", RUSUTSU_URL, parse_rusutsu),
    ("kiroro", KIRORO_URL, parse_kiroro),
    ("tomamu", TOMAMU_URL, parse_tomamu),
    ("nozawa", NOZAWA_URL, parse_nozawa),
    ("ryuo", RYUO_URL, parse_ryuo),
    ("zao", ZAO_URL, parse_zao),
    ("appi", APPI_URL, parse_appi),
    ("geto", GETO_URL, parse_geto),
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

    def collect(source):
        name, url, parser = source
        return name, parser(fetch(url))

    # Each source is a different site, so fetch them side by side; one slow site no longer holds up the rest.
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = {pool.submit(collect, source): source[0] for source in SOURCES}
        for future in as_completed(futures):
            name = futures[future]
            try:
                _, parsed = future.result()
            except Exception as error:  # noqa: BLE001 - keep going with the other sources
                print(f"{name}: ERROR {type(error).__name__}: {error}", file=sys.stderr)
                continue
            for rid, entry in parsed.items():
                out[rid] = {"status": "ok", "fetched_at_jst": now, **entry}
            ok_sources += 1
            print(f"{name}: {len(parsed)} resorts")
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
