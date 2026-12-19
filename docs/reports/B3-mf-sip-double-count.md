# B3 — MF/SIP double-count verification (fire-os)

Date: 2026-12-19 · TODO claim: *"MF/SIP holdings may be double-counted in both maps. Unverified without source."* · **Verdict: CONFIRMED (latent — narrow trigger)**

## How the two maps work

| | `state.mf` | `state.sip` |
|---|---|---|
| Shape | `SIPFund` (units, schemeCode, name, …) — same as sip | `SIPFund` |
| Written by (production code) | 1. CSV import rows categorized **"Mutual fund"** (`modules/profile/csv-import.ts:206`) 2. legacy-state migration (`lib/portfolioMigrations.ts:126`) 3. Firestore *holdings* collection mirror (`modules/api/firestore.ts:233` — mirrors `data.mf` only, round-trip consistent) | 1. CAS import (`modules/profile/cas-import.ts`) 2. profile SIP form 3. CSV rows categorized **"SIP"** 4. state document (Firestore) |
| UI form that writes it | **None exists today** — `mf` is effectively a legacy/CSV bucket | Profile → SIP section |

## Double-count mechanism (evidence)

1. `totalNetWorth` sums **both maps independently with no cross-map dedupe**:
   `src/modules/dashboard/kpis.ts:123` (mf) + `:137` (sip) → `:181` `assets = mf + … + sip + …`.
2. CAS import — the primary onboarding path — indexes **only** `sip`:
   `src/modules/profile/cas-import.ts:80` `Object.entries(currentSip)`; match at `:92` by normalized name. `state.mf` is never consulted.
3. Therefore: a fund that already lives in `mf` (user's legacy state, or a CSV import of an old "Mutual fund" section) and is then re-imported from a CAS statement **exists in both maps with overlapping units** → counted twice in net worth.

The same unsafely-summed maps feed every other consumer: insurance cover (`insurance-planning.ts:146`), safety engine (`safety-engine.ts:286,310`), goal wizard (`goals-wizard.tsx:70`), CSV export (`portfolioCsv.ts:16`).

## What does NOT double-count (ruled out)

- **Fresh users**: `initializeState()` gives `mf: {}` (`types/state.ts:770`); no UI writes `mf`. CAS import → sip only. No overlap possible.
- **Firestore round-trip**: `savePortfolio` strips `mf` from the state doc and mirrors it to `holdings` (`firestore.ts:128,147`); read side re-attaches only when the state doc lacks `mf` (`firestore.ts:89`). No sip→mf leakage.
- **CSV re-import**: `parsePortfolioCsv` builds a **fresh `draft`** (`csv-import.ts:148`) applied wholesale — re-importing does not append duplicates.
- **CSV round-trip**: export writes each map under its own category; import routes back to the same map. No cross-contamination.

## Severity

- **P0-verify claim confirmed, but trigger is narrow**: requires pre-existing `mf` data (legacy version or old-format CSV) **plus** a CAS import of the same scheme. Current-version-only users are unaffected.
- When triggered, inflation is silent and total (duplicate units × NAV).

## Recommended fix (owner decision — changes finance math)

Preferred minimal fix: **make CAS import index `mf` too** — extend `planCasImport` to match against `Object.entries(mf)` and *update units in place* (keep the fund in `mf`) instead of creating a second entry in `sip`. This preserves bucket semantics (no change to XIRR/SIP KPI) and removes the overlap at the source.

Alternative (rejected as first option): dedupe by schemeCode/name inside `totalNetWorth` — hides the data problem, risks subtracting legitimately separate lumpsum/SIP holdings of the same scheme.

Not implemented in this pass: changes to import matching rules alter persisted-state semantics and finance math → maintainer approval required per AGENTS.md decision-escalation policy.
