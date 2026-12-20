// Builds the Express app. Kept separate from index.ts so tests can use it
// without opening a real network port, and can pass in fake data sources.
import express, { type Response } from 'express';
import { getAttribution, type AttributionRow } from './attribution.js';
import { getCampaignReport, type CampaignReport } from './campaigns.js';
import { findMissingKeys } from './config.js';
import { buildDashboard } from './dashboard.js';
import { parseDateRange, type DateRange } from './dates.js';
import { getDb } from './db.js';

/** Where the data comes from. Real Google + real DB by default; tests swap in fakes. */
export interface DataSources {
  ads: (range: DateRange) => Promise<CampaignReport>;
  attribution: (range: DateRange) => Promise<AttributionRow[]>;
}

// `async` matters: if getDb() throws (e.g. DATABASE_URL missing), async turns that into a
// rejected promise that Promise.allSettled can handle, instead of an exception that
// leaves the other request's failure unhandled and crashes the server.
const realSources: DataSources = {
  ads: async (range) => getCampaignReport(range),
  attribution: async (range) => getAttribution(getDb(), range),
};

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Send an error the page can show. Messages name settings or Google errors, never secret values. */
function sendError(res: Response, status: number, message: string) {
  res.status(status).json({ error: message });
}

export function createApp(sources: DataSources = realSources) {
  const app = express();
  app.use(express.json());

  // Health check: is the server up, and which settings still need filling in?
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', missingConfig: findMissingKeys() });
  });

  // Google Ads only: campaigns with impressions, clicks and cost.
  app.get('/api/campaigns', async (req, res) => {
    const range = parseDateRange(req.query.from, req.query.to);
    if ('error' in range) return sendError(res, 400, range.error);
    try {
      res.json({ ...range, ...(await sources.ads(range)) });
    } catch (err) {
      console.error('[campaigns]', messageOf(err));
      sendError(res, 502, `Google Ads request failed: ${messageOf(err)}`);
    }
  });

  // Everything the page needs: Ads cost + signups and paying users per campaign.
  app.get('/api/dashboard', async (req, res) => {
    const range = parseDateRange(req.query.from, req.query.to);
    if ('error' in range) return sendError(res, 400, range.error);

    // Run both at once. allSettled = one failing does not cancel the other.
    const [ads, attribution] = await Promise.allSettled([sources.ads(range), sources.attribution(range)]);

    if (ads.status === 'rejected') {
      console.error('[dashboard] ads', messageOf(ads.reason));
      return sendError(res, 502, `Google Ads request failed: ${messageOf(ads.reason)}`);
    }
    if (attribution.status === 'rejected') {
      // Still show ad spend, but signup numbers become "unknown", not zero.
      console.error('[dashboard] database', messageOf(attribution.reason));
      return res.json(buildDashboard(range, ads.value, null, `Signup data unavailable: ${messageOf(attribution.reason)}`));
    }
    res.json(buildDashboard(range, ads.value, attribution.value));
  });

  return app;
}
