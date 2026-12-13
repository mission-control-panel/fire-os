/** Gold spot pricing via the Worker (`/api/market/gold`): 24K INR/gram with in-memory cache + stale fallback. */
import { workerUrl } from './worker';

export interface GoldSpot {
  inrPerGram24k: number;
  inrPerGram22k: number;
  spotUsdPerOz: number;
  usdInr: number;
  source: string;
  timestamp: string;
  stale: boolean;
}

const TTL_MS = 15 * 60 * 1000;
let cache: GoldSpot | null = null;
let inFlight: Promise<GoldSpot | null> | null = null;

function parseSpot(raw: unknown): GoldSpot | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const inrPerGram24k = num(d.inrPerGram24k);
  const inrPerGram22k = num(d.inrPerGram22k);
  const spotUsdPerOz = num(d.spotUsdPerOz);
  const usdInr = num(d.usdInr);
  if (inrPerGram24k === null || inrPerGram22k === null || spotUsdPerOz === null || usdInr === null) return null;
  return {
    inrPerGram24k,
    inrPerGram22k,
    spotUsdPerOz,
    usdInr,
    source: typeof d.source === 'string' ? d.source : 'Worker gold spot',
    timestamp: typeof d.timestamp === 'string' ? d.timestamp : new Date().toISOString(),
    stale: d.stale === true,
  };
}

export async function fetchGoldSpot(): Promise<GoldSpot | null> {
  if (cache && Date.now() - Date.parse(cache.timestamp) < TTL_MS && !cache.stale) return cache;
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      const response = await fetch(workerUrl('/api/market/gold'), { signal: controller.signal });
      clearTimeout(timeout);
      if (!response.ok) throw new Error(`gold spot HTTP ${response.status}`);
      const spot = parseSpot(await response.json());
      if (spot) cache = spot;
      return spot ?? cache;
    } catch {
      return cache ? { ...cache, stale: true } : null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

export function getCachedGoldSpot(): GoldSpot | null {
  return cache;
}

/** Test seam: seed/clear the in-memory cache. */
export function setCachedGoldSpot(spot: GoldSpot | null): void {
  cache = spot;
}
