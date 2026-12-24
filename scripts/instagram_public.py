"""Baca profil Instagram publik seperti pengunjung tanpa login, lewat Chrome.

Tidak memakai akun, cookie, atau token. Kalau Instagram meminta login, berhenti dan lapor gagal.
"""
import re
from datetime import datetime

DETAIL_EVERY = 6 * 3600   # likes/komentar tiap Reels cukup disegarkan 6 jam sekali
MAX_DETAILS = 15


def number(text):
    """'28.6K' -> 28600, '4,733' -> 4733"""
    m = re.fullmatch(r"([\d.,]+)\s*([KMB]?)", (text or "").strip(), re.I)
    return round(float(m[1].replace(",", "")) * {"": 1, "K": 1e3, "M": 1e6, "B": 1e9}[m[2].upper()]) if m else None


def parse_description(text):
    """'96 likes, 1 comments - nama on December 22, 2026: "Judul". ' -> (96, 1, 'Judul')"""
    m = re.match(r"(?:([\d.,KMB]+) likes?, )?(?:([\d.,KMB]+) comments? )?- .*?: [\"“](.*)[\"”]", text or "", re.S)
    return (number(m[1]), number(m[2]), m[3].split("\n")[0].strip()) if m else (None, None, None)


def read_profile(handle, known, now):
    """known: {shortcode: video lama}. Hasil: (followers, [video])"""
    from playwright.sync_api import Error, sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome")
        try:
            page = browser.new_page(locale="en-US", timezone_id="Asia/Jakarta", viewport={"width": 1200, "height": 1600})
            page.set_default_timeout(20000)
            page.goto(f"https://www.instagram.com/{handle}/reels/", wait_until="domcontentloaded")
            if "/accounts/login" in page.url:
                return None, []
            try:
                page.wait_for_selector('a[href*="/reel/"]')
            except Error:
                return None, []
            page.mouse.wheel(0, 4000)
            page.wait_for_timeout(2500)
            m = re.search(r"([\d.,]+[KMB]?)\s+followers?\b", page.locator("body").inner_text())
            followers, vids = number(m[1]) if m else None, []
            for href, text in page.eval_on_selector_all('a[href*="/reel/"]', "e=>e.map(x=>[x.getAttribute('href'),x.innerText])"):
                m = re.match(rf"/{re.escape(handle)}/reel/([\w-]+)/", href, re.I)
                if m and m[1] not in {v["id"] for v in vids}:
                    lines = [n for n in map(number, text.split("\n")) if n is not None]
                    vids.append({"id": m[1], "title": known.get(m[1], {}).get("title") or "(tanpa caption)", "url": f"https://www.instagram.com/reel/{m[1]}/",
                                 "published": None, "views": lines[-1] if lines else None})
            due = [v for v in vids if now - known.get(v["id"], {}).get("detail_at", 0) >= DETAIL_EVERY]
            for v in due[:MAX_DETAILS]:
                try:
                    page.goto(f"https://www.instagram.com/{handle}/reel/{v['id']}/", wait_until="domcontentloaded")
                    page.wait_for_selector("time", state="attached", timeout=12000)
                    meta = lambda k: page.locator(f'meta[property="{k}"]').first.get_attribute("content", timeout=4000)
                    likes, comments, title = parse_description(meta("og:description"))
                    v.update(likes=likes, comments=comments, title=title or v["title"], thumb_src=meta("og:image"), detail_at=now)
                    v["published"] = int(datetime.fromisoformat(page.locator("time").first.get_attribute("datetime").replace("Z", "+00:00")).timestamp())
                    for _ in range(0 if known.get(v["id"], {}).get("duration") else 12):
                        sec = page.evaluate("document.querySelector('video')?.duration || 0")
                        if sec:
                            v["duration"] = round(sec)
                            break
                        page.wait_for_timeout(400)
                except Error:
                    continue   # data yang sudah didapat tetap dipakai, sisanya dicoba lagi nanti
            return followers, vids
        finally:
            browser.close()
