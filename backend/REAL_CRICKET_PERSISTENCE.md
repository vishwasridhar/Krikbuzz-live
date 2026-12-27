# Real cricket MongoDB persistence

This update adds a separate persistence layer for scraper-backed cricket data. It does not alter the simulator's existing `matches`, `balls`, `commentaries`, or `inningssummaries` collections.

## New MongoDB collections

- `realmatches`: real match metadata, live state and archive status.
- `realballs`: structured delivery/commentary records, uniquely keyed by external match ID + innings + ball key.
- `realcommentaries`: commentary records using the same delivery identity.
- `realinningssummaries`: latest innings totals.

## Required Render environment variable

Keep the existing backend variable:

`SCRAPER_URL=https://krikbuzz-scraper-9qyy.onrender.com`

No new MongoDB URI or second database connection is required. The existing `MONGO_URI`/`MONGODB_URI` connection is reused.

## Automatic jobs

- Every 30 seconds, the backend fetches `/matches/live`, upserts each match, saves current innings summaries, and upserts commentary entries.
- Every 10 minutes, it fetches `/matches/recent` and backfills completed/recent matches using `/matches/full-commentary` for innings 1–4.
- Upserts prevent repeated polling from creating duplicate delivery records.

The source scraper may omit unavailable innings or historical entries. The `historyBackfilled` flag means the backend completed its available full-commentary requests; it is not a guarantee that the upstream source has every ball ever played.

## Read APIs

- `GET /api/real-history/matches`
- `GET /api/real-history/:matchId/balls?innings=1&limit=500`
- `GET /api/real-history/:matchId/commentary?limit=200`
- `GET /api/real-history/:matchId/innings`

## Deployment

1. Back up MongoDB before deployment.
2. Merge/deploy this backend folder to the existing Render backend service.
3. Confirm `SCRAPER_URL` and `MONGO_URI` are configured.
4. Watch Render logs for `Real cricket persistence` and `Real cricket history` messages.
5. Verify the new collections appear after the first successful sync. Existing simulator collections are not deleted or modified.

## Notes

Delivery identity uses the scraper's `ball_number` when available, with a timestamp/over fallback. If the upstream source changes timestamps or ball numbering for a previously stored delivery, inspect the affected match before assuming perfect deduplication. This implementation stores scraper commentary text as delivered; it does not fabricate missing balls or infer official scorecard figures from commentary.
