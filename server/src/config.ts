// Reads settings from the .env file at the repo root and checks they exist.
// We only ever report the NAMES of missing settings, never their values.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
// server/src (or server/dist) -> repo root
export const ENV_PATH = path.resolve(here, '../../.env');
dotenv.config({ path: ENV_PATH, quiet: true });

export const REQUIRED_KEYS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REFRESH_TOKEN',
  'GOOGLE_ADS_LOGIN_CUSTOMER_ID',
  'GOOGLE_ADS_CUSTOMER_ID',
  'DATABASE_URL',
] as const;

/** Names of required settings that are empty or not set. */
export function findMissingKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  return REQUIRED_KEYS.filter((key) => !env[key] || env[key]!.trim() === '');
}

export const PORT = Number(process.env.PORT) || 4000;
