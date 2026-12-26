@echo off
setlocal

set "PORT=3000"
set "SHUATI=%~dp010-资源_GitHub真题库\kaogong-shuati"
set "STUDY=%~dp099-学习台\index.html"

rem ---- 1. check node ----
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js not found. Install from https://nodejs.org/
    echo.
    pause
    exit /b 1
)

rem ---- 2. reuse running service ----
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 (
    goto :open
)

rem ---- 3. start service in a detached minimized window ----
start "kaogong-shuati" /min cmd /c "cd /d ""%SHUATI%"" && node server.mjs %PORT%"

rem ---- 4. wait for port ----
set /a tries=0
:waitloop
timeout /t 1 /nobreak >nul
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" >nul 2>nul
if not errorlevel 1 goto :open
set /a tries+=1
if %tries% lss 20 goto :waitloop

echo [WARN] Quiz service did not start within 20 seconds.

:open
start "" "%STUDY%"
exit /b 0
