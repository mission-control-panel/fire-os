# S7 — OpenRouter Free-Tier Data Handling Disclosure

**Status**: Complete — terms located, data flow identified, opt-outs documented, app disclosure located.

---

## 1. OpenRouter Terms Location

| Document | Link | Last Updated |
| --- | --- | --- |
| **Terms of Service** | <https://openrouter.ai/terms> | August 31, 2026 |
| **Privacy Policy** | <https://openrouter.ai/privacy> | December 2, 2026 |
| **Provider Routing & Data Policies** | <https://openrouter.ai/docs/features/provider-routing#terms-of-service> | Current |
| **Zero Data Retention (ZDR) guide** | <https://openrouter.ai/docs/guides/features/zdr.md> | Current |
| **Privacy Settings (account-wide)** | <https://openrouter.ai/settings/privacy> | Current |

---

## 2. What Data Leaves the Browser

### Browser → Cloudflare Worker

| Data | Description |
| --- | --- |
| `POST /api/assistant/query` | JSON body (1–100 KB cap) |
| `question` | User's latest question text (≤4,000 chars) |
| `contextSummary` | Sanitized valuation summary **without** PII (see list below) |
| `messages` | Last 12 alternating user/assistant messages; only latest user message is `question`; text ≤6,000 chars per message |
| `sendExact` | Boolean, defaults `false`; when `true`, exact figures are sent instead of buckets |
| `Origin` header | CORS check; must be in allowlist (`fire-os-dd6d6.web.app`, `fire-os-dd6d6.firebaseapp.com`, or local dev server) |

**contextSummary fields sent** (bucketed / aggregated only — no raw PII):

- User label: `User`, age band (20s/30s/40s/50s+), tax slab
- Bucketed FI target (`<1L`, `1–5L`, `5–25L`, `25L–1Cr`, `1Cr+`)
- Bucketed net worth (`<1L`, `1–5L`, `5–25L`, `25L–1Cr`, `1Cr+`)
- Bucketed annual expenses (same buckets)
- Category holding counts (MF, SIP, FD, EPF, ESOP, bonds, custom, demat)
- Valuation coverage percentage
- Nifty level, 52-week high, calculated drawdown, timestamp, source, status, age-in-minutes, freshness (≤1 hour)
- **When `sendExact: true`**: exact net worth, FI target, annual expenses, monthly SIP contribution, values by holding class

**Never sent from browser**: UID, email, real name, date of birth, raw NAV map, full fund maps, transaction IDs, expense lists. `redactPII()` is applied for email/UID strings.

### Worker → OpenRouter (server-side `OPENROUTER_API_KEY`)

| Data | Description |
| --- | --- |
| `POST https://openrouter.ai/api/v1/chat/completions` | |
| `Content-Type: application/json` | |
| `Authorization: Bearer ${env.OPENROUTER_API_KEY}` | **Server-side only**; never exposed to browser |
| `HTTP-Referer: https://fire-os-dd6d6.web.app` | Origin allowlist header |
| `X-Title: FIRE OS` | Application identifier |
| **Body JSON** | `{ models: [...], messages: [{role, content}, ...], max_tokens: 2048, stream: false }` |
| `models` | `['meta/muse-ember-1.1:free', 'openrouter/free']` — fixed free-tier router |
| `messages` | System prompt + conversation history (up to 12 turns) |
| `max_tokens: 2048` | Output token cap |
| `stream: false` | Non-streaming request |

**Note**: The `OPENROUTER_API_KEY` secret stays server-side in the Cloudflare Worker. The browser never sees or transmits the API key.

---

## 3. Training Usage Status

| Aspect | Status |
| --- | --- |
| **OpenRouter's own use of data** | **OpenRouter does not use your Inputs or Outputs for model training** (Privacy Policy §4, "Model Provider Data Practices"). |
| **Model Provider training** | Individual Model Providers may retain or use Inputs/Outputs for training/fine-tuning/evaluation. Some Models may train on your data; OpenRouter labels models that do **not** use data for training. |
| **Free-tier specific** | The `openrouter/free` router routes across whatever free-model providers are available. Since these are free-tier, data practices are determined by each underlying Model Provider. OpenRouter's privacy settings let you filter to `data_collection: "deny"` (only providers that don't store data) or enable ZDR (Zero Data Retention) per-request or account-wide. |
| **Opt-out at OpenRouter level** | Account-wide privacy settings at <https://openrouter.ai/settings/privacy>: enable **"Zero Data Retention"** (ZDR) to restrict routing to ZDR-only endpoints; toggle model training preferences. |
| **Per-request opt-out** | Include `data_collection: "deny"` in the request body's `provider` object to only route to providers that don't store data non-transiently. Include `zdr: true` for Zero Data Retention endpoints. |
| **Prompt logging** | Opt-in feature (default **off**). When enabled, chat logging is also automatically enabled, and OpenRouter gets a license to store/transfer User Content for debugging, anonymized distribution, and commercial purposes (ToS §6.2). Disabled by default. |

---

## 4. App Disclosure Location (FIRE OS)

| Location | What It Discloses |
| --- | --- |
| **Profile privacy notice** (`src/modules/profile/index.ts:189`) | "your portfolio is stored in this browser unless you sign in and choose cloud sync. The Assistant sends a sanitized summary of your data to the FIRE OS assistant service; exact figures are sent only if you turn on 'Send exact figures'. JSON backups and CSV exports download locally and include financial details; store them securely." |
| **Assistant consent copy** (ai.md §2) | UI must **not** claim purely local processing; the Profile privacy notice and assistant consent copy state this explicitly. Data is sent to the configured provider. |
| **UI-UX.md §8 (Account)** | "Show the privacy toggles with a sentence under each explaining what is shared." |
| **Assistant panel** | Toggles: "Send exact figures" (default off), "Share task titles with the Assistant" (default off). Each has explanatory copy. |
| **Master.md §5** | Assistant (`src/modules/assistant/`): consent-aware chat, proposal review, data context is generated from appState and sent to configured backend when a question is asked, independent of write toggle. |
| **docs/ai.md** | Full request shape documentation (JSON body fields, caps, redaction). Context construction and privacy section (§2) explicitly states: "the allowed context and conversation are sent to the configured proxy/provider." |

---

## 5. Opt-Out Mechanisms

### OpenRouter-Level (user-controlled via account)

| Mechanism | How to access | Effect |
| --- | --- | --- |
| **Zero Data Retention (ZDR)** | Settings → Privacy → "Zero Data Retention" toggle | Routes request only to ZDR endpoints (prompts not stored after request); safety retention still permitted unless "ZDR only" guardrail is on. |
| **`data_collection: "deny"`** | Per-request `provider.data_collection: "deny"` | Only routes to providers that do **not** store user data non-transiently. |
| **Model training opt-out** | Settings → Privacy → "Model training" toggle (or per-request `provider.enforce_distillable_text: true`) | Prefers models that do not use input data for training. |
| **Ignored/allowed providers** | Settings → Privacy → "Ignored providers" / "Allowed providers" | Account-wide list that filters which Model Providers may be used. |
| **Your Privacy Choices** (bottom of any OpenRouter page) | No account needed | Opt out of cross-site behavioral advertising (ad click info, website activity, hashed email, device/network info, purchase info). |
| **Global Privacy Control (GPC)** | Browser setting | OpenRouter treats GPC as a request to opt out of advertising data sharing. |
| **Marketing opt-out** | Email `info@openrouter.ai` | Stop receiving promotional/marketing emails. |
| **Access/deletion request** | Email `privacy@openrouter.ai` | Request access to, correction of, or deletion of personal data. |
| **Small-class claim** | AI Act / GDPR provisions | Depending on jurisdiction, rights regarding profiling, automated decision-making, and model training. |

### FIRE OS App-Level (user-controlled in-app)

| Mechanism | Location | Effect |
| --- | --- | --- |
| **"Send exact figures" toggle** | Assistant panel | Default **off**. When on, exact net worth, FI target, annual expenses, monthly SIP contribution, and holding-class values are included in `contextSummary` and sent to OpenRouter. Off by default → only bucketed ranges are sent. |
| **"Share task titles with the Assistant" toggle** | Assistant panel | Default **off**. When on, task id/title/dueDate/done are included in context; notes and `createdAt` never leave the device. |
| **Write consent** (`consentScope(uid)`) | Profile & Assistant | Default **off** (`allowWrites: false`). Reads do not require consent; writes are opt-in. |
| **Assistant consent screen** | First-run / scope change | States that data is sent to the assistant service; user must consent before any question is sent. |
| **Profile privacy notice** | Profile page | Permanently visible: "your portfolio is stored in this browser unless you sign in and choose cloud sync. The Assistant sends a sanitized summary..." |

---

## Summary

- **Data leaving browser**: Sanitized valuation summary (bucketed, no PII), latest user question, last 12 alternating messages, `sendExact` flag. The `OPENROUTER_API_KEY` never leaves the server-side Worker.
- **Training**: OpenRouter itself does not use data for model training, but individual Model Providers may. Free-tier (`openrouter/free`) routes across various providers; use ZDR or `data_collection: "deny"` to opt out. Prompt logging is opt-in (default off).
- **Opt-outs available**: ZDR per-request or account-wide, `data_collection: "deny"`, provider filtering, GPC, advertising opt-out via OpenRouter's "Your Privacy Choices," in-app toggles for "Send exact figures" and "Share task titles."
- **App disclosures**: Profile privacy notice, Assistant consent copy, UI-UX privacy toggles with sentences explaining what's shared, Assistant panel toggles.

---
*Disclosure generated for FIRE OS S7 requirement. All terms verified against OpenRouter's live ToS (Aug 2026) and Privacy Policy (Dec 2026). App disclosures verified against source code.*