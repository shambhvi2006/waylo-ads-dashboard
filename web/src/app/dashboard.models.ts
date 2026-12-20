// The shape of GET /api/dashboard, matching server/src/dashboard.ts.
// `null` always means "unknown", and is shown as "-". It is never turned into 0.

export interface DashboardRow {
  campaignId: string;
  name: string;
  status: string;
  impressions: number;
  clicks: number;
  cost: number | null;
  signups: number | null;
  payingUsers: number | null;
  costPerPayingUser: number | null;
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
