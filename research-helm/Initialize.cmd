@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\start_node_agent.ps1" -FirstSetup
set "atlasExitCode=%errorlevel%"
if "%atlasExitCode%"=="0" exit /b 0
echo.
echo Press any key to close this window.
pause >nul
exit /b %atlasExitCode%
