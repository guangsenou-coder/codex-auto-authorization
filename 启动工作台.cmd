@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher.ps1" -Action Start
if errorlevel 1 (
  echo.
  echo Startup failed. Re-run this file from a command window and check the logs under LOCALAPPDATA.
  pause
)
