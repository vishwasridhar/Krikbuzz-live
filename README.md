# Krikbuzz Live

Live cricket from a separate Cricbuzz scraper service: scores, ball-by-ball commentary, predictions, leaderboard, match summary, "Ask the Match", wicket alerts and a fan chat lounge. There is no demo match or ball simulator.

Frontend: https://krikbuzz-live-two-brown.vercel.app
API: https://krikbuzz-live-qqen.onrender.com (`/api/health`)

## Run locally
Scraper: `cd scraper`, `pip install -r requirements.txt`, `python run.py`.
Backend: `cd backend`, `npm install`, `npm start`.
Frontend: `cd frontend`, `npm install`, `npm run dev`. Or run `start.bat` on Windows.

Backend `.env`: `MONGO_URI`, `JWT_SECRET`, `SCRAPER_URL` (required). Optional: `PORT`, `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `REDIS_URL`.
Frontend: `VITE_API_URL`.

## API used by the app
- `GET /api/live-scores`, `/api/live-scores/:id`
- `GET /api/real/:id/state`, `/summary`; `POST /api/real/:id/predict`, `/ask`; `GET /api/real/leaderboard`
- `GET /api/real-history/matches`, `/:matchId/balls`, `/commentary`, `/innings`
- `/api/auth/*`, `/api/push/*`, WebSocket `/ws?matchId=lounge` (chat)

`/api/matches` and the other match routes read the legacy `matches` collection, which nothing fills now.

## Tests
`cd backend && npm test`
