@echo off
rem Starts the JobPilot application runner. It attaches to the browser window you already signed into
rem when one is listening on the debugging port, and otherwise opens an Edge window with its own saved
rem logins. JobPilot fills the application form there and stops before the final Submit button.
rem You review and click it yourself. Open JobPilot inside THIS window when it appears.
rem No package manager is required: it runs the TypeScript entry point with the tsx
rem binary from node_modules, falls back to npx and only then to pnpm.
rem
rem The one-window flow is the default: when a browser is already listening on the debugging port
rem (opened by start-browser.cmd) the runner attaches to that window instead of launching its own,
rem so the Google sign-in you made there is accepted. When nothing is listening it offers to open
rem that window, and otherwise launches its own Edge window exactly as before.

cd /d "%~dp0.."

where node >nul 2>&1 || goto nonode
dir node_modules >nul 2>&1 || goto nodeps
set JOBPILOT_BROWSER_CHANNEL >nul 2>&1 && goto haveEdge
dir "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" >nul 2>&1 || dir "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" >nul 2>&1 || dir "%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe" >nul 2>&1 || goto noedge

:haveEdge

rem --- the one window the owner works in -------------------------------------------

if "%JOBPILOT_CDP_PORT%"=="" set "JOBPILOT_CDP_PORT=9222"
if "%JOBPILOT_LAUNCHER_NO_PROMPT%"=="1" goto noOffer
netstat -an | findstr /c:":%JOBPILOT_CDP_PORT%" | findstr /c:"LISTENING" >nul && goto alreadyOpen
set /p reply="Open the JobPilot browser window now and sign in to Google there? [Y/n] "
if /i "%reply%"=="n" goto noOffer
call "%~dp0start-browser.cmd"
netstat -an | findstr /c:":%JOBPILOT_CDP_PORT%" | findstr /c:"LISTENING" >nul && goto alreadyOpen
goto noOffer

:alreadyOpen
echo A browser window is already listening on port %JOBPILOT_CDP_PORT%: the runner attaches to it.

:noOffer
dir node_modules\.bin\tsx.cmd >nul 2>&1 && set "RUN=node_modules\.bin\tsx.cmd runner\selected.mts" && goto runReady || goto useNpx

:useNpx
where npx >nul 2>&1 && set "RUN=npx --no-install tsx runner\selected.mts" && goto runReady || goto usePnpm

:usePnpm
where pnpm >nul 2>&1 && set "RUN=pnpm run selected" && goto runReady || goto noway

:runReady
echo %JOBPILOT_LAUNCHER_DRY_RUN%| findstr /c:"1" >nul && goto dryRun
echo Starting the JobPilot runner: %RUN%
call %RUN% %*
set "RC=%errorlevel%"
pause
exit /b %RC%

:dryRun
echo dry run - would start the runner with: %RUN%
netstat -an | findstr /c:":%JOBPILOT_CDP_PORT%" | findstr /c:"LISTENING" >nul && echo dry run - the runner would attach to the browser already on port %JOBPILOT_CDP_PORT%. || echo dry run - no browser on port %JOBPILOT_CDP_PORT%, so it would offer to open the JobPilot window first.
pause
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
