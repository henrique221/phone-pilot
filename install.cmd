@echo off
rem Runs install.ps1 with the PowerShell that comes with Windows. Double-click it, or pass the same
rem parameters as install.ps1 (install.cmd -AddPhone, install.cmd -Uninstall).
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "code=%errorlevel%"
if "%~1"=="" pause
exit /b %code%
