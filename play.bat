@echo off
rem Harbor Vale: install once, then start the game and open it in your browser.
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js is required ^(version 18 or newer^): https://nodejs.org & pause & exit /b 1)
if not exist node_modules (call npm install || (pause & exit /b 1))
call npm run dev -- --open
