@echo off
chcp 65001 >nul
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js не е инсталиран. Изтеглете LTS версията от https://nodejs.org и опитайте отново. & pause & exit /b)
call npm install --no-audit --no-fund
call npm run dev
