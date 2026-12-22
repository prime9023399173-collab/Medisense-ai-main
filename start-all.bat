@echo off
echo Starting MediSense AI Multi-Hospital Platform...
start "MediSense Backend (Port 4000)" cmd /k "cd /d %~dp0backend && npm.cmd start"
timeout /t 4 /nobreak > nul
start "MediSense Frontend (Port 3000)" cmd /k "cd /d %~dp0frontend && npm.cmd run dev"
timeout /t 3 /nobreak > nul
start http://localhost:3000
echo MediSense AI launched! Demo password: Demo@123
