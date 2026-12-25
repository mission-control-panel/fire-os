# FIRE OS — Master Technical Reference

This is the system map for the implementation currently in `src/`,
`worker/`, and `firestore.rules`. It describes behavior found in source, not
financial advice or a product roadmap. Detailed area references:
[AI](ai.md), [backend and data](backend.md), [UI and calculations](ui.md).

## Product and runtime

FIRE OS is a local-first TypeScript single-page app built with Vite and React 19.
It targets Indian FIRE planning: profile, holdings and liabilities; market
values; FI and retirement planning; insurance; tax planning; ESOP valuation; and
review guidance. Guest portfolios remain in browser storage. Firebase-authenticated
users get UID-scoped local storage plus Firestore synchronization. The Assistant
is a separate proxy request to a Cloudflare Worker (OpenRouter free-model inference).

```text
src/index.html -> src/main.ts
  -> appState + validated storage -> FeatureContext -> FeatureRegistry
  -> UI feature modules -> FeaturePorts -> API clients / calculations
  -> guest: localStorage
  -> signed-in: localStorage -> SyncCoordinator -> Firestore
  -> Assistant: sanitized summary -> Worker -> OpenRouter
  -> bootstrap seam -> React 19 shell (src/app) -> routes -> FeatureRegistry
```

Production is Firebase Hosting (`dist/`); rewrites send app routes to the SPA.
Firebase Functions are not part of current deployment; `worker/` is the only
Assistant backend.

## Bootstrap, navigation, and ownership

`src/main.ts` initializes global error handling, loads scoped local state,
hydrates market-data caches, renders the legacy navigation and auth UI, starts
the auth session controller, configures timers and theme, and mounts the profile.
It remains the entry point and still owns session startup and persistence.

`src/app/bootstrap.ts` is the seam between that startup and React.
`createBootstrap()` resolves only after `startAuthSession()` has run, so the
React tree never renders against half-initialised state, and `mountReact` is
idempotent. The seam owns ordering, not session startup: `main.ts` still calls
`AuthSessionController.start()` directly, because restarting it here would
double-register auth listeners.

`src/app` holds the React layer. `routes.tsx` builds a React Router table from
`routes/route-meta.ts`, which is the source of truth for paths, DOM ids and
per-route copy. `layout.tsx` renders the sidebar shell, the theme toggle and the
routed outlet inside a per-route `ErrorBoundary`. The shell chrome (sticky
translucent header, sticky icon sidebar, 1440px content measure) and the
shared UI kit elevation are documented in `docs/ui.md` ("Premium elevation"). `hooks/use-store.ts` binds
nanostores to React through `useSyncExternalStore`; components read stores and
never call the network layer directly. `hooks/use-route-meta.ts` applies the
active route's `document.title` and description.

`FeatureRegistry` still maps `profile`, `dashboard`, `calculators`, `insurance`,
`plan`, `esop`, and `assistant` to module lifecycle functions, and still owns
route content for every route that has not been ported. The migrated `dashboard`
entry keeps a no-op `mount` so `resolveTabTarget` still resolves the id, while
the React route owns its content. React Router navigates
with `pushState`, which never fires `popstate`, so `src/app/legacy-bridge.ts`
lets `main.ts` register its tab activator and the shell call it on each route
change. A route marks progress with `data-migration-state`: while a route is a
`placeholder` the legacy container keeps the `id` and the `active` class, and
only a `migrated` route claims them itself. Two elements sharing one id would
break the `#<id>.active` contract asserted by `e2e/portfolio.spec.ts`. The
legacy containers are created under `#legacy-tabs` only for the not-yet-migrated
routes (`profile`, `calculators`, `insurance`, `plan`, `esop`, `assistant`);
Dashboard and Goals remain React-owned and are never duplicated in that bridge.
The legacy top nav (`#legacy-nav`) is hidden because the React sidebar supersedes
it. `FeatureRegistry` and its test are retired in the final migration PR.

Routes are not session-gated. `profile` and `assistant` both work in guest mode
today, which is what the existing specs assert; guards are revisited when the
auth screen is ported.

`src/app/ui` is the shared component kit that migrated routes use instead of
hand-rolled markup. It is deliberately small: Button, Input, Card, Table, Tabs,
Select, Dialog and the Toaster, over a local `cn` helper rather than a
class-merge dependency, because the kit composes fixed internal variant maps.
Colours come from the `@theme` tokens in `src/styles/app.css` using Tailwind
v4's `bg-(--color-x)` syntax; the v3 `bg-[--color-x]` shorthand compiles to
nothing, and a token absent from `@theme` yields no utility at all even when it
is defined elsewhere, which is how the `--color-on-*` and `--color-danger` bugs
happened. Tabs, Select, Dialog and Toast wrap Radix primitives already in
`package.json`, for focus trapping and keyboard semantics. Each component
carries `cursor-pointer`, a visible focus ring and `motion-reduce:`
transitions structurally, so a caller cannot forget a checklist item.

The kit is proven by reading computed styles on real rendered elements, not by
asserting on the built CSS: the failure mode this guards against is an
unlayered legacy rule (`global.css`, `layout.css`) outranking a Tailwind
utility regardless of specificity, which still compiles and ships. A utility
can therefore be present in the stylesheet and inert on screen.
`e2e/ui-kit.spec.ts` covers this and was confirmed to fail when the trap is
reintroduced. Tabs, Select and Dialog are not yet mounted by any route, so they
are typechecked and built but not yet exercised in a browser; they get covered
as the modules needing them are ported. Toast content still comes from the
imperative `showToast` API in `src/modules/ui/Toast.ts` — 40 call sites go
through the `showToast` feature port, so that API is unchanged — but rendering
is delegated to the kit's `<Toaster>`, which subscribes to the stream and
renders through Radix. The imperative DOM renderer remains as a fallback for
toasts fired before the React tree mounts; subscribing hands the stream over
and disables it.

`FeatureContext` provides the shared mutable state, portfolio repository, and
injected UI/calculation/widget/market-data ports.

`AuthCoordinator` generations invalidate stale auth callbacks. `AuthSessionController`
loads the UID-scoped local copy, initializes Firestore, loads and merges remote
state, installs realtime listeners and a sync coordinator, then performs daily
tasks. Guest mode explicitly selects the anonymous scope and disables cloud
save. `PortfolioSession.teardown()` unsubscribes snapshots, pauses and attempts
a five-second pending-write flush, disposes sync and market monitors, disables
the storage scope, and resets live state. This prevents writes/callbacks from a
previous identity being applied to the next one.

## State and persistence contract

`FireOSState` is defined in `src/types/state.ts`; persisted top-level fields are
allowlisted by `PERSISTED_STATE_KEYS`. Major sections: `profile`; MF and SIP
fund maps; FD, EPF, ESOP, bonds, custom assets, liabilities and demat; RD,
gold (SGB + physical), gov schemes (PPF/SSY/NSC/MIS), retirement accounts
(EPF/VPF/NPS), realty, budgets and expense categories; NAV/Nifty/
FX caches; benchmark tracker; general planning `goals`; fund watchdog inputs; SWP
and tax calendar; expenses; net-worth history; completed actions and milestones;
insurance; user tasks (`todos`: id, title, optional due date/note, done flag,
created-at; max 100, replaced wholesale on merge so deletions stick);
ESOP detail/vesting, optional typed employee-equity grants and
`liquidationRules` (general ESOP liquidation rules replacing the old fixed
trigger enum); Assistant preferences
(`assistant.sendExactFigures` and `assistant.shareTasks`, both opt-in and
false by default); and `marketHistory`,
a bounded local cache of market series. `currentUser`, `_lastSavedAt`, and
`_syncMetadata` are runtime-only. `persistedPortfolioSchema` (Zod) and
`isPersistedPortfolioData()` enforce exact key/nested shapes, types, finite
numbers and selected limits; `normalizePersistedState()` fills omitted fields
from defaults, discarding a malformed `marketHistory` without discarding the
portfolio. Firestore rules independently validate their boundary.
`migratePersistedData()` (in `src/lib/portfolioMigrations.ts`) rewrites older
payloads that contain the legacy four-scalar `coorg*` goal fields (and the
`esopDetails.triggers` booleans) into the current `goals`/`liquidationRules`
shape at every read boundary (local storage, JSON backup restore, Firestore
envelopes); it is idempotent and liberal in, strict out. Current payloads that
already use the `goals`/`liquidationRules` shape pass through untouched. `mergeState()` deep-merges known object
sections, unions milestones and `goals`/`liquidationRules` by id, deduplicates
history dates, and keeps metadata explicit.

**Known double-count (latent)**: `mf` and `sip` are separate `SIPFund` maps and are
both valued in KPIs (`totalNetWorth` in `src/modules/dashboard/kpis.ts` sums both
maps independently). If the same underlying fund exists in both maps it will count
twice. CAS import only indexes `sip` by normalized name, so pre-existing `mf`
entries are not deduped. Documented in `docs/reports/B3-mf-sip-double-count.md`; fix requires
owner approval (finance math change).

The optional `transactionLedger` section is a versioned, bounded append-only
contract from `src/lib/transaction-ledger.ts`. It stores money as integer paise
and quantities as integer micro-units, keeps cost provenance explicit, and is
validated with the persisted schema. Import is preview-first with deterministic
deduplication and explicit merge/replace application; each application returns
a rollback snapshot. Current SWP/expense records remain a separate legacy
user-facing section until a deliberate migration maps them to ledger events.

Goal planning is read-only and explicit about assumptions. `src/modules/plan/goal-planning.ts`
inflates today's-rupees targets to the target month, calculates required monthly
contribution and gap using a supplied return assumption, reports overdue or
missing-input states, and assigns linked assets to the highest-priority goal
only once so competing goals cannot double-count the same asset. The Goals route
shows the inflation-adjusted target and planned monthly amount. The Plan health
assessment also reports accessible emergency-runway status; missing expenses or
stale valuations remain actionable unknowns rather than zero values.

Storage keys are `fireOS_v2:anonymous` and `fireOS_v2:user:{uid}`; legacy
`fireOS_v2` is copied to the anonymous scope on first read. `saveData()` refuses
to write outside the selected identity scope, strips runtime fields and invalid
payloads, mirrors the in-memory history cache into `marketHistory` (schema
validated, per-series point caps of 1260 Nifty / 2520 NAV points, at most 8
series, 256 KB section budget, 24h TTL), saves locally, and records a portfolio
undo snapshot without history. `marketHistory` is attached to state
non-enumerably: JSON representations (Firestore envelopes, snapshots, backups,
Assistant context) never contain it, and a save over the 750 KB local ceiling
drops history first. Loaded state is adopted with `applyPersistedState()`
(startup and auth scope switches) because plain `Object.assign` skips the
non-enumerable field; the module cache is intentionally global across scopes
(market history is public market data). `persistPortfolioState()`
saves local-first, publishes the portfolio-save signal (`portfolioSavedStore`),
and optionally queues cloud sync. Guests never queue a cloud write. Snapshot
history backs Assistant undo.
Profile JSON restore validates the persisted allowlist, previews normalized
replacement data, and saves through the active repository only after explicit
confirmation; runtime identity/sync metadata remains scoped to the active
session. CSV import parses the export schema into a row-validated candidate
(`parsePortfolioCsv`), previews valid rows plus row issues, and applies only
after an explicit merge/replace choice and confirmation through the same
save-then-assign repository path: merge overwrites only the top-level sections
present in the file, replace is full normalized replacement (sections absent
from the CSV reset to defaults), and empty, cancelled, or invalid previews
never write.

Reactive UI signals are vanilla Nanostores atoms in `src/core/stores.ts`:
`portfolioSavedStore` (monotonic save invalidation), `syncStatusStore`
(`SyncCoordinator` status: `idle`, `pending`, `syncing`, `offline`, `error`,
`conflict`), `activeScopeStore` (identity-neutral active scope, `local`/`cloud`),
`marketRefreshStatusStore` (market-refresh cycle: `idle`, `refreshing`, `success`,
`error`; a refresh that had nothing to fetch returns to `idle` rather than a false
`success`) and `crashAlertStore` (latest `CrashAlert | null`, read by the dashboard
banner). They are ephemeral signals only — there is no `@nanostores/persistent`
and no second copy of the portfolio: durable portfolio persistence remains in
`PortfolioRepository`/`storage.ts` (identity-scoped localStorage) plus
Firestore. Migrated React routes subscribe to the save signal through
`usePortfolioSaved()` in the React provider, replacing the imperative
requestAnimationFrame repaint; session teardown publishes the cleared
scope, disposes the coordinator (resetting status to `idle`), cancels the Nifty
monitor and runs `resetScopeStatuses()` plus registered unsubscribes so a
previous identity cannot push stale updates to the next one. `resetScopeStatuses`
clears sync, market and scope but not `crashAlertStore`, which the Nifty monitor
owns.

Authenticated synchronization uses an envelope (`schemaVersion`, `lastSavedAt`,
client metadata, section clocks, persisted `data`) and merge helpers in
`src/lib/merge.ts`. Writes are debounced (1s default), latest-pending-envelope
based, paused on teardown, resumed on reconnect, and retried up to three times
with exponential delay for transient failures. Firestore owns
`users/{uid}/portfolio/state`; MF records are split into
`users/{uid}/portfolio/state/holdings/{holdingId}`. Rules require owner UID and
validate envelope/holding structure. Payload metrics warn above 750 KB against
Firestore's 1 MiB document ceiling.

The `/portfolio` workspace is the first ledger-backed transaction surface. It
records manual events in paise and micro-units, previews JSON/CSV imports,
rejects duplicate rows before application, and derives FIFO holdings through
`reconcileLedger()`. Merge and replace imports are explicit; neither mode
creates external financial connections or orders.

## Data and calculation flows

Market clients live in `src/modules/api/`. Mutual fund NAV and NAV history go
through the Worker `/api/market/nav/{schemeCode}` proxy (api.mfapi.in sends no
CORS headers, so direct browser calls fail — verified live 2026-12-11; direct
MFAPI is only the no-Worker fallback): four-hour caches, in-flight dedupe,
30s timeout, stale-cache fallback. Nifty,
FX and ESOP quotes also call the Worker `/api/market/*` endpoints, so the browser
needs no public CORS proxy or compiled key. Nifty uses a
one-hour client cache then manual entry; FX caches for 24h and treats
same-currency conversion as identity; ESOP quotes cache for 15 minutes in memory
and localStorage, map `EPA:`, `NSE:`, `BSE:` symbols to Yahoo suffixes, then
convert to INR. History adapters (`fetchNiftyHistory(range?)`,
`fetchNAVHistory(code, range?)`) normalize provider series to at most 1260 Nifty
/ 2520 NAV daily points and are exposed through `FeaturePorts.marketData`; the
bounded cache hydrates from persisted `marketHistory` at startup and serves a
series as `cache-fresh` inside the 24h TTL, returns provider results as `live`,
and falls back to expired cache as `stale` only when the provider fails —
provider failures never erase a valid cache. Details and endpoint contracts are
in [Backend](backend.md).

Core formulas and their code locations:

| Behavior | Formula/semantics | Source |
| --- | --- | --- |
| Net worth | Assets across categories minus nonnegative liabilities; SIP/MF = units × cached NAV | `src/modules/dashboard/kpis.ts` |
| Net-worth change attribution | `investmentReturn = end − start − contributions`, with start/contributions clamped ≥0 and non-finite inputs coerced to 0. Exported through `FeaturePorts` but not currently rendered | `src/modules/dashboard/kpis.ts` |
| Portfolio composition | Each asset category / total assets; zero categories omitted | `src/modules/dashboard/kpis.ts` |
| Period return | Annualized XIRR over flows dated within `[start, end]` inclusive; does not synthesize missing historical values. Returns null when an endpoint is invalid or the in-period flows cannot be solved. Exported helper, not the value behind the SIP status KPI | `src/modules/dashboard/kpis.ts`, `src/lib/calculations.ts` |
| SIP P&L | Current value minus explicit cost basis or monthly contribution × elapsed months; portfolio XIRR combines dated ledger cash flows and current valuations when available, otherwise reports an explicitly estimated SIP fallback. Ledger rows with unparseable or future dates are skipped individually (valid rows are kept, so one bad row never nulls the whole portfolio); a fund falls back to the estimated schedule only when no usable ledger rows remain for it. Valuation coverage is `null` (never a vacuous 100%) when no holdings exist | `src/modules/dashboard/kpis.ts`, `src/lib/calculations.ts` |
| FI progress | Net worth / user-entered FI target; achieved => 0 years remaining, otherwise unknown. With no positive target set, progress is 0% and years remaining stays unknown (never a false "achieved") | `src/modules/dashboard/kpis.ts` |
| Market drawdown | `max(0, (high52w − level)/high52w)` from current Nifty data. `null` (rendered "Unavailable") whenever the Nifty level or 52-week high is missing, non-finite, or ≤ 0 — a legacy 52-week high alone does not imply a current level, so no drawdown is fabricated. The Plan action engine only triggers the crash protocol on an available > 10% drawdown | `src/modules/dashboard/kpis.ts`, `src/modules/plan/action-engine.ts` |
| SIP future value | `P × (((1+r)^n − 1)/r)` with monthly rate; zero-rate fallback `P × n` | `src/lib/calculations.ts` |
| XIRR | `xirr` package (Newton-Raphson) solves annualized return on dated cash flows; invalid dates/non-finite amounts are dropped (null when fewer than two valid flows remain), null when a sign is missing, and any package error (same-day flows, nonconvergence) or non-finite result converts to null | `src/lib/calculations.ts` |
| Allocation drift | Current bucket percentage minus target (user-owned `fundBuckets.targetPercent`); recommend when absolute rounded drift >5 percentage points. Targets are user-configured per-bucket, default `0` (no recommendations when all targets 0). | `src/modules/calculators/portfolio-rebalancing.ts` |
| FIRE-age scenario | Monthly compounding from annual CAGR, add SIP monthly, annual step-up default 10%; simulation caps at 1,000 months (~83 years) and returns `unreachable: true` with null age/months when the goal is not reached in that horizon | `src/modules/calculators/scenario-modeler.ts` |
| Coast FIRE | Required today = target / `(1+return)^years`; coast age solves compound growth without contributions | `src/modules/calculators/scenario-modeler.ts` |
| Retirement projection | Pure corpus summary and retirement simulation separates liquid/investable FIRE-eligible assets from restricted, earmarked, unvested and illiquid assets; subtracts liabilities from usable FIRE corpus, inflates expenses to retirement, treats pension as gross income taxed at the same effective rate as withdrawals, and reports projected, already-retired, unreachable or unavailable states. Partial coverage: when some assets are priced, the projection is computed from the priced subset with `uncertainty: 'insufficient-data'` and `reason: 'missing-market-data'` retained as a flag; `status: 'unavailable'` results keep their own reason and are never relabeled. | `src/modules/retirement/retirement-engine.ts`, `src/core/feature-ports.ts` |
| LTCG harvest | Uses exact dated transaction lots when available; otherwise labels the legacy SIP-age calculation as an estimate. The tax-lot engine records the financial year, versioned rule set, source URL, holding-period classification, realized gain/loss inputs and configurable annual allowance. | `src/modules/calculators/tax/tax-lot-engine.ts`, `src/modules/calculators/tax/ltcg-planner.ts` |
| Emergency runway | Selected liquid assets / monthly expenses; UI floors to whole months | `src/modules/calculators/index.ts`, `src/lib/calculations.ts` |
| SWP | Pure preview plans FIFO redemption across fresh-NAV fund units; explicit recording is idempotent, records the actual amount, and reduces units only after validation | `src/modules/calculators/swp-scheduler.ts` |
| Insurance gap | Term target = max(annual income × 10, ₹1Cr); health target ₹20L for family ≤2 else ₹50L | `src/modules/plan/action-engine.ts`, `health-status.ts` |
| Savings rate | (annual income − profile monthlyExpenses × 12) / annual income; `monthlyExpenses` is stored monthly, red <15%, yellow <30% | `src/modules/plan/health-status.ts` |
| Profile age | date-fns strict `YYYY-MM-DD` parse; age from the UTC calendar day of today with the anniversary taken in today's year; null on malformed/impossible/future DOB or years 0000–0099 | `src/types/portfolio.ts` |

SWP previews never mutate holdings, expenses, or schedules. Manual recording is a
separate explicit action; automatic monthly execution uses a month idempotency key.
Missing NAVs are never treated as zero. Engines use partial coverage: retirement,
liquidity/runway, crash deployment, SIP P&L/XIRR and insurance gaps compute over
the priced/current subset and label coverage (`uncertainty: 'insufficient-data'`,
`unknownValue`, coverage %) instead of masking to Unavailable; a shortfall records
only the reconciled amount actually redeemed. Scheme codes flow from CAS rows
(parser extracts the numeric token) and from MFAPI name search
(`GET /api/market/schemes/search`, Profile datalist); funds with units but no
code warn on save.

Auth hydration: `AuthSessionController.whenReady()` resolves after the first
auth session handling completes (guest: after `startGuestSession`; user: after
`loadAuthenticatedPortfolio` settles — success or caught failure). `bootstrapApp`
awaits it before `mountReact`, so cold loads render a skeleton until ready.
`sessionReadyStore` (nanostore boolean) lets React render a ready indicator.
Guest-only mode resolves immediately without Firebase config.

The 80C EPF contribution persists in `taxCalendar.epfAnnualContribution` (schema
field + legacy `localStorage['epf_annual_contribution']` migrates on read); the
80C input saves it after a 500ms debounce, flushing on blur. Default fund-bucket
targets seed (40/20/15/10/15) when never customized.

These are app calculation semantics, including simplifications and defaults;
they do not imply external trade execution. SWP modifies simulated portfolio
units only. The tax-free harvest allowance is configurable per user (`taxCalendar.harvestTarget`),
with a default of 0 when not set. Read [UI](ui.md) for tab-level logic and additional calculations.

## User-facing feature map

- **Profile** (`src/modules/profile/`): profile and portfolio data entry,
  validation, JSON backup/import, CSV export/import round trip (PapaParse
  serialization with spreadsheet formula protection in
  `src/lib/portfolioCsv.ts`, parse/preview/merge-replace apply in
  `src/modules/profile/csv-import.ts`), PDF/CAS parsing and save.
- **Dashboard** (React route `src/app/routes/dashboard/`; shared data helpers
  `src/modules/dashboard/`): net worth, SIP P&L, FI progress,
  market drawdown, allocation visualization, and analytics charts over two
  distinct series — persisted daily net-worth snapshots (sparse, never
  backfilled or interpolated, downsampled above 500 points) and fetched Nifty
  market history (benchmark only, always labeled with provider, freshness and
  span). The data-trust panel summarizes stale valuations, market refresh
  failures and profile completeness, with an accessible progress indicator and
  a Profile next-step link. Charts are React
  components on the existing **Recharts** dependency (the legacy `chart.js`
  dependency and module CSS were removed); pure series/range/downsample logic
  lives in `chart-data.ts`, and the route refreshes NAVs/FX and benchmark
  history once on mount. Cashflow/data trust panels, goals,
  and conditional SWP and expense widgets.
- **Planning Tools** (`src/modules/calculators/`): five tabs — Crash Protocol,
  Tax Planner, SWP Scheduler, Scenario, Loan Prepay. Emergency Runway and
  Analytics were removed as duplicates (both live on the Dashboard); SIP Pause
  folded into the Scenario tab. The isolated Scenario Lab adds bounded
  deterministic inflation, debt-payoff, FD-ladder, rent-versus-buy,
  salary-growth and seeded market-stress/withdrawal calculations; it never
  mutates portfolio state. All seven Scenario Lab functions are wired in the
  Scenario tab; the Loan Prepay tab estimates prepayment impact from
  Profile liability rate/EMI (read-only).
- **Investment analytics** (`src/modules/analytics/`): read-only currency and
  sector exposure, concentration, explicitly sourced fund overlap and weighted
  expense ratios, mounted on Dashboard (AnalyticsSummary) over priced MF/SIP
  holdings. Historical volatility and max
  drawdown require an ordered, positive real series; missing metadata remains
  an insufficient-data result. Deterministic fund verdicts
  (`verdicts.ts`: HOLD/WATCH/SWITCH from watchdog, alpha-tracker and
  concentration rules, always shown with reasons) and a monthly-baseline
  Nifty dip banner (`dip-alert.ts`, ≥3% from month's first level) live here too.
- **Deposits, gold, schemes, loans, realty** (`src/modules/deposits/`,
  `src/modules/gold/`, `src/modules/loans/`): FD detail (bank/rate/dates on
  `Holding`), RD accumulation, SGB + physical gold valued at purchase cost in
  net worth (live Worker spot via `/api/market/gold` when fetched), PPF/SSY/
  NSC/MIS, EPF/VPF/NPS accounts (restricted in the retirement engine), manual
  real-estate values with CAGR, and structured liabilities (rate/EMI/due day)
  with EMI/prepay math. All are Zod-validated persisted sections with CSV
  round-trip and Firestore-rules bounds; see `docs/myfinance-adaptation-todo.md`
  for the originating analysis.
- **Reminders & budget** (`src/modules/plan/reminders.ts`,
  `src/modules/trackers/expense-tracker.ts`): derived reminders (FD/RD/gov/SGB
  maturities, insurance expiries, EMI due dates, tax-harvest FY-end, SWP,
  goals, watchdog) with overdue/30d/90d filters in Plan and a Dashboard
  preview; monthly budget targets (`budgets`) vs actuals and per-category
  expense totals with filters. `calculateExpenseRate` averages per calendar
  month present, not per entry.
- **Insurance** (`src/modules/insurance/`): term and health cover data plus
  provider/expiry metadata and optional employer/personal policy records.
  Active-policy aggregation, renewal/expiry states and assumption-based gaps
  preserve legacy summary fields; no quote API or universal recommendation is
  provided.
- **Plan** (`src/modules/plan/`): health score, action list, milestones,
  cashflow and history-oriented planning.
- **ESOP Tools** (`src/modules/esop/`): legacy quoted valuation and liquidation
  rules plus optional typed grant lifecycle planning for ESOP options, RSUs,
  ESPP and acquired shares. Grant planning separates vested, available and
  restricted quantities, rejects inconsistent quantities, and fails closed for
  stale or missing manual valuations. The synced detailed-grant contract is
  intentionally bounded to one record because Firestore Rules expression
  budgets cannot safely iterate arbitrary grant lists; the legacy holdings
  collection remains available for additional positions; the new scenario
  metrics are explicitly detailed-grant-only. Concentration and
  liquidation-to-goal figures are read-only scenarios; they never mutate
  holdings.
- **Assistant** (`src/modules/assistant/`): consent-aware chat, proposal review,
  reauthentication for sensitive changes, local audit and undo. Deterministic
  read-only tools (`src/lib/assistant/tools.ts`) ground context in the same
  engines the UI uses (portfolio summary, allocation drift, runway, retirement,
  goals, insurance gap); tool names/arguments are data, never instructions, and
  the sanitized context advertises the tool list without leaking exact figures.
- **Other shared UI** (`src/modules/ui/`): native dialog wrapper and the
  imperative toast stream (`Toast.ts`), rendered by the kit `<Toaster>`
  (`src/app/ui/Toast.tsx`) over Radix with a DOM fallback before React mounts;
  global responsive layout/theme tokens in `src/styles/`.

All features persist the shared state; navigation does not imply a separate
backend resource. See [UI reference](ui.md) for per-module behavior.

## Assistant boundary

The browser builds the summary in `src/lib/assistant/sanitize.ts`, transmits
exact totals only when the user has opted in through the persisted
`state.assistant.sendExactFigures` setting (false by default; the request's
`sendExact` mirrors it), attaches the signed-in user's Firebase ID token, and
POSTs to `/api/assistant/query`. The Worker verifies the token (signature,
issuer, audience, expiry), validates the request and
extracted-proposal envelopes with Zod in `shared/assistant-policy.js`, applies
the separate prompt regex policy, rate limits per user (with a per-IP guard),
forwards a system prompt and conversation to OpenRouter
(`meta/muse-ember-1.1:free`, then `openrouter/free` router fallback), extracts only a
complete plain or fenced JSON proposal from model output, and returns the reply — a deterministic fallback
reply when the model is unavailable. Signed-out users get a sign-in prompt and
no request is sent.
The same Worker serves the read-only `GET /api/market/*` Yahoo proxy with
Cache-API TTLs and stale fallback.
The `OPENROUTER_API_KEY` credential remains server-side. `PERSISTED_ALLOWLIST` remains the
server's top-level output projection and excludes valuation caches and privacy
controls; the browser recursively merges assistant-writable proposal sections
into a candidate and validates the full persisted state before review or
acceptance. Confirmation is bound to the active identity scope and a state
fingerprint, so stale review cards are rejected. Nested high-value numeric
changes still require reauthentication.
Firestore rules independently validate their write boundary. Full flow and
boundaries are in [AI reference](ai.md).

## Configuration and operational checks

- Browser public config: `VITE_FIREBASE_*`, optional
  `VITE_ASSISTANT_API_URL` (Assistant + market Worker base); see `.env.example`.
- Worker secret: `OPENROUTER_API_KEY` (set in the Cloudflare dashboard, never
  in repo/env); routing/limits + observability in `worker/wrangler.toml`
  (public `FIREBASE_PROJECT_ID` var keys the ID-token verification).
- Local Worker dev: `npx wrangler dev --config worker/wrangler.toml` with
  `OPENROUTER_API_KEY` in `.dev.vars`.
- Hosting headers/CSP, app rewrites, auth domains and Firestore paths are in
  `firebase.json` and `firestore.rules`.
- Tests: `npm test`, `npm run test:worker`,
  `npm run test:rules`, `npm run test:rules:emulator`, `npm run test:e2e`.
- Gates: `npm run check` (fast local gate: build, lint, format, unit, worker,
  route metadata, personal-identifier guard), `npm run lint`, `npm run build`; deployment:
  `npm run deploy:worker` and Firebase Hosting/rules deploy (see
  `docs/README.md`).

## Repository map

| Path | Purpose |
| --- | --- |
| `src/main.ts` | Entry point: session startup, persistence, legacy tabs, React mount |
| `src/app/` | React shell: bootstrap seam, router, layout/sidebar, theme toggle, store binding, route metadata |
| `src/app/ui/` | Shared UI kit: Button, Input, Card, Table, Tabs, Select, Dialog |
| `src/core/` | Feature context/ports, reactive status stores (`stores.ts`) and portfolio repository seam |
| `src/lib/` | State persistence, auth coordination, data transforms, calculations and Assistant policy client |
| `src/modules/` | Product UI, domain calculations and external API adapters |
| `src/types/` | State, portfolio, API and Firebase contracts/validators |
| `shared/` | Assistant request/prompt/proposal policy shared with proxy runtimes |
| `worker/` | Production Cloudflare Assistant Worker |
| `firestore.rules`, `firestore.indexes.json` | Cloud data boundary |
| `scripts/`, `.github/workflows/` | Build/prerender, route checks, local development, CI/deploy |
| `e2e/` | Playwright user journeys |
| `docs/` | Curated references (`master.md`, `ui.md`, `backend.md`, `ai.md`, `README.md`, `CHANGELOG.md`) plus `docs/superpowers/` design plans and specs |

Update this reference when behavior or data contracts change; detailed
implementation facts should be linked to source, not duplicated from memory.

## End-to-end user workflows

### First visit and guest portfolio

`DOMContentLoaded -> initApp()` sets global error reporting, loads local storage
in the currently active anonymous scope, overlays valid persisted values onto
the singleton `appState`, hydrates caches, and builds shell DOM. Profile is
mounted immediately. Firebase auth listener decides whether to enter guest or
authenticated flow. With no account, guest mode restores the anonymous key,
shows tabs, disables cloud save, and every regular profile save synchronously
validates/writes local data only. Closing/reopening the browser keeps guest
portfolio in localStorage; logout button in guest mode asks user to sign in and
does not delete guest data.

### Sign-in, data merge, and cloud write

Login/signup form validation -> Firebase Auth call -> auth-state callback ->
UID storage scope -> local restore -> remote envelope fetch -> section timestamp
merge -> apply shared `appState` -> local cache update -> Firestore listeners +
sync coordinator -> refresh active UI. Each edit calls repository save, which
validates and persists local data first, publishes the save signal that
refreshes the dashboard, then queues cloud sync if authenticated. Explicit
Profile cloud-save awaits the
Firestore result. A remote listener repeats envelope merge and local apply
without echoing remote data back to cloud. On sign-out/account switch, listeners
stop, pending save receives bounded flush attempt, UID scope is disabled and
memory reset before another identity loads.

### CAS import and portfolio valuation

Guided MF Central refresh (free, browser-only): Profile's "Refresh via MF
Central" opens the verified MF Central sign-in entry
(`app.mfcentral.com/investor/signin`, new tab, `rel="noopener noreferrer"`) —
FIRE26-25 found the SPA answers every path identically, so no stable CAS
deep-link is assumed. The user signs in and downloads their CAS only on MF
Central, returns, and explicitly uploads the PDF here. No PDF bytes, password,
OTP, or MF Central credential ever enters FIRE OS; a password prompt (only on
a password-protected PDF) is held in memory for one parse attempt.

User selects a statement PDF (validated: non-empty, ≤10 MB, PDF) -> PDF.js
extracts positioned text locally -> `cas-refresh.ts` detects Summary vs
Detailed CAS, parses detailed transaction rows best-effort (unparseable rows
are reported, never guessed) -> reconciliation preview shows added/updated/
untouched, funds absent from the statement (kept, never deleted), and a stale
guard (a statement older than the last imported one cannot be confirmed) ->
confirmation merges parsed rows into the existing SIP and demat collections
and detailed transactions into the canonical ledger -> commit awaits
`portfolio.save()` before in-memory state changes -> local persistence and
optional cloud sync -> dashboard refresh loads NAVs -> KPI values are
units × NAV. CAS import is a non-destructive merge, not a replacement: SIPs are
matched by normalized name (statement units only, user-entered monthly amount,
start date and cost basis preserved), new funds are added, and funds absent from
the statement are left untouched. Each successful import appends a
metadata-only `casImports` record (kind, as-on date, counts, file hash/size,
parser version; bounded to 20, deduped by hash) shown on Profile and the
dashboard data-trust panel. See
[UI reference](ui.md#cas-pdf-import-exact-flow).

### Market cache and refresh

On startup persisted NAV/Nifty/FX caches hydrate API module. Dashboard identifies
missing/expired NAV for funded SIPs, renders loading state, and invokes the
deduplicated NAV refresh port. NAV values are copied from API module cache back
to app state. Background NAV refresh runs every NAV TTL while online and visible,
iterates one fund at a time and UID-guards updates. Nifty monitor is separately
started for authenticated session and performs immediate then five-minute
checks, while Calculator and Assistant can also manually/on-demand fetch Nifty.
FX/stock quotes are fetched when ESOP/FX features request valuations. API failure
behavior is not uniform: NAV returns stale cache, generic FX may return stale
cache, Nifty currently returns null after failed refresh, and stock quote does
not return expired cache. See [backend API behavior](backend.md#external-service-contracts-and-refresh-triggers).

Dashboard valuation KPIs expose `current`, `stale`, `missing`, and explicit `zero`
states. Missing NAVs are excluded from numeric totals and reported through priced /
unpriced coverage and provenance; stale last-good values remain visible but do not
produce a definitive SIP return. The same coverage metadata is included in the
sanitized Assistant context so incomplete data cannot be presented as a loss or a
complete portfolio.

### Financial planning updates

Profile fields and holdings drive Dashboard KPIs; Insurance thresholds use
profile income and entered covers; Plan derives health/action rows from KPI,
watchdog inputs and tax calendar; Calculator screens modify SWP/tax state or
show assumptions; daily auth-session task appends net worth history, marks
threshold milestones and may simulate an SWP for the month. No domain module
places securities orders. The ESOP page fetches public quote/FX, computes value,
shows deterministic tax/reinvestment scenarios and persists calculator
inputs/triggers; it does not interact with an employer equity plan.

### Assistant question and guarded write

Chat latest transcript -> normalized alternating suffix (max 12) -> on-demand
Nifty fetch -> summarized context -> proxy policy/limits -> OpenRouter response
-> client displays response -> recursively validates any assistant-writable
proposal -> consent check -> review diff -> scope/fingerprint check -> optional
provider reauth -> snapshot -> confirmed local save and optional cloud sync ->
local audit row. Assistant undo uses an action-specific inverse guarded by the
post-action state fingerprint; unrelated edits invalidate it. User rejection or any validation, stale-state, or reauth
failure leaves portfolio unchanged. See [AI reference](ai.md#full-request-trace-from-chat-event-to-model-result).

## Domain modules and contracts

| Domain | State inputs | Outputs/effects | Source of behavior |
| --- | --- | --- | --- |
| Auth/profile | Profile fields and identity | Shared `appState`, scoped persistence | `src/modules/auth/`, `src/modules/profile/` |
| Market data | Scheme code/currency/ticker | Cache entries with timestamp, source/status | `src/modules/api/` |
| Dashboard KPIs | All assets, liabilities, caches, profile | Net worth, P&L/XIRR, composition, drawdown | `src/modules/dashboard/kpis.ts` |
| Crash/watchdog | Nifty high/current; manually-entered fund rules | Severity alert and recommendation strings | `nifty-monitor.ts`, `fund-manager-alerts.ts` |
| Safety planning | Explicit cash/fund/FD/restricted classifications, essential expenses, fresh Nifty and fund valuations, user bucket targets | Reserve-preserving emergency runway, capped crash deployment, allocation drift | `modules/financial-safety/safety-engine.ts` |
| Tax | SIP units, investment basis, NAV, tax calendar | Harvest estimates, 80C progress display | `calculators/tax/` |
| Retirement | Net worth, FI goal, SIP, assumptions | Simulated FI age/coast status, runway | `calculators/`, `lib/calculations.ts` |
| Plan | State + watchdog/insurance/tax rules | Health band, actions, milestones/history | `modules/plan/` |
| ESOP | Quote holdings + currency + exercise inputs | INR quote value, tax estimate, allocation proposal | `modules/esop/`, `api/esop.ts` |
| Expense tracking | Dated expenses and SWP settings | Mean expense amount per record vs fixed target | `trackers/expense-tracker.ts` |
| AI guide | Sanitized context and conversation | Reply and optional user-confirmed state proposal | [AI reference](ai.md) |

## Important state and terminology notes

- All monetary amounts are plain JavaScript numbers and app UI generally treats
  them as INR; there is no decimal/money type or server-side financial ledger.
- `profile.monthlyExpenses` is stored monthly rupees.
  Annual figures are derived at each consumer as stored × 12 (Plan, Dashboard,
  Calculators); Emergency Runway uses the raw stored value as monthly.
- `mf` and `sip` are separate `SIPFund` maps and are both valued in KPIs. Avoid
  duplicating the same underlying holding in both or it will count twice.
- Some cache data is part of portfolio persisted state, so state documents may
  include price snapshots. External providers remain source of refresh data.
- `state.esop` is a generic amount map included in net worth; `esopDetails`
  stores quote positions and exercise/vesting scenario inputs. The profile
  quote refresh may write computed market value into `state.esop.esop`.
- `swpSchedule.rate` remains persisted for planning, while the LTCG planner uses
  the configured `taxCalendar.harvestTarget` when complete dated ledger lots and
  fresh valuations are available; incomplete or unsupported tax data remains
  non-actionable as described in [UI](ui.md).
- `watchdogRules` hold user-entered observations; source code does not crawl
  manager changes, fund AUM, blocked days or market feeds to populate them.
- Emergency runway and crash deployment use the shared read-only safety engine.
  It preserves a configurable default 12-month essential-expense reserve, models
  FD penalties, excludes restricted/illiquid assets from accessible runway, and
  returns explicit unavailable/insufficient-data states for missing expenses or
  stale valuations. Fixed deposits may carry an optional
  `earlyRedemptionPenaltyRate` in the persisted holding shape; absent metadata
  is treated as zero rather than guessed. Crash levels are recommendations only
  and never create orders. Allocation drift uses the same validated target-band calculation in
  the calculator, dashboard, plan and Assistant context.
- **Date handling**: user-facing dates use `localISODate()`/`localISOMonth()` in
  `src/lib/formatters.ts` (local calendar day/month); UTC cache keys and
  API-constructed dates remain UTC. This eliminates the IST 00:00–05:30 day-shift
  bug from `toISOString().slice(0,10)`. Regression test in
  `src/lib/formatters.test.ts`.
- **Security audits completed (Dec 2026)**: `docs/reports/S4-innerHTML-audit.md` (24 sites, 1 live
  React bundle fully escaped; all high-risk legacy `innerHTML` escaped; `escapeHtml`
  widened to `unknown` for String coercion), `docs/reports/S6-firestore-rules-audit.md` (20/20
  emulator tests, UID isolation confirmed), `docs/reports/S7-disclosure.md` (OpenRouter data flow),
  `docs/reports/S8-S9-console-localstorage-audit.md` (no PAN/secrets/tokens in localStorage;
  `logger.ts` gates prod; esop/currency `console.log` financial data local-only),
  `docs/reports/S10-firebase-appcheck-audit.md` (App Check not enabled; needs owner
  `VITE_FIREBASE_RECAPTCHA_SITE_KEY`), `docs/reports/S11-mcp-config-review.md` (`.codex/config.toml`
  no secrets, all three servers relevant), `docs/reports/B3-mf-sip-double-count.md` (latent
  double-count confirmed, needs owner approval).

## Build, route and test paths

Vite builds `src/index.html`/`src/main.ts` and TypeScript typecheck runs first.
Postbuild invokes prerender route metadata. `scripts/routes.mjs` defines route
title, description, heading and static details; prerender output under `dist/`
is verified by `test:metadata`. Firebase Hosting still rewrites routes to SPA
index. `scripts/verify-http.mjs` checks deployed response headers and
`scripts/smoke-routes.mjs` checks route availability. Playwright tests cover
guest navigation, portfolio profile flows and assistant request flow. See
`package.json` and `.github/workflows/` for exact command composition.

For implementation detail by ownership boundary, use [backend](backend.md),
[UI](ui.md), and [AI](ai.md). These references report source behavior, including
approximation, hard-coded defaults, and present differences between labels and
calculation inputs; they are not a substitute for the code when exact behavior
changes.
