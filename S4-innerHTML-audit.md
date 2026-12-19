# S4 — innerHTML / XSS audit (fire-os)

Date: 2026-12-19 · Scope: all `innerHTML` interpolations under `src/` · Status: high-risk findings fixed, gate green

## Method

1. Grepped every `innerHTML` assignment and template literal feeding it.
2. Classified each interpolation by source: **user/profile strings** (name, fund names, labels, email), **schema-validated numbers** (zod `z.number()` via `persistedPortfolioSchema`), **static constants**.
3. Verified the trust boundary: every persisted load path (`lib/storage.ts`, `modules/profile/backup-import.ts`, `modules/profile/csv-import.ts`) runs `normalizePersistedState` → `persistedPortfolioSchema` (`z.strictObject`, **no coercion**; `normalizePersistedState({ profile: { name: 7 } })` returns `null`). Tampered backup/CSV payloads with wrong-typed values are rejected wholesale.
4. Applied `escapeHtml` (`src/lib/sanitize.ts`, escapes `& < > " '`) at every user-string → HTML site.

## Fixed in this pass (high risk)

| Site | Payload source | Fix |
|---|---|---|
| `modules/profile/index.ts` — profile form `value="…"` inputs (name, DOB, expenses, FI target, income; SIP name/code/startDate; other-holding, liability fields) | Profile state / CAS-imported fund names | `escapeHtml(...)` |
| `modules/profile/index.ts` — RD/SGB/gov/realty **date** fields (`startDate`, `maturityDate`, `issueDate`, `purchaseDate`) | `z.string()` (format not enforced) | `escapeHtml(...)` |
| `modules/calculators/tax/index.ts:110` — `<td>${rec.fundName}</td>` | CAS/MF fund names | `escapeHtml(...)` + import |
| `modules/esop/index.ts` — `${allocation.label}` (4 sites) | `fundBucketSchema.label` (free string ≤40) | `escapeHtml(...)` |
| `modules/auth/index.ts:327` — reset email in modal body | User-typed email | `escapeHtml(...)` + import |
| `modules/calculators/index.ts:504` — fund-bucket `<option>` label | `fundBucketSchema.label` (free string) | `escapeHtml(...)` |

## Previously fixed (S1, retained) + S1 residual found in this audit

- `modules/profile/index.ts` — CAS import preview block (~line 1541): the S1 fix was **not actually present** — `result.investor.name`, `result.investor.pan`, `result.asOnDate` and the SOA `h.schemeName` were still raw interpolations feeding `preview.innerHTML`. All four now escaped (hostile-CAS-PDF vector: attacker-controlled PDF text → HTML injection).
- `modules/insurance/index.ts` — provider/expiry text inputs already escaped in earlier pass.

## Analyzed and deliberately NOT changed

- **Numeric `value="…"` interpolations** (insurance cover/premium/family size, tax inputs, ESOP calculator, calculators corpus/SIP/retirement, profile amounts/rates): values are `z.number()`-validated at every trust boundary; a hostile string cannot survive `normalizePersistedState`. Runtime writes come from `parseFloat`/`Number`-parsed form fields.
- **`ui/Modal.ts:40`** (`modal-body.innerHTML = content`): generic HTML-content API; `title` uses `textContent`. All current callers pass either static HTML or `escapeHtml`-wrapped user data (verified: assistant re-auth reasons, auth messages). Contract documented here: **callers must escape user data before passing `content`.**
- **`swp.startDate.substring(0, 7)`** in `calculators/index.ts:498`: truncation to 7 chars cannot complete an attribute-breakout payload.
- **`Math.round(...)` assumption inputs, `formatCurrency(...)` outputs**: constructor-controlled output, no user bytes pass through.
- Internal UTC cache keys (`modules/dashboard/kpis.ts` month rollover) — not user-facing.

## Live vs. unmounted surface (important context)

Migration state (`src/app/routes.tsx` + `src/main.ts` registry): **profile, dashboard, plan, insurance, esop, portfolio, goals are React-migrated** — their legacy `mount()` is a no-op, so the legacy `modules/profile|insurance|esop|plan` innerHTML templates are **currently unmounted** (defense-in-depth fixes above; they matter if a mount is re-enabled). The **live** legacy modules are **calculators** and **assistant** only:

- `modules/calculators/index.ts` + `tax/index.ts` — **live** (legacy bridge owns `/calculators`): `rec.fundName` escaped ✅; compare-scenario labels already escaped (`index.ts:672`); crash panels interpolate parsed numbers/static strings only.
- `modules/assistant/index.ts` — **live**: shell HTML is static/boolean-only; all chat, proposal and audit content renders via `textContent` (lines 960–1056) — safe by construction.
- React routes — JSX (escaped by construction). Exactly **one** `dangerouslySetInnerHTML` exists in all of `src/`: `routes/profile.tsx:565` (`mfCentralGuidance`) — its dynamic parts (`asOnDate`, `kind`) are `escapeHtml`-wrapped, the rest is static/`Date`/number output. The "24 uses" in the TODO referred to the built bundle, not distinct source sites.

## Residual risk

- XSS surface now requires either a schema bypass (zod strict-object gap) or a new raw-interpolation call site. New `innerHTML` templates interpolating state **must** wrap user strings in `escapeHtml`.
- `sanitize.test.ts` covers escaping itself; there is no lint rule forbidding raw interpolation — regression is caught only by review.
