-- Phase 4: the ONLY change to the Waylo database. Do not run until approved.
-- Run once, as a user that can create tables, e.g.:
--   psql "$DATABASE_URL" -f db/001_signup_attribution.sql
CREATE TABLE IF NOT EXISTS signup_attribution (
  email TEXT PRIMARY KEY,
  utm_source TEXT,
  campaign_id TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);
