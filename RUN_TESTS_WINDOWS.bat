@echo off
setlocal
cd /d "%~dp0"
if exist ".venv\Scripts\python.exe" (".venv\Scripts\python.exe" -m unittest discover -s tests -v) else (python -m unittest discover -s tests -v)
where node >nul 2>&1
if errorlevel 1 (echo Node.js not installed: skipping JavaScript tests.&pause&exit /b 0)
node tests\test_v2_phrase_logic.js
node tests\test_v2_session_worker.js
node tests\test_browser_routing.js
node tests\test_direct_voice_actions.js
node tests\test_video_playback.js
pause
