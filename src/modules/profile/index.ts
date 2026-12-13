/**
 * Profile Module
 * Manages user portfolio data, holdings forms, CAS PDF import, and Firestore sync
 */

import { formatCurrency } from '../../lib/formatters';
import { createFeatureContext, type FeatureContext } from '../../core/feature-context';
import { extractCASItems, parseCASItems, CasPasswordRequiredError, CASParseResult } from './pdf-parser';
import {
  MF_CENTRAL_URL, MF_CENTRAL_STEPS, appendCasImport, buildCasImportRecord, detectCasKind,
  mergeCasTransactions, parseDetailedTransactions, reconcileCas, sha256Hex, summaryCasToLedgerTransactions, toLedgerTransactions,
  validateCasFile,
} from './cas-refresh';
import { validateFormInput, handleError, ValidationRules } from '../../lib/error-handler';
import { calculateAgeFromDateOfBirth, resolveAssumptions } from '../../types/portfolio';
import { undoLastSavedPortfolioChange } from '../../lib/storage';
import { profileCompletenessPercent as calculateProfileCompleteness } from '../../lib/completeness';
import { buildPortfolioCsv } from '../../lib/portfolioCsv';
import type { EsopHolding } from '../../types/state';
import { parsePortfolioBackup, restorePortfolioBackup } from './backup-import';
import { applyPortfolioCsvImport, parsePortfolioCsv, type CsvImportMode, type CsvImportPreview } from './csv-import';
import { buildImportSummary, captureStateSnapshot, showImportSummary } from './import-summary';
import { planCasImport } from './cas-import';
import { buildAiProfileExport } from '../../lib/assistant/ai-export';
import { valueGold } from '../gold/gold-engine';
import { realtyCagr } from '../gold/gold-engine';
import { searchSchemes } from '../api/mfapi';
import { transactionDedupKey } from '../../lib/transaction-ledger';
import './styles.css';

const DEBOUNCE_MS = 500;
const CORE_HOLDING_ROWS = {
  51: { name: 'Fixed Deposits', stateKey: 'fd' },
  52: { name: 'EPF', stateKey: 'epf' },
  53: { name: 'Bonds', stateKey: 'bonds' },
} as const;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let activeContext = createFeatureContext();
let D = activeContext.state;
let esopValueRequest: Promise<void> | null = null;
const editingEsopIndices = new Set<number>();
const editingOtherHoldingIndices = new Set<number>();
const editingLiabilityIndices = new Set<number>();

/**
 * Initialize profile module
 */
export function initProfileModule(containerId: string, context: FeatureContext = activeContext) {
  activeContext = context;
  D = context.state;
  const container = document.getElementById(containerId);
  if (!container) return;
  renderProfile(container, context);
}

/**
 * Render profile form
 */
export function renderProfile(container: HTMLElement, context: FeatureContext = activeContext) {
  activeContext = context;
  D = context.state;
  ensureCoreHoldingRows();
  container.innerHTML = `
    <div class="profile-container">
      <h2>Portfolio Profile</h2>

      <div class="profile-section">
        <h3>Personal Info</h3>
        <form id="profile-form" class="profile-form">
          <div class="form-group">
            <label for="name">Name</label>
            <input type="text" id="name" placeholder="Your name" value="${D.profile.name || ''}">
          </div>
          <div class="form-group">
            <label for="date-of-birth">Date of Birth</label>
            <input type="date" id="date-of-birth" value="${D.profile.dateOfBirth || ''}" max="${new Date().toISOString().slice(0, 10)}">
          </div>
          <div class="form-group">
            <label for="expenses">Monthly Expenses (â‚¹)</label>
            <input type="number" id="expenses" placeholder="Monthly expenses" value="${D.profile.annualExpenses || ''}">
            <p class="form-hint">Your average monthly household spend. Annual figures in Plan, Dashboard and Calculators are this value Ã— 12.</p>
          </div>
          <div class="form-group">
            <label for="fi-target">FI Target (â‚¹)</label>
            <input type="number" id="fi-target" placeholder="e.g., 30000000 (â‚¹3Cr)" value="${D.profile.fiTarget || ''}">
          </div>
          <div class="form-group">
            <label for="monthly-income">Monthly Income (â‚¹)</label>
            <input type="number" id="monthly-income" placeholder="Monthly income" value="${D.profile.monthlyIncome || ''}">
          </div>
          <div class="form-group">
            <label for="tax-slab-rate">Income Tax Slab (%)</label>
            <input type="number" id="tax-slab-rate" min="0" max="100" step="0.1" value="${D.profile.taxSlabRate ?? 30}">
          </div>
          <div class="form-group">
            <label for="assumption-return">Expected Return (% p.a.)</label>
            <input type="number" id="assumption-return" min="-50" max="100" step="0.5" value="${Math.round(resolveAssumptions(D.profile).expectedReturn * 1000) / 10}">
          </div>
          <div class="form-group">
            <label for="assumption-inflation">Inflation (% p.a.)</label>
            <input type="number" id="assumption-inflation" min="-50" max="100" step="0.5" value="${Math.round(resolveAssumptions(D.profile).inflation * 1000) / 10}">
          </div>
          <div class="form-group">
            <label for="assumption-withdrawal">Withdrawal Rate (% p.a.)</label>
            <input type="number" id="assumption-withdrawal" min="0.1" max="100" step="0.5" value="${Math.round(resolveAssumptions(D.profile).withdrawalRate * 1000) / 10}">
          </div>
          <div class="form-group">
            <label for="notifications-enabled"><input type="checkbox" id="notifications-enabled" ${D.profile.notificationsEnabled ? 'checked' : ''}> Browser notifications for overdue reminders &amp; stale prices</label>
            <p class="form-hint">Shows while FIRE OS is open in this browser. Email/push delivery is not available.</p>
          </div>
          <div class="form-group">
            <label for="assumption-stepup">SIP Step-up (% p.a.)</label>
            <input type="number" id="assumption-stepup" min="-50" max="100" step="0.5" value="${Math.round(resolveAssumptions(D.profile).sipStepUp * 1000) / 10}">
            <p class="form-hint">One set of assumptions for every projection (Dashboard, Plan, Calculators, Assistant).</p>
          </div>
        </form>
      </div>

      <div class="profile-section">
        <h3>Demat Holdings</h3>
        <div id="demat-list" class="demat-list">
          ${renderDematHoldings()}
        </div>
      </div>

      <div class="profile-section">
        <h3>Mutual Funds & SIPs</h3>
        <form id="sip-form" class="sip-form">
          ${renderSIPFields()}
        </form>
        <button id="add-sip-btn" class="btn-secondary">+ Add SIP</button>
      </div>

      <div class="profile-section">
        <h3>ESOP</h3>
        <p class="form-hint">${(D.esopDetails.holdings ?? []).length} holding(s) Â· ${formatCurrency(D.esop?.esop?.amount || 0, 0)} â€” managed on the <a href="/esop">ESOP page</a>.</p>
      </div>

      <div class="profile-section">
        <h3>Other Assets — deposits, gold, schemes &amp; more</h3>
        <p class="form-hint">One list for everything outside mutual funds: FDs, EPF, bonds, RD, gold, gov schemes, retirement accounts and property. All included in net worth.</p>
        <div id="other-holdings-list" class="other-holdings-list">
          ${renderOtherHoldingsFields()}
        </div>
        <button id="add-other-holding-btn" class="btn-secondary" type="button">+ Add Holding</button>
        <p class="form-hint">FD detail lives in Other Holdings rows 51 (Fixed Deposits) â€” add bank/rate/dates there via the fields below. RD, gold, gov schemes, retirement accounts and real estate are tracked separately and included in net worth.</p>
        <div id="deposits-gold-list">${renderDepositsGoldFields()}</div>
        <button id="add-deposit-gold-btn" class="btn-secondary" type="button">+ Add entry</button>
        <div id="budget-list" style="margin-top:1rem;">${renderBudgetFields()}</div>
        <button id="add-budget-btn" class="btn-secondary" type="button">+ Add budget category</button>
        <div class="form-group" style="margin-top:1rem;">
          <label for="expense-categories-input">Extra expense categories (comma-separated)</label>
          <input type="text" id="expense-categories-input" placeholder="e.g. Health, Education" value="${escapeHtml((D.expenseCategories ?? []).join(', '))}">
        </div>
      </div>

<div class="profile-section">
        <h3>Liabilities</h3>
        <p class="form-hint">Optional INR liabilities. Used to calculate net worth.</p>
        <div id="liabilities-list" class="liabilities-form">${renderLiabilityFields()}</div>
        <button id="add-liability-btn" class="btn-secondary" type="button">+ Add Liability</button>
      </div>
      <div class="profile-section">
        <h3>Insurance</h3>
        <p class="form-hint">Term cover ${formatCurrency(D.insurance?.termLife?.currentCover || 0, 0)} · Health cover ${formatCurrency(D.insurance?.health?.currentCover || 0, 0)} — managed on the <a href="/insurance">Insurance page</a>.</p>
      </div>
        <h3>Data Management</h3>
        <div class="data-actions" style="display: flex; gap: 1rem; align-items: center; margin-top: 0.5rem;">
          <button id="import-pdf-btn" class="btn-primary"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:6px"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>Import CAS PDF</button>
          <a id="mf-central-refresh-btn" class="btn-primary" href="${MF_CENTRAL_URL}" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:6px"><path d="M7 17 17 7M8 7h9v9" stroke-linecap="round" stroke-linejoin="round"/></svg>Refresh via MF Central</a>
          <button id="export-backup-btn" class="btn-secondary">Download Backup</button>
          <button id="import-backup-btn" class="btn-secondary" type="button">Restore Backup</button>
          <button id="export-csv-btn" class="btn-secondary" type="button">Export CSV</button>
          <button id="export-ai-btn" class="btn-secondary" type="button">Export Profile for AI</button>
          <button id="import-csv-btn" class="btn-secondary" type="button">Import CSV</button>
          <button id="undo-change-btn" class="btn-secondary" type="button">Undo Last Change</button>
          <button id="delete-cloud-btn" class="btn-danger" type="button">Delete Cloud Data</button>
          <button id="save-cloud-btn" class="btn-primary"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:6px"><path d="M17.5 19a4.5 4.5 0 0 0 .42-8.98 6 6 0 0 0-11.7 1.62A4 4 0 0 0 7 19z"/></svg>Save to Firestore</button>
          <span class="save-cloud-hint" style="display: none; color: var(--text-secondary); font-size: 0.875rem;">Log in to sync to Firestore</span>
        </div>
        <p id="backup-reminder" class="form-hint"></p>
        <div id="mf-central-guidance" class="form-hint">
          <p><strong>Refresh holdings:</strong> ${MF_CENTRAL_STEPS.join(' ')} Sign in only on MF Central â€” never enter MF Central credentials or OTPs here. The PDF is parsed in this browser and never uploaded.</p>
          <p id="cas-last-import">${D.casImports?.[0] ? `Last CAS import: statement as on ${D.casImports[0].asOnDate} (${D.casImports[0].kind}), imported ${new Date(D.casImports[0].importedAt).toLocaleString()} â€” ${D.casImports[0].holdingCount} holdings.` : 'No CAS import yet.'}</p>
          ${D.casImports?.length ? `<p>Import history: ${D.casImports.slice(0, 5).map((r) => `${r.asOnDate || 'unknown date'} (${r.kind}, ${r.added} added/${r.updated} updated)`).join('; ')}</p>` : ''}
        </div>
        <p class="privacy-notice"><strong>Privacy:</strong> your portfolio is stored in this browser unless you sign in and choose cloud sync. The Assistant sends a sanitized summary of your data to the FIRE OS assistant service; exact figures are sent only if you turn on "Send exact figures". JSON backups and CSV exports download locally and include financial details; store them securely.</p>
        <p class="completeness-status">Profile completeness: ${calculateProfileCompleteness(D)}%</p>
        <input type="file" id="pdf-input" accept=".pdf" style="display: none;">
        <input type="file" id="backup-input" accept=".json,application/json" style="display: none;">
        <input type="file" id="csv-input" accept=".csv,text/csv" style="display: none;">
      </div>

      <div id="backup-confirmation" style="display: none;" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="backup-dialog-title">
        <div class="modal-content">
          <h3 id="backup-dialog-title">Preview Portfolio Restore</h3>
          <p id="backup-validation-summary" role="status"></p>
          <pre id="backup-preview" style="max-height: 20rem; overflow: auto;"></pre>
          <div class="modal-actions">
            <button id="backup-confirm-btn" class="btn-primary" type="button">Replace Portfolio</button>
            <button id="backup-cancel-btn" class="btn-secondary" type="button">Cancel</button>
          </div>
        </div>
      </div>

      <div id="pdf-confirmation" style="display: none;" class="modal-overlay">
        <div class="modal-content">
          <h3>Confirm CAS Import</h3>
          <div id="pdf-preview"></div>
          <div class="modal-actions">
            <button id="pdf-confirm-btn" class="btn-primary">Confirm Import</button>
            <button id="pdf-cancel-btn" class="btn-secondary">Cancel</button>
          </div>
        </div>
      </div>

      <div id="csv-confirmation" style="display: none;" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="csv-dialog-title">
        <div class="modal-content">
          <h3 id="csv-dialog-title">Preview CSV Import</h3>
          <p id="csv-validation-summary" role="status"></p>
          <pre id="csv-issues" style="max-height: 12rem; overflow: auto; white-space: pre-wrap; font-size: 0.8rem;"></pre>
          <fieldset style="border: 1px solid var(--border-primary); border-radius: 8px; padding: 0.75rem; margin-top: 0.75rem;">
            <legend style="padding: 0 0.35rem; color: var(--text-secondary);">How to apply</legend>
            <label style="display: block; margin: 0.35rem 0; cursor: pointer;">
              <input type="radio" name="csv-import-mode" value="merge"> Merge â€” replace only the sections present in the file; keep everything else
            </label>
            <label style="display: block; margin: 0.35rem 0; cursor: pointer;">
              <input type="radio" name="csv-import-mode" value="replace"> Replace â€” full replacement; sections missing from the file reset to defaults
            </label>
          </fieldset>
          <div class="modal-actions">
            <button id="csv-confirm-btn" class="btn-primary" type="button" disabled>Apply Import</button>
            <button id="csv-cancel-btn" class="btn-secondary" type="button">Cancel</button>
          </div>
        </div>
      </div>

      <div id="import-summary" style="display: none;" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="import-summary-title">
        <div class="modal-content">
          <h3 id="import-summary-title">What changed</h3>
          <p id="import-summary-body" role="status" style="white-space: pre-line; max-height: 16rem; overflow: auto;"></p>
          <div class="modal-actions">
            <button id="import-summary-close-btn" class="btn-primary" type="button">Done</button>
          </div>
        </div>
      </div>
    </div>
  `;

  attachProfileHandlers(context);
  refreshEsopProfileValue(context);
}

async function refreshEsopProfileValue(context: FeatureContext): Promise<void> {
  const valueElements = Array.from(document.querySelectorAll<HTMLElement>('.esop-value'));
  if (valueElements.length === 0) return;
  if (!esopValueRequest) {
    esopValueRequest = (async () => {
      const holdings = D.esopDetails.holdings || [];
      const valuations = await context.ports.marketData.fetchEsopValuations(holdings);
      const validValuations = valuations.filter((valuation) => valuation.value !== null);
      valuations.forEach(({ value }, index) => {
        const element = valueElements[index];
        if (element) element.textContent = value === null ? 'Unavailable' : formatCurrency(value);
      });
      if (validValuations.length > 0) {
        const amount = validValuations.reduce((total, valuation) => total + valuation.value!, 0);
        D.esop.esop = { amount, currency: 'INR' };
      }
    })().catch(() => {
      valueElements.forEach((element) => { element.textContent = 'Unavailable'; });
    }).finally(() => {
      esopValueRequest = null;
    });
  }
  await esopValueRequest;
}

/**
 * Render SIP form fields
 */
function renderSIPFields(): string {
  const existingIndices = Object.keys(D.sip)
    .map(k => parseInt(k.replace('sip', '')))
    .filter(n => !isNaN(n));
  
  // If no SIPs, provide at least one empty slot
  if (existingIndices.length === 0) {
    existingIndices.push(1);
  }

  // Sort indices to display them in order
  existingIndices.sort((a, b) => a - b);

  let html = `
    <div class="sip-table-wrapper" style="overflow-x: auto; margin-bottom: 1rem; -webkit-overflow-scrolling: touch;">
      <table class="sip-table" style="width: 100%; border-collapse: collapse; text-align: left; background: var(--card-bg); border-radius: 8px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.1); table-layout: fixed;">
        <thead style="background: var(--bg-tertiary); border-bottom: 2px solid var(--border-primary);">
          <tr>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary); min-width: 0;">Fund Name</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Scheme Code</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Units</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Monthly (â‚¹)</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Start Date</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Invested (â‚¹)</th>
          </tr>
        </thead>
        <tbody>
  `;

  for (const i of existingIndices) {
    const sip = D.sip[`sip${i}`];
    html += `
          <tr style="border-bottom: 1px solid var(--border-primary); transition: background-color 0.2s;">
            <td style="padding: 8px 16px;">
              <input type="text" class="sip-name" data-index="${i}" list="sip-schemes-${i}" placeholder="Fund name" value="${sip?.name || ''}" style="width: 100%; flex: 1; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
              <datalist id="sip-schemes-${i}"></datalist>
            </td>
            <td style="padding: 8px 16px;">
              <input type="text" class="sip-code" data-index="${i}" placeholder="Code" value="${sip?.schemeCode || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
            <td style="padding: 8px 16px;">
              <input type="number" class="sip-units" data-index="${i}" placeholder="Units" value="${sip?.units || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
            <td style="padding: 8px 16px;">
              <input type="number" class="sip-amount" data-index="${i}" placeholder="â‚¹0" value="${sip?.monthlyAmount || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
            <td style="padding: 8px 16px;">
              <input type="text" class="sip-start" data-index="${i}" placeholder="YYYY-MM" value="${sip?.startDate || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
            <td style="padding: 8px 16px;">
              <input type="number" class="sip-cost-basis" data-index="${i}" placeholder="Optional" value="${sip?.costBasis || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
          </tr>
    `;
  }
  
  html += `
        </tbody>
      </table>
    </div>
  `;
  return html;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[character] || character));
}

function ensureCoreHoldingRows(): void {
  if (!D.otherHoldings || typeof D.otherHoldings !== 'object') D.otherHoldings = {};
  delete D.otherHoldings.otherHolding54;
  for (const [index, config] of Object.entries(CORE_HOLDING_ROWS)) {
    const key = `otherHolding${index}`;
    if (D.otherHoldings[key]) continue;
    const source = D[config.stateKey][config.stateKey];
    const amount = source?.amount || 0;
    if (amount > 0) D.otherHoldings[key] = { name: config.name, amount, annualReturn: 0 };
  }
}

function renderOtherHoldingsFields(): string {
  const otherHoldings = D.otherHoldings || {};
  const indices = Object.keys(otherHoldings)
    .map((key) => Number(key.replace('otherHolding', '')))
    .filter((index) => Number.isInteger(index) && index > 0)
    .sort((a, b) => a - b);

  if (indices.length === 0) indices.push(1);

  return `
    <div class="sip-table-wrapper" style="overflow-x: auto; margin-bottom: 1rem;">
      <table class="sip-table" style="width: 100%; border-collapse: collapse; text-align: left; background: var(--card-bg); border-radius: 8px; overflow: hidden; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
        <thead style="background: var(--bg-tertiary); border-bottom: 2px solid var(--border-primary);">
          <tr>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary); min-width: 220px;">Holding Name</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Amount (â‚¹)</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Annual Return (%)</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${indices.map((index) => {
            const holding = otherHoldings[`otherHolding${index}`];
            return `
              <tr style="border-bottom: 1px solid var(--border-primary);">
                <td style="padding: 8px 16px;">
                  <input type="text" class="other-holding-name profile-editable-field ${editingOtherHoldingIndices.has(index) ? 'is-editing' : 'is-readonly'}" data-index="${index}" placeholder="e.g. Gold, Crypto" value="${escapeHtml(holding?.name || '')}" ${editingOtherHoldingIndices.has(index) ? '' : 'readonly'} style="width: 100%; min-width: 200px; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
                </td>
                <td style="padding: 8px 16px;">
                  <input type="number" class="other-holding-amount profile-editable-field ${editingOtherHoldingIndices.has(index) ? 'is-editing' : 'is-readonly'}" data-index="${index}" min="0" step="0.01" placeholder="â‚¹0" value="${holding?.amount || ''}" ${editingOtherHoldingIndices.has(index) ? '' : 'readonly'} style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
                </td>
                <td style="padding: 8px 16px;">
                  <input type="number" class="other-holding-return profile-editable-field ${editingOtherHoldingIndices.has(index) ? 'is-editing' : 'is-readonly'}" data-index="${index}" min="0" max="100" step="0.1" placeholder="0" value="${holding?.annualReturn ?? ''}" ${editingOtherHoldingIndices.has(index) ? '' : 'readonly'} style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
                </td>
                <td style="padding: 8px 16px;">
                  <button type="button" class="btn-secondary edit-other-holding-btn" data-index="${index}" aria-label="${editingOtherHoldingIndices.has(index) ? 'Save' : 'Modify'} ${escapeHtml(holding?.name || 'holding')}" title="${editingOtherHoldingIndices.has(index) ? 'Save changes' : 'Modify holding'}">${editingOtherHoldingIndices.has(index) ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 6 9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" stroke-linejoin="round"/></svg>'}</button>
                  <button type="button" class="btn-secondary delete-other-holding-btn" data-index="${index}" aria-label="Delete ${escapeHtml(holding?.name || 'holding')}" title="Delete holding"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" stroke-linecap="round"/></svg></button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function showToastSafe(message: string): void {
  try { activeContext.ports.ui.showToast(message, 3000, 'success'); } catch { /* toast unavailable pre-mount */ }
}

function renderDepositsGoldFields(): string {
  const rows: string[] = [];
  const goldValue = valueGold(D.gold ?? { sgb: [], physical: [] }, null);
  rows.push(`<p class="form-hint">Gold at purchase cost: ${formatCurrency(goldValue.totalValue)} (${goldValue.pureGrams.toFixed(1)}g pure). Live spot pricing appears on Dashboard when the Worker gold feed is reachable.</p>`);
  for (const [key, rd] of Object.entries(D.rd ?? {})) {
    rows.push(`<div class="form-group"><label>RD â€” ${escapeHtml(rd.bank || key)}</label><input type="text" class="rd-bank" data-key="${escapeHtml(key)}" value="${escapeHtml(rd.bank)}" placeholder="Bank"><input type="number" class="rd-monthly" data-key="${escapeHtml(key)}" min="0" value="${rd.monthlyAmount}" placeholder="Monthly â‚¹"><input type="number" class="rd-rate" data-key="${escapeHtml(key)}" min="0" max="100" step="0.1" value="${rd.ratePercent}" placeholder="Rate %"><input type="date" class="rd-start" data-key="${escapeHtml(key)}" value="${rd.startDate}"><input type="date" class="rd-maturity" data-key="${escapeHtml(key)}" value="${rd.maturityDate}"></div>`);
  }
  for (const [i, sgb] of (D.gold?.sgb ?? []).entries()) {
    rows.push(`<div class="form-group"><label>SGB ${i + 1} â€” ${escapeHtml(sgb.tranche)}</label><input type="text" class="sgb-tranche" data-index="${i}" value="${escapeHtml(sgb.tranche)}" placeholder="Tranche"><input type="number" class="sgb-grams" data-index="${i}" min="0" step="0.001" value="${sgb.grams}" placeholder="Grams"><input type="number" class="sgb-price" data-index="${i}" min="0" value="${sgb.purchasePricePerGram}" placeholder="Buy â‚¹/g"><input type="date" class="sgb-issue" data-index="${i}" value="${sgb.issueDate}"><input type="date" class="sgb-maturity" data-index="${i}" value="${sgb.maturityDate}"></div>`);
  }
  for (const [i, item] of (D.gold?.physical ?? []).entries()) {
    rows.push(`<div class="form-group"><label>Physical gold ${i + 1} â€” ${escapeHtml(item.label || item.kind)}</label><input type="text" class="pg-label" data-index="${i}" value="${escapeHtml(item.label ?? '')}" placeholder="Label"><input type="number" class="pg-grams" data-index="${i}" min="0" step="0.001" value="${item.grams}" placeholder="Grams"><input type="number" class="pg-karat" data-index="${i}" min="0" max="24" step="0.5" value="${item.purityKarat}" placeholder="Karat"><input type="number" class="pg-price" data-index="${i}" min="0" value="${item.purchasePrice ?? ''}" placeholder="Purchase â‚¹"><input type="text" class="pg-storage" data-index="${i}" value="${escapeHtml(item.storageLocation ?? '')}" placeholder="Storage (locker/home)"></div>`);
  }
  for (const [i, scheme] of (D.govSchemes ?? []).entries()) {
    rows.push(`<div class="form-group"><label>Gov scheme ${i + 1} â€” ${escapeHtml(scheme.scheme)}</label><select class="gov-kind" data-index="${i}">${['PPF', 'SSY', 'NSC', 'MIS', 'other'].map((k) => `<option ${k === scheme.scheme ? 'selected' : ''}>${k}</option>`).join('')}</select><input type="number" class="gov-balance" data-index="${i}" min="0" value="${scheme.balance}" placeholder="Balance â‚¹"><input type="number" class="gov-rate" data-index="${i}" min="0" max="100" step="0.1" value="${scheme.ratePercent ?? ''}" placeholder="Rate %"><input type="date" class="gov-maturity" data-index="${i}" value="${scheme.maturityDate ?? ''}"></div>`);
  }
  for (const [i, account] of (D.retirementAccounts ?? []).entries()) {
    rows.push(`<div class="form-group"><label>Retirement ${i + 1} â€” ${escapeHtml(account.label)}</label><select class="ret-kind" data-index="${i}">${['EPF', 'VPF', 'NPS', 'other'].map((k) => `<option ${k === account.kind ? 'selected' : ''}>${k}</option>`).join('')}</select><input type="text" class="ret-label" data-index="${i}" value="${escapeHtml(account.label)}" placeholder="Label"><input type="number" class="ret-balance" data-index="${i}" min="0" value="${account.balance}" placeholder="Balance â‚¹"><input type="number" class="ret-monthly" data-index="${i}" min="0" value="${account.monthlyContribution ?? ''}" placeholder="Monthly â‚¹"><input type="number" class="ret-rate" data-index="${i}" min="0" max="100" step="0.1" value="${account.ratePercent ?? ''}" placeholder="Rate %"></div>`);
  }
  for (const [i, property] of (D.realty ?? []).entries()) {
    const cagr = realtyCagr(property.purchasePrice, property.purchaseDate, property.currentValue);
    rows.push(`<div class="form-group"><label>Property ${i + 1} â€” ${escapeHtml(property.name)}${cagr !== null ? ` (CAGR ${cagr.toFixed(1)}%)` : ''}</label><input type="text" class="realty-name" data-index="${i}" value="${escapeHtml(property.name)}" placeholder="Name"><select class="realty-kind" data-index="${i}">${['plot', 'flat', 'house', 'commercial', 'farmland', 'other'].map((k) => `<option ${k === property.kind ? 'selected' : ''}>${k}</option>`).join('')}</select><input type="number" class="realty-buy" data-index="${i}" min="0" value="${property.purchasePrice}" placeholder="Purchase â‚¹"><input type="date" class="realty-date" data-index="${i}" value="${property.purchaseDate ?? ''}"><input type="number" class="realty-value" data-index="${i}" min="0" value="${property.currentValue}" placeholder="Current â‚¹"><input type="text" class="realty-city" data-index="${i}" value="${escapeHtml(property.city ?? '')}" placeholder="City"></div>`);
  }
  if (rows.length === 1) rows.push('<p class="form-hint">No RD/gold/scheme/property entries yet. Use â€œ+ Add entryâ€ to add one of each type in order: RD, SGB, physical gold, gov scheme, retirement account, property.</p>');
  return rows.join('');
}

function renderBudgetFields(): string {
  const budgets = D.budgets ?? {};
  const rows = Object.entries(budgets).map(([category, amount]) => `
    <div class="form-group"><label for="budget-${escapeHtml(category)}">Budget â€” ${escapeHtml(category)} (â‚¹/month)</label>
    <input type="number" id="budget-${escapeHtml(category)}" class="budget-amount" data-category="${escapeHtml(category)}" min="0" value="${amount}"></div>`).join('');
  return rows || '<p class="form-hint">No budget targets yet. Add a category below.</p>';
}

function renderLiabilityFields(): string {
  const liabilities = D.liabilities || {};
  const indices = Object.keys(liabilities)
    .map((key) => Number(key.replace('liability', '')))
    .filter((index) => Number.isInteger(index) && index > 0)
    .sort((a, b) => a - b);

  return indices.map((index) => {
    const liability = liabilities[`liability${index}`];
    const editing = editingLiabilityIndices.has(index);
    const label = escapeHtml(liability?.name || `Liability ${index}`);
    return `<div class="liability-row" data-index="${index}">
      <div class="form-group">
        <label for="liability-name-${index}">Liability ${index}</label>
        <input id="liability-name-${index}" class="liability-name profile-editable-field ${editing ? 'is-editing' : 'is-readonly'}" data-index="${index}" type="text" maxlength="100" placeholder="e.g. Home loan" value="${escapeHtml(liability?.name || '')}" ${editing ? '' : 'readonly'}>
      </div>
      <div class="form-group">
        <label for="liability-amount-${index}">Amount (INR)</label>
        <input id="liability-amount-${index}" class="liability-amount profile-editable-field ${editing ? 'is-editing' : 'is-readonly'}" data-index="${index}" type="number" min="0" step="0.01" placeholder="Amount (INR)" value="${liability?.amount || ''}" ${editing ? '' : 'readonly'}>
      </div>
      <div class="form-group">
        <label for="liability-rate-${index}">Rate % p.a. (optional)</label>
        <input id="liability-rate-${index}" class="liability-rate profile-editable-field ${editing ? 'is-editing' : 'is-readonly'}" data-index="${index}" type="number" min="0" max="100" step="0.1" placeholder="e.g. 8.5" value="${liability?.annualRatePercent ?? ''}" ${editing ? '' : 'readonly'}>
      </div>
      <div class="form-group">
        <label for="liability-emi-${index}">EMI â‚¹/month (optional)</label>
        <input id="liability-emi-${index}" class="liability-emi profile-editable-field ${editing ? 'is-editing' : 'is-readonly'}" data-index="${index}" type="number" min="0" step="0.01" placeholder="EMI" value="${liability?.emiAmount ?? ''}" ${editing ? '' : 'readonly'}>
      </div>
      <div class="form-group">
        <label for="liability-due-${index}">EMI due day 1â€“28 (optional)</label>
        <input id="liability-due-${index}" class="liability-due profile-editable-field ${editing ? 'is-editing' : 'is-readonly'}" data-index="${index}" type="number" min="1" max="28" step="1" placeholder="e.g. 5" value="${liability?.dueDay ?? ''}" ${editing ? '' : 'readonly'}>
      </div>
      <div class="liability-actions">
        <button type="button" class="btn-secondary edit-liability-btn" data-index="${index}" aria-label="${editing ? 'Save' : 'Modify'} ${label}" title="${editing ? 'Save changes' : 'Modify liability'}">${editing ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 6 9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" stroke-linejoin="round"/></svg>'}</button>
        <button type="button" class="btn-secondary delete-liability-btn" data-index="${index}" aria-label="Delete ${label}" title="Delete liability"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" stroke-linecap="round"/></svg></button>
      </div>
    </div>`;
  }).join('') || '<p class="form-hint">No liabilities added.</p>';
}

function renderDematHoldings(): string {
  const holdings = Object.values(D.demat);
  if (holdings.length === 0) {
    return '<p class="empty-state">No demat holdings. Import a CAS PDF to add stocks.</p>';
  }

  return holdings
    .map(
      (h) => `
    <div class="demat-card">
      <div class="demat-header">
        <span class="demat-name">${h.name}</span>
        <span class="demat-isin">${h.isin}</span>
      </div>
      <div class="demat-details">
        <span>Qty: ${h.quantity}</span>
        <span>Value: ${formatCurrency(h.currentValue)}</span>
        <span class="source-badge" title="Provenance: imported via CAS statement">CAS</span>
      </div>
    </div>
  `
    )
    .join('');
}

/**
 * Attach event handlers to form elements
 */
function attachProfileHandlers(context: FeatureContext) {
  document.getElementById('import-summary-close-btn')?.addEventListener('click', () => {
    const dialog = document.getElementById('import-summary');
    if (dialog) dialog.style.display = 'none';
  });

  // Profile form inputs
  const profileForm = document.getElementById('profile-form');
  if (profileForm) {
    profileForm.querySelectorAll('input').forEach((input) => {
      input.addEventListener('blur', debounceProfileSave);
    });
  }

  // SIP form inputs
  const sipForm = document.getElementById('sip-form');
  if (sipForm) {
    sipForm.querySelectorAll('input').forEach((input) => {
      input.addEventListener('blur', debounceProfileSave);
    });

// Scheme lookup: typing a fund name suggests MFAPI scheme codes via datalist;
// picking a suggestion fills the code. Manual entry still works.
  const schemeLookupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  sipForm.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement;
      if (!target.classList.contains('sip-name')) return;
      const index = target.dataset.index ?? '';
      const listId = `sip-schemes-${index}`;
      const existing = schemeLookupTimers.get(index);
      if (existing) clearTimeout(existing);
      const query = target.value.trim();
      if (query.length < 4) return;
      schemeLookupTimers.set(index, setTimeout(() => {
        void searchSchemes(query).then((results) => {
          const list = document.getElementById(listId);
          if (!list) return;
          list.innerHTML = results
            .map((r) => `<option value="${escapeHtml(r.schemeName)}" data-code="${escapeHtml(r.schemeCode)}">${escapeHtml(r.schemeCode)}</option>`)
            .join('');
        });
      }, 400));
    });
  sipForm.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      if (!target.classList.contains('sip-name')) return;
      const index = target.dataset.index ?? '';
      const list = document.getElementById(`sip-schemes-${index}`);
      const option = list?.querySelector<HTMLOptionElement>(`option[value="${CSS.escape(target.value)}"]`);
      const code = option?.dataset.code;
      if (code) {
        const codeEl = sipForm.querySelector<HTMLInputElement>(`.sip-code[data-index="${index}"]`);
        if (codeEl) codeEl.value = code;
      }
    });
  }

  // Other holdings form inputs and row actions
  const otherHoldingsList = document.getElementById('other-holdings-list');
  if (otherHoldingsList) {
    otherHoldingsList.querySelectorAll('input').forEach((input) => {
      input.addEventListener('blur', debounceProfileSave);
    });

    otherHoldingsList.querySelectorAll<HTMLButtonElement>('.delete-other-holding-btn').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.dataset.index);
        const core = CORE_HOLDING_ROWS[index as keyof typeof CORE_HOLDING_ROWS];
        if (core) D[core.stateKey][core.stateKey] = { amount: 0, currency: 'INR' };
        delete D.otherHoldings[`otherHolding${index}`];
        editingOtherHoldingIndices.clear();
        const container = document.getElementById('profile');
        if (container) renderProfile(container, context);
        saveProfile();
      });
    });

    otherHoldingsList.querySelectorAll<HTMLButtonElement>('.edit-other-holding-btn').forEach((button) => {
      button.addEventListener('click', async () => {
        const index = Number(button.dataset.index);
        if (!editingOtherHoldingIndices.has(index)) {
          editingOtherHoldingIndices.add(index);
          const container = document.getElementById('profile');
          if (container) renderProfile(container, context);
          return;
        }

        const valid = await saveProfile();
        if (!valid) return;
        editingOtherHoldingIndices.delete(index);
        const container = document.getElementById('profile');
        if (container) renderProfile(container, context);
      });
    });
  }

  const liabilitiesList = document.getElementById('liabilities-list');
  liabilitiesList?.querySelectorAll('input').forEach((input) => input.addEventListener('blur', debounceProfileSave));
  liabilitiesList?.querySelectorAll<HTMLButtonElement>('.delete-liability-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const index = Number(button.dataset.index);
      delete D.liabilities[`liability${index}`];
      editingLiabilityIndices.clear();
      const container = document.getElementById('profile');
      if (container) renderProfile(container, context);
      saveProfile();
    });
  });
  liabilitiesList?.querySelectorAll<HTMLButtonElement>('.edit-liability-btn').forEach((button) => {
    button.addEventListener('click', async () => {
      const index = Number(button.dataset.index);
      if (!editingLiabilityIndices.has(index)) {
        editingLiabilityIndices.add(index);
        const container = document.getElementById('profile');
        if (container) renderProfile(container, context);
        return;
      }

      const valid = await saveProfile();
      if (!valid) return;
      editingLiabilityIndices.delete(index);
      const container = document.getElementById('profile');
      if (container) renderProfile(container, context);
    });
  });

  document.getElementById('deposits-gold-list')?.querySelectorAll('input, select').forEach((input) => {
    input.addEventListener('blur', debounceProfileSave);
  });
  document.getElementById('budget-list')?.querySelectorAll('input').forEach((input) => {
    input.addEventListener('blur', debounceProfileSave);
  });
  document.getElementById('expense-categories-input')?.addEventListener('blur', debounceProfileSave);
  document.getElementById('add-deposit-gold-btn')?.addEventListener('click', () => {
    const today = new Date().toISOString().slice(0, 10);
    const inYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    D.rd ??= {}; D.gold ??= { sgb: [], physical: [] }; D.govSchemes ??= []; D.retirementAccounts ??= []; D.realty ??= [];
    // Add one of each type per click (capped), then re-render for editing.
    const rdKey = `rd${Object.keys(D.rd).length + 1}`;
    if (!D.rd[rdKey]) D.rd[rdKey] = { bank: '', monthlyAmount: 0, ratePercent: 0, startDate: today, maturityDate: inYear };
    if (D.gold.sgb.length === 0) D.gold.sgb.push({ tranche: '', grams: 0, purchasePricePerGram: 0, issueDate: today, maturityDate: inYear });
    else if (D.gold.physical.length === 0) D.gold.physical.push({ kind: 'other', grams: 0, purityKarat: 24 });
    else if (D.govSchemes.length === 0) D.govSchemes.push({ scheme: 'PPF', balance: 0 });
    else if (D.retirementAccounts.length === 0) D.retirementAccounts.push({ kind: 'NPS', label: '', balance: 0 });
    else if (D.realty.length === 0) D.realty.push({ name: '', kind: 'other', purchasePrice: 0, currentValue: 0 });
    else D.gold.physical.push({ kind: 'other', grams: 0, purityKarat: 24 });
    const container = document.getElementById('profile');
    if (container) renderProfile(container, context);
  });
  document.getElementById('add-budget-btn')?.addEventListener('click', () => {
    const category = window.prompt('Budget category name (must match expense category):');
    if (!category?.trim()) return;
    D.budgets ??= {};
    D.budgets[category.trim()] = 0;
    const container = document.getElementById('profile');
    if (container) renderProfile(container, context);
  });
  document.getElementById('export-ai-btn')?.addEventListener('click', () => {
    const payload = buildAiProfileExport(D);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'fire-os-ai-profile.json';
    link.click();
    URL.revokeObjectURL(url);
    showToastSafe('AI profile exported (sanitized; exact figures only if enabled in Assistant).');
  });

  document.getElementById('add-liability-btn')?.addEventListener('click', () => {
    if (!D.liabilities) D.liabilities = {};
    for (let i = 1; i <= 50; i++) {
      if (!D.liabilities[`liability${i}`]) {
        D.liabilities[`liability${i}`] = { name: '', amount: 0 };
        editingLiabilityIndices.add(i);
        const container = document.getElementById('profile');
        if (container) renderProfile(container, context);
        return;
      }
    }
  });

  const esopFields = document.getElementById('esop-profile-fields');
  esopFields?.querySelectorAll('input').forEach((input) => input.addEventListener('blur', debounceProfileSave));
  esopFields?.querySelectorAll<HTMLButtonElement>('.delete-esop-holding-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const index = Number(button.dataset.index);
      D.esopDetails.holdings?.splice(index, 1);
      editingEsopIndices.clear();
      D.esopDetails.shares = (D.esopDetails.holdings || []).reduce((total, holding) => total + holding.quantity, 0);
      const container = document.getElementById('profile');
      if (container) renderProfile(container, context);
      saveProfile();
    });
  });

  esopFields?.querySelectorAll<HTMLButtonElement>('.edit-esop-holding-btn').forEach((button) => {
    button.addEventListener('click', async () => {
      const index = Number(button.dataset.index);
      if (!editingEsopIndices.has(index)) {
        editingEsopIndices.add(index);
        const container = document.getElementById('profile');
        if (container) renderProfile(container, context);
        return;
      }

      const valid = await saveProfile();
      if (!valid) return;
      editingEsopIndices.delete(index);
      const container = document.getElementById('profile');
      if (container) renderProfile(container, context);
    });
  });

  const addEsopHoldingBtn = document.getElementById('add-esop-holding-btn');
  addEsopHoldingBtn?.addEventListener('click', () => {
    if (!D.esopDetails.holdings) D.esopDetails.holdings = [];
    D.esopDetails.holdings.push({ name: '', symbol: '', quantity: 0, currency: 'INR' });
    editingEsopIndices.add(D.esopDetails.holdings.length - 1);
    const container = document.getElementById('profile');
    if (container) renderProfile(container, context);
  });

  const addOtherHoldingBtn = document.getElementById('add-other-holding-btn');
  if (addOtherHoldingBtn) {
    addOtherHoldingBtn.addEventListener('click', () => {
      if (!D.otherHoldings) D.otherHoldings = {};
      for (let i = 1; i <= 50; i++) {
        if (!D.otherHoldings[`otherHolding${i}`]) {
          D.otherHoldings[`otherHolding${i}`] = { name: '', amount: 0, annualReturn: 0 };
          editingOtherHoldingIndices.add(i);
          const container = document.getElementById('profile');
          if (container) renderProfile(container, context);
          return;
        }
      }
    });
  }

  // Add SIP button
  const addSipBtn = document.getElementById('add-sip-btn');
  if (addSipBtn) {
    addSipBtn.addEventListener('click', () => {
      // Find next available SIP slot
      for (let i = 1; i <= 50; i++) {
        if (!D.sip[`sip${i}`]) {
          D.sip[`sip${i}`] = {
            name: '',
            schemeCode: '',
            units: 0,
            startDate: '',
            monthlyAmount: 0,
          };
          saveProfile();
          const container = document.getElementById('profile');
          if (container) renderProfile(container);
          return;
        }
      }
    });
  }

  // PDF import
  document.getElementById('import-pdf-btn')?.addEventListener('click', () => {
    document.getElementById('pdf-input')?.click();
  });

  const backupReminder = document.getElementById('backup-reminder');
  const lastExport = localStorage.getItem('fire-os:last-exported-at');
  if (backupReminder) {
    backupReminder.textContent = lastExport
      ? `Last backup: ${new Date(lastExport).toLocaleString()}`
      : 'No backup downloaded yet.';
  }
  document.getElementById('export-backup-btn')?.addEventListener('click', () => {
    const { currentUser, _syncMetadata, _lastSavedAt, ...backup } = D;
    void currentUser;
    void _syncMetadata;
    void _lastSavedAt;
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fire-os-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    const exportedAt = new Date().toISOString();
    localStorage.setItem('fire-os:last-exported-at', exportedAt);
    if (backupReminder) backupReminder.textContent = `Last backup: ${new Date(exportedAt).toLocaleString()}`;
  });
  let pendingBackup: ReturnType<typeof parsePortfolioBackup>['data'] = null;
  const backupDialog = document.getElementById('backup-confirmation') as HTMLElement;
  const backupSummary = document.getElementById('backup-validation-summary');
  const backupPreview = document.getElementById('backup-preview');
  document.getElementById('import-backup-btn')?.addEventListener('click', () => {
    (document.getElementById('backup-input') as HTMLInputElement).click();
  });
  document.getElementById('backup-input')?.addEventListener('change', async (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !backupSummary || !backupPreview) return;
    const result = parsePortfolioBackup(await file.text());
    pendingBackup = result.data;
    backupSummary.textContent = result.data
      ? `Valid backup. ${Object.keys(result.data).length} persisted sections will replace the current portfolio after confirmation.`
      : `Backup rejected: ${result.issues.join('; ')}`;
    backupPreview.textContent = result.data ? JSON.stringify(result.data, null, 2) : '';
    (document.getElementById('backup-confirm-btn') as HTMLButtonElement).disabled = !result.data;
    backupDialog.style.display = 'flex';
  });
  document.getElementById('backup-confirm-btn')?.addEventListener('click', async () => {
    if (!pendingBackup) return;
    try {
      // Snapshot before the destructive restore so the summary can compare.
      const before = captureStateSnapshot(D);
      await restorePortfolioBackup(pendingBackup, activeContext, true);
      pendingBackup = null;
      backupDialog.style.display = 'none';
      context.ports.ui.showToast('Portfolio backup restored locally');
      const profileContainer = document.getElementById('profile');
      if (profileContainer) renderProfile(profileContainer, context);
      showImportSummary(buildImportSummary(before, D));
    } catch {
      const message = 'Restore failed. The current portfolio was not changed.';
      if (backupSummary) backupSummary.textContent = message;
      context.ports.ui.showToast(message, 3000, 'warning');
    }
  });
  document.getElementById('backup-cancel-btn')?.addEventListener('click', () => {
    pendingBackup = null;
    backupDialog.style.display = 'none';
  });
  document.getElementById('export-csv-btn')?.addEventListener('click', () => {
    const blob = new Blob([buildPortfolioCsv(D)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fire-os-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  });
  let pendingCsvImport: CsvImportPreview | null = null;
  const csvDialog = document.getElementById('csv-confirmation') as HTMLElement;
  const csvSummary = document.getElementById('csv-validation-summary');
  const csvIssues = document.getElementById('csv-issues');
  const csvConfirmBtn = document.getElementById('csv-confirm-btn') as HTMLButtonElement;
  const csvModeInputs = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[name="csv-import-mode"]'));
  const selectedCsvMode = (): CsvImportMode | null => {
    const value = csvModeInputs().find((input) => input.checked)?.value;
    return value === 'merge' || value === 'replace' ? value : null;
  };
  const updateCsvConfirmState = () => {
    csvConfirmBtn.disabled = !pendingCsvImport || pendingCsvImport.validRows === 0 || !selectedCsvMode();
  };
  csvModeInputs().forEach((input) => input.addEventListener('change', updateCsvConfirmState));
  document.getElementById('import-csv-btn')?.addEventListener('click', () => {
    (document.getElementById('csv-input') as HTMLInputElement).click();
  });
  document.getElementById('csv-input')?.addEventListener('change', async (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || !csvSummary || !csvIssues) return;
    const preview = parsePortfolioCsv(await file.text());
    pendingCsvImport = preview;
    const summary: string[] = [preview.validRows > 0
      ? `${preview.validRows} row${preview.validRows === 1 ? '' : 's'} ready to import.`
      : 'Nothing to import: this file has no valid rows.'];
    if (preview.issues.length > 0) {
      summary.push(`${preview.issues.length} issue${preview.issues.length === 1 ? '' : 's'} found (row 1 is the header row):`);
      const lines = preview.issues.slice(0, 20).map((issue) => `Row ${issue.row} â€” ${issue.field}: ${issue.message}`);
      if (preview.issues.length > 20) lines.push(`â€¦and ${preview.issues.length - 20} more.`);
      csvIssues.textContent = lines.join('\n');
    } else {
      csvIssues.textContent = '';
    }
    summary.push('Choose merge (keep sections not in the file) or replace (reset everything else to defaults), then apply.');
    csvSummary.textContent = summary.join(' ');
    csvModeInputs().forEach((input) => { input.checked = false; });
    updateCsvConfirmState();
    csvDialog.style.display = 'flex';
  });
  csvConfirmBtn.addEventListener('click', async () => {
    const preview = pendingCsvImport;
    const mode = selectedCsvMode();
    if (!preview || !mode) return;
    try {
      // Snapshot before the destructive import so the summary can compare.
      const before = captureStateSnapshot(D);
      await applyPortfolioCsvImport(preview.candidate, activeContext, mode, true);
      const rows = preview.validRows;
      pendingCsvImport = null;
      csvDialog.style.display = 'none';
      context.ports.ui.showToast(`Imported ${rows} CSV row${rows === 1 ? '' : 's'} (${mode})`);
      const profileContainer = document.getElementById('profile');
      if (profileContainer) renderProfile(profileContainer, context);
      showImportSummary(buildImportSummary(before, D));
    } catch {
      const message = 'Import failed. The current portfolio was not changed.';
      if (csvSummary) csvSummary.textContent = message;
      context.ports.ui.showToast(message, 3000, 'warning');
    }
  });
  document.getElementById('csv-cancel-btn')?.addEventListener('click', () => {
    pendingCsvImport = null;
    csvDialog.style.display = 'none';
  });
  document.getElementById('undo-change-btn')?.addEventListener('click', async () => {
    if (!undoLastSavedPortfolioChange(D)) return;
    await activeContext.portfolio.save(D);
    const container = document.getElementById('profile');
    if (container) renderProfile(container, activeContext);
  });
  document.getElementById('delete-cloud-btn')?.addEventListener('click', async () => {
    const uid = D.currentUser?.uid;
    if (!uid || !activeContext.portfolio.deleteCloud) return;
    const confirmed = window.confirm('Delete all cloud portfolio data for this account? Local browser data will remain.');
    if (!confirmed) return;
    await activeContext.portfolio.deleteCloud(uid);
  });

  document.getElementById('pdf-input')?.addEventListener('change', handlePDFImport);

  // Confirmation modal
  document.getElementById('pdf-confirm-btn')?.addEventListener('click', confirmPDFImport);
  document.getElementById('pdf-cancel-btn')?.addEventListener('click', cancelPDFImport);

  // Save to Firestore button
  const saveCloudBtn = document.getElementById('save-cloud-btn') as HTMLButtonElement;
  if (saveCloudBtn) {
    const deleteCloudBtn = document.getElementById('delete-cloud-btn') as HTMLButtonElement | null;
    const updateButtonState = () => {
      const isAuthed = !!D.currentUser?.uid;
      saveCloudBtn.disabled = !isAuthed;
      saveCloudBtn.classList.toggle('btn-disabled', !isAuthed);
      if (deleteCloudBtn) deleteCloudBtn.disabled = !isAuthed;

      const hint = document.querySelector('.save-cloud-hint') as HTMLElement;
      if (hint) {
        hint.style.display = isAuthed ? 'none' : '';
      }
    };

    updateButtonState();

    saveCloudBtn.addEventListener('click', async () => {
      if (!D.currentUser?.uid) return;

      saveCloudBtn.textContent = 'â³ Saving...';
      saveCloudBtn.disabled = true;

      try {
        const valid = await saveProfile();
        if (!valid) {
          updateButtonState();
          return;
        }

        await context.portfolio.save(D, { awaitCloud: true });
        context.ports.ui.showToast('Saved to Firestore');
        saveCloudBtn.textContent = 'Saved';
      } catch (e) {
        console.error('[Profile] Firestore save failed:', e);
        context.ports.ui.showToast('Firestore sync failed', 3000, 'warning');
        saveCloudBtn.textContent = 'Save to Firestore';
        updateButtonState();
      } finally {
        setTimeout(() => {
          updateButtonState();
        }, 2000);
      }
    });
  }
}

/**
 * Debounced profile save - only if form changed
 */
function debounceProfileSave() {
  // Check if any form field differs from D (dirty detection)
  const nameInput = document.getElementById('name') as HTMLInputElement;
  const dateOfBirthInput = document.getElementById('date-of-birth') as HTMLInputElement;
  const expensesInput = document.getElementById('expenses') as HTMLInputElement;
  const fiTargetInput = document.getElementById('fi-target') as HTMLInputElement;
  const monthlyIncomeInput = document.getElementById('monthly-income') as HTMLInputElement;
  const taxSlabRateInput = document.getElementById('tax-slab-rate') as HTMLInputElement;

  let isDirty =
    (nameInput?.value || '') !== (D.profile.name || '') ||
    (dateOfBirthInput?.value || '') !== (D.profile.dateOfBirth || '') ||
    (expensesInput?.value ? parseFloat(expensesInput.value) : 0) !== (D.profile.annualExpenses || 0) ||
    (fiTargetInput?.value ? parseFloat(fiTargetInput.value) : 0) !== (D.profile.fiTarget || 0) ||
    (monthlyIncomeInput?.value ? parseFloat(monthlyIncomeInput.value) : 0) !== (D.profile.monthlyIncome || 0) ||
    (taxSlabRateInput?.value ? parseFloat(taxSlabRateInput.value) : 0) !== (D.profile.taxSlabRate ?? 30);

  // Check SIP fields
  if (!isDirty) {
    const holdings = D.esopDetails.holdings || [];
    const rows = Array.from(document.querySelectorAll('#esop-holdings-list tbody tr'));
    isDirty = rows.length !== holdings.length || rows.some((row, index) => {
      const holding = holdings[index];
      const input = (selector: string) => row.querySelector<HTMLInputElement>(selector)?.value || '';
      return input('.esop-name') !== holding?.name
        || input('.esop-symbol') !== holding?.symbol
        || (parseFloat(input('.esop-quantity')) || 0) !== holding?.quantity
        || input('.esop-currency').toUpperCase() !== holding?.currency.toUpperCase();
    });
  }

  if (!isDirty) {
    for (let i = 1; i <= 10; i++) {
      const nameEl = document.querySelector(`.sip-name[data-index="${i}"]`) as HTMLInputElement;
      const codeEl = document.querySelector(`.sip-code[data-index="${i}"]`) as HTMLInputElement;
      const unitsEl = document.querySelector(`.sip-units[data-index="${i}"]`) as HTMLInputElement;
      const amountEl = document.querySelector(`.sip-amount[data-index="${i}"]`) as HTMLInputElement;
      const startEl = document.querySelector(`.sip-start[data-index="${i}"]`) as HTMLInputElement;
      const costBasisEl = document.querySelector(`.sip-cost-basis[data-index="${i}"]`) as HTMLInputElement;

      const sip = D.sip[`sip${i}`];
      if ((nameEl?.value || '') !== (sip?.name || '') ||
          (codeEl?.value || '') !== (sip?.schemeCode || '') ||
          (unitsEl?.value ? parseFloat(unitsEl.value) : 0) !== (sip?.units || 0) ||
          (amountEl?.value ? parseFloat(amountEl.value) : 0) !== (sip?.monthlyAmount || 0) ||
          (startEl?.value || '') !== (sip?.startDate || '') ||
          (costBasisEl?.value ? parseFloat(costBasisEl.value) : 0) !== (sip?.costBasis || 0)) {
        isDirty = true;
        break;
      }
    }
  }

  if (!isDirty) {
    for (let i = 1; i <= 54; i++) {
      const nameEl = document.querySelector(`.other-holding-name[data-index="${i}"]`) as HTMLInputElement;
      const amountEl = document.querySelector(`.other-holding-amount[data-index="${i}"]`) as HTMLInputElement;
      const returnEl = document.querySelector(`.other-holding-return[data-index="${i}"]`) as HTMLInputElement;
      const holding = D.otherHoldings?.[`otherHolding${i}`];
      if ((nameEl?.value || '') !== (holding?.name || '')
        || (amountEl?.value ? parseFloat(amountEl.value) : 0) !== (holding?.amount || 0)
        || (returnEl?.value ? parseFloat(returnEl.value) : 0) !== (holding?.annualReturn || 0)) {
        isDirty = true;
        break;
      }
    }
  }

  if (!isDirty) return;

  // Form changed - debounce save
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(saveProfile, DEBOUNCE_MS);
}

/**
 * Save profile data from form with comprehensive validation
 * Exported for manual trigger (e.g., before leaving tab)
 */
export async function saveProfile(): Promise<boolean> {
  try {
    const validationErrors: Array<{ field: string; message: string }> = [];

    // ==================== PROFILE SECTION ====================
    const nameInput = document.getElementById('name') as HTMLInputElement;
    const dateOfBirthInput = document.getElementById('date-of-birth') as HTMLInputElement;
    const expensesInput = document.getElementById('expenses') as HTMLInputElement;
    const fiTargetInput = document.getElementById('fi-target') as HTMLInputElement;
    const monthlyIncomeInput = document.getElementById('monthly-income') as HTMLInputElement;
    const taxSlabRateInput = document.getElementById('tax-slab-rate') as HTMLInputElement;

    if (!D.liabilities) D.liabilities = {};
    document.querySelectorAll<HTMLInputElement>('.liability-name').forEach((nameInput) => {
      const index = nameInput.dataset.index;
      const amountInput = document.querySelector<HTMLInputElement>(`.liability-amount[data-index="${index}"]`);
      const rateInput = document.querySelector<HTMLInputElement>(`.liability-rate[data-index="${index}"]`);
      const emiInput = document.querySelector<HTMLInputElement>(`.liability-emi[data-index="${index}"]`);
      const dueInput = document.querySelector<HTMLInputElement>(`.liability-due[data-index="${index}"]`);
      const name = nameInput.value.trim();
      const amount = Number(amountInput?.value || 0);
      const rate = rateInput?.value ? Number(rateInput.value) : undefined;
      const emi = emiInput?.value ? Number(emiInput.value) : undefined;
      const dueDay = dueInput?.value ? Number(dueInput.value) : undefined;
      if (name && Number.isFinite(amount) && amount >= 0) {
        D.liabilities[`liability${index}`] = {
          name, amount,
          ...(rate !== undefined && Number.isFinite(rate) && rate >= 0 && rate <= 100 ? { annualRatePercent: rate } : {}),
          ...(emi !== undefined && Number.isFinite(emi) && emi >= 0 ? { emiAmount: emi } : {}),
          ...(dueDay !== undefined && Number.isInteger(dueDay) && dueDay >= 1 && dueDay <= 28 ? { dueDay } : {}),
        };
      } else if (!name && amount === 0) {
        delete D.liabilities[`liability${index}`];
      } else if (name && (!Number.isFinite(amount) || amount < 0)) {
        validationErrors.push({ field: `liability-${index}`, message: 'Liability amount must be zero or greater' });
      }
    });

    // Deposits/gold/schemes/realty/budgets (rendered only when section present)
    const numVal = (sel: string) => { const v = (document.querySelector<HTMLInputElement>(sel)?.value ?? '').trim(); return v === '' ? undefined : Number(v); };
    const strVal = (sel: string) => (document.querySelector<HTMLInputElement>(sel)?.value ?? '').trim();
    if (document.querySelector('.rd-bank')) {
      for (const el of Array.from(document.querySelectorAll<HTMLInputElement>('.rd-bank'))) {
        const key = el.dataset.key ?? '';
        const monthlyAmount = numVal(`.rd-monthly[data-key="${key}"]`) ?? 0;
        const ratePercent = numVal(`.rd-rate[data-key="${key}"]`) ?? 0;
        const startDate = strVal(`.rd-start[data-key="${key}"]`);
        const maturityDate = strVal(`.rd-maturity[data-key="${key}"]`);
        if (el.value.trim() && startDate && maturityDate && Number.isFinite(monthlyAmount) && monthlyAmount >= 0) {
          (D.rd ??= {})[key] = { bank: el.value.trim(), monthlyAmount, ratePercent, startDate, maturityDate };
        }
      }
    }
    if (document.querySelector('.sgb-tranche')) {
      D.gold ??= { sgb: [], physical: [] };
      D.gold.sgb = Array.from(document.querySelectorAll<HTMLInputElement>('.sgb-tranche')).map((el, i) => ({
        tranche: el.value.trim() || `SGB ${i + 1}`,
        grams: numVal(`.sgb-grams[data-index="${i}"]`) ?? 0,
        purchasePricePerGram: numVal(`.sgb-price[data-index="${i}"]`) ?? 0,
        issueDate: strVal(`.sgb-issue[data-index="${i}"]`) || new Date().toISOString().slice(0, 10),
        maturityDate: strVal(`.sgb-maturity[data-index="${i}"]`) || new Date(Date.now() + 8 * 365 * 86_400_000).toISOString().slice(0, 10),
      })).filter((s) => s.grams > 0);
    }
    if (document.querySelector('.pg-grams')) {
      D.gold ??= { sgb: [], physical: [] };
      D.gold.physical = Array.from(document.querySelectorAll<HTMLInputElement>('.pg-grams')).map((el, i) => ({
        kind: 'other' as const,
        grams: Number(el.value) || 0,
        purityKarat: numVal(`.pg-karat[data-index="${i}"]`) ?? 24,
        label: strVal(`.pg-label[data-index="${i}"]`) || undefined,
        purchasePrice: numVal(`.pg-price[data-index="${i}"]`),
        storageLocation: strVal(`.pg-storage[data-index="${i}"]`) || undefined,
      })).filter((p) => p.grams > 0);
    }
    if (document.querySelector('.gov-balance')) {
      D.govSchemes = Array.from(document.querySelectorAll<HTMLInputElement>('.gov-balance')).map((el, i) => ({
        scheme: ((document.querySelector<HTMLSelectElement>(`.gov-kind[data-index="${i}"]`)?.value ?? 'other') as 'PPF' | 'SSY' | 'NSC' | 'MIS' | 'other'),
        balance: Number(el.value) || 0,
        ratePercent: numVal(`.gov-rate[data-index="${i}"]`),
        maturityDate: strVal(`.gov-maturity[data-index="${i}"]`) || undefined,
      })).filter((s) => s.balance > 0);
    }
    if (document.querySelector('.ret-balance')) {
      D.retirementAccounts = Array.from(document.querySelectorAll<HTMLInputElement>('.ret-balance')).map((el, i) => ({
        kind: ((document.querySelector<HTMLSelectElement>(`.ret-kind[data-index="${i}"]`)?.value ?? 'other') as 'EPF' | 'VPF' | 'NPS' | 'other'),
        label: strVal(`.ret-label[data-index="${i}"]`) || 'Retirement account',
        balance: Number(el.value) || 0,
        monthlyContribution: numVal(`.ret-monthly[data-index="${i}"]`),
        ratePercent: numVal(`.ret-rate[data-index="${i}"]`),
      })).filter((a) => a.balance > 0 || (a.monthlyContribution ?? 0) > 0);
    }
    if (document.querySelector('.realty-value')) {
      D.realty = Array.from(document.querySelectorAll<HTMLInputElement>('.realty-value')).map((el, i) => ({
        name: strVal(`.realty-name[data-index="${i}"]`) || `Property ${i + 1}`,
        kind: ((document.querySelector<HTMLSelectElement>(`.realty-kind[data-index="${i}"]`)?.value ?? 'other') as 'plot' | 'flat' | 'house' | 'commercial' | 'farmland' | 'other'),
        purchasePrice: numVal(`.realty-buy[data-index="${i}"]`) ?? 0,
        purchaseDate: strVal(`.realty-date[data-index="${i}"]`) || undefined,
        currentValue: Number(el.value) || 0,
        city: strVal(`.realty-city[data-index="${i}"]`) || undefined,
      })).filter((p) => p.currentValue > 0 || p.purchasePrice > 0);
    }
    if (document.querySelector('.budget-amount')) {
      D.budgets ??= {};
      document.querySelectorAll<HTMLInputElement>('.budget-amount').forEach((el) => {
        const category = el.dataset.category ?? '';
        const amount = Number(el.value);
        if (category && Number.isFinite(amount) && amount >= 0) D.budgets[category] = amount;
      });
    }
    const categoriesInput = document.getElementById('expense-categories-input') as HTMLInputElement | null;
    if (categoriesInput) {
      D.expenseCategories = categoriesInput.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50);
    }

    // Validate name (optional but if provided, must be 2+ chars)
    if (nameInput?.value) {
      const nameError = validateFormInput(nameInput.value, [
        ValidationRules.minLength('Name', 2),
      ]);
      if (nameError) {
        validationErrors.push({ field: 'name', message: nameError });
      } else {
        D.profile.name = nameInput.value.trim();
      }
    }

    // Validate date of birth and derive age for existing calculations.
    if (dateOfBirthInput?.value) {
      const age = calculateAgeFromDateOfBirth(dateOfBirthInput.value);
      if (age === null || age > 150) {
        validationErrors.push({ field: 'date-of-birth', message: 'Date of birth must produce an age between 0 and 150' });
      } else {
        D.profile.dateOfBirth = dateOfBirthInput.value;
        D.profile.age = age;
      }
    } else {
      D.profile.dateOfBirth = '';
    }

    // Validate expenses (optional but if provided, must be non-negative)
    if (expensesInput?.value) {
      const expensesError = validateFormInput(expensesInput.value, [
        ValidationRules.positiveNumber('Monthly Expenses'),
      ]);
      if (expensesError) {
        validationErrors.push({ field: 'expenses', message: expensesError });
      } else {
        D.profile.annualExpenses = parseFloat(expensesInput.value);
      }
    }

    // Validate FI target (optional but if provided, must be non-negative)
    if (fiTargetInput?.value) {
      const fiError = validateFormInput(fiTargetInput.value, [
        ValidationRules.positiveNumber('FI Target'),
      ]);
      if (fiError) {
        validationErrors.push({ field: 'fi-target', message: fiError });
      } else {
        D.profile.fiTarget = parseFloat(fiTargetInput.value);
      }
    }

    // Validate Monthly Income (optional but if provided, must be non-negative)
    if (monthlyIncomeInput?.value) {
      const incomeError = validateFormInput(monthlyIncomeInput.value, [
        ValidationRules.positiveNumber('Monthly Income'),
      ]);
      if (incomeError) {
        validationErrors.push({ field: 'monthly-income', message: incomeError });
      } else {
        D.profile.monthlyIncome = parseFloat(monthlyIncomeInput.value);
      }
    }

    const taxSlabRate = parseFloat(taxSlabRateInput?.value || '0') || 0;
    if (taxSlabRate < 0 || taxSlabRate > 100) {
      validationErrors.push({ field: 'tax-slab-rate', message: 'Tax slab must be between 0% and 100%' });
    } else {
      D.profile.taxSlabRate = taxSlabRate;
    }

    const notificationsToggle = document.getElementById('notifications-enabled') as HTMLInputElement | null;
    if (notificationsToggle) {
      D.profile.notificationsEnabled = notificationsToggle.checked;
      if (notificationsToggle.checked && typeof Notification !== 'undefined' && Notification.permission === 'default') {
        void Notification.requestPermission().catch(() => undefined);
      }
    }

    // Projection assumptions (single source for all engines).
    const readPct = (id: string): number | undefined => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (!el || el.value.trim() === '') return undefined;
      const value = parseFloat(el.value);
      return Number.isFinite(value) ? value / 100 : undefined;
    };
    const assumptions = {
      expectedReturn: readPct('assumption-return'),
      inflation: readPct('assumption-inflation'),
      withdrawalRate: readPct('assumption-withdrawal'),
      sipStepUp: readPct('assumption-stepup'),
    };
    if (Object.values(assumptions).some((value) => value !== undefined)) {
      D.profile.assumptions = {
        ...(D.profile.assumptions ?? {}),
        ...Object.fromEntries(Object.entries(assumptions).filter(([, value]) => value !== undefined)),
      };
    }

    // ==================== ESOP SECTION ====================
    // ESOP editing lives on the ESOP page now; only overwrite when rows exist.
    const esopRows = Array.from(document.querySelectorAll('#esop-holdings-list tbody tr'));
    if (esopRows.length === 0) {
      // skip ESOP DOM sync â€” state untouched
    } else {
    const esopHoldings: EsopHolding[] = [];
    esopRows.forEach((row, index) => {
      const input = (selector: string) => row.querySelector<HTMLInputElement>(selector);
      const name = input('.esop-name')?.value.trim() || '';
      const symbol = input('.esop-symbol')?.value.trim().toUpperCase() || name;
      const quantity = parseFloat(input('.esop-quantity')?.value || '0') || 0;
      const currency = input('.esop-currency')?.value.trim().toUpperCase() || 'INR';
      if (!name && quantity === 0) return;
      if (!name) {
        validationErrors.push({ field: `esop-${index}`, message: `ESOP holding ${index + 1}: name is required` });
        return;
      }
      if (quantity < 0) {
        validationErrors.push({ field: `esop-${index}`, message: `ESOP holding ${index + 1}: quantity must be non-negative` });
        return;
      }
      esopHoldings.push({ name, symbol, quantity, currency });
    });
    D.esopDetails.holdings = esopHoldings;
    D.esopDetails.shares = esopHoldings.reduce((total, holding) => total + holding.quantity, 0);
    refreshEsopProfileValue(activeContext);
    }

    // ==================== SIP SECTION ====================
    for (let i = 1; i <= 10; i++) {
      const nameEl = document.querySelector(`.sip-name[data-index="${i}"]`) as HTMLInputElement;
      const codeEl = document.querySelector(`.sip-code[data-index="${i}"]`) as HTMLInputElement;
      const unitsEl = document.querySelector(`.sip-units[data-index="${i}"]`) as HTMLInputElement;
      const amountEl = document.querySelector(`.sip-amount[data-index="${i}"]`) as HTMLInputElement;
      const startEl = document.querySelector(`.sip-start[data-index="${i}"]`) as HTMLInputElement;
      const costBasisEl = document.querySelector(`.sip-cost-basis[data-index="${i}"]`) as HTMLInputElement;

      const name = nameEl?.value?.trim();
      const code = codeEl?.value?.trim();

      // Only validate if SIP has a name (name required, code optional)
      if (name || code) {
        if (!name) {
          validationErrors.push({ field: `sip${i}-name`, message: `SIP ${i}: Name is required` });
          continue;
        }

        // Validate scheme code format only if code is provided
        if (code) {
          const codeError = validateFormInput(code, [
            ValidationRules.schemeCode(`SIP ${i} Scheme Code`),
          ]);
          if (codeError) {
            validationErrors.push({ field: `sip${i}-code`, message: codeError });
            continue;
          }
        }

        // Validate units (non-negative)
        const units = parseFloat(unitsEl?.value || '0') || 0;
        if (units < 0) {
          validationErrors.push({ field: `sip${i}-units`, message: `SIP ${i}: Units cannot be negative` });
          continue;
        }

        // Validate monthly amount (non-negative)
        const amount = parseFloat(amountEl?.value || '0') || 0;
        if (amount < 0) {
          validationErrors.push({ field: `sip${i}-amount`, message: `SIP ${i}: Monthly amount cannot be negative` });
          continue;
        }

        // Validate start date if provided (YYYY-MM format)
        const start = startEl?.value?.trim();
        if (start) {
          const dateError = validateFormInput(start, [
            ValidationRules.dateYYYYMM(`SIP ${i} Start Date`),
          ]);
          if (dateError) {
            validationErrors.push({ field: `sip${i}-start`, message: dateError });
            continue;
          }
        }

        // Validate invested amount if provided (non-negative)
        const costBasis = parseFloat(costBasisEl?.value || '0') || 0;
        if (costBasis < 0) {
          validationErrors.push({ field: `sip${i}-cost-basis`, message: `SIP ${i}: Invested amount cannot be negative` });
          continue;
        }

        // If all validations pass, save SIP
        D.sip[`sip${i}`] = {
          name,
          schemeCode: code,
          units,
          monthlyAmount: amount,
          startDate: start || '',
          ...(costBasis > 0 ? { costBasis } : {}),
        };
      } else {
        // Clear SIP if both name and code are empty
        delete D.sip[`sip${i}`];
      }
    }

    // ==================== OTHER HOLDINGS SECTION ====================
    if (typeof D.otherHoldings !== 'object' || D.otherHoldings === null) D.otherHoldings = {};
    for (let i = 1; i <= 54; i++) {
      const nameEl = document.querySelector(`.other-holding-name[data-index="${i}"]`) as HTMLInputElement;
      const amountEl = document.querySelector(`.other-holding-amount[data-index="${i}"]`) as HTMLInputElement;
      const returnEl = document.querySelector(`.other-holding-return[data-index="${i}"]`) as HTMLInputElement;
      const name = nameEl?.value?.trim() || '';
      const amount = parseFloat(amountEl?.value || '0');
      const annualReturn = parseFloat(returnEl?.value || '0');

      if (!name && !amountEl?.value && !returnEl?.value) {
        const core = CORE_HOLDING_ROWS[i as keyof typeof CORE_HOLDING_ROWS];
        if (core) D[core.stateKey][core.stateKey] = { amount: 0, currency: 'INR' };
        delete D.otherHoldings[`otherHolding${i}`];
        continue;
      }
      if (!name) {
        validationErrors.push({ field: `otherHolding${i}-name`, message: `Holding ${i}: Name is required` });
        continue;
      }
      if (!Number.isFinite(amount) || amount < 0) {
        validationErrors.push({ field: `otherHolding${i}-amount`, message: `Holding ${i}: Amount must be non-negative` });
        continue;
      }
      if (!Number.isFinite(annualReturn) || annualReturn < 0 || annualReturn > 100) {
        validationErrors.push({ field: `otherHolding${i}-return`, message: `Holding ${i}: Annual return must be between 0% and 100%` });
        continue;
      }

      D.otherHoldings[`otherHolding${i}`] = { name, amount, annualReturn };

      const core = CORE_HOLDING_ROWS[i as keyof typeof CORE_HOLDING_ROWS];
      if (core) D[core.stateKey][core.stateKey] = { amount, currency: 'INR' };
    }

    // ==================== SHOW VALIDATION ERRORS ====================
    if (validationErrors.length > 0) {
      const errorMessages = validationErrors.map((e) => e.message).join('; ');
      activeContext.ports.ui.showToast(`Validation failed: ${errorMessages}`, 4000, 'warning');
      console.warn('Profile validation errors:', validationErrors);
      return false;
    }

    // ==================== SAVE DATA ====================
    // Ledger mirror: ensure an opening-balance transaction exists per SIP
    // instrument so Portfolio workspace and tax lots see the same holdings.
    // Dedup-safe: only instruments absent from the ledger get a mirror row.
    try {
      const ledger = D.transactionLedger;
      if (ledger) {
        const knownInstruments = new Set(ledger.transactions.map((t) => t.instrumentId).filter(Boolean));
        const additions = Object.values(D.sip)
          .filter((fund) => fund.units > 0)
          .map((fund) => ({
            fund,
            instrumentId: fund.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100) || 'unknown-scheme',
          }))
          .filter(({ instrumentId }) => !knownInstruments.has(instrumentId));
        if (additions.length) {
          const txns = additions.map(({ fund, instrumentId }) => {
            const date = /^\d{4}-\d{2}-\d{2}$/.test(fund.startDate || '')
              ? fund.startDate
              : /^\d{4}-\d{2}$/.test(fund.startDate || '')
                ? `${fund.startDate}-01`
                : new Date().toISOString().slice(0, 10);
            const base = {
              id: `profile:${instrumentId}:${date}`,
              date,
              type: 'opening_balance' as const,
              accountId: 'cas-import',
              instrumentId,
              amountPaise: Math.round(Math.max(0, fund.costBasis ?? 0) * 100),
              quantityMicros: Math.round(fund.units * 1_000_000),
              costProvenance: 'estimated' as const,
              note: 'Profile entry (opening balance)',
            };
            return { ...base, dedupKey: transactionDedupKey(base) };
          });
          D.transactionLedger = mergeCasTransactions(ledger, txns);
        }
      }
    } catch (e) {
      console.warn('[Profile] Ledger mirror skipped:', e);
    }
    activeContext.portfolio.save(D);

    // Non-blocking: funds with units but no scheme code never get NAV-priced.
    const missingCodes = Object.values(D.sip).filter((fund) => fund.units > 0 && !fund.schemeCode).length;
    if (missingCodes > 0) {
      activeContext.ports.ui.showToast(
        `${missingCodes} fund(s) have no scheme code â€” NAV, P&L and XIRR stay unavailable until you add one (type the fund name to search).`,
        5000,
        'warning',
      );
    }

    // Fetch NAVs for SIPs that now have units
    activeContext.ports.marketData.refreshPortfolioNAVs(D).catch(e => console.warn('[Profile] Failed to fetch SIP NAVs after save:', e));

    return true;
  } catch (e) {
    console.error('Profile save error:', e);
    handleError(e, 'Failed to save profile');
    return false;
  }
}

/**
 * Handle PDF import
 */
async function handlePDFImport(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const invalid = validateCasFile(file);
  if (invalid) { activeContext.ports.ui.showToast(invalid); return; }

  try {
    let extracted;
    try {
      extracted = await extractCASItems(file);
    } catch (err) {
      if (!(err instanceof CasPasswordRequiredError)) throw err;
      // Password is held in memory for this one parse attempt only; never persisted or logged.
      const password = window.prompt('This CAS PDF is password-protected. Enter its password (kept only in memory for this parse):');
      if (!password) { activeContext.ports.ui.showToast('CAS import cancelled: password not provided.'); return; }
      extracted = await extractCASItems(file, password);
    }
    const result = parseCASItems(extracted.items);
    const kind = detectCasKind(extracted.items);
    const detailed = kind === 'DETAILED'
      ? parseDetailedTransactions(extracted.items)
      : { transactions: [], unsupportedRows: 0 };
    const ledgerTransactions = kind === 'DETAILED'
      ? toLedgerTransactions(detailed.transactions)
      : summaryCasToLedgerTransactions(result);
    const reconciliation = reconcileCas(
      Object.values(D.sip).map((f) => f.name), result, D.casImports ?? [], kind, detailed.unsupportedRows,
    );
    const fileSha256 = await sha256Hex(extracted.arrayBuffer);
    const soaHoldings = result.holdings.filter(h => h.type === 'soa');

    // Plan the merge before mutating anything so the preview can show exactly
    // what will change. Existing SIPs keep their monthlyAmount / startDate /
    // costBasis; demat ISINs are preserved.
    const plan = planCasImport({ sip: D.sip, demat: D.demat }, result);

    const modal = document.getElementById('pdf-confirmation');
    const preview = document.getElementById('pdf-preview');
    if (modal && preview) {
      let html = `<h4>Detected Holdings (as on ${result.asOnDate}):</h4>`;
      html += `<p><strong>${result.investor.name}</strong> | PAN: ${result.investor.pan}</p>`;
      html += '<h5>Mutual Funds:</h5>';
      soaHoldings.forEach(h => {
        html += `<p>${h.schemeName}: ${Math.round(h.balanceUnits)} units`;
        html += ` | Invested: â‚¹${Math.round(h.investedValue).toLocaleString('en-IN')}`;
        html += ` | Current: â‚¹${Math.round(h.marketValue).toLocaleString('en-IN')}</p>`;
      });
      const dematHoldings = result.holdings.filter(h => h.type === 'demat');
      if (dematHoldings.length) {
        html += '<h5>Demat Holdings (not imported â€” ISIN unavailable in summary):</h5>';
        dematHoldings.forEach(h => {
          html += `<p>${h.schemeName}: ${Math.round(h.balanceUnits)} units | Current: â‚¹${Math.round(h.marketValue).toLocaleString('en-IN')}</p>`;
        });
      }
      html += `<p>Format: ${kind} â€” ${ledgerTransactions.length} transaction(s) will be added to the ledger${kind === 'SUMMARY' ? ' (opening balances)' : ''}</p>`;
      for (const d of reconciliation.diagnostics) html += `<p class="form-hint">${d}</p>`;
      html += '<h5>What will change</h5>';
      html += `<p><strong>${plan.added.length}</strong> new SIP${plan.added.length === 1 ? '' : 's'}, ` +
        `<strong>${plan.updated.length}</strong> updated (units only â€” your monthly amount, start date and cost basis are kept), ` +
        `<strong>${plan.untouched.length}</strong> unchanged.</p>`;
      if (plan.added.length) {
        html += `<p class="form-hint">New: ${plan.added.map(s => s).join(', ')}</p>`;
      }
      if (plan.updated.length) {
        html += `<p class="form-hint">Updated: ${plan.updated.map(s => s).join(', ')}</p>`;
      }
      preview.innerHTML = html;
      (window as any)._pendingCASImport = result;
      (window as any)._pendingCASPlan = plan;
      (window as any)._pendingCASMeta = {
        kind, fileSha256, fileSize: file.size, source: 'MANUAL' as const,
        reconciliation, ledgerTransactions,
      };
      const confirmBtn = document.getElementById('pdf-confirm-btn') as HTMLButtonElement | null;
      if (confirmBtn) confirmBtn.disabled = reconciliation.stale;
      modal.style.display = 'flex';
    }
  } catch (e) {
    console.error('PDF import error:', e);
    activeContext.ports.ui.showToast('Failed to parse PDF');
  }
}

/**
 * Confirm PDF import and update state
 */
async function confirmPDFImport() {
  const result: CASParseResult | null = (window as any)._pendingCASImport;
  const plan = (window as any)._pendingCASPlan;
  if (!result || !plan) return;

  const before = captureStateSnapshot(D);
  const meta = (window as any)._pendingCASMeta;
  if (meta?.reconciliation?.stale) {
    activeContext.ports.ui.showToast('Import blocked: this statement is older than the last imported CAS.');
    return;
  }
  const record = buildCasImportRecord({
    id: `cas-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    source: meta?.source ?? 'MANUAL', kind: meta?.kind ?? 'UNKNOWN', result,
    fileSha256: meta?.fileSha256, fileSize: meta?.fileSize ?? 0,
    transactionCount: meta?.ledgerTransactions?.length ?? 0,
    added: plan.added.length, updated: plan.updated.length, untouched: plan.untouched.length,
  });
  const candidate: Parameters<typeof applyPortfolioCsvImport>[0] = {
    sip: plan.sip, demat: plan.demat,
    casImports: appendCasImport(D.casImports ?? [], record),
  };
  if (meta?.ledgerTransactions?.length) {
    candidate.transactionLedger = mergeCasTransactions(D.transactionLedger, meta.ledgerTransactions);
  }

  // Apply the merge through the same save path used by CSV/JSON imports.
  await applyPortfolioCsvImport(candidate, activeContext, 'merge', true);

  const modal = document.getElementById('pdf-confirmation');
  if (modal) modal.style.display = 'none';

  const summary = buildImportSummary(before, D);
  const container = document.getElementById('profile');
  if (container) renderProfile(container);
  showImportSummary(summary);
  activeContext.ports.ui.showToast('CAS imported', 4000, 'info');
  (window as any)._pendingCASImport = null;
  (window as any)._pendingCASPlan = null;
  (window as any)._pendingCASMeta = null;
}

/**
 * Cancel PDF import
 */
function cancelPDFImport() {
  const modal = document.getElementById('pdf-confirmation');
  if (modal) modal.style.display = 'none';
  (window as any)._pendingCASImport = null;
  (window as any)._pendingCASPlan = null;
  (window as any)._pendingCASMeta = null;
}


