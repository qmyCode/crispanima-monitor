import copy, os, sys, unittest
from unittest import mock
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))
import analyze as A, collect as C, instagram_public as I

NOW = 1_800_000_000
ACC = {"platform": "tiktok", "handle": "X"}


def vid(i, views, **k):
    return {"id": str(i), "key": f"tiktok:{i}", "title": f"video {i}", "published": NOW - 10 * 86400 - i * 5 * 86400, "views": views,
            "likes": None, "comments": None, "shares": None, "saves": None, "duration": 60, **k}


class Merge(unittest.TestCase):
    old = {"key": "tiktok:x", "followers": 9, "updated": 1, "status": "ok", "videos": [vid(1, 100, likes=5), vid(2, 50)]}

    def test_failure_keeps_old_numbers(self):
        r = C.merge(ACC, None, "TikTok: HTTP 403", copy.deepcopy(self.old), NOW)
        self.assertEqual((r["status"], r["followers"], r["updated"], len(r["videos"])), ("stale", 9, 1, 2))

    def test_none_never_overwrites(self):
        got = {"followers": None, "complete": False, "source": "s", "videos": [{"id": "1", "title": "a", "published": 5, "views": 120, "likes": None}]}
        r = C.merge(ACC, got, None, copy.deepcopy(self.old), NOW)
        v = next(v for v in r["videos"] if v["id"] == "1")
        self.assertEqual((v["views"], v["likes"], r["followers"], len(r["videos"])), (120, 5, 9, 2))

    def test_complete_listing_drops_deleted(self):
        got = {"followers": 1, "complete": True, "source": "s", "videos": [{"id": "1", "title": "a", "published": 5, "views": 120}]}
        self.assertEqual(len(C.merge(ACC, got, None, copy.deepcopy(self.old), NOW)["videos"]), 1)

    def test_partial_listing_keeps_missing_and_marks_age(self):
        got = {"followers": 1, "complete": False, "source": "s", "videos": [{"id": "1", "title": "a", "published": 5, "views": 120}]}
        r = {v["id"]: v for v in C.merge(ACC, got, None, copy.deepcopy(self.old), NOW)["videos"]}
        self.assertEqual((r["2"]["views"], r["1"]["seen"], "seen" in r["2"]), (50, NOW, False))
        self.assertEqual(len(C.merge({**ACC, "hide": ["2"]}, got, None, copy.deepcopy(self.old), NOW)["videos"]), 1)

    def test_youtube_cache_jitter_ignored(self):
        run = lambda n: C.merge({"platform": "youtube", "handle": "x"}, {"followers": 1, "complete": False, "source": "s", "videos": [{"id": "1", "title": "a", "published": 5, "views": n}]},
                                None, {"videos": [{"id": "1", "views": 1283}]}, NOW)["videos"][0]["views"]
        self.assertEqual([run(1277), run(1300), run(900)], [1283, 1300, 900])

    def test_paused_keeps_numbers(self):
        r = C.merge({**ACC, "paused": True}, None, None, copy.deepcopy(self.old), NOW)
        self.assertEqual((r["status"], r["followers"], r["updated"], len(r["videos"])), ("paused", 9, 1, 2))

    def test_setup_state(self):
        r = C.merge({"platform": "instagram", "handle": "x"}, None, "SETUP: butuh token", None, NOW)
        self.assertEqual((r["status"], r["message"], r["followers"]), ("setup", "butuh token", None))


class History(unittest.TestCase):
    def test_thin_bounds_growth_and_keeps_latest(self):
        s = [[t, t] for t in range(NOW - 60 * 86400, NOW + 1, 900)]
        r = C.thin(s, NOW)
        self.assertEqual(r[-1], s[-1]); self.assertEqual(r, sorted(r)); self.assertLess(len(r), 240)

    def test_24h_needs_history(self):
        self.assertIsNone(A.views_24h([[NOW - 3600, 5], [NOW, 9]], NOW))
        self.assertEqual(A.views_24h([[NOW - 90000, 5], [NOW, 9]], NOW), 4)


class Analysis(unittest.TestCase):
    def run_it(self, vids):
        return A.analyze([{"key": "tiktok:x", "videos": vids}], {"videos": {}}, {}, NOW)

    def test_labels(self):
        vs = [vid(i, 1000) for i in range(5)] + [vid(9, 9000)]
        self.run_it(vs)
        self.assertIn("High views", vs[-1]["labels"]); self.assertNotIn("High retention", vs[-1]["labels"])

    def test_retention_label_only_from_real_data(self):
        vs = [vid(i, 1000, retention={"avg_percent": p}) for i, p in enumerate([40, 40, 80])]
        r = self.run_it(vs)
        self.assertIn("High retention", vs[2]["labels"]); self.assertEqual(r["top_retention"][0], "tiktok:2")

    def test_empty_and_zero_views(self):
        self.run_it([]); vs = [vid(i, 0) for i in range(6)]; self.run_it(vs); self.assertIsNone(vs[0]["multiple"])

    def test_cross_platform_grouping(self):
        a = vid(1, 10, title="pembagian rapot"); b = {**a, "key": "youtube:z", "duration": 61}
        self.assertEqual(len(A.group_content([a, b])), 1)
        self.assertEqual(len(A.group_content([a, vid(2, 5, published=a["published"])])), 2)


class Instagram(unittest.TestCase):
    def test_numbers_and_description(self):
        self.assertEqual([I.number(x) for x in ("28.6K", "4,733", "331K", "", None)], [28600, 4733, 331000, None, None])
        self.assertEqual(I.parse_description('96 likes, 1 comments - x on December 22, 2026: "Sanlat #a". '), (96, 1, "Sanlat #a"))
        self.assertEqual(I.parse_description("aneh"), (None, None, None))

    def test_hourly_limit(self):
        acc = {"platform": "instagram", "handle": "x", "token_env": "TIDAK_ADA", "last": {"updated": NOW - 600}}
        with mock.patch.dict(os.environ, clear=True):
            self.assertTrue(C.recently_read(acc, NOW)); self.assertFalse(C.recently_read(acc, NOW + 3600))
            self.assertFalse(C.recently_read({**acc, "last": {}}, NOW)); self.assertFalse(C.recently_read({**acc, "platform": "tiktok"}, NOW))

    def test_github_server_leaves_instagram_to_owner_pc(self):
        acc = {"platform": "instagram", "handle": "x", "token_env": "TOK", "last": {"updated": NOW - 7200}}
        with mock.patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}, clear=True):
            self.assertTrue(C.recently_read(acc, NOW)); self.assertFalse(C.recently_read(acc, NOW + 30 * 3600))
            os.environ["TOK"] = "x"; self.assertFalse(C.recently_read(acc, NOW))

    def test_same_upload_time_different_title(self):
        a = vid(1, 10, title="buka puasa gratiss"); b = {**a, "key": "instagram:z", "title": "Pemburu takjil", "duration": None, "published": a["published"] + 120}
        self.assertTrue(A.same_content(a, b)); self.assertFalse(A.same_content(a, {**b, "published": b["published"] + 7200}))

    def test_same_length_days_apart_is_not_same_video(self):
        a = vid(1, 10); self.assertFalse(A.same_content(a, {**a, "key": "instagram:z", "published": a["published"] + 3 * 86400}))

    def test_note_shared_across_platforms(self):
        a = vid(1, 10); b = {**a, "key": "instagram:z"}
        A.analyze([{"key": "t", "videos": [a]}, {"key": "i", "videos": [b]}], {"videos": {}}, {"videos": {"tiktok:1": {"hook": "Ramai"}}}, NOW)
        self.assertEqual(b["hook"], "Ramai")


class Parse(unittest.TestCase):
    def test_compact(self):
        self.assertEqual([C.compact(x) for x in ("57", "1.2K", "3M", "x")], [57, 1200, 3000000, None])


if __name__ == "__main__":
    unittest.main()
