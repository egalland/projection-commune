@echo off
setlocal
title La commune - Mise a jour de l'extension
cd /d "%~dp0" || exit /b 1
set "compiler=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%compiler%" (
  echo Le composant Microsoft .NET Framework 4.8 est requis.
  pause
  exit /b 1
)
"%compiler%" /nologo /target:exe /optimize+ /codepage:65001 /out:LaCommune.exe /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.IO.Compression.dll LaCommune.cs
if errorlevel 1 (
  echo La compilation a echoue. Extrais d'abord tout le ZIP dans un dossier accessible.
  pause
  exit /b 1
)
"%~dp0LaCommune.exe" --install
set "result=%errorlevel%"
pause
exit /b %result%
