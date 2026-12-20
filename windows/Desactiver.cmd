@echo off
setlocal
title La commune - Retirer l'assistant
cd /d "%~dp0" || exit /b 1
"%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe" /nologo /target:exe /optimize+ /codepage:65001 /out:LaCommune.exe /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll /r:System.IO.Compression.dll LaCommune.cs
if errorlevel 1 (pause & exit /b 1)
"%~dp0LaCommune.exe" --uninstall
set "result=%errorlevel%"
pause
exit /b %result%
