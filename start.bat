@echo off
cd /d "%~dp0"
if not exist backend\.env (echo Copy your .env into the backend folder first. & pause & exit /b)
findstr /b "SCRAPER_URL=" backend\.env >nul || (echo Add SCRAPER_URL=http://localhost:8000 to backend\.env & pause & exit /b)
netstat -ano | findstr /r /c:":5000 .*LISTENING" >nul && (echo Port 5000 is busy. Close old backend terminals first. & pause & exit /b)
start "Scraper" cmd /k "cd scraper && python -m pip install -r requirements.txt && python run.py"
start "Backend" cmd /k "cd backend && npm install && npm start"
start "Frontend" cmd /k "cd frontend && npm install && npm run dev"
