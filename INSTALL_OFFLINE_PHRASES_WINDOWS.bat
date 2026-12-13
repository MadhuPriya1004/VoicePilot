@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo First run SETUP_AND_START_WINDOWS.bat, then close that server.
  pause
  exit /b 1
)
echo Adding optional offline Vosk recognition...
".venv\Scripts\python.exe" -m pip install vosk==0.3.45
if errorlevel 1 (echo Vosk installation failed.&pause&exit /b 1)
".venv\Scripts\python.exe" "backend\install_phrase_model.py"
if errorlevel 1 (echo Model download failed. Check connection.&pause&exit /b 1)
echo Restart VoicePilot server to enable Phrase mode.
pause
