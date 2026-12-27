@echo off
cd /d "%~dp0"
title Neon Tide
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org then run START.bat again.
  pause
  exit /b 1
)
node scripts\restore-assets.mjs
if not exist dist\index.html (
  call npm install
  call npm run build
)
node server.mjs
pause
