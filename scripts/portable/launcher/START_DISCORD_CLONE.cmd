@echo off
setlocal EnableExtensions
for %%I in ("%~dp0.") do set "PORTABLE_ROOT=%%~fI"

if not exist "%PORTABLE_ROOT%\launcher\start.ps1" (
  echo [ERROR] Missing launcher script: "%PORTABLE_ROOT%\launcher\start.ps1"
  if not defined PORTABLE_NO_PAUSE pause >nul
  exit /b 1
)

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%PORTABLE_ROOT%\launcher\start.ps1" -PortableRoot "%PORTABLE_ROOT%"
set "EXIT_CODE=%ERRORLEVEL%"

echo.
if not "%EXIT_CODE%"=="0" (
  echo [ERROR] Startup failed with exit code %EXIT_CODE%. Inspect "%PORTABLE_ROOT%\data\logs\" for diagnostics.
) else (
  echo Discord Clone is running in the background.
  echo To stop all portable services safely, run STOP_DISCORD_CLONE.cmd.
)

if not defined PORTABLE_NO_PAUSE (
  echo Press any key to close this status window...
  pause >nul
)
exit /b %EXIT_CODE%
