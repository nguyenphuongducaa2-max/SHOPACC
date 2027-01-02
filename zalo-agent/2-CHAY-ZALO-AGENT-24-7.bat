@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Kho Acc Nguyen Duc - Zalo Agent 24/7
echo ==========================================================
echo   KHO ACC NGUYEN DUC - ZALO AGENT DANG CHAY 24/7
echo   Luu y: Chi dung NICK ZALO PHU de quet QR dang nhap!
echo   Khong dong cua so nay va cua so Chrome Zalo Web.
echo ==========================================================
echo.

where node >nul 2>nul
if errorlevel 1 goto no_node

if exist "node_modules\playwright\package.json" goto loop
echo [i] Chua co thu vien Playwright - dang tu dong cai dat, vui long doi 1-3 phut...
call npm install --no-audit --no-fund
if not exist "node_modules\playwright\package.json" goto install_fail
call npx playwright install chromium
echo [OK] Cai dat xong!
echo.

:loop
node agent.mjs
echo.
echo [!] Tien trinh vua tam dung. Tu dong khoi dong lai sau 6 giay...
timeout /t 6 /nobreak >nul
goto loop

:no_node
echo [!] May tinh chua cai Node.js. Dang mo trang tai Node.js - chon ban LTS...
start https://nodejs.org/
pause
exit /b 1

:install_fail
echo [!] Cai dat Playwright that bai. Kiem tra mang Internet roi chay lai file nay.
echo     Hay chup man hinh cua so nay gui cho ho tro.
pause
exit /b 1
