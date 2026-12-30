@echo off
setlocal
cd /d "%~dp0"
where py.exe >nul 2>nul
if not errorlevel 1 (
    py -3 server.py --open
    goto finish
)
python -c "import sys; assert sys.version_info >= (3, 9)" >nul 2>nul
if not errorlevel 1 (
    python server.py --open
    goto finish
)
echo Install Python 3.9 or newer and enable Add Python to PATH, then run this file again.
echo https://www.python.org/downloads/windows/
:finish
pause

