// Signups and paying users per campaign, from the Waylo database.
// SELECT only, with $1/$2 parameters (never string-joined), and counts only:
// no emails, names or UPI references ever leave this file.
//
//   users ──(LEFT JOIN on email)── signup_attribution   which campaign brought them (if any)
//     └───(LEFT JOIN on email)── account_purchases      0, 1 or many purchases
//
// A user with 3 purchases appears in 3 joined rows, so we count DISTINCT emails:
// they are 1 signup and 1 paying user, not 3.
import type { DateRange } from './dates.js';
import type { Queryable } from './db.js';

// Google Ads reports days in the account's time zone (India). Count signups by the
// same calendar day so "Dec 20" means the same thing on both sides.
export const ACCOUNT_TIME_ZONE = 'Asia/Kolkata';

export interface AttributionRow {
  campaignId: string | null; // null = not from a Google ad
  signups: number;
  payingUsers: number;
}

export const ATTRIBUTION_SQL = `
  SELECT
    CASE WHEN sa.utm_source = 'google' THEN sa.campaign_id END AS campaign_id,
    COUNT(DISTINCT u.email) AS signups,
    COUNT(DISTINCT p.email) AS paying_users
  FROM users u
  LEFT JOIN signup_attribution sa ON sa.email = u.email
  LEFT JOIN account_purchases p ON p.email = u.email
  WHERE (u.created_at AT TIME ZONE $3)::date BETWEEN $1::date AND $2::date
  GROUP BY 1`;

/**
 * Users who signed up between from and to (inclusive), grouped by campaign.
 * "Paying users" = how many of those signups have made at least one purchase (at any time).
 */
export async function getAttribution(db: Queryable, range: DateRange): Promise<AttributionRow[]> {
  const { rows } = await db.query<{ campaign_id: string | null; signups: string; paying_users: string }>(
    ATTRIBUTION_SQL,
    [range.from, range.to, ACCOUNT_TIME_ZONE],
  );
  // COUNT() comes back as a string from the pg driver (it is a 64-bit number), so convert.
  return rows.map((r) => ({
    campaignId: r.campaign_id,
    signups: Number(r.signups),
    payingUsers: Number(r.paying_users),
  }));
}
