@echo off
rem Commander Keen 3D launcher — starts a tiny local web server and opens the game.
cd /d "%~dp0"
start "" "http://localhost:8321"
npx -y http-server . -p 8321 -c-1 --silent
if errorlevel 1 (
  echo.
  echo Could not start the web server. If Node.js is not installed, try:
  echo   python -m http.server 8321
  pause
)
