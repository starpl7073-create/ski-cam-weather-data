# Public KMA SFC-HSR 640x640 (KMA kmap LCC 1.6km grid), KST.
import datetime as dt
import email.utils
import hashlib
import json
import re
import time
import subprocess
import concurrent.futures
import urllib.parse
import urllib.request
import io
from pathlib import Path
import numpy as np
from scipy import ndimage as nd
from PIL import Image

KST = dt.timezone(dt.timedelta(hours=9))
STATIONS = {
    "o2": "216",
    "oak": "547",
    "yongpyong": "318",
    "phoenix": "660",
    "welli": "338",
    "jisan": "461",
    "konjiam": "460",
    "alpensia": "318",
    "elysian": "588",
    "high1": "674",
    "vivaldi": "558",
}
PIXELS = {
    "o2": (435, 211),
    "oak": (372, 197),
    "yongpyong": (419, 180),
    "phoenix": (400, 185),
    "welli": (396, 191),
    "jisan": (347, 211),
    "konjiam": (344, 203),
    "alpensia": (418, 179),
    "elysian": (360, 169),
    "high1": (428, 209),
    "vivaldi": (365, 181),
}


def measure(f):
    b = subprocess.check_output(
        [
            "ffmpeg",
            "-v",
            "error",
            "-protocol_whitelist",
            "pipe",
            "-f",
            "mpegts",
            "-threads",
            "1",
            "-i",
            "pipe:0",
            "-vf",
            "fps=10,scale=480:270,format=gray",
            "-frames:v",
            "22",
            "-f",
            "rawvideo",
            "-",
        ],
        input=f,
        timeout=12,
    )
    a = np.frombuffer(b, np.uint8).reshape(-1, 270, 480)
    if len(a) < 10:
        return None
    x = a.astype("int16")
    diff = x[1:-1] - np.maximum(x[2:], x[:-2])
    diff[:, :32] = 0
    diff[:, 242:] = 0
    cells = set()
    counts = []
    vertical = 0
    for m in diff:
        labels, n = nd.label(m > 28)
        count = 0
        if n > 1200:
            return None
        for y, z in nd.find_objects(labels):
            h, w = y.stop - y.start, z.stop - z.start
            if (
                4 <= max(h, w) <= 90
                and max(h, w) >= 1.6 * min(h, w)
                and m[y, z].max() >= 45
            ):
                cells.add((y.start // 54, z.start // 80))
                count += 1
                vertical += h > w
        counts.append(count)
    if sum(v > 0 for v in counts) < 0.4 * len(counts) or len(cells) < 5:
        return 0
    ratio = vertical / sum(counts)
    return 2 if ratio >= 0.5 else (1.5 if ratio >= 0.25 else 1)


CAMERAS = {
    "yongpyong": [
        "https://live.yongpyong.co.kr/cam" + i + "/main_stream.m3u8"
        for i in ("02", "05")
    ],
    "oak": [
        "https://cctv-oak9.ktcdn.co.kr/ch" + i + ".stream/chunklist.m3u8" for i in "12"
    ],
    "phoenix": [
        "https://streaming.phoenixhnr.co.kr/hls/" + i + ".m3u8"
        for i in ("yh_02_02", "sp_01_01")
    ],
    "jisan": [
        "https://ant.livecity.co.kr:5443/jisancam/streams/jisan" + i + ".m3u8"
        for i in "12"
    ],
    "o2": [
        "http://118.46.149.144:8080/ramdisk/cam" + i + ".m3u8" for i in ("0", "3", "21")
    ],
}


class Direct(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, limit=1500000):
    with urllib.request.build_opener(Direct).open(url, timeout=10) as response:
        body = response.read(limit + 1)
        if len(body) > limit:
            raise ValueError("oversize")
        return body, response.headers


def camera(url):
    playlist = fetch(url)[0].decode()
    if "#EXTINF" not in playlist:
        return None
    segment = urllib.parse.urljoin(
        url,
        [s.strip() for s in playlist.splitlines() if s and not s.startswith("#")][-1],
    )
    if not segment.startswith(url.rsplit("/", 1)[0] + "/") or not segment.endswith(
        ".ts"
    ):
        return None
    body, h = fetch(segment, 10000000)
    dates = re.findall("#EXT-X-PROGRAM-DATE-TIME:(.*)", playlist)
    if dates and not h.get("Last-Modified"):
        at = dt.datetime.fromisoformat(dates[-1].strip())
    elif h.get("Last-Modified"):
        at = email.utils.parsedate_to_datetime(h["Last-Modified"])
    else:
        return None
    if not at.tzinfo or not 0 <= time.time() - at.timestamp() < 180:
        return None
    return [int(at.timestamp()), hashlib.sha256(body).hexdigest()[:20], measure(body)]


def parse_aws(body):
    m = body.decode("cp949", errors="replace")
    at = dt.datetime.strptime(
        re.search(r"class=ehead.*?(\d{4}\.\d\d\.\d\d\.\d\d:\d\d)", m, re.S)[1],
        "%Y.%m.%d.%H:%M",
    )
    rows = {}
    for row in re.findall("<tr[^>]*>(.*?)</tr>", m, re.S):
        v = [
            re.sub("<[^>]*>", "", k).strip()
            for k in re.findall("<td[^>]*>(.*?)</td>", row, re.S)
        ]
        if len(v) != 20 or v[0] not in STATIONS.values():
            continue
        try:
            t, wind, rh = map(float, (v[10], v[16], v[17]))
            if -50 <= t <= 45 and 0 <= wind < 70 and 0 <= rh <= 100:
                rows[v[0]] = [t, wind, rh, {"●": True, "○": False}.get(v[3])]
        except ValueError:
            continue
    return int(at.replace(tzinfo=KST).timestamp()), rows


def aws():
    return parse_aws(
        fetch("https://www.weather.go.kr/cgi-bin/aws/nph-aws_txt_min_guide_test")[0]
    )


def parse_radar(tm, body):
    at = dt.datetime.strptime(tm, "%Y%m%d%H%M").replace(tzinfo=KST)
    im = Image.open(io.BytesIO(body))
    if im.size != (640, 640) or im.format != "PNG":
        raise ValueError("unexpected map")
    rgba = np.asarray(im.convert("RGBA"))
    mask = (rgba[:, :, 3] > 0) & (np.ptp(rgba[:, :, :3], axis=2) > 30)
    return int(at.timestamp()), {
        k: int(mask[y - 1 : y + 2, x - 1 : x + 2].sum()) for k, (x, y) in PIXELS.items()
    }


def radar():
    base = "https://www.weather.go.kr"
    layer = json.loads(
        fetch(
            base
            + "/w/wnuri-img/rest/radar/cmp/images.do?data=SFC-HSR&timeTerm=5&leaflet=1&wgis=1&ver="
            + str(int(time.time() * 1000))
        )[0]
    )[-1]
    path = layer["url"]
    if not path.startswith(
        "/w/cgi-bin/rdr_new/nph-vs_rdr_cmp_img?tm=" + layer["tm"] + "&cmp=SFC&obs=HSR&"
    ):
        raise ValueError("layer")
    return parse_radar(layer["tm"], fetch(base + path)[0])


def valid(now, at, seconds):
    return isinstance(at, (float, int)) and 0 <= now - at <= seconds


def build(now, observations, layer, clips, old):
    at, rows = observations or (0, {})
    radar_at, pixels = layer or (0, {})
    current = {}
    for site, station in STATIONS.items():
        if station not in rows or not valid(now, at, 360):
            continue
        t, wind, rh, wet = rows[station]
        cameras = {}
        for channel, clip in clips.get(site, {}).items():
            if (
                clip
                and clip[2] != None
                and valid(now, clip[0], 180)
                and clip[1] not in {v[1] for v in cameras.values()}
            ):
                cameras[channel] = clip
        radar_ok = valid(now, radar_at, 600) and site in pixels
        echo = pixels[site] if radar_ok else None
        rec = current[site] = dict(
            at=at,
            temp=t,
            wet=wet,
            wind=wind,
            rh=rh,
            radar=radar_at if radar_ok else None,
            pixels=echo,
            cams=cameras,
        )
        prev = old.get("sites", {}).get(site)
        if not prev or not 180 <= now - old["time"] <= 480:
            continue
        if not 120 <= at - prev["at"] <= 540 or t > -1 or prev["temp"] > -1:
            continue
        if echo is None or echo < 1:
            continue
        prior = prev.get("cams", {})
        paired_views = [
            (prior[ch][2], v[2])
            for ch, v in cameras.items()
            if ch in prior
            and prior[ch][2]
            and v[2]
            and 120 <= v[0] - prior[ch][0] <= 540
            and v[1] not in {x[1] for x in prior.values()}
        ]
        vertical = any(
            (a == 2 or (a == 1.5 and prev.get("tilted"))) and b == 2
            for a, b in paired_views
        )
        # One tilted interval only, requiring fresh movement and local radar.
        tilted = (
            prev.get("basis") == "cam"
            and not prev.get("tilted")
            and any(a == 2 and b == 1.5 for a, b in paired_views)
        )
        visual = (
            len(paired_views) >= 2
            and (vertical or tilted)
            and max(wind, prev["wind"]) < 6
            and min(rh, prev["rh"]) >= 75
        )
        paired = echo >= 3 and wet is True and prev["wet"] is True
        # Do not promote the same radar scan twice.
        if not prev.get("radar") or not 0 < radar_at - prev["radar"] <= 600:
            continue
        if paired or (visual and prev.get("pixels", 0) > 0 and (vertical or echo >= 3)):
            rec["basis"] = "aws" if paired else ("cam" if echo >= 3 else "trace")
            rec["until"] = min(now + 420, at + 600, radar_at + 900)
            if not paired:
                rec["tilted"] = not vertical
                rec["until"] = min(
                    rec["until"], min(x[0] for x in cameras.values()) + 540
                )
    return dict(time=now, sites=current)


def collect(previous):
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        obs = pool.submit(aws)
        layer = pool.submit(radar)
        jobs = {
            k: {str(i): pool.submit(camera, url) for i, url in enumerate(urls)}
            for k, urls in CAMERAS.items()
        }

        def result(name, job):
            try:
                return job.result()
            except Exception as e:
                print(name, type(e).__name__)
                return None

        clips = {k: {i: result(k + i, j) for i, j in jobs[k].items()} for k in jobs}
        return build(
            int(time.time()),
            result("aws", obs),
            result("radar", layer),
            clips,
            previous,
        )


if __name__ == "__main__":
    previous = Path("previous.json")
    data = collect(json.loads(previous.read_text()) if previous.exists() else {})
    if not data["sites"] or not any(v["radar"] for v in data["sites"].values()):
        raise SystemExit("No fresh AWS/radar")
    Path("now.json").write_text(json.dumps(data, sort_keys=True, indent=1) + "\n")
    print(
        "sites / cams / signals",
        len(data["sites"]),
        sum(len(v["cams"]) for v in data["sites"].values()),
        [k for k, v in data["sites"].items() if "basis" in v],
    )
