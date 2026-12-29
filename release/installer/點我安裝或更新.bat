@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-helper.ps1" %*
if errorlevel 1 (
    echo.
    echo [Error] Install helper exited with code %errorlevel%.
    echo If PowerShell is blocked by IT policy, please follow Method 2 in the README txt file.
    pause
)
endlocal
