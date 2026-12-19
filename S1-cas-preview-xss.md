# S1 — CAS Preview XSS Fix Verification

**Status:** Partial fix applied. XSS risk remains in the legacy innerHTML path; the newer React path is safe.

## How CAS Preview Renders Scheme Names

The CAS PDF import flow has two rendering paths:

### 1. Legacy innerHTML path (`src/modules/profile/index.ts`, lines ~1541‑1568)

When a CAS PDF is parsed, the preview modal (`#pdf-confirmation`) builds an HTML string and assigns it to `preview.innerHTML` (line 1568). The relevant section for mutual‑fund holdings (lines 1544‑1547) constructs:

```ts
soaHoldings.forEach(h => {
  html += `<p>${h.schemeName}: ${Math.round(h.balanceUnits)} units`;
  html += ` | Invested: ₹${Math.round(h.investedValue).toLocaleString('en-IN')}`;
  html += ` | Current: ₹${Math.round(h.marketValue).toLocaleString('en-IN')}</p>`;
});
```

Here **`h.schemeName` is inserted directly without escaping**. If a malicious CAS PDF contains a scheme name with HTML/JS (e.g., `<img src=x onerror=alert(1)>`), it will execute in the user's browser when the preview modal is opened.

**Other unescaped values in the same block:**
- `result.investor.name` (line 1542)
- `result.investor.pan` (line 1542)

**Values that *are* escaped with `escapeHtml`:**
- `kind` (line 1556)
- `diagnostics` items `d` (line 1557)
- SIP plan counts (lines 1559‑1561)
- `plan.added` and `plan.updated` arrays (lines 1563, 1566)
- Demat holdings' `schemeName`, `balanceUnits`, `marketValue` (line 1553)

### 2. Newer React path (`src/app/routes/profile.tsx`, line 1115‑1118)

The React route renders the preview via:

```tsx
<pdfPreview && (
  <div id="pdf-preview" className="mb-4 max-h-60 overflow-auto text-sm">
    <pre>{JSON.stringify(pdfPreview, null, 2)}</pre>
  </div>
)}
```

`JSON.stringify` automatically escapes all special characters, so **this path has no XSS risk**.

## Whether `escapeHtml` is Applied

| Area                              | `escapeHtml` used? |
|-----------------------------------|--------------------|
| Mutual‑fund scheme names (innerHTML) | **No** — XSS risk |
| Investor name/PAN (innerHTML)      | **No** — XSS risk |
| Demat holdings scheme names        | **Yes** (line 1553) |
| `kind`, diagnostics, plan items    | **Yes** |
| React `pdf-preview`                | **N/A** (uses `JSON.stringify`) |

The `escapeHtml` helper exists in `src/lib/sanitize.ts` (line 12) and is imported at the top of `profile/index.ts` (line 7):
```ts
import { escapeHtml } from '@/lib/sanitize';
```
However, it is **not applied** to the mutual‑fund scheme names or investor name/PAN in the innerHTML template.

## XSS Risk Remaining

**Yes.** The legacy `innerHTML` preview (the path most users hit when opening the CAS import modal) does **not** escape scheme names or investor data, allowing stored XSS via hostile CAS PDF content.

**Code lines with risk** (from `src/modules/profile/index.ts`):

| Line | Content | Risk |
|------|---------|------|
| 1542 | `html += \`<p><strong>${result.investor.name}</strong> \| PAN: ${result.investor.pan}</p>\`;` | Unescaped investor name & PAN |
| 1545 | `html += \`<p>${h.schemeName}: ...\`;` | Unescaped scheme name (main XSS vector) |
| 1552‑1554 | Demat holdings — **properly escaped** with `escapeHtml` |

## Recommendation

Apply `escapeHtml` to the three unescaped inserts in the innerHTML template:

```ts
// Line 1542 – escape investor name and PAN
html += `<p><strong>${escapeHtml(result.investor.name)}</strong> | PAN: ${escapeHtml(result.investor.pan)}</p>`;

// Line 1545 – escape scheme name
html += `<p>${escapeHtml(h.schemeName)}: ${Math.round(h.balanceUnits)} units`;

// Additionally, the whole `h.schemeName` usage should be escaped wherever it appears in HTML output.
```

After this fix, the legacy innerHTML path will be on par with the React path in terms of XSS safety. The React `pdf-preview` route remains safe as‑is.
