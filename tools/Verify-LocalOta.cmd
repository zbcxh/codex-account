@echo off
cd /d "%~dp0.."
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Verify-LocalOta.ps1"
set "quota_verify_exit=%ERRORLEVEL%"
echo.
echo Exit code: %quota_verify_exit%
exit /b %quota_verify_exit%
