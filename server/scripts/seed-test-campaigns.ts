// Creates 2 PAUSED Search campaigns, each with its own daily budget, in the TEST account.
// Safe to run twice: anything that already exists (matched by name) is skipped.
// Run: npm run seed-campaigns
//
// For each campaign:
//   budget   (campaignBudgets:mutate) -> resource name like customers/123/campaignBudgets/456
//   campaign (campaigns:mutate)       -> points at that budget
//
// Every write goes through mutate(), which refuses unless customer.test_account is true.
import '../src/config.js'; // loads .env
import { customerId, isTestAccount, mutate, searchStream } from '../src/googleAds.js';

const CAMPAIGNS = [
  { name: 'Waylo Test - Parents Search', dailyBudgetRupees: 100 },
  { name: 'Waylo Test - Hindi Guide Search', dailyBudgetRupees: 150 },
];

// {campaignid} is a Google "ValueTrack" placeholder: Google swaps in the real campaign ID
// when someone clicks. waylo-web reads utm_campaign from the landing URL.
const FINAL_URL_SUFFIX = 'utm_source=google&utm_campaign={campaignid}';

/** GAQL string literal: wrap in single quotes and escape any quote inside. */
const gaqlString = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

async function findBudget(name: string): Promise<string | undefined> {
  const rows = await searchStream<{ campaignBudget: { resourceName: string } }>(
    `SELECT campaign_budget.resource_name FROM campaign_budget WHERE campaign_budget.name = ${gaqlString(name)}`,
  );
  return rows[0]?.campaignBudget.resourceName;
}

async function findCampaign(name: string): Promise<{ id: string; status: string } | undefined> {
  const rows = await searchStream<{ campaign: { id: string; status: string } }>(
    `SELECT campaign.id, campaign.status FROM campaign
     WHERE campaign.name = ${gaqlString(name)} AND campaign.status != 'REMOVED'`,
  );
  return rows[0]?.campaign;
}

async function main() {
  // Check before doing anything (mutate() checks again before every write).
  if (!(await isTestAccount())) {
    console.error(`STOP: account ${customerId()} is not a Google Ads test account. Nothing was created.`);
    process.exit(2);
  }
  console.log(`Test account ${customerId()} confirmed (test_account = true).`);

  for (const { name, dailyBudgetRupees } of CAMPAIGNS) {
    const existing = await findCampaign(name);
    if (existing) {
      console.log(`Skip: "${name}" already exists (id ${existing.id}, ${existing.status}).`);
      continue;
    }

    // 1. Budget (reuse if a previous run created it but then failed on the campaign)
    const budgetName = `${name} budget`;
    let budget = await findBudget(budgetName);
    if (!budget) {
      const [created] = await mutate('campaignBudgets', [
        {
          create: {
            name: budgetName,
            amountMicros: String(dailyBudgetRupees * 1_000_000), // daily amount, in micros
            deliveryMethod: 'STANDARD',
            explicitlyShared: false, // this budget belongs to one campaign only
          },
        },
      ]);
      budget = created.resourceName;
      console.log(`Created budget ${budget} (₹${dailyBudgetRupees}/day).`);
    }

    // 2. Campaign, PAUSED so it can never spend
    const [campaign] = await mutate('campaigns', [
      {
        create: {
          name,
          status: 'PAUSED',
          advertisingChannelType: 'SEARCH',
          campaignBudget: budget,
          manualCpc: {}, // bidding strategy: manual cost-per-click (simplest)
          networkSettings: {
            targetGoogleSearch: true,
            targetSearchNetwork: false,
            targetContentNetwork: false,
            targetPartnerSearchNetwork: false,
          },
          // Required since the EU political ads rules: we declare these are NOT political ads.
          containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING',
          finalUrlSuffix: FINAL_URL_SUFFIX,
        },
      },
    ]);
    console.log(`Created PAUSED campaign "${name}": ${campaign.resourceName}`);
  }
}

main().catch((err: unknown) => {
  console.error(`Failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
