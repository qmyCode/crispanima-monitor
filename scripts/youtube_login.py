"""Jalankan SEKALI di komputer sendiri untuk mendapat YT_REFRESH_TOKEN (retention YouTube).

  python scripts/youtube_login.py CLIENT_ID CLIENT_SECRET
Login terjadi di halaman Google. Skrip ini tidak pernah melihat password.
"""
import base64, hashlib, http.server, json, secrets, sys, urllib.parse, urllib.request, webbrowser

if len(sys.argv) != 3:
    sys.exit(__doc__)
cid, sec = sys.argv[1:]
state, verifier, got = secrets.token_urlsafe(16), secrets.token_urlsafe(48), {}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(self.path).query))
        if q.get("state") == state:
            got.update(q)
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write("Selesai. Tutup tab ini dan kembali ke terminal.".encode())

    def log_message(self, *a):
        pass


srv = http.server.HTTPServer(("127.0.0.1", 0), Handler)
redirect = f"http://127.0.0.1:{srv.server_port}"
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
    "client_id": cid, "redirect_uri": redirect, "response_type": "code", "scope": "https://www.googleapis.com/auth/yt-analytics.readonly",
    "access_type": "offline", "prompt": "consent", "state": state, "code_challenge": challenge, "code_challenge_method": "S256"})
print("Buka link ini kalau browser tidak terbuka sendiri:\n" + url)
webbrowser.open(url)
while not got:
    srv.handle_request()
if "code" not in got:
    sys.exit("Login dibatalkan: " + got.get("error", "tidak diketahui"))
body = urllib.parse.urlencode({"client_id": cid, "client_secret": sec, "code": got["code"], "code_verifier": verifier,
                               "redirect_uri": redirect, "grant_type": "authorization_code"}).encode()
tok = json.load(urllib.request.urlopen("https://oauth2.googleapis.com/token", body, timeout=30))
print("\nSimpan sebagai secret YT_REFRESH_TOKEN di GitHub, jangan dibagikan:\n" + tok["refresh_token"])
