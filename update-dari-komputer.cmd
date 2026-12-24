@echo off
rem Ambil data (termasuk Instagram) dari komputer ini, lalu upload ke dashboard.
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist .venv\Scripts\python.exe (
  python -m venv .venv || goto gagal
  .venv\Scripts\python -m pip install -q -r requirements.txt || goto gagal
)
git pull -q --rebase --autostash || goto gagal
.venv\Scripts\python scripts\collect.py || goto gagal
git add site/data site/thumbs
git diff --cached --quiet && goto selesai
git commit -qm "data: update dari komputer" -- site/data site/thumbs || goto gagal
git pull -q --rebase -X theirs --autostash || goto gagal
git push -q || goto gagal
:selesai
echo Selesai.
exit /b 0
:gagal
echo GAGAL. Baca pesan di atas.
exit /b 1
