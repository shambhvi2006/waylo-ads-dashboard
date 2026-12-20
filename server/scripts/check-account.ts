// Phase 1 check: ask the live Google Ads API about our account.
// Prints the account's name, ID, currency and test_account flag.
// Exits with an error if the account is NOT a test account.
// Run: npm run check-account
import '../src/config.js'; // loads .env
import { GoogleAdsError, searchStream } from '../src/googleAds.js';

interface CustomerRow {
  customer: { id: string; descriptiveName?: string; currencyCode?: string; testAccount?: boolean };
}

const QUERY = `
  SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.test_account
  FROM customer
  LIMIT 1`;

try {
  const rows = await searchStream<CustomerRow>(QUERY);
  const customer = rows[0]?.customer;
  if (!customer) throw new Error('Google returned no customer row.');

  // REST/JSON leaves out fields that are false, so a missing testAccount means false.
  const isTest = customer.testAccount === true;
  console.log(`Account name:  ${customer.descriptiveName ?? '(no name)'}`);
  console.log(`Account ID:    ${customer.id}`);
  console.log(`Currency:      ${customer.currencyCode ?? '(unknown)'}`);
  console.log(`test_account = ${isTest}`);

  if (!isTest) {
    console.error('STOP: this is not a test account. Use a test account ID in .env.');
    process.exit(2);
  }
} catch (err) {
  const message = err instanceof GoogleAdsError || err instanceof Error ? err.message : String(err);
  console.error(`Failed: ${message}`);
  process.exit(1);
}
