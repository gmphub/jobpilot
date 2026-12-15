@echo off
rem Starts the JobPilot application runner: an Edge window with its own saved logins.
rem JobPilot fills the application form there and stops before the final Submit button.
rem You review and click it yourself. Open JobPilot inside THIS window when it appears.
cd /d "%~dp0.."
pnpm run selected
pause
