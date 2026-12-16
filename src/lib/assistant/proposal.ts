/**
 * Assistant proposal handling: validation, field-level diff, destructive
 * classification, and application to state.
 *
 * Guard rails:
 * - Only top-level PERSISTED_STATE_KEYS may be proposed (never runtime fields).
 * - The candidate must pass isPersistedPortfolioData before any persist call.
 * - Destructive / high-value changes are flagged for re-authentication.
 */

import type { FireOSState } from '../../types/state';
import { isPersistedPortfolioData, PERSISTED_STATE_KEYS } from '../../types/state';

const FORBIDDEN_KEYS = new Set(['currentUser', '_lastSavedAt', '_syncMetadata']);
const ASSISTANT_WRITABLE_KEYS = new Set([
  'profile', 'mf', 'fd', 'epf', 'sip', 'esop', 'bonds', 'otherHoldings', 'liabilities', 'demat',
  'goals', 'fundBuckets', 'watchdogRules', 'swpSchedule', 'taxCalendar', 'expenses',
  'completedActions', 'achievedMilestones', 'insurance', 'esopDetails', 'liquidationRules', 'todos',
]);
const HOLDING_KEYS = [
  'mf',
  'sip',
  'fd',
  'epf',
  'esop',
  'bonds',
  'otherHoldings',
  'demat',
  'liabilities',
] as const;

/** Absolute rupee delta treated as a high-value change (₹10L). */
export const HIGH_VALUE_THRESHOLD = 1000000;

export interface ProposalDiffEntry {
  /** Dotted path, e.g. "profile.fiTarget" or "expenses" (array replacement) */
  path: string;
  before: unknown;
  after: unknown;
}

export type ProposalValidation =
  | { ok: true; candidate: FireOSState; diff: ProposalDiffEntry[] }
  | { ok: false; reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function mergePlainObjects(current: unknown, proposed: unknown): unknown {
  if (!isPlainObject(current) || !isPlainObject(proposed)) return deepClone(proposed);
  const merged: Record<string, unknown> = { ...current };
  for (const [key, value] of Object.entries(proposed)) merged[key] = mergePlainObjects(merged[key], value);
  return merged;
}

/** Stable persisted-state fingerprint used to reject stale confirmations. */
export function proposalStateFingerprint(state: FireOSState): string {
  return JSON.stringify(stripRuntime(state));
}

/**
 * Strip runtime-only fields, producing the persisted shape used for
 * snapshot recording and validation.
 */
export function stripRuntime(
  state: FireOSState
): Omit<FireOSState, 'currentUser' | '_lastSavedAt' | '_syncMetadata'> {
  const { currentUser, _lastSavedAt, _syncMetadata, ...persisted } = state;
  void currentUser;
  void _lastSavedAt;
  void _syncMetadata;
  const rec = persisted as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (rec[key] === undefined) delete rec[key];
  }
  return persisted;
}

/** Proposal-only pseudo-key: task ids to delete. Interpreted client-side, never persisted. */
export const TODO_DELETE_IDS_KEY = 'todoDeleteIds';

/**
 * Apply a task delta: proposed items upsert by id (omitted fields of existing
 * tasks are preserved), then `deleteIds` are removed. Malformed items pass
 * through untouched so the strict schema rejects the candidate cleanly.
 */
function applyTodoDelta(current: unknown, proposed: unknown, deleteIds: unknown): unknown {
  const list: Array<Record<string, unknown>> = Array.isArray(current)
    ? current.filter(isPlainObject).map((t) => ({ ...t }))
    : [];
  if (Array.isArray(proposed)) {
    for (const item of proposed) {
      if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) {
        list.push(item as Record<string, unknown>);
        continue;
      }
      const idx = list.findIndex((t) => t.id === item.id);
      if (idx >= 0) list[idx] = { ...list[idx], ...item };
      else list.push({ ...item });
    }
  }
  if (!Array.isArray(deleteIds)) return list;
  const deleted = new Set(deleteIds.filter((d): d is string => typeof d === 'string'));
  return list.filter((t) => !deleted.has(t.id as string));
}

/**
 * Merge proposal keys into a candidate state (one-level merge for plain
 * objects so minimal proposals like { profile: { fiTarget } } keep the rest
 * of the section intact). `todos` is delta-upserted by id plus
 * `todoDeleteIds` removals, never wholesale-replaced. Returns a fresh
 * object; never mutates inputs.
 */
export function buildCandidate(
  current: FireOSState,
  proposal: Record<string, unknown>
): FireOSState {
  const candidate = deepClone(current);
  for (const [key, value] of Object.entries(proposal)) {
    if (key === TODO_DELETE_IDS_KEY) continue;
    const currentSection = (current as unknown as Record<string, unknown>)[key];
    (candidate as unknown as Record<string, unknown>)[key] = key === 'todos'
      ? applyTodoDelta(currentSection, value, proposal[TODO_DELETE_IDS_KEY])
      : mergePlainObjects(currentSection, value);
  }
  // Delete-only proposals (no `todos` key) still apply their removals.
  if (!(TODO_DELETE_IDS_KEY in proposal) || 'todos' in proposal) return candidate;
  (candidate as unknown as Record<string, unknown>).todos = applyTodoDelta(
    (current as unknown as Record<string, unknown>).todos, [], proposal[TODO_DELETE_IDS_KEY],
  );
  return candidate;
}

/**
 * Compute a field-level diff for the sections touched by the proposal.
 */
export function computeDiff(
  current: FireOSState,
  candidate: FireOSState
): ProposalDiffEntry[] {
  const diff: ProposalDiffEntry[] = [];
  const currentRec = current as unknown as Record<string, unknown>;
  const candidateRec = candidate as unknown as Record<string, unknown>;

  const visit = (path: string, before: unknown, after: unknown): void => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    if (isPlainObject(before) && isPlainObject(after)) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      for (const key of keys) visit(path ? `${path}.${key}` : key, before[key], after[key]);
      return;
    }
    diff.push({ path, before, after });
  };
  for (const key of new Set([...Object.keys(currentRec), ...Object.keys(candidateRec)])) {
    // Tasks diff by id so add/complete/delete read as named changes, not one JSON blob.
    if (key === 'todos' && Array.isArray(currentRec[key]) && Array.isArray(candidateRec[key])) {
      const byId = (list: unknown[]): Map<string, Record<string, unknown>> =>
        new Map(list.filter(isPlainObject).map((t) => [String(t.id), t]));
      const beforeById = byId(currentRec[key] as unknown[]);
      const afterById = byId(candidateRec[key] as unknown[]);
      for (const [id, afterItem] of afterById) {
        const beforeItem = beforeById.get(id);
        if (!beforeItem) diff.push({ path: `todos.${id}`, before: undefined, after: afterItem.title ?? afterItem });
        else visit(`todos.${id}`, beforeItem, afterItem);
      }
      for (const [id, beforeItem] of beforeById) {
        if (!afterById.has(id)) diff.push({ path: `todos.${id}`, before: beforeItem.title ?? beforeItem, after: undefined });
      }
      continue;
    }
    visit(key, currentRec[key], candidateRec[key]);
  }
  return diff;
}

/**
 * Validate a proposal against the current state and produce the candidate
 * state plus a human-readable diff. Pure function.
 */
export function applyAssistantProposal(
  current: FireOSState,
  proposal: unknown
): ProposalValidation {
  if (!isPlainObject(proposal)) {
    return { ok: false, reason: 'Proposal must be a JSON object.' };
  }
  const keys = Object.keys(proposal);
  if (keys.length === 0) {
    return { ok: false, reason: 'Proposal is empty.' };
  }
  if (keys.length > 25) {
    return { ok: false, reason: 'Proposal touches too many fields.' };
  }

  for (const key of keys) {
    if (key === TODO_DELETE_IDS_KEY) {
      const ids = proposal[key];
      if (!Array.isArray(ids) || ids.length > 100 || ids.some((v) => typeof v !== 'string')) {
        return { ok: false, reason: 'todoDeleteIds must be an array of task id strings.' };
      }
      continue;
    }
    if (FORBIDDEN_KEYS.has(key) || key.startsWith('_')) {
      return { ok: false, reason: `Proposal may not modify runtime field "${key}".` };
    }
    if (!ASSISTANT_WRITABLE_KEYS.has(key)) return { ok: false, reason: `Assistant may not modify field "${key}".` };
    if (!(PERSISTED_STATE_KEYS as readonly string[]).includes(key)) {
      return { ok: false, reason: `Proposal may not modify unknown field "${key}".` };
    }
  }

  const candidate = buildCandidate(current, proposal);

  const persistedCandidate = stripRuntime(candidate);

  if (!isPersistedPortfolioData(persistedCandidate)) {
    return { ok: false, reason: 'Proposed state failed portfolio validation.' };
  }

  return { ok: true, candidate, diff: computeDiff(current, candidate) };
}

export interface DestructiveAnalysis {
  requiresReauth: boolean;
  reasons: string[];
}

/**
 * Classify a proposal: bulk deletions and high-value numeric changes
 * require re-authentication before applying.
 */
export function classifyProposal(
  current: FireOSState,
  proposal: Record<string, unknown>
): DestructiveAnalysis {
  const reasons: string[] = [];
  const currentRec = current as unknown as Record<string, unknown>;

  for (const [key, value] of Object.entries(proposal)) {
    if (key === TODO_DELETE_IDS_KEY && Array.isArray(value)) {
      const currentTodos = (Array.isArray(currentRec.todos) ? currentRec.todos : []) as Array<Record<string, unknown>>;
      const deleted = currentTodos.filter((t) => value.includes(t.id));
      if (deleted.length > 0) {
        reasons.push(`Deletes ${deleted.length} task(s): ${deleted.map((t) => `"${String(t.title ?? t.id)}"`).join(', ')}`);
      }
    }
    if (
      (HOLDING_KEYS as readonly string[]).includes(key) &&
      isPlainObject(value) &&
      isPlainObject(currentRec[key])
    ) {
      const beforeKeys = Object.keys(currentRec[key]);
      const afterKeys = new Set(Object.keys(value));
      const removed = beforeKeys.filter((k) => !afterKeys.has(k));
      if (removed.length > 0) {
        reasons.push(`Removes ${removed.length} entr${removed.length === 1 ? 'y' : 'ies'} from "${key}"`);
      }
    }
    const visit = (path: string, before: unknown, after: unknown): void => {
      if (typeof after === 'number') {
        const delta = typeof before === 'number' ? Math.abs(after - before) : Math.abs(after);
        if (delta >= HIGH_VALUE_THRESHOLD) reasons.push(`Large value change at "${path}" (Δ ₹${Math.round(delta).toLocaleString('en-IN')})`);
        return;
      }
      if (isPlainObject(after)) {
        for (const [nested, nestedValue] of Object.entries(after)) {
          visit(`${path}.${nested}`, isPlainObject(before) ? before[nested] : undefined, nestedValue);
        }
        return;
      }
      if (Array.isArray(after)) {
        for (let index = 0; index < after.length; index += 1) {
          visit(`${path}[${index}]`, Array.isArray(before) ? before[index] : undefined, after[index]);
        }
      }
    };
    visit(key, currentRec[key], value);
    // `todos` is a delta (upserts), so its length vs the full list means
    // nothing; deletions are already classified via todoDeleteIds above.
    if (key !== 'todos' && Array.isArray(value) && Array.isArray(currentRec[key])) {
      const beforeArr = currentRec[key] as unknown[];
      if (value.length < beforeArr.length && beforeArr.length - value.length >= 10) {
        reasons.push(`Bulk removal from "${key}" (${beforeArr.length} → ${value.length})`);
      }
    }
  }

  return { requiresReauth: reasons.length > 0, reasons };
}

/**
 * Apply a validated proposal to state in place (FIRE OS module convention:
 * mutate the shared appState, then persist). Only call after validation
 * succeeded and re-auth (if required) passed.
 */
export function applyValidatedProposal(
  state: FireOSState,
  proposal: Record<string, unknown>
): void {
  const candidate = buildCandidate(state, proposal) as unknown as Record<string, unknown>;
  const stateRec = state as unknown as Record<string, unknown>;
  for (const key of Object.keys(proposal)) {
    if (key === TODO_DELETE_IDS_KEY) continue;
    stateRec[key] = candidate[key];
  }
  if (!('todos' in proposal) && TODO_DELETE_IDS_KEY in proposal) stateRec.todos = candidate.todos;
}
