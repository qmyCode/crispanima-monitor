"""Ubah angka mentah jadi skor, label, dan pola. Fungsi murni, tanpa jaringan."""
import re
from datetime import datetime, timedelta, timezone
from statistics import median

WIB = timezone(timedelta(hours=7))
MIN_VIEWS = 300      # di bawah ini rasio engagement terlalu berisik
FRESH_HOURS = 72     # video lebih muda dari ini belum bisa divonis


def rate(v, field):
    return round(100 * v[field] / v["views"], 2) if v["views"] and v["views"] >= MIN_VIEWS and v[field] is not None else None


def views_24h(series, now):
    """Tambahan views 24 jam terakhir; None kalau riwayat belum mencakup 24 jam."""
    before = [r for r in series if r[0] <= now - 86400]
    return series[-1][1] - before[-1][1] if before and now - 86400 - before[-1][0] < 2 * 86400 else None


def norm(title):
    return set(re.findall(r"[a-z]{3,}", re.sub(r"#\S+", "", title.lower())))


def same_content(a, b):
    """Video yang sama di platform beda. Tanpa durasi, pakai waktu upload atau kemiripan judul."""
    gap = abs((a["published"] or 0) - (b["published"] or 0))
    if a["duration"] and b["duration"]:
        return gap < 12 * 3600 and abs(a["duration"] - b["duration"]) <= 2
    if a["published"] and b["published"] and gap <= 1800:
        return True
    x, y = norm(a["title"]), norm(b["title"])
    return gap < 4 * 86400 and bool(x and y) and len(x & y) / min(len(x), len(y)) >= 0.6


def group_content(videos):
    groups = []
    for v in sorted(videos, key=lambda v: -(v["views"] or 0)):
        for g in groups:
            if all(m["key"].split(":")[0] != v["key"].split(":")[0] for m in g) and same_content(g[0], v):
                g.append(v)
                break
        else:
            groups.append([v])
    return [{"title": g[0]["title"], "keys": [v["key"] for v in g], "views": sum(v["views"] or 0 for v in g)} for g in groups]


def pattern(videos, name, bucket):
    rows = {}
    for v in videos:
        b = bucket(v)
        if b and v["views"] is not None:
            rows.setdefault(b, []).append(v["views"])
    rows = [{"label": k, "n": len(x), "median": round(median(x))} for k, x in rows.items()]
    return {"name": name, "rows": sorted(rows, key=lambda r: -r["median"])} if len(rows) > 1 else None


def duration_bucket(v):
    d = v["duration"]
    return None if not d else "≤ 70 detik" if d <= 70 else "71–90 detik" if d <= 90 else "> 90 detik"


def pace_bucket(v):
    p = v.get("pace")
    return None if not p else "2,2 kata/detik ke atas" if p >= 2.2 else "Lebih pelan"


def hour_bucket(v):
    if not v["published"]:
        return None
    h = datetime.fromtimestamp(v["published"], WIB).hour
    return "00–11 WIB" if h < 12 else "12–16 WIB" if h < 17 else "17–18 WIB" if h < 19 else "19–23 WIB"


def analyze(accounts, hist, notes, now):
    tags = notes.get("videos", {})
    videos, patterns = [], {}
    content = group_content([v for a in accounts for v in a["videos"]])
    # catatan untuk satu video berlaku juga untuk unggahan yang sama di platform lain
    for g in content:
        t = next((tags[k] for k in g["keys"] if k in tags), None)
        for k in g["keys"] if t else []:
            tags = {**tags, k: tags.get(k, t)}
    for a in accounts:
        vs = [v for v in a["videos"] if v["views"] is not None]
        med = median(v["views"] for v in vs) if vs else 0
        likes = [r for v in vs if (r := rate(v, "likes")) is not None]
        shares = [r for v in vs if (r := rate(v, "shares")) is not None]
        # perbandingan retention hanya sah antar video di akun yang sama
        rets = [v["retention"]["avg_percent"] for v in vs if (v.get("retention") or {}).get("avg_percent")]
        for v in vs:
            v["like_rate"], v["share_rate"], v["save_rate"] = rate(v, "likes"), rate(v, "shares"), rate(v, "saves")
            v["age_h"] = round((now - v["published"]) / 3600, 1) if v["published"] else None
            v["multiple"] = round(v["views"] / med, 1) if med and len(vs) >= 5 else None
            v["views_24h"] = views_24h(hist["videos"].get(v["key"], []), now)
            t = tags.get(v["key"], {})
            v["hook"], v["note"], v["pace"] = t.get("hook"), t.get("note"), t.get("pace")
            lab = []
            if (v["multiple"] or 0) >= 3:
                lab.append("High views")
            pct = (v.get("retention") or {}).get("avg_percent")
            if pct and len(rets) >= 3 and pct >= 1.15 * median(rets):
                lab.append("High retention")
            if len(likes) >= 5 and v["like_rate"] and v["like_rate"] >= 2 * median(likes):
                lab.append("Banyak disukai")
            if len(shares) >= 5 and v["share_rate"] and v["share_rate"] >= 2 * median(shares):
                lab.append("Banyak dibagikan")
            if v["age_h"] is not None and v["age_h"] < FRESH_HOURS:
                lab.append("Masih baru")
            v["labels"] = lab
            videos.append(v)
        if len(vs) >= 5:
            patterns[a["key"]] = [p for p in (
                pattern(vs, "Pembukaan video", lambda v: v.get("hook")),
                pattern(vs, "Kecepatan narasi", pace_bucket),
                pattern(vs, "Durasi", duration_bucket),
                pattern(vs, "Jam upload", hour_bucket)) if p]
    withret = [v for v in videos if (v.get("retention") or {}).get("avg_percent")]
    return {
        "top_views": [v["key"] for v in sorted(videos, key=lambda v: -v["views"])[:5]],
        "top_retention": [v["key"] for v in sorted(withret, key=lambda v: -v["retention"]["avg_percent"])[:5]],
        "retention_count": len(withret), "video_count": len(videos),
        "patterns": patterns, "content": content,
    }
