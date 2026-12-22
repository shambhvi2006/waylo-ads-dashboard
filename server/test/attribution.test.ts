// Runs the real attribution SQL against PGlite: a real PostgreSQL that runs inside
// Node, in memory. Every row here is FAKE test data (example.test emails).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { getAttribution } from '../src/attribution.js';
import { createPool, queryReadOnly, type Queryable } from '../src/db.js';

let db: PGlite;

before(async () => {
  db = new PGlite();
  // The two existing Waylo tables (same columns as production)...
  await db.exec(`
    CREATE TABLE users (email TEXT PRIMARY KEY, name TEXT, plan TEXT, google_id TEXT,
      free_tasks_used INTEGER, paid_tasks_remaining INTEGER, created_at TIMESTAMPTZ, last_seen TIMESTAMPTZ);
    CREATE TABLE account_purchases (id SERIAL PRIMARY KEY, email TEXT, upi_ref TEXT,
      amount_inr INTEGER, tasks_granted INTEGER, created_at TIMESTAMPTZ);`);
  // ...plus the proposed new table, from the exact file we will ask to run in production.
  await db.exec(fs.readFileSync(new URL('../../db/001_signup_attribution.sql', import.meta.url), 'utf8'));

  await db.exec(`
    INSERT INTO users (email, name, created_at) VALUES
      ('fake-a@example.test', 'Fake A', '2026-12-05 10:00+05:30'),  -- campaign 111, paid TWICE
      ('fake-b@example.test', 'Fake B', '2026-12-06 10:00+05:30'),  -- campaign 111, never paid
      ('fake-c@example.test', 'Fake C', '2026-12-07 10:00+05:30'),  -- campaign 222, paid once
      ('fake-d@example.test', 'Fake D', '2026-12-08 10:00+05:30'),  -- no campaign, paid once
      ('fake-e@example.test', 'Fake E', '2026-12-09 10:00+05:30'),  -- utm_source=facebook: not a Google ad
      ('fake-f@example.test', 'Fake F', '2026-11-15 10:00+05:30'),  -- outside the date range
      ('fake-g@example.test', 'Fake G', '2026-12-21 01:00+05:30');  -- Dec 21 in India, but still Dec 20 in UTC
    INSERT INTO signup_attribution (email, utm_source, campaign_id) VALUES
      ('fake-a@example.test', 'google', '111'),
      ('fake-b@example.test', 'google', '111'),
      ('fake-c@example.test', 'google', '222'),
      ('fake-e@example.test', 'facebook', '999'),
      ('fake-f@example.test', 'google', '111'),
      ('fake-g@example.test', 'google', '222');
    INSERT INTO account_purchases (email, upi_ref, amount_inr, tasks_granted, created_at) VALUES
      ('fake-a@example.test', 'FAKE-UPI-1', 99, 10, '2026-12-05 11:00+05:30'),
      ('fake-a@example.test', 'FAKE-UPI-2', 99, 10, '2026-12-10 11:00+05:30'),
      ('fake-c@example.test', 'FAKE-UPI-3', 99, 10, '2026-12-07 11:00+05:30'),
      ('fake-d@example.test', 'FAKE-UPI-4', 99, 10, '2026-12-08 11:00+05:30');`);
});

after(() => db.close());

const sorted = <T extends { campaignId: string | null }>(rows: T[]) =>
  [...rows].sort((x, y) => String(x.campaignId).localeCompare(String(y.campaignId)));

test('counts signups and distinct paying users per campaign', async () => {
  const rows = await getAttribution(db as unknown as Queryable, { from: '2026-12-01', to: '2026-12-20' });
  assert.deepEqual(sorted(rows), [
    { campaignId: '111', signups: 2, payingUsers: 1 }, // A paid twice but counts once
    { campaignId: '222', signups: 1, payingUsers: 1 }, // C paid (G signed up Dec 21 India time)
    { campaignId: null, signups: 2, payingUsers: 1 }, // D (no campaign) and E (facebook) = "Not from ads"
  ]);
});

test('a user with two purchases is one paying user, not two', async () => {
  const rows = await getAttribution(db as unknown as Queryable, { from: '2026-12-05', to: '2026-12-05' });
  assert.deepEqual(rows, [{ campaignId: '111', signups: 1, payingUsers: 1 }]);
});

test('days are counted in India time, like Google Ads', async () => {
  // fake-g signed up at 01:00 on Dec 21 India time = 19:30 on Dec 20 UTC.
  // Google Ads (India account) would call that Dec 21, so we must too.
  const dec20 = await getAttribution(db as unknown as Queryable, { from: '2026-12-20', to: '2026-12-20' });
  assert.deepEqual(dec20, []);
  const dec21 = await getAttribution(db as unknown as Queryable, { from: '2026-12-21', to: '2026-12-21' });
  assert.deepEqual(dec21, [{ campaignId: '222', signups: 1, payingUsers: 0 }]);
});

test('the result contains counts only, no emails, names or UPI references', async () => {
  const rows = await getAttribution(db as unknown as Queryable, { from: '2026-12-01', to: '2026-12-31' });
  const text = JSON.stringify(rows);
  assert.doesNotMatch(text, /@|fake|UPI/i);
});

test('queries run in a READ ONLY transaction: writes are refused, reads work', async () => {
  // queryReadOnly is exactly what getDb() wraps around every query on the real server.
  const conn = db as unknown as Queryable;
  await assert.rejects(queryReadOnly(conn, 'DELETE FROM users'), /read-only transaction/);
  await assert.rejects(queryReadOnly(conn, 'DROP TABLE signup_attribution'), /read-only transaction/);
  const { rows } = await queryReadOnly<{ n: number }>(conn, 'SELECT count(*)::int AS n FROM users');
  assert.equal(rows[0].n, 7, 'nothing was deleted');
});

test('a dropped idle database connection does not crash the server', async () => {
  const pool = createPool('postgresql://fake:fake@localhost:1/fake'); // never actually connects
  // Without an 'error' listener, emit('error') throws, which is what killed the server.
  assert.doesNotThrow(() => pool.emit('error', new Error('read ETIMEDOUT'), {} as never));
  await pool.end();
});
