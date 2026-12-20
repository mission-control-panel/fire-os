# FIRE OS × myFinance (FinFolio) — Comparative Analysis & Adaptation TODO

> **Status:** Implemented 2026-12-12 (P0/P1/P2 below; see `docs/master.md` feature map). Reject list (§7) intentionally not implemented.
> **Date:** 2026-12-12
> **Reference clone:** `.reference/myFinance/` (gitignored, never commit — see §9)
> **Reference repo:** https://github.com/balajiregt/myFinance (MIT, © Balaji)
> **FIRE OS license note:** `package.json` says ISC, no `LICENSE` file at root. Reference is MIT — copying code is legally fine *if* attribution is kept, but see §8 before copying anything verbatim.

---

## 1. Executive summary

| | FIRE OS (this repo) | myFinance / FinFolio (reference) |
|---|---|---|
| Shape | TypeScript + React 19 + Vite SPA, modular (`src/app`, `src/core`, `src/lib`, `src/modules`) | Single-file app: `index.html` 11,472 lines + small `assets/*.js` helpers |
| Size | 216 files in `src/`, ~35,274 LOC (ts/tsx/css/html), 68 unit-test files + 13 Playwright specs + worker tests | 53 files total, ~13,690 LOC, of which `index.html` alone is 11,472 lines (282 functions) |
| Backend | Firebase Hosting + Firestore (`users/{uid}/portfolio/state`) + Cloudflare Worker (Assistant + market proxy) | None required. `localStorage` + optional Supabase backup; zero-dep Node `server.js` only for broker proxy (Fly.io) |
| Auth | Firebase Auth, UID-scoped storage, guest mode | Optional Supabase email/pass or anonymous passphrase; app works with no account |
| Data contract | Strict Zod `persistedPortfolioSchema`, allowlisted keys, migrations, merge logic, Firestore rules | ~70 ad-hoc `mypf_*` localStorage keys, JSON.parse/stringify, no schema |
| Calculations | Tested pure engines: XIRR, FIFO ledger (paise/micro-units), tax-lot LTCG, retirement, safety/crash, SWP, scenario modeler | Mostly inline UI math; few pure helpers (`assets/finance-core.js`, `gold-history.js`); several features are empty stubs (see §5) |
| AI | Worker-proxied OpenRouter free models, sanitized context, consent flag, proposal review + reauth + undo | BYO-key in browser (Gemini/Claude/OpenAI/OpenRouter/Ollama), 7 one-click modules + chat, keys in localStorage |
| Tests/CI | Vitest + Playwright + worker tests + `npm run check` gate; 3 workflows (quality, deploy, governance) | `node --test` (11 test files, several tiny), 1 security workflow, gitleaks + security-gate scripts |
| Deploy | Firebase Hosting (`dist/`) + Worker deploy | Open HTML file / `node server.js` / Fly.io (~$3.60/mo static IP) / Vercel / GitHub Pages |

**Bottom line:** FinFolio is broader in *asset-class coverage and lifestyle features* (gold, post-office, real estate, loans, budget/Gmail, reminders, broker sync). FIRE OS is far stronger in *engineering rigor* (types, validation, tests, sync correctness, privacy boundary for AI, tax/ledger math). The right move is **adapt ideas and data shapes into FIRE OS patterns — do not port the single-file architecture, storage model, or BYO-key AI model.**

Highest-value adaptations (detail in §6):

1. **Typed asset trackers FIRE OS lacks:** SGB + physical gold, RD, PPF/SSY/NSC/MIS, NPS/VPF, structured loans/EMI, real-estate holding — as new persisted sections with schema + CSV + net-worth wiring, not as `otherHoldings` free text.
2. **Reminders hub** derived from existing dates (FD maturity, insurance renewal, tax calendar, SWP, goals) — FIRE OS already has most source data; FinFolio shows the UX.
3. **Wire up already-built-but-unmounted FIRE OS engines** before building anything new: `scenario-lab` (6 of 7 functions have no UI), `investment-analytics` (no non-test importer).
4. **Budget vs actual + expense categorization** on top of the existing expense tracker (currently SWP-centric, 6 hardcoded categories).
5. **Gold pricing via Worker** (spot → INR/gram, purity) feeding SGB/physical-gold valuation — reuse FIRE OS market-proxy pattern, not browser-direct calls.

Explicitly **reject** (detail in §7): single-file architecture, Supabase sync, BYO API keys in localStorage, Gmail+LLM expense parsing (privacy + cost), Telegram/WhatsApp agent add-on, Leaflet/Overpass real-estate AI grading, broker OAuth proxy (SEBI static-IP hosting burden), fund discovery/verdicts as AI opinion.

---

## 2. FIRE OS — current state (evidence)

### 2.1 Routes & modules

Routes (`src/app/routes/route-meta.ts`, source of truth): `/` (profile, alias `/profile`), `/dashboard`, `/portfolio`, `/calculators`, `/insurance`, `/plan`, `/goals`, `/esop`, `/assistant`.

Modules (`src/modules/`): `analytics`, `api`, `assistant`, `auth`, `calculators` (+`tax`), `dashboard`, `esop`, `financial-safety`, `insurance`, `plan`, `profile`, `retirement`, `trackers`, `ui`, `watchdog`. React shell in `src/app/` (dashboard + portfolio migrated; profile/calculators/insurance/plan/esop/assistant still legacy-mounted via `FeatureRegistry` bridge — see `docs/master.md`).

### 2.2 Persisted state

`PERSISTED_STATE_KEYS` (`src/types/state.ts`): `profile, mf, fd, epf, sip, esop, bonds, otherHoldings, liabilities, demat, nav, niftyHigh, niftyData, currencyRates, marketHistory, eurInr, eurInrData, alphaTrackerData, goals, fundBuckets, watchdogRules, swpSchedule, taxCalendar, expenses, transactionLedger, netWorthHistory, completedActions, achievedMilestones, insurance, esopDetails, liquidationRules, assistant, casImports`.

Holding shapes today (`src/types/portfolio.ts`):

- `Holding { amount, currency, earlyRedemptionPenaltyRate? }` — used for `fd`, `epf`, `bonds` maps. **No maturity date, rate, bank, or compounding fields.**
- `OtherHolding { name, amount, annualReturn }` — generic custom assets (this is where a rental property or gold would land today, with no structure).
- `Liability { name, amount }` — **no EMI, rate, tenure, or due date.**
- `DematHolding { isin, quantity, currentValue, name }` — from CAS import.
- `SIPFund { name, schemeCode?, bucketId?, units, startDate (YYYY-MM), monthlyAmount, costBasis? }`.
- `expenses: Array<{ date, category, amount, linkedToSWP, idempotencyKey? }>` (`src/modules/trackers/expense-tracker.ts`).

### 2.3 Calculators page today (the attached screenshot's page)

`src/modules/calculators/index.ts` renders exactly five sections:

1. Market Crash Simulator (crash protocol via `financial-safety/safety-engine.ts`)
2. Emergency Runway Calculator
3. SIP Pause Impact Calculator
4. SWP Scheduler (`swp-scheduler.ts`, FIFO preview + idempotent recording)
5. Scenario Comparison (A/B FIRE-age via `scenario-modeler.ts`: `calculateFIAge`, `calculateCoastFire`, `compareFIScenarios`)

Plus tax module (`src/modules/calculators/tax/`: `tax-lot-engine.ts`, `ltcg-planner.ts`) mounted from calculators.

**Built but not (fully) surfaced:**

- `scenario-lab.ts` exports 7 pure functions — `projectInflation`, `debtPayoffMonths`, `fdLadderValue`, `rentVsBuy`, `salaryGrowth`, `seededMarketStress`, `withdrawalSequenceRisk` — but `calculators/index.ts` only wires `projectInflation` (ids `scenario-lab-amount/rate/years`). The other six have **zero UI callers**. This is the cheapest calculator win available: the math + tests (`scenario-lab.test.ts`) already exist.
- `src/modules/analytics/investment-analytics.ts` (currency/sector exposure, concentration, fund overlap, expense ratios, risk) has **no non-test importer** — engine exists, no surface.
- `src/modules/watchdog/fund-manager-alerts.ts` (`checkWatchdogRules`) is referenced via feature ports / plan / assistant proposal paths but has no dedicated alerts UI.

### 2.4 Strengths to preserve (do not regress)

- Zod-validated persistence + `normalizePersistedState()` + `migratePersistedData()` at every read boundary; Firestore rules validate independently.
- `transactionLedger` (paise/micro-units, FIFO `reconcileLedger()`, preview-first import with dedupe + rollback snapshot) backing `/portfolio`.
- Market data via Worker proxy with caches/TTL/stale-fallback (`src/modules/api/`); bounded `marketHistory` cache.
- Assistant privacy boundary: sanitized context, `sendExactFigures` opt-in (default false), Worker-side token verification + Zod policy (`shared/assistant-policy.js`), proposal review bound to identity scope + state fingerprint, reauth for high-value changes, undo.
- Test depth: 68 Vitest files, 13 Playwright specs, worker tests, `npm run check` fast gate. Any adaptation must meet this bar (see `AGENTS.md`).

---

## 3. myFinance / FinFolio — current state (evidence)

### 3.1 Shape

- `index.html` (11,472 lines, 282 functions, 170 inline `onclick=`, 133 `innerHTML` sites, 34 `alert()` calls, 216 `localStorage` references) + `assets/finance-core.js` (140 lines, deterministic gold/savings accounting), `assets/finance-ui.js` (190), `assets/gold-history.js` (190), `assets/bot-transactions.js` (102), `assets/finance-bridge.js` (20), `assets/finfolio.css` (74).
- `server.js` (130 lines, zero-dep Node) + `api/broker-auth.js` (253), `api/broker-proxy.js` (172), `api/gold-rates.js` (59, Tanishq 22K scraper).
- `jobs/finance_records.py` (105) — Python reader shared with the (private, paid) Telegram/WhatsApp agent add-on.
- Pages (`page-*` divs): `overview, mf, sharesave, gold, deposits, po, planner, budget, retire, realty, insurance, loans, settings` (+ broker merged into MF tab).

### 3.2 Feature inventory (from README + code)

| Area | FinFolio features |
|---|---|
| Overview | Net worth across 10 asset classes, allocation donut, diversification score, BROKER/MANUAL source badges, dark/light |
| MF | Broker-synced + manual funds, AMFI NAV via mfapi.in, curated discovery picks, custom fund + ISIN, fund verdicts (HOLD/WATCH/SWITCH, 90-day review), dip alerts, SIP plans, monthly investment log/planner |
| Sharesave | ESPP/RSU/ESOP/Bonus, multi-currency dividends (USD/INR/GBP/EUR), vesting, salary % config, Finnhub live price |
| Gold | SGB tranches (spot-derived price, 2.5% interest), physical gold (weight, 14K–24K purity, storage location, photo URL), duty/GST %, Tanishq 22K history graph |
| Deposits | FD (multi-bank, maturity countdown), RD (monthly, multi-bank) |
| Post Office | PPF, SSY, NSC, MIS with scheme notes, maturity/interest |
| Retirement | EPF/VPF/NPS accounts, employer match, compound projection table (5–30 yrs) |
| Real Estate | Plot/Flat/House/Commercial/Farmland, purchase/current value, CAGR, Leaflet+OSM map, Overpass infrastructure scan (20 km), AI geospatial grade/SWOT |
| Insurance | Term/Endowment/ULIP/MoneyBack/Health/WholeLife, premium + renewal tracking, nominee |
| Loans | Home/Car/Education/Personal/Gold/LAP/CreditCard, EMI, outstanding, prepayment calculator |
| Budget | 5 sub-tabs (Overview/Transactions/Savings/Planning/Trends), planned-vs-actual, Gmail sync (HDFC InstaAlerts → LLM parse → categorize), donut + filters, CSV export |
| Reminders | Auto-generated from insurance/loans/FD/RD/SIP + custom recurring reminders; overdue/30d/90d filters; feeds Telegram agent |
| AI assistant | Floating bubble, 7 one-click modules (portfolio, market mood, lumpsum timing, gold/silver, FD-vs-debt, tax harvesting, real estate) + free chat; Gemini/Claude/OpenAI/OpenRouter/Ollama; cached results, `.txt` export |
| Export for AI | Full JSON snapshot + market context + suggested prompts (for local Ollama/LM Studio) |
| Broker | HDFC Securities OAuth (Zerodha/Angel/Groww/Upstox "coming"), holdings auto-classified (stocks/MF/SGB/ETF/bonds), ISIN→AMFI resolution; requires Fly.io static IP (SEBI Apr 2026) |
| Sync | Optional Supabase (email/pass or anonymous passphrase), 3s debounce auto-sync, manual push/pull, RLS |
| Alerts add-on | Private paid agent: PUSH cron digests (morning, reminders, gold, index moves, weekly, tax) via Telegram; PULL chat via OpenClaw + local Qwen 3 4B/Ollama |

### 3.3 Caveats found in code (important before adapting)

- **20 empty stub functions** in `index.html`: `saveSGB, calcSGB, switchFPTab, filterDiscovery, loadDiscoveryNAVs, renderDiscovery, addDiscFund, removeDiscFund, buildMFLogFundDropdown, toggleCustomFund, addMFLog, updatePlannerPills, buildPlanTable, buildLogFundDropdown, addLog, renderLogs, renderBudgetTrends, saveBudgetSnapshot, renderBudgetHistory, exportBudgetCSV`. Some behavior moved to `assets/finance-ui.js` (budget/gold-scheme UI), but MF discovery, planner log table, and budget trends/history/CSV export appear **non-functional in the shipped file** (`renderDiscovery`/`saveSGB`/`calcSGB` occur only at definition). Treat README claims for those as aspirational.
- No schema validation: ~70 `mypf_*` keys, `JSON.parse` without guards in most paths; money as float rupees (vs FIRE OS paise integers in ledger).
- AI keys stored in `localStorage` (`mypf_gemini_key`, `mypf_openai_key`, `mypf_openrouter_key`, `mypf_apikey`, `mypf_finnhub_key`) and called browser-direct — convenient, but leaks via any XSS and violates FIRE OS's server-side-secret rule.
- Tests are thin: `finance-core.test.js` 23 lines, `gold-rates.test.js` 7, `auto-sync.test.js` 6, `sync-contract.test.js` 11. No type checking, no lint gate comparable to FIRE OS.
- Roadmap still open: other brokers, multi-bank Gmail, mobile app.

---

## 4. Side-by-side capability matrix

Legend: ✅ full · 🟡 partial/generic · ❌ absent · ⭐ FIRE OS ahead · 🔵 FinFolio ahead

| Capability | FIRE OS | FinFolio | Notes |
|---|---|---|---|
| Net worth + allocation | ✅ ⭐ | ✅ | FIRE: tested KPIs, attribution, trust panel. FinFolio: donut + diversification score (idea worth borrowing, §6 P2-8) |
| Mutual funds + SIP | ✅ ⭐ | ✅ | FIRE: CAS/CSV import, NAV via Worker, XIRR, watchdog rules. FinFolio: discovery picks (stub), verdicts, dip alerts |
| Demat stocks | ✅ (CAS) | ✅ (broker) | FIRE: CAS PDF import. FinFolio: HDFC OAuth auto-fetch |
| FD | 🟡 amount only | ✅ 🔵 | FIRE `Holding` has no rate/maturity/bank. FinFolio: multi-bank + maturity countdown |
| RD | ❌ | ✅ 🔵 | No RD section in FIRE OS |
| EPF | 🟡 amount only | ✅ | FIRE: `epf` map of `Holding`. FinFolio: retirement accounts w/ rate + projection |
| NPS/VPF | ❌ | ✅ 🔵 | Absent in FIRE OS |
| SGB | ❌ | ✅ 🔵 | Absent in FIRE OS (word search: 0 hits) |
| Physical gold | ❌ | ✅ 🔵 | Absent in FIRE OS; `gold` fund bucket exists but no bullion/jewellery tracking |
| PPF/SSY/NSC/MIS | ❌ | ✅ 🔵 | Absent in FIRE OS |
| Bonds | 🟡 amount only | 🟡 (broker-classified) | Both thin; FIRE has `bonds` map |
| Real estate | 🟡 via `otherHoldings` | ✅ 🔵 | FIRE: name/amount/annualReturn only. FinFolio: type, CAGR, map, AI grading |
| Loans/EMI/prepay | ❌ (`Liability{name,amount}`) | ✅ 🔵 | FIRE has no EMI/rate/tenure/prepay |
| Insurance | ✅ ⭐ | ✅ | FIRE: gap analyzer + lifecycle + employer/personal. FinFolio: broader policy-type list + nominee + premium schedule |
| ESOP/RSU/ESPP | ✅ ⭐ | ✅ | FIRE: typed grants, vesting, liquidation rules, concentration. FinFolio: sharesave salary-% + multi-currency dividends |
| Budget (planned vs actual) | ❌ | ✅ 🔵 | FIRE: expenses list only, no budget targets |
| Expense tracking | 🟡 | ✅ 🔵 | FIRE: SWP-linked tracker, 6 categories, dashboard widget. FinFolio: full transactions + Gmail auto-sync + filters |
| Reminders/alerts hub | ❌ | ✅ 🔵 | FIRE: backup reminder + plan actions only. FinFolio: auto reminders from 5 sources + custom |
| Retirement projection | ✅ ⭐ | 🟡 | FIRE: `retirement-engine` (liquid vs restricted, tax-aware). FinFolio: simple compound table per account |
| FIRE/coast/scenario | ✅ ⭐ | ❌ | FIRE: FI-age, coast, A/B compare, crash protocol, SWP, SIP pause. FinFolio: none (lumpsum-timing is AI opinion) |
| Tax (LTCG harvest) | ✅ ⭐ | 🟡 (AI module) | FIRE: tax-lot engine + planner. FinFolio: LLM advice incl. 80C/regime |
| Rebalancing | ✅ | 🟡 (AI advice) | FIRE: drift vs user targets (>5pp). FinFolio: no engine |
| Analytics (overlap/concentration/ER) | 🟡 engine, no UI ⭐ | ❌ | FIRE engine built + tested, unmounted |
| Scenario lab (inflation/debt/FD-ladder/rent-buy/…) | 🟡 1 of 7 wired ⭐ | ❌ | FIRE math exists; UI missing |
| Broker auto-sync | ❌ (CAS instead) | ✅ 🔵 (HDFC only) | FIRE deliberately uses CAS/CSV; broker needs static-IP hosting |
| Gmail expense sync | ❌ | ✅ 🔵 (HDFC only) | Privacy/cost trade-offs — see §7 |
| AI assistant | ✅ ⭐ (guarded) | ✅ (BYO-key, broad) | FIRE: safe writes + undo. FinFolio: 7 one-click analyses + geospatial |
| Export profile for AI | 🟡 (JSON backup/CSV) | ✅ 🔵 | FinFolio: AI-ready snapshot + prompts. FIRE backup is restore-oriented |
| Cloud sync | ✅ ⭐ Firestore | ✅ Supabase | FIRE: envelope + merge + rules. FinFolio: per-key upsert |
| Offline/single-file | ❌ (needs build/host) | ✅ 🔵 | FinFolio opens as HTML file; FIRE needs Vite build |
| Tests/CI/types | ✅ ⭐ | 🟡 | FIRE: 68+13+worker. FinFolio: thin node tests |

---

## 5. What to adapt — prioritized TODO

Priority key: **P0** = do first (cheap, high value, mostly wiring existing code) · **P1** = next (new typed sections) · **P2** = later/optional · **REJECT** = §7.

Effort: S ≤1 day · M = 2–4 days · L = 1–2 weeks. Every item: schema + migration + CSV + Firestore rules + tests + docs (`master.md`/`ui.md`/`backend.md`) per `AGENTS.md`. Validation gate for shared/user-facing work: `npm run lint && npm run format:check && npm run build && npm test` (+ `test:e2e` for selector changes, `test:worker` for Worker changes).

### P0 — Wire up what FIRE OS already built (no new math)

- [ ] **P0-1 · Finish Scenario Lab UI** — `src/modules/calculators/scenario-lab.ts` (debt-payoff, FD-ladder, rent-vs-buy, salary-growth, seeded stress, withdrawal-sequence) + `scenario-lab.test.ts` exist; only `projectInflation` is wired in `calculators/index.ts`. Add one card per function reusing existing handlers/ids pattern. *Inspiration: FinFolio proves users want these everyday calculators; FIRE OS already has correct implementations.* Effort: **S**. Files: `src/modules/calculators/index.ts`, `styles.css`; e2e smoke.
- [ ] **P0-2 · Mount investment analytics** — `src/modules/analytics/investment-analytics.ts` has no non-test importer. Surface concentration/overlap/expense-ratio/currency/sector on Dashboard or Calculators (read-only, "insufficient data" states already modeled). Effort: **S–M**. Files: dashboard route or calculators; keep engine pure.
- [ ] **P0-3 · Reminders hub (derived, read-only v1)** — Aggregate existing dates into one list: FD maturity (needs P1-1 dates; until then: insurance renewal from `insurance-planning.ts` lifecycle, `taxCalendar` harvest dates, SWP schedule, goal deadlines, watchdog alerts). FinFolio's `generateAutoReminders()` + overdue/30d/90d filters are the UX reference; implement as pure function over `FireOSState` + tests, render in Plan/Dashboard. No new persisted section for v1. Effort: **M**. New: `src/modules/plan/reminders.ts` (+test); UI in Plan.
- [ ] **P0-4 · Diversification/concentration score on Dashboard** — Borrow FinFolio's single-number idea but compute from FIRE OS `concentration()` (P0-2) with explicit formula + assumptions text (per existing TODO "explain assumptions beside results"). Effort: **S** after P0-2.

### P1 — New typed asset/liability sections (the real FinFolio gap)

Design rule for all P1 items: **typed section + Zod schema + migration + CSV round-trip + net-worth inclusion + Firestore rules**, following `fd`/`demat` precedent. Do *not* stuff into `otherHoldings`. Money: follow existing `Holding` float-rupee convention for these sections (ledger paise is for transactions; mixing would be a bigger migration — flag as explicit decision).

- [ ] **P1-1 · FD/RD detail** — Extend/replace bare `fd: Holdings` with `{ bank, amount, ratePercent, startDate, maturityDate, compounding, payout }` and add `rd` section `{ bank, monthlyAmount, ratePercent, startDate, maturityDate, monthsPaid }`. Maturity countdown + interest preview (reuse `fdLadderValue`). Migrate existing `fd` amounts losslessly (amount preserved, new fields optional/defaulted). Effort: **M**. Files: `src/types/state.ts`, `src/types/portfolio.ts`, `src/lib/portfolioCsv.ts`, `src/lib/merge.ts`, `firestore.rules`, profile UI, dashboard KPIs.
- [ ] **P1-2 · Gold: SGB + physical** — New `gold` section: SGB tranches `{ tranche, issueDate, maturityDate, grams, purchasePrice }` valued at live spot (P1-6) + 2.5% p.a. interest accrual display; physical `{ type (coin/bar/jewellery), grams, purityKarat, purchasePrice?, storageLocation?, photoUrl? }` valued at purity-adjusted spot (`pureGrams = grams × karat/24`, per FinFolio `addPhysicalGold`). Effort: **M–L** (pricing dependency). Files: types/schema/CSV/rules/profile/dashboard + Worker gold endpoint (P1-6).
- [ ] **P1-3 · Post Office + NPS/VPF** — New `govSchemes`/`retirementAccounts` sections: PPF/SSY/NSC/MIS `{ scheme, balance, ratePercent, startDate, maturityDate, annualDeposit? }` with FinFolio's scheme notes as static help text; NPS/VPF `{ accountType, balance, monthlyContribution, ratePercent, startDate }` feeding existing `retirement-engine.ts` (which already separates restricted assets — NPS tier/EPF must map to restricted, not liquid). Effort: **M**. Also fixes today's bare `epf: Holdings` (migrate into retirement accounts or extend in place — decide in spec).
- [ ] **P1-4 · Structured loans** — Extend `Liability` to `{ name, amount (outstanding), principal?, annualRatePercent?, emiAmount?, tenureMonths?, startDate?, dueDay? }` (all optional except name/amount for backward compat). Add EMI/prepayment calculator (pure function + tests): outstanding after prepay, interest saved, tenure shortened. Net-worth math unchanged (still subtract outstanding). Effort: **M**. Files: types/schema/CSV/rules/profile + calculator card (reuse `debtPayoffMonths` from scenario-lab).
- [ ] **P1-5 · Real-estate holding type** — Promote property out of `otherHoldings`: `{ name, kind (plot/flat/house/commercial/farmland), purchasePrice, purchaseDate?, currentValue, city? }` with CAGR display. **No map, no AI grading in v1** (see REJECT R-5). Effort: **S–M** (mostly schema/UI; valuation stays manual like today).
- [ ] **P1-6 · Gold spot pricing via Worker** — New Worker `/api/market/gold` endpoint (spot USD/oz → INR/gram via existing FX cache; Cache-API TTL + stale fallback, mirroring Nifty/NAV pattern in `worker/src/index.ts`). Browser never calls gold-api.com directly. Tanishq 22K scraping (`api/gold-rates.js`) is fragile — skip; spot-derived 24K/22K is enough for valuation. Effort: **M**. Files: `worker/src/index.ts` (+test), `src/modules/api/` client, `docs/backend.md`.

### P1 — Everyday-money features

- [ ] **P1-7 · Budget targets + planned-vs-actual** — Add `budgets: Record<category, monthlyAmount>` (or extend expenses section) and a Budget card: planned vs actual per category, savings rate (already computed in `health-status.ts`). Build on existing `expenses` + dashboard `CashflowSummary` widget; do not import FinFolio's stubbed trends/history code. Effort: **M**. Files: types/schema/CSV/rules, `trackers/expense-tracker.ts` (fix `calculateExpenseRate` month math while there — it currently averages per-entry, not per-month), dashboard/plan UI.
- [ ] **P1-8 · Expense categories + filters** — Replace 6 hardcoded `EXPENSE_CATEGORIES` in `widgets.tsx` with user-extensible categories + category/payment filters and donut (Recharts already present). Manual entry only (no Gmail — R-3). Effort: **S–M**.
- [ ] **P1-9 · Monthly investment log** — FinFolio's planner log is stubbed upstream, but the *idea* fits FIRE OS's ledger: surface SIP/lumpsum log entries from `transactionLedger` (already paise-accurate) as a monthly planner view instead of a new store. Effort: **S–M**. Files: `/portfolio` route + dashboard widget.

### P2 — Optional / later (only with observed need, per `TODO.md` trigger policy)

- [ ] **P2-1 · AI-ready profile export** — One-click sanitized JSON snapshot for external/local LLMs (FinFolio `exportProfileForAI`), reusing Assistant `sanitize.ts` allowlist so exact-figure consent semantics carry over. Must respect `sendExactFigures` default-off. Effort: **S**.
- [ ] **P2-2 · One-click Assistant analyses** — FinFolio's 7 modules as *deterministic tool calls* (FIRE OS already has `src/lib/assistant/tools.ts`: portfolio summary, drift, runway, retirement, goals, insurance gap) presented as buttons that prefill/send. No new LLM modules; no market-mood/lumpsum-timing opinion prompts. Effort: **S–M**.
- [ ] **P2-3 · Fund verdicts (deterministic)** — HOLD/WATCH/SWITCH-style cards computed from existing signals (watchdog rules, alpha tracker, expense ratio, drift) with stated rules — never LLM opinion. Only if P0-2 analytics surface shows users asking this. Effort: **M**.
- [ ] **P2-4 · Dip alerts** — Extend `nifty-monitor` + crash protocol: monthly-baseline dip % (FinFolio `checkLumpsumTrigger`) as dashboard banner. FIRE OS crash levels already cover deployment triggers; this is a smaller nudging variant. Effort: **S**.
- [ ] **P2-5 · Sharesave salary-% config** — FinFolio ESPP/ShareSave salary-% + multi-currency dividend fields as optional inputs on existing ESOP grants (`equity-planning.ts`). Effort: **S**.
- [ ] **P2-6 · Source badges** — `manual | CAS | CSV | ledger` provenance badge per holding (FinFolio BROKER/MANUAL analogue) using existing import provenance (`casImports`, ledger source). Effort: **M** (touches many render paths).

---

## 6. What to remove / retire in FIRE OS

Nothing in FIRE OS should be removed *because FinFolio lacks it* — FinFolio lacks FIRE OS's best parts. Removals below are justified by FIRE OS's own evidence (dead/unwired code), independent of the reference:

- [ ] **Rmv-1 · Decide on `investment-analytics` + `scenario-lab` unwired code** — Either mount (P0-1/P0-2) or delete. Keeping tested-but-unreachable engines is the worst option. (No code removed by this analysis.)
- [ ] **Rmv-2 · Legacy bridge debt** — `FeatureRegistry` + `#legacy-tabs` containers for profile/calculators/insurance/plan/esop/assistant remain until React migration completes (already tracked in `docs/master.md`: "retired in the final migration PR"). FinFolio comparison reinforces: finish migrating Calculators/Profile to React before adding P1 sections there, or P1 UI lands twice.
- [ ] **Rmv-3 · `calculateExpenseRate` per-entry averaging** — `src/modules/trackers/expense-tracker.ts` divides total by entry count and labels it monthly average; wrong with multiple entries/month. Fix under P1-7, don't carry forward.
- [ ] **Rmv-4 · Duplicate `escapeHtml`** — Already noted in `TODO.md` (3 copies); consolidate opportunistically when touching calculators/profile, not as a standalone refactor.

**Explicitly keep** (FinFolio absence is not a reason to cut): transaction ledger + `/portfolio` workspace, CAS import, tax-lot LTCG engine, retirement engine, crash protocol, SWP scheduler, Assistant proposal/reauth/undo flow, Firestore envelope sync, Worker market proxy.

---

## 7. What NOT to adapt (reject list)

| # | FinFolio feature | Why reject for FIRE OS |
|---|---|---|
| R-1 | Single-file `index.html` architecture, inline `onclick`, `innerHTML` rendering | FIRE OS has types/tests/CI; porting this style would destroy validation. Adapt *features*, never *structure*. |
| R-2 | Supabase sync (per-key upsert, anonymous passphrase) | FIRE OS Firestore envelope + merge + rules is strictly stronger. Second sync backend = permanent divergence. |
| R-3 | Gmail expense sync + LLM parsing (HDFC InstaAlerts) | Sends bank-email contents to a browser-held LLM key; HDFC-only; parsing correctness unverifiable; privacy posture conflicts with Assistant sanitization boundary. Manual/CSV expense entry (P1-8) covers the need safely. |
| R-4 | BYO AI keys in localStorage (Gemini/Claude/OpenAI/Ollama browser-direct) | Keys leak via XSS; FIRE OS rule is server-side secrets only (`OPENROUTER_API_KEY` in Worker). Ollama-local is the only sympathetic case — still conflicts with Worker-mediated consent/audit. Skip. |
| R-5 | Real-estate Leaflet map + Overpass scan + AI geospatial grade/SWOT | Novelty feature; coordinates leave device to third parties; LLM property grading is unaccountable advice. P1-5 keeps manual valuation only. |
| R-6 | Broker OAuth proxy + Fly.io static-IP hosting (HDFC; Zerodha/Angel "coming") | SEBI static-IP requirement forces paid always-on hosting; credential custody burden; FIRE OS CAS/CSV import already covers holdings without custody. Revisit only if CAS stops being viable. |
| R-7 | Telegram/WhatsApp agent (PUSH cron + PULL OpenClaw/Ollama), private paid add-on | External messaging of financial data, extra infra (VPS/cron/Ollama), not in this repo's license scope to copy. In-app reminders (P0-3) cover the user need. |
| R-8 | Fund discovery/curated picks + AI fund verdicts/market-mood/lumpsum-timing | Discovery is stubbed upstream; verdicts/mood are LLM opinion without stated rules. FIRE OS deterministic analytics (P0-2/P2-3) are the accountable version. |
| R-9 | `server.js` zero-dep Node server, Docker/Fly/Vercel/GitHub-Pages deploy paths | FIRE OS deploy (Firebase + Worker) is already automated in CI. No second runtime. |
| R-10 | Bot-owned Supabase keys (`bot_txns_YYYY-MM`, `bot_gold_history`) + VPS bot | Depends on R-3/R-7 infrastructure that doesn't exist here. Gold history, if wanted, comes from Worker market cache (P1-6). |

---

## 8. Risks & constraints for any adaptation

1. **License hygiene:** FinFolio is MIT (© Balaji, 2026) — reuse of *ideas* needs no attribution; verbatim code/data (e.g., `PO_INFO` scheme notes, Tanishq parser) should carry MIT attribution and a `LICENSE` note. FIRE OS currently declares ISC with no `LICENSE` file — resolve that before copying text/code.
2. **Persisted-state growth:** Each P1 section adds Firestore payload. Watch the 750 KB warning / 1 MiB ceiling (`docs/master.md`); keep sections bounded (caps in Zod, like `marketHistory`).
3. **Firestore rules budget:** ESOP detail is already capped at one record due to rules expression limits — new sections must be validated against rules complexity early, not after UI is built.
4. **Calculation semantics first:** `annualExpenses` (monthly value, legacy name) and MF/SIP double-counting caveats in `TODO.md` must be settled before P1-7 budget work, or budgets will bake in the ambiguity. → settled: renamed to `monthlyExpenses` (stored monthly; annual figures derive × 12), MF/SIP double-count remains latent (owner approval needed).
5. **Privacy boundary:** No P1/P2 item may widen what leaves the browser (Assistant context, exports) without the existing consent flow. P2-1 export must reuse `sanitize.ts`.
6. **Migration order:** Finish React migration for Calculators/Profile (Rmv-2) before large P1 UI, or every section gets built twice (legacy + React).
7. **Upstream stubs:** Do not trust FinFolio README for discovery/planner-log/budget-trends — verify in code (20 stubs, §3.3). Where upstream is stubbed, FIRE OS ledger/analytics usually already provide the real foundation.

---

## 9. Reference clone handling

```text
.reference/myFinance/   ← git clone of https://github.com/balajiregt/myFinance (depth 1)
.gitignore              ← contains `.reference/` (added with this analysis; the only FIRE OS change)
```

- Verify anytime: `git status --short` must **not** list `.reference/`; `git check-ignore -v .reference/myFinance` must match.
- Never commit, copy wholesale, or `git add` anything under `.reference/`. Delete the folder when done (`Remove-Item -Recurse .reference`) — re-clone is one command.
- This document (`docs/myfinance-adaptation-todo.md`) is the only durable artifact; promote individual TODO items into Trello cards (system of record) when scheduled — do not treat this file as the task queue.

---

## 10. Suggested sequencing

```mermaid
flowchart TD
    A["P0-1 Scenario Lab UI<br/>(wire existing math)"] --> B["P0-2 Analytics surface"]
    B --> C["P0-3 Reminders hub v1<br/>(derived, read-only)"]
    C --> D["P1-1 FD/RD detail"]
    D --> E["P1-6 Gold pricing (Worker)"]
    E --> F["P1-2 SGB + physical gold"]
    D --> G["P1-3 Post Office + NPS/VPF"]
    D --> H["P1-4 Structured loans + prepay calc"]
    F --> I["P1-5 Real-estate type"]
    G --> J["P1-7/P1-8 Budget + expenses"]
    J --> K["P1-9 Investment log view"]
    K --> L["P2 items only on observed need"]
```

Rationale: P0 items need no schema changes and de-risk the "built but hidden" problem first. P1-1 (FD/RD) unblocks reminders (P0-3 full version) and FD-ladder UI. Gold pricing (P1-6) precedes gold holdings (P1-2). Budget work waits for expense-semantics decision (§8.4).

---

## Appendix A — Evidence index

**FIRE OS:** `docs/master.md` (568 lines) · `src/app/routes/route-meta.ts` · `src/types/state.ts` (`PERSISTED_STATE_KEYS`) · `src/types/portfolio.ts` · `src/modules/calculators/index.ts` (5 sections) · `src/modules/calculators/scenario-lab.ts` (7 fns, 1 wired) · `src/modules/analytics/investment-analytics.ts` (no non-test importer) · `src/modules/trackers/expense-tracker.ts` · `src/modules/dashboard/kpis.ts` · `worker/wrangler.toml` · `TODO.md` · 68 test files + 13 e2e specs.

**myFinance:** `README.md` (564 lines) · `index.html` (11,472 lines, 282 fns, 20 stubs) · `assets/finance-core.js` · `assets/finance-ui.js` · `assets/gold-history.js` · `assets/bot-transactions.js` · `api/broker-auth.js` · `api/broker-proxy.js` · `api/gold-rates.js` · `server.js` · `jobs/finance_records.py` · `docs/ARCHITECTURE.md` · `docs/COST-ANALYSIS.md` · `COMPLIANCE.md` · `LICENSE` (MIT).

**Method:** file inventories, LOC counts, heading/function extraction, keyword presence checks (word-boundary, false positives manually verified), stub detection (`function f(){}`), importer checks for unwired FIRE OS engines. No code was executed from the reference clone; no FIRE OS code was modified.
