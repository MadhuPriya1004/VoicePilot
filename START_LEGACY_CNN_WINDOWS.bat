@echo off
setlocal
cd /d "%~dp0"
set "VOICEPILOT_MODEL=%CD%\backend\voicepilot_temporal_noise_best.pt"
echo Historical v2 CNN demo ONLY - not the updated recurrent model.
if not exist ".venv\Scripts\python.exe" (echo Run SETUP_AND_START_WINDOWS.bat to install dependencies first.&pause&exit /b 1)
".venv\Scripts\python.exe" -m backend.app
pause
