# Krikbuzz Live

A live cricket match centre with AI. An always-running demo match (`demo`, CSK vs MI) is streamed ball by ball to every fan, with predictions, a leaderboard, fan chat, AI commentary and "Ask the Match".

**Live link:** https://krikbuzz-live-two-brown.vercel.app
**API:** https://krikbuzz-live-qqen.onrender.com ([health check](https://krikbuzz-live-qqen.onrender.com/api/health))

## Features

| # | Requirement | How it works |
| --- | --- | --- |
| M1 | Auth and roles | Signup and login with JWT (7 days), bcrypt password hashes, `fan` and `admin` roles checked on the server |
| M2 | Live feed | Every delivery is stored with an increasing `seq`; runs, wickets, overs (legal balls) and run rate |
| M3 | Realtime | WebSocket fan-out; `?since=<seq>` replays missed balls in order before live ones |
| M4 | Predictions | Runs in the next over: 10 points for the right bucket, 3 for a neighbouring one; live leaderboard |
| M5 | Fan chat | Realtime, 5 messages per 10 seconds, moderation that rejects abuse with HTTP 422 |
| M6 | AI | Commentary for every ball and "Ask the Match", grounded in stored data |
| M7 | Product quality | Responsive layout, loading, empty and error states, keyboard and screen-reader basics |
| G1 | Scaling | Redis pub/sub between server instances |
| G2 | Innings summary | A summary with 3 highlights when an innings ends |
| Bonus | Extras | Wicket push notifications, offline scorecard (PWA), voice "Ask the Match" |

Also included: a match-winner prediction (10 points) and admin start/stop controls.

## Tech stack

- **Frontend:** React, Vite, service worker
- **Backend:** Node.js, Express, `ws`
- **Database:** MongoDB (Atlas or any replica set)
- **AI:** any OpenAI-compatible API (Groq in the example)
- **Optional:** Redis, Web Push

## Architecture

```
React app ── REST ──────> Express API ──> MongoDB
    ^                          |
    └──── WebSocket /ws <── WebSocket hub <── ball simulator
                               |
                          Redis pub/sub (only with 2+ instances)
```

The simulator writes each ball in a MongoDB transaction. Only after the commit is the ball broadcast, and prediction scoring, commentary, push and summaries run from the same event without delaying it.

```
backend/    server.js, routes/, services/, models/, middleware/, config/, test/
frontend/   src/ (React), public/ (service worker, manifest, icons)
```

## Run it locally

You need Node.js 20.19+ or 22.12+, and MongoDB **with a replica set** (Atlas works; a standalone `mongod` does not, because the simulator uses transactions).

### Backend

```bash
cd backend
npm install
cp .env.example .env     # Windows: copy .env.example .env
npm run dev
```

It runs on http://localhost:5000.

### Frontend

In a second terminal:

```bash
cd frontend
npm install
cp .env.example .env     # Windows: copy .env.example .env
npm run dev
```

Open the address Vite prints. Push notifications and offline mode work only in the built app:

```bash
npm run build
npm run preview          # http://localhost:4173
```

### Backend settings (`backend/.env`)

| Name | Needed | Meaning |
| --- | --- | --- |
| `MONGO_URI` | Yes | MongoDB connection string |
| `JWT_SECRET` | Yes | Long random secret |
| `PORT` | No | Default 5000 |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | No | Turn on the LLM |
| `AI_TIMEOUT_MS` | No | Default 4000 |
| `AI_COMMENTARY` | No | `all` (default), `highlights` or `off` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | No | Push notifications; make keys with `npx web-push generate-vapid-keys` |
| `REDIS_URL` | No | Only for 2+ instances |
| `SIMULATOR_INTERVAL_MS` | No | Default and maximum 1400 |
| `INNINGS_BREAK_MS`, `MATCH_RESET_DELAY_MS` | No | Default 0, maximum 500 |
| `SIMULATOR_AUTO_RESTART` | No | `false` waits for an admin after a match |

### Frontend settings (`frontend/.env`)

| Name | Meaning |
| --- | --- |
| `VITE_API_URL` | Backend address, read at build time. `.env.production` holds the deployed backend |

### Make an admin

Sign up in the app, then run this in `backend`, and log in again:

```bash
npm run make-admin -- you@example.com
```

## API

Protected routes need `Authorization: Bearer <token>`.

### Required contract

| Method and path | Auth | Body / result |
| --- | --- | --- |
| `GET /api/health` | – | `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | – | `{ email, password, name }` → `{ token, user }` (password 8+ characters) |
| `POST /api/auth/login` | – | `{ email, password }` → `{ token, user }`; add `"as": "admin"` for admin login (403 for fans) |
| `GET /api/matches` | – | Matches with live score |
| `GET /api/matches/:id/balls?since=<seq>` | – | `{ balls: [...] }` after `seq` |
| `POST /api/matches/:id/predictions` | Fan | `{ innings, over, bucket }`; `over` starts at 0; bucket `0-5`, `6-10` or `11+` |
| `GET /api/matches/:id/leaderboard` | – | Ranking |
| `POST /api/matches/:id/chat` | Fan | `{ text }` (1–500 characters); 422 abuse, 429 too fast |
| `POST /api/matches/:id/ask` | Fan | `{ question }` → `{ answer }`; 10 per minute |
| `POST /api/matches/:id/simulate` | Admin | Resumes a stopped match or starts the next one |

### Other routes

| Method and path | Auth | Purpose |
| --- | --- | --- |
| `GET /api/matches/:id/predictions` | Fan | Your over predictions |
| `POST /api/predictions`, `GET /api/predictions/:matchId` | Fan | Match-winner prediction |
| `GET /api/leaderboard?limit=50` | – | Overall ranking |
| `GET`, `POST /api/chat/:matchId` | Fan | Chat history and send (`{ message }`) |
| `POST /api/ask` | Fan | `{ matchId, question }` |
| `GET /api/summaries/:matchId` | – | Latest innings summaries |
| `GET /api/push/key` | – | Public VAPID key |
| `POST /api/push/subscribe`, `/unsubscribe` | Fan | Wicket alerts |
| `POST /api/admin/match/start`, `/stop` | Admin | Match control |

## WebSocket

Connect to `/ws?matchId=demo&since=<last seq>`.

Each ball is `{ "type": "ball", "seq": 123, "data": { ... } }`. Watching needs no login. For chat, send `{ "type": "auth", "token": "..." }`, then `{ "type": "chat_send", "message": "..." }`.

Server messages: `connected`, `ball`, `replay_complete`, `commentary`, `summary`, `auth_ok`, `chat_history`, `chat_message`, `chat_error`.

## Game rules

- **Predictions** are for the next over that has not started. It locks when that over starts. There is one prediction per fan per over; choosing again before the lock replaces it.
- **Scoring:** 10 for the right bucket, 3 for a neighbouring bucket, 0 otherwise. For example, if 4 runs are scored, `0-5` earns 10, `6-10` earns 3 and `11+` earns 0.
- **Simulator:** 20 overs a side. The match loops forever. Player names are placeholders, and only legal deliveries are generated.

## Design notes

**How does a reconnecting fan get missed balls?**
The client remembers the last `seq` and reconnects with `?since=`. The server starts buffering live balls, reads the missed ones from MongoDB in order, sends them, then sends the buffer. A ball with a `seq` already sent is skipped.

**How is the AI stopped from inventing stats?**
It receives only facts built from stored data, and is told to use nothing else. A reply containing a number that is not in those facts is thrown away. Commentary then uses a template, and "Ask the Match" answers common questions straight from the data or refuses. The check covers numbers, not every possible wording.

**What breaks first at 100,000 fans?**
Likely the scoreboard polling: each open app calls `GET /api/matches` every 3 seconds, about 33,000 requests a second that reach MongoDB. Next is one Node process holding every socket and sending in a single loop. The fixes would be to send the scoreboard over the WebSocket or cache it, and run more instances behind a load balancer with Redis. Rate limits are kept per instance, so they would need to move to Redis too.

## Tests

```bash
cd backend
npm test
```

Database tests are skipped unless `MONGO_TEST_URI` points to a throwaway database whose name contains `test`. **That database is dropped.**

Load test with 50 clients and a reconnect (Node 22+; creates `load*@example.com` accounts):

```bash
node services/loadtest.mjs https://your-backend-url
```

Check your AI settings with `npm run check:ai`.

## Running two instances

Give both the same `MONGO_URI`, `JWT_SECRET` and `REDIS_URL`, and different `PORT` values. `GET /api/health` then shows `"redis": true`.

## Deployment

1. **Backend:** use a host that keeps a Node process running and supports WebSockets. Root folder `backend`, build `npm install`, start `npm start`. Add the settings above and allow the host in MongoDB Atlas Network Access.
2. **Frontend:** use any static host. Root folder `frontend`, build `npm run build`, output `dist`. Set `VITE_API_URL` to the backend's `https` address before building.
3. Keep the backend awake during evaluation; hosts that sleep when idle will stop the live match.

## Known limitations

- AI commentary is written only while someone is watching. A slow or rate-limited provider falls back to template text.
- Ball history is never deleted (roughly 40 MB a day when running all the time), so watch your database quota.
- Voice input depends on browser support. On iPhone, push needs the app added to the home screen.
