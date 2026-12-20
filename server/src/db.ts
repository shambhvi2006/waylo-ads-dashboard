// Read-only connection to the Waylo PostgreSQL database.
//
// Two layers of protection against writing:
//   1. Our code only runs SELECT queries (see attribution.ts).
//   2. Every connection is opened with default_transaction_read_only=on,
//      so PostgreSQL itself rejects INSERT/UPDATE/DELETE/DROP/ALTER.
import pg from 'pg';

/** Anything with .query(sql, params) -> { rows }. Both pg.Pool and PGlite (used in tests) fit. */
export interface Queryable {
  query<Row>(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}

let pool: pg.Pool | null = null;

export function getDb(): Queryable {
  const url = process.env.DATABASE_URL;
  if (!url?.trim()) throw new Error('Missing settings in .env: DATABASE_URL');

  if (!pool) {
    const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
    pool = new pg.Pool({
      connectionString: url,
      // Aurora needs SSL. Like waylo-web, we accept the AWS certificate without checking its chain.
      ssl: isLocal ? false : { rejectUnauthorized: false },
      options: '-c default_transaction_read_only=on',
      max: 3,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 15_000,
    });
  }
  return pool as unknown as Queryable;
}
