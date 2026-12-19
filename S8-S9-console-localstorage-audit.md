# S8 / S9 — Console logging & localStorage privacy audit (fire-os)

Date: 2026-12-19 · Scope: all `console.*` calls and `localStorage` reads/writes under `src/` · Status: audit complete, no code changes (findings + recommendations)

## S8 — console logging

### Findings

**Gated correctly (no production output):**
- `src/lib/logger.ts` — structured logger no-ops all levels unless hostname is `localhost`/`127.0.0.1`. Production discards logs.
- `lib/storage.ts:131,241`, `modules/api/firestore.ts:138` — verbose logs behind `import.meta.env.DEV` (stripped at build).

**Ungated `console.*` in production (60 call sites classified):**

| Class | Sites | Risk |
|---|---|---|
| Errors/warnings (failures, quota, validation) | `main.ts`, `tab-navigation.ts`, `storage.ts`, `auth-session-controller.ts`, `profile/index.ts`, `daily-tasks.ts`, error-boundary, etc. | **Low — acceptable.** Error paths should log in prod for support. No PII in payloads (state/validation errors only). |
| Financial data at `console.log`/`info` | `modules/api/esop.ts:103–154` (holdings, quotes, valuation results), `modules/api/currency.ts:107` (amounts + conversion), `auth-session-controller.ts:279` (crash-alert deploy amount) | **Low–medium.** Visible to anyone at the keyboard, devtools screenshots, and browser extensions with console access. Data is the user's own; no remote exfiltration. |
| Identity at `console.log` | `modules/auth/firebaseAuth.ts:70,85` (`user.uid` on signup/login) | **Low.** UID is a pseudonymous Firebase id, not an email/phone. |
| Test-only | `portfolioMetrics.test.ts` (`console.info` benchmarks) | None (not shipped in app bundle behavior). |

**No findings for:** PAN, email, phone, tokens, or passwords in any console call.

### Recommendations (not implemented — behavior change, owner call)

1. Wrap the `esop.ts` / `currency.ts` verbose `console.log` payloads in `import.meta.env.DEV` or route through `getLogger()` (one-line each), matching the existing `storage.ts` pattern.
2. Leave error/warn sites ungated — they are the support surface.

## S9 — localStorage

### Inventory (production keys)

| Key pattern | Contents | Notes |
|---|---|---|
| `fireOS_v2`, `fireOS_v2:anonymous`, `fireOS_v2:user:<uid>` | **Full portfolio state** (holdings, SIPs, liabilities, profile incl. name; CAS-derived data) | Per-user scoped; validated by `persistedPortfolioSchema` on read (`storage.ts:102–116`). |
| `epf_annual_contribution` | Single number | Tax calculator scratch. |
| `fire-os-theme`, `STORAGE_KEY` (theme-toggle) | `dark`/`light` | Cosmetic. |
| `fireOS:assistant:consent` (scoped) | Assistant consent flags | Consent state, by design local. |
| `fireOS:assistant:audit` (scoped) | Assistant audit entries (capped `MAX_ENTRIES`) | Local audit trail. |
| `fire-os:nifty-month-baseline` | Month + level number | Nifty baseline. |
| `fire-os:last-exported-at` | ISO timestamp | Export reminder. |
| `${STOCK_QUOTE_STORAGE_PREFIX}${symbol}` | Cached quote | Market cache. |
| Legacy `fireOS_v2` read + migrate | Same portfolio state | Migrated then re-keyed. |

### Findings

- **No secrets, tokens, API keys, passwords or OAuth material** stored by app code. Firebase SDK auth persistence is the SDK's own concern (IndexedDB), not app localStorage.
- **PAN:** parsed from CAS PDFs (`pdf-parser.ts:248`) and **displayed once** in the import preview (`profile/index.ts:1542`, now escaped) but **not written to state or localStorage** — no `pan` field exists in `persistedPortfolioSchema`. Not persisted.
- **Whole-portfolio-in-localStorage is inherent** to the local-first design (guest mode must work offline). Same-origin scripts can read it — the XSS surface is therefore the real gate, hardened in S4. XSS in a browser extension is out of app control.
- `normalizePersistedState` rejects malformed/tampered payloads before use (strict zod, no coercion) — localStorage is treated as untrusted input at the trust boundary. ✅

### Residual risk

- Anyone with device access + browser profile can read financial data from DevTools. Mitigation (OS keychain / encryption at rest) would break guest-mode portability — **not recommended** without an owner decision; disclosure already exists in Profile privacy notice (S7).
