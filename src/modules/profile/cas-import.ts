import type { DematHolding, SIPFund } from '../../types/portfolio';
import type { CASParseResult } from './pdf-parser';
import { localISOMonth } from '../../lib/formatters';

/**
 * Normalize a name for case-insensitive, whitespace-insensitive comparison.
 */
function normalizeName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Generate the next available SIP key (e.g., 'sip1', 'sip2', ...) that does not
 * collide with existing keys in the given map.
 */
function nextSipKey(sipMap: Record<string, SIPFund>): string {
  let i = 1;
  while (Object.prototype.hasOwnProperty.call(sipMap, `sip${i}`)) {
    i += 1;
  }
  return `sip${i}`;
}

/**
 * Generate the next available demat key based on the holding's identifier or name.
 * If the derived key already exists, append a numeric suffix until unique.
 */
function nextDematKey(
  dematMap: Record<string, DematHolding>,
  identifier: string | undefined,
  schemeName: string
): string {
  let base: string;
  if (identifier) {
    base = identifier.replace(/\W+/g, '_');
  } else {
    base = schemeName.replace(/\W+/g, '_').toLowerCase().substring(0, 20);
  }
  if (!Object.prototype.hasOwnProperty.call(dematMap, base)) {
    return base;
  }
  let i = 1;
  while (Object.prototype.hasOwnProperty.call(dematMap, `${base}_${i}`)) {
    i += 1;
  }
  return `${base}_${i}`;
}

/**
 * Plan a CAS import: merge the statement holdings into the existing SIP,
 * mutual-fund (mf), and demat maps, preserving user-editable fields.
 *
 * A SOA holding that already exists in `mf` or `sip` is updated in place in
 * the map it already lives in (`mf` preferred) rather than being duplicated
 * into the other map — this keeps the two fund maps from double-counting the
 * same fund in `totalNetWorth`.
 *
 * Returns the merged maps and lists of added, updated, and untouched fund
 * names, plus the merged demat map.
 */
export function planCasImport(
  current: {
    sip: Record<string, SIPFund>;
    mf: Record<string, SIPFund>;
    demat: Record<string, DematHolding>;
  },
  result: CASParseResult,
) {
  const currentSip = current.sip;
  const currentMf = current.mf;
  const currentDemat = current.demat;

  // Work on copies.
  const sip: Record<string, SIPFund> = { ...currentSip };
  const mf: Record<string, SIPFund> = { ...currentMf };
  const demat: Record<string, DematHolding> = { ...currentDemat };

  const added: string[] = [];
  const updated: string[] = [];
  const untouched: string[] = [];

  // Track which SIP keys were touched/matched during processing.
  const matchedSipKeys = new Set<string>();

  // Index existing SIPs and MFs by (schemeCode, name) for fast lookup.
  const sipByName = new Map<string, string>();
  for (const [key, fund] of Object.entries(currentSip)) {
    sipByName.set(normalizeName(fund.name), key);
  }
  const mfByName = new Map<string, string>();
  for (const [key, fund] of Object.entries(currentMf)) {
    mfByName.set(normalizeName(fund.name), key);
  }

  // Process each SOA holding from the CAS statement.
  for (const h of result.holdings.filter((x) => x.type === 'soa')) {
    const nextUnits = h.balanceUnits;
    const startDate = h.navDate ? h.navDate.substring(0, 7) : localISOMonth();

    // Prefer a match in the mf bucket: update it in place and keep it there,
    // so the fund is not duplicated into the sip map.
    const mfKey = mfByName.get(normalizeName(h.schemeName));
    if (mfKey) {
      const existing = mf[mfKey];
      const unchanged = existing.units === nextUnits;
      // Preserve user-editable fields, update units; fill schemeCode when blank.
      mf[mfKey] = {
        ...existing,
        units: nextUnits,
        ...(!existing.schemeCode && h.schemeCode ? { schemeCode: h.schemeCode } : {}),
      };
      if (unchanged) {
        untouched.push(existing.name);
      } else {
        updated.push(existing.name);
      }
      continue;
    }

    // Fall back to the sip bucket. Match by normalized name.
    let matchedKey: string | undefined;
    matchedKey = sipByName.get(normalizeName(h.schemeName));

    if (matchedKey) {
      const existing = sip[matchedKey];
      const unchanged = existing.units === nextUnits;
      // Preserve user-editable fields, update units; fill schemeCode from CAS when blank.
      sip[matchedKey] = {
        ...existing,
        units: nextUnits,
        ...(!existing.schemeCode && h.schemeCode ? { schemeCode: h.schemeCode } : {}),
      };
      matchedSipKeys.add(matchedKey);
      if (unchanged) {
        untouched.push(existing.name);
      } else {
        updated.push(existing.name);
      }
    } else {
      const newKey = nextSipKey(sip);
      sip[newKey] = {
        name: h.schemeName,
        units: nextUnits,
        startDate,
        monthlyAmount: 0,
        ...(h.schemeCode ? { schemeCode: h.schemeCode } : {}),
        ...(h.investedValue > 0 ? { costBasis: h.investedValue } : {}),
      };
      added.push(h.schemeName);
    }
  }

  // For SIPs untouched, we need to include any existing SIP that wasn't matched.
  for (const [key, fund] of Object.entries(currentSip)) {
    if (!matchedSipKeys.has(key)) {
      untouched.push(fund.name);
    }
  }

  // Process demat holdings from statement.
  const dematByName = new Map<string, string>();
  for (const [key, fund] of Object.entries(currentDemat)) {
    dematByName.set(normalizeName(fund.name), key);
  }
  const matchedDematKeys = new Set<string>();

  for (const h of result.holdings.filter((x) => x.type === 'demat')) {
    let matchedKey = dematByName.get(normalizeName(h.schemeName));
    let targetKey: string;

    if (matchedKey) {
      targetKey = matchedKey;
      matchedDematKeys.add(targetKey);
    } else {
      targetKey = nextDematKey(demat, h.identifier, h.schemeName);
    }

    const existing = demat[targetKey];
    if (existing) {
      // Update with statement values, preserve ISIN.
      demat[targetKey] = {
        ...existing,
        quantity: h.balanceUnits,
        currentValue: h.marketValue,
        isin: existing.isin,
        name: h.schemeName,
      };
    } else {
      demat[targetKey] = {
        isin: h.identifier ?? '',
        name: h.schemeName,
        quantity: h.balanceUnits,
        currentValue: h.marketValue,
      };
    }
  }

  // Return the normalized merged payload.
  return {
    sip,
    mf,
    demat,
    added,
    updated,
    untouched,
  };
}