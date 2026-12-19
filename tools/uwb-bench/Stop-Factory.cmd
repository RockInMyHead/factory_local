@echo off
setlocal
pwsh.exe -NoProfile -File "%~dp0Factory.ps1" stop
if errorlevel 1 pause
