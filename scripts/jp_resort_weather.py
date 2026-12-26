#!/usr/bin/env python3
"""Collect the weather and snow depth that Japanese ski resorts publish on their official sites.

Writes jp-resort-weather.json, keyed by the resort ids used on the SNOW EYE site.
Standard library only. Only the resorts' own or official group sites are read
(no third-party weather feeds, nothing behind bot checks). Each source is parsed on
its own; a resort that fails keeps its last entry, marked stale.
"""
import json
import os
import html as html_lib
import re
import sys
import time
import unicodedata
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
            ("みぞれ", "진눈깨비"), ("雨", "비"), ("雪", "눈"), ("霧", "안개"), ("きり", "안개"),
            ("はれ", "맑음"), ("ゆき", "눈"), ("あめ", "비"), ("ふぶき", "눈보라")]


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
HAKUBA_URL = "https://www.hakubavalley.com/weather/"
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


# Heights of the measuring points named on the detail pages, where known (the others stay unknown and are
# only compared, not learned from): Hakuba47 names its own (Top 1450), Goryu's Alps-daira is 1515 m.
HAKUBA_POINT_HEIGHT = {"Top(1450)": 1450, "アルプス平": 1515}


def hakuba_number(raw, lo=0, hi=5000):
    return float(raw) if re.fullmatch(r"-?\d+(?:\.\d+)?", raw) and lo <= float(raw) <= hi else None


def hakuba_detail(html, url):
    # The English mirror substitutes zeros for empty cells. Use a single Japanese
    # report for timestamp, weather, depth and snowfall, never the summary card.
    section = html.partition("WEATHER&SNOW REPORT")[2].partition("</table>")[0]
    stamp = re.search(r'detail_date">\s*(\d{4}/\d\d/\d\d \d\d:\d\d)', section)
    row = re.search(r'今日の降雪.*?累計降雪量.*?</tr>\s*<tr>(.*?)</tr>', section, re.S)
    if not stamp or not row:
        return {}
    cells = [clean(c) for c in re.findall(r'(?s)<t[hd][^>]*>(.*?)</t[hd]>', row[1])]
    if len(cells) < 6:
        return {}
    point, weather, temp, depth, today, total = cells[:6]
    at = datetime.strptime(stamp[1], "%Y/%m/%d %H:%M").replace(tzinfo=JST)
    if at > datetime.now(JST):
        return {}
    return dict(reported_at=at.strftime("%Y-%m-%d %H:%M"), weather=weather_ko(weather),
                weather_raw=weather or None, temperature_c=hakuba_number(temp, -40, 40),
                measure_point=point or None, snow_depth_cm=hakuba_number(depth),
                **({"measure_height_m": HAKUBA_POINT_HEIGHT[point]} if point in HAKUBA_POINT_HEIGHT else {}),
                snowfall_reported_cm=hakuba_number(today, 0, 200), season_total_cm=hakuba_number(total),
                source_name="Hakuba Valley 공식", source_url=url)


def check_hakuba_snow(entry, old):
    """Carry the last report before midnight, not the previous hourly refresh."""
    day = entry["reported_at"][:10]
    yesterday = (datetime.fromisoformat(day) - timedelta(days=1)).date().isoformat()
    point = entry["measure_point"]
    prev = old.get("previous_day") or {}
    if (old.get("reported_at") or "")[:10] == yesterday:
        prev = {k: old.get(k) for k in ("reported_at", "measure_point", "season_total_cm", "snowfall_reported_cm")}
    raw = entry["snowfall_reported_cm"]
    entry["snowfall_today_cm"] = raw
    if not point or prev.get("measure_point") != point or (prev.get("reported_at") or "")[:10] != yesterday:
        return
    entry["previous_day"] = prev
    total, before = entry["season_total_cm"], prev.get("season_total_cm")
    if raw is not None and total is not None and before is not None and total - before != raw:
        entry["snowfall_today_cm"] = None
        entry["snowfall_review"] = "repeat" if total == before and raw == prev.get("snowfall_reported_cm") else "total_mismatch"


def parse_hakuba(html):
    out = {}
    for rid in HAKUBA_IDS.values():
        slug = rid.removeprefix("ng_")
        url = HAKUBA_URL + "detail_" + slug + "/"
        if url not in html:
            continue
        try:
            report = hakuba_detail(fetch(url, attempts=2), url)
            if report:
                out[rid] = report
        except (OSError, ValueError) as error:
            print(f"{rid}: {error}", file=sys.stderr)
    if not out:
        raise RuntimeError("no Hakuba reports")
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


def temp_c(value):
    # pages write the degree sign as an entity too (Asahidake: '-13&#8451;')
    value = unicodedata.normalize("NFKC", html_lib.unescape(value or "")).replace("−", "-")
    m = re.search(r"(-?\d+(?:\.\d+)?)\s*(?:℃|°C)", value)
    t = float(m.group(1)) if m else None
    return t if t is not None and -40 <= t <= 40 else None


def num(value):
    value = unicodedata.normalize("NFKC", html_lib.unescape(value or "")).replace("−", "-").replace("ー", "")
    m = re.search(r"-?\d+(?:\.\d+)?", value)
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
    headers = [clean(x).lower() for x in re.findall(r"(?s)<th>(.*?)</th>", table.group(1))]
    if headers[:3] != ["location", "mountain peak", "mountain base"]:
        raise RuntimeError("unexpected Kiroro peak/base columns")
    widget = re.search(r'class="snow-name">Snowfall\(cm\)<br>\s*(\d{4}/\d\d/\d\d \d\d:\d\d)', html)
    updated = widget.group(1).replace("/", "-") if widget else None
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
    def new_snow(i):
        values = rows.get("snowfall in last 24 hours", [])
        if len(values) != 2:
            return None
        match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*cm", values[i], re.I)
        return float(match[1]) if match and float(match[1]) <= 200 else None

    return {"kiroro": {
        "weather": weather_ko(cell("weather", 1)),
        "weather_raw": cell("weather", 1),
        "temperature_c": num(cell("temperature", 1)),
        "top_temperature_c": num(cell("temperature", 0)),
        "snow_depth_cm": num(cell("snow depth", 1)),
        "top_snow_depth_cm": num(cell("snow depth", 0)),
        "snowfall_24h_cm": new_snow(1),
        "top_snowfall_24h_cm": new_snow(0),
        "snow_widget_updated_jst": updated,
        "reported_time_assumed": True,
        "reported_at": reported,
        "source_name": "키로로 공식",
        "source_url": KIRORO_URL,
    }}


def archive_kiroro(entry, fetched):
    # Keep revisions separate from calibration. Widget time is not a verified interval end.
    date = (entry.get("reported_at") or "")[:10]
    updated = entry.get("snow_widget_updated_jst")
    if not date or date != fetched[:10] or (updated and updated[:10] != date):
        print("::warning::Kiroro stale or inconsistent report date")
        return
    record = dict(date=date, source_url=KIRORO_URL, widget_updated_jst=updated,
                  interval_end_jst=None, peak_24h_cm=entry["top_snowfall_24h_cm"],
                  base_24h_cm=entry["snowfall_24h_cm"], peak_depth_cm=entry["top_snow_depth_cm"],
                  base_depth_cm=entry["snow_depth_cm"])
    if None in (record["peak_24h_cm"], record["base_24h_cm"]):
        print("::warning::Kiroro incomplete 24h snow report")
    folder = os.path.join(os.path.dirname(OUTPUT), "scores", "kiroro_reports")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, date + ".json")
    try:
        with open(path, encoding="utf-8") as fh:
            reports = json.load(fh)
    except FileNotFoundError:
        reports = []
    if any(all(old.get(k) == v for k, v in record.items()) for old in reports):
        return
    reports.append(dict(record, fetched_at_jst=fetched))
    with open(path + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(reports, fh, ensure_ascii=False, indent=2)
    os.replace(path + ".tmp", path)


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
    if hm:
        h, m = hm.split(":")
        out += f" {int(h):02d}:{m}"
    return out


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
    field = {}
    for k, v in re.findall(r'(?s)id="weather_(\d\d)">(.*?)</div>', html):
        field.setdefault(k, clean(v))  # ids repeat further down the page (new snow, snow quality): keep the first
    if not field:
        raise RuntimeError("weather report box not found")
    t, top, base = num(field.get("03")), num(field.get("05")), num(field.get("06"))
    if t is None and base is None and top is None:
        return {}
    w = field.get("02") if field.get("02") not in ("", "-") else None
    new = re.search(r"24時間/\s*(-?\d+(?:\.\d+)?)", clean(html))  # "24時間/ 12" in the new-snow box ("-" before opening)
    return {"geto": {"weather": weather_ko(w), "weather_raw": w, "temperature_c": t,
                     "snowfall_24h_cm": float(new.group(1)) if new else None,
                     "snow_depth_cm": base, "top_snow_depth_cm": top,
                     "wind": field.get("04") if field.get("04") not in ("", "-") else None,
                     "source_name": "게토고원 공식", "source_url": GETO_URL}}


# --- Official sites that load their resorts' reports from the yukiyama platform -----------
# Only the ski area ids that each official page itself requests are used.
YUKIYAMA_API = "https://web-api.yukiyama.biz/web-api/latest-weather/backward?lang=en&skiareaId={}"
# The yukiyama data service does not answer requests from servers (only from the
# official pages in a browser), so no resorts are collected from it here.
# (Tried 2026-12-09 for Niseko United, skiareaId 390/379/393/394: the service answers the official page in a
# browser but not this collector, so nothing is collected from it.)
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


# --- Niseko Grand Hirafu: snow box on the official snow page (static HTML; temperatures are filled in by script,
# so only new snow and depths are read) -----------------------------------------------------------------------
HIRAFU_URL = "https://en.grand-hirafu.jp/snow/"


def parse_hirafu(html):
    stamp = re.search(r'<time datetime="(\d{4}-\d{2}-\d{2})T(\d{1,2}:\d{2})"[^>]*data-snow-datetime', html)
    new = re.search(r'(?s)24H Snowfall.*?data-snow-cm="(-?\d+(?:\.\d+)?)"', html)
    summit = re.search(r'(?s)>Summit<.*?data-snow-cm="(\d+(?:\.\d+)?)"', html)
    base = re.search(r'(?s)>Base<!----></span>\s*<span[^>]*data-snow-cm="(\d+(?:\.\d+)?)"', html)
    if not stamp or not new:
        raise RuntimeError("snow box not found")
    h, m = stamp.group(2).split(":")
    entry = {"snowfall_24h_cm": float(new.group(1)),
             "top_snow_depth_cm": float(summit.group(1)) if summit else None,
             "snow_depth_cm": float(base.group(1)) if base else None,
             "reported_at": f"{stamp.group(1)} {int(h):02d}:{m}",
             "source_name": "니세코 그랑 히라후 공식", "source_url": HIRAFU_URL}
    return {"hirafu": entry, "niseko": dict(entry)}


# --- Ishiuchi Maruyama: today's status box on the official top page ----------------------
ISHIUCHI_URL = "https://ishiuchi.or.jp/winter/"


def parse_ishiuchi(html):
    box = re.search(r'(?s)<span[^>]*>気温</span>\s*<p[^>]*>\s*<span[^>]*>\s*(-?\d+(?:\.\d+)?)\s*</span>\s*℃(.*?)</ul>', html)
    if not box:
        raise RuntimeError("status box not found")
    wind = re.search(r'(?s)<span[^>]*>風</span>\s*<p[^>]*>(.*?)</p>', box.group(0) + box.group(2))
    stamp = re.search(r'(?s)l-status-modal__data[^>]*>\s*(\d{1,2})/(\d{1,2})', html)
    return {"ni_ishiuchi": {"temperature_c": float(box.group(1)),
                            "wind": WIND_KO.get(clean(wind.group(1)), clean(wind.group(1))) if wind else None,
                            "reported_at": jp_date(*stamp.groups()) if stamp else None,
                            "source_name": "이시우치 마루야마 스키장 공식", "source_url": ISHIUCHI_URL}}


WIND_KO = {"おだやか": "잔잔함", "やや強い": "약간 강함", "強い": "강함", "強風": "강풍", "無風": "무풍"}


# --- Madarao: snow and weather box on the official top page (Iiyama city's Madarao station)
MADARAO_URL = "https://www.madarao.jp/ski/"


def parse_madarao(html):
    field = {clean(k): clean(v) for k, v in re.findall(r'(?s)<dt>(.*?)</dt>\s*<dd>(.*?)</dd>', html)}
    stamp = re.search(r"(\d{1,2})/(\d{1,2})\s*(\d{1,2}:\d{2})", field.get("積雪・気象状況", ""))
    if "気温" not in field:
        raise RuntimeError("weather box not found")
    weather = field.get("天候")
    weather = None if weather in (None, "", "-") else weather
    return {"ng_madarao": {"weather": weather_ko(weather) if weather else None, "weather_raw": weather,
                           "temperature_c": num(field.get("気温")),
                           "snow_depth_cm": num(field.get("積雪")), "snowfall_24h_cm": num(field.get("降雪（24H）")),
                           "reported_at": jp_date(*stamp.groups()) if stamp else None,
                           "source_name": "마다라오 공식 (이이야마시 마다라오 관측소)", "source_url": MADARAO_URL}}


DIR_KO = {"北": "북", "南": "남", "東": "동", "西": "서"}


def hakkoda_wind(text):
    """'東 E　25m/s' -> '동 25m/s' (the ropeway writes the direction in kanji and English)."""
    if not text:
        return None
    m = re.search(r"([北南東西]{1,3}).*?(\d+(?:\.\d+)?\s*m/s)", text)
    if not m:
        return text
    return "".join(DIR_KO[c] for c in m.group(1)) + "풍 " + m.group(2).replace(" ", "")


# --- Hakkoda Ropeway: summit conditions table the ropeway posts on its top page -----------
HAKKODA_URL = "https://hakkoda-ropeway.jp/"


def parse_hakkoda(html):
    box = re.search(r'(?s)Summit Weather Conditions(.*?)</table>', html)
    if not box:
        raise RuntimeError("summit table not found")
    cells = [clean(c) for c in re.findall(r'(?s)<td[^>]*>(.*?)</td>', box.group(1))]
    row = {cells[i].split()[0]: cells[i + 1] for i in range(0, len(cells) - 1, 2) if cells[i]}
    w = row.get("天候", "")
    temps = re.findall(r"(-?\d+(?:\.\d+)?)\s*℃", w)
    if not temps:
        return {}
    label = re.split(r"[（(]|-?\d", w)[0].strip() or None
    return {"hakkoda": {"weather": weather_ko(label) if label else None, "weather_raw": label,
                        "top_temperature_c": float(temps[0]),
                        "temperature_c": float(temps[1]) if len(temps) > 1 else None,
                        "wind": hakkoda_wind(row.get("風速")),
                        "source_name": "핫코다 로프웨이 공식 (산정역)", "source_url": HAKKODA_URL}}


# --- Marunuma Kogen: weather box and ropeway summit/base panel on the official top page ----
MARUNUMA_URL = "https://www.marunuma.jp/winter/"


def parse_marunuma(html):
    head = re.search(r"(\d{4})/(\d{1,2})/(\d{1,2})\s*(\d{1,2}:\d{2})の予報", html)
    cards = re.findall(r'(?s)weatherpanel-card-name">(.*?)</h3>.*?weatherpanel-card-weather-name">(.*?)</p>.*?weatherpanel-card-value[^>]*>\s*(-?\d+(?:\.\d+)?)', html)
    snow = re.search(r'(?s)積雪量</h4>\s*<p[^>]*>\s*(-?\d+(?:\.\d+)?)', html)
    if not cards:
        raise RuntimeError("weather panel not found")
    top = next((c for c in cards if "山頂" in c[0]), None)
    base = next((c for c in cards if "山麓" in c[0]), None)
    main = base or top
    w = clean(main[1])
    return {"gt_marunuma": {"weather": weather_ko(w), "weather_raw": w,
                            "temperature_c": float(base[2]) if base else None,
                            "top_temperature_c": float(top[2]) if top else None,
                            "snow_depth_cm": float(snow.group(1)) if snow else None,
                            "reported_at": f"{head.group(1)}-{int(head.group(2)):02d}-{int(head.group(3)):02d} {head.group(4)}" if head else None,
                            "source_name": "마루누마 고원 공식 (게시 예보값)", "source_url": MARUNUMA_URL}}


# --- Kawaba: "現在のスキー場" block on the official top page ---------------------------------
KAWABA_URL = "https://www.kawaba.co.jp/"


def parse_kawaba(html):
    box = re.search(r'(?s)weather-block(.*?)</dl>', html)
    if not box:
        raise RuntimeError("weather block not found")
    b = box.group(1)
    def field(cls):
        m = re.search(r'(?s)weather-%s">(.*?)</dd>' % cls, b)
        return clean(m.group(1)) if m else ""
    icon = re.search(r'weather/img_([a-z_]+)\.svg', b)
    stamp = re.search(r"(\d{4})/(\d{2})/(\d{2})/(\d{1,2}:\d{2})", b)
    label = icon.group(1).replace("_", " ") if icon else None
    wind = num(field("wind"))
    return {"gt_kawaba": {"weather": weather_ko(label) if label else None, "weather_raw": label,
                          "temperature_c": num(field("temperature")),
                          "snow_depth_cm": num(field("amount")),
                          "wind": f"{wind:g}m/s" if wind is not None else None,
                          "reported_at": f"{stamp.group(1)}-{stamp.group(2)}-{stamp.group(3)} {stamp.group(4)}" if stamp else None,
                          "source_name": "가와바 스키장 공식", "source_url": KAWABA_URL}}


# --- Takasu Snow Park / Dynaland: shared condition box on each official top page ----------
TAKASU_URL = "https://www.takasu.gr.jp/"
DYNALAND_URL = "https://www.dynaland.co.jp/"


def condition_box(html, rid, name, url):
    box = re.search(r'(?s)condition-body(.*?)condition-img', html)
    if not box:
        raise RuntimeError("condition box not found")
    b = box.group(1)
    year = re.search(r'class="year">(\d{4})', b)
    date = re.search(r'class="date">(\d{1,2})\.(\d{1,2})', b)
    hour = re.search(r'class="hour">(AM|PM)(\d{1,2}):(\d{2})', b)
    weather = re.search(r'(?s)class="weather">.*?</figure>([^<]*)<', b)
    temp = re.search(r'(?s)class="temperature">.*?</figure>\s*(-?\d+(?:\.\d+)?)?\s*<span>', b)
    snow = re.search(r'(?s)class="snow">.*?</figure>\s*(\d+(?:\.\d+)?)?\s*<span>', b)
    stamp = None
    if year and date:
        stamp = f"{year.group(1)}-{int(date.group(1)):02d}-{int(date.group(2)):02d}"
        if hour:
            h = int(hour.group(2)) % 12 + (12 if hour.group(1) == "PM" else 0)
            stamp += f" {h:02d}:{hour.group(3)}"
    w = clean(weather.group(1)) if weather else None
    return {rid: {"weather": weather_ko(w) if w else None, "weather_raw": w or None,
                  "temperature_c": float(temp.group(1)) if temp and temp.group(1) else None,
                  "snow_depth_cm": float(snow.group(1)) if snow and snow.group(1) else None,
                  "reported_at": stamp, "source_name": name, "source_url": url}}


def parse_takasu(html):
    return condition_box(html, "gh_takasu", "다카스 스노파크 공식", TAKASU_URL)


def parse_dynaland(html):
    return condition_box(html, "gh_dynaland", "다이나랜드 공식", DYNALAND_URL)


# --- Meiho: weather, summit/base temperature and snow on the official winter top page -----
MEIHO_URL = "https://www.meihoski.co.jp/winter/"


def parse_meiho(html):
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)p-topInfoClimate__term">(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>', html)}
    if not rows:
        raise RuntimeError("climate box not found")
    weather = re.search(r'p-topInfoWeather__weatherText">([^<]*)<', html)
    stamp = re.search(r'p-topInfoWeather__update">\s*(\d{1,2})/(\d{1,2})\s*(\d{1,2}:\d{2})', html)
    w = clean(weather.group(1)) if weather else None
    return {"gh_meihou": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                          "top_temperature_c": num(rows.get("気温山頂") or rows.get("気温 山頂")),
                          "temperature_c": num(rows.get("気温山麓") or rows.get("気温 山麓")),
                          "snow_depth_cm": num(rows.get("積雪")),
                          "reported_at": jp_date(*stamp.groups()) if stamp else None,
                          "source_name": "메이호 스키장 공식", "source_url": MEIHO_URL}}


# --- Grand Snow Okuibuki: today's box on the official top page ----------------------------
OKUIBUKI_URL = "https://www.okuibuki.co.jp/"


def parse_okuibuki(html):
    items = {clean(k): clean(v) for k, v in re.findall(r'(?s)lcl-open-item__ttl">(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>', html)}
    if "気温" not in items:
        raise RuntimeError("today box not found")
    icon = re.search(r'ico_weather_([a-z_]+)', html)
    month = re.search(r'lcl-open-date__month">(\d{1,2})<', html)
    day = re.search(r'lcl-open-date__day">(\d{1,2})<', html)
    upd = re.search(r'lcl-open-day__update">(\d{1,2}:\d{2})', html)
    label = icon.group(1).replace("_", " ") if icon else None
    return {"kc_grand_snow": {"weather": weather_ko(label) if label else None, "weather_raw": label,
                              "temperature_c": num(items.get("気温")),
                              "snow_depth_cm": num(items.get("積雪")),
                              "reported_at": jp_date(month.group(1), day.group(1), upd.group(1) if upd else None) if month and day else None,
                              "source_name": "그란스노 오쿠이부키 공식", "source_url": OKUIBUKI_URL}}


# --- Yuzawa Kogen: date / temperature / wind box on the official top page -----------------
YUZAWA_KOGEN_URL = "https://www.yuzawakogen.com/"


def parse_yuzawa_kogen(html):
    temp = re.search(r'(?s)mvBox-col--temp">.*?mvBox-weather__value">\s*(-?\d+(?:\.\d+)?)', html)
    if not temp:
        raise RuntimeError("weather box not found")
    wind = re.search(r'(?s)mvBox-col--wind">.*?mvBox-weather__value">(.*?)</span>', html)
    date = re.search(r'mvBox-date__date">(\d{1,2})/(\d{1,2})<', html)
    w = clean(wind.group(1)) if wind else None
    return {"ni_yuzawa_kogen": {"temperature_c": float(temp.group(1)),
                                "wind": WIND_KO.get(w, w) if w else None,
                                "reported_at": jp_date(*date.groups()) if date else None,
                                "source_name": "유자와 고원 스키장 공식", "source_url": YUZAWA_KOGEN_URL}}


# --- Tambara Ski Park: "TODAY'S CONDITION" list on the official winter top page ------------
TAMBARA_URL = "https://www.tambara.co.jp/winter/"


def parse_tambara(html):
    box = re.search(r'(?s)s25-conditionsTitle(.*?)<!--/con', html) or re.search(r'(?s)s25-conditionsTitle(.*?)</section>', html)
    if not box:
        raise RuntimeError("conditions box not found")
    b = box.group(1)
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)<div>\s*<span>([^<]*)</span>\s*<span>(.*?)</span>\s*</div>', b)}
    date = re.search(r"(\d{4})/(\d{2})/(\d{2})", b)
    if "気温" not in rows:
        raise RuntimeError("temperature not found")
    w = rows.get("天候") or None
    return {"gt_tambara": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                           # only a number written before ℃ (an empty reading once picked up a phone number, 8451)
                           "temperature_c": temp_c(rows.get("気温")),
                           "snow_depth_cm": num(rows.get("積雪")),
                           "reported_at": "-".join(date.groups()) if date else None,
                           "source_name": "탄바라 스키파크 공식", "source_url": TAMBARA_URL}}


# --- Sugadaira Kogen: today's box on the official top page ---------------------------------
SUGADAIRA_URL = "https://sugadaira-snowresort.com/"


def parse_sugadaira(html):
    box = re.search(r'(?s)block-info01">(.*?)block-info-lift', html)
    if not box:
        raise RuntimeError("info box not found")
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)<dt>(.*?)</dt>\s*<dd>(.*?)</dd>', box.group(1))}
    temp = num(rows.get("気温"))
    if temp is None:
        return {}
    return {"ng_sugadaira": {"temperature_c": temp, "snow_depth_cm": num(rows.get("積雪")),
                             "source_name": "스가다이라 고원 공식", "source_url": SUGADAIRA_URL}}


# --- Fujimi Panorama: "山頂付近の天気" table on the official snow top page --------------------
FUJIMI_PANORAMA_URL = "https://www.fujimipanorama.com/snow/"


def parse_fujimi_panorama(html):
    box = re.search(r'(?s)山頂付近の天気(.*?)</table>', html)
    if not box:
        raise RuntimeError("weather table not found")
    b = box.group(1)
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)<th[^>]*>(.*?)</th>\s*<td[^>]*>(.*?)</td>', b)}
    stamp = re.search(r"(\d{1,2})/(\d{1,2})\s+(\d{1,2}:\d{2})更新", b)
    w = rows.get("天気") or None
    temp = num(rows.get("気温"))
    if temp is None:
        return {}
    return {"ng_fujimi_panorama": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                                   "top_temperature_c": temp, "top_snow_depth_cm": num(rows.get("積雪")),
                                   "reported_at": jp_date(*stamp.groups()) if stamp else None,
                                   "source_name": "후지미 파노라마 공식 (산정 부근)", "source_url": FUJIMI_PANORAMA_URL}}


# --- Kurumayama Kogen SKYPARK: "ゲレンデ状況 TODAY" list on the official winter page --------
KURUMAYAMA_URL = "https://winter.kurumayama-skypark.com/"


def parse_kurumayama(html):
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)gs2627__k">(.*?)</span>\s*<span class="gs2627__v">(.*?)</span>', html)}
    if not rows:
        raise RuntimeError("today list not found")
    temp = num(rows.get("現在の気温"))
    if temp is None:
        return {}
    w = rows.get("天気")
    w = None if w in (None, "", "ー", "-") else w
    return {"ng_kurumayama": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                              "temperature_c": temp, "snow_depth_cm": num(rows.get("積雪")),
                              "source_name": "구루마야마 고원 SKYPARK 공식", "source_url": KURUMAYAMA_URL}}


# --- Tangram Ski Circus: "SKI AREA CONDITION" box on the official ski top page -------------
TANGRAM_URL = "https://www.tangram.jp/ski/"


def parse_tangram(html):
    box = re.search(r'(?s)conditionArea(.*?)cdLift', html)
    if not box:
        raise RuntimeError("condition box not found")
    b = box.group(1)
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)<th>(.*?)</th>\s*<td>(.*?)</td>', b)}
    weather = re.search(r'(?s)cdWeather">.*?</p>\s*<p>([^<]*)</p>', b)
    stamp = re.search(r"(\d{4})\.(\d{2})\.(\d{2})\s+(\d{1,2}:\d{2})", b)
    w = clean(weather.group(1)) if weather else None
    return {"ng_tangram": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                           # only a number written before ℃ (an empty reading once picked up a phone number, 8451)
                           "temperature_c": temp_c(rows.get("気温")), "snow_depth_cm": num(rows.get("積雪")),
                           "reported_at": f"{stamp.group(1)}-{stamp.group(2)}-{stamp.group(3)} {int(stamp.group(4).split(':')[0]):02d}:{stamp.group(4).split(':')[1]}" if stamp else None,
                           "source_name": "탄그램 스키서커스 공식", "source_url": TANGRAM_URL}}


# --- Sapporo Kokusai: "realtime" condition tiles on the official top page ------------------
KOKUSAI_URL = "https://www.sapporo-kokusai.jp/"


def parse_kokusai(html):
    tiles = re.findall(r'(?s)realtime__text_large">(.*?)realtime__text_small">\s*<p>([^<]*)</p>', html)
    rows = {label.strip().upper(): clean(value.split("</div>")[0] if "</div>" in value else value) for value, label in tiles}
    rows = {k: clean(re.sub(r'(?s)^.*?realtime__text_count">', "", v)) for k, v in rows.items()}
    if "TEMPERATURE" not in rows:
        raise RuntimeError("realtime tiles not found")
    wind = num(rows.get("WIND"))
    return {"kokusai": {"temperature_c": num(rows.get("TEMPERATURE")),
                        "top_snow_depth_cm": num(rows.get("SNOW ACCUMULATION")),
                        "snowfall_24h_cm": num(rows.get("SNOWFALL")),
                        "wind": f"{wind:g}m/s" if wind is not None else None,
                        "source_name": "삿포로 국제 스키장 공식 (신설=전날 밤부터)", "source_url": KOKUSAI_URL}}


# --- Inawashiro: CONDITION bar on the official top page ------------------------------------
INAWASHIRO_URL = "https://www.inawashiro-ski.com/"


def parse_inawashiro(html):
    # the condition bar is followed by another card, the end of the section, or (since Dec 2026) the slider controls
    box = re.search(r'(?s)topCondition-card(.*?)(?:topCondition-card|</section>|carousel-control|$)', html)
    if not box:
        raise RuntimeError("condition bar not found")
    b = box.group(1)
    rows = {}
    pairs = re.findall(r'(?s)<div>([^<]{1,8})</div>\s*(?:<span[^>]*>\(?([^<)]*)\)?</span>\s*</div>)?\s*<div[^>]*>([^<]*)</div>', b)
    for label, area, value in pairs:
        rows[label.strip() + (area or "").strip()] = value.strip()
    date = re.search(r"(\d{4})/(\d{2})/(\d{2})", b)
    temp = num(rows.get("気温"))
    if temp is None:
        return {}
    w = rows.get("天気")
    w = None if w in (None, "", "-") else w
    return {"inawashiro": {"weather": weather_ko(w) if w else None, "weather_raw": w, "temperature_c": temp,
                           "snow_depth_cm": num(rows.get("積雪ベースエリア")),
                           "top_snow_depth_cm": num(rows.get("積雪スカイエリア")),
                           "reported_at": "-".join(date.groups()) if date else None,
                           "source_name": "이나와시로 스키장 공식", "source_url": INAWASHIRO_URL}}


# --- Kamui Ski Links: "本日のゲレンデ" band on the official top page ------------------------
KAMUI_URL = "https://www.kamui-skilinks.com/"


def parse_kamui(html):
    box = re.search(r'(?s)today-status-band__conditions(.*?)today-status-band__ops', html)
    if not box:
        raise RuntimeError("status band not found")
    b = box.group(1)
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)<dt>(.*?)</dt>\s*<dd>(.*?)</dd>', b)}
    weather = re.search(r'visually-hidden">([^<]*)<', b)
    stamp = re.search(r'updated-at">\s*(\d{4})\.(\d{2})\.(\d{2})\s+(\d{1,2}:\d{2})', html)
    w = clean(weather.group(1)) if weather else None
    return {"kamui": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                      "top_temperature_c": num(rows.get("山頂")), "temperature_c": num(rows.get("山麓")),
                      "snow_depth_cm": num(rows.get("積雪")), "snowfall_24h_cm": num(rows.get("新雪")),
                      "reported_at": f"{stamp.group(1)}-{stamp.group(2)}-{stamp.group(3)} {int(stamp.group(4).split(':')[0]):02d}:{stamp.group(4).split(':')[1]}" if stamp else None,
                      "source_name": "카무이 스키링크스 공식", "source_url": KAMUI_URL}}


# --- Kusatsu Onsen: Tenguyama box on the official winter top page --------------------------
KUSATSU_URL = "https://www.932-onsen.com/winter/"


def parse_kusatsu(html):
    rows = {clean(k): clean(v) for k, v in re.findall(r'(?s)top_tenki_name">([^<]*)</p>\s*<p class="top_tenki_item">(.*?)</p>', html)}
    if not rows:
        raise RuntimeError("tenki box not found")
    return {"gt_kusatsu": {"temperature_c": num(rows.get("気温")), "snow_depth_cm": num(rows.get("積雪")),
                           "source_name": "구사쓰 온천 스키장 공식 (기온은 사이트가 받아 쓰는 외부 값)", "source_url": KUSATSU_URL}}


# --- Minakami Hodaigi: "TODAY'S CONDITION" box on the official top page --------------------
HODAIGI_URL = "https://hodaigi.jp/"


def parse_hodaigi(html):
    box = re.search(r'(?s)b01__fv_condition_info(.*?)spblock', html)
    if not box:
        raise RuntimeError("condition box not found")
    b = box.group(1)
    rows = {clean(re.sub(r"<span.*?</span>", "", k)): clean(v) for k, v in re.findall(r'(?s)<dt[^>]*>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>', b)}
    stamp = re.search(r"(\d{4})\.(\d{1,2})\.(\d{1,2})\s+(\d{1,2}:\d{2})", b)
    temp = num(rows.get("気温"))
    if temp is None:
        return {}
    return {"gt_minakami_hodaigi": {"temperature_c": temp, "snow_depth_cm": num(rows.get("積雪")),
                                    "snowfall_24h_cm": num(rows.get("過去24h積雪量")),
                                    "reported_at": f"{stamp.group(1)}-{int(stamp.group(2)):02d}-{int(stamp.group(3)):02d} {int(stamp.group(4).split(':')[0]):02d}:{stamp.group(4).split(':')[1]}" if stamp else None,
                                    "source_name": "미나카미 호다이기 공식", "source_url": HODAIGI_URL}}


# --- Oze Iwakura: condition panel on the official ski top page -----------------------------
OZE_IWAKURA_URL = "https://www.oze-iwakura.co.jp/ski/"


def parse_oze_iwakura(html):
    box = re.search(r'(?s)class="status-before">(.*?status-after.*?</dl>)', html)
    if not box:
        raise RuntimeError("status panel not found")
    b = box.group(1)
    vals = {clean(k): float(v) for k, v in re.findall(r'(?s)<p>([^<]*)<span><em>(-?\d+(?:\.\d+)?)</em>', b)}
    weather = re.search(r'(?s)class="weather">.*?</i>([^<]*)<', b)
    month = re.search(r'class="month">(\d{1,2})<', b)
    day = re.search(r'class="day">(\d{1,2})<', b)
    hm = re.search(r"(\d{1,2}:\d{2})\s*update", b)
    if "山麓" not in vals and "山頂" not in vals:
        return {}
    w = clean(weather.group(1)) if weather else None
    return {"gt_oze_iwakura": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                               "temperature_c": vals.get("山麓"), "top_temperature_c": vals.get("山頂"),
                               "snow_depth_cm": vals.get("ベース"), "top_snow_depth_cm": vals.get("上部"),
                               "reported_at": jp_date(month.group(1), day.group(1), hm.group(1) if hm else None) if month and day else None,
                               "source_name": "오제 이와쿠라 공식", "source_url": OZE_IWAKURA_URL}}


# --- Katashina Kogen: indicator bar on the official winter top page ------------------------
KATASHINA_URL = "https://katashinakogen.co.jp/winter/"


def parse_katashina(html):
    box = re.search(r'(?s)class="indicator">(.*?)class="condition"', html)
    if not box:
        raise RuntimeError("indicator not found")
    b = box.group(1)
    temp = re.search(r'(?s)class="temp">.*?<b>\s*(-?\d+(?:\.\d+)?)\s*</b>', b)
    snow = re.search(r'(?s)class="snow">.*?<b>\s*(\d+(?:\.\d+)?)\s*</b>', b)
    weather = re.search(r'(?s)class="weather">.*?<br>\s*([^<]*)<', b)
    date = re.search(r'date-dnum">(\d{1,2})/(\d{1,2})<', b)
    if not temp:
        return {}
    w = clean(weather.group(1)) if weather else None
    return {"gt_katashina": {"weather": weather_ko(w) if w else None, "weather_raw": w,
                             "temperature_c": float(temp.group(1)),
                             "snow_depth_cm": float(snow.group(1)) if snow else None,
                             "reported_at": jp_date(*date.groups()) if date else None,
                             "source_name": "가타시나 고원 공식", "source_url": KATASHINA_URL}}


# --- Asahidake: 姿見駅 (1600 m) weather box on the ropeway page ------------------------------------
ASAHIDAKE_URL = "https://asahidake.hokkaido.jp/ja/"


def parse_asahidake(html):
    box = re.search(r'(?s)現在の旭岳(.*?)</table>', html)
    if not box:
        raise RuntimeError("weather box not found")
    b = box.group(1)
    stamp = re.search(r'(\d{4})/(\d{1,2})/(\d{1,2})\s+(\d{1,2}):(\d{2})\s*(am|pm)', b, re.I)
    cell = lambda label: re.search(r'(?s)<th[^>]*>' + label + r'</th>\s*<td>(.*?)</td>', b)
    temp, wind, depth, weather = cell('気温'), cell('風速'), cell('積雪'), cell('天候')
    t = temp_c(temp.group(1)) if temp else None
    reported = None
    if stamp:
        y, mo, d, h, mi, ap = stamp.groups()
        h = int(h) % 12 + (12 if ap.lower() == 'pm' else 0)
        reported = f"{y}-{int(mo):02d}-{int(d):02d} {h:02d}:{mi}"
    w = clean(weather.group(1)) if weather else None
    # the reading is at the summit station (1600 m): kept as the top temperature, so it is scored at that height
    return {"asahidake": {"weather": weather_ko(w) if w else None, "weather_raw": w or None,
                          "temperature_c": None, "top_temperature_c": t,
                          "wind_ms": num(wind.group(1)) if wind else None,
                          "top_snow_depth_cm": num(depth.group(1)) if depth else None,
                          "reported_at": reported, "source_name": "아사히다케 로프웨이 공식 (스가타미역 1600m)",
                          "source_url": ASAHIDAKE_URL}}


SOURCES = [
    ("hakuba", HAKUBA_URL, parse_hakuba),
    ("shiga", SHIGA_URL, parse_shiga),
    ("rusutsu", RUSUTSU_URL, parse_rusutsu),
    ("kiroro", KIRORO_URL, parse_kiroro),
    ("tomamu", TOMAMU_URL, parse_tomamu),
    ("nozawa", NOZAWA_URL, parse_nozawa),
    ("hirafu", HIRAFU_URL, parse_hirafu),
    ("asahidake", ASAHIDAKE_URL, parse_asahidake),
    ("ryuo", RYUO_URL, parse_ryuo),
    ("zao", ZAO_URL, parse_zao),
    ("appi", APPI_URL, parse_appi),
    ("geto", GETO_URL, parse_geto),
    ("ishiuchi", ISHIUCHI_URL, parse_ishiuchi),
    ("madarao", MADARAO_URL, parse_madarao),
    ("hakkoda", HAKKODA_URL, parse_hakkoda),
    ("marunuma", MARUNUMA_URL, parse_marunuma),
    ("kawaba", KAWABA_URL, parse_kawaba),
    ("takasu", TAKASU_URL, parse_takasu),
    ("dynaland", DYNALAND_URL, parse_dynaland),
    ("meiho", MEIHO_URL, parse_meiho),
    ("okuibuki", OKUIBUKI_URL, parse_okuibuki),
    ("yuzawa_kogen", YUZAWA_KOGEN_URL, parse_yuzawa_kogen),
    ("tambara", TAMBARA_URL, parse_tambara),
    ("sugadaira", SUGADAIRA_URL, parse_sugadaira),
    ("fujimi_panorama", FUJIMI_PANORAMA_URL, parse_fujimi_panorama),
    ("kurumayama", KURUMAYAMA_URL, parse_kurumayama),
    ("tangram", TANGRAM_URL, parse_tangram),
    ("kokusai", KOKUSAI_URL, parse_kokusai),
    ("inawashiro", INAWASHIRO_URL, parse_inawashiro),
    ("kamui", KAMUI_URL, parse_kamui),
    ("kusatsu", KUSATSU_URL, parse_kusatsu),
    ("hodaigi", HODAIGI_URL, parse_hodaigi),
    ("oze_iwakura", OZE_IWAKURA_URL, parse_oze_iwakura),
    ("katashina", KATASHINA_URL, parse_katashina),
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
        body = fetch(url)
        try:
            return name, parser(body)
        except Exception as error:  # say what the page looked like, so a changed or blocked page can be told apart
            title = re.search(r"(?is)<title[^>]*>(.*?)</title>", body or "")
            raise RuntimeError(f"{type(error).__name__}: {error} (page: {len(body or '')} chars, title {clean(title.group(1))[:60] if title else '-'!r})") from error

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
                if name == "hakuba":
                    old = previous.get(rid, {})
                    if (old.get("reported_at") or "") > entry["reported_at"]:
                        continue
                    check_hakuba_snow(entry, old)
                if rid == "kiroro":
                    archive_kiroro(entry, datetime.now(JST).isoformat(timespec="seconds"))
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
