// The HTTP API, end to end inside one process. Google is MOCKED here (tests only):
// globalThis.fetch is replaced so no request leaves the machine.
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, test } from 'node:test';
import { createApp, type DataSources } from '../src/app.js';
import { getCampaignReport } from '../src/campaigns.js';
import { resetTokenCache } from '../src/googleAds.js';

const FAKE_ENV = {
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-secret',
  GOOGLE_REFRESH_TOKEN: 'test-refresh',
  GOOGLE_ADS_LOGIN_CUSTOMER_ID: '111-111-1111',
  GOOGLE_ADS_CUSTOMER_ID: '2222222222',
};
Object.assign(process.env, FAKE_ENV);

const realFetch = globalThis.fetch;
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

/** Fake Google: token endpoint always works; Ads endpoint answers with `adsReply`. */
function mockGoogle(adsReply: (url: string, body: { query?: string }) => Response) {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('oauth2')) return json(200, { access_token: 'fake-token', expires_in: 3600 });
    calls.push(url);
    return adsReply(url, JSON.parse(String(init?.body ?? '{}')));
  }) as typeof fetch;
  return calls;
}

afterEach(() => {
  resetTokenCache();
});

// Server whose `ads` source is the real Google client (with mocked fetch) and whose
// database source is a fake.
let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
const sources: DataSources = {
  ads: (range) => getCampaignReport(range),
  attribution: async () => [{ campaignId: '101', signups: 4, payingUsers: 2 }],
};
before(async () => {
  server = createApp(sources).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  globalThis.fetch = realFetch;
});

/** Call our own API with the REAL fetch (the mocked one only fakes Google). */
const get = (path: string) => realFetch(`${base}${path}`);

test('dashboard: Google data and signup data merged into one response', async () => {
  mockGoogle((_url, { query = '' }) => {
    if (query.includes('FROM customer')) return json(200, [{ results: [{ customer: { currencyCode: 'INR', testAccount: true } }] }]);
    if (query.includes('metrics.')) return json(200, [{ results: [{ campaign: { id: '101' }, metrics: { costMicros: '250000000', clicks: '5' } }] }]);
    return json(200, [{ results: [{ campaign: { id: '101', name: 'Parents', status: 'PAUSED' } }, { campaign: { id: '102', name: 'Hindi', status: 'PAUSED' } }] }]);
  });
  const res = await get('/api/dashboard?from=2026-12-01&to=2026-12-20');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.currency, 'INR');
  assert.equal(body.testAccount, true);
  assert.deepEqual(body.rows[0], {
    campaignId: '101', name: 'Parents', status: 'PAUSED', impressions: 0, clicks: 5, cost: 250, signups: 4, payingUsers: 2, costPerPayingUser: 125,
  });
  assert.equal(body.rows[1].cost, 0); // no metrics row from Google -> zero, still listed
});

test('a Google API error reaches the caller with its message and request ID', async () => {
  const calls = mockGoogle(() =>
    json(403, {
      error: {
        code: 403,
        status: 'PERMISSION_DENIED',
        message: 'The caller does not have permission',
        details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure', errors: [{ message: "User doesn't have permission to access customer." }], requestId: 'REQ-abc123' }],
      },
    }),
  );
  const res = await get('/api/campaigns?from=2026-12-01&to=2026-12-20');
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.match(body.error, /PERMISSION_DENIED: User doesn't have permission/);
  assert.match(body.error, /REQ-abc123/);
  assert.equal(calls.length, 3, '403 is not retried (3 parallel queries, 1 call each)');
  assert.doesNotMatch(JSON.stringify(body), /test-secret|test-refresh|fake-token/, 'no secrets in errors');
});

test('bad dates are rejected before anything is sent to Google', async () => {
  const calls = mockGoogle(() => json(200, []));
  const res = await get(`/api/campaigns?from=${encodeURIComponent("2026-12-01' OR '1'='1")}&to=2026-12-20`);
  assert.equal(res.status, 400);
  assert.equal(calls.length, 0);
});

test('requests send login-customer-id and no developer-token', async () => {
  let headers: Headers | undefined;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('oauth2')) return json(200, { access_token: 'fake-token', expires_in: 3600 });
    headers = new Headers(init?.headers);
    return json(200, []);
  }) as typeof fetch;
  await getCampaignReport({ from: '2026-12-01', to: '2026-12-01' });
  assert.equal(headers?.get('login-customer-id'), '1111111111');
  assert.equal(headers?.get('authorization'), 'Bearer fake-token');
  assert.equal(headers?.has('developer-token'), false);
});

test('writes are refused when the account is not a test account', async () => {
  const { mutate } = await import('../src/googleAds.js');
  const calls = mockGoogle((url) =>
    url.endsWith(':mutate')
      ? json(200, { results: [{ resourceName: 'customers/2222222222/campaigns/1' }] })
      : json(200, [{ results: [{ customer: {} }] }]), // testAccount left out = false (production)
  );
  await assert.rejects(mutate('campaigns', [{ create: { name: 'x' } }]), /not a Google Ads test account/);
  assert.equal(calls.filter((u) => u.endsWith(':mutate')).length, 0, 'no write was sent');
});
