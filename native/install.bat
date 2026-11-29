@echo off
cd /d "%~dp0"
where python >nul 2>nul && (python install_host.py %* & goto :done)
where py >nul 2>nul && (py -3 install_host.py %* & goto :done)
echo Python 3 was not found. Install it from https://www.python.org/downloads/ and run this again.
:done
pause
