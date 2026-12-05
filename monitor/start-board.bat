@echo off
setlocal EnableDelayedExpansion
rem Work Monitor board launcher (Windows).
rem Runs the same command as the npm start:<profile> scripts, from the repo root,
rem and appends stdout/stderr to %USERPROFILE%\.work-monitor\board.log.
rem
rem Usage: monitor\start-board.bat [profile]   (profile defaults to "company")
rem
rem Autostart at login:
rem   1. Press Win+R, type shell:startup, press Enter.
rem   2. Create a shortcut in that folder pointing to this .bat
rem      (optionally add the profile as an argument, e.g. start-board.bat home).
rem   3. Shortcut Properties -> Run: Minimized.
rem Closing the console window stops the board.

rem Go to the repo root first: a startup shortcut's working dir is not the repo root.
cd /d "%~dp0.."

set "PROFILE=%~1"
if "%PROFILE%"=="" set "PROFILE=company"

rem Allow only letters, digits, - and _. Strip every allowed character from the value;
rem any character left over makes a token, so BAD gets set. Values go through delayed expansion only.
rem The leading "x" keeps a first character of ";" from being treated as a for /f comment.
set "BAD="
for /f "delims=ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-x" %%c in ("x!PROFILE!") do set "BAD=1"
if defined BAD (
    echo Invalid profile name "!PROFILE!". Use only letters, digits, - and _.
    exit /b 1
)

if not exist "monitor\profiles\!PROFILE!.env" (
    echo Profile file not found: monitor\profiles\!PROFILE!.env
    exit /b 1
)

set "LOGDIR=%USERPROFILE%\.work-monitor"
set "LOG=%LOGDIR%\board.log"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"

where node >nul 2>&1
if errorlevel 1 (
    echo ==== %DATE% %TIME% ERROR: node not found on PATH >> "%LOG%"
    echo node not found on PATH. See "%LOG%".
    exit /b 1
)

echo ==== %DATE% %TIME% profile=!PROFILE! >> "%LOG%"
node --experimental-strip-types --disable-warning=ExperimentalWarning --env-file-if-exists=monitor/.env --env-file=monitor/profiles/!PROFILE!.env monitor/server.js >> "%LOG%" 2>&1
exit /b %ERRORLEVEL%
