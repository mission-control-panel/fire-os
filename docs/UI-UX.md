# UI-UX — FIRE OS Design Guideline

Version 1.0 · Mobile-first · Dark and light themes at equal priority

This guideline covers the design system for FIRE OS: principles, tokens, components, patterns, and accessibility. It's written so a designer and a developer can build from it without asking what a screen should look like. Where I make a recommendation rather than a verified fact, I've said so. Exact values (for example, final hex codes) should be checked in your design tool before launch.

This document should be reviewed **in conjunction with** `docs/ui.md` (design token spec) and `docs/master.md` (system map). It extends rather than replaces them.

---

## 1. Principles

1. **Your money first.** Every screen leads with the user's own numbers. Market data and jargon come after.
2. **Say what's missing, and what to do about it.** Never show a bare "Unavailable," "Unknown," or "0." Every empty state has a reason and one next step.
3. **One primary action per screen.** Use the accent colour for that action only.
4. **Trust is visible.** Show where a number came from, when it was updated, and how complete it is.
5. **Mobile first, desktop adds.** Layouts start at 360px wide. Desktop adds columns but never changes the order of information.
6. **Plain language, Indian context.** "Mutual fund statement (CAS)" not "CAS." Money in ₹ with Indian grouping. Dates as "19 Dec 2026."
7. **Equal dark and light.** Both themes come from the same tokens and are reviewed together.

---

## 2. Foundations

### 2.1 Colour tokens

Use semantic names in components, never raw hex values. Each token has a dark and a light value.

| Token | Use | Dark | Light |
|---|---|---|---|
| `bg.canvas` | Page background | `#14110F` | `#FAF8F5` |
| `bg.surface` | Cards, panels | `#1E1B18` | `#FFFFFF` |
| `bg.surface-raised` | Dropdowns, sheets | `#2A2622` | `#FFFFFF` (with shadow) |
| `bg.input` | Form fields | `#24201C` | `#F3F0EC` |
| `border.subtle` | Card edges | `#2F2A25` | `#E7E2DB` |
| `border.strong` | Focused or selected | `#5A5049` | `#B9AFA3` |
| `text.primary` | Headings, key numbers | `#F5F1EC` | `#1A1714` |
| `text.secondary` | Body, labels | `#B8AFA5` | `#5C554D` |
| `text.muted` | Hints, timestamps | `#8A8178` | `#7C746B` |
| `accent.primary` | Primary button, active nav | `#F08A3C` | `#D9691F` |
| `accent.on-primary` | Text on primary button | `#14110F` | `#FFFFFF` |
| `status.positive` | Gains, complete | `#6BCB8B` | `#1F7A45` |
| `status.warning` | Incomplete, stale | `#E8B84A` | `#8A5A00` |
| `status.danger` | Errors, delete | `#F07A7A` | `#B3261E` |
| `status.info` | Tips, neutral notices | `#7AB8E8` | `#1F5F8B` |

**Contrast rule:** body text must meet WCAG AA (4.5:1) against its background in both themes. Large numbers and headings must meet 3:1. Check every token pair in your design tool before sign-off.

**Accent rule:** orange is for primary actions and the active navigation item only. Do not use it for decoration, charts, or warnings. Warnings use `status.warning`.

**Status colours always come with an icon and text.** Colour alone never carries meaning.

### 2.2 Typography

Font: **Inter** (or a system fallback). Use tabular figures for all money and percentages so columns align.

| Style | Size / line height (mobile) | Weight | Use |
|---|---|---|---|
| `display.number` | 40 / 44 | 700 | Net worth hero number |
| `h1` | 28 / 34 | 700 | Screen titles |
| `h2` | 20 / 26 | 600 | Card titles |
| `h3` | 17 / 24 | 600 | Section labels |
| `body` | 16 / 24 | 400 | Main text (16px minimum on mobile) |
| `body.small` | 14 / 20 | 400 | Supporting text |
| `label` | 13 / 18 | 500 | Form labels, metadata |
| `caption` | 12 / 16 | 400 | Timestamps, legal text only |

On desktop, `display.number` rises to 48 / 56 and `h1` to 32 / 40. Nothing goes below 12px.

### 2.3 Spacing and layout

- **Base unit:** 4px. Use the scale 4, 8, 12, 16, 20, 24, 32, 40, 48.
- **Screen margin:** 16px on mobile, 24px on tablet, 32px on desktop.
- **Card padding:** 16px on mobile, 24px on desktop.
- **Gap between cards:** 12px on mobile, 16px on desktop.
- **Max content width on desktop:** 960px for most screens. Tables and charts may use the full width.

### 2.4 Radius, elevation, borders

- **Radius:** 8px for inputs and small buttons, 12px for cards, 16px for bottom sheets, 999px for chips.
- **Elevation (light theme only):** `shadow.card` = 0 1px 2px rgba(0,0,0,0.06), 0 4px 12px rgba(0,0,0,0.04). Dark theme uses border and surface contrast instead of shadows.
- **Border width:** 1px.

### 2.5 Iconography

- Outline style, 2px stroke, 24px grid. 20px inside buttons and list rows.
- One icon per concept across the app. Examples: shield = insurance, wallet = holdings, flag = plan, target = goal, calculator = tools.
- Icons never replace a text label on navigation. On the bottom bar, use icon plus short label.

### 2.6 Motion

- Duration: 150ms for hover and press, 250ms for sheets and expansions, 400ms maximum for page transitions.
- Easing: ease-out for entering, ease-in for leaving.
- Respect the system "reduce motion" setting: replace slides with fades.
- No motion that loops, except a spinner on a loading button.

---

## 3. Navigation

### 3.1 Mobile

- **Bottom navigation bar with five items:** Home, Money, Plan, Tools, Account.
- Each item has an icon and a label. Active item uses `accent.primary` for icon and label, plus a small indicator bar.
- Height 64px plus the safe-area inset. Tap targets at least 48×48px.
- The bar hides when a bottom sheet or full-screen form is open.

### 3.2 Desktop

- **Left sidebar, 240px**, with the same five groups as the bottom bar, expanded to show sub-items (for example, Money → Holdings, Liabilities, Cash flow).
- Collapsible to an icon rail at 72px.

### 3.3 Information architecture

| Group | Contains |
|---|---|
| **Home** | Net worth, next actions, setup checklist, market summary (after holdings exist) |
| **Money** | Holdings (mutual funds, demat, FD, EPF/PPF, gold, property), liabilities, cash flow |
| **Plan** | FIRE target, goals, retirement outlook, ESOP, reminders |
| **Tools** | Calculators (SIP, SWP, loan prepay, scenario, tax), insurance gap |
| **Account** | Profile, data import and export, privacy, settings, Assistant |

Each piece of data has one home. Other screens link to it; they don't duplicate the entry form.

---

## 4. Components

### 4.1 Buttons

| Variant | Use | Style |
|---|---|---|
| **Primary** | The one main action on a screen | Filled `accent.primary`, `accent.on-primary` text |
| **Secondary** | Other actions | Outlined, `border.strong`, `text.primary` text |
| **Tertiary** | Low-emphasis actions, "Skip" | Text only, `text.secondary` |
| **Danger** | Delete, reset | Outlined `status.danger`; filled only inside a confirmation dialog |

- Height: 48px on mobile (full width at the bottom of a screen), 40px on desktop.
- Label: verb plus object ("Import CAS PDF", "Save goal"). Avoid "OK," "Submit," or "Click here."
- Loading: label replaced by a spinner and "Saving…", button disabled.
- Disabled: 40% opacity, with a hint explaining why it's disabled.

### 4.2 Inputs

- Label above the field, always visible (not placeholder-only).
- Field height 48px. Text size 16px (prevents auto-zoom on iOS).
- Right keyboard: `inputmode="decimal"` for ₹ amounts, `type="date"` with a readable format.
- **Money inputs:** show the ₹ symbol as a prefix. Format with Indian grouping when the field loses focus; accept plain digits while typing.
- Helper text under the field, `body.small`, `text.muted`.
- Error text under the field, `status.danger`, with an icon and a plain sentence ("Enter a number above 0").
- Focus: 2px `border.strong` outline, plus a 2px offset.

### 4.3 Cards

- Surface `bg.surface`, radius 12px, border `border.subtle`, padding 16px.
- Card title `h2`. Optional right-aligned action (text button or icon).
- A card that holds one key number uses `display.number` for it.
- Cards never nest. Use a divider line inside a card instead.

### 4.4 Metric row

- Label (`label`, uppercase, `text.muted`) above the value (`h2`, `text.primary`).
- Context line below the value (`body.small`, `text.secondary`), for example "from ₹10,00,000 invested."
- Missing data shows the empty-state pattern (section 5), never a bare dash or "Unknown."

### 4.5 Chips and filters

- Height 32px, radius 999px, horizontal scroll if they overflow.
- Selected: filled `text.primary` background with `bg.canvas` text. Unselected: outlined.
- Used for reminder filters, time ranges (3M, 6M, 1Y, 3Y, 5Y), and setup choices.

### 4.6 Bottom sheets and dialogs

- **Bottom sheet** (mobile default): slides up, max height 90% of the screen, drag handle at the top, close button at the top right, dismissible by tap outside or swipe down.
- **Dialog** (desktop, and mobile for confirmations): centred, max width 440px, title, body, and two buttons (cancel on the left, primary on the right).
- Confirmations for destructive actions require the user to type the word "DELETE" when deleting cloud data.

### 4.7 Status and alerts

| Type | Colour | Icon | Use |
|---|---|---|---|
| Success | `status.positive` | Check circle | Saved, imported |
| Warning | `status.warning` | Triangle | Incomplete, stale |
| Error | `status.danger` | Circle with cross | Failed action |
| Info | `status.info` | Info circle | Explanations, tips |

- Inline alerts sit in the flow of the page, with the same surface and border as cards and a coloured left edge.
- Toasts appear at the bottom, above the navigation bar, for 4 seconds, and never hide the primary action. They are for confirmations only, never for errors that need action.

### 4.8 Progress

- **Setup progress:** a bar with the label "Step 2 of 5."
- **Completeness:** a bar with a percentage and a list of what's missing. Use wording like "Based on 3 of 5 items," not "100% complete."
- **Loading:** skeleton shapes matching the layout. Show after 300ms, never as a blank screen.

### 4.9 Tables and lists

- **On mobile, tables become lists.** Each row is a card-like item: name on the first line, value on the right, one supporting line below.
- On desktop, real tables with a sticky header. Numbers right-aligned, text left-aligned.
- Row height at least 56px on mobile.
- Swipe actions (edit, delete) are available but also reachable through a "more" button, since swipe isn't discoverable.

### 4.10 Charts

- One accent colour for the main series, `text.muted` for comparison series.
- Always show a text summary above or below the chart (for example, "Up 8% in 1 year").
- Axis labels in ₹ with Indian grouping and short forms (₹5L, ₹1Cr).
- Provide a table view as an alternative. Don't rely on hover to show values; on mobile, tap to inspect.
- Empty chart: the empty-state pattern, not an empty grid.

### 4.11 Form field types for money and dates

- Money: prefix ₹, decimal keyboard, Indian grouping on blur, no negative values unless the field allows them (for example, a gain or loss).
- Percentages: suffix %, decimal keyboard, allowed range stated in the helper text.
- Dates: `dd MMM yyyy` display, with a native date picker on mobile.

---

## 5. Patterns

### 5.1 The empty-state pattern

Every empty, unavailable, or incomplete state uses this structure:

1. **Reason** (one sentence, plain): "No holdings yet."
2. **Benefit or consequence** (optional, one sentence): "Your net worth needs at least one asset."
3. **One primary action:** "Import CAS PDF."
4. **Optional secondary link:** "Why does this matter?"

**Example:**
> **No holdings yet.** Add your mutual funds to see your net worth.
> **[Import CAS PDF]**   Add manually

Do not use: "Unavailable," "Unknown," "N/A," "—," "0%" with no context, or "Nothing due" alone.

### 5.2 Trust and data-status pattern

- A single status chip on the Home screen summarises data health: **"Up to date"** (success), **"3 items to review"** (warning), or **"Last updated 12 Dec"** (neutral).
- Tapping the chip opens a sheet listing each issue, the date it was last updated, and an action per item.
- Every money total shows a small line: "Based on 5 of 6 holdings · updated 19 Dec 2026."
- Net worth shown with an "incomplete" label whenever any item is missing.

### 5.3 Next-action pattern

- Ranked list, maximum 3 items visible, with "See all" for the rest.
- Each item: title, one-line reason, one button, and a "Do this later" option.
- Items come from the same source as the setup checklist, so the two never disagree.

### 5.4 Setup checklist pattern

- Shown on Home until complete, and collapsible once more than half the steps are done.
- Each step is a row with a status icon (empty, in progress, done), a label, and a chevron that opens the form.

### 5.5 Add-data pattern

- One "+ Add" entry point, always in the same place (floating action button on mobile, top-right on desktop).
- Opens a type picker, then only the fields for that type.
- CAS import is the first option for mutual funds, and shows its time saving ("about 2 minutes").

### 5.6 Confirmation and save pattern

- Saving: the primary button shows "Saving…" and then a success toast.
- Destructive actions: a confirmation dialog that names the thing being deleted, with a clear consequence ("This removes 5 holdings from this device.").
- Cloud migration: a summary before the action ("3 holdings and 1 goal will be saved to your account").

### 5.7 Guest and sign-in pattern

- Guests see a small "Local only" label in the header, not a warning.
- The sign-in prompt appears once, at the end of setup, as a bottom sheet.
- Signing in is never required to view, calculate, or import data.

### 5.8 Assistant pattern

- Explain what the Assistant can see, in one line, before the first message.
- Show the privacy toggles with a sentence under each explaining what is shared.
- Quick checks run without sign-in. Free-text chat shows a sign-in prompt before the user types, not after.
- Results are plain sentences first, with a "Show details" control for the raw breakdown.
- Write actions require explicit approval, shown as a confirmation card with the change listed.

### 5.9 Error pattern

- Say what happened, in plain words, and what to do next: "The PDF is password-protected. Enter the password or try again."
- One error style per screen. Don't stack an inline message, a toast, and a banner for the same failure.
- Never show raw error codes or technical messages to the user. Log them instead.

---

## 6. Screen templates (mobile, 360px)

### 6.1 Home

1. Header: app name, status chip, account icon.
2. Net worth hero: `display.number`, "as of [date]," completeness line.
3. Next actions (max 3).
4. Metric row: SIP value, return, FI progress (only metrics with data).
5. Market summary (only after holdings exist).

### 6.2 Setup step

1. Progress bar with "Step n of 5."
2. Heading (`h1`) with a one-line explanation.
3. Content: options, fields, or the CAS choice.
4. Fixed bottom area: primary button (full width) and tertiary "Skip" where allowed.

### 6.3 Money list (holdings)

1. Title and total (`h1`).
2. Filter chips by type.
3. List rows: name, value, supporting line (units, date).
4. Floating "+ Add" button.

### 6.4 Calculator

1. Title and one-line description.
2. Inputs (defaults pulled from Profile, labelled "from your profile").
3. Result card: the main number first, then one supporting sentence.
4. Expandable "How this is calculated."

### 6.5 Settings and data

1. Sections as grouped lists.
2. Each action with its consequence.
3. Danger zone at the bottom, separated by a divider and a `status.danger` heading.

---

## 7. Content and writing

- **Sentence case** for all headings and buttons ("Import CAS PDF," not "IMPORT CAS PDF").
- **Verb-first buttons:** "Save," "Add holding," "Import statement."
- **No jargon without a tooltip or a plain alternative.** Examples:
  - "XIRR" → "Annual return (XIRR)" with a tooltip
  - "Drawdown" → "Fall from 52-week high"
  - "CAS" → "Mutual fund statement (CAS)"
- **Numbers:** ₹ prefix, Indian grouping (₹15,55,688), no decimals for whole rupees, short forms on charts (₹5L, ₹1Cr).
- **Dates:** "19 Dec 2026." Relative times ("updated 2 hours ago") only for items updated today.
- **Tone:** calm and direct. No exclamation marks. No guilt or pressure wording ("You're falling behind").
- **Disclaimers:** one short line where a projection appears: "Estimate based on your assumptions, not a guarantee."

---

## 8. Accessibility

- **Contrast:** WCAG AA minimum in both themes (section 2.1).
- **Touch targets:** 48×48px minimum on mobile.
- **Text scaling:** layouts must work at 200% system text size without clipping or horizontal scroll.
- **Screen readers:** every icon-only button has an accessible label; every chart has a text summary; status chips announce their meaning, not just their colour.
- **Keyboard (desktop):** full navigation by Tab, visible focus ring, Escape closes sheets and dialogs.
- **Reduced motion:** honoured (section 2.6).
- **Colour:** never the only signal. Pair every status colour with an icon and text.
- **Forms:** labels always visible; errors linked to their field with `aria-describedby`.

---

## 9. Dark and light theme rules

- Both themes use the same component structure and spacing. Only tokens change.
- Dark theme: depth comes from surface contrast and borders, not shadows.
- Light theme: depth from subtle borders and a soft card shadow.
- Orange accent is slightly deeper in light theme (`#D9691F`) so the button label meets contrast.
- Charts in light theme use darker line colours; check grid lines remain visible.
- Every screen template is reviewed in both themes before it's approved.
- Respect the system theme by default, with a manual override in Settings.

---

## 10. Component checklist before release

- [ ] Every screen has one primary action in the accent colour.
- [ ] No bare "Unavailable," "Unknown," "N/A," or unexplained "0."
- [ ] Every money total shows its basis and date.
- [ ] Mobile layout checked at 360px and 390px.
- [ ] Text checked at 200% system size.
- [ ] Contrast checked for every text and background pair in both themes.
- [ ] Every icon-only control has a label.
- [ ] Destructive actions have a confirmation with a clear consequence.
- [ ] Guest flow works with no sign-in required.
- [ ] Reduced motion tested.

---

## 11. What this guideline does not yet cover

- Final brand mark, logo, and illustration style.
- Exact icon set (recommend a single open-source outline set, to be chosen in your design tool).
- Full component specs for tables with sorting, multi-select, and drag reordering.
- Localisation beyond English (Hindi and other Indian languages would need font and layout checks).
- Print styles for reports.

---

## 12. Relation to existing docs

| Document | Role |
|---|---|
| `docs/UI-UX.md` (this file) | Design principles, tokens, components, patterns, screen templates |
| `docs/ui.md` | Design token spec, component specs (Tailwind/Oklch), density 9/10 |
| `docs/master.md` | System map, architecture, route ids |
| `AGENTS.md` | Agent operating contract (invokes `ui-ux-pro-max` skill for UI work) |

When implementing UI changes, invoke the **`ui-ux-pro-max`** skill to validate against this guideline before coding, and use `docs/ui.md` for the exact token/component values. Cross-check any selector changes against `docs/master.md` §8 (e2e selector contracts preserve `id` and `data-testid` attributes).
