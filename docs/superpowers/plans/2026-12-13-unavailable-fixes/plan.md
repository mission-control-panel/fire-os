# Implementation Plan: Unavailable-values root-cause fixes (FIRE OS)

**Date**: 2026-12-13 | **Spec**: owner-approved analysis (screen audit + Unavailable audit, this session)
**Execution**: subagent-driven, model `GPT-5.6-Luna` only (repo rule). Disjoint file batches.

## Summary

Most `Unavailable`/`Unknown` values are not genuine missing data. One root cause — blank `schemeCode` on every SIP — cascades through fail-closed engines into 8 surfaces. This plan fixes: (A) scheme-code plumbing end-to-end, (B) partial-coverage engine behavior, (C) auth hydration race, (D) latent bugs masked today, (E) deploy drift + docs.

Explicitly **out of scope** (follow-up plans, owner-approved analysis items P1/P2): ledger-as-source-of-truth unification, Profile section cuts, calculator tab consolidation (9→5), landing-route change, expense-tracker promotion, notifications. These are large IA changes; bundling them with correctness fixes risks the fixes. Recorded in `docs/myfinance-adaptation-todo.md` territory — separate plan.

## Technical Context

**Language/Version**: TypeScript 5.3, React 19, Vite 8
**Primary Dependencies**: firebase 13, zod 4, recharts 3, deep-chat, xirr
**Storage**: localStorage scopes (`fireOS_v2:anonymous`, `fireOS_v2:user:{uid}`) → Firestore `users/{uid}/portfolio/state` + `holdings/`
**Testing**: Vitest (`npm test`), worker Vitest (`npm run test:worker`), Playwright (`npm run test:e2e`), `npm run check` fast gate
**Target Platform**: Firebase Hosting (SPA) + Cloudflare Worker (`fire-os-assistant`)
**Constraints**: local-first; no new dependencies; preserve DOM ids asserted by e2e (`#profile`, `#dashboard`, `#calculators`, `#insurance`, `#plan`, `#esop`, `#assistant`); dirty working tree — touch only listed files

## Constitution Check

No `constitution.md` in repo. Binding constraints from `AGENTS.md` + `docs/master.md`:
- Local-first, guest mode works without Firebase config — PASS (no change removes guest path)
- Fail-closed on unknown valuations (never invent numbers) — PASS with refinement: partial coverage computes on priced subset and *labels* coverage; unknown part stays excluded, never guessed
- Preserve e2e DOM id contracts — PASS (no id renames)
- No new dependencies — PASS

## Applied Guidelines

None (no migration-guideline skills match; brownfield bugfix in existing stack).

## Implementation Steps

### Step 1: [Cross-cutting] Scheme-code plumbing (Batch A)
- **Requirements**: REQ-001, REQ-002, REQ-003
- **Description**:
  1. CAS parser: extract scheme code. CAMS/KFintech CAS SOA rows carry scheme code in scheme-name cell text (e.g. trailing code) — parser currently discards it. Add `schemeCode: string` to `CASHolding`; populate from parsed row text when a standalone numeric token matching `\b\d{5,6}\b` appears in scheme cell; empty string otherwise. Never guess.
  2. `planCasImport`: matched branch sets `schemeCode` from holding when present (preserve existing non-empty); new branch sets it. Existing `sipByCode` index then works for future imports.
  3. Worker: `GET /api/market/schemes/search?q=` proxy to MFAPI search (`https://api.mfapi.in/mf/search?q=`), same cache/rate-limit pattern as NAV. Client `searchSchemes(query)` in `mfapi.ts` returning `{schemeCode, schemeName}[]`.
  4. Profile SIP row: name field gets lookup — on blur/change with ≥4 chars, call `searchSchemes`, show datalist/dropdown; selecting fills code. Manual code entry stays.
  5. Save validation: warn (toast + inline hint, non-blocking) when `units > 0 && !schemeCode`: "Add scheme code to fetch NAV".
  6. One-time repair: on load, for SIPs with blank code, if exactly one orphan NAV-cache entry exists per unmatched fund name match impossible — instead: match by trying cached codes whose NAV × units ≈ costBasis-implied value? NO — too clever. Repair = lookup UI (step 4) + user picks. Additionally seed: funds whose name exactly matches a cached NAV entry's source metadata if present. Keep simple: lookup UI only.

### Step 2: [Cross-cutting] Partial-coverage engines (Batch B)
- **Requirements**: REQ-004, REQ-005, REQ-006
- **Description**:
  1. `projectDefaultRetirement`: remove `dataComplete` masking. When incomplete, still return projection computed from priced assets, with `uncertainty: 'insufficient-data'` and reason `missing-market-data` retained as *flag*, status from projection. UI already shows Eligible/Required — status label becomes "On track (partial data)" style via existing label logic.
  2. `analyzeLiquidity`: when some assets stale/missing but accessible (current) value > 0 and expenses known, return `status:'available'` with `runwayMonths` computed on current assets only, plus `unknownValue` surfaced. Only `insufficient-data` when expenses missing or zero current accessible assets. Crash protocol follows automatically.
  3. `sipStatus`: `totalPL` computed over priced funds when ≥1 priced (label coverage in UI already exists); XIRR: compute over priced subset when all *priced* funds have flows; provenance stays honest. Keep `null` only when zero priced.
  4. `assessInsuranceNeeds`: `accessibleAssets` null → use known accessible value (from new liquidity result) instead of nulling term need; keep `insufficient-data` only when income missing.
  5. Assistant tools inherit automatically (same engines); update `insurance_gap` tool to use engine instead of its own formula duplication if trivial.

### Step 3: [Cross-cutting] Auth hydration race (Batch C)
- **Requirements**: REQ-007
- **Description**: `createBootstrap` currently yields one microtask. Change seam: `AuthSessionController` exposes `whenReady(): Promise<void>` resolving after first `handleAuthSession` completes (guest: after `startGuestSession`; user: after `loadAuthenticatedPortfolio` settles — success or caught failure). `bootstrapApp` awaits it before `mountReact`. Add `sessionReadyStore` (nanostore boolean) so React can render skeleton until ready if mount still races. Keep guest-only mode (no Firebase config) resolving immediately.

### Step 4: [Cross-cutting] Latent bugs (Batch D)
- **Requirements**: REQ-008, REQ-009, REQ-010, REQ-011
- **Description**:
  1. Safety engine: exclude `otherHolding51/52/53` core rows from `otherHoldings` iteration (mirror `summarizeOtherHoldings` in kpis.ts) — FD/EPF double-count.
  2. ESOP calculator: prefer live quote price over stored `esopDetails.currentPrice` when valuation fetched; stored value only as initial placeholder before fetch.
  3. Fund buckets: seed non-zero default targets when buckets exist but all targets 0 (e.g. large 40/mid 20/small 15/gold 10/other 15) — only when user has never customized (all-zero check), in `initializeState`/migration, not on every load.
  4. 80C EPF contribution: move from bare `localStorage['epf_annual_contribution']` into persisted state (`taxCalendar.epfAnnualContribution` optional field + schema), migrate legacy key on read.

### Step 5: [Cross-cutting] Deploy + docs (Batch E)
- **Requirements**: REQ-012
- **Description**: `npm run deploy:worker` (adds `/api/market/gold`); verify gold endpoint 200. Frontend deploy only with owner confirmation (prod publish). Update `docs/master.md` + `docs/ui.md` for behavior changes (partial coverage, scheme lookup, hydration).

## Project Structure

```text
src/modules/profile/pdf-parser.ts      # + schemeCode on CASHolding
src/modules/profile/cas-import.ts      # planCasImport sets schemeCode
src/modules/profile/index.ts           # lookup UI + save warning
src/modules/api/mfapi.ts               # searchSchemes client
worker/src/index.ts                    # GET /api/market/schemes/search
src/modules/retirement/retirement-engine.ts  # partial coverage
src/modules/financial-safety/safety-engine.ts # partial liquidity + double-count fix
src/modules/dashboard/kpis.ts          # partial SIP P&L/XIRR
src/modules/insurance/insurance-planning.ts  # accessible-assets fallback
src/lib/assistant/tools.ts             # inherit engines (verify only)
src/app/bootstrap.ts                   # await session ready
src/app/auth-session-controller.ts     # whenReady()
src/main.ts                            # wire whenReady into bootstrapApp
src/core/stores.ts                     # sessionReadyStore (if needed)
src/modules/esop/index.ts              # live price preference
src/types/state.ts                     # taxCalendar.epfAnnualContribution + bucket seed migration
src/modules/calculators/tax/index.ts   # read/write persisted 80C value
docs/master.md, docs/ui.md             # behavior docs
```

## Testing Strategy

- **appType**: SPA (local-first)
- **Critical journeys**: (1) CAS import populates schemeCode; (2) manual SIP name lookup fills code → NAV fetch → dashboard priced; (3) dashboard with 1 of 3 funds unpriced still shows retirement/runway/P&L with coverage label; (4) cold load signed-in shows skeleton then real data, never ₹0 flash; (5) guest mode still loads.
- **primaryValidationStack**: Vitest unit (engines, cas-import, bootstrap) + `npm run check` + Playwright e2e subset
- **fallbackMatrix**: browser-tier Playwright → Vitest + live browser spot-check (dev server already running)
- **Environment**: Node, existing dev server on :5173
- **Acceptance**: `npm run check` green; new unit tests for partial coverage + cas schemeCode + bootstrap ready; live dashboard shows priced SIPs after code entry

## Tasks

### Phase 1: Batch A — Scheme-code plumbing

- [ ] T001 [P] [Plan:1.1] Add `schemeCode` to `CASHolding` + extract numeric scheme token from SOA row scheme cell in `src/modules/profile/pdf-parser.ts` [Source: src/modules/profile/pdf-parser.ts#parseTableSection]
- [ ] T002 [Plan:1.2] Set `schemeCode` in both branches of `planCasImport` in `src/modules/profile/cas-import.ts` (matched: fill when holding has code and existing blank; new: set from holding) [Source: src/modules/profile/cas-import.ts#planCasImport]
- [ ] T003 [P] [Plan:1.3] Add `GET /api/market/schemes/search` MFAPI proxy in `worker/src/index.ts` mirroring NAV handler (cache TTL 24h, rate-limited)
- [ ] T004 [Plan:1.4] Add `searchSchemes(query)` client in `src/modules/api/mfapi.ts` via `workerUrl('/api/market/schemes/search?q=...')` with direct-MFAPI fallback matching `navUrl` pattern
- [ ] T005 [Plan:1.5] Add scheme lookup datalist on SIP name field + non-blocking save warning when `units>0 && !schemeCode` in `src/modules/profile/index.ts` [Source: src/modules/profile/index.ts#renderSIPFields]
- [ ] T006 [P] [Plan:1.1,1.2] Unit tests: parser scheme token extraction + planCasImport code propagation in `src/modules/profile/cas-import.test.ts`

### Phase 2: Batch B — Partial-coverage engines

- [ ] T007 [P] [Plan:2.1] Remove `dataComplete` status masking in `projectDefaultRetirement`, keep uncertainty flag, in `src/modules/retirement/retirement-engine.ts` [Source: src/modules/retirement/retirement-engine.ts#projectDefaultRetirement]
- [ ] T008 [Plan:2.2] Partial liquidity: runway from current assets when accessible>0 + expenses known in `analyzeLiquidity`, `src/modules/financial-safety/safety-engine.ts` [Source: src/modules/financial-safety/safety-engine.ts#analyzeLiquidity]
- [ ] T009 [P] [Plan:2.3] Partial SIP P&L/XIRR over priced subset in `sipStatus`/`calculatePortfolioXirr`, `src/modules/dashboard/kpis.ts` [Source: src/modules/dashboard/kpis.ts#sipStatus]
- [ ] T010 [P] [Plan:2.4] Insurance accessible-assets fallback in `src/modules/insurance/insurance-planning.ts` + verify `src/lib/assistant/tools.ts` insurance_gap uses engine
- [ ] T011 [P] [Plan:2.1,2.2,2.3] Unit tests: partial coverage cases in `src/modules/retirement/retirement-engine.test.ts` (create if absent), `src/modules/financial-safety/safety-engine.test.ts`, `src/modules/dashboard/kpis.test.ts`

### Phase 3: Batch C — Hydration race

- [ ] T012 [Plan:3] Add `whenReady()` to `AuthSessionController` resolving after first session handling completes, in `src/app/auth-session-controller.ts`
- [ ] T013 [Plan:3] Await `whenReady()` in `bootstrapApp` before `mountReact`, in `src/main.ts` + `src/app/bootstrap.ts` seam signature
- [ ] T014 [P] [Plan:3] Unit test bootstrap waits for ready promise in `src/app/bootstrap.test.ts`

### Phase 4: Batch D — Latent bugs

- [ ] T015 [P] [Plan:4.1] Exclude `otherHolding51/52/53` in safety-engine otherHoldings loop, `src/modules/financial-safety/safety-engine.ts` (coordinate with T008 — same file, sequential)
- [ ] T016 [P] [Plan:4.2] Prefer live ESOP quote over stored `currentPrice` in `src/modules/esop/index.ts` [Source: src/modules/esop/index.ts#renderEsop]
- [ ] T017 [P] [Plan:4.3] Seed default bucket targets when all-zero in `src/types/state.ts` initialize/migration path
- [ ] T018 [Plan:4.4] Persist 80C EPF contribution in state (`taxCalendar.epfAnnualContribution` + schema + legacy localStorage migration) in `src/types/state.ts` + `src/modules/calculators/tax/index.ts`

### Phase 5: Batch E — Deploy + docs + validation

- [ ] T019 [Plan:5] Deploy Worker (`npm run deploy:worker`), verify `GET /api/market/gold` + `/api/market/schemes/search` return 200
- [ ] T020 [P] [Plan:5] Update `docs/master.md` + `docs/ui.md` (partial coverage, scheme lookup, hydration, 80C persistence)
- [ ] T021 [Plan:5] Run `npm run check` + targeted `npm test` for touched suites; live-verify dashboard priced after entering a scheme code via lookup

## Requirement Mapping

| REQ ID | Description | Plan Items | Implementation Evidence |
|--------|-------------|------------|------------------------|
| REQ-001 | CAS import populates schemeCode | 1.1, 1.2 | pdf-parser.ts, cas-import.ts |
| REQ-002 | Manual SIP entry can look up scheme code by name | 1.3, 1.4, 1.5 | worker search endpoint, mfapi.searchSchemes, profile UI |
| REQ-003 | Save warns when units>0 without schemeCode | 1.5 | profile/index.ts validation |
| REQ-004 | Retirement projection shows with partial data + coverage flag | 2.1 | retirement-engine.ts |
| REQ-005 | Safety runway/crash compute on current assets | 2.2 | safety-engine.ts |
| REQ-006 | SIP P&L/XIRR compute over priced subset | 2.3 | kpis.ts |
| REQ-007 | No ₹0 flash on cold load; skeleton until session ready | 3 | bootstrap.ts, auth-session-controller.ts, main.ts |
| REQ-008 | Safety engine no FD/EPF double-count | 4.1 | safety-engine.ts |
| REQ-009 | ESOP calculator uses live price | 4.2 | esop/index.ts |
| REQ-010 | Allocation drift works with default targets | 4.3 | state.ts |
| REQ-011 | 80C EPF value persists in portfolio state/backup | 4.4 | state.ts, tax/index.ts |
| REQ-012 | Worker deployed with gold + search routes; docs updated | 5 | worker deploy, docs/master.md, docs/ui.md |
