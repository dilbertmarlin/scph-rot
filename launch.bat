@echo off
setlocal
title SCPH-ROT
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [SCPH-ROT] Node.js 18+ is required to run SCPH-ROT.
  echo Download and install it from: https://nodejs.org/
  echo Then double-click launch.bat again.
  echo.
  pause
  exit /b 1
)

if not exist "%~dp0emulator\pcsx-redux.exe" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-emulator.ps1"
  if errorlevel 1 (
    echo.
    pause
    exit /b 1
  )
)

echo.
echo Starting SCPH-ROT at http://127.0.0.1:3333 ...
start "" "http://127.0.0.1:3333"
node server.js
pause
