# FIRE OS Assistant — AI and Proposal Reference

## System shape

```text
Deep Chat UI
 -> consent-scoped client state
 -> optional fresh Nifty fetch
 -> buildContextSummary(state, sendExact)
 -> POST { question, contextSummary, messages, sendExact }
 -> Cloudflare Worker (via VITE_ASSISTANT_API_URL, dev and production)
 -> shared shape/prompt policy -> Workers AI (@cf/zai-org/glm-4.7-flash) -> OpenRouter (openrouter/free via AI Gateway BYOK)
 <- { reply, proposedChanges? }
 -> display reply; validate proposal -> diff -> user confirmation
 -> optional re-authentication -> snapshot -> apply -> local/cloud persistence
 -> local-only audit record and action-specific undo record
```

Primary sources are `src/modules/assistant/index.ts`, `src/lib/assistant/`,
`shared/assistant-policy.js`, `worker/src/index.ts`.

## Consent and user scope

Assistant write permission is stored by `consentScope(uid)` in localStorage;
guests have a separate scope. Reads are enabled by default — every question sends
the sanitized context and conversation to the configured provider (see Context
construction and privacy), so the UI copy must not claim purely local
processing; the Profile privacy notice and the assistant consent copy state this
explicitly. Write access is
explicitly toggled in the panel and can be revoked. When the authenticated user
scope changes, pending proposals and attachments are cleared. Chat history is
provided by Deep Chat in the browser; the client normalizes the longest valid
user-starting, user-ending alternating suffix and sends at most 12 messages.
Whitespace-only turns are removed and malformed/non-alternating prefixes are
discarded. Starter prompts submit through the same request handler.

The UI attempts a fresh Nifty fetch before each question. A successful result is
stored locally without cloud sync; failure is non-fatal and uses the existing
cache. The “send exact” boolean is part of the request. It is driven by the
persisted user setting `state.assistant.sendExactFigures`, which defaults to
false, so the UI sends bucketed ranges only unless the user opts in from the
Assistant panel ("Send exact figures"). `buildContextSummary` still accepts an
explicit boolean and defaults to bucketed-only.

## Context construction and privacy

`buildContextSummary` derives valuation from the same `totalNetWorth()` KPI as
the dashboard. It sends:

- constant user label `User`, age band (20s/30s/40s/50s+), and tax slab;
- bucketed FI target, net worth, annual expenses, and each asset category;
- category holding counts;
- valuation coverage percentage, unpriced holding count, and whether the
  aggregate is complete or partial;
- Nifty level, 52-week high, calculated drawdown, timestamp, source, status,
  age-in-minutes, and freshness when valid;
- when `sendExact` is true: exact net worth, FI target, annual expenses,
  monthly SIP contribution, and values by holding class.

Bucket boundaries are `<1L` (<₹100,000), `1–5L` (<₹500,000), `5–25L`
(<₹2,500,000), `25L–1Cr` (<₹10,000,000), and `1Cr+`. Monthly SIP is the sum
of `state.sip[*].monthlyAmount`. Holding groups include MF, SIP, FD, EPF, ESOP,
bonds, custom holdings and demat; net-worth breakdown comes from shared KPI
valuation. Nifty data is omitted unless values and timestamp validate; freshness
is ≤1 hour.

The summary does not include UID, email, real name, date of birth, raw NAV map,
full fund maps, transaction IDs, or expense lists. `redactPII()` exists for
email/UID string redaction. Do not confuse client context minimization with
provider privacy guarantees: the allowed context and conversation are sent to
the configured proxy/provider.

## Request API and server policy

Client endpoint is `${VITE_ASSISTANT_API_URL}/api/assistant/query`; without a
base URL it is same-origin. Browser timeout defaults to 30s. JSON body:

```json
{
  "question": "latest user question",
  "contextSummary": {},
  "messages": [{"role":"user","content":"latest user question"}],
  "sendExact": false
}
```

Shared Zod schemas in `shared/assistant-policy.js` validate request and
proposal-envelope shapes. Message history has 1–12 strict message objects,
strictly alternating user/assistant starting with user; text must be non-empty and ≤6,000 chars. The last message must be the
user question exactly. `contextSummary` is required and must be non-null (400 if
missing). Question is required and ≤4,000 chars. Body is capped at
100 KB by serialized size (and by Content-Length in the Worker). `sendExact` must
be boolean if present. Extra keys are rejected inside message objects; arbitrary
extra top-level body keys are accepted and ignored.

`checkPromptPolicy()` rejects blank/overlong questions (400), destructive
requests such as deleting/wiping/resetting everything (403), and requests for
PII/raw dumps/full portfolio disclosure (403). Each user turn in the submitted
history is checked. This is pattern filtering, not semantic moderation.

Cloudflare Worker route: the Assistant handles only `POST /api/assistant/query`;
the same Worker also serves the separate read-only `GET /api/market/*` proxy (see
[backend](backend.md)). For the Assistant route, in order it verifies the
`Authorization: Bearer` Firebase ID token (missing/invalid/expired => 401 with
`{ error, code: 'unauthenticated' }`; no `FIREBASE_PROJECT_ID` configured => 500),
enforces the
100 KB body cap (413), parses JSON (400), validates message shape and prompt
policy, then applies a Cloudflare rate limit of 20 requests per minute keyed per
verified user, plus a per-IP guard as a second layer (binding failure => 503),
before calling the primary model. CORS allows configured
`ALLOWED_ORIGIN`, a comma-separated origin allowlist (entries are trimmed; `*`
allows any origin), preflight admits the `Authorization` header, and responses
expose `x-assistant-provider`. A request whose `Origin` is not in the list does
not receive its own origin echoed back, so the browser blocks it. The allowlist
must cover every host the UI is served from: both Firebase Hosting hosts
(`fire-os-dd6d6.firebaseapp.com`, `fire-os-dd6d6.web.app`), the AI Studio
preview hosts, and the local dev server. Inference calls Workers AI directly
(`@cf/zai-org/glm-4.7-flash`, single attempt with `gateway: { id: env.GATEWAY_ID,
collectLog: false }`, no model alias) and falls back to OpenRouter's free router
(`openrouter/free`) via the AI Gateway OpenRouter completions endpoint using
`cf-aig-authorization: Bearer <CF_AIG_TOKEN>`,
`cf-aig-collect-log-payload: false`, `cf-aig-request-timeout: 15000`,
`cf-aig-max-attempts: 1`, and gateway BYOK (no `Authorization` header,
`max_tokens: 2048`, 25s outer timeout). If neither `AI` nor the gateway
fallback config (`ACCOUNT_ID`, `GATEWAY_ID`, `CF_AIG_TOKEN`) is available, the
Worker returns 500 before any model call. Fallback HTTP `429` returns a friendly
retry message; any other dual-provider error degrades to HTTP 200
`{ reply, fallback: true }` with a deterministic "temporarily unavailable"
reply; provider error detail never reaches the client. Other failures: malformed
input 400/413; bad route 404.

Request shape/prompt policy live in `shared/assistant-policy.js`, covered by
`worker/test/`. Treat model error detail and user questions as potentially
sensitive operational data.

The Worker response includes `provider` (`workers-ai` or `openrouter`), `model`,
and the `x-assistant-provider` header on success (rendered as a subtle caption
in the UI), or `fallback: true` when neither provider can answer; the UI keeps
the deterministic safety message and performs no proposal workflow. Models are
fixed in code (`PRIMARY_MODEL` and `FALLBACK_MODEL`); no paid model route is
selected implicitly.

## Model output and proposal extraction

System instruction says use only supplied context for user-specific facts,
distinguish facts/calculations/recommendations, default to 80 words, use INR,
avoid PII/raw data, and only propose minimal top-level JSON when needed. It
clarifies `exact.holdings.sip` means current SIP market value, while
`exact.monthlySipContribution` is the monthly contribution.

Models are fixed to `@cf/zai-org/glm-4.7-flash` (Workers AI free tier, direct
model id) first, then the `openrouter/free` router fallback via AI Gateway BYOK.
Reply extraction reads Workers AI's response/choices text or OpenRouter's first
choice message content. Proposal extraction accepts
only a complete JSON object or complete fenced JSON response, then
`PERSISTED_ALLOWLIST` projects allowed assistant-writable top-level portfolio
and action fields and removes runtime/underscore keys, including valuation
caches and privacy controls. Extraction does not establish semantic correctness;
the browser applies the complete persisted-state schema to the merged candidate
before review or acceptance. Firestore rules independently validate cloud writes.

## Proposal validation and user-mediated writes

`applyAssistantProposal()` requires a non-empty plain object of ≤25 keys.
Every key must be an assistant-writable persisted portfolio/action field and
cannot start with `_` or be a runtime field. It recursively merges plain
object sections into current state, strips runtime fields and checks the
complete candidate with `isPersistedPortfolioData()`. On success it returns a
recursive leaf-level diff. Arrays are shown as section replacements.

If write consent is disabled, the proposal is not applied and the UI asks the
user to enable writes. With consent, the user sees before/after fields and
chooses Confirm or Reject. Task management rides this same flow as a DELTA,
never a list replacement: `todos` items upsert by id (omitted fields of
existing tasks — notes, `createdAt`, done flag — are preserved client-side)
and deletions travel in the proposal-only `todoDeleteIds` key, which the
client interprets and strips before persistence. `todos` and
`todoDeleteIds` are allowlisted on both sides (client
`ASSISTANT_WRITABLE_KEYS` and the Worker `shared/assistant-policy.js`
allowlists). Task titles reach the model only behind the separate opt-in
`assistant.shareTasks` (default off; "Share task titles with the Assistant"
toggle next to Send exact figures) — when off, context `tasks` is empty and
the model must not propose task changes. When on, context carries
id/title/dueDate/done for every task (notes and `createdAt` never leave the
device), the `todos_list` tool reports id/title/dueDate plus open/overdue
counts, task diffs render per-task (add/complete/delete by title), and any
deletion is classified destructive so it requires re-authentication. `classifyProposal()` requires reauthentication for
removed holding entries, numeric deltas ≥₹1,000,000, and list reductions of at
least 10. Google users reauthenticate by popup; password users re-enter the
password; guests must type `CONFIRM`. Unsupported provider types have no
successful reauth path.

On confirm the client revalidates against current state and rejects a stale
proposal if the active identity scope or state fingerprint changed since the
review card was created. It then records a pre-change snapshot, applies the
proposal, and persists. Cloud save is a separate checkbox
enabled only for signed-in users. Failed cloud persistence reports that local
change remains and offers undo. The audit stores at most 50 entries per scope,
newest last; it includes timestamp, first 200 chars of triggering question,
diff, decision, cloudSaved and notes. It is local-only and not synced. Undo
restores the action-specific pre-change state only when the active portfolio
still matches the post-action fingerprint, then persists it through the active
portfolio repository. Unrelated edits invalidate the assistant undo.

## Error behavior and operations

Client maps non-2xx responses to `AssistantRequestError(status)`, AbortError to
timeout copy, and other failures to connectivity copy. A 401 renders the
sign-in message; a signed-out user (or a reload that has not yet restored the
Firebase session) gets the same sign-in prompt and no request is sent. Provider
failures now surface as the deterministic `fallback` reply, so remaining proxy
errors indicate policy rejections, rate limiting,
or origin/CSP mismatch. Browser bundle must contain the intended
`VITE_ASSISTANT_API_URL`. `CF_AIG_TOKEN` stays server-side and the OpenRouter
key lives only in AI Gateway Provider Keys (BYOK);
model errors are logged server-side via `console.warn`.

Relevant checks: `npm run test:worker`, unit tests under
`src/lib/assistant/`, and `e2e/assistant.spec.ts`. If changing a request,
proposal or privacy contract, update both proxy boundary tests and the UI flow.

## Full request trace: from chat event to model result

1. `DeepChatElement.connect.handler` receives transcript. UI drops empty turns,
   maps Deep Chat `ai` to API `assistant`, and takes last 12 messages. Only the
   latest user message is `question`.
2. Before creating context, UI calls market-data `fetchNifty()`. Successful
   data overwrites state `niftyData` and `niftyHigh` and persists locally with
   cloud sync disabled. Network failure is ignored so request can use old
   persisted Nifty data.
3. UI calls `buildContextSummary(state, state.assistant.sendExactFigures)`. The
   setting is off by default; the helper independently supports an explicit
   boolean and defaults to false. It updates Nifty freshness label and calls
   browser `queryAssistant()` with timeout 30s, JSON content type and no auth
   header. CORS/proxy endpoint is from `VITE_ASSISTANT_API_URL`, or relative
   same-origin when unset.
4. `validateAssistantRequest()` validates body and message alternation, exact
   last question match, boolean sendExact and serialized size. Every user turn
   is scanned by regex prompt policy. Provider receives context serialized as
   JSON text preceded by system instructions; messages are appended as chat
   transcript.
5. Worker applies user/IP limiters, calls Workers AI (`@cf/zai-org/glm-4.7-flash`,
   single attempt via AI Gateway `default` with payload logging disabled), and
   falls back to `openrouter/free` via AI Gateway BYOK (`max_tokens: 2048`, 25s
   timeout) on failure or empty output.
6. Proxy extracts the model response text, extracts proposal candidate
   separately, and returns `{reply, provider, model, proposedChanges?}` with
   `x-assistant-provider`.
7. UI sends reply to chat. It defers proposal card until Deep Chat's new `ai`
   response callback; `pendingProposal` is single-slot module memory. Request
   failures send Deep Chat error, append an escaped text attachment and toast.
8. Any identity scope change clears pending proposal and assistant attachment
   DOM; prior conversation transcript ownership is Deep Chat component state,
   while only the last 12 turns are sent on each request.

## Prompt differences and model selection

Both prompts tell model not to invent user facts, keep responses concise,
explain plain language, use INR, not reveal/request PII, propose only minimal
top-level JSON, and leave all mutations for explicit client approval. Production
Worker prompt is inline in `worker/src/index.ts` and defaults to <=80 words.

Inference uses Workers AI `@cf/zai-org/glm-4.7-flash` first (single attempt,
no alias) and falls back to the `openrouter/free` router via Cloudflare AI
Gateway BYOK using the server-side `CF_AIG_TOKEN` secret. Each turn emits custom
spans (`invoke_agent` wrapping a nested `chat` span, identity attributes on
both, conversation id as an opaque hash of the uid) with traces at 100% sampling
and **metadata only** — no message/system-instruction payloads are recorded
(`[observability.traces]` + `[observability.agents]` in `worker/wrangler.toml`).
(History: a Dec 2026 Workers AI stint was abandoned — llama-3.1-8b-instruct-fp8
deprecated (5028), muse-ember via AI Gateway needed prepaid credits (2021),
native llama-3.2-3b exhausted the 10k/day free neurons (4006); owner directed
the OpenRouter free route.)

## Consent/storage implications

`canReadPortfolio()` always returns true; reads do not require separate consent
toggle. Only write permission is opt-in (`allowWrites:false` default). Consent
key is `${scope}:fireOS:assistant:consent`, with scope `anonymous` or
`user:{uid}`. Existing `suggestChanges` legacy true value is accepted as write
consent. Data context is generated from appState and sent to configured backend
when a question is asked, independent of write toggle. `sendExact` controls
range vs exact aggregates within summary builder; it is driven by the persisted
`state.assistant.sendExactFigures` setting, which defaults to false, so today's
UI sends range buckets only until the user opts in. See
`scripts/routes.mjs` if adjusting UI behavior.

Assistant audit key is `${activePortfolioStorageKey}:fireOS:assistant:audit`;
for anonymous scope it is isolated from signed-in UID. Audit record first 200
characters of question plus before/after proposal values. The audit is local,
bounded to 50 entries and can include financial detail in diffs. It is not
uploaded through portfolio sync. Portfolio undo snapshots use sessionStorage
and are independent of the assistant audit.

## Proposal review subtleties

Server proposal extraction accepts only a complete plain or fenced JSON object;
malformed or prose-wrapped JSON yields no proposal. Server allowlist prevents
unknown top-level output; nested payloads remain the browser's responsibility.
Client constructs candidate from current state and recursively merges each
plain-object section; complete persisted-state validator then validates
recursive known shapes. Extra unknown nested keys fail exact shape checks.

Client `classifyProposal()` treats top-level object updates in holdings key set
as a full key set when detecting removals. Recursive candidate merging
preserves omitted nested siblings, while explicit numeric changes at any
nested path are checked for the high-value reauthentication threshold.
Proposals replacing arrays can trigger reauth if at least ten entries
disappear. Validation, scope, and state fingerprint are rerun immediately
before confirm to catch identity or state changes since preview.

Snapshot flow: commit records current state before apply, applies values in
place, records an assistant-only inverse with the resulting state fingerprint,
then `persistPortfolioState()`. The inverse is reserved before mutation; if
session storage cannot accept it, the proposal is rejected without a state or
persistence change. Local save happens before awaited cloud sync.
If cloud fails after local write, implementation retains state locally, records
`save-failed`, and offers Undo. Undo uses the matching assistant inverse only;
an intervening edit causes a safe no-op.

## Failure matrix

| Stage | Observable outcome | State effect |
| --- | --- | --- |
| Nifty refresh before question | ignored error; continue | prior cache remains |
| Browser request abort after configured timeout | “Request timed out” | no mutation |
| Proxy validation / policy error | API error text and toast | no mutation |
| Rate limiter unavailable/limit exceeded | 503/429 response | no mutation |
| OpenRouter error/empty response | deterministic `fallback` reply (200) | no mutation |
| No proposal extraction | reply only | no write workflow |
| Invalid proposal | validation error/audit row | no mutation |
| No write consent | review notice | proposal not applied |
| Reject | rejection audit | no mutation |
| Reauth cancel/fail | reauth-required audit | no mutation |
| Valid confirmation, local save succeeds | confirmation/audit/toast | state and localStorage updated |
| Cloud sync fails | save-failed, Undo prompt | current state remains locally changed |

## Test map and maintenance points

- Sanitization/bucketing: `src/lib/assistant/sanitize.test.ts`.
- Consent scope/default/migration: `consent.test.ts`.
- Proposal validation/diff/classification: `proposal.test.ts`.
- Local action audit: `audit.test.ts`.
- Browser client/request errors: `client.test.ts`.
- Worker routing, limits and upstream behavior: `worker/test/` and
  `npm run test:worker`.
- User flow: `e2e/assistant.spec.ts`.

For a state schema change, update the TypeScript allowlist/validator, shared
JavaScript proposal allowlist, `firestore.rules` as needed, and proposal tests.
For endpoint/message changes, keep local and Worker contracts aligned even
though prompts and limiter infrastructure intentionally differ.
