# How the Waylo Ads Dashboard works

Written in simple English, so you can explain any part of it in an interview.

## 1. The big picture

```
 Someone clicks a Google ad
            │  Google adds ?utm_source=google&utm_campaign=<campaign id> to the link
            ▼
 waylo-web (Next.js)  ── remembers the campaign id for the session
            │  user signs in with Google
            ▼
 /api/auth saves:  users (already existed)  +  signup_attribution (new: email → campaign id)
            │  later the user pays
            ▼
 account_purchases (already existed)

 ─────────────────────────── the dashboard ───────────────────────────

 Angular page ──HTTP──> Express API ──> Google Ads API   (cost per campaign)
                                    └─> Waylo PostgreSQL (signups, payers per campaign)
                        joins both on campaign id, sends back numbers only
```

## 2. Every file

### server/ (Node.js + Express + TypeScript)

| File | What it does |
|---|---|
| `src/config.ts` | Loads `.env`, lists the required settings, reports the **names** of missing ones (never values). |
| `src/index.ts` | Entry point: warns about missing settings, starts the server. |
| `src/app.ts` | Builds the Express app and its three routes. Takes its data sources as a parameter so tests can pass fakes. |
| `src/googleAds.ts` | The Google Ads client: gets access tokens, sends requests with a timeout, retries at most 3 times, turns errors into readable messages with Google's request ID. `mutate()` refuses to write unless the account is a test account. |
| `src/dates.ts` | Strict `YYYY-MM-DD` checking before dates go anywhere near a query. |
| `src/campaigns.ts` | Two GAQL queries (campaign list + metrics) merged so campaigns with no activity still show, with zeros. Converts `cost_micros`. |
| `src/db.ts` | The PostgreSQL connection. Every query runs in a `READ ONLY` transaction, so the database refuses writes. A dropped idle connection is logged instead of crashing the server. |
| `src/attribution.ts` | The one SELECT query: signups and distinct paying users per campaign. |
| `src/dashboard.ts` | Joins Google data with database data; cost per paying user; "Not from ads". |
| `scripts/get-refresh-token.ts` | One-time Google sign-in that saves a refresh token into `.env`. |
| `scripts/check-account.ts` | Prints the account's name, ID and `test_account`. |
| `scripts/seed-test-campaigns.ts` | Creates 2 PAUSED Search campaigns, each with its own budget. Safe to run twice. |
| `scripts/create-attribution-table.ts` | The one approved database change: runs `db/001_signup_attribution.sql`, refuses if that file contains anything destructive. |
| `scripts/check-attribution.ts` | Runs only the dashboard's SELECT on the real database and prints counts. |
| `test/logic.test.ts` | Pure function tests: cost conversion, dates, cost per payer, merging. |
| `test/api.test.ts` | Calls the real HTTP routes with Google mocked: errors, headers, the test-account guard. |
| `test/attribution.test.ts` | Runs the real SQL on PGlite (PostgreSQL in memory) with fake rows. |

### web/ (Angular)

| File | What it does |
|---|---|
| `src/main.ts` | Starts Angular with the root component and app config. |
| `src/app/app.config.ts` | App-wide providers. `provideHttpClient()` makes `HttpClient` injectable. |
| `src/app/app.ts` | Root component: just shows the dashboard page. |
| `src/app/dashboard.models.ts` | TypeScript types for the API's JSON. |
| `src/app/campaign.service.ts` | The only place that makes HTTP calls. Turns HTTP errors into one readable message. |
| `src/app/dashboard/dashboard.ts` | Page logic: the form, signals for state, sorting, chart sizes. |
| `src/app/dashboard/dashboard.html` | Page template: form, cards, table, chart, loading/empty/error states. |
| `src/app/dashboard/dashboard.css` | Page styles, including the mobile layout. |
| `src/app/dashboard/dashboard.spec.ts` | Page tests with a fake HTTP backend. |
| `proxy.conf.json` | In development, sends `/api/...` from port 4200 to the server on 4000. |

### waylo-web (branch `ads-attribution`)

| File | What changed |
|---|---|
| `src/lib/utm.ts` | Reads `utm_source` / `utm_campaign`, accepts digits-only IDs, stores them in `sessionStorage`. |
| `src/components/UtmCapture.tsx` | Invisible component in the layout that calls `captureUtm()` on page load. |
| `src/app/layout.tsx` | Adds `<UtmCapture />`. |
| `src/app/page.tsx` | Sends the stored campaign with the existing `/api/auth` sign-in request. |
| `src/app/api/auth/route.ts` | For **new** users only, inserts one `signup_attribution` row. Failures are caught, so sign-in still works. |

## 3. The OAuth flow (how we get permission)

OAuth lets a program act for you without ever seeing your password.

```
 get-refresh-token.ts                  Google
 ─────────────────────                 ──────
 1. start server on 127.0.0.1:<port>
 2. open browser ─────────────────────> sign-in page (scope: adwords, state=random)
                                         you sign in and click Allow
 3. <── redirect to 127.0.0.1/?code=...&state=...
 4. check state matches (stops forged redirects)
 5. POST code + PKCE verifier ────────> token endpoint
 6. <── access_token (1 hour) + refresh_token (long-lived)
 7. save refresh_token into .env (never printed)

 Every time the server runs:
 refresh_token ──> token endpoint ──> new access_token (cached ~1 hour)
 access_token  ──> "Authorization: Bearer ..." on each Google Ads request
```

- **Scope** `https://www.googleapis.com/auth/adwords`: what we ask permission for.
- **Desktop client + 127.0.0.1 redirect**: the standard way for a local program.
- **state**: a random value; if it comes back different, someone else started the redirect.
- **PKCE**: a secret made per sign-in, so a stolen `code` is useless to anyone else.
- **login-customer-id header**: says "I am acting through this manager account".
- **No developer token**: retired in September 2026. Access now comes from the Google Cloud project.

## 4. GAQL (Google Ads Query Language)

It looks like SQL but only reads, and only from Google Ads.

```sql
SELECT campaign.id, metrics.clicks, metrics.cost_micros
FROM campaign
WHERE segments.date BETWEEN '2026-12-01' AND '2026-12-20'
```

We send it with `POST /v26/customers/{id}/googleAds:searchStream`. The answer is a
JSON **array of batches**, each with `results`. We flatten them into one list.

**Gotcha:** when you filter by `segments.date`, Google leaves out campaigns with no
activity. So we run a second query without dates to list *all* campaigns, then give
the missing ones zeros. Those zeros are real: Google reported nothing for them.

**Injection:** the dates are pasted into the query text, so they are checked against
`^\d{4}-\d{2}-\d{2}$` *and* must be a real date first. `2026-12-01' OR '1'='1` is rejected.

## 5. cost_micros

Google sends money as whole numbers of **micros**: 1 rupee = 1,000,000 micros.
This avoids rounding errors from decimals like 0.1 + 0.2. So `₹2.50` arrives as
`"2500000"` (a string, because it is a 64-bit number and JSON numbers can lose
precision). We do `Number(micros) / 1_000_000`.

## 6. Why retries are limited

```
 attempt 1 ──503──> wait ~1s ──> attempt 2 ──503──> wait ~2s ──> attempt 3 ──503──> wait ~4s ──> attempt 4 ──> give up, show error
```

- **Only 429 (too many requests) and 5xx (Google's side broke)** are retried, because
  those can fix themselves.
- **400 / 403 are not retried**: a bad query or missing permission will fail the same way every time.
- **At most 3 retries**, with growing waits plus a bit of randomness ("jitter"), so we
  don't hammer Google, waste our daily quota (15,000 operations on test access), or keep
  the user waiting forever.
- Every request also has a **15 second timeout**.

## 7. How a click becomes a paying user

```
 1. Campaign 1234 has finalUrlSuffix "utm_source=google&utm_campaign={campaignid}"
 2. Click → waylo.app/?utm_source=google&utm_campaign=1234
 3. UtmCapture saves {utmSource:"google", campaignId:"1234"} in sessionStorage
 4. User signs in → /api/auth gets email + campaignId
 5. New user? INSERT INTO signup_attribution ... ON CONFLICT DO NOTHING (first campaign wins)
 6. User pays → row in account_purchases
 7. Dashboard SELECT:
      users LEFT JOIN signup_attribution LEFT JOIN account_purchases
      COUNT(DISTINCT email)  → signups      (a user with 3 purchases is still 1)
      COUNT(DISTINCT p.email)→ paying users
      grouped by campaign id (no campaign → "Not from ads")
 8. Cost per paying user = spend / paying users, "-" if paying users is 0
```

## 8. Angular, compared with React

| Idea | Angular | React |
|---|---|---|
| Component | A class with `@Component` + an HTML template | A function returning JSX |
| State | **Signals**: `signal(0)`, read with `count()`, change with `.set()` | `useState` |
| Derived state | `computed(() => ...)`, updates by itself | `useMemo` |
| Shared logic / API calls | **Services**, given to components by dependency injection | Custom hooks, context |
| Forms | **Reactive forms**: `FormGroup` and validators in TypeScript | Controlled inputs, or libraries like react-hook-form |
| Async data | **Observables** (RxJS) | Promises, `useEffect` |
| Template syntax | `@if`, `@for`, `{{ value }}`, `(click)`, `[disabled]` | `{cond && ...}`, `.map()`, `onClick` |

**Dependency injection (DI):** a component doesn't create its own `CampaignService`.
It asks for one with `inject(CampaignService)`, and Angular hands over the shared instance.
In tests we swap the real HTTP backend for a fake one without touching the component.

```
 DashboardPage ──inject──> CampaignService ──inject──> HttpClient ──> /api/dashboard
```

**Observables vs Promises:** a Promise runs immediately and gives one value. An Observable
is lazy: nothing happens until you `subscribe()`. It can give many values and can be
cancelled, and operators like `catchError` transform it. `HttpClient` returns Observables.

## 9. 15 likely interview questions

1. **What does this project do?** It shows, per Google Ads campaign, what was spent and how many signups and paying users it brought, so you can see cost per paying user.
2. **How do you link a click to a payment?** Google adds the campaign ID to the landing URL. The website stores it for the session, sends it with sign-in, and saves email → campaign for new users. The dashboard joins that with purchases by email.
3. **Why is `cost_micros` divided by 1,000,000?** Google stores money as integer micros to avoid decimal rounding errors. 1,000,000 micros = 1 unit of currency.
4. **How do you stop SQL/GAQL injection?** SQL uses `$1, $2` parameters. GAQL can't take parameters, so dates must match a strict `YYYY-MM-DD` pattern and be a real date before they're used.
5. **Why don't you count purchases directly?** A user with two purchases would be counted twice. `COUNT(DISTINCT email)` counts people, not rows.
6. **What if paying users is 0?** Cost per paying user is undefined (divide by zero), so we return `null` and show "-".
7. **What happens when Google fails?** No fake numbers: the API returns 502 with Google's message and request ID, and the page shows it with a Try again button.
8. **And when the database fails?** Spend still shows, but signups become "-" (unknown), not 0, with a warning.
9. **Why only retry 429 and 5xx?** Those are temporary. 4xx errors are our mistake and will fail again. Retries are capped at 3 with exponential backoff and jitter to protect the quota.
10. **How do you make sure you never write to the real database?** Only SELECT queries, and each one runs inside `BEGIN TRANSACTION READ ONLY`, so PostgreSQL itself rejects writes. I first tried a connection setting (`default_transaction_read_only=on`), but testing against a local server showed it can be silently ignored, so I switched to the transaction. A test proves writes are refused.
11. **How do you make sure you never touch a real ad account?** Every write first queries `customer.test_account` and refuses if it isn't true. Campaigns are created PAUSED.
12. **What is a refresh token vs an access token?** The access token goes on each request and expires in about an hour. The refresh token is long-lived and only used to get new access tokens.
13. **What is dependency injection in Angular?** Classes ask for what they need with `inject()`, and Angular supplies it. This keeps components simple and lets tests swap in fakes.
14. **Signals vs RxJS?** Signals hold current state and update the template automatically. Observables model things over time, like HTTP requests. We use an Observable for the request and signals for what the page shows.
15. **What would you improve?** Verify the Google ID token on the server in `/api/auth` (it currently trusts the email from the browser), add login to the dashboard, keep attribution beyond one session (a first-party cookie), and test against an account that serves real ads.
