# Krikbuzz Live — Backend

## Setup

Requires Node.js 20 or newer and a MongoDB **replica set** (MongoDB Atlas qualifies). The simulator uses transactions, which a standalone `mongod` does not support.

1. Open a terminal in the `backend` folder.
2. Install dependencies:

   ```bash
   npm install
   ```
3. Create a `.env` file in this folder (do not commit it):

   ```env
   PORT=5000
   MONGO_URI=your_mongodb_connection_string
   JWT_SECRET=use_a_long_random_secret_here
   SIMULATOR_INTERVAL_MS=1400
   INNINGS_BREAK_MS=0
   MATCH_RESET_DELAY_MS=0
   ```

   The last three are optional; the values shown are the defaults. A value in your `.env` overrides the default, but is capped (interval 1400 ms, breaks 500 ms) so the demo stays live.
4. Start the development server:

   ```bash
   npm run dev
   ```

## Available endpoints

- `GET /api/health` — health check
- `POST /api/auth/signup` — create a fan account and return a JWT
- `POST /api/auth/login` — log in and return a JWT (valid for 7 days)
- `GET /api/matches` — all matches, including live score, innings, target and results
- `GET /api/matches/demo/balls?since=0` — deliveries with `seq` greater than `since`
- `GET /api/admin/test` — temporary admin check; needs `Authorization: Bearer <token>` (401 without a valid token, 403 for fans)
- `POST /api/predictions` — predict the winner (`matchId`, `predictedWinner`); token required; closes when the second innings starts
- `GET /api/predictions/:matchId` — your own predictions; token required
- `GET /api/leaderboard?limit=50` — public ranking by prediction points (correct winner = 10; ties in points sort by username)
- `POST /api/chat/:matchId` — send a message (1–500 characters); token required; at most 5 per 10 s, no identical message within 30 s
- `POST /api/ask` — question about a match (`matchId`, `question`); token required; 10 per minute
- `GET /api/summaries/:matchId` — the two newest AI innings summaries, each with 3 highlights (also sent on the WebSocket as `summary`)
- `GET /api/push/key` — public VAPID key (503 when push is not configured)
- `POST /api/push/subscribe` and `/unsubscribe` — wicket notifications; token required. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (create keys with `npx web-push generate-vapid-keys`)
- `GET /api/chat/:matchId?limit=30&before=<nextCursor>` — chat history, oldest to newest within a page (max 50); token required

### Signup request

```json
{
  "name": "Example Fan",
  "email": "fan@example.com",
  "password": "a-strong-password"
}
```

Successful signup returns HTTP `201` with a JWT and a public user object. The password is never returned. Public signup always assigns the `fan` role; admin privileges must be granted through a trusted administrative process.

### Login request

```json
{
  "email": "fan@example.com",
  "password": "a-strong-password"
}
```

Successful login returns HTTP `200` with a message, a JWT and the public user object. Missing fields return `400`; a wrong email or password returns `401`.

## Demo match simulator

CSK bats first, then MI chases. An innings ends at 10 wickets, 20 overs, or (second innings) when the target is reached. The cycle then repeats forever:

`first_innings → innings_break → second_innings → match_break → first_innings …`

The current step is stored on the match (`phase`, `nextActionAt`), so a restart resumes where it left off. A restart during a break waits only for the remaining time. Changing `INNINGS_BREAK_MS` does not move a break that has already started.

| Match field | Meaning |
| --- | --- |
| `cycle` | Demo match number, increases by one each cycle |
| `currentInnings`, `score` | Active innings and its score |
| `innings.first`, `innings.second` | Score of each innings |
| `overs` | Added to `score` and both innings in `GET /api/matches` (not stored) |
| `target` | First-innings runs + 1 |
| `status` | `live`, or `completed` only during the match break |
| `winner`, `resultType`, `result` | Set at the end of a cycle |
| `recentResults` | The last 20 finished cycles |
| `lastSeq` | Latest ball sequence number; never reset |

Each ball carries `cycle`, `innings` and `seq`. Balls stored before this version have no `cycle`.

Scoring notes: only legal deliveries are generated. A winning boundary counts in full, so the chasing score can finish above the target. Players are placeholders (`CSK Batter 1`, `MI Bowler 2`) and strike rotation is not modelled.

### WebSocket hook (not implemented yet)

```js
const { simulatorEvents, BALL_COMMITTED } = require("./services/simulatorEvents");
simulatorEvents.on(BALL_COMMITTED, (payload) => { /* broadcast */ });
```

It fires only after the transaction commits. Payload: `matchId`, `matchObjectId`, `cycle`, `seq`, `innings`, `over` (0-based), `ball`, `batsman`, `bowler`, `runs`, `extraType`, `wicket`, `scoreboard`, `target`, `runsRequired`, `ballsRemaining`, `status`, `phase`, `result`. Phase changes without a ball (innings start, new cycle) emit no event yet. A client that misses events can catch up with `?since=<last seq>`.

## Testing with Postman

Base URL: `http://localhost:5000`

1. `GET /api/health` → `200`.
2. `POST /api/auth/signup` with the JSON below → `201`, role `fan` (even if you send `"role": "admin"`).
3. `POST /api/auth/login` → `200`; copy the `token`.
4. `GET /api/admin/test` with no token → `401`; with **Authorization → Bearer Token** → `403`.
5. In Atlas, change that user's `role` to `admin` in the `users` collection and repeat → `200`.
6. `GET /api/matches` → check `score`, `phase`, `target`; send again after a few seconds.
7. `GET /api/matches/demo/balls?since=<lastSeq>` → only newer balls.

To see whole matches quickly, set `SIMULATOR_INTERVAL_MS=100`, then restart. Restore the defaults afterwards.

## Automated tests

```bash
npm test
```

This runs the auth and scoring tests. The database tests are skipped unless `MONGO_TEST_URI` points to a throwaway database whose name contains `test`. **That database is dropped.**

```bash
# macOS / Linux
MONGO_TEST_URI="mongodb+srv://user:pass@cluster/krk_test" npm test
```

```powershell
# Windows PowerShell
$env:MONGO_TEST_URI="mongodb+srv://user:pass@cluster/krk_test"; npm test
```

## Storage growth

The demo never stops and ball history is never deleted: up to about 60,000 balls and about 40 MB (data plus indexes) per day of continuous running with the default delays. A 512 MB Atlas free cluster would fill in about two weeks. Stop the server when not demonstrating, or decide on an archiving policy. `balls?since=0` returns the whole history, so clients should pass their latest `seq`.

## Environment files

The `.env` file and `node_modules` directory are excluded from version control. Never share real database credentials or JWT secrets.

## Live fan chat

Connect to `ws://localhost:5000/ws?matchId=demo`. The ball feed needs no token; chat does. Send an `Authorization: Bearer <token>` header when connecting, or send an `auth` event (browsers cannot set the header).

| Client sends | Fields |
| --- | --- |
| `auth` | `token` |
| `chat_send` | `message`, optional `requestId` |
| `chat_history` | optional `limit` (max 50), `before` |

Server replies are `{ "type": ..., "data": ... }`: `auth_ok`, `chat_history` (`messages`, `nextCursor`), `chat_message` (`id`, `matchId`, `senderId`, `username`, `message`, `createdAt`, `seq`), `chat_error` (`code`, `message`) and `commentary` (sent to every viewer of the match).

After a reconnect the newest 30 messages arrive again; merge them by `id`. Messages saved before M5 have `seq: null`. Rooms and rate limits are held in memory, so run one server process.

## AI features

Optional: set `AI_API_KEY`, `AI_BASE_URL` and `AI_MODEL` (see `.env.example`). Without them, moderation uses local rules, commentary uses templates and `/api/ask` answers common questions from match data. With them, chat messages and match data are sent to that provider.

Commentary is saved for every ball. AI writes it only while someone is connected to that match; `AI_COMMENTARY=highlights` or `off` reduces provider use.

## Admin match control

A finished match restarts by itself after `MATCH_RESET_DELAY_MS` (default: at once, at most 500 ms), or at once when an admin presses Start. Set `SIMULATOR_AUTO_RESTART=false` to leave only the admin. To make an account an admin: `npm run make-admin -- you@example.com`.

- `POST /api/admin/match/start` resumes a stopped match, or starts the next one after a result.
- `POST /api/admin/match/stop` pauses the current match and keeps the score. The innings break clock keeps running while stopped.

Both need an admin token. To make an admin, set that user's `role` to `admin` in the `users` collection, then log in again.

## Running two instances (G1)

Set the same `MONGO_URI`, `JWT_SECRET` and `REDIS_URL` for both, then start them on different ports (`PORT=5000 npm start` and `PORT=5001 npm start`). `GET /api/health` shows `"redis": true`. Balls, commentary, summaries and chat are fanned out through Redis pub/sub. Rate limits are still counted per instance.

## Checking the AI

`npm run check:ai` sends one test question with your `.env` settings.
