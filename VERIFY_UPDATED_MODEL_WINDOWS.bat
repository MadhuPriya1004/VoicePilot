@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (echo Install dependencies first.&pause&exit /b 1)
".venv\Scripts\python.exe" -m training.verify_application
pause
