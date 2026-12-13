@echo off
setlocal
cd /d "%~dp0"
echo ================= VoicePilot v3.0 setup =================
if not exist ".venv\Scripts\python.exe" (
    py -3.11 -m venv .venv
    if errorlevel 1 python -m venv .venv
)
if not exist ".venv\Scripts\python.exe" (echo Install Python 3.11 and retry.&pause&exit /b 1)
".venv\Scripts\python.exe" -m pip install -r "backend\requirements.txt"
if errorlevel 1 (echo Dependency install failed.&pause&exit /b 1)
if not exist "artifacts\voicepilot_recurrent_best.pt" (
    echo Trained checkpoint missing. Restore the artifacts folder from the Colab export.
    echo For the original trained CNN demo use START_LEGACY_CNN_WINDOWS.bat.
    pause
    exit /b 1
)
".venv\Scripts\python.exe" "backend\app.py"
pause
