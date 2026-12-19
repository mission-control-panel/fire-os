import { describe, expect, it } from 'vitest';
import {
  applyAssistantProposal,
  applyValidatedProposal,
  buildCandidate,
  classifyProposal,
  computeDiff,
  HIGH_VALUE_THRESHOLD,
} from './proposal';
import { initializeState } from '../../types/state';

describe('applyAssistantProposal', () => {
  it('accepts a minimal persisted-key proposal and produces a diff', () => {
    const state = initializeState();
    state.profile.fiTarget = 55000000;

    const result = applyAssistantProposal(state, { profile: { fiTarget: 60000000 } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidate.profile.fiTarget).toBe(60000000);
    expect(result.candidate.profile.name).toBe(state.profile.name);
    expect(result.diff).toEqual([
      { path: 'profile.fiTarget', before: 55000000, after: 60000000 },
    ]);
  });

  it('applies task deltas by id: upsert preserves omitted fields, absence never deletes, deleteIds deletes', () => {
    const state = initializeState();
    state.todos = [
      { id: 'todo-a', title: 'Keep', note: 'precious note', done: false, createdAt: '2024-01-01T00:00:00Z' },
      { id: 'todo-b', title: 'Delete me', done: true, createdAt: '2024-01-01T00:00:00Z' },
      { id: 'todo-c', title: 'Untouched', done: false, createdAt: '2024-01-01T00:00:00Z' },
    ];
    const result = applyAssistantProposal(state, {
      todos: [
        { id: 'todo-a', done: true },
        { id: 'todo-d', title: 'New task', dueDate: '2026-02-01', done: false, createdAt: '2026-01-15T00:00:00Z' },
      ],
      todoDeleteIds: ['todo-b'],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidate.todos.map((t) => t.id)).toEqual(['todo-a', 'todo-c', 'todo-d']);
    const kept = result.candidate.todos.find((t) => t.id === 'todo-a');
    expect(kept).toMatchObject({ title: 'Keep', note: 'precious note', done: true, createdAt: '2024-01-01T00:00:00Z' });
    expect(result.candidate).not.toHaveProperty('todoDeleteIds');
    expect(result.diff).toContainEqual(expect.objectContaining({ path: 'todos.todo-a.done', before: false, after: true }));
    expect(result.diff).toContainEqual(expect.objectContaining({ path: 'todos.todo-b', after: undefined }));
    expect(result.diff).toContainEqual(expect.objectContaining({ path: 'todos.todo-d', before: undefined }));
    expect(state.todos).toHaveLength(3);
    expect(state.todos[0].done).toBe(false);
  });

  it('applies delete-only proposals (todoDeleteIds without a todos key)', () => {
    const state = initializeState();
    state.todos = [
      { id: 'todo-a', title: 'Delete me', done: false, createdAt: '2024-01-01T00:00:00Z' },
      { id: 'todo-b', title: 'Keep me', done: false, createdAt: '2024-01-01T00:00:00Z' },
    ];
    const result = applyAssistantProposal(state, { todoDeleteIds: ['todo-a'] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidate.todos.map((t) => t.id)).toEqual(['todo-b']);
    expect(result.diff).toContainEqual(expect.objectContaining({ path: 'todos.todo-a', after: undefined }));

    const applied = initializeState();
    applied.todos = state.todos.map((t) => ({ ...t }));
    applyValidatedProposal(applied, { todoDeleteIds: ['todo-a'] });
    expect(applied.todos.map((t) => t.id)).toEqual(['todo-b']);
  });

  it('does not report spurious bulk removal for ordinary task deltas', () => {
    const state = initializeState();
    state.todos = Array.from({ length: 15 }, (_, i) => ({
      id: `todo-${i}`, title: `Task ${i}`, done: false, createdAt: '2024-01-01T00:00:00Z',
    }));
    const analysis = classifyProposal(state, { todos: [{ id: 'todo-0', done: true }] });
    expect(analysis.reasons.join(' ')).not.toContain('Bulk removal');
  });

  it('rejects malformed todoDeleteIds and classifies task deletion as destructive', () => {
    const state = initializeState();
    state.todos = [{ id: 'todo-a', title: 'Delete me', done: false, createdAt: '2024-01-01T00:00:00Z' }];
    expect(applyAssistantProposal(state, { todoDeleteIds: 'todo-a' })).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, { todoDeleteIds: [42] })).toMatchObject({ ok: false });
    const analysis = classifyProposal(state, { todoDeleteIds: ['todo-a'] });
    expect(analysis.requiresReauth).toBe(true);
    expect(analysis.reasons.join(' ')).toContain('Deletes 1 task(s)');
    expect(analysis.reasons.join(' ')).toContain('"Delete me"');
  });

  it('rejects malformed task entries', () => {
    const state = initializeState();
    expect(applyAssistantProposal(state, { todos: [{ id: 'x', title: '', done: false, createdAt: '2024-01-01T00:00:00Z' }] })).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, { todos: [{ id: 'x', title: 'Ok', done: 'yes', createdAt: '2024-01-01T00:00:00Z' }] })).toMatchObject({ ok: false });
  });

  it('does not mutate the input state', () => {
    const state = initializeState();
    applyAssistantProposal(state, { profile: { fiTarget: 1 } });
    expect(state.profile.fiTarget).toBe(initializeState().profile.fiTarget);
  });

  it('rejects runtime fields', () => {
    const state = initializeState();
    expect(applyAssistantProposal(state, { currentUser: { uid: 'x' } })).toMatchObject({
      ok: false,
    });
    expect(applyAssistantProposal(state, { _lastSavedAt: '2026-01-01' })).toMatchObject({
      ok: false,
    });
    expect(applyAssistantProposal(state, { _syncMetadata: {} })).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, { _anything: 1 })).toMatchObject({ ok: false });
  });

  it('rejects unknown top-level keys', () => {
    const state = initializeState();
    expect(applyAssistantProposal(state, { hack: true })).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, { assistantActions: [] })).toMatchObject({ ok: false });
  });

  it('rejects non-objects and empty proposals', () => {
    const state = initializeState();
    expect(applyAssistantProposal(state, null)).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, 'text')).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, [1, 2])).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, {})).toMatchObject({ ok: false });
  });

  it('rejects proposals whose merged result fails portfolio validation', () => {
    const state = initializeState();
    // Negative monthlyExpenses violates isProfile's finite/positive shape checks? profile guard
    // requires finite numbers; a string violates the shape.
    const result = applyAssistantProposal(state, { profile: { monthlyExpenses: 'lots' } });
    expect(result.ok).toBe(false);
  });

  it('keeps the rest of a section intact (one-level merge)', () => {
    const state = initializeState();
    state.profile.taxSlabRate = 20;
    const result = applyAssistantProposal(state, { profile: { fiTarget: 9999 } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidate.profile.taxSlabRate).toBe(20);
    expect(result.candidate.profile.fiTarget).toBe(9999);
  });
});

describe('classifyProposal', () => {
  it('flags removal of holding entries as destructive', () => {
    const state = initializeState();
    state.fd = {
      fd1: { amount: 100000, currency: 'INR' },
      fd2: { amount: 200000, currency: 'INR' },
    };
    const analysis = classifyProposal(state, { fd: { fd1: { amount: 100000, currency: 'INR' } } });
    expect(analysis.requiresReauth).toBe(true);
    expect(analysis.reasons[0]).toContain('fd');
  });

  it('flags high-value numeric changes as destructive', () => {
    const state = initializeState();
    state.profile.fiTarget = 1000000;
    const analysis = classifyProposal(state, {
      profile: { fiTarget: 1000000 + HIGH_VALUE_THRESHOLD },
    });
    expect(analysis.requiresReauth).toBe(true);
    expect(analysis.reasons[0]).toContain('profile.fiTarget');
  });

  it('does not flag small non-deleting changes', () => {
    const state = initializeState();
    state.profile.fiTarget = 1000000;
    const analysis = classifyProposal(state, { profile: { fiTarget: 1500000 } });
    expect(analysis.requiresReauth).toBe(false);
    expect(analysis.reasons).toEqual([]);
  });

  it('requires re-authentication for nested high-value holding changes', () => {
    const state = initializeState();
    state.fd = { fd1: { amount: 100000, currency: 'INR' } };
    const analysis = classifyProposal(state, { fd: { fd1: { amount: 1200000 } } });
    expect(analysis.requiresReauth).toBe(true);
    expect(analysis.reasons[0]).toContain('fd.fd1.amount');
  });

  it('requires re-authentication for high-value numeric changes inside arrays', () => {
    const state = initializeState();
    state.expenses = [{ amount: 100000, category: 'essential', date: '2026-01-01', linkedToSWP: false }];
    const analysis = classifyProposal(state, {
      expenses: [{ amount: 100000 + HIGH_VALUE_THRESHOLD, category: 'essential', date: '2026-01-01', linkedToSWP: false }],
    });
    expect(analysis.requiresReauth).toBe(true);
    expect(analysis.reasons[0]).toContain('expenses[0].amount');
  });

  it('rejects assistant proposals that mutate valuation caches or privacy controls', () => {
    const state = initializeState();
    expect(applyAssistantProposal(state, { nav: {} })).toMatchObject({ ok: false });
    expect(applyAssistantProposal(state, { assistant: { sendExactFigures: true } })).toMatchObject({ ok: false });
  });
});

describe('buildCandidate / computeDiff / applyValidatedProposal', () => {
  it('builds a deep candidate and applies in place', () => {
    const state = initializeState();
    state.profile.fiTarget = 1;

    const candidate = buildCandidate(state, { profile: { fiTarget: 2 } });
    expect(candidate.profile.fiTarget).toBe(2);
    expect(state.profile.fiTarget).toBe(1);

    const diff = computeDiff(state, candidate);
    expect(diff).toEqual([{ path: 'profile.fiTarget', before: 1, after: 2 }]);

    applyValidatedProposal(state, { profile: { fiTarget: 3 } });
    expect(state.profile.fiTarget).toBe(3);
    expect(state.profile.age).toBe(candidate.profile.age);
  });

  it('deep-merges nested proposals and reports leaf-level diffs', () => {
    const state = initializeState();
    state.completedActions = { one: { completedAt: '2026-01-01T00:00:00.000Z' } };
    const result = applyAssistantProposal(state, { completedActions: { one: { completedAt: '2026-02-01T00:00:00.000Z' } } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.candidate.completedActions.one.completedAt).toBe('2026-02-01T00:00:00.000Z');
    expect(result.diff).toContainEqual({ path: 'completedActions.one.completedAt', before: '2026-01-01T00:00:00.000Z', after: '2026-02-01T00:00:00.000Z' });
  });

  it('preserves nested siblings during the actual in-place apply', () => {
    const state = initializeState();
    state.completedActions = { one: { completedAt: '2026-01-01T00:00:00.000Z' } };
    applyValidatedProposal(state, { completedActions: { one: { completedAt: '2026-02-01T00:00:00.000Z' }, two: { completedAt: '2026-03-01T00:00:00.000Z' } } });
    expect(state.completedActions.one.completedAt).toBe('2026-02-01T00:00:00.000Z');
    expect(state.completedActions.two.completedAt).toBe('2026-03-01T00:00:00.000Z');
  });
});
