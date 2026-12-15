@echo off
rem The JobPilot one-click launcher (Windows). macOS/Linux uses jobpilot-apply.command.
rem
rem One window, one double-click: if no browser is listening on the debugging port (9222 by
rem default), this opens Edge with that port on the runner's profile directory and the JobPilot
rem tab - the window to sign in to - and then starts the runner attached to it. If a browser is
rem already listening, the runner attaches to it straight away. The attached window is never
rem closed by the runner: it stays yours.
rem
rem No package manager is required: it runs the TypeScript entry point with the tsx binary from
rem node_modules, falls back to npx and only then to pnpm - the same resolution as
rem start-runner.cmd.
rem
rem set JOBPILOT_LAUNCHER_DRY_RUN=1 prints the chosen command without opening Edge, for both
rem paths: the runner command always, and the browser command too when no window is listening.

cd /d "%~dp0.."

where node >nul 2>&1 || goto nonode
dir node_modules >nul 2>&1 || goto nodeps
set JOBPILOT_BROWSER_CHANNEL >nul 2>&1 && goto haveEdge
dir "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" >nul 2>&1 || dir "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" >nul 2>&1 || dir "%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe" >nul 2>&1 || goto noedge

:haveEdge

if "%JOBPILOT_CDP_PORT%"=="" set "JOBPILOT_CDP_PORT=9222"

rem --- how to start the runner (the same resolution as start-runner.cmd) -----------

dir node_modules\.bin\tsx.cmd >nul 2>&1 && set "RUN=node_modules\.bin\tsx.cmd runner\selected.mts" && goto runReady || goto useNpx

:useNpx
where npx >nul 2>&1 && set "RUN=npx --no-install tsx runner\selected.mts" && goto runReady || goto usePnpm

:usePnpm
where pnpm >nul 2>&1 && set "RUN=pnpm run selected" && goto runReady || goto noway

:runReady
call :checkPort
if "%JOBPILOT_LAUNCHER_DRY_RUN%"=="1" goto dryRun

rem --- one window, one runner ----------------------------------------------------

if "%LISTENING%"=="1" goto attached
call "%~dp0start-browser.cmd"
call :checkPort
if "%LISTENING%"=="1" goto attached
rem No attachable window: the runner falls back to its own Edge window, exactly as before.
echo JobPilot runner: started its own window (no browser listening on port %JOBPILOT_CDP_PORT%).
goto runIt

:attached
echo JobPilot runner: attached to your Edge window on port %JOBPILOT_CDP_PORT%.

:runIt
echo Starting the JobPilot runner: %RUN%
call %RUN% %*
set "RC=%errorlevel%"
pause
exit /b %RC%

:dryRun
echo dry run - would start the runner with: %RUN%
if "%LISTENING%"=="1" (echo dry run - a browser is already listening on port %JOBPILOT_CDP_PORT%: the runner would attach to it.) else (echo dry run - no browser on port %JOBPILOT_CDP_PORT%: it would open the JobPilot window first ^(runner\start-browser.cmd^), then attach.)
pause
exit /b 0

:checkPort
set "LISTENING=0"
netstat -an | findstr /c:":%JOBPILOT_CDP_PORT%" | findstr /c:"LISTENING" >nul && set "LISTENING=1"
exit /b 0

:nonode
echo JobPilot runner: Node.js is required but was not found. Install Node 20 or newer from https://nodejs.org and start this launcher again.
pause
exit /b 1

:nodeps
echo JobPilot runner: the dependencies are not installed yet. Open a terminal in this folder, run: npm install   and then start this launcher again.
pause
exit /b 1

:noedge
echo JobPilot runner: Microsoft Edge is required - the runner opens Edge - but it is not installed. Install Edge from https://www.microsoft.com/edge, or set JOBPILOT_BROWSER_CHANNEL to a browser you already have, for example chrome.
pause
exit /b 1

:noway
echo JobPilot runner: no way found to run the TypeScript entry point: no node_modules\.bin\tsx.cmd, no npx and no pnpm. In this folder run: npm install   and then start this launcher again.
pause
exit /b 1
