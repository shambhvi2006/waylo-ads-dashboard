// One-time, APPROVED change to the Waylo database: create signup_attribution.
// Runs exactly db/001_signup_attribution.sql and nothing else, then confirms the table exists.
// This is the only script that writes to the database; the dashboard server is read-only.
// Run: npm run create-attribution-table
import fs from 'node:fs';
import pg from 'pg';
import '../src/config.js'; // loads .env

const url = process.env.DATABASE_URL;
if (!url?.trim()) {
  console.error('Missing settings in .env: DATABASE_URL');
  process.exit(1);
}

const sql = fs.readFileSync(new URL('../../db/001_signup_attribution.sql', import.meta.url), 'utf8');
// Guard: the file must contain one CREATE TABLE IF NOT EXISTS and no destructive statements.
const code = sql.replace(/--.*$/gm, '');
if (!/^\s*CREATE TABLE IF NOT EXISTS signup_attribution\b/i.test(code) || /\b(DROP|DELETE|UPDATE|ALTER|TRUNCATE|INSERT)\b/i.test(code)) {
  console.error('STOP: db/001_signup_attribution.sql is not the approved CREATE TABLE statement.');
  process.exit(2);
}

const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const client = new pg.Client({ connectionString: url, ssl: isLocal ? false : { rejectUnauthorized: false } });

try {
  await client.connect();
  await client.query(sql);
  const { rows } = await client.query<{ column_name: string; data_type: string }>(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_name = 'signup_attribution' ORDER BY ordinal_position`,
  );
  if (rows.length === 0) throw new Error('Table not found after CREATE.');
  console.log('signup_attribution exists with columns:');
  for (const r of rows) console.log(`  ${r.column_name}  ${r.data_type}`);
} catch (err) {
  console.error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
