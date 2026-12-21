@echo off
setlocal EnableExtensions
for %%I in ("%~dp0.") do set "PORTABLE_ROOT=%%~fI"

if not exist "%PORTABLE_ROOT%\launcher\verify.ps1" (
  echo [ERROR] Missing verify script: "%PORTABLE_ROOT%\launcher\verify.ps1"
  if not defined PORTABLE_NO_PAUSE pause >nul
  exit /b 1
)

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%PORTABLE_ROOT%\launcher\verify.ps1" -PortableRoot "%PORTABLE_ROOT%"
set "EXIT_CODE=%ERRORLEVEL%"

if not defined PORTABLE_NO_PAUSE (
  echo.
  echo Press any key to close this window...
  pause >nul
)
exit /b %EXIT_CODE%
