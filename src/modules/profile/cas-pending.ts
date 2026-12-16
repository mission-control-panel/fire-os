/**
 * Typed in-memory holder for a CAS PDF import that is awaiting the user's
 * confirm/cancel decision in the preview modal.
 *
 * This replaces the former untyped `window._pendingCASImport / _pendingCASPlan
 * / _pendingCASMeta` globals with a module-scoped, fully-typed record so the
 * pending state cannot drift out of sync or be read through `any`.
 *
 * Nothing here is persisted. The record is held for the lifetime of the open
 * preview modal and cleared on confirm or cancel (browser-only, local-first).
 */
import type { LedgerTransaction } from '../../lib/transaction-ledger';
import type { CasImportRecord, CasStatementKind } from '../../types/state';
import type { CASParseResult } from './pdf-parser';
import type { CasReconciliation } from './cas-refresh';
import { planCasImport } from './cas-import';

/** The merge plan produced for the pending CAS import. */
export type CasImportPlan = ReturnType<typeof planCasImport>;

/**
 * Metadata about the pending statement. `source` mirrors
 * `CasImportRecord['source']` so it flows straight into `buildCasImportRecord`.
 */
export interface CasPendingMeta {
  kind: CasStatementKind;
  fileSha256: string | undefined;
  fileSize: number;
  source: CasImportRecord['source'];
  reconciliation: CasReconciliation;
  ledgerTransactions: (LedgerTransaction & { instrumentId: string })[];
}

export interface CasPendingImport {
  result: CASParseResult | null;
  plan: CasImportPlan | null;
  meta: CasPendingMeta | null;
}

const EMPTY: CasPendingImport = { result: null, plan: null, meta: null };

let current: CasPendingImport = { ...EMPTY };

/** Store the pending parse result, merge plan, and statement metadata. */
export function setCasPending(
  result: CASParseResult,
  plan: CasImportPlan,
  meta: CasPendingMeta,
): void {
  current = { result, plan, meta };
}

/** Read the current pending import (all slots null until `setCasPending`). */
export function getCasPending(): Readonly<CasPendingImport> {
  return current;
}

/** Clear the pending import after confirm or cancel. */
export function clearCasPending(): void {
  current = { ...EMPTY };
}
