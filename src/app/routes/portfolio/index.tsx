import { useMemo, useRef, useState } from 'react';
import { appState } from '../../../lib/appState';
import {
  applyLedgerImport,
  createTransactionLedger,
  previewLedgerImport,
  reconcileLedger,
  transactionDedupKey,
  type LedgerTransactionType,
} from '../../../lib/transaction-ledger';
import { formatCurrency, localISODate } from '../../../lib/formatters';
import { createPortfolioRepository } from '../../../core/persistence/portfolio-repository';
import { usePortfolioSaved } from '../../providers';
import {
  Alert,
  Button,
  Card,
  CardTitle,
  Dialog,
  FieldLabel,
  Input,
  Select,
  SelectItem,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableNumericCell,
  TableRow,
} from '../../ui';
import { showToast } from '../../../modules/ui/Toast';

const TRANSACTION_TYPES: LedgerTransactionType[] = ['purchase', 'sale', 'dividend', 'interest', 'fee', 'opening_balance'];
const MAX_ENTITY_NAME_LENGTH = 80;

function stableId(value: string, fallback: string): string {
  const trimmed = value.trim();
  let hash = 2166136261;
  for (let index = 0; index < trimmed.length; index += 1) {
    hash ^= trimmed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const normalised = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const suffix = (hash >>> 0).toString(36);
  return `${(normalised || fallback).slice(0, 80 - suffix.length - 1)}-${suffix}`;
}

export function PortfolioWorkspace() {
  usePortfolioSaved();
  const ledger = appState.transactionLedger ?? createTransactionLedger();
  const [account, setAccount] = useState('Primary account');
  const [instrument, setInstrument] = useState('');
  const [type, setType] = useState<LedgerTransactionType>('purchase');
  const [date, setDate] = useState(() => localISODate());
  const [amount, setAmount] = useState('');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<ReturnType<typeof previewLedgerImport> | null>(null);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | LedgerTransactionType>('all');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { holdings, reconcileError } = useMemo(() => {
    try {
      return { holdings: reconcileLedger(ledger), reconcileError: null as string | null };
    } catch (err) {
      return {
        holdings: [],
        reconcileError: err instanceof Error ? err.message : 'Ledger could not be reconciled.',
      };
    }
  }, [ledger]);

  const navLookup = useMemo(() => {
    const byKey = new Map<string, number>();
    const allFunds = [...Object.values(appState.sip), ...Object.values(appState.mf)];
    for (const fund of allFunds) {
      if (!fund.schemeCode) continue;
      const nav = appState.nav[fund.schemeCode]?.nav;
      if (typeof nav !== 'number' || !Number.isFinite(nav) || nav <= 0) continue;
      byKey.set(fund.schemeCode.toLowerCase(), nav);
      if (fund.name) byKey.set(fund.name.toLowerCase(), nav);
    }
    return byKey;
  }, [appState.nav, appState.sip, appState.mf, appState._lastSavedAt]);

  const navForInstrument = (instrumentId: string): number | null => {
    const name = (ledger.instruments[instrumentId]?.name ?? instrumentId).toLowerCase();
    return navLookup.get(instrumentId.toLowerCase()) ?? navLookup.get(name) ?? null;
  };

  const saveLedger = (next: typeof ledger) => {
    appState.transactionLedger = next;
    createPortfolioRepository().save(appState);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setAmount('');
    setQuantity('');
    setNote('');
    setInstrument('');
    setMessage(null);
  };

  const addTransaction = () => {
    const amountPaise = Math.round(Number(amount) * 100);
    const quantityMicros = quantity.trim() ? Math.round(Number(quantity) * 1_000_000) : undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(amountPaise) || amountPaise < 0) {
      setMessage('Enter a valid date and non-negative amount.');
      return;
    }
    if (account.trim().length > MAX_ENTITY_NAME_LENGTH || instrument.trim().length > MAX_ENTITY_NAME_LENGTH) {
      setMessage(`Account and instrument names must be ${MAX_ENTITY_NAME_LENGTH} characters or fewer.`);
      return;
    }
    if (note.length > 1000) {
      setMessage('Notes must be 1,000 characters or fewer.');
      return;
    }
    if (quantityMicros !== undefined && (!Number.isSafeInteger(quantityMicros) || quantityMicros < 0)) {
      setMessage('Quantity must be a non-negative finite number.');
      return;
    }
    const accountId = stableId(account, 'account');
    const instrumentId = instrument.trim() ? stableId(instrument, 'instrument') : undefined;
    let transactionId =
      editingId ?? `manual-${Date.now()}-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
    if (!editingId) {
      while (ledger.transactions.some((transaction) => transaction.id === transactionId)) {
        transactionId = `manual-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      }
    }
    const transactionBase = {
      id: transactionId,
      date,
      type,
      accountId,
      instrumentId,
      amountPaise,
      quantityMicros,
      linkedTransactionId: undefined,
    } as const;
    const transaction = {
      ...transactionBase,
      dedupKey: transactionDedupKey(transactionBase),
      costProvenance: 'exact' as const,
      ...(note.trim() ? { note: note.trim() } : {}),
    };
    const next = {
      ...ledger,
      accounts: {
        ...ledger.accounts,
        [accountId]: { id: accountId, name: account.trim() || 'Primary account', currency: 'INR' },
      },
      ...(instrumentId
        ? {
            instruments: {
              ...ledger.instruments,
              [instrumentId]: { id: instrumentId, name: instrument.trim(), assetClass: 'unspecified', currency: 'INR' },
            },
          }
        : {}),
      transactions: editingId
        ? ledger.transactions.map((t) => (t.id === editingId ? transaction : t))
        : [...ledger.transactions, transaction],
      revision: ledger.revision + 1,
    };
    try {
      reconcileLedger(next);
      saveLedger(next);
      setAmount('');
      setQuantity('');
      setNote('');
      setEditingId(null);
      setMessage(null);
      showToast(editingId ? 'Transaction updated' : 'Transaction saved', 3000, 'success');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Transaction could not be reconciled.');
    }
  };

  const handleImport = async (file: File | undefined) => {
    if (!file) return;
    const preview = previewLedgerImport(await file.text(), ledger);
    setImportPreview(preview);
    setMessage(preview.errors.length ? preview.errors[0] : `${preview.validRows.length} valid rows ready to import.`);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const commitImport = (mode: 'merge' | 'replace') => {
    if (!importPreview) return;
    try {
      const result = applyLedgerImport(ledger, importPreview, mode);
      reconcileLedger(result.ledger);
      saveLedger(result.ledger);
      setImportPreview(null);
      setConfirmReplaceOpen(false);
      setMessage(null);
      showToast(`Imported ${result.imported} transaction${result.imported === 1 ? '' : 's'}`, 3000, 'success');
    } catch (error) {
      setConfirmReplaceOpen(false);
      setMessage(error instanceof Error ? error.message : 'Import could not be applied.');
    }
  };

  const deleteTransaction = (id: string) => {
    const next = { ...ledger, transactions: ledger.transactions.filter((t) => t.id !== id), revision: ledger.revision + 1 };
    try {
      reconcileLedger(next);
      saveLedger(next);
      showToast('Transaction deleted', 3000, 'success');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Transaction could not be deleted.');
    }
  };

  const editTransaction = (id: string) => {
    const tx = ledger.transactions.find((t) => t.id === id);
    if (!tx) return;
    setAccount(ledger.accounts[tx.accountId]?.name ?? tx.accountId);
    setInstrument(tx.instrumentId ? (ledger.instruments[tx.instrumentId]?.name ?? tx.instrumentId) : '');
    setDate(tx.date);
    setType(tx.type);
    setAmount(String(tx.amountPaise / 100));
    setQuantity(tx.quantityMicros !== undefined ? String(tx.quantityMicros / 1_000_000) : '');
    setNote(tx.note ?? '');
    setEditingId(id);
    setMessage('Editing — change values and save to update this transaction.');
  };

  const sortedTransactions = useMemo(
    () => [...ledger.transactions].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [ledger.transactions],
  );

  const visibleTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedTransactions.filter((t) => {
      if (typeFilter !== 'all' && t.type !== typeFilter) return false;
      if (!q) return true;
      const acct = (ledger.accounts[t.accountId]?.name ?? t.accountId).toLowerCase();
      const inst = t.instrumentId ? (ledger.instruments[t.instrumentId]?.name ?? t.instrumentId).toLowerCase() : '';
      return acct.includes(q) || inst.includes(q) || (t.note ?? '').toLowerCase().includes(q) || t.date.includes(q);
    });
  }, [sortedTransactions, searchQuery, typeFilter, ledger.accounts, ledger.instruments]);

  const monthlyLog = useMemo(() => {
    const byMonth = new Map<string, { month: string; purchases: number; sales: number; count: number }>();
    for (const t of ledger.transactions) {
      const month = t.date.slice(0, 7);
      const row = byMonth.get(month) ?? { month, purchases: 0, sales: 0, count: 0 };
      if (t.type === 'purchase' || t.type === 'opening_balance') row.purchases += t.amountPaise / 100;
      if (t.type === 'sale') row.sales += t.amountPaise / 100;
      row.count += 1;
      byMonth.set(month, row);
    }
    return [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month)).slice(0, 12);
  }, [ledger.transactions]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
          Transactions &amp; holdings
        </h1>
        <p className="mt-1 max-w-3xl text-sm text-(--color-muted-foreground)">
          Every buy, sell, and dividend in one ledger. Duplicate imports are rejected before they can change your portfolio.
        </p>
      </div>

      {reconcileError && (
        <Alert type="error" title="Ledger reconciliation error" description={reconcileError} />
      )}
      {message && <Alert type="info">{message}</Alert>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-4">
          <CardTitle>{editingId ? 'Edit transaction' : 'Add transaction'}</CardTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input id="ledger-account" label="Account" value={account} onChange={(e) => setAccount(e.target.value)} />
            <Input id="ledger-instrument" label="Instrument (optional)" value={instrument} onChange={(e) => setInstrument(e.target.value)} />
            <Input id="ledger-date" label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            <Input id="ledger-amount" label="Amount (₹)" type="number" min="0" inputMode="decimal" money value={amount} onChange={(e) => setAmount(e.target.value)} />
            <Input id="ledger-quantity" label="Quantity (optional)" type="number" min="0" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
            <Input id="ledger-note" label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="ledger-type">Type</FieldLabel>
            <Select id="ledger-type" value={type} onValueChange={(value) => setType(value as LedgerTransactionType)}>
              {TRANSACTION_TYPES.map((option) => (
                <SelectItem key={option} value={option}>
                  {option.replace('_', ' ')}
                </SelectItem>
              ))}
            </Select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={addTransaction}>
              {editingId ? 'Update transaction' : 'Save transaction'}
            </Button>
            {editingId && (
              <Button variant="ghost" onClick={cancelEdit}>
                Cancel edit
              </Button>
            )}
          </div>
        </Card>

        <Card className="flex flex-col gap-4">
          <CardTitle>Import and reconcile</CardTitle>
          <p className="text-sm text-(--color-muted-foreground)">
            Upload ledger JSON or CSV for a preview. Merge preserves existing records; replace requires confirmation.
          </p>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="ledger-import">Ledger file</FieldLabel>
            <input
              ref={fileInputRef}
              id="ledger-import"
              type="file"
              accept=".csv,.json,application/json,text/csv"
              onChange={(event) => void handleImport(event.target.files?.[0])}
              className="block w-full text-sm text-(--color-muted-foreground) file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-(--color-border) file:bg-(--color-surface-raised) file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-(--color-foreground)"
            />
          </div>
          {importPreview && (
            <div className="flex flex-col gap-2 rounded-md border border-(--color-border) p-3 text-sm">
              <p>
                <strong>{importPreview.validRows.length}</strong> valid rows ·{' '}
                <strong>{importPreview.duplicateCount}</strong> duplicates ·{' '}
                <strong>{importPreview.errors.length}</strong> errors
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => commitImport('merge')} disabled={importPreview.errors.length > 0}>
                  Merge valid import
                </Button>
                <Button variant="secondary" onClick={() => setConfirmReplaceOpen(true)} disabled={importPreview.errors.length > 0}>
                  Replace ledger
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card>
        <CardTitle>Holdings</CardTitle>
        {holdings.length === 0 ? (
          <p className="mt-3 text-sm text-(--color-muted-foreground)">
            No holdings yet. Add a purchase or opening balance with a fund name and units.
          </p>
        ) : (
          <Table className="mt-3">
            <TableCaption>Holdings with cost and current value</TableCaption>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Account</TableHeaderCell>
                <TableHeaderCell>Fund / instrument</TableHeaderCell>
                <TableHeaderCell className="text-right">Units</TableHeaderCell>
                <TableHeaderCell className="text-right">Invested</TableHeaderCell>
                <TableHeaderCell className="text-right">Current value</TableHeaderCell>
                <TableHeaderCell className="text-right">Gain / loss</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {holdings.map((holding) => {
                const nav = navForInstrument(holding.instrumentId);
                const units = holding.quantityMicros / 1_000_000;
                const current = nav !== null ? units * nav : null;
                const invested = holding.costPaise / 100;
                return (
                  <TableRow key={`${holding.accountId}-${holding.instrumentId}`}>
                    <TableCell>{ledger.accounts[holding.accountId]?.name ?? holding.accountId}</TableCell>
                    <TableCell>{ledger.instruments[holding.instrumentId]?.name ?? holding.instrumentId}</TableCell>
                    <TableNumericCell>{units.toLocaleString('en-IN')}</TableNumericCell>
                    <TableNumericCell>{formatCurrency(invested, 0)}</TableNumericCell>
                    <TableNumericCell>{current !== null ? formatCurrency(current, 0) : 'Price not available'}</TableNumericCell>
                    <TableNumericCell>{current !== null ? formatCurrency(current - invested, 0) : 'Price not available'}</TableNumericCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card>
        <CardTitle>Monthly investment log</CardTitle>
        {monthlyLog.length === 0 ? (
          <p className="mt-3 text-sm text-(--color-muted-foreground)">
            No ledger activity yet. Purchases recorded above appear here by month.
          </p>
        ) : (
          <Table className="mt-3">
            <TableCaption>Ledger purchases and sales by month (last 12)</TableCaption>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Month</TableHeaderCell>
                <TableHeaderCell className="text-right">Purchases</TableHeaderCell>
                <TableHeaderCell className="text-right">Sales</TableHeaderCell>
                <TableHeaderCell className="text-right">Events</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {monthlyLog.map((row) => (
                <TableRow key={row.month}>
                  <TableCell className="font-mono tabular-nums">{row.month}</TableCell>
                  <TableNumericCell>{formatCurrency(row.purchases, 0)}</TableNumericCell>
                  <TableNumericCell>{formatCurrency(row.sales, 0)}</TableNumericCell>
                  <TableNumericCell>{row.count}</TableNumericCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>Transaction history</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              placeholder="Search account, fund, note…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search transactions"
              className="w-56"
            />
            <div className="w-40">
              <Select
                value={typeFilter}
                onValueChange={(v) => setTypeFilter(v as 'all' | LedgerTransactionType)}
                aria-label="Filter by transaction type"
              >
                <SelectItem value="all">All types</SelectItem>
                {TRANSACTION_TYPES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option.replace('_', ' ')}
                  </SelectItem>
                ))}
              </Select>
            </div>
          </div>
        </div>
        {visibleTransactions.length === 0 ? (
          <p className="mt-1 text-sm text-(--color-muted-foreground)">
            {sortedTransactions.length === 0 ? 'No transactions recorded.' : 'No transactions match your filter.'}
          </p>
        ) : (
          <Table>
            <TableCaption>Newest transactions first</TableCaption>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Date</TableHeaderCell>
                <TableHeaderCell>Type</TableHeaderCell>
                <TableHeaderCell>Account</TableHeaderCell>
                <TableHeaderCell>Fund / instrument</TableHeaderCell>
                <TableHeaderCell className="text-right">Amount</TableHeaderCell>
                <TableHeaderCell className="text-right">Units</TableHeaderCell>
                <TableHeaderCell className="text-right">Actions</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleTransactions.map((transaction) => (
                <TableRow key={transaction.id}>
                  <TableCell className="font-mono tabular-nums">{transaction.date}</TableCell>
                  <TableCell className="capitalize">{transaction.type.replace('_', ' ')}</TableCell>
                  <TableCell>{ledger.accounts[transaction.accountId]?.name ?? transaction.accountId}</TableCell>
                  <TableCell>
                    {transaction.instrumentId ? ledger.instruments[transaction.instrumentId]?.name ?? transaction.instrumentId : 'Not specified'}
                  </TableCell>
                  <TableNumericCell>{formatCurrency(transaction.amountPaise / 100, 0)}</TableNumericCell>
                  <TableNumericCell>
                    {transaction.quantityMicros === undefined
                      ? '—'
                      : (transaction.quantityMicros / 1_000_000).toLocaleString('en-IN')}
                  </TableNumericCell>
                  <TableNumericCell>
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => editTransaction(transaction.id)}>
                        Edit
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => deleteTransaction(transaction.id)}>
                        Delete
                      </Button>
                    </div>
                  </TableNumericCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Dialog
        open={confirmReplaceOpen}
        onOpenChange={setConfirmReplaceOpen}
        title="Replace entire ledger?"
        description={`This will replace all ${ledger.transactions.length} existing transaction(s) with the ${importPreview?.validRows.length ?? 0} imported row(s).`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmReplaceOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => commitImport('replace')}>
              Replace ledger
            </Button>
          </>
        }
      />
    </div>
  );
}

export function PortfolioWorkspaceRoute() {
  return <PortfolioWorkspace />;
}
