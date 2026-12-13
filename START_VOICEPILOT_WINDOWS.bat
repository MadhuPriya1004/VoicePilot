@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (echo Run SETUP_AND_START_WINDOWS.bat first.&pause&exit /b 1)
echo VoicePilot v3.0 Local Server - http://127.0.0.1:8765
echo Keep this window open while using the extension.
".venv\Scripts\python.exe" "backend\app.py"
pause
