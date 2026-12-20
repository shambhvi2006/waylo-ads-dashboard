// Campaign spend report from Google Ads.
//
// Why two queries? If a GAQL query filters on segments.date, Google only returns
// campaigns that HAD activity in that range. A paused campaign with no clicks
// would vanish. So:
//   1. list every campaign (no dates)         -> id, name, status
//   2. get metrics for the date range         -> impressions, clicks, cost
//   3. merge: a campaign with no metrics row gets zeros (real zeros, not made up:
//      Google reported nothing for it).
import type { DateRange } from './dates.js';
import { searchStream } from './googleAds.js';

export interface CampaignStats {
  campaignId: string;
  name: string;
  status: string;
  impressions: number;
  clicks: number;
  cost: number; // in the account currency, e.g. rupees
}

export interface CampaignReport {
  currency: string;
  testAccount: boolean;
  campaigns: CampaignStats[];
}

// Shapes of the JSON rows Google returns. Google sends 64-bit numbers as strings
// ("costMicros": "1500000") and leaves out fields that are zero or false.
interface CustomerRow {
  customer: { currencyCode?: string; testAccount?: boolean };
}
interface CampaignRow {
  campaign: { id: string; name?: string; status?: string };
}
interface MetricsRow {
  campaign: { id: string };
  metrics?: { impressions?: string; clicks?: string; costMicros?: string };
}

/** Google gives money in micros: 1,000,000 micros = 1 unit of currency. */
export function microsToAmount(micros: string | number | undefined): number {
  return Number(micros ?? 0) / 1_000_000;
}

/** Combine the campaign list with the metrics rows. Campaigns without metrics get zeros. */
export function mergeCampaignRows(campaignRows: CampaignRow[], metricRows: MetricsRow[]): CampaignStats[] {
  const metricsById = new Map(metricRows.map((row) => [row.campaign.id, row.metrics ?? {}]));
  return campaignRows.map(({ campaign }) => {
    const m = metricsById.get(campaign.id) ?? {};
    return {
      campaignId: campaign.id,
      name: campaign.name ?? '(no name)',
      status: campaign.status ?? 'UNKNOWN',
      impressions: Number(m.impressions ?? 0),
      clicks: Number(m.clicks ?? 0),
      cost: microsToAmount(m.costMicros),
    };
  });
}

type Search = <Row>(query: string) => Promise<Row[]>;

/** Fetch the report from Google. `search` can be swapped out in tests. */
export async function getCampaignReport(range: DateRange, search: Search = searchStream): Promise<CampaignReport> {
  // range.from / range.to were validated as strict YYYY-MM-DD before reaching here.
  const [customerRows, campaignRows, metricRows] = await Promise.all([
    search<CustomerRow>('SELECT customer.currency_code, customer.test_account FROM customer LIMIT 1'),
    search<CampaignRow>(
      `SELECT campaign.id, campaign.name, campaign.status FROM campaign
       WHERE campaign.status != 'REMOVED' ORDER BY campaign.id`,
    ),
    search<MetricsRow>(
      `SELECT campaign.id, metrics.impressions, metrics.clicks, metrics.cost_micros FROM campaign
       WHERE segments.date BETWEEN '${range.from}' AND '${range.to}'`,
    ),
  ]);

  return {
    currency: customerRows[0]?.customer.currencyCode ?? 'UNKNOWN',
    testAccount: customerRows[0]?.customer.testAccount === true,
    campaigns: mergeCampaignRows(campaignRows, metricRows),
  };
}
