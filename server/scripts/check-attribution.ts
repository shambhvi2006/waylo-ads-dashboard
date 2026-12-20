// Runs ONLY the dashboard's SELECT query on the real database, over a read-only
// connection, and prints counts per campaign (no emails, names or UPI references).
// Run: npm run check-attribution -- 2026-12-01 2026-12-20
import '../src/config.js'; // loads .env
import { getAttribution } from '../src/attribution.js';
import { parseDateRange } from '../src/dates.js';
import { getDb } from '../src/db.js';

const range = parseDateRange(process.argv[2], process.argv[3]);
if ('error' in range) {
  console.error(`Usage: npm run check-attribution -- YYYY-MM-DD YYYY-MM-DD (${range.error})`);
  process.exit(1);
}

try {
  const rows = await getAttribution(getDb(), range);
  console.log(`Signups ${range.from} to ${range.to} (India time):`);
  if (rows.length === 0) console.log('  (no signups in this range)');
  for (const r of rows) {
    console.log(`  ${r.campaignId ?? 'Not from ads'}: ${r.signups} signups, ${r.payingUsers} paying users`);
  }
  process.exit(0);
} catch (err) {
  console.error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
