// Strict date checking. Dates go into a GAQL query string, so we only let
// through text that is exactly YYYY-MM-DD and a real calendar date.
// Anything else is rejected before it gets near Google.

export interface DateRange {
  from: string;
  to: string;
}

const MAX_DAYS = 366;

/** True for real dates like "2026-02-28"; false for "2026-02-30", "2026-2-1", "today", "2026-01-01' OR". */
export function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // Round-trip: JavaScript turns "2026-02-30" into March 2nd, which will not match.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Check ?from=&to= query values. Returns the range, or an error message for the user. */
export function parseDateRange(from: unknown, to: unknown): DateRange | { error: string } {
  if (!isValidDate(from)) return { error: '"from" must be a real date in YYYY-MM-DD format' };
  if (!isValidDate(to)) return { error: '"to" must be a real date in YYYY-MM-DD format' };
  if (from > to) return { error: '"from" must be on or before "to"' }; // same-format strings compare like dates
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days > MAX_DAYS) return { error: `Date range can be at most ${MAX_DAYS} days` };
  return { from, to };
}
