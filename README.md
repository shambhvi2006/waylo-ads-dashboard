# Waylo Ads Dashboard

Answers one question: **which ad campaign brought Waylo paying users, and what did each one cost?**

```
Google Ads API (v26) ──> Express API (TypeScript) ──> Angular dashboard
 campaigns, clicks, cost        ^
                                |  read-only
                     Waylo PostgreSQL
                     signups, payments, campaign id
```

- Ad spend per campaign comes live from the Google Ads API.
- Signups and paying users per campaign come from the Waylo database, joined by
  the campaign ID that Google puts in the ad's landing URL (`utm_campaign`).
- The API returns counts and totals only: never emails, names or UPI references.

## Project layout

```
server/   Express + TypeScript API, Google Ads client, scripts, tests
web/      Angular app (standalone components, strict mode)
db/       SQL for the one new table (signup_attribution)
EXPLAIN.md  how everything works, in plain English
```

The website side (saving which campaign a new user came from) lives in the
separate [`waylo-web`](https://github.com/waylo-1/waylo-web) repo ([pull request 3](https://github.com/waylo-1/waylo-web/pull/3)).

## Setup

Needs Node 24.15+ (Angular CLI 22 requirement).

1. **Google Cloud**: a project with the Google Ads API enabled, an OAuth consent
   screen (External, Testing, you as a test user), and a **Desktop app** OAuth client.
   No developer token is needed (they were retired in September 2026).
2. **Google Ads test accounts**: a test manager account and a test client account under it.
3. **Settings**: `cp .env.example .env` and fill in:

   | Key | What |
   |---|---|
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | the Desktop OAuth client |
   | `GOOGLE_REFRESH_TOKEN` | leave empty: step 4 fills it |
   | `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | test **manager** account ID |
   | `GOOGLE_ADS_CUSTOMER_ID` | test **client** account ID |
   | `DATABASE_URL` | Waylo PostgreSQL (ideally a read-only user) |
   | `PORT` | API port, default 4000 |

4. Install and sign in once:

```bash
cd server && npm install && npm run get-refresh-token
```

```bash
cd web && npm install
```

## Run

```bash
cd server && npm run check-account     # prints account name, ID, test_account = true
cd server && npm run seed-campaigns    # creates 2 PAUSED test campaigns (safe to re-run)
cd server && npm run dev               # API on http://localhost:4000
cd web && npx ng serve                 # dashboard on http://localhost:4200
```

API:

- `GET /api/health`: status and the *names* of missing settings
- `GET /api/campaigns?from=YYYY-MM-DD&to=YYYY-MM-DD`: Google Ads data only
- `GET /api/dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD`: Ads data + signups + paying users

## Database change

One new table, `signup_attribution`, in [db/001_signup_attribution.sql](db/001_signup_attribution.sql).
It has **not** been run on the real database. Run it only after review:

```bash
psql "$DATABASE_URL" -f db/001_signup_attribution.sql
```

The dashboard itself only ever reads: every query runs inside
`BEGIN TRANSACTION READ ONLY ... COMMIT`, so PostgreSQL rejects any write.

After the password change, run (with approval) the one-time table script, then
the read-only check:

```bash
cd server && npm run create-attribution-table
cd server && npm run check-attribution -- 2026-12-01 2026-12-20
```

## Tests

```bash
cd server && npm test        # 17 tests: logic, API (Google mocked), SQL on in-memory PostgreSQL
cd web && npx ng test --watch=false   # 6 page tests
```

## Limitations (honest)

- **Only tested against Google Ads test accounts, which do not serve ads.** Impressions,
  clicks and cost are always 0 there, so the spend side has never shown a real non-zero
  number. Cost conversion and merging are covered by unit tests with mocked Google responses.
- Campaigns are created **PAUSED** with no ad groups, keywords or ads. They exist only
  so the dashboard has something to list.
- The attribution SQL was tested on PGlite (real PostgreSQL in memory) with fake rows,
  not on Aurora. Run only the SELECT on the real database before trusting the numbers.
- Attribution is **first touch, same browser session**: if someone clicks an ad,
  leaves, and signs up days later from a bookmark, they count as "Not from ads".
- Users who existed before the `signup_attribution` table count as "Not from ads".
- "Paying users" = people who signed up in the date range and have paid at any time
  (a cohort view), not "payments made in the date range".
- Days are counted in India time (`Asia/Kolkata`), matching the Google Ads account.
- The refresh token may expire after ~7 days while the OAuth app is in "Testing" mode.
  If you see `invalid_grant`, run `npm run get-refresh-token` again.
- No login on the dashboard itself: run it locally only, do not deploy it as is.
