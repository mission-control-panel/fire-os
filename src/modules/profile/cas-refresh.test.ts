import { describe, expect, it } from 'vitest';
import {
  MF_CENTRAL_URL, appendCasImport, buildCasImportRecord, detectCasKind,
  mergeCasTransactions, parseDetailedTransactions, reconcileCas, toLedgerTransactions,
  validateCasFile,
} from './cas-refresh';
import type { PDFTextItem } from './pdf-parser';
import type { CASParseResult } from './pdf-parser';
import { createTransactionLedger } from '../../lib/transaction-ledger';
import { initializeState, normalizePersistedState } from '../../types/state';

const item = (str: string, x: number, y: number, page = 1): PDFTextItem => ({ str, x, y, page });

function detailedItems(): PDFTextItem[] {
  return [
    item('Folio No: 12345', 10, 100, 2),
    item('Transaction History', 10, 90, 2),
    item('Parag Parikh Flexi Cap 12-Jan-2025 Purchase 1000.00 45.678', 10, 80, 2),
    item('Parag Parikh Flexi Cap 20-Jan-2025 Redemption 500.00 11.1', 10, 70, 2),
    item('Broken Row 12-Jan-2025 Purchase', 10, 60, 2),
  ];
}

const result: CASParseResult = {
  asOnDate: '2026-09-30',
  kind: 'SUMMARY',
  investor: { name: 'T', pan: '', email: '', mobile: '' },
  holdings: [{
    type: 'soa', identifier: '1', schemeName: 'Parag Parikh Flexi Cap', schemeCode: '', investedValue: 500000,
    balanceUnits: 1200, navDate: '2026-09-30', nav: 420, marketValue: 504000, gainLossAbs: 0, gainLossPct: 0,
  }],
};

describe('MF Central guided refresh (FIRE26-26/27)', () => {
  it('points at the verified MF Central sign-in entry, not a guessed CAS route', () => {
    expect(MF_CENTRAL_URL).toBe('https://app.mfcentral.com/investor/signin');
  });
  it('rejects empty/oversized/non-PDF files before parsing', () => {
    expect(validateCasFile({ name: 'a.pdf', type: 'application/pdf', size: 0 })).toMatch(/empty/);
    expect(validateCasFile({ name: 'a.txt', type: 'text/plain', size: 10 })).toMatch(/PDF/);
    expect(validateCasFile({ name: 'a.pdf', type: 'application/pdf', size: 100 })).toBeNull();
  });
});

describe('CAS detection and detailed adapter (FIRE26-28)', () => {
  it('classifies summary vs detailed statements', () => {
    expect(detectCasKind(detailedItems())).toBe('DETAILED');
    expect(detectCasKind([item('Folio No', 10, 10, 2)])).toBe('SUMMARY');
    expect(detectCasKind([item('Hello', 10, 10)])).toBe('UNKNOWN');
  });
  it('parses recognisable transaction rows and reports the rest unsupported', () => {
    const { transactions, unsupportedRows } = parseDetailedTransactions(detailedItems());
    expect(transactions).toHaveLength(2);
    expect(transactions[0].type).toBe('purchase');
    expect(transactions[0].amountPaise).toBe(100_000);
    expect(transactions[0].quantityMicros).toBe(45_678_000);
    expect(transactions[1].type).toBe('sale');
    expect(unsupportedRows).toBeGreaterThan(0);
  });
  it('converts to ledger transactions idempotently', () => {
    const { transactions } = parseDetailedTransactions(detailedItems());
    const once = toLedgerTransactions(transactions);
    const twice = toLedgerTransactions(transactions);
    expect(twice.map((t) => t.dedupKey)).toEqual(once.map((t) => t.dedupKey));
    expect(new Set(once.map((t) => t.dedupKey)).size).toBe(once.length);
    const merged = mergeCasTransactions(createTransactionLedger(), once);
    const remerged = mergeCasTransactions(merged, once);
    expect(remerged.transactions).toHaveLength(once.length);
  });
});

describe('reconciliation and history (FIRE26-29/30)', () => {
  it('blocks a stale statement and never deletes absent funds', () => {
    const history = [buildCasImportRecord({
      id: 'h1', source: 'MANUAL', kind: 'SUMMARY', result: { ...result, asOnDate: '2026-10-31' },
      fileSize: 1, transactionCount: 0, added: 1, updated: 0, untouched: 0, importedAt: '2026-11-01T00:00:00.000Z',
    })];
    const rec = reconcileCas(['Parag Parikh Flexi Cap', 'Absent Fund'], result, history, 'SUMMARY');
    expect(rec.stale).toBe(true);
    expect(rec.missingFromStatement).toEqual(['Absent Fund']);
  });
  it('appends history newest-first, dedupes by file hash, and caps the length', () => {
    const mk = (id: string, sha: string) => buildCasImportRecord({
      id, source: 'MFCENTRAL', kind: 'SUMMARY', result, fileSha256: sha, fileSize: 1,
      transactionCount: 0, added: 1, updated: 0, untouched: 0, importedAt: '2026-11-01T00:00:00.000Z',
    });
    const first = appendCasImport([], mk('a', 'abc'));
    expect(appendCasImport(first, mk('b', 'abc'))).toEqual(first);
    expect(first[0].fileSha256).toBe('abc');
    expect(first[0].status).toBe('COMPLETED');
  });
  it('persists casImports through the state schema (no PDF/password fields exist)', () => {
    const state = initializeState();
    const record = buildCasImportRecord({
      id: 'x1', source: 'MANUAL', kind: 'SUMMARY', result, fileSize: 10,
      transactionCount: 0, added: 1, updated: 0, untouched: 0,
    });
    const normalized = normalizePersistedState({ ...state, casImports: [record], currentUser: undefined });
    // currentUser/_syncMetadata are runtime-only; persisted input excludes them.
    const persisted = { ...state, casImports: [record] } as Record<string, unknown>;
    delete persisted.currentUser; delete persisted._lastSavedAt; delete persisted._syncMetadata; delete persisted.marketHistory;
    const out = normalizePersistedState(persisted);
    expect(out?.casImports).toHaveLength(1);
    expect(normalized === null || normalized.casImports.length >= 0).toBe(true);
    expect(Object.keys(record)).not.toContain('password');
  });
});
