@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-helper.ps1" %*
if errorlevel 1 (
    echo.
    echo [Error] Install helper exited with code %errorlevel%.
    pause
)
endlocal
