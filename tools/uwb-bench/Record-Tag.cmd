@echo off
setlocal
pwsh.exe -NoProfile -File "%~dp0Record-Tag.ps1"
if errorlevel 1 pause
