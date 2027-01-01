# FIRE OS — Backend, Persistence, and API Reference

## Deployed components

FIRE OS has no general application API server. Static UI is hosted by Firebase
Hosting, user portfolio storage/auth use Firebase Auth + Cloud Firestore, and
the Assistant runs in the same Cloudflare Worker calling OpenRouter free
models (server-side API-key secret). Public
market APIs are called from the browser through their clients.

## Identity and storage lifecycle

Firebase initializes from `VITE_FIREBASE_*` in `src/lib/config.ts`. Auth UI
supports email/password and Google popup. Authorized domains are declared in
`firebase.json`. `AuthCoordinator` wraps Firebase's auth-state listener with a
generation token; asynchronous callbacks are ignored if a newer identity
superseded them.

Local persistence scopes are:

| Mode | localStorage key |
| --- | --- |
| Legacy anonymous import | `fireOS_v2` (read/migrate only) |
| Guest | `fireOS_v2:anonymous` |
| Signed in | `fireOS_v2:user:{uid}` |

Only the active identity can persist. `saveData()` serializes validated
persisted fields, excluding `currentUser`, `_lastSavedAt`, `_syncMetadata`; it
keeps stale market cache values available as fallback. Market history is
local-only: on every save the in-memory history cache is schema-validated and
trimmed (1260 Nifty / 2520 NAV points per series, at most 8 series, 256 KB
section budget) before being written as `marketHistory`, and it is dropped
first when a save would exceed the 750 KB local payload ceiling.
`marketHistory` is a non-enumerable field on state, so envelope clones,
undo snapshots, backups and Assistant context JSON never include it; it is
also stripped from the cloud envelope because Firestore rules allowlist the
persisted `data` fields. Because `Object.assign` copies only enumerable
properties, state handoffs use `applyPersistedState()` (startup load and both
auth scope switches) to carry history onto app state — a plain `Object.assign`
would leave the empty default and the next save would erase the persisted
cache; if both in-memory sources are empty, `saveData()` falls back to the
already-persisted section rather than overwriting it with nothing. The module
history cache is global across identity scopes by design: market history is
public market data (index/NAV series), never user data, so saves mirror the
same cache into whichever scope is active. Invalid/corrupt local
data (including a malformed `marketHistory`) is rejected with a warning while
keeping the rest of the portfolio. `persistPortfolioState()` writes locally
first, publishes the save signal (`portfolioSavedStore` in
`src/core/stores.ts`), and only then optionally enqueues Firestore. Sign-out
tears down listeners, attempts a bounded sync flush, clears scope and resets
memory. Guest writes are never sent to cloud. The Nanostores atoms are
ephemeral UI signals only: durable portfolio persistence remains in
`PortfolioRepository`/`storage.ts` (identity-scoped localStorage) and
Firestore — `@nanostores/persistent` is deliberately not used and no portfolio
data is mirrored into the stores.

On sign-in, controller restores the user's local scope, reads remote data, and
merges local+remote envelopes (`src/lib/merge.ts`). Realtime listeners observe
both canonical state and MF holding subcollection. `SyncCoordinator` queues the
latest envelope, debounces writes (1s), retries transient errors up to three
times with exponential delays starting at 500ms, pauses offline, flushes on
reconnect, and publishes status changes to `syncStatusStore`. Section
clocks/entry timestamps
support merge decisions. The state envelope uses schema `fireOS_v5` for writes;
rules accept v2/v3/v4/v5. Reads migrate older payloads into the current
`goals`/`liquidationRules` shape before validation via
`migratePortfolioEnvelope()` in `src/lib/portfolioMigrations.ts`. Legacy
payloads that contain the four-scalar `coorg*` goal fields and
`esopDetails.triggers` booleans are rewritten into the current shape at read
time; current payloads using the `fireOS_v5` schema pass through without
migration.

## Firestore data contract

Canonical path:

```text
/users/{uid}/portfolio/state
/users/{uid}/portfolio/state/holdings/{holdingId}
```

The canonical envelope contains schemaVersion, optional monotonic `revision`,
lastSavedAt, optional client (including an idempotent `lastWriteId`),
serverMetadata, `data`, sectionUpdatedAt, entryUpdatedAt, migration, format.
`data` holds validated persisted sections (excluding `mf` when split). MF docs
are `{ kind: 'mf', value: SIPFund, updatedAt, revision }`; client reconstructs `data.mf`
and holding timestamps on read. Save writes state document, then reconciles
holding docs (delete removed IDs, set current entries). Saves reserve the state
revision in a Firestore transaction, reject stale revisions, and reconcile the
known MF child document references in that same transaction. Child documents
carry the committed state revision; reads ignore unrevisioned or stale child
documents once a revisioned state exists, preventing an out-of-band child from
being reattached to a newer canonical state. The Firebase SDK
does not support a collection query inside a transaction, so the current child
set is discovered immediately before the transaction and each known reference
is read transactionally; concurrent changes cause the transaction to retry.
`deletePortfolio()`
removes child holdings and state. Rules permit only authenticated owner reads,
writes and deletes; state and MF shapes have allowlists, bounded strings/maps,
lists and schema versions. The Firestore source is `firestore.rules`.

`persistedPortfolioSchema` in `src/types/state.ts` is the Zod client
boundary; `isPersistedPortfolioData()` delegates to it and normalization still
fills legacy partial payloads from defaults. The strict schema enforces exact
keys and finite numbers, plus limits such as 50 liabilities, 20 ESOP quote
holdings, bounded names/returns and valid market-cache statuses. The optional
`marketHistory` section is a record of strict `HistoricalSeries` objects
(positive finite values, ISO dates, freshness metadata) capped at 8 entries;
normalization drops a malformed section rather than failing the payload, and
`isFireOSState()` treats the key as optional while requiring every other
persisted key. Firestore rules
independently enforce owner and envelope/selected field shape; do not rely on
client validation as authorization.

Write-size measurement is in `src/lib/portfolioMetrics.ts`. Dev logs report
bytes/holding count (not portfolio values); a warning is emitted over 750,000
bytes to leave margin beneath Firestore's 1 MiB document maximum. MF entries
remain separate documents to control state document size.

## External HTTP services

| Feature | Request | Cache/fallback | Source |
| --- | --- | --- | --- |
| Mutual fund NAV | `GET {VITE_ASSISTANT_API_URL}/api/market/nav/{schemeCode}` (Worker → MFAPI; direct MFAPI only when no Worker URL is configured, and browsers cannot call it — no CORS headers); parses first `data[]` NAV | Client 4h + Worker 4h Cache-API TTL; in-flight dedupe, 30s timeout, stale value on failure | `src/modules/api/mfapi.ts` |
| Nifty 50 | `GET {VITE_ASSISTANT_API_URL}/api/market/nifty` (Worker → Yahoo `^NSEI` `range=5y`) | Client 1h cache; Worker 1h Cache-API TTL with stale fallback; manual entry when unavailable | `src/modules/api/nifty.ts` |
| FX | `GET {VITE_ASSISTANT_API_URL}/api/market/currency?from=&to=` (Worker → Yahoo `{FROM}{TO}=X`) | 24h; stale cached rate fallback; manual rate helper | `src/modules/api/currency.ts` |
| ESOP quote | `GET {VITE_ASSISTANT_API_URL}/api/market/quote?symbol=` (Worker → Yahoo `{symbol}` daily) | 15m memory + localStorage; in-flight request dedupe | `src/modules/api/esop.ts` |
| Nifty history | `GET {VITE_ASSISTANT_API_URL}/api/market/nifty` (`range=5y`; client window cuts) | 24h bounded history cache; provider clamp 5y | `src/modules/api/nifty.ts` |
| NAV history | Same Worker NAV proxy; full-life MFAPI series passthrough, 30s timeout | 24h bounded history cache | `src/modules/api/mfapi.ts` |
| Assistant | `POST {VITE_ASSISTANT_API_URL}/api/assistant/query` | no response cache | Worker; see [AI](ai.md) |

Nifty, FX and ESOP quotes are fetched through the Worker `/api/market/*`
endpoints (see [Market endpoints](#market-endpoints)); the browser sends no key
and only reaches the Worker origin. `src/modules/api/worker.ts` resolves the
base URL from `VITE_ASSISTANT_API_URL` (same-origin by default). Yahoo FX
accepts an ISO-code allowlist. Currency
identity returns the original amount; unsupported pairs/data return null.
ESOP valuation = holding quantity × Yahoo quote price × FX-to-INR; it returns
null value unless quote and positive rate are available. Symbols prefixed
`EPA:`, `NSE:`, `BSE:` gain `.PA`, `.NS`, `.BO` suffixes.

Cache TTL constants (`src/lib/config.ts`): NAV four hours, Nifty one hour,
currency 24 hours. Cache status identifies live, cache-fresh, stale or manual
data where implemented. `src/modules/api/index.ts` hydrates these caches from
persisted state at bootstrap. NAV background refresh runs only online and when
the page is visible, one fund at a time with 100ms spacing; it abandons results
when active UID changes.

Market history uses one shared bounded cache in `src/modules/api/index.ts`
(`initializeHistoryCache`, `sanitizeHistoryCache`, `HISTORY_CACHE_TTL` 24h,
at most 8 series, per-series caps of 1260 Nifty and 2520 NAV daily points, and a
256 KB budget). It hydrates from persisted `marketHistory`, serves a series as
`cache-fresh` inside the TTL, returns provider results as `live`, and falls back
to expired cache as `stale` only when the provider fails — provider failures never
erase a valid cache. The Nifty history series is fetched through the Worker
`/api/market/nifty` endpoint. `marketHistory` is non-enumerable on state, is never written to
the cloud envelope, and is mirrored into identity-scoped localStorage on save.

Investment analytics in `src/modules/analytics/investment-analytics.ts` are
pure, read-only functions over explicitly sourced observations. Currency and
sector exposure, concentration, fund overlap and expense ratios never infer
metadata from names; missing fields produce an `insufficient-data` status.
Volatility and maximum drawdown require at least two ordered, positive dated
observations and use only the supplied series. These calculations do not fetch
prices, mutate the portfolio or imply a recommendation or trade.

## Assistant endpoint

Production Worker is configured in `worker/wrangler.toml`; secret binding is
`CF_AIG_TOKEN` (Cloudflare API token with **AI Gateway - Run** permission),
AI binding is `AI`, public routing vars are `ACCOUNT_ID` and `GATEWAY_ID`, rate
limiter binding is `ASSISTANT_RATE_LIMITER`,
and `[observability.traces]` (enabled, `head_sampling_rate = 1`) plus
`[observability.agents]` (enabled) turn on metadata-only agent tracing. The
endpoint accepts OPTIONS and `POST /api/assistant/query`. Authentication comes
first: the browser sends a Firebase ID token as `Authorization: Bearer`, and
the Worker verifies it before any other work — RS256 signature against Google's
published JWKS (`jose`), issuer `https://securetoken.google.com/{FIREBASE_PROJECT_ID}`,
the same project as audience, and expiry. `FIREBASE_PROJECT_ID` is a public var
in `wrangler.toml` (not a secret). A missing/invalid/expired token returns 401
`{ error, code: 'unauthenticated' }`; a Worker without a configured project id
returns 500. Shared Zod schemas in `shared/assistant-policy.js` validate request
fields, strict message objects, role alternation, and extracted-proposal
envelopes. It limits body to 100KB, requires 1–12 alternating message objects
and matching latest question, blocks destructive/PII prompts, then applies the
rate limit keyed per user (`user:{uid}`), with a per-IP guard (`ip:{addr}`) as a
second layer — both share the same `ASSISTANT_RATE_LIMITER` binding, 20
req/min each, binding failure => 503. It forwards sanitized context and messages
directly to Workers AI (`@cf/zai-org/glm-4.7-flash`, single attempt through AI
Gateway `default`, `collectLog: false` so payloads are never stored) and, on
failure or empty/whitespace output, falls back to `openrouter/free` via the AI
Gateway OpenRouter completions endpoint with `cf-aig-authorization: Bearer <CF_AIG_TOKEN>`,
`cf-aig-collect-log-payload: false`, `cf-aig-request-timeout: 15000`,
`cf-aig-max-attempts: 1`, and no `Authorization` header (gateway BYOK injects
the OpenRouter key), max 2048 output tokens, 25s outer timeout. Successful
replies include `provider`, `model`, and the `x-assistant-provider` header
(`Access-Control-Expose-Headers: x-assistant-provider`). Fallback HTTP `429`
returns a friendly retry message; other dual-provider errors return HTTP 200
with a deterministic `{ reply, fallback: true }` so the client degrades
gracefully instead of surfacing an opaque provider error. CORS `ALLOWED_ORIGIN`
is a comma-separated origin allowlist; it must include every host that serves
the UI, or the Assistant fails CORS in production only.
`Access-Control-Allow-Headers` admits `Authorization` so the browser can send
the token cross-origin. See [AI](ai.md) for exact validation, response shape,
prompt and proposal handling.

There is no local Assistant proxy: the Worker is the only implementation. For
local Worker work run `npx wrangler dev --config worker/wrangler.toml` with
`CF_AIG_TOKEN` in `.dev.vars`, and point `VITE_ASSISTANT_API_URL` at the
local Wrangler URL (otherwise the browser calls the deployed Worker).

## Market endpoints

The same Worker proxies read-only market data so the browser no longer needs a
public CORS proxy or a key compiled into the bundle. Routes accept `GET` (CORS
`ALLOWED_ORIGIN` plus the shared `ASSISTANT_RATE_LIMITER`, 20 req/min/IP):

| Route | Upstream | TTL | Response fields |
|-------|----------|-----|-----------------|
| `GET /api/market/nifty` | Yahoo `^NSEI` `interval=1d&range=5y` | 1h | `level`, `high52w`, `points[]`, `source`, `timestamp`, `stale` |
| `GET /api/market/currency?from=&to=` | Yahoo `{FROM}{TO}=X` daily | 24h | `from`, `to`, `rate`, `source`, `timestamp`, `stale` |
| `GET /api/market/quote?symbol=` | Yahoo `{symbol}` daily | 15m | `symbol`, `price`, `currency`, `source`, `timestamp`, `stale` |
| `GET /api/market/nav/{schemeCode}` | MFAPI `{schemeCode}` full-life passthrough | 4h | MFAPI payload (`status`, `data[]`) plus `source`, `timestamp`, `stale` |
| `GET /api/market/gold` | Yahoo `GC=F` spot + `USDINR=X` | 15m | `spotUsdPerOz`, `usdInr`, `inrPerGram24k`, `inrPerGram22k`, `source`, `timestamp`, `stale` |

New persisted sections (`rd`, `gold`, `govSchemes`, `retirementAccounts`,
`realty`, `budgets`, `expenseCategories`) ride the existing Firestore envelope:
`holdings` section clocks cover rd/gold/govSchemes/retirementAccounts/realty,
`planning` covers budgets/expenseCategories. Rules allowlist the keys and bound
map/list sizes; per-item validation lives in the client Zod schema (same
pattern as `casImports`). Gold in net worth uses purchase-cost value; the live
spot endpoint prices grams for display via `src/modules/api/gold.ts`.

Each response is cached with the Cache API, keyed by path+query. A fresh hit is
served directly; an expired hit is served with `stale: true` when the upstream
fails; an upstream failure with no cached copy returns 502 (504 on timeout). Yahoo
is fetched server-side with a browser User-Agent, a 10s timeout and a 2MB response
cap. Currency codes must be three letters; the quote symbol is validated against a
charset allowlist. No secret is required, and failures return empty state to the
client rather than breaking the charts.

## Configuration and deployment

Root `.env.example` describes browser config. `CF_AIG_TOKEN` is a server secret
only (Cloudflare dashboard / wrangler secret); the OpenRouter API key lives
solely as an AI Gateway BYOK Provider Key. Build injects `VITE_*`
variables; they are public by design.
Hosting CSP, COOP, X-Frame-Options and related headers are configured in
`firebase.json`; CSP connect-src allows Firebase, the Assistant/market Worker
and MFAPI. Hosting SPA rewrites all paths to `/index.html`, with
pre-rendered route metadata generated by scripts.

Typical commands:

```sh
npm ci
npm run dev
npm run build
npm run deploy:worker
npx firebase-tools deploy --only hosting,firestore:rules,firestore:indexes
```

Backend verification includes `npm run test:worker`, `npm run test:rules`,
`npm run test:rules:emulator`, plus HTTP/route checks.
The Firestore emulator is configured on port 8082.

## Detailed auth and portfolio startup sequence

### Service initialization

`getFirebaseServices()` requires `apiKey`, `authDomain`, `projectId`, `appId`;
it reuses the initialized Firebase app, tries Firestore persistent local cache,
and falls back to `getFirestore()` if initialization throws. Authentication
module uses email/password create/sign-in, Google popup, and password reset.
Client validation checks email syntax, six-character password minimum and
password confirmation. Firebase error codes map to generic messages. Reset
returns success for `auth/user-not-found` to avoid exposing account existence.

### Session transition: guest

1. Firebase auth listener emits `{generation,user:null}`.
2. Controller tears down prior portfolio resources and validates callback is
   current. If no explicit sign-in prompt is pending, `startGuestSession()`
   resets prior session, activates anonymous local-storage scope and loads it.
3. `currentUser=null`; guest UI is shown, cloud save disabled, nav logout label
   becomes “Sign in”. Guest persistence writes only the anonymous key.
4. Choosing sign in tears down guest state, keeps its localStorage data intact,
   shows auth screen and waits for Firebase callback.

### Session transition: authenticated

1. Callback tears down old session; `AuthCoordinator.isCurrent()` compares both
   generation and UID.
2. Select UID storage scope and restore local cache, assign Firebase user to
   runtime state, initialize Firestore.
3. If local state has selected user/holding/history data, build local envelope;
   fetch remote envelope by UID; merge both if present, otherwise use whichever
   exists or an envelope from defaults.
4. Apply envelope to singleton state, set active envelope, persist merged state
   locally without enqueueing a redundant cloud save, hide auth screen.
5. Create `SyncCoordinator` with Firestore `savePortfolio`; `onStatusChange`
   writes `syncStatusStore` (no DOM event). Subscribe separately to state and MF
   holdings snapshots. Each snapshot reconstructs combined data, merges with
   current local envelope and applies state only if auth generation remains
   active; then persists locally and dispatches `profileUpdated`.
6. Start SIP NAV refresh, re-render active profile, call daily tasks, and start
   Nifty monitor. Monitor callback checks auth generation; deployment amount is
   overwritten based on bonds and alert severity.

### Teardown and race protection

`PortfolioSession.teardown()` unsubscribes state+holdings snapshots first,
pauses coordinator, calls flush with 5,000ms timeout, warns if flush fails,
disposes coordinator/listeners (disposal resets `syncStatusStore` to `idle`),
cancels Nifty monitor, clears envelope and
sync config, disables active storage scope and resets singleton state. It also
publishes the cleared scope through `activeScopeStore` and finishes with
`resetScopeStatuses()`, which clears `syncStatusStore`, `marketRefreshStatusStore`
and `activeScopeStore` together.
Observers registered through the session's unsubscribe slot are removed before
the flush, so status writes from the old identity cannot reach them. Auth
generation is incremented on sign-out and callback validity checked after
async Firestore operations. NAV background loop separately captures UID and
stops applying results after identity changes.

## Envelope reconciliation algorithm

`buildEnvelopeFromState()` strips runtime fields, snapshots state data and emits
section clocks for `profile`, `holdings`, `planning`, `insurance`, `esop`, and
`cache`. It compares each section's fields to prior envelope JSON: changed
section gets current `now`; unchanged keeps previous clock or receives `now`.
The `planning` section carries `goals`; the `esop` section carries `esopDetails`
and `liquidationRules`. The builder returns schema `fireOS_v5`; `savePortfolio()`
writes v5. Metadata includes client id/version/platform and backup format marker.

`mergeEnvelopes(local, remote)` starts from cloned remote data, then chooses a
whole section by sectionUpdatedAt timestamp. Newer clock wins. Missing clocks
produce `missing-timestamp` conflict and choose remote if remote timestamp
exists, otherwise local. Equal clocks produce `equal-timestamp`, with
deterministic comparison of clientId then lastWriteId. Result `dirtySections`
is the list of conflict sections. Section clock result is the later of both.
Then `sip` map entries are reconciled individually using `entryUpdatedAt.holdings`
timestamps, newer remote entry wins, and entries present only remotely are
preserved. Removed-key tombstones are not represented in this algorithm; absent
entry timestamp handling therefore cannot model deletion against a stale copy
as robustly as an explicit tombstone protocol.

The versioned transaction ledger (`transactionLedger`) is an optional persisted
section. `src/lib/transaction-ledger.ts` provides pure reconciliation,
paise/micro-unit validation, import preview with row errors and deterministic
duplicate keys, explicit merge/replace application, and rollback snapshots.
Malformed imports are rejected before application. The ledger does not infer
purchase lots from current holdings or CAS balances; unknown cost provenance
stays explicit. It is included in the existing allowlisted Firestore envelope
under the planning section and remains bounded to protect document-size limits.

`mergeState()` is a separate shallow in-memory merger retained for state-shaped
updates. It merges holdings/maps by key, deeply merges watchdog/insurance/ESOP
nested sections, replaces expenses, merges history by date, unions achieved
milestones and completed-action records. `applyEnvelopeToState()` assigns
envelope data to live state; normalization/validation occurs at load boundaries.

## Write queue semantics and edge behavior

`SyncCoordinator.markDirty()` stores only newest pending envelope, marks
pending/offline, and resets debounce timer. `flush()` returns immediately
offline; if a write is active it returns that promise. Otherwise it removes the
pending envelope, sets syncing, invokes provided save callback. Failure restores
that envelope as pending, marks error and rethrows. Retry loop retries selected
Firestore transient codes/network/timeouts with 500ms×2^attempt delays and at
most three retries beyond initial attempt. Online event flushes pending work;
offline event marks offline. Pause invalidates scheduled timer through
generation; resume flushes if online. Teardown `dispose()` drops pending envelope
after flush attempt and removes browser listeners.

`persistPortfolioState()` invokes local save synchronously first. `sync:false`
or missing auth UID ends there. Otherwise `queuePortfolioSave()` verifies the
active scope UID and coordinator exist, builds envelope with active prior
metadata, updates active envelope, marks dirty and explicitly flushes. The
repository's regular save does not await cloud; `{awaitCloud:true}` exposes
failure to caller. This is important: “local save succeeded” does not mean cloud
write succeeded.

## Firestore save/read details and rules boundary

On save, code removes dynamic `entryUpdatedAt` from state document envelope,
removes `data.mf`, writes schemaVersion `fireOS_v5` and remaining data in one
batch. Metrics measure state doc plus MF entries, but the warning fires on
`stateDocumentBytes` alone above 750KB. It then
fetches existing MF documents, deletes IDs missing from current map, sets each
current document `{kind:'mf', value, updatedAt:lastSavedAt}`, and commits the
holdings batch when non-empty. State and child writes are separate commits, so
they are not one atomic transaction together. On load, state doc envelope is
validated and MF entries fetched/validated; if inline `mf` already exists it is
left unchanged, otherwise child entries are attached. Realtime subscription
maintains local state and holdings snapshots independently, emits combined data
when state envelope is available.

Rules require authenticated `request.auth.uid == path uid`; state envelope keys
are limited to schemaVersion, lastSavedAt, client, serverMetadata, data,
sectionUpdatedAt, entryUpdatedAt, migration, format. Supported schema strings
are fireOS_v2/v3/v4/v5. Owner may delete canonical doc and child holdings. Rules
validate top-level envelope and selected nested structures, bounds and
allowlisted keys independently of Assistant Zod validation. Nested `esopDetails`
content is validated by `validEsopDetails()` (allowlisted keys with required
`shares`/`grantPrice`/`vestingSchedule` and bounded `holdings`/`vestingSchedule`),
matching the client `esopDetails` Zod schema. Client
`isPersistedPortfolioData()` does stricter nested
validation for locally loaded/updated data. Keep both rule emulator tests and
client validator tests when changing schema. The rules also require the profile's
core keys and numeric field types, reject out-of-range ages and financial-year
targets/expenses, reject negative or implausibly large MF units, monthly
amounts and cost bases, and require MF `startDate` values in the supported
`YYYY-MM` or `YYYY-MM-DD` forms. The optional `format` envelope is also
server-validated: it must contain only `normalizedArrays` (boolean) and
`backupVersion` (a bounded string). Several redundant map-cardinality checks
are intentionally omitted because exact key allowlists already enforce the
same bounds and keep the complete rules contract within Firestore's expression
budget.

## External service contracts and refresh triggers

### MFAPI

`fetchNAV(code)` checks fresh memory cache (`age < 4h`), deduplicates by code,
GETs `/mf/{code}`, requires HTTP success and nonempty `data` array, parses first
entry NAV as float and caches timestamp/source/status. Request timeout is 30s.
Any exception, HTTP error, empty data or invalid NAV returns cached NAV even if
stale, otherwise null. `setCachedNAV()` marks manual. `getNAVCacheMap()` derives
fresh/stale status except manual. Startup cache hydration copies persisted map.

### Nifty

`fetchNifty()` uses cache when under one hour. Otherwise it calls the Worker
`GET /api/market/nifty` (timeout 8s); the Worker owns the Yahoo `^NSEI`
request. Level and 52-week high come from the response `level`/`high52w`
fields (high falls back to the level). It timestamps `live`, stores cache and
returns. Fetch failure returns null, not stale cache. Manual modal validates
positive current/high and current ≤ high; setter writes in-memory manual cache.
Separate persisted data is copied into cache during bootstrap.

### Currency and stock quotes

Currency cache keys are normalized concatenated pairs (e.g. `EURINR`). A pair
request calls the Worker `GET /api/market/currency?from=&to=`, which uses Yahoo
symbol `FROMTO=X`, chart range 1 day. Only supported ISO
codes, finite positive rate and numeric provider quote are accepted. Convert
returns same amount for identical codes, fresh cached rate if available, else
network or null. `fetchCurrencyRate()` falls back to cached rate including stale
after failed refresh. Manual rate modal accepts positive value and caches it; no screen currently calls
it. `state.currencyRates` is read and merge-reconciled but has no writer — rates
are memory-cache only. Legacy `eurInrData` is hydrated as `EURINR` at bootstrap if
no generic map exists.

Stock symbols are normalized uppercase; prefix `EPA:`, `NSE:`, `BSE:` maps to
`.PA`, `.NS`, `.BO`. Quotes call the Worker `GET /api/market/quote?symbol=`,
which returns Yahoo daily `regularMarketPrice` and currency; the client applies a
10s timeout with memory + localStorage cache for 15m and in-flight
dedupe. There is no stale quote fallback. ESOP valuations run quote and currency
fetch in parallel for every holding and calculate quantity×price×rate.

### Other outbound calls

PDF.js
is served from local `public/pdfjs/` assets, not a CDN. Assistant requests are
covered by [AI](ai.md).

## Browser environment, security headers, and deployment pipeline

`firebase.json` Hosting serves `dist`, disables trailing slash, rewrites all
paths to index, ignores docs/source metadata. Headers set CSP with local scripts
plus Google auth scripts, inline script/style allowances, allowed Firebase,
MFAPI and Worker `connect-src`; PDF worker may run from self or
blob. CSP also restricts document bases, embedded objects and form targets.
COOP is `same-origin-allow-popups`, X-Frame-Options DENY,
frame-ancestors none, nosniff, strict-origin referrer and no camera/microphone/
geolocation. Google popup behavior depends on the COOP setting.

Quality workflow on PR and main runs Node 22 / Java 21, npm ci, build, lint,
Prettier check, unit tests, Worker tests, the personal-identifier guard, Firestore
emulator tests and Chromium Playwright tests. Deployment workflow on main/manual installs root dependencies,
Worker tests, builds with env, verifies route metadata, lint, format, unit/Worker/
rules tests; deploys Firebase Hosting/rules/indexes, checks Cloudflare tokens,
deploys Worker, then smoke-tests production routes. Details and scripts are in
`.github/workflows/{quality,deploy}.yml` and `scripts/`.

`npm run dev` (same as `npm run dev:ui`) starts the Vite dev server. Route
definitions in `scripts/routes.mjs` feed prerender and route verification. The
production Hosting CSP must allow the configured Worker origin; changing Worker
URL requires updating build variable and connect-src.
