"""Ambil statistik semua akun di accounts.json, simpan ke site/data/.

Aturan utama: kalau satu sumber gagal, data lama dipertahankan dan akun ditandai
"stale". Angka nol tidak pernah ditulis sebagai pengganti data yang gagal diambil.
"""
import csv, html, importlib.util, io, json, os, re, subprocess, sys, time
import urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from analyze import analyze
from instagram_public import read_profile

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "site" / "data"
THUMBS = ROOT / "site" / "thumbs"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
YTDLP = [sys.executable, "-m", "yt_dlp"] if importlib.util.find_spec("yt_dlp") else ["yt-dlp"]
FIELDS = ("views", "likes", "comments", "shares", "saves", "duration")


class SourceError(Exception):
    """Pesan aman untuk ditampilkan publik (tidak boleh berisi URL/token)."""


def fetch(url, headers=None, data=None, label="sumber"):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        raise SourceError(f"{label}: HTTP {e.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise SourceError(f"{label}: tidak bisa dihubungi") from None


def fetch_json(url, label, **kw):
    try:
        return json.loads(fetch(url, label=label, **kw))
    except ValueError:
        raise SourceError(f"{label}: jawaban bukan JSON") from None


def compact(text):
    """'1.2K' -> 1200"""
    m = re.fullmatch(r"([\d.,]+)\s*([KMB]?)", text.strip(), re.I)
    if not m:
        return None
    return round(float(m[1].replace(",", "")) * {"": 1, "K": 1e3, "M": 1e6, "B": 1e9}[m[2].upper()])


def iso(text):
    return int(datetime.fromisoformat(text.replace("Z", "+00:00").replace("+0000", "+00:00")).timestamp())


def as_int(x):
    return int(x) if x is not None else None


# ---------- YouTube ----------
def parse_rss(raw):
    ns = {"a": "http://www.w3.org/2005/Atom", "y": "http://www.youtube.com/xml/schemas/2015", "m": "http://search.yahoo.com/mrss/"}
    vids = []
    for e in ET.fromstring(raw).findall("a:entry", ns):
        vid = e.findtext("y:videoId", namespaces=ns)
        stats, stars = e.find(".//m:statistics", ns), e.find(".//m:starRating", ns)
        vids.append({
            "id": vid, "title": e.findtext("a:title", "", ns), "published": iso(e.findtext("a:published", namespaces=ns)),
            "url": f"https://www.youtube.com/shorts/{vid}", "thumb_src": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "views": as_int(stats.get("views")) if stats is not None else None,
            "likes": as_int(stars.get("count")) if stars is not None else None,
        })
    return vids


def youtube(acc):
    cid, key = acc.get("channel_id"), os.environ.get("YT_API_KEY")
    if not cid:
        page = fetch(f"https://www.youtube.com/@{acc['handle']}", label="Halaman YouTube").decode("utf8", "replace")
        m = re.search(r'"externalId":"(UC[\w-]{22})"', page)
        if not m:
            raise SourceError("YouTube: channel_id tidak ketemu, isi manual di accounts.json")
        cid = m[1]
    if key:
        api = lambda path, **q: fetch_json(f"https://www.googleapis.com/youtube/v3/{path}?" + urllib.parse.urlencode({**q, "key": key}), "YouTube API")
        ch = api("channels", part="statistics,contentDetails", id=cid)["items"][0]
        uploads, ids, tok = ch["contentDetails"]["relatedPlaylists"]["uploads"], [], ""
        while tok is not None and len(ids) < 500:
            pg = api("playlistItems", part="contentDetails", playlistId=uploads, maxResults=50, **({"pageToken": tok} if tok else {}))
            ids += [i["contentDetails"]["videoId"] for i in pg["items"]]
            tok = pg.get("nextPageToken")
        vids = []
        for i in range(0, len(ids), 50):
            for v in api("videos", part="snippet,statistics,contentDetails", id=",".join(ids[i:i + 50]))["items"]:
                s, d = v["statistics"], re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", v["contentDetails"]["duration"])
                dd, hh, mm, ss = (int(x or 0) for x in d.groups()) if d else (0, 0, 0, 0)
                vids.append({"id": v["id"], "title": v["snippet"]["title"], "published": iso(v["snippet"]["publishedAt"]),
                             "url": f"https://www.youtube.com/watch?v={v['id']}", "thumb_src": f"https://i.ytimg.com/vi/{v['id']}/hqdefault.jpg",
                             "views": as_int(s.get("viewCount")), "likes": as_int(s.get("likeCount")), "comments": as_int(s.get("commentCount")),
                             "duration": dd * 86400 + hh * 3600 + mm * 60 + ss or None})
        subs = as_int(ch["statistics"].get("subscriberCount"))
        return {"followers": subs, "videos": vids, "complete": True, "source": "YouTube Data API"}
    vids = parse_rss(fetch(f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}", label="RSS YouTube"))
    subs = None
    try:
        page = fetch(f"https://www.youtube.com/channel/{cid}/shorts?hl=en", label="Halaman YouTube").decode("utf8", "replace")
        m = re.search(r'"([\d.,]+[KMB]?) subscribers?\b', page)
        subs = compact(m[1]) if m else None
    except SourceError:
        pass
    return {"followers": subs, "videos": vids, "complete": False, "source": "RSS publik"}


def youtube_retention(ids):
    env = [os.environ.get(k) for k in ("YT_CLIENT_ID", "YT_CLIENT_SECRET", "YT_REFRESH_TOKEN")]
    if not all(env):
        return {}
    body = urllib.parse.urlencode({"client_id": env[0], "client_secret": env[1], "refresh_token": env[2], "grant_type": "refresh_token"}).encode()
    token = fetch_json("https://oauth2.googleapis.com/token", "Login YouTube Analytics", data=body)["access_token"]
    out = {}
    for vid in ids:
        q = urllib.parse.urlencode({"ids": "channel==MINE", "startDate": "2005-01-01", "endDate": time.strftime("%Y-%m-%d"),
                                    "metrics": "averageViewDuration,averageViewPercentage", "filters": f"video=={vid}"})
        rows = fetch_json("https://youtubeanalytics.googleapis.com/v2/reports?" + q, "YouTube Analytics", headers={"Authorization": f"Bearer {token}"}).get("rows")
        if rows and rows[0][0]:
            out[vid] = {"avg_seconds": rows[0][0], "avg_percent": round(rows[0][1], 1), "source": "YouTube Analytics"}
    return out


def youtube_length(vid):
    """RSS tidak memuat durasi; ambil sekali per video dari halaman publik."""
    try:
        m = re.search(r'"lengthSeconds":"(\d+)"', fetch(f"https://www.youtube.com/watch?v={vid}", label="Durasi YouTube").decode("utf8", "replace"))
        return int(m[1]) if m else None
    except SourceError:
        return None


# ---------- TikTok ----------
def parse_tiktok_embed(page):
    m = re.search(r'<script[^>]*id="__FRONTITY_CONNECT_STATE__"[^>]*>(.*?)</script>', page, re.S)
    if not m:
        raise SourceError("TikTok: format halaman berubah atau diblokir")
    data = next((v for k, v in json.loads(m[1])["source"]["data"].items() if "/embed/@" in k), {})
    return data.get("userInfo") or {}, data.get("videoList") or []


def tiktok_row(e, handle):
    thumbs = e.get("thumbnails") or []
    return {"id": e["id"], "title": e.get("title") or "", "published": e.get("timestamp"), "url": f"https://www.tiktok.com/@{handle}/video/{e['id']}",
            "thumb_src": next((t["url"] for t in thumbs if t.get("id") == "cover"), None) or (thumbs[0].get("url") if thumbs else None),
            "views": e.get("view_count"), "likes": e.get("like_count"), "comments": e.get("comment_count"),
            "shares": e.get("repost_count"), "saves": e.get("save_count"), "duration": e.get("duration")}


def ytdlp(url, *args, timeout=90):
    try:
        p = subprocess.run([*YTDLP, "--ignore-config", "--no-warnings", *args, "-J", url], capture_output=True, timeout=timeout)
        if p.returncode:
            print("  yt-dlp:", p.stderr.decode("utf8", "replace").strip().split("\n")[-1][:200])
        return json.loads(p.stdout or b"{}") or {}
    except (subprocess.TimeoutExpired, OSError, ValueError):
        return {}


def tiktok(acc):
    handle, user, short = acc["handle"], {}, []
    try:
        user, short = parse_tiktok_embed(fetch(f"https://www.tiktok.com/embed/@{handle}", label="TikTok").decode("utf8", "replace"))
    except SourceError as e:
        print("  catatan:", e)
    followers = user.get("followerCount")
    entries = ytdlp(f"https://www.tiktok.com/@{handle}", "--flat-playlist").get("entries") or []
    # 32 bit teratas ID TikTok adalah waktu pembuatan video
    embed = [{"id": v["id"], "title": v.get("desc") or "", "published": int(v["id"]) >> 32, "url": f"https://www.tiktok.com/@{handle}/video/{v['id']}",
              "thumb_src": v.get("coverUrl"), "views": v.get("playCount")} for v in short]
    if entries:
        vids = [tiktok_row(e, handle) for e in entries]
        # Dari server GitHub, TikTok kadang mengirim daftar yang tidak lengkap. Ambil sisanya satu per satu.
        missing = [i for i in acc.get("known", []) if i not in {v["id"] for v in vids}][:6]
        with ThreadPoolExecutor(3) as ex:
            extra = list(ex.map(lambda i: ytdlp(f"https://www.tiktok.com/@{handle}/video/{i}", timeout=40), missing))
        vids += [tiktok_row(e, handle) for e in extra if e.get("id") and e.get("view_count") is not None]
        got = {v["id"] for v in vids}
        vids += [v for v in embed if v["id"] not in got]
        return {"followers": followers, "videos": vids, "complete": False, "source": "Profil publik"}
    if not short:
        raise SourceError("TikTok: profil tidak bisa dibaca (kemungkinan server diblokir)")
    return {"followers": followers, "videos": embed, "complete": False, "source": "Embed publik (10 video terbaru, views saja)"}


# ---------- Instagram ----------
def instagram_public(acc):
    try:
        followers, vids = read_profile(acc["handle"], acc.get("known_videos", {}), int(time.time()))
    except ImportError:
        raise SourceError("SETUP: pustaka playwright belum terpasang") from None
    except Exception as e:
        print("  instagram:", str(e).split("\n")[0][:200])
        raise SourceError(f"SETUP: Chrome gagal membuka Instagram ({type(e).__name__})") from None
    if not vids and os.environ.get("GITHUB_ACTIONS"):
        raise SourceError("SETUP: Instagram hanya bisa dibaca dari komputer pemilik, dan komputernya belum mengirim data baru")
    if not vids:
        raise SourceError("SETUP: Instagram meminta login atau memblokir server ini")
    return {"followers": followers, "videos": vids, "complete": False, "source": "Profil publik, maksimal sekali per jam"}


def instagram(acc):
    token = os.environ.get(acc.get("token_env") or "IG_TOKEN")
    if not token:
        return instagram_public(acc)
    base = "https://graph.instagram.com/"
    get = lambda path, **q: fetch_json(base + path + "?" + urllib.parse.urlencode({**q, "access_token": token}), "Instagram API")
    me = get("me", fields="username,followers_count")
    if me.get("username", "").lower() != acc["handle"].lower():
        raise SourceError("Instagram: token ini milik akun lain, cek token_env")
    vids, page = [], get("me/media", fields="id,caption,media_type,timestamp,permalink,like_count,comments_count,thumbnail_url,media_url", limit=50)
    for m in page.get("data", []):
        reel = m.get("media_type") == "VIDEO"
        # Kode di link dipakai sebagai ID supaya sama dengan hasil jalur publik
        v = {"id": m["permalink"].rstrip("/").split("/")[-1], "title": (m.get("caption") or "(tanpa caption)").split("\n")[0], "published": iso(m["timestamp"]), "url": m["permalink"],
             "thumb_src": m.get("thumbnail_url") or m.get("media_url"), "likes": m.get("like_count"), "comments": m.get("comments_count")}
        try:
            names = "views,saved,shares" + (",ig_reels_avg_watch_time" if reel else "")
            ins = {d["name"]: d["values"][0]["value"] for d in get(f"{m['id']}/insights", metric=names).get("data", [])}
            v.update(views=ins.get("views"), saves=ins.get("saved"), shares=ins.get("shares"))
            if ins.get("ig_reels_avg_watch_time"):
                v["retention"] = {"avg_seconds": round(ins["ig_reels_avg_watch_time"] / 1000, 1), "avg_percent": None, "source": "Instagram Insights"}
        except SourceError as e:
            print("  catatan:", e)
        vids.append({k: x for k, x in v.items() if x is not None})
    return {"followers": me.get("followers_count"), "videos": vids, "complete": False, "source": "Instagram API"}


SOURCES = {"youtube": youtube, "tiktok": tiktok, "instagram": instagram}


# ---------- gabung & simpan ----------
def merge(acc, got, error, old, now):
    """Satukan hasil baru dengan data lama; None tidak pernah menimpa angka lama."""
    key = f"{acc['platform']}:{acc['handle'].lower()}"
    base = {"key": key, "platform": acc["platform"], "handle": acc["handle"]}
    old = old or {}
    if acc.get("paused"):
        return {**old, **base, "followers": old.get("followers"), "videos": old.get("videos", []), "updated": old.get("updated"), "status": "paused", "message": None}
    if error:
        setup = error.startswith("SETUP: ")
        return {**old, **base, "followers": old.get("followers"), "videos": old.get("videos", []), "updated": old.get("updated"),
                "status": "setup" if setup and not old.get("videos") else "stale", "message": error.removeprefix("SETUP: ")}
    prev = {v["id"]: v for v in old.get("videos", [])}
    vids = []
    for v in got["videos"]:
        p = prev.pop(v["id"], {})
        # RSS YouTube bergantian mengirim angka lama; penurunan di bawah 2% dianggap cache, bukan views yang hilang
        if acc["platform"] == "youtube" and v.get("views") is not None and 0.98 * (p.get("views") or 0) <= v["views"] < (p.get("views") or 0):
            v = {**v, "views": p["views"]}
        vids.append({**p, **{k: x for k, x in v.items() if x is not None}, "seen": now})
    if not got["complete"]:
        vids += prev.values()
    vids = [v for v in vids if v["id"] not in acc.get("hide", [])]
    for v in vids:
        for f in FIELDS:
            v.setdefault(f, None)
        v["key"] = f"{acc['platform']}:{v['id']}"
        v["title"] = html.unescape(v["title"]).strip()
    vids.sort(key=lambda v: -(v.get("published") or 0))
    fol = got["followers"] if got["followers"] is not None else old.get("followers")
    return {**base, "followers": fol, "videos": vids, "updated": now, "status": "ok", "message": None, "source": got["source"]}


def thin(series, now):
    """7 hari terakhir: semua titik per jam. Lebih lama: satu titik per hari."""
    out, seen = [], set()
    for row in reversed(series):
        age = now - row[0]
        bucket = ("raw", row[0]) if age < 7200 else ("h", row[0] // 3600) if age < 7 * 86400 else ("d", row[0] // 86400)
        if bucket not in seen:
            seen.add(bucket)
            out.append(row)
    return out[::-1]


def update_history(hist, accounts, now):
    for a in accounts:
        if a["status"] != "ok" or a["updated"] != now:
            continue
        total = lambda f: sum(v[f] or 0 for v in a["videos"])
        h = hist["accounts"].setdefault(a["key"], [])
        h.append([now, a["followers"], total("views"), total("likes")])
        hist["accounts"][a["key"]] = thin(h, now)
        for v in a["videos"]:
            if v["views"] is not None:
                s = hist["videos"].setdefault(v["key"], [])
                s.append([now, v["views"]])
                hist["videos"][v["key"]] = thin(s, now)
    return hist


def shrink(raw):
    from PIL import Image
    im = Image.open(io.BytesIO(raw)).convert("RGB")
    im.thumbnail((240, 430))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=78, optimize=True)
    return buf.getvalue()


def save_thumb(v):
    src = v.pop("thumb_src", None)
    name = re.sub(r"[^\w-]", "_", v["key"]) + ".jpg"
    if src and not (THUMBS / name).exists():
        try:
            raw = fetch(src, label="thumbnail")
            if len(raw) > 500:
                (THUMBS / name).write_bytes(shrink(raw))
        except (SourceError, OSError):
            pass
    v["thumb"] = f"thumbs/{name}" if (THUMBS / name).exists() else None


def manual_retention():
    out, path = {}, ROOT / "data" / "retention.csv"
    num = lambda s: float(s.replace(",", ".").rstrip("%")) if s and s.strip() else None
    with open(path, encoding="utf-8-sig", newline="") as f:
        for r in csv.DictReader(line for line in f if not line.startswith("#")):
            try:
                sec, pct = num(r["avg_watch_seconds"]), num(r["avg_percent"])
            except (ValueError, KeyError, AttributeError):
                print("  retention.csv: baris dilewati:", r)
                continue
            if sec or pct:
                out[f"{r['platform'].strip().lower()}:{r['video_id'].strip()}"] = {"avg_seconds": sec, "avg_percent": pct, "source": "Input manual"}
    return out


def load(path, default):
    return json.loads(path.read_text("utf8")) if path.exists() else default


def dump_lines(obj):
    """JSON satu seri per baris supaya diff git tetap kecil."""
    part = lambda d: "{\n" + ",\n".join(f"{json.dumps(k)}:{json.dumps(v, separators=(',', ':'))}" for k, v in sorted(d.items())) + "\n}"
    return '{"accounts":' + part(obj["accounts"]) + ',\n"videos":' + part(obj["videos"]) + "}\n"


def recently_read(acc, now):
    """Instagram jalur publik cukup dibaca sekali per jam, dan hanya dari komputer sendiri (server GitHub diblokir)."""
    if acc["platform"] == "instagram" and os.environ.get("GITHUB_ACTIONS") and acc.get("last") and now - acc["last"]["updated"] < 26 * 3600:
        return not os.environ.get(acc.get("token_env") or "IG_TOKEN")
    return acc["platform"] == "instagram" and not os.environ.get(acc.get("token_env") or "IG_TOKEN") and now - (acc.get("last", {}).get("updated") or 0) < 3300


def run_one(acc):
    try:
        return SOURCES[acc["platform"]](acc), None
    except SourceError as e:
        return None, str(e)
    except Exception as e:  # format sumber berubah: jangan jatuhkan akun lain
        return None, f"{acc['platform']}: format data berubah ({type(e).__name__})"


def main():
    now = int(time.time())
    OUT.mkdir(parents=True, exist_ok=True)
    THUMBS.mkdir(parents=True, exist_ok=True)
    configs = load(ROOT / "accounts.json", [])
    previous = {a["key"]: a for a in load(OUT / "latest.json", {}).get("accounts", [])}
    for c in configs:
        old = previous.get(f"{c['platform']}:{c['handle'].lower()}", {})
        c["known_videos"], c["last"] = {v["id"]: v for v in old.get("videos", [])}, old if old.get("status") == "ok" else {}
        c["known"] = [v["id"] for v in previous.get(f"{c['platform']}:{c['handle'].lower()}", {}).get("videos", []) if v["id"] not in c.get("hide", [])]
    with ThreadPoolExecutor(4) as ex:
        results = list(ex.map(lambda c: (None, None) if c.get("paused") or recently_read(c, now) else run_one(c), configs))
        accounts = [merge(c, got, err, previous.get(f"{c['platform']}:{c['handle'].lower()}"), now) if got or err or c.get("paused") else c["last"]
                    for c, (got, err) in zip(configs, results)]
        videos = [v for a in accounts for v in a["videos"]]
        list(ex.map(save_thumb, videos))
        missing = [v for a in accounts if a["platform"] == "youtube" and a["status"] == "ok" for v in a["videos"] if not v["duration"]][:15]
        for v, sec in zip(missing, ex.map(lambda v: youtube_length(v["id"]), missing)):
            v["duration"] = sec

    manual = manual_retention()
    for a in accounts:
        if a["platform"] == "youtube" and a["status"] == "ok" and now - a.get("retention_at", 0) > 6 * 3600:
            try:
                got = youtube_retention([v["id"] for v in a["videos"]])
                for v in a["videos"]:
                    if v["id"] in got:
                        v["retention"] = got[v["id"]]
            except (SourceError, KeyError, IndexError) as e:
                print("  retention YouTube gagal:", e if isinstance(e, SourceError) else type(e).__name__)
    for v in videos:
        if v["key"] in manual and (v.get("retention") or {}).get("source") in (None, "Input manual"):
            v["retention"] = manual[v["key"]]
        r = v.get("retention")
        if r and v["duration"]:
            if r["avg_percent"] is None and r["avg_seconds"]:
                r["avg_percent"] = round(100 * r["avg_seconds"] / v["duration"], 1)
            elif r["avg_seconds"] is None and r["avg_percent"]:
                r["avg_seconds"] = round(r["avg_percent"] * v["duration"] / 100, 1)

    hist = update_history(load(OUT / "history.json", {"accounts": {}, "videos": {}}), accounts, now)
    notes = load(ROOT / "data" / "notes.json", {})
    latest = {"generated": now, "accounts": accounts, "analysis": analyze(accounts, hist, notes, now)}
    (OUT / "latest.json").write_text(json.dumps(latest, ensure_ascii=False, indent=1), "utf8")
    (OUT / "history.json").write_text(dump_lines(hist), "utf8")
    for a in accounts:
        print(f"{a['key']}: {a['status']} followers={a['followers']} video={len(a['videos'])} {a['message'] or ''}")
    if all(a["status"] not in ("ok", "paused") for a in accounts):
        sys.exit("Semua sumber gagal")


if __name__ == "__main__":
    main()
