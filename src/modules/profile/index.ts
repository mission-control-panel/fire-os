/**
 * Profile Module
 * Manages user portfolio data, holdings forms, CAS PDF import, and Firestore sync
 */

import { formatCurrency } from '../../lib/formatters';
import { createFeatureContext, type FeatureContext } from '../../core/feature-context';
import { extractCASItems, parseCASItems, CasPasswordRequiredError, CASParseResult } from './pdf-parser';
import {
  MF_CENTRAL_URL, MF_CENTRAL_STEPS, appendCasImport, buildCasImportRecord, detectCasKind,
  mergeCasTransactions, parseDetailedTransactions, reconcileCas, sha256Hex, toLedgerTransactions,
  validateCasFile,
} from './cas-refresh';
import { validateFormInput, handleError, ValidationRules } from '../../lib/error-handler';
import { calculateAgeFromDateOfBirth } from '../../types/portfolio';
import { undoLastSavedPortfolioChange } from '../../lib/storage';
import { profileCompletenessPercent as calculateProfileCompleteness } from '../../lib/completeness';
import { buildPortfolioCsv } from '../../lib/portfolioCsv';
import type { EsopHolding } from '../../types/state';
import { parsePortfolioBackup, restorePortfolioBackup } from './backup-import';
import { applyPortfolioCsvImport, parsePortfolioCsv, type CsvImportMode, type CsvImportPreview } from './csv-import';
import { buildImportSummary, captureStateSnapshot, showImportSummary } from './import-summary';
import { planCasImport } from './cas-import';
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
            <label for="expenses">Monthly Expenses (₹)</label>
            <input type="number" id="expenses" placeholder="Monthly expenses" value="${D.profile.annualExpenses || ''}">
            <p class="form-hint">Your average monthly household spend. Annual figures in Plan, Dashboard and Calculators are this value × 12.</p>
          </div>
          <div class="form-group">
            <label for="fi-target">FI Target (₹)</label>
            <input type="number" id="fi-target" placeholder="e.g., 30000000 (₹3Cr)" value="${D.profile.fiTarget || ''}">
          </div>
          <div class="form-group">
            <label for="monthly-income">Monthly Income (₹)</label>
            <input type="number" id="monthly-income" placeholder="Monthly income" value="${D.profile.monthlyIncome || ''}">
          </div>
          <div class="form-group">
            <label for="tax-slab-rate">Income Tax Slab (%)</label>
            <input type="number" id="tax-slab-rate" min="0" max="100" step="0.1" value="${D.profile.taxSlabRate ?? 30}">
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
        <div id="esop-profile-fields" class="esop-profile-fields">
          ${renderEsopProfileFields()}
        </div>
      </div>

      <div class="profile-section">
        <h3>Other Holdings</h3>
        <div id="other-holdings-list" class="other-holdings-list">
          ${renderOtherHoldingsFields()}
        </div>
        <button id="add-other-holding-btn" class="btn-secondary" type="button">+ Add Holding</button>
      </div>

<div class="profile-section">
        <h3>Liabilities</h3>
        <p class="form-hint">Optional INR liabilities. Used to calculate net worth.</p>
        <div id="liabilities-list" class="liabilities-form">${renderLiabilityFields()}</div>
        <button id="add-liability-btn" class="btn-secondary" type="button">+ Add Liability</button>
      </div>
      <div class="profile-section">
        <h3>Insurance</h3>
        <div class="insurance-form">
          <div class="form-group">
            <label>Term Life Insurance</label>
            <div class="row">
              <div class="form-field">
                <label>Current Cover (₹)</label>
                <input type="number" id="term-life-cover" value="${D.insurance?.termLife?.currentCover || ''}">
              </div>
              <div class="form-field">
                <label>Annual Premium (₹)</label>
                <input type="number" id="term-life-premium" value="${D.insurance?.termLife?.annualPremium || ''}">
              </div>
            </div>
            <div class="form-group">
              <label>Expiry Date</label>
              <input type="date" id="term-life-expiry" value="${D.insurance?.termLife?.expiryDate || ''}">
            </div>
            <div class="form-field">
              <label>Provider</label>
              <input type="text" id="term-life-provider" value="${D.insurance?.termLife?.provider || ''}">
            </div>
          </div>
          <div class="form-group">
            <label>Health Insurance</label>
            <div class="row">
              <div class="form-field">
                <label>Current Cover (₹)</label>
                <input type="number" id="health-cover" value="${D.insurance?.health?.currentCover || ''}">
              </div>
              <div class="form-field">
                <label>Annual Premium (₹)</label>
                <input type="number" id="health-premium" value="${D.insurance?.health?.annualPremium || ''}">
              </div>
            </div>
            <div class="form-group">
              <label>Family Size</label>
              <input type="number" id="family-size" value="${D.insurance?.health?.familySize || ''}">
            </div>
            <div class="form-field">
              <label>Provider</label>
              <input type="text" id="health-provider" value="${D.insurance?.health?.provider || ''}">
            </div>
          </div>
          <div class="form-group">
            <label>Vehicle Insurance</label>
            <div class="row">
              <div class="form-field">
                <label>Covered</label>
                <input type="checkbox" id="vehicle-covered" ${D.insurance?.vehicle?.covered ? 'checked' : ''}>
              </div>
              <div class="form-field">
                <label>Annual Premium (₹)</label>
                <input type="number" id="vehicle-premium" value="${D.insurance?.vehicle?.annualPremium || ''}">
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="profile-section">
        <h3>Data Management</h3>
        <div class="data-actions" style="display: flex; gap: 1rem; align-items: center; margin-top: 0.5rem;">
          <button id="import-pdf-btn" class="btn-primary"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:6px"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>Import CAS PDF</button>
          <a id="mf-central-refresh-btn" class="btn-primary" href="${MF_CENTRAL_URL}" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:6px"><path d="M7 17 17 7M8 7h9v9" stroke-linecap="round" stroke-linejoin="round"/></svg>Refresh via MF Central</a>
          <button id="export-backup-btn" class="btn-secondary">Download Backup</button>
          <button id="import-backup-btn" class="btn-secondary" type="button">Restore Backup</button>
          <button id="export-csv-btn" class="btn-secondary" type="button">Export CSV</button>
          <button id="import-csv-btn" class="btn-secondary" type="button">Import CSV</button>
          <button id="undo-change-btn" class="btn-secondary" type="button">Undo Last Change</button>
          <button id="delete-cloud-btn" class="btn-danger" type="button">Delete Cloud Data</button>
          <button id="save-cloud-btn" class="btn-primary"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" style="vertical-align:-2px;margin-right:6px"><path d="M17.5 19a4.5 4.5 0 0 0 .42-8.98 6 6 0 0 0-11.7 1.62A4 4 0 0 0 7 19z"/></svg>Save to Firestore</button>
          <span class="save-cloud-hint" style="display: none; color: var(--text-secondary); font-size: 0.875rem;">Log in to sync to Firestore</span>
        </div>
        <p id="backup-reminder" class="form-hint"></p>
        <div id="mf-central-guidance" class="form-hint">
          <p><strong>Refresh holdings:</strong> ${MF_CENTRAL_STEPS.join(' ')} Sign in only on MF Central — never enter MF Central credentials or OTPs here. The PDF is parsed in this browser and never uploaded.</p>
          <p id="cas-last-import">${D.casImports?.[0] ? `Last CAS import: statement as on ${D.casImports[0].asOnDate} (${D.casImports[0].kind}), imported ${new Date(D.casImports[0].importedAt).toLocaleString()} — ${D.casImports[0].holdingCount} holdings.` : 'No CAS import yet.'}</p>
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
              <input type="radio" name="csv-import-mode" value="merge"> Merge — replace only the sections present in the file; keep everything else
            </label>
            <label style="display: block; margin: 0.35rem 0; cursor: pointer;">
              <input type="radio" name="csv-import-mode" value="replace"> Replace — full replacement; sections missing from the file reset to defaults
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
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Monthly (₹)</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Start Date</th>
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Invested (₹)</th>
          </tr>
        </thead>
        <tbody>
  `;

  for (const i of existingIndices) {
    const sip = D.sip[`sip${i}`];
    html += `
          <tr style="border-bottom: 1px solid var(--border-primary); transition: background-color 0.2s;">
            <td style="padding: 8px 16px;">
              <input type="text" class="sip-name" data-index="${i}" placeholder="Fund name" value="${sip?.name || ''}" style="width: 100%; flex: 1; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
            <td style="padding: 8px 16px;">
              <input type="text" class="sip-code" data-index="${i}" placeholder="Code" value="${sip?.schemeCode || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
            <td style="padding: 8px 16px;">
              <input type="number" class="sip-units" data-index="${i}" placeholder="Units" value="${sip?.units || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
            </td>
            <td style="padding: 8px 16px;">
              <input type="number" class="sip-amount" data-index="${i}" placeholder="₹0" value="${sip?.monthlyAmount || ''}" style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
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
            <th style="padding: 12px 16px; font-weight: 600; color: var(--text-secondary);">Amount (₹)</th>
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
                  <input type="number" class="other-holding-amount profile-editable-field ${editingOtherHoldingIndices.has(index) ? 'is-editing' : 'is-readonly'}" data-index="${index}" min="0" step="0.01" placeholder="₹0" value="${holding?.amount || ''}" ${editingOtherHoldingIndices.has(index) ? '' : 'readonly'} style="width: 100%; padding: 8px; border: 1px solid var(--border-primary); border-radius: 4px; background: var(--input-bg); color: var(--input-text); font-variant-numbers: tabular-nums;">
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
      <div class="liability-actions">
        <button type="button" class="btn-secondary edit-liability-btn" data-index="${index}" aria-label="${editing ? 'Save' : 'Modify'} ${label}" title="${editing ? 'Save changes' : 'Modify liability'}">${editing ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 6 9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" stroke-linejoin="round"/></svg>'}</button>
        <button type="button" class="btn-secondary delete-liability-btn" data-index="${index}" aria-label="Delete ${label}" title="Delete liability"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" stroke-linecap="round"/></svg></button>
      </div>
    </div>`;
  }).join('') || '<p class="form-hint">No liabilities added.</p>';
}

function renderEsopProfileFields(): string {
  const details = D.esopDetails;
  const holdings = details.holdings || [];
  return `
    <div id="esop-holdings-list" class="sip-table-wrapper" style="overflow-x: auto; margin-bottom: 1rem;">
      <table class="sip-table" style="width: 100%; border-collapse: collapse; text-align: left;">
        <thead><tr><th>Name</th><th>Quantity</th><th>Current value</th><th>Actions</th></tr></thead>
        <tbody>
          ${holdings.map((holding, index) => `
            <tr>
              <td><input class="esop-name profile-editable-field ${editingEsopIndices.has(index) ? 'is-editing' : 'is-readonly'}" data-index="${index}" type="text" value="${escapeHtml(holding.name)}" placeholder="Company name" ${editingEsopIndices.has(index) ? '' : 'readonly'}></td>
              <td><input class="esop-quantity profile-editable-field ${editingEsopIndices.has(index) ? 'is-editing' : 'is-readonly'}" data-index="${index}" type="number" min="0" step="1" value="${holding.quantity}" ${editingEsopIndices.has(index) ? '' : 'readonly'}></td>
              <td><span class="esop-value" data-index="${index}">Fetching...</span></td>
              <td>
                <button type="button" class="btn-secondary edit-esop-holding-btn" data-index="${index}" aria-label="${editingEsopIndices.has(index) ? 'Save' : 'Modify'} ${escapeHtml(holding.name || 'holding')}" title="${editingEsopIndices.has(index) ? 'Save changes' : 'Modify holding'}">${editingEsopIndices.has(index) ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20 6 9 17l-5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" stroke-linejoin="round"/></svg>'}</button>
                <button type="button" class="btn-secondary delete-esop-holding-btn" data-index="${index}" aria-label="Delete ${escapeHtml(holding.name || 'holding')}" title="Delete holding"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" stroke-linecap="round"/></svg></button>
              </td>
              <input class="esop-symbol" data-index="${index}" type="hidden" value="${escapeHtml(holding.symbol)}">
              <input class="esop-currency" data-index="${index}" type="hidden" value="${escapeHtml(holding.currency)}">
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
    <button type="button" id="add-esop-holding-btn" class="btn-secondary">+ Add Stock</button>
  `;
}

/**
 * Render demat holdings list
 */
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

// Event delegation for auto-populate scheme code when fund name changes.
  // Note: schemeCode now comes from mfapi lookup or user entry; name-based
  // auto-fill is no longer available (owner-specific fund names removed).
  sipForm.addEventListener('blur', (e) => {
      const target = e.target as HTMLInputElement;
      if (target.classList.contains('sip-name')) {
        // No auto-lookup: user enters schemeCode manually when needed for NAV fetch
      }
    }, true); // Use capture phase for blur event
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
      const lines = preview.issues.slice(0, 20).map((issue) => `Row ${issue.row} — ${issue.field}: ${issue.message}`);
      if (preview.issues.length > 20) lines.push(`…and ${preview.issues.length - 20} more.`);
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

      saveCloudBtn.textContent = '⏳ Saving...';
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
      const name = nameInput.value.trim();
      const amount = Number(amountInput?.value || 0);
      if (name && Number.isFinite(amount) && amount >= 0) {
        D.liabilities[`liability${index}`] = { name, amount };
      } else if (!name && amount === 0) {
        delete D.liabilities[`liability${index}`];
      } else if (name && (!Number.isFinite(amount) || amount < 0)) {
        validationErrors.push({ field: `liability-${index}`, message: 'Liability amount must be zero or greater' });
      }
    });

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

    // ==================== ESOP SECTION ====================
    const esopRows = Array.from(document.querySelectorAll('#esop-holdings-list tbody tr'));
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
    activeContext.portfolio.save(D);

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
    const ledgerTransactions = toLedgerTransactions(detailed.transactions);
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
        html += ` | Invested: ₹${Math.round(h.investedValue).toLocaleString('en-IN')}`;
        html += ` | Current: ₹${Math.round(h.marketValue).toLocaleString('en-IN')}</p>`;
      });
      const dematHoldings = result.holdings.filter(h => h.type === 'demat');
      if (dematHoldings.length) {
        html += '<h5>Demat Holdings (not imported — ISIN unavailable in summary):</h5>';
        dematHoldings.forEach(h => {
          html += `<p>${h.schemeName}: ${Math.round(h.balanceUnits)} units | Current: ₹${Math.round(h.marketValue).toLocaleString('en-IN')}</p>`;
        });
      }
      html += `<p>Format: ${kind}${kind === 'DETAILED' ? ` — ${ledgerTransactions.length} transactions will be added to the ledger` : ''}</p>`;
      for (const d of reconciliation.diagnostics) html += `<p class="form-hint">${d}</p>`;
      html += '<h5>What will change</h5>';
      html += `<p><strong>${plan.added.length}</strong> new SIP${plan.added.length === 1 ? '' : 's'}, ` +
        `<strong>${plan.updated.length}</strong> updated (units only — your monthly amount, start date and cost basis are kept), ` +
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


