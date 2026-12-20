// Pure logic: no network, no database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeCampaignRows, microsToAmount } from '../src/campaigns.js';
import { buildDashboard, costPerPayingUser } from '../src/dashboard.js';
import { isValidDate, parseDateRange } from '../src/dates.js';

test('cost conversion: micros to currency', () => {
  assert.equal(microsToAmount('1500000'), 1.5); // Google sends int64 as a string
  assert.equal(microsToAmount(250_000_000), 250);
  assert.equal(microsToAmount(undefined), 0); // field left out by Google = 0
});

test('date validation accepts only real YYYY-MM-DD dates', () => {
  assert.equal(isValidDate('2026-12-20'), true);
  assert.equal(isValidDate('2028-02-29'), true); // leap year
  for (const bad of ['2026-02-30', '2026-13-01', '2026-2-1', '20261220', 'today', '', "2026-12-01' OR '1'='1", 20261220]) {
    assert.equal(isValidDate(bad), false, `should reject ${String(bad)}`);
  }
});

test('date range: order and length are checked', () => {
  assert.deepEqual(parseDateRange('2026-12-01', '2026-12-20'), { from: '2026-12-01', to: '2026-12-20' });
  assert.ok('error' in parseDateRange('2026-12-20', '2026-12-01'));
  assert.ok('error' in parseDateRange('2024-01-01', '2026-01-01')); // over 366 days
  assert.ok('error' in parseDateRange(undefined, '2026-12-01'));
  assert.ok('error' in parseDateRange(['2026-12-01'], '2026-12-01')); // ?from=a&from=b gives an array
});

test('cost per paying user is null (shown as "-") when there are no paying users', () => {
  assert.equal(costPerPayingUser(500, 0), null);
  assert.equal(costPerPayingUser(500, null), null);
  assert.equal(costPerPayingUser(0, 0), null);
  assert.equal(costPerPayingUser(500, 3), 166.67);
});

test('campaigns with no metrics still appear, with zeros', () => {
  const merged = mergeCampaignRows(
    [{ campaign: { id: '1', name: 'A', status: 'PAUSED' } }, { campaign: { id: '2', name: 'B', status: 'PAUSED' } }],
    [{ campaign: { id: '2' }, metrics: { impressions: '10', clicks: '3', costMicros: '4500000' } }],
  );
  assert.deepEqual(merged, [
    { campaignId: '1', name: 'A', status: 'PAUSED', impressions: 0, clicks: 0, cost: 0 },
    { campaignId: '2', name: 'B', status: 'PAUSED', impressions: 10, clicks: 3, cost: 4.5 },
  ]);
});

const ads = {
  currency: 'INR',
  testAccount: true,
  campaigns: [
    { campaignId: '111', name: 'Parents', status: 'PAUSED', impressions: 0, clicks: 0, cost: 300 },
    { campaignId: '222', name: 'Hindi', status: 'PAUSED', impressions: 0, clicks: 0, cost: 0 },
  ],
};
const range = { from: '2026-12-01', to: '2026-12-20' };

test('merging ad data with signup data', () => {
  const d = buildDashboard(range, ads, [
    { campaignId: '111', signups: 5, payingUsers: 2 },
    { campaignId: '333', signups: 1, payingUsers: 1 }, // not in this Ads account
    { campaignId: null, signups: 7, payingUsers: 3 },
  ]);
  assert.deepEqual(
    d.rows.map((r) => [r.campaignId, r.cost, r.signups, r.payingUsers, r.costPerPayingUser]),
    [
      ['111', 300, 5, 2, 150],
      ['222', 0, 0, 0, null], // in Ads, nobody signed up: real zeros, "-" per payer
      ['333', null, 1, 1, null], // cost unknown, not invented
    ],
  );
  assert.deepEqual(d.notFromAds, { signups: 7, payingUsers: 3 });
  assert.deepEqual(d.totals, { spend: 300, signups: 6, payingUsers: 3, costPerPayingUser: 100 });
  assert.equal(d.attributionError, null);
});

test('when the database fails, counts are unknown (null), never zero', () => {
  const d = buildDashboard(range, ads, null, 'Signup data unavailable: timeout');
  assert.ok(d.rows.every((r) => r.signups === null && r.payingUsers === null && r.costPerPayingUser === null));
  assert.equal(d.notFromAds, null);
  assert.deepEqual(d.totals, { spend: 300, signups: null, payingUsers: null, costPerPayingUser: null });
  assert.equal(d.attributionError, 'Signup data unavailable: timeout');
});
