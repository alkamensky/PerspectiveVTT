@echo off
chcp 65001 >nul
cd /d "%~dp0"
title PerspectiveVTT 0.5.0

echo ============================================
echo  PerspectiveVTT - Alpha 0.5.0
 echo ============================================
where node >nul 2>&1
if errorlevel 1 goto :missing_node

:check_local
if not exist "node_modules\babylonjs\babylon.js" goto :install
if not exist "node_modules\babylonjs-loaders\babylonjs.loaders.min.js" goto :install
if not exist "node_modules\ws\index.js" goto :install
if not exist "node_modules\@silentbot1\nat-api\index.js" goto :install
if not exist "node_modules\three\build\three.module.js" goto :install
goto :start

:install
where npm.cmd >nul 2>&1
if errorlevel 1 goto :install_failed
echo First launch: installing Babylon.js locally through npm.
echo This requires internet ONCE, not on every launch.
echo.
call npm.cmd install --no-audit --no-fund
if errorlevel 1 goto :install_failed
if not exist "node_modules\babylonjs\babylon.js" goto :install_failed
if not exist "node_modules\babylonjs-loaders\babylonjs.loaders.min.js" goto :install_failed

:start
echo.
echo Starting PerspectiveVTT. The browser opens when the server is ready.
set "HOLLOWTABLE_OPEN_BROWSER=1"
node server.mjs
echo.
echo Server stopped. Check the error above.
pause
exit /b

:install_failed
echo.
echo ERROR: npm could not download the local 3D engine.
echo Check Internet access, npm registry, or VPN.
echo Manually retry: npm install
pause
exit /b 1

:missing_node
echo ERROR: Node.js LTS is required to save game content in the assets folder.
echo Install it from https://nodejs.org and restart this launcher.
pause
exit /b 1
