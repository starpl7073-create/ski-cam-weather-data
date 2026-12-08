#!/usr/bin/env python3
"""Collect official slope open/close status from Korean ski resort websites.

Writes resort-status.json. Standard library only. Each resort is parsed on its own,
so one site changing its page does not affect the others; a resort that fails keeps
its previous entry (marked stale) instead of disappearing.

The values are the resorts' own public "slope open status" tables. They are shown
with a link back to the official page. Requests are kept to one per resort per run.
"""
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTPUT = os.environ.get("STATUS_OUTPUT", os.path.join(ROOT, "resort-status.json"))
KST = timezone(timedelta(hours=9))
UA = "Mozilla/5.0 (compatible; ski-cam-weather-data/1.0; +https://github.com/starpl7073-create/ski-cam-weather-data)"

# name: columns joined for the slope name; day/night/late: status columns; skip: column whose text marks
# a slope that is not run this season (excluded from the total).
RESORTS = {
    "high1": {
        "name": "하이원",
        "url": "https://www.high1.com/ski/slopeView.do?key=748&mode=p",
        "caption": "슬로프 오픈현황",
        "name_cols": [0, 1], "day": 2, "night": 3,
    },
    "yongpyong": {
        "name": "모나 용평",
        "url": "https://www.yongpyong.co.kr/kor/skiNboard/slope/openStatusBoard.do",
        "caption": "슬로프 오픈 현황",
        "name_cols": [1], "day": 2, "night": 3, "skip": 4,
        "date": r"슬로프 오픈 현황\s*\((\d{4}-\d{2}-\d{2})\)",
    },
    "konjiam": {
        "name": "곤지암",
        "url": "https://www.konjiamresort.co.kr/ski/slopeOpenClose.dev",
        "caption": "슬로프 오픈 현황",
        "name_cols": [0], "day": 2, "night": 3, "late": 4,
    },
    # JSON endpoints that the resorts' own slope pages load (public, no key).
    "phoenix": {
        "name": "휘닉스 평창",
        "url": "https://phoenixhnr.co.kr/api/snowpark/slope",
        "page": "https://phoenixhnr.co.kr/static/pyeongchang/snowpark/slope-lift",
        "json": "phoenix",
    },
    "oak": {
        "name": "오크밸리",
        "url": "https://api.oakvalley.co.kr/api/v1/skis/slopes",
        "page": "https://oakvalley.co.kr/ski/introduction/slope",
        "json": "oak",
    },
    # Page-specific formats.
    "alpensia": {
        "name": "알펜시아",
        "url": "https://www.alpensia.com/ski/slope-now.do",
        "custom": "alpensia",
    },
    "jisan": {
        "name": "지산",
        "url": "https://www.jisanresort.co.kr/w/ski/slopes/info.asp",
        "custom": "jisan",
    },
    "vivaldi": {
        "name": "비발디파크",
        "url": "https://www.sonohotelsresorts.com/skiboard/status",
        "custom": "vivaldi",
    },
}
ALPENSIA_SLOPES = {"alpa": "알파", "bravo": "브라보", "charlie": "찰리", "delta": "델타", "eco": "에코", "foxtrot": "폭스트롯"}
OPEN = re.compile(r"^\s*open\s*$", re.I)


class TableGrid(HTMLParser):
    """Collect every <table> as caption + body rows, expanding rowspan/colspan."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables, self._stack = [], []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "table":
            self._stack.append({"caption": "", "rows": [], "carry": {}, "row": None, "cell": None, "in_caption": False, "in_body": False})
        elif not self._stack:
            return
        t = self._stack[-1] if self._stack else None
        if tag == "caption":
            t["in_caption"] = True
        elif tag == "tbody":
            t["in_body"] = True
        elif tag == "thead":
            t["in_head"] = True
        elif tag == "tr":
            t["row"], t["has_td"] = [], False
        elif tag in ("td", "th") and t["row"] is not None:
            t["has_td"] = t["has_td"] or tag == "td"
            t["cell"] = {"text": "", "rs": int(a.get("rowspan") or 1), "cs": int(a.get("colspan") or 1)}
        elif tag == "br" and t and t["cell"] is not None:
            t["cell"]["text"] += " "

    def handle_endtag(self, tag):
        if not self._stack:
            return
        t = self._stack[-1]
        if tag == "caption":
            t["in_caption"] = False
        elif tag == "thead":
            t["in_head"] = False
        elif tag in ("td", "th") and t["cell"] is not None:
            self._fill_carry(t)
            cell = t["cell"]
            text = " ".join(cell["text"].split())
            for _ in range(cell["cs"]):
                t["row"].append(text)
                if cell["rs"] > 1:
                    t["carry"][len(t["row"]) - 1] = [text, cell["rs"] - 1]
            t["cell"] = None
        elif tag == "tr" and t["row"] is not None:
            self._fill_carry(t, end=True)
            # Body rows only: inside <tbody>, or rows with data cells when a table has no <tbody>.
            if not t.get("in_head") and (t["in_body"] or t["has_td"]):
                t["rows"].append(t["row"])
            t["row"] = None
        elif tag == "table":
            self.tables.append({"caption": " ".join(t["caption"].split()), "rows": t["rows"]})
            self._stack.pop()

    def _fill_carry(self, t, end=False):
        # Insert values carried down from rowspan cells above, at the current position.
        while True:
            col = len(t["row"])
            carried = t["carry"].get(col)
            if not carried:
                if end and any(k > col for k in t["carry"]):
                    col = min(k for k in t["carry"] if k > col)
                    while len(t["row"]) < col:
                        t["row"].append("")
                    continue
                return
            t["row"].append(carried[0])
            carried[1] -= 1
            if carried[1] == 0:
                del t["carry"][col]

    def handle_data(self, data):
        if not self._stack:
            return
        t = self._stack[-1]
        if t["in_caption"]:
            t["caption"] += data
        elif t["cell"] is not None:
            t["cell"]["text"] += data


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9", "Accept": "application/json, text/html;q=0.9"})
    with urllib.request.urlopen(req, timeout=30) as res:
        raw = res.read()
        charset = res.headers.get_content_charset() or "utf-8"
    return raw.decode(charset, errors="replace")


def cell(row, index):
    return row[index] if index is not None and index < len(row) else ""


def parse_phoenix(data):
    # One item per slope and operating period; items without slopeOpenYn are closed.
    slopes = {}
    for item in data:
        name = (item.get("slopeNm") or "").strip()
        if not name:
            continue
        entry = slopes.setdefault(name, {"name": name, "day": False, "night": False})
        if item.get("slopeOpenYn") == "Y":
            period = item.get("slopeOpenDivNm") or ""
            if "야간" in period or "심야" in period:
                entry["night"] = True
            else:
                entry["day"] = True
    return list(slopes.values()), None


def parse_oak(data):
    # Time slots 1-2 are daytime (09-17), 3-5 are evening/night (from 17:00).
    body = data.get("data") or {}
    slopes = []
    for group in body.get("groups") or []:
        for item in group.get("items") or []:
            name = (item.get("name") or "").strip()
            if not name:
                continue
            slopes.append({
                "name": f"슬로프 {name}",
                "day": bool(item.get("open1") or item.get("open2")),
                "night": bool(item.get("open3") or item.get("open4") or item.get("open5")),
            })
    stamp = data.get("dateTime") or ""
    return slopes, stamp[:10] or None


def strip_tags(html):
    html = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html)
    return " ".join(re.sub(r"<[^>]+>", " ", html).split())


def parse_alpensia(html):
    # The page sets, per slope, the day/night operating date range and compares it with today.
    today = datetime.now(KST).strftime("%Y%m%d")

    def var(name):
        m = re.search(r"var\s+" + name + r"\s*=\s*[\"']([^\"']*)[\"']", html)
        return re.sub(r"\D", "", m.group(1)) if m else ""

    def within(start, end):
        return bool(start and end and start <= today <= end)

    slopes = []
    for key, name in ALPENSIA_SLOPES.items():
        if not re.search(r"var\s+" + key + r"Sday\s*=", html):
            continue
        slopes.append({
            "name": name,
            "day": within(var(key + "Sday"), var(key + "Eday")),
            "night": within(var(key + "Snight"), var(key + "Enight")),
        })
    return slopes, None


def parse_jisan(html):
    # Slopes are columns; rows are 주간/야간/심야; each cell is an open/close icon.
    m = re.search(r"(?is)<table[^>]*>\s*<caption>[^<]*슬로프 오픈 현황[^<]*</caption>(.*?)</table>", html)
    if not m:
        raise RuntimeError("status table not found")
    table = m.group(1)
    head = re.search(r"(?is)<thead>(.*?)</thead>", table)
    first_row = re.search(r"(?is)<tr[^>]*>(.*?)</tr>", head.group(1) if head else "")
    names = [strip_tags(c) for c in re.findall(r"(?is)<th[^>]*>(.*?)</th>", first_row.group(1) if first_row else "")][1:]
    body = re.search(r"(?is)<tbody>(.*?)</tbody>", table)
    rows = re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", body.group(1) if body else "")
    slopes = [{"name": ("슬로프 " + n) if re.match(r"^\d", n) else n, "day": False, "night": False} for n in names if n]
    for row in rows:
        cells = re.findall(r"(?is)<t[dh][^>]*>(.*?)</t[dh]>", row)
        if not cells:
            continue
        label = strip_tags(cells[0])
        period = "day" if "주간" in label else "night"
        for slope, cell_html in zip(slopes, cells[1:]):
            src = " ".join(re.findall(r"(?i)src=[\"']([^\"']+)", cell_html)).lower()
            if "open" in src and "close" not in src:
                slope[period] = True
    return slopes, None


def parse_vivaldi(html):
    # Only an overall day/night/late-night status per date is published, not per slope.
    text = strip_tags(html)
    i = text.find("오늘의 운영상황")
    m = re.search(r"(\d{1,2})월\s*(\d{1,2})일[^주]{0,10}주간\s*(\S+)\s*야간\s*(\S+)\s*심야\s*(\S+)", text[i:] if i >= 0 else text)
    if not m:
        raise RuntimeError("today's status not found")
    return {"day_text": m.group(3), "night_text": m.group(4), "late_text": m.group(5),
            "board_date": f"{datetime.now(KST).year}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"}


def parse(html, conf):
    if conf.get("custom") in ("alpensia", "jisan"):
        slopes, board_date = {"alpensia": parse_alpensia, "jisan": parse_jisan}[conf["custom"]](html)
        if len(slopes) < 3:
            raise RuntimeError(f"only {len(slopes)} slopes parsed")
        return slopes, board_date
    if conf.get("json"):
        slopes, board_date = {"phoenix": parse_phoenix, "oak": parse_oak}[conf["json"]](json.loads(html))
        if len(slopes) < 3:
            raise RuntimeError(f"only {len(slopes)} slopes parsed")
        return slopes, board_date
    grid = TableGrid()
    grid.feed(html)
    table = next((t for t in grid.tables if conf["caption"] in t["caption"]), None)
    if not table:
        raise RuntimeError("status table not found")
    slopes = []
    for row in table["rows"]:
        if len(row) <= conf["day"]:
            continue
        name = " ".join(cell(row, i) for i in conf["name_cols"]).strip()
        name = re.sub(r"\s*\([A-Za-z ]+\)", "", name)  # "제우스 (Zeus) Ⅰ" -> "제우스 Ⅰ"
        if not name:
            continue
        if conf.get("skip") is not None and "미운영" in cell(row, conf["skip"]):
            continue
        day = bool(OPEN.match(cell(row, conf["day"])))
        night = bool(OPEN.match(cell(row, conf["night"]))) or bool(OPEN.match(cell(row, conf.get("late"))))
        slopes.append({"name": " ".join(name.split()), "day": day, "night": night})
    if len(slopes) < 3:
        raise RuntimeError(f"only {len(slopes)} slopes parsed")
    board_date = None
    if conf.get("date"):
        m = re.search(conf["date"], re.sub(r"<[^>]+>", " ", html))
        board_date = m.group(1) if m else None
    return slopes, board_date


def main():
    now = datetime.now(KST).isoformat(timespec="seconds")
    try:
        previous = json.load(open(OUTPUT, encoding="utf-8")).get("resorts", {})
    except (OSError, ValueError):
        previous = {}
    out, ok = {}, 0
    for rid, conf in RESORTS.items():
        try:
            if conf.get("custom") == "vivaldi":
                summary = parse_vivaldi(fetch(conf["url"]))
                out[rid] = {"status": "ok", "kind": "summary", "name": conf["name"], "source_url": conf["url"],
                            "fetched_at_kst": now, **summary}
                ok += 1
                print(f"{rid}: day {summary['day_text']}, night {summary['night_text']}")
                time.sleep(2)
                continue
            slopes, board_date = parse(fetch(conf["url"]), conf)
            out[rid] = {
                "status": "ok",
                "name": conf["name"],
                "source_url": conf.get("page", conf["url"]),
                "fetched_at_kst": now,
                "board_date": board_date,
                "total": len(slopes),
                "day_open": sum(s["day"] for s in slopes),
                "night_open": sum(s["night"] for s in slopes),
                "open_day": [s["name"] for s in slopes if s["day"]],
                "open_night": [s["name"] for s in slopes if s["night"]],
            }
            ok += 1
            print(f"{rid}: {out[rid]['day_open']}/{len(slopes)} day, {out[rid]['night_open']} night")
        except Exception as error:  # noqa: BLE001 - keep going with the other resorts
            print(f"{rid}: ERROR {error}", file=sys.stderr)
            if previous.get(rid, {}).get("status") in ("ok", "stale"):
                out[rid] = {**previous[rid], "status": "stale"}
        time.sleep(2)
    if not out:
        raise RuntimeError("no resort status collected")
    payload = {
        "source": "스키장 공식 홈페이지 슬로프 오픈 현황",
        "note": "각 스키장이 공식 홈페이지에 게시한 슬로프 운영 현황입니다. 운영은 스키장 사정으로 수시로 바뀔 수 있습니다.",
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
