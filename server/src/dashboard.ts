// Joins the two halves of the answer:
//   Google Ads  -> what each campaign cost
//   Waylo DB    -> how many signups and paying users each campaign brought
// The common key is the campaign ID (Google puts it in the ad's URL as utm_campaign).
import type { AttributionRow } from './attribution.js';
import type { CampaignReport } from './campaigns.js';

export interface DashboardRow {
  campaignId: string;
  name: string;
  status: string;
  impressions: number;
  clicks: number;
  cost: number | null; // null = this campaign is not in the Ads account, so cost is unknown
  signups: number | null; // null = database unavailable
  payingUsers: number | null;
  costPerPayingUser: number | null; // null = cannot be worked out (0 payers, or unknown)
}

export interface Dashboard {
  from: string;
  to: string;
  currency: string;
  testAccount: boolean;
  rows: DashboardRow[];
  notFromAds: { signups: number; payingUsers: number } | null;
  totals: { spend: number; signups: number | null; payingUsers: number | null; costPerPayingUser: number | null };
  attributionError: string | null;
}

/** spend / paying users, or null when there are no paying users (dividing by 0 means nothing). */
export function costPerPayingUser(spend: number | null, payingUsers: number | null): number | null {
  if (spend === null || payingUsers === null || payingUsers === 0) return null;
  return Math.round((spend / payingUsers) * 100) / 100;
}

/**
 * Merge Ads data with signup data.
 * attribution = null means the database could not be read: counts become null (shown as "-"),
 * never zero, because zero would be a claim we cannot back up.
 */
export function buildDashboard(
  range: { from: string; to: string },
  ads: CampaignReport,
  attribution: AttributionRow[] | null,
  attributionError: string | null = null,
): Dashboard {
  const byCampaign = new Map((attribution ?? []).filter((a) => a.campaignId).map((a) => [a.campaignId!, a]));

  const rows: DashboardRow[] = ads.campaigns.map((c) => {
    const a = byCampaign.get(c.campaignId);
    byCampaign.delete(c.campaignId);
    const signups = attribution ? (a?.signups ?? 0) : null;
    const payingUsers = attribution ? (a?.payingUsers ?? 0) : null;
    return { ...c, signups, payingUsers, costPerPayingUser: costPerPayingUser(c.cost, payingUsers) };
  });

  // Signups tagged with a campaign ID that is not in this Ads account (e.g. a removed campaign,
  // or someone typing the URL by hand). Show them honestly, with unknown cost.
  for (const a of byCampaign.values()) {
    rows.push({
      campaignId: a.campaignId!,
      name: `Unknown campaign ${a.campaignId}`,
      status: 'NOT_IN_ACCOUNT',
      impressions: 0,
      clicks: 0,
      cost: null,
      signups: a.signups,
      payingUsers: a.payingUsers,
      costPerPayingUser: null,
    });
  }

  const none = attribution?.find((a) => a.campaignId === null);
  const notFromAds = attribution ? { signups: none?.signups ?? 0, payingUsers: none?.payingUsers ?? 0 } : null;

  const spend = Math.round(ads.campaigns.reduce((sum, c) => sum + c.cost, 0) * 100) / 100;
  const adSignups = attribution ? rows.reduce((sum, r) => sum + (r.signups ?? 0), 0) : null;
  const adPayers = attribution ? rows.reduce((sum, r) => sum + (r.payingUsers ?? 0), 0) : null;

  return {
    from: range.from,
    to: range.to,
    currency: ads.currency,
    testAccount: ads.testAccount,
    rows,
    notFromAds,
    // Totals cover ad-driven users only, so "cost per paying user" compares like with like.
    totals: { spend, signups: adSignups, payingUsers: adPayers, costPerPayingUser: costPerPayingUser(spend, adPayers) },
    attributionError,
  };
}
