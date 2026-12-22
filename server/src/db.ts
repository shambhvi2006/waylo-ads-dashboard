// Read-only connection to the Waylo PostgreSQL database.
//
// Two layers of protection against writing:
//   1. Our code only runs SELECT queries (see attribution.ts).
//   2. Every query runs inside BEGIN TRANSACTION READ ONLY ... COMMIT, so PostgreSQL
//      itself rejects INSERT/UPDATE/DELETE/DROP/ALTER.
//
// Why a READ ONLY transaction and not a connection setting? We first used the
// connection option "-c default_transaction_read_only=on". Testing against a local
// server showed it can be silently ignored (some servers and connection poolers do
// not apply startup options), and a DELETE went through. BEGIN ... READ ONLY is plain
// SQL that every PostgreSQL server enforces.
import pg from 'pg';

/** Anything with .query(sql, params) -> { rows }. Both pg.Pool and PGlite (used in tests) fit. */
export interface Queryable {
  query<Row>(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>;
}

/**
 * Run one statement inside a read-only transaction on a single connection.
 * Exported so tests can prove writes are refused.
 */
export async function queryReadOnly<Row>(conn: Queryable, sql: string, params?: unknown[]): Promise<{ rows: Row[] }> {
  await conn.query('BEGIN TRANSACTION READ ONLY');
  try {
    const result = await conn.query<Row>(sql, params);
    await conn.query('COMMIT');
    return result;
  } catch (err) {
    await conn.query('ROLLBACK').catch(() => {}); // the original error is the one that matters
    throw err;
  }
}

/** Exported so a test can prove a dropped connection does not crash the server. */
export function createPool(url: string): pg.Pool {
  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const newPool = new pg.Pool({
    connectionString: url,
    // Aurora needs SSL. Like waylo-web, we accept the AWS certificate without checking its chain.
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 3,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
  });
  // An idle connection can drop (Wi-Fi change, laptop sleep, database restart). The pool
  // reports that as an 'error' event, and Node exits if nobody listens. The pool already
  // discards the dead connection and opens a new one next time, so logging is enough.
  newPool.on('error', (err) => console.error('[db] idle connection dropped:', err.message));
  return newPool;
}

let pool: pg.Pool | null = null;

export function getDb(): Queryable {
  const url = process.env.DATABASE_URL;
  if (!url?.trim()) throw new Error('Missing settings in .env: DATABASE_URL');

  pool ??= createPool(url);
  const p = pool;

  return {
    async query<Row>(sql: string, params?: unknown[]) {
      // BEGIN, the query and COMMIT must use the SAME connection, so borrow one from the pool.
      const client = await p.connect();
      try {
        return await queryReadOnly<Row>(client as unknown as Queryable, sql, params);
      } finally {
        client.release(); // give the connection back to the pool
      }
    },
  };
}
