@echo off
rem Opens the one JobPilot window (Windows). macOS/Linux uses start-browser.command.
rem Sign in to Google in the window it opens, then start the runner: the runner attaches to this
rem window instead of launching its own browser, so the forms are driven in the window you signed into.
rem No package manager is required: it runs the TypeScript entry point with the tsx binary from
rem node_modules, falls back to npx.

cd /d "%~dp0.."

where node >nul 2>&1 || goto nonode
dir node_modules >nul 2>&1 || goto nodeps

dir node_modules\.bin\tsx.cmd >nul 2>&1 && set "LAUNCH=node_modules\.bin\tsx.cmd runner\start-browser.mts" && goto runReady || goto useNpx

:useNpx
where npx >nul 2>&1 && set "LAUNCH=npx --no-install tsx runner\start-browser.mts" && goto runReady || goto noway

:runReady
echo %JOBPILOT_LAUNCHER_DRY_RUN%| findstr /c:"1" >nul && goto dryRun
echo Opening the JobPilot window.
call %LAUNCH% %*
set "RC=%errorlevel%"
pause
exit /b %RC%

:dryRun
echo [dry run] would start the browser launcher with: %LAUNCH%
call %LAUNCH% %*
pause
exit /b 0

:nonode
echo JobPilot browser: Node.js is required but was not found. Install Node 20 or newer from https://nodejs.org and start this launcher again.
pause
exit /b 1

:nodeps
echo JobPilot browser: the dependencies are not installed yet. Open a terminal in this folder, run: npm install   and then start this launcher again.
pause
exit /b 1

:noway
echo JobPilot browser: no way found to run the TypeScript entry point: no node_modules\.bin\tsx.cmd and no npx. In this folder run: npm install   and then start this launcher again.
pause
exit /b 1