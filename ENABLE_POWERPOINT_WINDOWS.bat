@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (echo Run SETUP_AND_START_WINDOWS.bat first.&pause&exit /b 1)
".venv\Scripts\python.exe" -m pip install pywin32
if errorlevel 1 (echo Could not install Windows PowerPoint integration.&pause&exit /b 1)
set VOICEPILOT_ENABLE_POWERPOINT=1
echo VoicePilot optional PowerPoint bridge enabled for this session ONLY.
echo Start PowerPoint Slide Show with F5. Leave this server open.
".venv\Scripts\python.exe" "backend\app.py"
pause
