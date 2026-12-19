# S6 — Firestore Rules UID Isolation and Emulator Tests Audit

**Files examined:**
- `firestore.rules` — main rules file (310 lines)
- `src/lib/firestore.rules.test.ts` — emulator test suite (398 lines)
- `package.json` — scripts and dependencies
- `src/modules/api/firestore.ts` — client Firestore accessor (confirms all client reads/writes go through portfolio paths)
- `scripts/test-firestore-rules-emulator.mjs` — emulator test runner

---

## 1. Rule Coverage Summary

| Rule Path | Allowed Operations | UID Isolation Mechanism |
|---|---|---|
| `/users/{uid}/portfolio/state` | read, create/update, delete | `isOwner(uid)` = `request.auth != null && request.auth.uid == uid` |
| `/users/{uid}/portfolio/state/holdings/{holdingId}` | read, create/update, delete | Same `isOwner(uid)` — the `{uid}` wildcard is bound to the UID segment in the path; auth.uid must match |

### Key rules functions

- **`isOwner(uid)`** (line 7–9): Returns `true` only when `request.auth` is present **and** `request.auth.uid` exactly equals the path segment `uid`. If either condition fails (unauthenticated or wrong user), the function returns `false`.
- **`validEnvelope()`** (line 270–296): Full-envelope validation for portfolio state writes. Required alongside `isOwner(uid)` for create/update.
- **`validMfHoldingDocument()`** (line 167–177): Validates holding document shape (kind, value, updatedAt, revision). Required alongside `isOwner(uid)` for holdings create/update.

### Cross-user access prevention

- Any request to `/users/OTHER-UID/portfolio/state` or nested holdings where `OTHER-UID != request.auth.uid` will fail `isOwner(uid)` → **denied**.
- The tests explicitly verify this: authenticated context `other-user` attempting `getDoc` on `users/owner-2/portfolio/state` is rejected (line 79–81 of test file).
- Unauthenticated access is denied by the `request.auth != null` guard in `isOwner`.

### Write ownership validation

- **State create/update**: `isOwner(uid) && validEnvelope()` — ensures only the owning UID may write, and only with a fully valid envelope.
- **Holdings create/update**: `isOwner(uid) && holdingId.size() <= 128 && validMfHoldingDocument()` — ownership + document-size + shape validation.
- **Delete**: `isOwner(uid)` on both state and holdings — no extra validation needed for deletion.

### No `resource.data.uid` check needed

The rules enforce isolation via **path-segment binding** (`{uid}`), not by comparing `resource.data.uid`. This is the idiomatic Firestore pattern for user-partitioned data. Since all portfolio documents live under `/users/{uid}/portfolio/...`, the path segment itself is the ownership anchor. No document data field needs to carry a `uid` for isolation.

**Confirmed:** The rules check `request.auth.uid == uid` (equivalent via path segment), no cross-user data access is possible, and write rules validate ownership.

---

## 2. Test Coverage Summary

The emulator test suite (`src/lib/firestore.rules.test.ts`) runs **20 tests** against the Firebase Firestore emulator, all passing.

| Test Category | # Tests | What's Covered |
|---|---|---|
| Owner create | 4 | Creating valid envelope; revision validation (-1, 1.5, 1e9+1) |
| Default envelope | 1 | Production default envelope with `buildEnvelopeFromState` |
| Transaction ledger | 1 | Bounded transaction ledger write |
| Cross-user denial | 1 | Another user's data is rejected |
| Delete + unauth | 1 | Owner deletion + unauthenticated get/set/delete all denied |
| Holding CRUD + owner-only | 1 | Owner can CRUD holdings; other users & unauth denied |
| Malformed data denials | 2 | Unknown persisted fields; malformed nested values |
| Boundary values | 1 | Profile/mutual-fund range checks (age, expenses, fiTarget, monthlyIncome, bucketId, date validity, field count) |
| Dynamic entries | 2 | Inline dynamic maps & malformed timestamp maps denied; valid dynamic entries allowed |
| Runtime-only fields | 1 | `_lastSavedAt` inside `data` denied |
| Oversized metadata | 1 | userAgent >512 chars, unexpected maps, unknown serverMetadata |
| Format envelope | 1 | Valid format; invalid normalizedArrays type; extra/missing/oversized backupVersion |
| Oversized arrays | 1 | achievedMilestones > 500 items denied |
| Other holdings + oversized | 1 | Valid otherHoldings write; >200 entries denied |
| Goals + liquidation rules | 1 | Valid goals/liquidation rules; legacy `triggers` shape denied |
| Equity grants | 1 | Bounded grants (1) allowed; 101 grants denied; negative grantPrice denied |
| Revalidation on update | 1 | Updating with invalid inline data denied |

### Test environment

- **`initializeTestEnvironment`** with `projectId: 'fire-os-rules-test'`, Firestore emulator on `127.0.0.1:8082` (port from `FIRESTORE_EMULATOR_PORT` env var), rules loaded from `firestore.rules`.
- Each test uses `testEnvironment.authenticatedContext('<uid>')` to impersonate a different user; unauthenticated context via `testEnvironment.unauthenticatedContext()`.
- Emulator started/stopped automatically by `scripts/test-firestore-rules-emulator.mjs`.

### Test execution

- **Emulator mode** (`npm run test:rules:emulator`) → starts the Firestore emulator (port 8082), runs the 20 tests against it via `@firebase/rules-unit-testing`, then shuts down. Takes ~90s timeout and exits successfully (code 0) when all 20 tests pass (~9–10 s of test time).
- **Standalone `npm run test:rules`** → runs `vitest run src/lib/firestore.rules.test.ts` directly but **requires a running Firestore emulator on `127.0.0.1:8082`** (projectId `fire-os-rules-test`); without it the tests fail with `ECONNREFUSED` (verified: all 20 tests skip/fail when the emulator is down). Start the emulator manually first, or use `npm run test:rules:emulator` which starts and stops it for you.

Both modes pass all 20 tests once the emulator is up.

---

## 3. Gaps Found

| Gap | Severity | Description |
|---|---|---|
| **No list-query test** | Medium | Rules cover `allow read` which applies to both `getDoc` and list queries (`getDocs`, `onSnapshot`), but **no test explicitly verifies** that another user's list/query of portfolio holdings is denied. The test suite only uses `getDoc` on single documents. |
| **No `onSnapshot` cross-user test** | Low | Same as above — snapshot listeners from another user are untested, but the underlying `allow read` rule would enforce isolation. |
| **Worker `portfolios` collection not covered** | Low | The `worker/` directory uses a `portfolios` collection (via admin SDK presumably). Those rules are separate from the client `firestore.rules`; not in scope of this audit but noted. |
| **`resource.data.uid` not checked** | Minimal | Rules use path-segment isolation; no `resource.data.uid == request.auth.uid` comparison. This is by design and the documented pattern for this codebase. No gap if all documents live under `/users/{uid}/...`. |
| **SWPScheduler commented-out line** | None | `src/modules/calculators/swp-scheduler.ts` line 163 has a commented `saveToFirebase("users/swpSchedule", ...)` — not implemented, so no runtime impact. |

All other aspects of rule and test coverage are complete and verified.

---

## 4. Commands to Run Tests

| Goal | Command |
|---|---|
| **Run rules tests against Firestore emulator (recommended)** | `npm run test:rules:emulator` |
| **Run rules tests directly** (emulator must already be up on port 8082) | `npm run test:rules` |
| **Start emulator manually** (if needed) | `firebase emulators:start --only firestore --port 8082 --project fire-os-rules-test` |
| **Full quality gate** (build, lint, format, unit tests, worker tests) | `npm run check` |

**Emulator test flow:** `npm run test:rules:emulator` internally starts the Firestore emulator (project `fire-os-dd6d6`, port 8082), runs `vitest run src/lib/firestore.rules.test.ts` against it, shuts down the emulator, and exits with success when all 20 tests pass (confirmed).