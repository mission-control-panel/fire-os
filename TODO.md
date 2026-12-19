# TODO and Brainstorm — FIRE OS Updated Improvement List

## Security (P0)

- [x] **S4**: Audit the 24 `dangerouslySetInnerHTML` uses in the bundle. Each needs checking for untrusted input. → done: `docs/reports/S4-innerHTML-audit.md` (source has 1 live `dangerouslySetInnerHTML`, fully escaped; all high-risk legacy `innerHTML` sites escaped; profile/insurance/esop legacy templates are unmounted — fixes are defense-in-depth).
- [x] **S5**: Add regression test with hostile scheme name (`<img onerror=…>`) to `e2e/cas-refresh.spec.ts`. → added, 3/3 pass.
- [x] **S6**: Confirm Firestore rules enforce UID isolation. Rules file and emulator tests missing from zip. → `docs/reports/S6-firestore-rules-audit.md`; 20/20 emulator tests pass (`npm run test:rules:emulator`).
- [x] **S7**: **Assistant data handling** — The Assistant runs on OpenRouter free-model inference. Check provider terms, disclose what leaves browser and where it goes. → `docs/reports/S7-disclosure.md`.
- [x] **S1**: CAS preview XSS — likely resolved (built bundle uses JSX `pdf-preview` React element). Verify in source. → React preview is JSX (safe); legacy innerHTML preview found raw name/PAN/schemeName — now escaped (see S4 report).
- [x] **S8**: Confirm `console.*` never logs holdings, PAN, names, amounts. → `docs/reports/S8-S9-console-localstorage-audit.md`: no PAN/names/tokens; esop/currency `console.log` carry financial values (local console only) — gated-logging recommendation recorded.
- [x] **S9**: Confirm localStorage holds no PAN or raw holdings. → same report: full portfolio state is stored by design (local-first); no PAN, secrets or tokens.
- [ ] **S10**: Firebase web API key in bundle — normal for Firebase web apps. Confirm App Check is enabled. → audit done (`docs/reports/S10-firebase-appcheck-audit.md`): App Check **not enabled**; enabling needs owner's `VITE_FIREBASE_RECAPTCHA_SITE_KEY` + `initializeAppCheck` in `src/lib/firebase.ts` — **owner action**.
- [x] **S11**: Review MCP servers in `.codex/config.toml` (Cloudflare, GitHub, Trello). GitHub token from env var is fine, confirm which servers should be in project config. → `docs/reports/S11-mcp-config-review.md`: no secrets, all three relevant, keep tracked (resolves R5 for `.codex/`).

## Bugs

- [ ] **B1**: Retirement default hardcodes `retirementAge = currentAge + 10` and `lifeExpectancy = 85`, ignoring user's target age. (P1)
- [x] **B2**: Date handling uses `toISOString()` for user-facing dates. UTC dates shift day for IST users 00:00–05:30. → fixed with `localISODate`/`localISOMonth` in `src/lib/formatters.ts`; all user-facing call sites converted (internal UTC cache keys intentionally left).
- [x] **B3**: MF/SIP holdings may be double-counted in both maps. Unverified without source. (P0 verify) → **CONFIRMED (latent)** — `docs/reports/B3-mf-sip-double-count.md`: `totalNetWorth` sums both maps, CAS import only indexes `sip`; trigger needs pre-existing `mf` data. Fix (extend CAS import matching) needs owner approval — changes finance math.
- [x] **B4**: `annualExpenses` is monthly but named as annual. (P2) → settled: renamed to `monthlyExpenses` (U1); key is stored monthly, annual figures derive × 12.
- [ ] **B5**: Auth hydration race and latent bugs (plan Batches C and D) — 21 items open in 2026-12-13 plan. (P1)
- [x] **B6**: No regression test for B2 (date at 00:30 IST). → `src/lib/formatters.test.ts` (00:30 local date + UTC-divergence case); 631/631 tests pass.

## Updates / Refactors

- [x] **U1**: Rename `annualExpenses` to `monthlyExpenses` with migration. (P1) → done: migration in `src/lib/portfolioMigrations.ts`, schema/rules/tests aligned; 637 unit tests + 20/20 emulator rules tests pass.
- [ ] **U2**: Make retirement inputs editable: target age, life expectancy, inflation (6%), expected return (10%), withdrawal rate (4%), step-up (10%). Show defaults and basis. (P1)
- [ ] **U3**: Show conservative, base, and optimistic retirement cases. 10% return is aggressive. (P1)
- [ ] **U4**: Tax rules (LTCG, STCG, indexation) need version and "as of" date, plus review schedule. (P1)
- [ ] **U5**: Expense and holding semantics plan (11 items open). (P1)
- [ ] **U6**: Runtime schema validation plan (13 items open) for backups and imports. (P1)
- [ ] **U7**: Assistant proposals show affected fields, resulting values, assumptions before confirmation. (P1)
- [ ] **U8**: Split 2026-12-13 plan's Batches into tracked issues. (P2)
- [ ] **U9**: Changelog "Unreleased" is very long. Break into release notes at next version. (P2)
- [ ] **U10**: Hardcoded Coorg goal — replaced by `goals: Goal[]` per changelog. Migration remains.
- [ ] **U11**: Fixed ESOP triggers — replaced by `liquidationRules: LiquidationRule[]` per changelog.

## Remove

- [x] **R1**: `dist/` (4 MB build output) committed. Remove, add to `.gitignore`, deploy from CI. (P0) → removed locally, already gitignored; deploy from CI remains a follow-up.
- [x] **R2**: `.reference/myFinance/` — full MIT-licensed project (Copyright Balaji) inside product repo. Move out. If code copied, add attribution. (P0) → removed locally (never tracked). Attribution check for copied code still open if any was copied — not verified.
- [ ] **R3**: `.github/prompts/` (171 files) for brand/banner/design/slide tooling. Unrelated to finance app. Move to separate repo. (P1)
- [ ] **R4**: `.superpowers/sdd/` agent workflow artifacts. Gitignore or remove. (P1)
- [x] **R5**: `.firebase/hosting.*.cache` and `.codex/` config. Gitignore unless intentionally shared. (P2) → `.codex/` reviewed (`docs/reports/S11-mcp-config-review.md`): intentionally shared, keep tracked; `.firebase/` already gitignored.
- [ ] **R6**: `src/presets/personal-plan.ts` — personal preset in product for all users. Replace with neutral starter. (P1)
- [ ] **R7**: `coorg*` migration (`LEGACY_COORG_KEYS`). Keep until confirmed no legacy data remains. (P2)
- [ ] **R8**: `docs/myfinance-adaptation-todo.md`, `GITHUB_AGENT_GOVERNANCE.md`, `SETUP_GITHUB_PROJECTS.md`, `WORKFLOW_EXAMPLES.md` — move to internal repo. (P2)
- [ ] **R9**: Stale/finished plans in `docs/superpowers/plans/`. Archive, mark status on rest. (P2)

## New Features

- [ ] **N1**: "Estimates, not advice" disclaimer on every projection, plus Assistant consent screen. (P0)
- [ ] **N2**: Export all my data and delete all my data (also for Assistant data flow). (P1)
- [ ] **N3**: Show exactly what Assistant sends, with per-request preview. (P1)
- [ ] **N4**: Before/after summary for CAS, CSV, and restore imports. (P1)
- [ ] **N5**: Assumptions panel beside every result. (P1)
- [ ] **N6**: Starter preset chooser, replacing personal preset. (P1)
- [ ] **N7**: Scenario comparison of saved assumptions. (P2)
- [ ] **N8**: PDF or print export of plan summary. (P2)

## Testing & Repo Completeness

- [ ] **T1**: Commit missing root files: `package.json`, `firestore.rules`, `README.md`, `TODO.md`, `worker/`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`, `src/`, `e2e/`. (P0)
- [ ] **T2**: Add unit tests for modules with none (plan, dashboard, watchdog, api/worker, api/firestore, others). (P1)
- [ ] **T3**: Add lint rule flagging `dangerouslySetInnerHTML` and raw `innerHTML` with interpolation. (P1)
- [ ] **T4**: Run `npm run check`, Firestore emulator tests, Playwright in CI, require pass before merge. (P1)
- [ ] **T5**: Add `.gitattributes` to normalize line endings. (P2)

## Keep (Confirmed Strengths)

- K1: Assistant architecture (sanitize, consent, audit, undo, proposals) + read-only tools
- K2: Guest mode and local-first storage
- K3: CAS import with preview, MF Central guided refresh
- K4: Metadata-only CAS import history (privacy-friendly)
- K5: Schema migration on read (liberal in, strict out)
- K6: Playwright e2e coverage across 14 specs
- K7: Changelog discipline and `docs/master.md` system map
- K8: No broker OAuth or custody

## User Requirements — Salaried Professional in India

These are the things a salaried professional with bank accounts, EPF, mutual funds, demat, PPF, home loan, and gold would want in one dashboard.

### Must have

- [ ] **MN1: One net worth number in ₹**, broken down by asset class, with liabilities subtracted. Every asset and liability needs its own row, and the total updates immediately when anything changes. (Partially coded: net worth breakdown exists in `kpis.ts` via `totalNetWorth`; verify the UI presents a single clear total per the spec.)
- [ ] **MN2: Coverage of Indian asset types** — savings/current accounts, FDs/RDs, mutual funds, stocks, EPF/VPF, PPF, NPS, SSY and post office schemes, gold (physical, SGB, gold ETF), real estate, insurance with surrender value, and ESOPs/RSUs. (Most types exist in `src/types/portfolio.ts`; verify the full list is wired into the net-worth breakdown.)
- [ ] **MN3: Loans as liabilities** — home, car, personal, and credit card, with outstanding balance, EMI, rate, and tenure. (Partially coded: `Liability` interface exists; verify the dashboard UI lists them as first-class rows subtracted from net worth.)
- [ ] **MN4: Import without retyping** — mutual fund and demat holdings via consolidated account statements (CAMS/KFintech through MF Central, and NSDL/CDSL). Manual entry for everything else. (CAS import with MF Central exists; verify all asset types have import paths and the “before/after” summary works per S5.)
- [ ] **MN5: Dates that matter, with reminders** — FD maturities, SGB maturity, PPF lock-in and extension, SIP dates, EMI dates, premium due dates, and policy renewals. (Partially coded: `dueDate` on todos and `generateReminders`/`filterReminders` in `modules/plan/reminders.ts`; verify the dashboard trust panel and KPI cards show staleness and due dates.)
- [ ] **MN6: Emergency fund view** — liquid money versus monthly expenses, in months. (Not explicitly visible; add to dashboard.)
- [ ] **MN7: Staleness indicator** — each item shows when it was last updated, so the user knows whether the number is current. (Partially coded: `valuation.staleHoldings`, `valuation.unpricedHoldings`, `meta.status` exist; verify UI surfaces these next to every total.)
- [ ] **MN8: Privacy I can verify** — clear statement of what is stored, where, and whether anything leaves the device. A way to export everything and delete everything. India's DPDP Act is relevant; check compliance position before launch. (Security section S7/S8/S9 — audit needed.)
- [ ] **MN9: Phone-first** — most checks happen on a phone. (Design review; ensure touch targets and layout work on small screens.)

### Want (valuable, not blocking)

- [ ] **W1: Account Aggregator (AA) integration** — consent-based data from banks and other institutions. Confirm which institutions and asset types the AA ecosystem actually covers before relying on it.
- [ ] **W2: Live values** — NAVs for funds, prices for stocks, and gold rates for physical gold and SGBs. (NAV cache with TTL exists; verify refresh logic and whether live feeds are feasible.)
- [ ] **W3: Goals with inflation** — house, child's education, retirement. Each goal in ₹ today and in future value, with the monthly amount needed. (Retirement engine exists; verify goal-wizard flow and inflation passthrough.)
- [ ] **W4: What-if tools** — prepay the home loan or invest the extra money, SIP step-up, and how a market drop would affect net worth. (Partial in retirement engine; extend or add dedicated what-if module.)
- [ ] **W5: Allocation against a target** — equity, debt, gold, and real estate versus target mix, with a note on drift. Informational only. (Partially coded: `analyzeAllocationDrift` in `safety-engine.ts`; verify dashboard UI presents it.)
- [ ] **W6: Tax-lot tracking** — purchase dates for equity and debt, so short-term vs long-term gains can be seen. Tax rules change, so the app should show the rule version and "as of" date. (Updates U4 — tax rules versioning needed.)
- [ ] **W7: ESOP/RSU valuation** — vesting schedule, exercise cost, and tax impact. (ESOP engine exists in `esop/index.ts`; verify the UI shows all fields.)
- [ ] **W8: Family view** — assets held jointly or by a spouse or dependents. (Not present; would require schema changes, lower priority.)
- [ ] **W9: Custom categories** — user should be able to add an asset type the app doesn't list, and choose how it's valued (manual, NAV, market price, or a growth rate). (Partially coded: `OtherHolding` exists; verify the UI makes it easy to add new categories.)

### Not required (for now)

- [ ] **N1: Crypto tracking beyond manual entry.** Tax treatment is specific; wait for SEBI/IRAS guidance.
- [ ] **N2: International assets and forex (LRS).** Out of scope for India-only first version.
- [ ] **N3: Stock picks, buy/sell signals, or “best fund” rankings.** Data and user decision only.
- [ ] **N4: Bank SMS or email parsing for expenses.** Privacy risk; add later if at all.
- [ ] **N5: Bill payments, banking actions, or trading from the app.**
- [ ] **N6: Social features.**
- [ ] **N7: AI chat as the main interface.** Optional helper only; numbers and charts come first.

### Design note

The dashboard should be **schema-driven**, not hardcoded. Each asset or liability type should be defined by a few fields: name, category, liquidity (instant, days, locked), tax bucket, and valuation method. Once that exists, adding PPF, a new insurance policy, or a friend's chit fund becomes configuration, not a code change.

**UI/UX process rule:** Before starting any UI work (screen, component, form, color, typography, layout, accessibility), invoke the **`ui-ux-pro-max`** skill to validate the plan against `docs/UI-UX.md` (design guideline) and `docs/ui.md` (token spec) before coding. Document the skill check in your implementation plan. Cross-check selector changes against `docs/master.md` §8 (`id`/`data-testid` contracts preserved).

Gaps I identified while mapping the above to the source:

1. **MN8** — Privacy verification and export/delete controls (security items S7/S8/S9).
2. **MN6** — Emergency fund view on the dashboard.
3. **W1** — AA integration (confirm coverage).
4. **W2** — Live NAV/stock price refresh.
5. **W6** — Tax-lot "as of" date and rule version (U4).
6. **Custom categories UI** — make `OtherHolding` easy to add new asset types.
7. **U-IX compliance** — review all UI changes against `docs/UI-UX.md` and `docs/ui.md`. Every screen must pass: one primary action in accent colour, no bare "Unavailable"/"0", money totals show basis+date, mobile at 360/390px, text at 200% system size, contrast in both themes, icon-only controls have labels, destructive actions have confirmation. Document the ui-ux skill check in every implementation plan.
8. **Topbar status chip** — add data health chip to Home screen ("Up to date", "3 items to review", "Last updated 12 Dec") per 5.2 trust pattern.
9. **Empty-state patterns** — ensure every screen follows 5.1 (reason + action, no bare dash/Unknown/0%). Especially: Money list, Settings, Calculator, Assistant.
10. **Draft goal/plan forms** — follow 5.5 add-data pattern (single "+ Add" entry, type picker, CAS first for MF). Confirm forms have confirmation+save patterns per 5.6, with clear consequences for destructive actions.

## Top Priorities Now

1. **T1**: Upload `src/`, `worker/`, `firestore.rules`, `package.json`, `README.md` — everything depends on them
2. **S4**: Audit 24 `dangerouslySetInnerHTML` uses
3. **S7**: Check OpenRouter free-tier data terms, disclose them
4. **B3**: Confirm or rule out MF/SIP double-count
5. **S5**: Add hostile-name CAS e2e test
6. **S6**: Verify Firestore rules and emulator tests
7. **N1**: Add disclaimer and consent screen
8. **R1 & R2**: Remove `dist/` and move `.reference/myFinance/` out, with licence attribution if code copied
9. **B1 & U2**: Make retirement age and assumptions editable
10. **B2 & B6**: Fix UTC date shifting, add regression test