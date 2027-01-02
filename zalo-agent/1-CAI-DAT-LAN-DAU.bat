@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Cai dat Kho Acc Nguyen Duc - Zalo Agent 24/7
echo ==========================================================
echo   CAI DAT KHO ACC NGUYEN DUC - ZALO AGENT 24/7 - GIAI DOAN 3
echo ==========================================================
echo.

where node >nul 2>nul
if errorlevel 1 goto no_node

echo [1/2] Dang tai thu vien dieu khien trinh duyet Playwright...
call npm install --no-audit --no-fund
if not exist "node_modules\playwright\package.json" goto install_fail

echo.
echo [2/2] Dang kiem tra trinh duyet Chromium du phong...
call npx playwright install chromium

echo.
echo ==========================================================
echo   CAI DAT HOAN TAT!
echo   Bay gio ban hay nhay dup file: 2-CHAY-ZALO-AGENT-24-7.bat
echo ==========================================================
pause
exit /b 0

:no_node
echo [!] May tinh chua cai Node.js.
echo Dang mo trang tai Node.js chinh thuc - chon ban LTS, bam Next den khi xong...
start https://nodejs.org/
pause
exit /b 1

:install_fail
echo [!] Loi khi cai thu vien. Vui long kiem tra ket noi mang roi chay lai.
echo     Hay chup man hinh cua so nay gui cho ho tro.
pause
exit /b 1
