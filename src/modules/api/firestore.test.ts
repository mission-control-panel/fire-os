import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildEnvelopeFromState } from '../../lib/merge';
import { initializeState } from '../../types/state';

const stubDb = { _stub: true };
const holdingsRef = (id: any) => ({ _path: `users/user-1/portfolio/state/holdings/${id}` });

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((db: any, ...parts: any[]) => ({ _path: parts.join('/') })),
  doc: vi.fn((...args: any[]) => {
    if (args.length >= 2 && typeof args[0]?._path === 'string' && typeof args[1] === 'string') {
      return { _path: `${args[0]._path}/${args[1]}` };
    }
    return { _path: args.slice(1).join('/') };
  }),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  onSnapshot: vi.fn(),
  runTransaction: vi.fn(),
  writeBatch: vi.fn(() => ({ set: vi.fn(), delete: vi.fn(), commit: vi.fn() })),
}));

vi.mock('../../lib/firebase', () => ({
  getFirebaseServices: vi.fn(() => ({ db: stubDb })),
}));

import { getDocs, runTransaction } from 'firebase/firestore';
import { initFirestore, savePortfolio, PortfolioWriteConflictError } from './firestore';

const UID = 'user-1';

function makeEnvelope({ revision, lastWriteId, mf = {} }: any) {
  const state = initializeState();
  state.profile.name = 'A';
  state.profile.age = 35;
  state.profile.monthlyExpenses = 100_000;
  state.profile.fiTarget = 20_000_000;
  state.profile.monthlyIncome = 200_000;
  state.mf = mf;
  const envelope = buildEnvelopeFromState(
    state,
    { clientId: 'browser', lastWriteId },
    '2026-01-01T00:00:00.000Z',
  );
  envelope.revision = revision;
  return envelope;
}

function makeFakeTransaction({ existingState, holdingIds }: any) {
  const calls = { set: [] as any[], delete: [] as any[] };
  const transaction = {
    get: vi.fn(async (ref: any) => {
      if (typeof ref?._path === 'string' && ref._path.endsWith('/state')) {
        return existingState
          ? { exists: () => true, data: () => existingState }
          : { exists: () => false, data: () => undefined };
      }
      const id = ref?._path?.split('/').pop();
      if (holdingIds.includes(id)) {
        return { exists: () => true, data: () => ({}) };
      }
      return { exists: () => false, data: () => undefined };
    }),
    set: vi.fn((ref: any, value: any) => { calls.set.push({ ref, value }); }),
    delete: vi.fn((ref: any) => { calls.delete.push(ref); }),
    update: vi.fn(),
  };
  return { transaction, calls };
}

function mockFirestore({ existingState, existingHoldingPaths }: any) {
  const holdingIds = existingHoldingPaths.map((ref: any) => ref._path.split('/').pop());
  const { transaction, calls } = makeFakeTransaction({ existingState, holdingIds });
  vi.mocked(getDocs).mockResolvedValue({
    docs: existingHoldingPaths.map((ref: any) => ({ id: ref._path.split('/').pop(), ref })),
  } as any);
  vi.mocked(runTransaction).mockImplementation((async (_db: any, callback: any) => callback(transaction)) as any);
  return { transaction, calls };
}

beforeAll(async () => {
  await initFirestore({ apiKey: 'k', authDomain: 'd', projectId: 'p', appId: 'a' });
});

describe('savePortfolio write-path integrity', () => {
  beforeEach(() => {
    vi.mocked(getDocs).mockReset();
    vi.mocked(runTransaction).mockReset();
  });

  it('rejects a stale write with PortfolioWriteConflictError', async () => {
    const existingState = { client: { lastWriteId: 'w0' }, revision: 5 };
    const { transaction } = mockFirestore({ existingState, existingHoldingPaths: [] });

    const envelope = makeEnvelope({ revision: 5, lastWriteId: 'w1' });
    await expect(savePortfolio(UID, envelope)).rejects.toBeInstanceOf(PortfolioWriteConflictError);
    expect(transaction.set).not.toHaveBeenCalled();
  });

  it('treats a repeated lastWriteId as a no-op (idempotent retry)', async () => {
    const existingState = { client: { lastWriteId: 'w1' }, revision: 5 };
    const { calls } = mockFirestore({ existingState, existingHoldingPaths: [] });

    const envelope = makeEnvelope({ revision: 6, lastWriteId: 'w1' });
    await expect(savePortfolio(UID, envelope)).resolves.toBeUndefined();
    expect(calls.set).toHaveLength(0);
    expect(calls.delete).toHaveLength(0);
  });

  it('deletes removed holdings and sets new ones in the same transaction', async () => {
    const existingState = { client: { lastWriteId: 'w0' }, revision: 1 };
    const oldHoldingRef = holdingsRef('old-1');
    const { calls } = mockFirestore({
      existingState,
      existingHoldingPaths: [oldHoldingRef],
    });

    const envelope = makeEnvelope({
      revision: 2,
      lastWriteId: 'w2',
      mf: { 'new-1': { name: 'Fund', units: 10, startDate: '2024-01', monthlyAmount: 100 } },
    });
    await savePortfolio(UID, envelope);

    const setRefs = calls.set.map(({ ref }) => ref._path);
    expect(setRefs).toContain(`users/${UID}/portfolio/state`);
    expect(setRefs).toContain(`users/${UID}/portfolio/state/holdings/new-1`);
    expect(calls.delete.map((ref) => ref._path)).toContain(`users/${UID}/portfolio/state/holdings/old-1`);
  });
});
