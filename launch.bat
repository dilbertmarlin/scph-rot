@echo off
title SCPH-ROT
cd /d "%~dp0"
echo Starting SCPH-ROT at http://127.0.0.1:3333 ...
start "" "http://127.0.0.1:3333"
node server.js
pause
