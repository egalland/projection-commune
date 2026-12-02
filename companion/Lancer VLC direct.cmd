@echo off
setlocal
where node.exe >nul 2>nul
if not errorlevel 1 (
  node.exe "%~dp0assistant-vlc.mjs"
  pause
  exit /b
)
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Select-Object -First 1 -ExpandProperty InstallLocation"`) do set "runtime=%%I"
if defined runtime if exist "%runtime%\dependencies\node\bin\node.exe" (
  "%runtime%\dependencies\node\bin\node.exe" "%~dp0assistant-vlc.mjs"
  pause
  exit /b
)
echo Node.js 22.18 ou plus recent est necessaire sur le PC qui partage.
echo https://nodejs.org/
pause
