# Crispanima Monitor

Dashboard statistik YouTube, TikTok, dan Instagram. GitHub Actions mengambil data tiap 15 menit, GitHub Pages menampilkannya, dan halaman yang terbuka mengecek data baru tiap menit.

Jadwal GitHub bisa terlambat saat servernya ramai. YouTube dan TikTok juga membulatkan atau menunda sebagian angka publik.

## Pasang di GitHub

1. Buat repo **public** (GitHub Pages gratis butuh repo public), lalu push folder ini ke branch `main`.
2. Buka **Settings > Pages > Source**, pilih **GitHub Actions**.
3. Buka tab **Actions > Update data dan deploy > Run workflow**.

Alamatnya: `https://USERNAME.github.io/NAMA-REPO/`

## Tambah akun

Tambah satu baris di `accounts.json`:

```json
{ "platform": "tiktok", "handle": "akun_baru" }
```

`platform` bisa `youtube`, `tiktok`, atau `instagram`. Kalau memakai token resmi untuk akun Instagram tambahan, isi `"token_env": "IG_TOKEN_2"`, lalu tambah baris yang sama di `.github/workflows/update.yml`.

Video yang sudah lu hapus di platform tetap tampil dengan angka terakhirnya, karena daftar publik kadang tidak lengkap. Untuk menyembunyikannya, isi `"hide": ["VIDEO_ID"]` di akun itu.

## Instagram

**Sedang dijeda.** Untuk mengaktifkan lagi, hapus `"paused": true` di `accounts.json`.

Server GitHub diblokir Instagram, jadi datanya diambil dari komputer sendiri: klik dua kali `update-dari-komputer.cmd`. Skrip itu membuka profil publik lewat Chrome tanpa login, maksimal sekali per jam, lalu meng-upload hasilnya. Views, likes, dan komentar ikut terbaca. Instagram bisa memblokir cara ini kapan saja dan membatasi pengambilan data otomatis dalam ketentuannya; kalau gagal, angka terakhir tetap tampil dengan tanda.

## Opsional: token resmi Instagram

Lebih stabil, dan menambah shares, saves, serta waktu tonton.

1. Ubah akun ke Professional (Creator atau Business).
2. Di [developers.facebook.com](https://developers.facebook.com/apps), buat app dan tambahkan produk Instagram.
3. Buka **API setup with Instagram login**, tambahkan akunnya, lalu **Generate token**. Izin yang dibutuhkan: `instagram_business_basic` dan `instagram_business_manage_insights`.
4. Di repo GitHub, buka **Settings > Secrets and variables > Actions**, buat secret `IG_TOKEN`.

Token berlaku 60 hari. Buat ulang sebelum habis dan ganti isi secret-nya. Jangan pernah menaruh token atau password di dalam file repo.

## Isi data retention

Retention tidak pernah tersedia publik.

- **Manual, semua platform:** salin angka dari Studio ke `data/retention.csv`.
- **Instagram:** rata-rata waktu tonton Reels terisi otomatis setelah `IG_TOKEN` dipasang.
- **YouTube otomatis:** di Google Cloud, aktifkan YouTube Analytics API dan buat OAuth client tipe Desktop. Ubah status app ke **In production**, karena token app berstatus Testing mati dalam 7 hari. Jalankan `python scripts/youtube_login.py CLIENT_ID CLIENT_SECRET`, lalu simpan `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, dan `YT_REFRESH_TOKEN` sebagai secret.

Semua yang masuk dashboard, termasuk retention, bisa dilihat siapa saja yang tahu alamatnya.

## Opsional: YouTube Data API

RSS YouTube cuma memuat 15 video terbaru dan tanpa jumlah komentar. Secret `YT_API_KEY` membuka semua video dan komentarnya.

## Jalankan di komputer

```
pip install -r requirements.txt
python scripts/collect.py
python -m http.server 8000 --directory site
```

Bedah video, temuan, dan ide ada di `site/data/bedah.json`; kategori pembukaan dan tempo narasi ada di `data/notes.json`. Bagian itu tidak berubah sendiri; angka, peringkat, label, dan pola lainnya otomatis.
