@echo off
cd /d "%~dp0.."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Publish-OtaRelease.ps1"
set "quota_publish_exit=%ERRORLEVEL%"
echo.
echo Exit code: %quota_publish_exit%
pause
exit /b %quota_publish_exit%
