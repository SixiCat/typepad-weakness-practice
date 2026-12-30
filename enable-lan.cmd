@echo off
cd /d "%~dp0"
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile -ExecutionPolicy Bypass -File ""%~dp0enable-lan.ps1""'"
