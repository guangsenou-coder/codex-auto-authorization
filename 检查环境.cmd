@echo off
setlocal
title Codex Account Workbench - Environment Check
set "ROOT=%~dp0"
set "PY=%ROOT%runtime\python.exe"
echo [1/4] Release directory: %ROOT%
if not exist "%PY%" (
  echo [FAIL] runtime\python.exe is missing. Extract the complete release ZIP.
  goto end
)
echo [PASS] Bundled Python found
echo [2/4] Python version:
"%PY%" --version
echo [3/4] Dependency check:
"%PY%" -c "import flask,requests,pyotp,playwright,greenlet; print('Flask/requests/pyotp/Playwright/greenlet OK')"
if errorlevel 1 echo [FAIL] Dependencies are incomplete. Download the complete release ZIP again.
echo [4/4] Browser check:
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" echo [PASS] Google Chrome
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" echo [PASS] Google Chrome (x86)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" echo [PASS] Microsoft Edge
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" echo [PASS] Microsoft Edge (x86)
echo.
echo Account data: %LOCALAPPDATA%\CodexBatchAuthorizer
:end
echo.
if /i "%CODEX_BATCH_NO_PAUSE%"=="1" exit /b 0
pause
