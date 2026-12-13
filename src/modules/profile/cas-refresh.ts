/**
 * MF Central guided CAS refresh: free, browser-only (FIRE26-24 owner decision).
 * The PDF is parsed locally and never uploaded; only metadata (CasImportRecord)
 * is persisted. Passwords live in memory for one parse attempt only.
 */
import {
  transactionDedupKey,
  type LedgerTransaction,
  type LedgerTransactionType,
  type TransactionLedger,
} from '../../lib/transaction-ledger';
import type { CasImportRecord, CasStatementKind } from '../../types/state';
import { MAX_CAS_IMPORTS } from '../../types/state';
import { parseAmount, parseDate, type PDFTextItem } from './pdf-parser';
import type { CASParseResult } from './pdf-parser';

export const PARSER_VERSION = 'cas-adapter-v1';

/** Verified MF Central sign-in entry (FIRE26-25 audit: the app is a SPA answering
 * every path identically, so no stable CAS deep-link can be confirmed). */
export const MF_CENTRAL_URL = 'https://app.mfcentral.com/investor/signin';
export const MF_CENTRAL_STEPS = [
  'Sign in on MF Central (opens in a new tab).',
  'Open CAS download and generate your statement (Detailed if available).',
  'Return here and upload the downloaded PDF with "Import CAS PDF".',
] as const;

export const MAX_CAS_PDF_BYTES = 10 * 1024 * 1024;

export function validateCasFile(file: { name: string; type: string; size: number }): string | null {
  if (file.size === 0) return 'The selected file is empty.';
  if (file.size > MAX_CAS_PDF_BYTES) return `PDF is larger than ${MAX_CAS_PDF_BYTES / 1024 / 1024} MB.`;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return 'Please choose a PDF statement.';
  return null;
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string | undefined> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch { return undefined; }
}

const TX_KEYWORD = /(purchase|sale|redemption|dividend|switch[\s-]?(in|out)|sip|instalment|exit load|stamp duty)/i;

function rowText(items: PDFTextItem[]): { page: number; y: number; text: string }[] {
  const rows = new Map<string, { page: number; y: number; items: PDFTextItem[] }>();
  for (const item of items) {
    if (!item.str.trim()) continue;
    const key = `${item.page}:${Math.round(item.y / 2)}`;
    const row = rows.get(key) ?? { page: item.page, y: item.y, items: [] };
    row.items.push(item); rows.set(key, row);
  }
  return [...rows.values()]
    .sort((a, b) => a.page - b.page || b.y - a.y)
    .map((r) => ({ page: r.page, y: r.y, text: r.items.sort((a, b) => a.x - b.x).map((i) => i.str.trim()).join(' ') }));
}

export function detectCasKind(items: PDFTextItem[]): CasStatementKind {
  const text = rowText(items).map((r) => r.text).join('\n');
  const hasTxSection = /transaction/i.test(text) && TX_KEYWORD.test(text);
  const hasHoldings = /folio\s*no|client\s*id/i.test(text);
  if (hasTxSection) return 'DETAILED';
  return hasHoldings ? 'SUMMARY' : 'UNKNOWN';
}

export interface NormalizedCasTransaction {
  date: string; type: LedgerTransactionType; folio: string; schemeName: string;
  amountPaise: number; quantityMicros: number;
}

function txTypeFor(keyword: string): LedgerTransactionType {
  const k = keyword.toLowerCase();
  if (k.includes('sale') || k.includes('redemption')) return 'sale';
  if (k.includes('dividend')) return 'dividend';
  return 'purchase';
}

/**
 * Best-effort Detailed-CAS transaction rows. A row is emitted only when date,
 * type keyword, amount and units all parse; every other candidate row is
 * reported unsupported instead of being guessed at.
 */
export function parseDetailedTransactions(items: PDFTextItem[]): { transactions: NormalizedCasTransaction[]; unsupportedRows: number } {
  const transactions: NormalizedCasTransaction[] = [];
  let unsupportedRows = 0;
  for (const { text } of rowText(items)) {
    const dateMatch = text.match(/\d{2}-[A-Za-z]{3}-\d{4}/);
    const kwMatch = text.match(TX_KEYWORD);
    if (!dateMatch || !kwMatch) continue;
    const date = parseDate(dateMatch[0]);
    const folio = text.match(/folio\s*no\.?\s*[:#]?\s*([0-9][0-9/-]*)/i)?.[1] ?? '';
    // Documented tail order: ... <amount ₹> <units> [nav ...]. First two numbers win.
    const numbers = (text.replace(dateMatch[0], ' ').match(/\(?[\d,]+\.?\d*\)?/g) ?? [])
      .map(parseAmount).filter((n) => Number.isFinite(n));
    const [amount, units] = numbers;
    if (!date || !(amount > 0) || !(units > 0)) { unsupportedRows++; continue; }
    const schemeName = text.replace(dateMatch[0], ' ').replace(TX_KEYWORD, ' ').replace(/folio\s*no\.?\s*[:#]?\s*[0-9][0-9/-]*/i, ' ')
      .replace(/[\d,().%]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    transactions.push({
      date, type: txTypeFor(kwMatch[0]), folio, schemeName,
      amountPaise: Math.round(Math.abs(amount) * 100), quantityMicros: Math.round(units * 1_000_000),
    });
  }
  return { transactions, unsupportedRows };
}

export function toLedgerTransactions(
  txs: NormalizedCasTransaction[],
  accountId = 'cas-import',
): (LedgerTransaction & { instrumentId: string })[] {
  const seen = new Set<string>();
  const out: (LedgerTransaction & { instrumentId: string })[] = [];
  for (const tx of txs) {
    const instrumentId = tx.schemeName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'unknown-scheme';
    const id = `cas:${instrumentId}:${tx.date}:${tx.type}:${tx.amountPaise}:${tx.quantityMicros}`;
    const transaction: LedgerTransaction & { instrumentId: string } = {
      id, dedupKey: '', date: tx.date, type: tx.type, accountId, instrumentId,
      amountPaise: tx.amountPaise, quantityMicros: tx.quantityMicros, costProvenance: 'exact',
      note: `CAS import${tx.folio ? ` folio ${tx.folio}` : ''}`,
    };
    transaction.dedupKey = transactionDedupKey(transaction);
    if (seen.has(transaction.dedupKey)) continue; // idempotent within the file
    seen.add(transaction.dedupKey);
    out.push(transaction);
  }
  return out;
}

/**
 * Summary CAS has holdings but no transaction history. Synthesize one
 * opening-balance ledger transaction per SOA holding (cost = invested value,
 * quantity = balance units) so the ledger reconciles to the same holdings
 * the SIP map shows. Dedup keys make re-imports idempotent; a later Detailed
 * CAS still merges real transactions on top.
 */
export function summaryCasToLedgerTransactions(
  result: CASParseResult,
  accountId = 'cas-import',
): (LedgerTransaction & { instrumentId: string })[] {
  const date = result.asOnDate && /^\d{4}-\d{2}-\d{2}$/.test(result.asOnDate)
    ? result.asOnDate
    : new Date().toISOString().slice(0, 10);
  const normalized: NormalizedCasTransaction[] = result.holdings
    .filter((h) => h.type === 'soa' && h.balanceUnits > 0)
    .map((h) => ({
      date,
      type: 'opening_balance' as LedgerTransactionType,
      folio: h.identifier,
      schemeName: h.schemeName,
      amountPaise: Math.round(Math.max(0, h.investedValue) * 100),
      quantityMicros: Math.round(h.balanceUnits * 1_000_000),
    }));
  return toLedgerTransactions(normalized, accountId);
}

export interface CasReconciliation {
  stale: boolean;
  /** Funds in the app but absent from this statement. Never deleted by a merge. */
  missingFromStatement: string[];
  diagnostics: string[];
}

export function reconcileCas(
  currentSipNames: string[],
  result: CASParseResult,
  history: CasImportRecord[],
  kind: CasStatementKind,
  detailedUnsupported = 0,
): CasReconciliation {
  const sorted = history.map((h) => h.asOnDate).filter(Boolean).sort();
  const lastAsOn = sorted[sorted.length - 1];
  const stale = Boolean(lastAsOn && result.asOnDate && result.asOnDate < lastAsOn);
  const inStatement = new Set(result.holdings.filter((h) => h.type === 'soa').map((h) => h.schemeName.trim().toLowerCase()));
  const missingFromStatement = currentSipNames.filter((n) => !inStatement.has(n.trim().toLowerCase()));
  const diagnostics: string[] = [];
  if (stale) diagnostics.push(`Statement as-on ${result.asOnDate} is older than the last imported statement (${lastAsOn}); import blocked.`);
  if (kind === 'UNKNOWN') diagnostics.push('Statement format not recognised; holdings may be incomplete.');
  if (kind === 'SUMMARY') diagnostics.push('Summary CAS: opening balances will be added to the ledger (no transaction history in statement).');
  if (detailedUnsupported > 0) diagnostics.push(`${detailedUnsupported} transaction row(s) could not be parsed and were skipped.`);
  if (missingFromStatement.length) diagnostics.push(`${missingFromStatement.length} fund(s) in your portfolio are absent from this statement and will be kept unchanged.`);
  return { stale, missingFromStatement, diagnostics };
}

export function buildCasImportRecord(input: {
  id: string; source: CasImportRecord['source']; kind: CasStatementKind; result: CASParseResult;
  fileSha256?: string; fileSize: number; transactionCount: number;
  added: number; updated: number; untouched: number; importedAt?: string;
}): CasImportRecord {
  return {
    id: input.id, source: input.source, kind: input.kind, asOnDate: input.result.asOnDate || '',
    importedAt: input.importedAt ?? new Date().toISOString(), parserVersion: PARSER_VERSION,
    ...(input.fileSha256 ? { fileSha256: input.fileSha256 } : {}), fileSize: input.fileSize,
    holdingCount: input.result.holdings.length, transactionCount: input.transactionCount,
    added: input.added, updated: input.updated, untouched: input.untouched, status: 'COMPLETED',
  };
}

/** Newest-first, bounded, and idempotent: re-importing the same file hash is a no-op. */
export function appendCasImport(history: CasImportRecord[], record: CasImportRecord): CasImportRecord[] {
  if (record.fileSha256 && history.some((h) => h.fileSha256 === record.fileSha256)) return history;
  return [record, ...history].slice(0, MAX_CAS_IMPORTS);
}

export function lastCasImport(history: CasImportRecord[]): CasImportRecord | undefined {
  return history[0];
}

/** Merge parsed Detailed-CAS transactions into a ledger copy (existing ledger untouched on throw). */
export function mergeCasTransactions(
  ledger: TransactionLedger,
  txs: LedgerTransaction[],
): TransactionLedger {
  const known = new Set(ledger.transactions.map((t) => t.dedupKey));
  const instruments = { ...ledger.instruments };
  for (const tx of txs) {
    if (tx.instrumentId && !instruments[tx.instrumentId]) {
      instruments[tx.instrumentId] = { id: tx.instrumentId, name: tx.instrumentId, assetClass: 'mutual-fund', currency: 'INR' };
    }
  }
  const fresh = txs.filter((t) => !known.has(t.dedupKey));
  return {
    ...ledger, instruments, revision: ledger.revision + (fresh.length ? 1 : 0),
    transactions: [...ledger.transactions, ...fresh],
  };
}
