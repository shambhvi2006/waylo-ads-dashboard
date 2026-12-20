// A small Google Ads API (REST, v26) client.
//
//   refresh token --(Google OAuth)--> access token (~1 hour)
//   access token  --(Ads API)------> rows from a GAQL query
//
// - No developer-token header: access comes from the Google Cloud project.
// - Every request has a timeout.
// - At most 3 retries, with backoff, and only on 429 (rate limit) and 5xx (Google-side).
//   Errors like a bad query (400) or no permission (403) are not retried:
//   retrying cannot fix them.
// - Errors carry Google's request ID so a failure can be looked up later.

export const API_BASE = 'https://googleads.googleapis.com/v26';
const TOKEN_URL = 'https://www.googleapis.com/oauth2/v3/token';
const TIMEOUT_MS = 15_000;
const MAX_RETRIES = 3;

export class GoogleAdsError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number | null,
    public readonly requestId: string | null,
  ) {
    super(requestId ? `${message} (Google request ID: ${requestId})` : message);
    this.name = 'GoogleAdsError';
  }
}

interface AdsSettings {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  loginCustomerId: string; // test manager account, digits only
  customerId: string; // account we query, digits only
}

/** "123-456-7890" -> "1234567890". Throws if it is not a customer ID. */
export function normaliseCustomerId(value: string, name: string): string {
  const digits = value.replace(/-/g, '').trim();
  if (!/^\d{10}$/.test(digits)) throw new Error(`${name} must be a 10-digit Google Ads customer ID`);
  return digits;
}

function readSettings(env: NodeJS.ProcessEnv = process.env): AdsSettings {
  const keys = [
    'GOOGLE_CLIENT_ID',
    'GOOGLE_CLIENT_SECRET',
    'GOOGLE_REFRESH_TOKEN',
    'GOOGLE_ADS_LOGIN_CUSTOMER_ID',
    'GOOGLE_ADS_CUSTOMER_ID',
  ];
  const missing = keys.filter((k) => !env[k]?.trim());
  if (missing.length > 0) throw new Error(`Missing settings in .env: ${missing.join(', ')}`);
  return {
    clientId: env.GOOGLE_CLIENT_ID!,
    clientSecret: env.GOOGLE_CLIENT_SECRET!,
    refreshToken: env.GOOGLE_REFRESH_TOKEN!,
    loginCustomerId: normaliseCustomerId(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID!, 'GOOGLE_ADS_LOGIN_CUSTOMER_ID'),
    customerId: normaliseCustomerId(env.GOOGLE_ADS_CUSTOMER_ID!, 'GOOGLE_ADS_CUSTOMER_ID'),
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Should this HTTP status be retried? Only rate limits and Google-side errors. */
export function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Wait before retry number `attempt` (1, 2, 3): about 1s, 2s, 4s, plus a little randomness. */
export function backoffMs(attempt: number): number {
  return 1000 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250);
}

/** fetch() with a timeout and limited retries. Returns the final response, good or bad. */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      const reason = err instanceof Error && err.name === 'TimeoutError' ? `timed out after ${TIMEOUT_MS} ms` : 'network error';
      throw new GoogleAdsError(`Request to Google ${reason}`, null, null);
    }
    if (!isRetryable(response.status) || attempt >= MAX_RETRIES) return response;
    await sleep(backoffMs(attempt + 1));
  }
}

// Google error bodies look like {"error": {"code", "message", "status", "details": [{ "@type": "...GoogleAdsFailure", "errors": [...], "requestId": "..." }]}}.
// searchStream may wrap that in an array.
interface GoogleErrorBody {
  error?: {
    message?: string;
    status?: string;
    details?: Array<{ requestId?: string; errors?: Array<{ message?: string }> }>;
  };
}

/** Turn a failed response into a GoogleAdsError with the clearest message and the request ID. */
async function toError(response: Response): Promise<GoogleAdsError> {
  const headerId = response.headers.get('request-id');
  let parsed: GoogleErrorBody | undefined;
  try {
    const json = (await response.json()) as GoogleErrorBody | GoogleErrorBody[];
    parsed = Array.isArray(json) ? json[0] : json;
  } catch {
    // Body was not JSON. Fall through with only the status.
  }
  const detail = parsed?.error?.details?.find((d) => d.errors?.length || d.requestId);
  const message =
    detail?.errors?.[0]?.message ?? parsed?.error?.message ?? `Google Ads API returned HTTP ${response.status}`;
  const status = parsed?.error?.status ? `${parsed.error.status}: ` : '';
  return new GoogleAdsError(`${status}${message}`, response.status, detail?.requestId ?? headerId);
}

// The access token lasts about an hour. Keep it and reuse it until shortly before it expires.
let cachedToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken(settings: AdsSettings): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;

  const response = await fetchWithRetry(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: settings.clientId,
      client_secret: settings.clientSecret,
      refresh_token: settings.refreshToken,
    }),
  });
  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !body.access_token) {
    // e.g. invalid_grant = refresh token revoked or expired: run get-refresh-token again.
    throw new GoogleAdsError(
      `Could not refresh Google access token: ${body.error ?? response.status}${body.error_description ? ` (${body.error_description})` : ''}`,
      response.status,
      null,
    );
  }
  const lifetimeMs = (body.expires_in ?? 3600) * 1000;
  cachedToken = { value: body.access_token, expiresAt: Date.now() + lifetimeMs - 60_000 };
  return body.access_token;
}

/** Clears the saved access token (used by tests). */
export function resetTokenCache(): void {
  cachedToken = null;
}

/** POST JSON to `customers/{id}/<path>` with the auth headers. Throws GoogleAdsError on failure. */
async function adsPost<T>(path: string, body: unknown, env: NodeJS.ProcessEnv): Promise<T> {
  const settings = readSettings(env);
  const token = await getAccessToken(settings);

  const response = await fetchWithRetry(`${API_BASE}/customers/${settings.customerId}/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'login-customer-id': settings.loginCustomerId,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await toError(response);
  return (await response.json()) as T;
}

/** The account we query, digits only (used to build resource names like customers/123/campaignBudgets/456). */
export function customerId(env: NodeJS.ProcessEnv = process.env): string {
  return readSettings(env).customerId;
}

/**
 * Run a GAQL query with googleAds:searchStream and return every row.
 * The response is a JSON array of batches; each batch has `results` and a `requestId`.
 */
export async function searchStream<Row>(query: string, env: NodeJS.ProcessEnv = process.env): Promise<Row[]> {
  const batches = await adsPost<Array<{ results?: Row[]; requestId?: string }>>(
    'googleAds:searchStream',
    { query },
    env,
  );
  return batches.flatMap((batch) => batch.results ?? []);
}

/** Ask Google whether the account is a test account. JSON leaves out `false`, so missing means false. */
export async function isTestAccount(env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const rows = await searchStream<{ customer?: { testAccount?: boolean } }>(
    'SELECT customer.test_account FROM customer LIMIT 1',
    env,
  );
  return rows[0]?.customer?.testAccount === true;
}

/**
 * Create/update/remove things in Google Ads, e.g. mutate('campaigns', [{ create: {...} }]).
 * SAFETY: every write first checks the account is a TEST account, and refuses otherwise.
 */
export async function mutate(
  service: 'campaignBudgets' | 'campaigns',
  operations: unknown[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<Array<{ resourceName: string }>> {
  if (!(await isTestAccount(env))) {
    throw new Error('Refusing to write: GOOGLE_ADS_CUSTOMER_ID is not a Google Ads test account.');
  }
  const body = await adsPost<{ results?: Array<{ resourceName: string }> }>(`${service}:mutate`, { operations }, env);
  return body.results ?? [];
}
