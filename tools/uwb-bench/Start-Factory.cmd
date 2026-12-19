@echo off
setlocal
pwsh.exe -NoProfile -File "%~dp0Factory.ps1" start
if errorlevel 1 pause
