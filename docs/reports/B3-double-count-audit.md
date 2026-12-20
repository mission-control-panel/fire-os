# B3: MF/SIP Double-Count Audit

**Status**: Confirmed — mutual fund holdings from CAS import AND SIP funds (separate tracking) can both be counted in net worth, causing double-counting of the same assets.

## Code Paths Showing Aggregation

### `totalNetWorth` in `src/modules/dashboard/kpis.ts`

The `totalNetWorth` function independently sums two separate maps:

1. **MF holdings** (lines 122–128): Reduces `Object.entries(state.mf)`:
   ```ts
   const mf = Object.entries(state.mf).reduce((sum, [, fund]) => {
     const entry = fund.schemeCode ? state.nav[fund.schemeCode] : undefined;
     const status = fund.units === 0 ? 'zero' : valuationStatus(entry);
     addSource(fund.name, status, entry);
     return status === 'missing' ? sum : sum + (fund.units * (entry?.nav ?? 0) || 0);
   }, 0);
   ```

2. **SIP holdings** (lines 136–144): Reduces `Object.entries(state.sip)`:
   ```ts
   const sip = Object.entries(state.sip).reduce((sum, [, fund]) => {
     const navCacheKey = fund.schemeCode;
     const entry = navCacheKey ? state.nav[navCacheKey] : undefined;
     const status = fund.units === 0 ? 'zero' : valuationStatus(entry);
     addSource(fund.name, status, entry);
     return status === 'missing' ? sum : sum + (fund.units * (entry?.nav ?? 0) || 0);
   }, 0);
   ```

3. **Both are summed into assets** (line 181):
   ```ts
   const assets = mf + fd + epf + sip + esop + bonds + demat + otherHoldings + rd + gold + govSchemes + retirementAccounts + realty;
   ```

4. **Breakdown** returns separate `mf` and `sip` entries (lines 188–202), which the pie chart in `portfolioComposition` renders as two distinct categories.

### Entry points that populate the maps

| Source | Map populated | Category mapping |
|---|---|---|
| CAS import (`planCasImport` in `src/modules/profile/cas-import.ts`) | `state.sip` | SOA mutual fund holdings merged into SIP only |
| CSV import (`src/modules/profile/csv-import.ts` line 74-75) | `state.mf` ('Mutual fund') / `state.sip` ('SIP') | Category-driven |
| CSV export (`src/lib/portfolioCsv.ts` line 16) | Both | `['Mutual fund', state.mf]`, `['SIP', state.sip]` |

### Evidence that overlap is structurally possible

- `src/app/routes/portfolio/index.tsx` line 128 explicitly combines both maps when looking up funds:
  ```ts
  const fund = [...Object.values(appState.sip), ...Object.values(appState.mf)].find(
    (f) => f.name.toLowerCase() === name || f.schemeCode === instrumentId,
  );
  ```
- `src/modules/insurance/insurance-planning.ts` lines 137–138 separately counts sip and mf assets.
- `src/modules/financial-safety/safety-engine.ts` lines 285–286 separately adds sip and mf as liquid-fund assets.
- `src/modules/analytics/verdicts.ts` lines 33–34 separately tags mf and sip entries.
- `src/modules/calculators/swp-scheduler.test.ts` / `swp-scheduler.ts` references both maps independently.

### Known duplicate paths

- **Scenario A**: User manually enters a mutual fund (e.g., "HDFC Top 100") into the profile → it goes into `state.mf`. User later imports a CAS statement containing the same fund. `planCasImport` matches by normalized name against `currentSip` only; if no match, it creates a **new SIP entry** in `state.sip`. Now the same fund exists in both maps → `totalNetWorth` counts both.

- **Scenario B**: CAS import creates a SIP entry for a fund. Later, CSV import (or manual entry) adds the same fund under the 'Mutual fund' category → it goes into `state.mf`. Both maps now contain the same fund.

- **Scenario C**: Two separate imports (e.g., CAS then CSV, or CSV then CAS) without cross-map dedup. Each import adds entries to its respective map, accumulating duplicates.

### Whether double-count occurs

**YES.** When the same mutual fund (same name and/or same `schemeCode`) appears in **both** `state.mf` and `state.sip`, `totalNetWorth` adds its `units × nav` value from each map into the assets total, effectively counting it twice.

The function has **no dedup logic** between the two maps. Both are reduced independently and summed.

### If no, explanation of how separation is maintained

Not applicable — the code does **not** enforce separation between `mf` and `sip`. The docstring in `docs/master.md` lines 570–571 acknowledges this risk:

> "`mf` and `sip` are separate `SIPFund` maps and are both valued in KPIs. Avoid duplicating the same underlying holding in both or it will count twice."

The TODO.md also flags this as an unverified P0 item:

> "**B3**: MF/SIP holdings may be double-counted in both maps. Unverified without source."

## If yes, which lines and recommended fix

### Root cause

No dedup between `state.mf` and `state.sip`. The same fund can legitimately exist in both maps through different import paths (CAS → `sip`, CSV/Manual → `mf`), and `totalNetWorth` counts both without checking for overlap.

### Recommended fix

**Two-pronged approach:**

#### 1. Defensive fix in `totalNetWorth` — deduplicate by `schemeCode`

Before computing `mf` and `sip`, build a set of schemeCodes already counted. If a fund in `state.sip` has the same `schemeCode` as a fund already counted in `mf` (or vice versa), only count it once (prefer SIP, since SIP tracking includes cost basis and XIRR data, and CAS imports are the authoritative source).

```ts
// In totalNetWorth, after computing mf and sip but before summing assets:
// Simple dedup: if a sip fund's schemeCode matches an mf fund's schemeCode,
// subtract the mf duplicate (or skip counting it in mf).

// Option A: Count only once — subtract mf duplicate from sip
// Option B: Skip mf entries whose schemeCode already appears in sip

// Pseudocode for Option B (safest, minimal change):
const sipSchemeCodes = new Set(
  Object.entries(state.sip)
    .map(([, fund]) => fund.schemeCode)
    .filter((c) => c)
);
const mfDeduplicated = Object.entries(state.mf).reduce((sum, [, fund]) => {
  if (sipSchemeCodes.has(fund.schemeCode ?? '')) return sum; // skip duplicate
  const entry = fund.schemeCode ? state.nav[fund.schemeCode] : undefined;
  const status = fund.units === 0 ? 'zero' : valuationStatus(entry);
  addSource(fund.name, status, entry);
  return status === 'missing' ? sum : sum + (fund.units * (entry?.nav ?? 0) || 0);
}, 0);
```

#### 2. Preventive fix in `planCasImport` — check `mf` before creating new SIP entry

In `src/modules/profile/cas-import.ts`, before creating a new SIP entry for a CAS SOA holding, check if a fund with the same `schemeCode` or normalized name already exists in `state.mf`. If so, either:

- **Option A**: Remove it from `mf` and update units in the existing SIP entry (treat CAS as the authoritative source).
- **Option B**: Skip creating the SIP entry; the existing `mf` entry already tracks this fund.

```ts
// In planCasImport, before the "else" branch that creates newSipKey:
// Check if same schemeCode already exists in mf
const schemeCode = h.schemeCode;
if (schemeCode) {
  for (const [mfKey, mfFund] of Object.entries(current.mf || {})) {
    if (mfFund.schemeCode === schemeCode) {
      // Already tracked in mf; skip creating SIP entry, or merge into mf→sip
      // For now, just don't create duplicate SIP entry
      // Could also migrate mf→sip: sip[newKey] = { ...mfFund, ... };
      break; // found in mf, skip SIP creation
    }
  }
}
```

#### 3. Same defensive check in CSV import path (`parsePortfolioCsv` → `applyPortfolioCsvImport`)

Before merging CSV rows into `mf`, check if a fund with the same `schemeCode` already exists in `sip`, and vice versa.

### Priority

The **defensive fix in `totalNetWorth`** should be applied first, as it protects against double-count regardless of how the overlap was introduced. The **preventive fixes in `planCasImport` and CSV import** should follow to prevent the overlap from occurring in the first place.

## Summary

- **Double-counting**: Confirmed possible when the same mutual fund appears in both `state.mf` and `state.sip`.
- **Root cause**: `totalNetWorth` independently reduces and sums both maps with no dedup.
- **Entry points**: CAS import populates `sip`; CSV/Manual populate `mf`; no cross-map dedup exists.
- **Documentation**: `docs/master.md` §570–571 and `TODO.md` B3 already flag this risk.
- **Fix**: Defensive dedup by `schemeCode` in `totalNetWorth` + preventive checks in `planCasImport` and CSV import.