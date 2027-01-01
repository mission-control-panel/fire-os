/** Profile route (React port): portfolio profile, holdings, CAS import, data management. */
import { useEffect, useRef, useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency, localISODate } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { createFeatureContext } from '../../core/feature-context';
import { extractCASItems, parseCASItems, CasPasswordRequiredError, type CASParseResult } from '../../modules/profile/pdf-parser';
import { MF_CENTRAL_URL, MF_CENTRAL_STEPS, appendCasImport, buildCasImportRecord } from '../../modules/profile/cas-refresh';
import { calculateAgeFromDateOfBirth, resolveAssumptions } from '../../types/portfolio';
import { undoLastSavedPortfolioChange } from '../../lib/storage';
import { profileCompletenessPercent as calculateProfileCompleteness } from '../../lib/completeness';
import { buildPortfolioCsv } from '../../lib/portfolioCsv';
import type { FireOSState } from '../../types/state';
import { parsePortfolioBackup, restorePortfolioBackup } from '../../modules/profile/backup-import';
import { applyPortfolioCsvImport, parsePortfolioCsv, type CsvImportMode, type CsvImportPreview } from '../../modules/profile/csv-import';
import { buildImportSummary, captureStateSnapshot } from '../../modules/profile/import-summary';
import { planCasImport } from '../../modules/profile/cas-import';
import { buildAiProfileExport } from '../../lib/assistant/ai-export';
import { fetchLatestIndiaInflation, type IndiaInflation } from '../../modules/api/inflation';
import { usePortfolioSaved } from '../providers';
import {
  Alert,
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardBody,
  EmptyState,
  Input,
  FieldLabel,
  Progress,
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
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Dialog,
} from '../ui';
import { showToast } from '../../modules/ui/Toast';
import { Download, Upload, ArrowClockwise, Trash, Cloud, ArrowLeft, Plus, Database, FileXls, FilePdf } from '@phosphor-icons/react';

const DEBOUNCE_MS = 500;
const CORE_HOLDING_ROWS = {
  51: { name: 'Fixed Deposits', stateKey: 'fd' },
  52: { name: 'EPF', stateKey: 'epf' },
  53: { name: 'Bonds', stateKey: 'bonds' },
} as const;


function formatNumber(value: number | undefined | null): string {
  if (value === undefined || value === null) return '';
  return String(value);
}

export function ProfileRoute() {
  usePortfolioSaved();
  const state = appState;
  const [activeTab, setActiveTab] = useState<'personal' | 'holdings' | 'data'>('personal');
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [showCsvModal, setShowCsvModal] = useState(false);
  const [showImportSummaryModal, setShowImportSummaryModal] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<CASParseResult | null>(null);
  const [backupPreview, setBackupPreview] = useState<{ data: Partial<FireOSState> | null; issues: string[] } | null>(null);
  const [csvPreview, setCsvPreview] = useState<CsvImportPreview | null>(null);
  const [csvImportMode, setCsvImportMode] = useState<CsvImportMode>('merge');
  const [importSummary, setImportSummary] = useState<string>('');
  const [casPassword, setCasPassword] = useState('');
  const [casPasswordError, setCasPasswordError] = useState('');
  const [, setMfCentralVersion] = useState(0);
  const [saveCloudHint, setSaveCloudHint] = useState(false);
  const [backupReminder, setBackupReminder] = useState('');
  const [completeness, setCompleteness] = useState(0);
  const [editingOtherHoldingIndices, setEditingOtherHoldingIndices] = useState<Set<number>>(new Set());
  const [editingLiabilityIndices, setEditingLiabilityIndices] = useState<Set<number>>(new Set());
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [indiaCpi, setIndiaCpi] = useState<IndiaInflation | null>(null);
  const [cpiFetchFailed, setCpiFetchFailed] = useState(false);
  const contextRef = useRef(createFeatureContext(state));

  // Debounced save with Firestore sync enabled when authenticated
  const debouncedSave = () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      persistPortfolioState(state);
      setCompleteness(calculateProfileCompleteness(state));
      debounceTimerRef.current = null;
    }, DEBOUNCE_MS);
  };

  // Initialize
  useEffect(() => {
    const context = createFeatureContext(state);
    contextRef.current = context;
    ensureCoreHoldingRows();
    setCompleteness(calculateProfileCompleteness(state));
    updateMfCentralGuidance();
    updateBackupReminder();
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        persistPortfolioState(state);
      }
    };
  }, []);

  function ensureCoreHoldingRows() {
    Object.entries(CORE_HOLDING_ROWS).forEach(([idx]) => {
      const i = parseInt(idx, 10);
      if (!state.otherHoldings[`otherHolding${i}`]) {
        state.otherHoldings[`otherHolding${i}`] = { name: CORE_HOLDING_ROWS[i as keyof typeof CORE_HOLDING_ROWS].name, amount: 0, annualReturn: 0 };
      }
    });
  }

  function updateMfCentralGuidance() {
    setMfCentralVersion((v) => v + 1);
  }

  function updateBackupReminder() {
    const lastSave = state._lastSavedAt;
    if (lastSave) {
      const daysSince = (Date.now() - new Date(lastSave).getTime()) / (1000 * 60 * 60 * 24);
      if (daysSince > 7) {
        setBackupReminder(`Last saved ${Math.round(daysSince)} days ago. Consider downloading a backup.`);
      }
    }
  }

  // Personal Info handlers. Assumption fields arrive as percents from the
  // inputs but are stored as fractions under profile.assumptions.
  const ASSUMPTION_FIELDS: Record<string, string> = {
    assumptionReturn: 'expectedReturn', assumptionInflation: 'inflation',
    assumptionWithdrawal: 'withdrawalRate', assumptionStepUp: 'sipStepUp',
  };
  const handlePersonalChange = (field: string, value: string | number | boolean) => {
    const canonical = ASSUMPTION_FIELDS[field];
    if (canonical && typeof value === 'number') {
      // Guard the persisted schema ranges (fractions); an out-of-range value
      // (e.g. clearing Withdrawal Rate to 0) would make validation refuse saves.
      const fraction = value / 100;
      const min = canonical === 'withdrawalRate' ? 0.001 : -0.5;
      if (!Number.isFinite(fraction) || fraction < min || fraction > 1) return;
      state.profile.assumptions = { ...state.profile.assumptions, [canonical]: fraction };
    } else if (field === 'dateOfBirth' && typeof value === 'string') {
      state.profile.dateOfBirth = value;
      const age = calculateAgeFromDateOfBirth(value);
      if (age !== null) state.profile.age = age;
    } else {
      (state.profile as unknown as Record<string, unknown>)[field] = value;
    }
    debouncedSave();
  };

  // SIP handlers
  const addSip = () => {
    const existingIndices = Object.keys(state.sip)
      .map(k => parseInt(k.replace('sip', ''), 10))
      .filter(n => !isNaN(n));
    const nextIndex = existingIndices.length > 0 ? Math.max(...existingIndices) + 1 : 1;
    state.sip[`sip${nextIndex}`] = { name: '', schemeCode: '', units: 0, monthlyAmount: 0, startDate: '', costBasis: 0 };
    debouncedSave();
  };

  const removeSip = (key: string) => {
    delete state.sip[key];
    debouncedSave();
  };

  const handleSipChange = (key: string, field: string, value: string | number) => {
    if (state.sip[key]) {
      (state.sip[key] as unknown as Record<string, unknown>)[field] = value;
      debouncedSave();
    }
  };

  // Other Holdings handlers
  const addOtherHolding = () => {
    const existingIndices = Object.keys(state.otherHoldings)
      .map(k => parseInt(k.replace('otherHolding', ''), 10))
      .filter(n => !isNaN(n));
    const nextIndex = existingIndices.length > 0 ? Math.max(...existingIndices) + 1 : 1;
    state.otherHoldings[`otherHolding${nextIndex}`] = { name: '', amount: 0, annualReturn: 0 };
    debouncedSave();
  };

  const removeOtherHolding = (key: string) => {
    const idx = parseInt(key.replace('otherHolding', ''), 10);
    if (CORE_HOLDING_ROWS[idx as keyof typeof CORE_HOLDING_ROWS]) return; // Prevent deletion of core rows
    delete state.otherHoldings[key];
    debouncedSave();
  };

  const handleOtherHoldingChange = (key: string, field: string, value: string | number) => {
    if (state.otherHoldings[key]) {
      (state.otherHoldings[key] as unknown as Record<string, unknown>)[field] = value;
      debouncedSave();
    }
  };

  const toggleEditOtherHolding = (index: number) => {
    const next = new Set(editingOtherHoldingIndices);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setEditingOtherHoldingIndices(next);
  };

  // Liabilities handlers
  const addLiability = () => {
    const existingIndices = Object.keys(state.liabilities || {})
      .map(k => parseInt(k.replace('liability', ''), 10))
      .filter(n => !isNaN(n));
    const nextIndex = existingIndices.length > 0 ? Math.max(...existingIndices) + 1 : 1;
    state.liabilities = state.liabilities || {};
    state.liabilities[`liability${nextIndex}`] = { name: '', amount: 0, principal: 0, annualRatePercent: 0, emiAmount: 0, tenureMonths: 0, startDate: '', dueDay: 0 };
    debouncedSave();
  };

  const removeLiability = (key: string) => {
    if (state.liabilities) {
      delete state.liabilities[key];
      debouncedSave();
    }
  };

  const handleLiabilityChange = (key: string, field: string, value: string | number) => {
    if (state.liabilities?.[key]) {
      (state.liabilities[key] as unknown as Record<string, unknown>)[field] = value;
      debouncedSave();
    }
  };

  const toggleEditLiability = (index: number) => {
    const next = new Set(editingLiabilityIndices);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    setEditingLiabilityIndices(next);
  };

  // Deposits/Gold handlers - using rd, gold, govSchemes, retirementAccounts, realty from state
  const addDepositGold = () => {
    // Add an RD entry as default
    const rd = state.rd || {};
    const nextKey = `rd${Object.keys(rd).length + 1}`;
    rd[nextKey] = { bank: '', monthlyAmount: 0, ratePercent: 0, startDate: '', maturityDate: '' };
    state.rd = rd;
    debouncedSave();
  };

  const removeDepositGold = (index: number) => {
    // Remove from rd, gold, govSchemes, retirementAccounts, or realty based on index
    // For simplicity, we'll just remove from rd
    const rd = state.rd || {};
    const keys = Object.keys(rd);
    if (keys[index]) {
      delete rd[keys[index]];
      state.rd = rd;
      debouncedSave();
    }
  };

  const handleDepositGoldChange = (index: number, field: string, value: string | number) => {
    const rd = state.rd || {};
    const keys = Object.keys(rd);
    if (keys[index]) {
      (rd[keys[index]] as unknown as Record<string, unknown>)[field] = value;
      state.rd = rd;
      debouncedSave();
    }
  };

  // Budget handlers
  const addBudget = () => {
    const budgets = state.budgets || {};
    const nextKey = `budget${Object.keys(budgets).length + 1}`;
    budgets[nextKey] = 0;
    state.budgets = budgets;
    debouncedSave();
  };

  const removeBudget = (index: number) => {
    const budgets = state.budgets || {};
    const keys = Object.keys(budgets);
    if (keys[index]) {
      delete budgets[keys[index]];
      state.budgets = budgets;
      debouncedSave();
    }
  };

  const handleBudgetChange = (index: number, field: string, value: string | number) => {
    const budgets = state.budgets || {};
    const keys = Object.keys(budgets);
    if (keys[index]) {
      if (field === 'category') {
        // Can't change key easily, just update value
        budgets[keys[index]] = parseFloat(String(value)) || 0;
      } else {
        budgets[keys[index]] = parseFloat(String(value)) || 0;
      }
      state.budgets = budgets;
      debouncedSave();
    }
  };

  // Expense Categories
  const handleExpenseCategoriesChange = (value: string) => {
    state.expenseCategories = value.split(',').map(s => s.trim()).filter(Boolean);
    debouncedSave();
  };

  // CAS PDF Import
  const handlePdfFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const items = await extractCASItems(file);
      const result = parseCASItems(items.items);
      setPdfPreview(result);
      setShowPdfModal(true);
      setCasPasswordError('');
    } catch (error) {
      if (error instanceof CasPasswordRequiredError) {
        setCasPasswordError('This PDF is password protected. Enter the password and try again.');
      } else {
        showToast('Failed to parse PDF: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
      }
    }
  };

  const confirmPdfImport = async () => {
    if (!pdfPreview) return;
    try {
      const plan = planCasImport({ sip: state.sip, demat: state.demat }, pdfPreview);
      // Apply the plan to state
      Object.assign(state.sip, plan.sip);
      Object.assign(state.demat, plan.demat);
      const added = plan.added.length;
      const updated = plan.updated.length;
      const kind = pdfPreview?.kind ?? 'UNKNOWN';
      const record = buildCasImportRecord({
        id: `cas-${Date.now()}`,
        source: 'MANUAL',
        kind,
        result: pdfPreview,
        fileSize: 0,
        transactionCount: 0,
        added,
        updated,
        untouched: plan.untouched.length,
      });
      appendCasImport(state.casImports, record);
      persistPortfolioState(state, { sync: true });
      showToast(`CAS import complete: ${added} added, ${updated} updated`, 5000, 'success');
      setShowPdfModal(false);
      setPdfPreview(null);
      setCasPassword('');
      updateMfCentralGuidance();
    } catch (error) {
      showToast('Import failed: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
    }
  };

  // Backup Restore
  const handleBackupFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = parsePortfolioBackup(text);
      setBackupPreview(result);
      setShowBackupModal(true);
    } catch (error) {
      showToast('Invalid backup file: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
    }
  };

  const confirmBackupRestore = () => {
    if (!backupPreview?.data) return;
    try {
      restorePortfolioBackup(backupPreview.data, contextRef.current, true);
      showToast('Portfolio restored from backup', 5000, 'success');
      setShowBackupModal(false);
      setBackupPreview(null);
    } catch (error) {
      showToast('Restore failed: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
    }
  };

  // CSV Export
  const handleExportCsv = () => {
    const csv = buildPortfolioCsv(state);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fire-os-portfolio-${localISODate()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('CSV exported', 3000, 'success');
  };

  // CSV Import
  const handleCsvFileSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const preview = parsePortfolioCsv(text);
      setCsvPreview(preview);
      setCsvImportMode('merge');
      setShowCsvModal(true);
    } catch (error) {
      showToast('Invalid CSV file: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
    }
  };

  const confirmCsvImport = () => {
    if (!csvPreview) return;
    try {
      const before = captureStateSnapshot(state);
      applyPortfolioCsvImport(csvPreview.candidate, contextRef.current, csvImportMode, true);
      const after = captureStateSnapshot(state);
      const summary = buildImportSummary(before, after);
      // Format summary as string for display
      const lines = summary.sections.map((row) => {
        const parts: string[] = [];
        if (row.added) parts.push(`${row.added} added`);
        if (row.removed) parts.push(`${row.removed} removed`);
        if (row.replaced) parts.push(`${row.replaced} replaced`);
        return `${row.section}: ${parts.join(', ')}`;
      });
      const { added, removed, replaced } = summary.totals;
      lines.push(
        added + removed + replaced > 0
          ? `Total: ${added} added, ${removed} removed, ${replaced} replaced`
          : 'No portfolio changes detected.'
      );
      setImportSummary(lines.join('\n'));
      setShowCsvModal(false);
      setShowImportSummaryModal(true);
      showToast('CSV import complete', 5000, 'success');
    } catch (error) {
      showToast('Import failed: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
    }
  };

  // AI Export
  const handleExportAi = () => {
    const exportData = buildAiProfileExport(state);
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fire-os-ai-profile-${localISODate()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('AI profile exported', 3000, 'success');
  };

  // Backup Export
  const handleExportBackup = () => {
    const backup = JSON.stringify(state, null, 2);
    const blob = new Blob([backup], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fire-os-backup-${localISODate()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Backup downloaded', 3000, 'success');
  };

  // Undo Last Change
  const handleUndo = () => {
    try {
      undoLastSavedPortfolioChange(state);
      persistPortfolioState(state);
      showToast('Last change undone', 3000, 'success');
    } catch (error) {
      showToast('Undo failed: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
    }
  };

  // Save to Cloud
  const handleSaveCloud = async () => {
    try {
      persistPortfolioState(state, { sync: true });
      showToast('Saved to Firestore', 3000, 'success');
      setSaveCloudHint(false);
    } catch (error) {
      showToast('Cloud save failed: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
      setSaveCloudHint(true);
    }
  };

  // Delete Cloud Data
  const handleDeleteCloud = async () => {
    if (!confirm('This will delete your portfolio from Firestore. Local data remains. Continue?')) return;
    try {
      const { deletePortfolio } = await import('../../modules/api/firestore');
      await deletePortfolio(state.currentUser?.uid || '');
      showToast('Cloud data deleted', 3000, 'success');
    } catch (error) {
      showToast('Delete failed: ' + (error instanceof Error ? error.message : 'Unknown error'), 5000, 'error');
    }
  };

  // Render SIP rows
  const sipKeys = Object.keys(state.sip).sort((a, b) => {
    const an = parseInt(a.replace('sip', ''), 10);
    const bn = parseInt(b.replace('sip', ''), 10);
    return an - bn;
  });

  // Render Other Holdings rows
  const otherHoldingKeys = Object.keys(state.otherHoldings).sort((a, b) => {
    const an = parseInt(a.replace('otherHolding', ''), 10);
    const bn = parseInt(b.replace('otherHolding', ''), 10);
    return an - bn;
  });

  // Render Liabilities rows
  const liabilityKeys = Object.keys(state.liabilities || {}).sort((a, b) => {
    const an = parseInt(a.replace('liability', ''), 10);
    const bn = parseInt(b.replace('liability', ''), 10);
    return an - bn;
  });

  // Render Deposits/Gold rows - using rd from state
  const rdEntries = Object.entries(state.rd || {});

  // Render Budgets rows
  const budgetEntries = Object.entries(state.budgets || {});

  return (
    <div className="profile-container">
      <div className="mb-6 flex flex-col gap-3">
        <div>
          <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
            Portfolio Profile
          </h1>
          <p className="mt-1 text-sm text-(--color-muted-foreground)">
            Manage your portfolio profile, holdings, and data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            id="mf-central-refresh-btn"
            href={MF_CENTRAL_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-(--color-border) bg-transparent px-4 py-2 text-sm font-medium text-(--color-foreground) transition-colors duration-150 hover:border-(--color-foreground) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-ring) motion-reduce:transition-none"
          >
            <ArrowClockwise className="h-4 w-4" /> Refresh via MF Central
          </a>
          <Button id="import-pdf-btn" variant="primary" onClick={() => document.getElementById('pdf-input')?.click()}>
            <FilePdf className="mr-1 h-4 w-4" /> Import CAS PDF
          </Button>
        </div>

        <div id="mf-central-guidance" className="space-y-1 rounded-lg border border-(--color-border) bg-(--color-surface-raised) p-3 text-xs text-(--color-muted-foreground)">
          <p>
            <strong className="text-(--color-foreground)">Refresh holdings:</strong> {MF_CENTRAL_STEPS.join(' ')}{' '}
            Sign in only on MF Central — never enter MF Central credentials or OTPs here. The PDF is parsed in this browser and never uploaded.
          </p>
          {state.casImports?.[0] ? (
            <>
              <p id="cas-last-import">
                Last CAS import: statement as on {state.casImports[0].asOnDate} ({state.casImports[0].kind}), imported{' '}
                {new Date(state.casImports[0].importedAt).toLocaleString()} — {state.casImports[0].holdingCount} holdings.
              </p>
              <p>
                Import history:{' '}
                {state.casImports
                  .slice(0, 5)
                  .map((r) => `${r.asOnDate || 'unknown date'} (${r.kind}, ${r.added} added/${r.updated} updated)`)
                  .join('; ')}
              </p>
            </>
          ) : (
            <p id="cas-last-import">No CAS import yet.</p>
          )}
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="mb-6">
        <TabsList>
          <TabsTrigger value="personal">Personal Info</TabsTrigger>
          <TabsTrigger value="holdings">Holdings</TabsTrigger>
          <TabsTrigger value="data">Data Management</TabsTrigger>
        </TabsList>

        <TabsContent value="personal">
          <Card className="mt-4">
            <CardHeader>
              <CardTitle>Personal Information</CardTitle>
            </CardHeader>
            <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="name">Name</FieldLabel>
                <Input id="name" placeholder="Your name" value={state.profile.name || ''} onChange={(e) => handlePersonalChange('name', e.target.value)} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="date-of-birth">Date of Birth</FieldLabel>
                <Input id="date-of-birth" type="date" value={state.profile.dateOfBirth || ''} max={localISODate()} onChange={(e) => handlePersonalChange('dateOfBirth', e.target.value)} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="expenses">Monthly Expenses (₹)</FieldLabel>
                <Input id="expenses" type="number" placeholder="Monthly expenses" value={formatNumber(state.profile.monthlyExpenses)} onChange={(e) => handlePersonalChange('monthlyExpenses', parseFloat(e.target.value) || 0)} />
                <p className="text-xs text-(--color-muted-foreground)">Your average monthly household spend. Annual figures in Plan, Dashboard and Calculators are this value × 12.</p>
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="fi-target">FI Target (₹)</FieldLabel>
                <Input id="fi-target" type="number" placeholder="e.g., 30000000 (₹3Cr)" value={formatNumber(state.profile.fiTarget)} onChange={(e) => handlePersonalChange('fiTarget', parseFloat(e.target.value) || 0)} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="monthly-income">Monthly Income (₹)</FieldLabel>
                <Input id="monthly-income" type="number" placeholder="Monthly income" value={formatNumber(state.profile.monthlyIncome)} onChange={(e) => handlePersonalChange('monthlyIncome', parseFloat(e.target.value) || 0)} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="tax-slab-rate">Income Tax Slab (%)</FieldLabel>
                <Input id="tax-slab-rate" type="number" min="0" max="100" step="0.1" value={formatNumber(state.profile.taxSlabRate ?? 30)} onChange={(e) => handlePersonalChange('taxSlabRate', parseFloat(e.target.value) || 0)} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="retirement-age">Retirement Age</FieldLabel>
                <Input id="retirement-age" type="number" min="18" max="100" step="1" value={formatNumber(state.profile.retirementAge)} onChange={(e) => handlePersonalChange('retirementAge', parseInt(e.target.value, 10) || 0)} />
                <p className="text-xs text-(--color-muted-foreground)">When you plan to retire. Defaults to age + 25 if not set.</p>
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="life-expectancy">Life Expectancy</FieldLabel>
                <Input id="life-expectancy" type="number" min="50" max="120" step="1" value={formatNumber(state.profile.lifeExpectancy)} onChange={(e) => handlePersonalChange('lifeExpectancy', parseInt(e.target.value, 10) || 0)} />
                <p className="text-xs text-(--color-muted-foreground)">How long you expect to live. Defaults to 85 if not set.</p>
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="assumption-return">Expected Return (% p.a.)</FieldLabel>
                <Input id="assumption-return" type="number" min="-50" max="100" step="0.5" value={Math.round(resolveAssumptions(state.profile).expectedReturn * 1000) / 10} onChange={(e) => handlePersonalChange('assumptionReturn', parseFloat(e.target.value) || 0)} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="assumption-inflation">Inflation (% p.a.)</FieldLabel>
                <Input id="assumption-inflation" type="number" min="-50" max="100" step="0.5" value={Math.round(resolveAssumptions(state.profile).inflation * 1000) / 10} onChange={(e) => handlePersonalChange('assumptionInflation', parseFloat(e.target.value) || 0)} />
                {indiaCpi ? (
                  <p id="inflation-cpi-hint" className="text-xs text-(--color-muted-foreground)">
                    Latest India CPI: {indiaCpi.ratePercent.toFixed(1)}% ({indiaCpi.year}, {indiaCpi.source}){' '}
                    <button type="button" className="underline underline-offset-2" onClick={() => handlePersonalChange('assumptionInflation', indiaCpi.ratePercent)}>Use this</button>
                  </p>
                ) : cpiFetchFailed ? (
                  <p id="inflation-cpi-hint" className="text-xs text-(--color-muted-foreground)">Couldn’t fetch live CPI — enter your own assumption.</p>
                ) : (
                  <button type="button" id="inflation-cpi-btn" className="self-start text-xs text-(--color-primary) underline underline-offset-2" onClick={async () => { const cpi = await fetchLatestIndiaInflation(); if (cpi) setIndiaCpi(cpi); else setCpiFetchFailed(true); }}>
                    Fetch latest India CPI
                  </button>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="assumption-withdrawal">Withdrawal Rate (% p.a.)</FieldLabel>
                <Input id="assumption-withdrawal" type="number" min="0.1" max="100" step="0.5" value={Math.round(resolveAssumptions(state.profile).withdrawalRate * 1000) / 10} onChange={(e) => handlePersonalChange('assumptionWithdrawal', parseFloat(e.target.value) || 0)} />
              </div>
              <div className="flex flex-col gap-1">
                <FieldLabel htmlFor="assumption-stepup">SIP Step-up (% p.a.)</FieldLabel>
                <Input id="assumption-stepup" type="number" min="-50" max="100" step="0.5" value={Math.round(resolveAssumptions(state.profile).sipStepUp * 1000) / 10} onChange={(e) => handlePersonalChange('assumptionStepUp', parseFloat(e.target.value) || 0)} />
                <p className="text-xs text-(--color-muted-foreground)">One set of assumptions for every projection (Dashboard, Plan, Calculators, Assistant).</p>
              </div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="notifications-enabled" checked={state.profile.notificationsEnabled} onChange={(e) => handlePersonalChange('notificationsEnabled', e.target.checked)} />
                <label htmlFor="notifications-enabled" className="text-sm cursor-pointer">Browser notifications for overdue reminders &amp; stale prices</label>
              </div>
              <p className="text-xs text-(--color-muted-foreground) col-span-full">Shows while FIRE OS is open in this browser. Email/push delivery is not available.</p>
            </CardBody>
          </Card>

          <Card className="mt-4">
            <CardHeader>
              <CardTitle>Profile Completeness</CardTitle>
            </CardHeader>
            <CardBody className="flex flex-col gap-3">
              <Progress value={completeness} label="Profile completeness" detail={`${completeness}% of your profile is complete. Fill in the fields above to improve planning accuracy.`} />
            </CardBody>
          </Card>
        </TabsContent>

        <TabsContent value="holdings">
          <div className="grid gap-6 [&>*]:min-w-0">
            {/* Demat Holdings */}
            <Card>
              <CardHeader>
                <CardTitle>Demat Holdings</CardTitle>
              </CardHeader>
              <CardBody>
                {Object.keys(state.demat).length === 0 ? (
                  <EmptyState reason="No demat holdings yet." benefit="Add stocks and ETFs to track them in net worth." />
                ) : (
                  <Table>
                    <TableCaption>Demat holdings with current value</TableCaption>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>Symbol</TableHeaderCell>
                        <TableHeaderCell>Name</TableHeaderCell>
                        <TableHeaderCell className="text-right">Quantity</TableHeaderCell>
                        <TableHeaderCell className="text-right">Avg Price</TableHeaderCell>
                        <TableHeaderCell className="text-right">Current Value</TableHeaderCell>
                        <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {Object.entries(state.demat).map(([key, holding]) => (
                        <TableRow key={key}>
                          <TableCell>{holding.isin || 'Not specified'}</TableCell>
                          <TableCell>{holding.name || 'Not specified'}</TableCell>
                          <TableNumericCell>{holding.quantity?.toLocaleString('en-IN') || '0'}</TableNumericCell>
                          <TableNumericCell>{holding.currentValue ? formatCurrency(holding.currentValue / holding.quantity, 0) : 'Not yet priced'}</TableNumericCell>
                          <TableNumericCell>{formatCurrency(holding.currentValue || 0, 0)}</TableNumericCell>
                          <TableCell className="text-right">
                            <Button size="sm" variant="danger" onClick={() => { delete state.demat[key]; debouncedSave(); }}>Remove</Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardBody>
            </Card>

            {/* Mutual Funds & SIPs */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Mutual Funds &amp; SIPs</CardTitle>
                <Button variant="secondary" size="sm" onClick={addSip}><Plus className="h-4 w-4 mr-1" /> Add SIP</Button>
              </CardHeader>
              <CardBody>
                {sipKeys.length === 0 ? (
                  <EmptyState reason="No SIPs configured." benefit="Click Add SIP to start tracking your mutual fund investments." />
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableCaption>SIP funds with scheme codes and monthly amounts</TableCaption>
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>Fund Name</TableHeaderCell>
                          <TableHeaderCell>Scheme Code</TableHeaderCell>
                          <TableHeaderCell className="text-right">Units</TableHeaderCell>
                          <TableHeaderCell className="text-right">Monthly Amt</TableHeaderCell>
                          <TableHeaderCell className="text-right">Start Date</TableHeaderCell>
                          <TableHeaderCell className="text-right">Cost Basis</TableHeaderCell>
                          <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {sipKeys.map((key) => {
                          const fund = state.sip[key];
                          return (
                            <TableRow key={key}>
                              <TableCell>
                                <Input value={fund.name || ''} onChange={(e) => handleSipChange(key, 'name', e.target.value)} className="w-full" />
                              </TableCell>
                              <TableCell>
                                <Input value={fund.schemeCode || ''} onChange={(e) => handleSipChange(key, 'schemeCode', e.target.value)} className="w-full" placeholder="e.g., 120503" />
                              </TableCell>
                              <TableNumericCell>
                                <Input type="number" step="0.001" value={formatNumber(fund.units)} onChange={(e) => handleSipChange(key, 'units', parseFloat(e.target.value) || 0)} className="w-24 text-right" />
                              </TableNumericCell>
                              <TableNumericCell>
                                <Input type="number" step="0.01" value={formatNumber(fund.monthlyAmount)} onChange={(e) => handleSipChange(key, 'monthlyAmount', parseFloat(e.target.value) || 0)} className="w-28 text-right" />
                              </TableNumericCell>
                              <TableNumericCell>
                                <Input type="date" value={fund.startDate || ''} onChange={(e) => handleSipChange(key, 'startDate', e.target.value)} className="w-36" />
                              </TableNumericCell>
                              <TableNumericCell>
                                <Input type="number" step="0.01" value={formatNumber(fund.costBasis)} onChange={(e) => handleSipChange(key, 'costBasis', parseFloat(e.target.value) || 0)} className="w-28 text-right" />
                              </TableNumericCell>
                              <TableCell className="text-right">
                                <Button size="sm" variant="danger" onClick={() => removeSip(key)}>Remove</Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardBody>
            </Card>

            {/* ESOP */}
            <Card>
              <CardHeader>
                <CardTitle>ESOP</CardTitle>
              </CardHeader>
              <CardBody>
                <p className="text-sm text-(--color-muted-foreground)">
                  {(state.esopDetails.holdings ?? []).length} holding(s) · {formatCurrency(state.esop?.esop?.amount || 0, 0)} — managed on the 
                  <a href="/esop" className="text-(--color-primary) underline underline-offset-2">ESOP page</a>.
                </p>
              </CardBody>
            </Card>

            {/* Other Assets */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Other Assets — deposits, gold, schemes &amp; more</CardTitle>
                <Button variant="secondary" size="sm" onClick={addOtherHolding}><Plus className="h-4 w-4 mr-1" /> Add Holding</Button>
              </CardHeader>
              <CardBody>
                <p className="text-sm text-(--color-muted-foreground) mb-4">One list for everything outside mutual funds: FDs, EPF, bonds, RD, gold, gov schemes, retirement accounts and property. All included in net worth.</p>
                <div className="overflow-x-auto mb-6">
                  <Table>
                    <TableCaption>Other holdings (FD, EPF, Bonds, etc.)</TableCaption>
                    <TableHead>
                      <TableRow>
                        <TableHeaderCell>#</TableHeaderCell>
                        <TableHeaderCell>Name</TableHeaderCell>
                        <TableHeaderCell className="text-right">Amount</TableHeaderCell>
                        <TableHeaderCell className="text-right">Annual Return %</TableHeaderCell>
                        <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {otherHoldingKeys.map((key) => {
                        const holding = state.otherHoldings[key];
                        const idx = parseInt(key.replace('otherHolding', ''), 10);
                        const isCore = CORE_HOLDING_ROWS[idx as keyof typeof CORE_HOLDING_ROWS];
                        const isEditing = editingOtherHoldingIndices.has(idx);
                        return (
                          <TableRow key={key}>
                            <TableCell>{idx}</TableCell>
                            <TableCell>
                              {isEditing ? (
                                <Input value={holding.name || ''} onChange={(e) => handleOtherHoldingChange(key, 'name', e.target.value)} className="w-full" />
                              ) : (
                                <span>{holding.name || 'Not specified'}</span>
                              )}
                            </TableCell>
                            <TableNumericCell>
                              {isEditing ? (
                                <Input type="number" step="0.01" value={formatNumber(holding.amount)} onChange={(e) => handleOtherHoldingChange(key, 'amount', parseFloat(e.target.value) || 0)} className="w-28 text-right" />
                              ) : (
                                <span className="tabular-nums">{formatCurrency(holding.amount || 0, 0)}</span>
                              )}
                            </TableNumericCell>
                            <TableNumericCell>
                              {isEditing ? (
                                <Input type="number" step="0.01" value={formatNumber(holding.annualReturn)} onChange={(e) => handleOtherHoldingChange(key, 'annualReturn', parseFloat(e.target.value) || 0)} className="w-28 text-right" />
                              ) : (
                                <span className="tabular-nums">{holding.annualReturn || 0}%</span>
                              )}
                            </TableNumericCell>
                            <TableCell className="text-right">
                              {isEditing ? (
                                <Button size="sm" variant="primary" onClick={() => toggleEditOtherHolding(idx)}>Save</Button>
                              ) : (
                                <Button size="sm" variant="secondary" onClick={() => toggleEditOtherHolding(idx)}>Edit</Button>
                              )}
                              {!isCore && !isEditing && (
                                <Button size="sm" variant="danger" className="ml-1" onClick={() => removeOtherHolding(key)}>Delete</Button>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                <p className="text-xs text-(--color-muted-foreground) mb-4">FD detail lives in Other Holdings rows 51 (Fixed Deposits) — add bank/rate/dates there via the fields below. RD, gold, gov schemes, retirement accounts and real estate are tracked separately and included in net worth.</p>

                {/* Deposits/Gold */}
                <div className="mb-6">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="font-medium">Deposits, Gold &amp; Schemes</h4>
                    <Button variant="secondary" size="sm" onClick={addDepositGold}><Plus className="h-4 w-4 mr-1" /> Add Entry</Button>
                  </div>
                  {rdEntries.length === 0 ? (
                    <EmptyState reason="No entries yet." benefit="Add deposits, gold, gov schemes, retirement accounts or real estate." />
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableCaption>Deposits, gold, gov schemes, retirement accounts, real estate</TableCaption>
                        <TableHead>
                          <TableRow>
                            <TableHeaderCell>Type</TableHeaderCell>
                            <TableHeaderCell>Name / Bank</TableHeaderCell>
                            <TableHeaderCell className="text-right">Amount</TableHeaderCell>
                            <TableHeaderCell className="text-right">Rate %</TableHeaderCell>
                            <TableHeaderCell>Start Date</TableHeaderCell>
                            <TableHeaderCell>Maturity Date</TableHeaderCell>
                            <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {rdEntries.map(([key, deposit], index) => (
                            <TableRow key={key}>
                              <TableCell>
                                <Select value={(deposit as any).type || 'fd'} onValueChange={(v) => handleDepositGoldChange(index, 'type', v)}>
                                  <SelectItem value="fd">Fixed Deposit</SelectItem>
                                  <SelectItem value="rd">Recurring Deposit</SelectItem>
                                  <SelectItem value="gold">Gold</SelectItem>
                                  <SelectItem value="gov_scheme">Gov Scheme</SelectItem>
                                  <SelectItem value="retirement">Retirement Account</SelectItem>
                                  <SelectItem value="realty">Real Estate</SelectItem>
                                </Select>
                              </TableCell>
                              <TableCell>
                                <Input value={deposit.bank || ''} onChange={(e) => handleDepositGoldChange(index, 'bank', e.target.value)} placeholder="Bank / Scheme name" className="w-full" />
                              </TableCell>
                              <TableNumericCell>
                                <Input type="number" step="0.01" value={formatNumber(deposit.monthlyAmount)} onChange={(e) => handleDepositGoldChange(index, 'monthlyAmount', parseFloat(e.target.value) || 0)} className="w-28 text-right" />
                              </TableNumericCell>
                              <TableNumericCell>
                                <Input type="number" step="0.01" value={formatNumber(deposit.ratePercent)} onChange={(e) => handleDepositGoldChange(index, 'ratePercent', parseFloat(e.target.value) || 0)} className="w-20 text-right" />
                              </TableNumericCell>
                              <TableCell>
                                <Input type="date" value={deposit.startDate || ''} onChange={(e) => handleDepositGoldChange(index, 'startDate', e.target.value)} className="w-36" />
                              </TableCell>
                              <TableCell>
                                <Input type="date" value={deposit.maturityDate || ''} onChange={(e) => handleDepositGoldChange(index, 'maturityDate', e.target.value)} className="w-36" />
                              </TableCell>
                              <TableCell className="text-right">
                                <Button size="sm" variant="danger" onClick={() => removeDepositGold(index)}>Remove</Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>

                {/* Budgets */}
                <div className="mb-6">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="font-medium">Budget Categories</h4>
                    <Button variant="secondary" size="sm" onClick={addBudget}><Plus className="h-4 w-4 mr-1" /> Add Category</Button>
                  </div>
                  {budgetEntries.length === 0 ? (
                    <EmptyState reason="No budget categories yet." benefit="Add monthly budget limits by category." />
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableCaption>Monthly budget limits by category</TableCaption>
                        <TableHead>
                          <TableRow>
                            <TableHeaderCell>Category</TableHeaderCell>
                            <TableHeaderCell className="text-right">Monthly Limit</TableHeaderCell>
                            <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {budgetEntries.map(([key, budget], index) => (
                            <TableRow key={key}>
                              <TableCell>
                                <Input value={key} onChange={(e) => handleBudgetChange(index, 'category', e.target.value)} className="w-full" />
                              </TableCell>
                              <TableNumericCell>
                                <Input type="number" step="0.01" value={formatNumber(budget)} onChange={(e) => handleBudgetChange(index, 'monthlyLimit', parseFloat(e.target.value) || 0)} className="w-28 text-right" />
                              </TableNumericCell>
                              <TableCell className="text-right">
                                <Button size="sm" variant="danger" onClick={() => removeBudget(index)}>Remove</Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>

                {/* Expense Categories */}
                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor="expense-categories-input">Extra expense categories (comma-separated)</FieldLabel>
                  <Input id="expense-categories-input" placeholder="e.g. Health, Education" value={(state.expenseCategories ?? []).join(', ')} onChange={(e) => handleExpenseCategoriesChange(e.target.value)} />
                </div>
              </CardBody>
            </Card>

            {/* Liabilities */}
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Liabilities</CardTitle>
                <Button variant="secondary" size="sm" onClick={addLiability}><Plus className="h-4 w-4 mr-1" /> Add Liability</Button>
              </CardHeader>
              <CardBody>
                <p className="text-sm text-(--color-muted-foreground) mb-4">Optional INR liabilities. Used to calculate net worth.</p>
                {liabilityKeys.length === 0 ? (
                  <EmptyState reason="Nothing recorded yet" benefit="Add loans, credit card dues or other liabilities to calculate net worth accurately." />
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableCaption>Liabilities with interest and EMI</TableCaption>
                      <TableHead>
                        <TableRow>
                          <TableHeaderCell>Name</TableHeaderCell>
                          <TableHeaderCell className="text-right">Amount</TableHeaderCell>
                          <TableHeaderCell className="text-right">Interest %</TableHeaderCell>
                          <TableHeaderCell className="text-right">EMI</TableHeaderCell>
                          <TableHeaderCell className="text-right">Tenure (mo)</TableHeaderCell>
                          <TableHeaderCell>Start Date</TableHeaderCell>
                          <TableHeaderCell className="text-right">Actions</TableHeaderCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {liabilityKeys.map((key) => {
                          const liability = state.liabilities[key];
                          const idx = parseInt(key.replace('liability', ''), 10);
                          const isEditing = editingLiabilityIndices.has(idx);
                          return (
                            <TableRow key={key}>
                              <TableCell>
                                {isEditing ? (
                                  <Input id={`liability-name-${idx}`} value={liability.name || ''} onChange={(e) => handleLiabilityChange(key, 'name', e.target.value)} className="w-full" />
                                ) : (
                                  <span>{liability.name || 'Not specified'}</span>
                                )}
                              </TableCell>
                              <TableNumericCell>
                                {isEditing ? (
                                  <Input id={`liability-amount-${idx}`} type="number" step="0.01" value={formatNumber(liability.amount)} onChange={(e) => handleLiabilityChange(key, 'amount', parseFloat(e.target.value) || 0)} className="w-28 text-right" />
                                ) : (
                                  <span className="tabular-nums">{formatCurrency(liability.amount || 0, 0)}</span>
                                )}
                              </TableNumericCell>
                              <TableNumericCell>
                                {isEditing ? (
                                  <Input type="number" step="0.01" value={formatNumber(liability.annualRatePercent)} onChange={(e) => handleLiabilityChange(key, 'annualRatePercent', parseFloat(e.target.value) || 0)} className="w-20 text-right" />
                                ) : (
                                  <span className="tabular-nums">{liability.annualRatePercent || 0}%</span>
                                )}
                              </TableNumericCell>
                              <TableNumericCell>
                                {isEditing ? (
                                  <Input type="number" step="0.01" value={formatNumber(liability.emiAmount)} onChange={(e) => handleLiabilityChange(key, 'emiAmount', parseFloat(e.target.value) || 0)} className="w-24 text-right" />
                                ) : (
                                  <span className="tabular-nums">{formatCurrency(liability.emiAmount || 0, 0)}</span>
                                )}
                              </TableNumericCell>
                              <TableNumericCell>
                                {isEditing ? (
                                  <Input type="number" value={formatNumber(liability.tenureMonths)} onChange={(e) => handleLiabilityChange(key, 'tenureMonths', parseInt(e.target.value, 10) || 0)} className="w-24 text-right" />
                                ) : (
                                  <span className="tabular-nums">{liability.tenureMonths || 0}</span>
                                )}
                              </TableNumericCell>
                              <TableCell>
                                {isEditing ? (
                                  <Input type="date" value={liability.startDate || ''} onChange={(e) => handleLiabilityChange(key, 'startDate', e.target.value)} className="w-36" />
                                ) : (
                                  <span>{liability.startDate || 'Not specified'}</span>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                {isEditing ? (
                                  <Button size="sm" variant="primary" aria-label="Save liability" onClick={() => toggleEditLiability(idx)}>Save</Button>
                                ) : (
                                  <Button size="sm" variant="secondary" aria-label="Edit liability" onClick={() => toggleEditLiability(idx)}>Edit</Button>
                                )}
                                <Button size="sm" variant="danger" className="ml-1" aria-label="Delete liability" onClick={() => removeLiability(key)}>Delete</Button>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardBody>
            </Card>

            {/* Insurance */}
            <Card>
              <CardHeader>
                <CardTitle>Insurance</CardTitle>
              </CardHeader>
              <CardBody>
                <p className="text-sm text-(--color-muted-foreground)">
                  Term cover {formatCurrency(state.insurance?.termLife?.currentCover || 0, 0)} · Health cover {formatCurrency(state.insurance?.health?.currentCover || 0, 0)} — managed on the 
                  <a href="/insurance" className="text-(--color-primary) underline underline-offset-2">Insurance page</a>.
                </p>
              </CardBody>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="data">
          <Card>
            <CardHeader>
              <CardTitle>Data Management</CardTitle>
            </CardHeader>
            <CardBody className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={handleExportBackup}>
                  <Download className="h-4 w-4 mr-1" /> Download Backup
                </Button>
                <Button variant="secondary" onClick={() => document.getElementById('backup-input')?.click()}>
                  <Upload className="h-4 w-4 mr-1" /> Restore Backup
                </Button>
                <Button variant="secondary" onClick={handleExportCsv}>
                  <FileXls className="h-4 w-4 mr-1" /> Export CSV
                </Button>
                <Button variant="secondary" onClick={handleExportAi}>
                  <Database className="h-4 w-4 mr-1" /> Export Profile for AI
                </Button>
                <Button variant="secondary" onClick={() => document.getElementById('csv-input')?.click()}>
                  <FileXls className="h-4 w-4 mr-1" /> Import CSV
                </Button>
                <Button variant="secondary" onClick={handleUndo}>
                  <ArrowLeft className="h-4 w-4 mr-1" /> Undo Last Change
                </Button>
                <Button variant="danger" onClick={handleDeleteCloud}>
                  <Trash className="h-4 w-4 mr-1" /> Delete Cloud Data
                </Button>
                <Button variant="primary" onClick={handleSaveCloud}>
                  <Cloud className="h-4 w-4 mr-1" /> Save to Firestore
                </Button>
                {saveCloudHint && <span className="text-sm text-(--color-muted-foreground) self-center">Log in to sync to Firestore</span>}
              </div>

              {backupReminder && (
                <Alert type="warning" description={backupReminder} />
              )}

              <p className="text-sm text-(--color-muted-foreground) pt-2 border-t border-(--color-border)">
                <strong>Privacy:</strong> your portfolio is stored in this browser unless you sign in and choose cloud sync. The Assistant sends a sanitized summary of your data to the FIRE OS assistant service; exact figures are sent only if you turn on "Send exact figures". JSON backups and CSV exports download locally and include financial details; store them securely.
              </p>

              <p className="text-sm text-(--color-muted-foreground)">
                Profile completeness: <strong>{completeness}%</strong>
              </p>

              {/* Hidden file inputs */}
              <input type="file" id="pdf-input" accept=".pdf" style={{ display: 'none' }} onChange={handlePdfFileSelect} />
              <input type="file" id="backup-input" accept=".json,application/json" style={{ display: 'none' }} onChange={handleBackupFileSelect} />
              <input type="file" id="csv-input" accept=".csv,text/csv" style={{ display: 'none' }} onChange={handleCsvFileSelect} />
            </CardBody>
          </Card>
        </TabsContent>
      </Tabs>

      {/* PDF Import Modal */}
      <Dialog open={showPdfModal} onOpenChange={setShowPdfModal} title="Confirm CAS Import">
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="pdf-dialog-title">
          <div className="modal-content">
            <h3 id="pdf-dialog-title">Confirm CAS Import</h3>
            {casPasswordError && <p className="text-sm text-(--color-destructive) mb-2">{casPasswordError}</p>}
            {casPasswordError && (
              <div className="flex flex-col gap-1 mb-4">
                <FieldLabel htmlFor="cas-password">PDF Password</FieldLabel>
                <Input id="cas-password" type="password" value={casPassword} onChange={(e) => setCasPassword(e.target.value)} placeholder="Enter PDF password" />
              </div>
            )}
            {pdfPreview && (
              <div id="pdf-preview" className="mb-4 max-h-60 overflow-auto text-sm">
                <pre>{JSON.stringify(pdfPreview, null, 2)}</pre>
              </div>
            )}
            <div className="modal-actions flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setShowPdfModal(false)}>Cancel</Button>
              <Button variant="primary" onClick={confirmPdfImport} disabled={!pdfPreview || !!casPasswordError}>Confirm Import</Button>
            </div>
          </div>
        </div>
      </Dialog>

      {/* Backup Restore Modal */}
      <Dialog open={showBackupModal} onOpenChange={setShowBackupModal} title="Preview Portfolio Restore">
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="backup-dialog-title">
          <div className="modal-content">
            <h3 id="backup-dialog-title">Preview Portfolio Restore</h3>
            {backupPreview && (
              <>
                <p id="backup-validation-summary" role="status" className="mb-2">{backupPreview.data ? 'Backup file looks valid.' : 'Backup has issues: ' + backupPreview.issues.join('; ')}</p>
                <pre id="backup-preview" className="mb-4 max-h-60 overflow-auto text-sm">{backupPreview.data ? JSON.stringify(backupPreview.data, null, 2) : ''}</pre>
              </>
            )}
            <div className="modal-actions flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setShowBackupModal(false)}>Cancel</Button>
              <Button variant="primary" onClick={confirmBackupRestore} disabled={!backupPreview?.data}>Replace Portfolio</Button>
            </div>
          </div>
        </div>
      </Dialog>

      {/* CSV Import Modal */}
      <Dialog open={showCsvModal} onOpenChange={setShowCsvModal} title="Preview CSV Import">
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="csv-dialog-title">
          <div className="modal-content">
            <h3 id="csv-dialog-title">Preview CSV Import</h3>
            {csvPreview && (
              <>
                <p id="csv-validation-summary" role="status" className="mb-2">
                  <strong>{csvPreview.validRows}</strong> valid rows · <strong>{csvPreview.issues.filter(i => i.message.includes('duplicate')).length}</strong> duplicates · <strong>{csvPreview.issues.filter(i => !i.message.includes('duplicate')).length}</strong> errors
                </p>
                {csvPreview.issues.length > 0 && (
                  <pre id="csv-issues" className="mb-4 max-h-40 overflow-auto text-xs whitespace-pre-wrap">{csvPreview.issues.map(i => i.message).join('\n')}</pre>
                )}
                <fieldset className="mb-4 p-3 rounded-md border border-(--color-border)">
                  <legend className="px-1 text-sm text-(--color-muted-foreground)">How to apply</legend>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="csv-import-mode" value="merge" checked={csvImportMode === 'merge'} onChange={() => setCsvImportMode('merge')} />
                    <span>Merge — replace only the sections present in the file; keep everything else</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name="csv-import-mode" value="replace" checked={csvImportMode === 'replace'} onChange={() => setCsvImportMode('replace')} />
                    <span>Replace — full replacement; sections missing from the file reset to defaults</span>
                  </label>
                </fieldset>
              </>
            )}
            <div className="modal-actions flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setShowCsvModal(false)}>Cancel</Button>
              <Button variant="primary" onClick={confirmCsvImport} disabled={!csvPreview || csvPreview.issues.length > 0}>Apply Import</Button>
            </div>
          </div>
        </div>
      </Dialog>

      {/* Import Summary Modal */}
      <Dialog open={showImportSummaryModal} onOpenChange={setShowImportSummaryModal} title="What changed">
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="import-summary-title">
          <div className="modal-content">
            <h3 id="import-summary-title">What changed</h3>
            <p id="import-summary-body" role="status" className="mb-4 whitespace-pre-line max-h-60 overflow-auto">{importSummary}</p>
            <div className="modal-actions flex justify-end gap-2">
              <Button variant="primary" onClick={() => setShowImportSummaryModal(false)}>Done</Button>
            </div>
          </div>
        </div>
      </Dialog>
    </div>
  );
}