@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
set "ROOM_PORT=30000"
set "ROOM_HOST=::"
echo PerspectiveVTT: direct hosting on TCP 30000.
echo Stop Foundry before using this launcher.
echo Windows will ask permission to allow this game port for Node.js.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\configure-direct-windows.ps1" -Port 30000
if errorlevel 1 (
  echo Direct hosting setup failed or was cancelled. See the message above.
  pause
  exit /b 1
)
call "%~dp0start-windows.bat"
endlocal
