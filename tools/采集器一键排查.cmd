@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dpn0.ps1"
set "quota_diagnostic_exit=%ERRORLEVEL%"
echo.
pause
exit /b %quota_diagnostic_exit%
