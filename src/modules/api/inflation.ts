/**
 * Latest India CPI inflation from the World Bank open API
 * (indicator FP.CPI.TOTL.ZG, annual %). No key required and the API sends
 * `Access-Control-Allow-Origin: *` (verified live), so the browser calls it
 * directly; a manual assumption stays the fallback when the fetch fails.
 */
import { getLogger } from '../../lib/logger';

const logger = getLogger();

export interface IndiaInflation {
  /** Annual CPI inflation in percent, e.g. 4.95 for 4.95% p.a. */
  ratePercent: number;
  /** Observation year the rate refers to. */
  year: number;
  source: string;
}

const WORLD_BANK_URL =
  'https://api.worldbank.org/v2/country/IN/indicator/FP.CPI.TOTL.ZG?format=json&per_page=5&date=2000:2100';

/** Parse a World Bank payload (`[metadata, rows]`); newest finite row wins. */
export function parseLatestIndiaInflation(payload: unknown): IndiaInflation | null {
  if (!Array.isArray(payload) || !Array.isArray(payload[1])) return null;
  let best: IndiaInflation | null = null;
  for (const row of payload[1] as Array<Record<string, unknown>>) {
    const year = Number(row?.date);
    const rate = row?.value;
    if (!Number.isInteger(year) || year < 1900 || year > 2100) continue;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate < -50 || rate > 100) continue;
    if (!best || year > best.year) best = { ratePercent: rate, year, source: 'World Bank' };
  }
  return best;
}

export async function fetchLatestIndiaInflation(): Promise<IndiaInflation | null> {
  try {
    const response = await fetch(WORLD_BANK_URL, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
      logger.warn(`India inflation endpoint returned HTTP ${response.status}`);
      return null;
    }
    return parseLatestIndiaInflation(await response.json());
  } catch (error) {
    logger.warn(`India inflation fetch failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    return null;
  }
}
