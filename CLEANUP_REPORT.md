# Demo and simulator cleanup

## Why demo records came back
- Earlier code called `ensureDemoMatch()` on every `GET /api/matches` and ran `startBallSimulator()` at startup. Commit `10d8d1e` (27 Dec, 09:42 IST) removed both calls.
- The uploaded code has no caller of either. If `demo` still changes, another process running older code is writing to the same database (an old Render deploy, a second service, or a local `start.bat`).
- `GET /api/summaries/demo` only reads. It came from `useLiveMatch.js`, which ran even though the demo UI was hidden.
- That code also deleted demo data automatically at every startup, with no dry run. This is removed.

## Removed
- backend: services/ballSimulator.js, demoMatch.js, simulatorEvents.js, loadtest.mjs; config/simulatorConfig.js; routes/admin.js (`/api/admin/match/start|stop`); `POST /api/matches/:id/simulate`; startup deletion; simulator event listeners
- tests: integration, admin.integration, m4.integration, m5.integration (all driven by the simulator)
- frontend: useLiveMatch.js, OverPredict.jsx, WinnerPredict.jsx, the demo screens in App.jsx, VITE_SHOW_DEMO

## Changed
- backend: server.js, services/liveChat.js, services/chatRoom.js (new), routes/chat.js, matches.js, matchActions.js, push.js, models/match.js, services/realPersistence.js, scripts/cleanupSimulatorData.js (new), package.json, test/contract.test.js, m5.test.js, push.test.js, scoring.test.js
- frontend: App.jsx, useChat.js (new), Ask.jsx, alerts.js, styles.css
- README.md

## Fixes found on the way
- Fan chat needed the demo match to connect. It now uses a `lounge` room that writes nothing to `matches`.
- The 10-minute history job shared a busy flag with the 30-second job and could be skipped every time. Jobs now queue.
- A history sync could overwrite stored `live` data with null. A match with nothing fetched was marked as backfilled.

## Kept but now unused
summaryService, commentaryService, predictionScoring, overPredictions, the legacy models and match routes. Tests and the leaderboard still import them.

## Clean the database
1. Deploy the new backend first and stop any other process using this database.
2. Back up the database.
3. In `backend` (with `MONGO_URI` in `.env`): `npm run cleanup:demo` (dry run). Check the database name and counts.
4. `node scripts/cleanupSimulatorData.js --apply`

Keep the empty old collections; the models would recreate them anyway.

## Verify in mongosh (select your database first)
    db.matches.countDocuments({ matchId: "demo" })   // 0, and still 0 ten minutes later
    db.balls.find().sort({ createdAt: -1 }).limit(1) // nothing new
    for (const c of ["realmatches","realballs","realcommentaries","realinningssummaries","realpredictions"]) print(c, db[c].countDocuments())

Real counts should be the same or higher (the sync keeps adding).

## Deploy
1. Commit and push. Render: root `backend`, build `npm install`, start `npm start`, keep `MONGO_URI`, `JWT_SECRET`, `SCRAPER_URL`.
2. Vercel: root `frontend`; keep `VITE_API_URL`; remove `VITE_SHOW_DEMO` if set.
3. Check `/api/health`, `/api/matches` (empty), `/api/live-scores`, `/api/summaries/demo` (empty list).

## Tested here
Syntax check, 47/47 unit tests, frontend build, and an end-to-end run with MongoDB 8 and a stand-in scraper (boot, endpoints, chat, two repeat syncs with one scraper failure, no duplicates, cleanup dry run and apply).

Not tested: your Atlas data, the live Render/Vercel sites, the real scraper, a browser click-through, push delivery, AI calls, Redis.
