@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher.ps1" -Action Start -NoBrowser -NoClipboard
if errorlevel 1 goto end
if exist "%~dp0runtime\python.exe" (
  "%~dp0runtime\python.exe" -X utf8 "%~dp0local_client.py" --copy-cockpit
) else if defined CODEX_BATCH_PYTHON (
  "%CODEX_BATCH_PYTHON%" -X utf8 "%~dp0local_client.py" --copy-cockpit
) else (
  python -X utf8 "%~dp0local_client.py" --copy-cockpit
)
:end
pause
