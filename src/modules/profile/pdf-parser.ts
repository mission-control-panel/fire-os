import type { CasStatementKind } from '../../types/state';

export type { CasStatementKind };

export interface PDFTextItem {
  str: string;
  x: number;
  y: number;
  page: number;
}

export interface CASHolding {
  type: 'soa' | 'demat';
  identifier: string;   // folioNo (soa) or clientId (demat)
  schemeName: string;
  schemeCode: string;   // MFAPI scheme code when present in CAS row text, else ''
  investedValue: number;
  balanceUnits: number;
  navDate: string;      // YYYY-MM-DD, empty string if unavailable
  nav: number;
  marketValue: number;
  gainLossAbs: number;
  gainLossPct: number;
}

export interface CASParseResult {
  asOnDate: string;     // YYYY-MM-DD
  investor: { name: string; pan: string; email: string; mobile: string };
  holdings: CASHolding[];
  kind: CasStatementKind; // SUMMARY | DETAILED | UNKNOWN; set by detectCasKind
}

/**
 * Minimal structural surface of the globally-loaded PDF.js UMD build
 * (`/pdfjs/pdf.min.js` sets `window.pdfjsLib`). Only the members the CAS
 * parser actually touches are described here, so the dynamic global can be
 * consumed without an `any` cast. Declared globally via `src/types/window.d.ts`.
 */
export interface PdfJsTextContentItem {
  str?: string;
  transform?: number[];
}
export interface PdfJsTextContent {
  items: PdfJsTextContentItem[];
}
export interface PdfJsPage {
  getTextContent(): Promise<PdfJsTextContent>;
}
export interface PdfJsDocument {
  numPages: number;
  getPage(p: number): Promise<PdfJsPage>;
}
export interface PdfJsLib {
  getDocument(options: { data: ArrayBuffer; password?: string }): {
    promise: Promise<PdfJsDocument>;
  };
  GlobalWorkerOptions: { workerSrc: string };
}

export const TX_KEYWORD = /(purchase|sale|redemption|dividend|switch[\s-]?(in|out)|sip|instalment|exit load|stamp duty)/i;

export function rowText(items: PDFTextItem[]): { page: number; y: number; text: string }[] {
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

/**
 * Classify a CAS statement as DETAILED (transaction history present),
 * SUMMARY (holdings only) or UNKNOWN (neither recognised).
 */
export function detectCasKind(items: PDFTextItem[]): CasStatementKind {
  const text = rowText(items).map((r) => r.text).join('\n');
  const hasTxSection = /transaction/i.test(text) && TX_KEYWORD.test(text);
  const hasHoldings = /folio\s*no|client\s*id/i.test(text);
  if (hasTxSection) return 'DETAILED';
  return hasHoldings ? 'SUMMARY' : 'UNKNOWN';
}

export function parseAmount(str: string): number {
  if (!str) return 0;
  const isNeg = str.startsWith('(') && str.endsWith(')');
  const n = parseFloat(str.replace(/[()\s,]/g, '')) || 0;
  return isNeg ? -n : n;
}

export function parseDate(str: string): string {
  const MONTHS: Record<string, string> = {
    jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
    jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
  };
  const m = str.match(/(\d{2})-([A-Za-z]{3})-(\d{4})/);
  if (!m) return '';
  const month = MONTHS[m[2].toLowerCase()];
  // Fail-closed: reject unrecognized month tokens rather than emitting
  // a malformed YYYY-00-DD that passes naive format checks.
  if (!month) return '';
  return `${m[3]}-${month}-${m[1]}`;
}

function parsePct(str: string): number {
  const m = str.match(/([-+]?\d+\.?\d*)/);
  return m ? parseFloat(m[1]) : 0;
}

function groupByY(
  items: PDFTextItem[],
  tolerance = 2
): { y: number; items: PDFTextItem[] }[] {
  const rows: { y: number; items: PDFTextItem[] }[] = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    const row = rows.find(r => Math.abs(r.y - item.y) <= tolerance);
    if (row) row.items.push(item);
    else rows.push({ y: item.y, items: [item] });
  }
  return rows.sort((a, b) => b.y - a.y); // descending y = top to bottom
}

const FOLIO_RE = /^\d{5,}(-\d+)?$/;

/**
 * Pure scheme-code extraction from a table section (testable, browser-free).
 * Exposed for unit tests; parseCASStructured drives it.
 */
export function parseTableSection(
  rows: { y: number; items: PDFTextItem[] }[],
  headerRowIdx: number,
  sectionType: 'soa' | 'demat',
  xSchemeEnd: number
): CASHolding[] {
  const holdings: CASHolding[] = [];
  let current: Partial<CASHolding> | null = null;
  let pendingName = '';

  const flush = () => {
    if (current?.identifier) holdings.push(current as CASHolding);
    current = null;
  };

  for (let i = headerRowIdx + 1; i < rows.length; i++) {
    const sorted = [...rows[i].items].sort((a, b) => a.x - b.x);
    if (!sorted.length) continue;

    // "Total" row ends this section
    if (/^total$/i.test(sorted[0].str.trim())) { flush(); break; }

    const leftItems = sorted.filter(item => item.x < xSchemeEnd);
    const rightItems = sorted.filter(item => item.x >= xSchemeEnd);

    const identifierItem = leftItems.find(item => FOLIO_RE.test(item.str.trim()));

    if (!identifierItem) {
      // Text-only row: buffer it as potential scheme name (will be used if next row is folio)
      const txt = leftItems.map(i => i.str.trim()).join(' ').trim();
      // Only set if non-empty and not a header/footer
      // Headers typically have specific patterns like "Consolidated..." or date info
      const isHeader = /^(consolidated|account|statement|summary|total|folio|nav|invested|scheme|name)\s/i.test(txt)
        || /\(as on|as at\)/i.test(txt) // Date patterns
        || /page\s*\d+/i.test(txt); // Page numbers
      if (txt && !isHeader) {
        pendingName = txt;
      }
      continue;
    }

    flush();

    // Try to get scheme name from items to the right of identifier on same row
    const schemeItems = leftItems.filter(
      item => item !== identifierItem && item.x > identifierItem.x && !FOLIO_RE.test(item.str.trim())
    );

    const nameFromRow = schemeItems.map(i => i.str.trim()).join(' ').trim();

    // Combine: use nameFromRow if present (same row), otherwise use pendingName from previous row
    const combinedName = nameFromRow || pendingName;
    pendingName = '';

    // Right items: separate dates, percentages, and plain numbers
    const dateItems = rightItems.filter(i => /\d{2}-[A-Za-z]{3}-\d{4}/.test(i.str));
    const pctItems = rightItems.filter(i => i.str.includes('%'));
    const valItems = rightItems
      .filter(i => !dateItems.includes(i) && !pctItems.includes(i))
      .sort((a, b) => a.x - b.x);

    // valItems in x-order: investedValue[0], balanceUnits[1], nav[2], marketValue[3], gainLossAbs[4]
    const schemeCodeMatch = combinedName.match(/\b(\d{5,6})\b/);
    current = {
      type: sectionType,
      identifier: identifierItem.str.trim(),
      schemeName: combinedName,
      schemeCode: schemeCodeMatch ? schemeCodeMatch[1] : '',
      investedValue: parseAmount(valItems[0]?.str ?? ''),
      balanceUnits: parseAmount(valItems[1]?.str ?? ''),
      navDate: parseDate(dateItems[0]?.str ?? ''),
      nav: parseAmount(valItems[2]?.str ?? ''),
      marketValue: parseAmount(valItems[3]?.str ?? ''),
      gainLossAbs: parseAmount(valItems[4]?.str ?? ''),
      gainLossPct: parsePct(pctItems[0]?.str ?? ''),
    };
  }

  flush();
  return holdings;
}

export class CasPasswordRequiredError extends Error {
  constructor() { super('This CAS PDF is password-protected.'); this.name = 'CasPasswordRequiredError'; }
}

async function extractItems(
  arrayBuffer: ArrayBuffer,
  pdfjsLib: PdfJsLib,
  password?: string
): Promise<PDFTextItem[]> {
  let pdf: PdfJsDocument;
  try {
    pdf = await pdfjsLib.getDocument(password ? { data: arrayBuffer, password } : { data: arrayBuffer }).promise;
  } catch (err: any) {
    if (err?.name === 'PasswordException' || /password/i.test(err?.message ?? '')) throw new CasPasswordRequiredError();
    throw new Error(`Failed to load PDF: ${err instanceof Error ? err.message : 'Unknown error'}`);
  }
  const items: PDFTextItem[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    try {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (item.str?.trim() && item.transform && item.transform.length >= 6) {
          items.push({ str: item.str, x: item.transform[4], y: item.transform[5], page: p });
        }
      }
    } catch (err) {
      throw new Error(`Failed to extract text from page ${p}: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }
  return items;
}

function extractInvestorInfo(
  items: PDFTextItem[]
): CASParseResult['investor'] & { asOnDate: string } {
  const page1Rows = groupByY(items.filter(i => i.page === 1));
  let pan = '', name = '', email = '', mobile = '', asOnDate = '';

  for (const { items: rowItems } of page1Rows) {
    const text = rowItems.map(i => i.str).join(' ');
    const panM = text.match(/PAN\s*:\s*([A-Z]{5}[0-9]{4}[A-Z])/);
    if (panM) pan = panM[1];
    const mobM = text.match(/Mobile:\s*(\d+)/);
    if (mobM) mobile = mobM[1];
    const emailM = text.match(/Email:\s*(\S+)/i);
    if (emailM) email = emailM[1];
    const dateM = text.match(/\d{2}-[A-Za-z]{3}-\d{4}/);
    if (dateM && !asOnDate) asOnDate = parseDate(dateM[0]);
  }

  // Search all page 1 rows for investor name patterns
  // Look for all-caps names (typically 5-20 chars) before or near PAN
  const allPage1Text = page1Rows.map(r => r.items.map(i => i.str).join(' ')).join(' | ');

  // Look for single uppercase word that's a likely name (not company boilerplate)
  const nameMatch = allPage1Text.match(/\b([A-Z]{3,15})\b\s+\|\s+PAN\s*:/);
  if (nameMatch) {
    name = nameMatch[1];
  } else {
    // Fallback: find any all-caps word that appears alone on a line or between punctuation
    const panRowIdx = page1Rows.findIndex(r => r.items.some(i => /PAN\s*:/.test(i.str)));
    if (panRowIdx > 0) {
      // Check row before PAN row
      const prevRow = page1Rows[panRowIdx - 1].items.map(i => i.str.trim()).join(' ').trim();
      const nameFromPrev = prevRow.match(/\b([A-Z][A-Z]{2,14})\b(?:\s+\|\s*)?$/);
      if (nameFromPrev && !nameFromPrev[1].match(/PAN|EMAIL|MOBILE|CAS|CAMS|KFINTECH/i)) {
        name = nameFromPrev[1];
      }
    }
  }

  return { pan, name, email, mobile, asOnDate };
}

function parseCASStructured(items: PDFTextItem[]): CASParseResult {
  const { pan, name, email, mobile, asOnDate } = extractInvestorInfo(items);
  const holdings: CASHolding[] = [];
  const maxPage = Math.max(...items.map(i => i.page));

  for (let p = 2; p <= maxPage; p++) {
    const rows = groupByY(items.filter(i => i.page === p));

    for (let ri = 0; ri < rows.length; ri++) {
      const rowText = rows[ri].items.map(i => i.str).join(' ');
      const isSoA = /folio\s*no/i.test(rowText);
      const isDemat = /client\s*id/i.test(rowText);
      if (!isSoA && !isDemat) continue;

      // Find x_scheme_end: x of the "Invested" keyword in header region
      let xSchemeEnd = 250; // safe fallback
      for (let offset = 0; offset <= 4; offset++) {
        const checkRow = rows[ri + offset];
        if (!checkRow) break;
        const investedItem = checkRow.items.find(i => /^invested/i.test(i.str.trim()));
        if (investedItem) { xSchemeEnd = investedItem.x; break; }
      }

      const sectionHoldings = parseTableSection(rows, ri, isDemat ? 'demat' : 'soa', xSchemeEnd);
      holdings.push(...sectionHoldings);
    }
  }

  // Filter out zero-NAV holdings (balanceUnits and marketValue both 0)
  let filteredHoldings = holdings.filter(h => !(h.balanceUnits === 0 && h.marketValue === 0));

  // Deduplicate by (folio + scheme name) - keep last occurrence
  // Multiple funds can exist under same folio, so we need both to uniquely identify
  const dedupMap = new Map<string, CASHolding>();
  filteredHoldings.forEach(h => {
    const key = `${h.identifier}|${h.schemeName}`;
    dedupMap.set(key, h); // Overwrites previous, keeps last occurrence
  });
  filteredHoldings = Array.from(dedupMap.values());

  return { asOnDate, investor: { pan, name, email, mobile }, holdings: filteredHoldings, kind: detectCasKind(items) };
}

/** Pure summary-CAS parse over already-extracted positioned text (testable, browser-free). */
export function parseCASItems(items: PDFTextItem[]): CASParseResult {
  return parseCASStructured(items);
}

/** Extract positioned text items (and raw bytes) from a CAS PDF file. */
export async function extractCASItems(file: File, password?: string): Promise<{ items: PDFTextItem[]; arrayBuffer: ArrayBuffer }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async e => {
      try {
        const arrayBuffer = e.target?.result as ArrayBuffer;
        if (!arrayBuffer) { reject(new Error('Invalid file')); return; }
        const run = async () => {
          const lib = window.pdfjsLib;
          if (lib) {
            const items = await extractItems(arrayBuffer, lib, password);
            resolve({ items, arrayBuffer });
            return;
          }
          const script = document.createElement('script');
          script.src = '/pdfjs/pdf.min.js';
          script.onload = () => {
            const loaded = window.pdfjsLib;
            if (!loaded) { reject(new Error('PDF.js failed to initialize')); return; }
            loaded.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.js';
            extractItems(arrayBuffer, loaded, password)
              .then((items) => resolve({ items, arrayBuffer }))
              .catch(reject);
          };
          script.onerror = () => reject(new Error('Failed to load PDF.js'));
          document.head.appendChild(script);
        };
        await run();
      } catch (err) {
        reject(err instanceof Error ? err : new Error('PDF parsing failed'));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

export async function parseCASPDF(file: File, password?: string): Promise<CASParseResult> {
  const { items } = await extractCASItems(file, password);
  return parseCASStructured(items);
}
