/**
 * Assistant Module - Consent-driven chat with guarded write proposals.
 *
 * PR1: consent panel + read-only queries.
 * PR2: proposal diff + two-step confirm, re-auth for destructive changes,
 *      validated persist via persistPortfolioState, local audit log, undo.
 */

import type { FeatureContext } from '../../core/feature-context';
import { runAssistantTool } from '../../lib/assistant/tools';
import {
  appendAssistantAction,
  applyAssistantProposal,
  applyValidatedProposal,
  classifyProposal,
  consentScope,
  defaultConsent,
  normalizeConversationMessages,
  proposalStateFingerprint,
  queryAssistant,
  readAssistantAudit,
  readConsent,
  stripRuntime,
  toggleConsent,
  AssistantRequestError,
  type ConsentState,
  type ProposalDiffEntry,
} from '../../lib/assistant';
import {
  buildContextSummary,
  type NiftyContext,
  type SanitizedContext,
} from '../../lib/assistant/sanitize';
import { escapeHtml } from '@/lib/sanitize';
import {
  getPortfolioStorageKey,
  persistPortfolioState,
} from '../../lib/storage';
import { recordPortfolioSnapshot } from '../../lib/snapshot-history';
import { canUndoAssistantAction, recordAssistantUndo, undoLastAssistantAction } from '../../lib/assistant/undo';
import { CONFIG } from '../../lib/config';
import { getOptionalAuth } from '../../lib/firebase';
import { showToast, createModal, closeModal } from '../ui';
import './styles.css';

const SIGN_IN_MESSAGE = 'Please sign in to use the assistant.';

type DeepChatMessage = { role?: string; text?: string };
type DeepChatResponse = { text?: string; error?: string };
type DeepChatStyleValue = Record<string, string>;
type DeepChatElement = HTMLElement & {
  connect: {
    handler: (
      body: { messages: DeepChatMessage[] },
      signals: { onResponse: (response: DeepChatResponse) => void }
    ) => void;
  };
  onMessage: (body: { message: DeepChatMessage; isHistory: boolean }) => void;
  submitUserMessage: (message: { text: string }) => void;
  chatStyle?: DeepChatStyleValue;
  inputAreaStyle?: DeepChatStyleValue;
  textInput?: {
    styles?: {
      default?: DeepChatStyleValue;
      container?: DeepChatStyleValue;
      placeholder?: DeepChatStyleValue;
    };
    placeholder?: { text?: string; styles?: DeepChatStyleValue };
  };
  submitButtonStyles?: {
    submit?: { container?: { default?: DeepChatStyleValue } };
  };
  messageStyles?: {
    default?: { shared?: { bubble?: DeepChatStyleValue } };
    user?: { bubble?: DeepChatStyleValue };
    ai?: { bubble?: DeepChatStyleValue };
  };
};

// Module state
let activeContext: FeatureContext | null = null;
let consent: ConsentState = { ...defaultConsent };
let inFlight = false;
let conversationScope: string | null = null;
let pendingProposal: {
  question: string;
  proposedChanges: Record<string, unknown>;
  context: SanitizedContext;
  fingerprint: string;
  scope: string;
} | null = null;
const MAX_CONVERSATION_MESSAGES = 12;

function getScope(): string {
  return consentScope(activeContext?.state.currentUser?.uid ?? null);
}

/**
 * Current user's Firebase ID token, from the same auth the session controller uses.
 * Null when signed out (guest or guest-only deployment), in which case the assistant
 * must not fire an unauthenticated request.
 */
async function currentIdToken(): Promise<string | null> {
  const user = getOptionalAuth(CONFIG.firebaseConfig)?.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

/**
 * Whether the user has opted in to sending exact portfolio figures.
 * Defaults to false: only range buckets leave the browser until enabled.
 */
function exactFiguresEnabled(): boolean {
  return activeContext?.state.assistant?.sendExactFigures === true;
}

/** Read a resolved design token so Deep Chat (shadow DOM) follows light/dark. */
function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function applyDeepChatTheme(chat: DeepChatElement): void {
  const surface = token('--card-bg', '#ffffff');
  const raised = token('--bg-secondary', '#ffffff');
  const muted = token('--bg-tertiary', '#f8f9fa');
  const text = token('--text-primary', '#333333');
  const secondary = token('--text-secondary', '#666666');
  const border = token('--border-primary', '#dddddd');
  const accent = token('--color-primary-dark', '#d97706');
  chat.chatStyle = { backgroundColor: surface, color: text, fontFamily: 'inherit' };
  chat.inputAreaStyle = { backgroundColor: surface, borderTop: `1px solid ${border}` };
  chat.textInput = {
    styles: {
      default: { backgroundColor: raised, color: text },
      container: { backgroundColor: raised, border: `1px solid ${border}`, color: text },
      placeholder: { color: secondary },
    },
    placeholder: { text: 'Ask about your FIRE plan…', styles: { color: secondary } },
  };
  chat.submitButtonStyles = {
    submit: { container: { default: { backgroundColor: accent } } },
  };
  chat.messageStyles = {
    default: { shared: { bubble: { color: text } } },
    user: { bubble: { backgroundColor: accent, color: '#ffffff' } },
    ai: { bubble: { backgroundColor: muted, color: text } },
  };
  // Deep Chat defaults (.ai-message-text #e4e6eb) beat inline styles on
  // already-rendered bubbles, and auxiliaryStyle only applies once at render.
  // A shadow-root <style> updated on every theme change covers both cases.
  const shadow = chat.shadowRoot;
  if (shadow) {
    let styleEl = shadow.querySelector<HTMLStyleElement>('#fireos-assistant-theme');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'fireos-assistant-theme';
      shadow.appendChild(styleEl);
    }
    styleEl.textContent = [
      `.ai-message-text{background-color:${muted} !important;color:${text} !important;border:1px solid ${border} !important}`,
      `.user-message-text{background-color:${accent} !important;color:#ffffff !important}`,
      `.message-bubble{color:${text} !important;line-height:1.5 !important}`,
      `.user-message-text .message-bubble, .user-message-text{color:#ffffff !important}`,
      `#text-input-container{background-color:${raised} !important;border-color:${border} !important;color:${text} !important}`,
      `#text-input{color:${text} !important}`,
      `[contenteditable][textcolor]:empty:before{color:${secondary} !important}`,
      `::-webkit-scrollbar-thumb{background-color:${border} !important}`,
      `::-webkit-scrollbar-track{background-color:${surface} !important}`,
    ].join('\n');
  }
}

function syncConsentChrome(root: HTMLElement): void {
  const badge = root.querySelector<HTMLElement>('.assistant-mode-badge');
  if (badge) {
    badge.textContent = consent.allowWrites ? 'Writes need confirmation' : 'Read-only';
    badge.dataset.mode = consent.allowWrites ? 'writes' : 'readonly';
  }
  const writeBtn = root.querySelector<HTMLButtonElement>('#assistant-write-consent');
  if (writeBtn) {
    writeBtn.textContent = consent.allowWrites ? 'Revoke write access' : 'Agree to write access';
    writeBtn.setAttribute('aria-pressed', String(consent.allowWrites));
  }
  const warning = root.querySelector<HTMLElement>('#assistant-exact-warning');
  if (warning) warning.hidden = !exactFiguresEnabled();
}

/**
 * Initialize the assistant module: build DOM, restore consent, attach listeners.
 * The deep-chat element is imported on demand so its bundle is not part of the
 * initial page load; the DOM is built only after the element is defined.
 */
export async function initAssistantModule(
  container: HTMLElement,
  context: FeatureContext
): Promise<void> {
  activeContext = context;
  consent = readConsent(getScope());
  conversationScope = getScope();
  await import('deep-chat');
  container.innerHTML = buildAssistantHTML();
  wireListeners(container);
  refreshAuditSection();
  updateMarketFreshness(context.state);
}

/**
 * Re-render assistant UI (consent state, chat availability, audit) on tab activation.
 */
export function renderAssistant(context?: FeatureContext): void {
  if (context) activeContext = context;
  if (!activeContext) return;

  consent = readConsent(getScope());
  resetConversationForScopeChange();
  const root = document.querySelector('.assistant-wrapper');
  if (!root) return;

  const chatPanel = root.querySelector('.assistant-chat') as HTMLElement | null;
  if (chatPanel) chatPanel.style.display = 'flex';

  root.querySelectorAll<HTMLInputElement>('input[data-consent]').forEach((box) => {
    const flag = box.dataset.consent as keyof ConsentState;
    box.checked = consent[flag] === true;
  });

  const exactToggle = root.querySelector<HTMLInputElement>('#assistant-exact-figures');
  if (exactToggle) exactToggle.checked = exactFiguresEnabled();
  const shareTasksToggle = root.querySelector<HTMLInputElement>('#assistant-share-tasks');
  if (shareTasksToggle) shareTasksToggle.checked = activeContext?.state.assistant?.shareTasks === true;

  syncConsentChrome(root as HTMLElement);
  const chatEl = root.querySelector('#fireos-deep-chat') as DeepChatElement | null;
  if (chatEl) applyDeepChatTheme(chatEl);
  refreshAuditSection();
  updateMarketFreshness(activeContext.state);
}

function buildAssistantHTML(): string {
  return `
    <div class="assistant-wrapper">
      <div class="assistant-consent">
        <div>
          <strong>FIRE OS Assistant</strong>
          <span class="assistant-consent-copy">Reads enabled. Writes require approval.</span>
        </div>
        <div class="assistant-privacy-controls">
          <label class="assistant-exact-toggle">
            <input type="checkbox" id="assistant-exact-figures" ${exactFiguresEnabled() ? 'checked' : ''} />
            Send exact figures
          </label>
          <label class="assistant-exact-toggle">
            <input type="checkbox" id="assistant-share-tasks" ${activeContext?.state.assistant?.shareTasks === true ? 'checked' : ''} />
            Share task titles with the Assistant
          </label>
          <button type="button" id="assistant-write-consent" class="btn-secondary" aria-pressed="${consent.allowWrites}">
            ${consent.allowWrites ? 'Revoke write access' : 'Agree to write access'}
          </button>
        </div>
      </div>
      <p id="assistant-exact-warning" class="assistant-exact-warning" role="note" ${exactFiguresEnabled() ? '' : 'hidden'}>
        Exact figures are being sent with your questions. Turn this off to send range estimates only.
      </p>

      <div class="assistant-chat" style="display: flex">
        <div class="assistant-header">
          <div class="assistant-title-group">
            <span class="assistant-avatar" aria-hidden="true">F</span>
            <div>
              <strong>Portfolio guide</strong>
              <span>Grounded in your FIRE OS data</span>
            </div>
          </div>
          <span class="assistant-mode-badge" data-mode="${consent.allowWrites ? 'writes' : 'readonly'}">${
            consent.allowWrites ? 'Writes need confirmation' : 'Read-only'
          }</span>
        </div>
        <p id="assistant-data-freshness" class="assistant-data-freshness" aria-live="polite"></p>
        <p id="assistant-signin-gate" class="assistant-exact-warning" role="note" hidden>
          Free-text chat needs sign-in. Quick checks below run instantly on this device — no sign-in needed.
        </p>
        <div class="assistant-starters">
          <button type="button" data-assistant-tool="portfolio_summary">Net worth breakdown</button>
          <button type="button" data-assistant-tool="allocation_drift">Allocation drift</button>
          <button type="button" data-assistant-tool="emergency_runway">Emergency runway</button>
          <button type="button" data-assistant-tool="retirement_projection">Retirement projection</button>
          <button type="button" data-assistant-tool="goals_progress">Goals progress</button>
          <button type="button" data-assistant-tool="insurance_gap">Insurance gap</button>
          <button type="button" data-assistant-starter="What is the single most important next step for my FIRE plan?">Next best step (AI)</button>
          <button type="button" data-assistant-starter="How concentrated is my portfolio?">Portfolio concentration (AI)</button>
        </div>
        <deep-chat id="fireos-deep-chat"></deep-chat>
        <div class="assistant-attachments" aria-live="polite"></div>
      </div>

      <div class="assistant-audit" id="assistant-audit" style="display:none">
        <div class="assistant-audit-header">
          <h4>Audit log <span class="audit-local-badge">local only</span></h4>
          <button type="button" id="undo-assistant-btn" class="btn-undo" disabled>
            Undo last assistant change
          </button>
        </div>
        <ul class="audit-list" id="audit-list"></ul>
      </div>
    </div>
  `;
}

function wireListeners(root: HTMLElement): void {
  root.querySelector('#assistant-write-consent')?.addEventListener('click', () => {
    consent = toggleConsent(getScope(), 'allowWrites');
    showToast(`Write access ${consent.allowWrites ? 'enabled' : 'disabled'}`, 3000);
    renderAssistant();
  });

  root.querySelector('#assistant-exact-figures')?.addEventListener('change', (event) => {
    if (!activeContext) return;
    const checked = (event.target as HTMLInputElement).checked;
    activeContext.state.assistant.sendExactFigures = checked;
    activeContext.portfolio.save(activeContext.state, { sync: false });
    syncConsentChrome(root);
    showToast(
      checked
        ? 'Exact figures will be sent with assistant questions'
        : 'Only range estimates will be sent',
      3000
    );
  });

  root.querySelector('#assistant-share-tasks')?.addEventListener('change', (event) => {
    if (!activeContext) return;
    const checked = (event.target as HTMLInputElement).checked;
    activeContext.state.assistant = { ...activeContext.state.assistant, shareTasks: checked };
    activeContext.portfolio.save(activeContext.state, { sync: false });
    showToast(
      checked
        ? 'Task titles (never notes) will be sent so the Assistant can manage your task list'
        : 'Task titles will no longer be sent to the Assistant',
      3000
    );
  });

  const chat = root.querySelector('#fireos-deep-chat') as DeepChatElement | null;
  if (chat) {
    applyDeepChatTheme(chat);
    window.addEventListener('themeChanged', () => applyDeepChatTheme(chat));
    chat.connect = {
      handler: (body, signals) => {
        void handleDeepChatRequest(body.messages, signals);
      },
    };
    chat.onMessage = ({ message, isHistory }) => {
      if (!isHistory && message.role === 'user') {
        root.querySelector<HTMLElement>('.assistant-starters')?.remove();
      }
      if (isHistory || message.role !== 'ai' || !pendingProposal) return;
      const proposal = pendingProposal;
      pendingProposal = null;
      const attachments = root.querySelector('.assistant-attachments') as HTMLElement | null;
      if (attachments) renderProposalCard(attachments, proposal);
    };
  }

  root.querySelectorAll<HTMLButtonElement>('[data-assistant-starter]').forEach((button) => {
    button.addEventListener('click', () => {
      chat?.submitUserMessage({ text: button.dataset.assistantStarter ?? '' });
    });
  });

  // Instant local tools: deterministic engines on this device, no LLM call.
  root.querySelectorAll<HTMLButtonElement>('[data-assistant-tool]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!activeContext) return;
      const tool = button.dataset.assistantTool ?? '';
      const result = runAssistantTool(activeContext.state, tool);
      const attachments = root.querySelector('.assistant-attachments') as HTMLElement | null;
      if (attachments) {
        const lines = Object.entries(result.data)
          .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
          .join('\n');
        appendMessage(attachments, 'assistant-tool-result', `${tool} (${result.provenance.source}, valuation ${result.provenance.valuationStatus}):\n${lines}`);
      }
    });
  });

  // Guest gate: show sign-in note when no Firebase user (chat itself still
  // fails closed with a clear message via handleDeepChatRequest).
  void currentIdToken().then((token) => {
    const gate = root.querySelector<HTMLElement>('#assistant-signin-gate');
    if (gate) gate.hidden = token !== null;
  });

  root.querySelector('#undo-assistant-btn')?.addEventListener('click', handleUndo);
}

async function handleDeepChatRequest(
  deepChatMessages: DeepChatMessage[],
  signals: { onResponse: (response: DeepChatResponse) => void }
): Promise<void> {
  if (inFlight || !activeContext) return;
  const latest = deepChatMessages[deepChatMessages.length - 1];
  const question = latest?.text?.trim() ?? '';
  if (!question) return;

  inFlight = true;

  try {
    // Signed-out users get a prompt instead of an unauthenticated request; the
    // Worker would reject it with 401 anyway.
    const idToken = await currentIdToken();
    if (!idToken) {
      reportAssistantError(signals, SIGN_IN_MESSAGE);
      return;
    }

    // Refresh Nifty on demand, retain the last persisted value if the fetch fails,
    // and save successful data locally so later assistant requests can reuse it.
    try {
      const niftyData = await activeContext.ports.marketData.fetchNifty();
      if (niftyData) {
        activeContext.state.niftyData = niftyData;
        activeContext.state.niftyHigh = niftyData.high52w;
        activeContext.portfolio.save(activeContext.state, { sync: false });
      }
    } catch {
      // Market data is optional; continue with the last cached value if available.
    }

    const contextSummary = buildContextSummary(activeContext.state, exactFiguresEnabled());
    updateMarketFreshness(activeContext.state);
    const requestMessages = deepChatMessages
      .filter((message) => message.role === 'user' || message.role === 'ai')
      .map((message) => ({
        role: message.role === 'ai' ? ('assistant' as const) : ('user' as const),
        content: message.text ?? '',
      }))
      .filter((message) => message.content.trim());
    const normalizedMessages = normalizeConversationMessages(requestMessages).slice(-MAX_CONVERSATION_MESSAGES);
    const data = await queryAssistant(question, contextSummary, {
      sendExact: contextSummary.sendExact,
      messages: normalizedMessages,
      idToken,
    });

    const reply = data.reply || 'No reply received.';
    pendingProposal = data.proposedChanges
      ? { question, proposedChanges: data.proposedChanges, context: contextSummary, fingerprint: proposalStateFingerprint(activeContext.state), scope: getScope() }
      : null;
    signals.onResponse({ text: reply });
  } catch (err) {
    const message =
      err instanceof AssistantRequestError
        ? err.status === 401
          ? SIGN_IN_MESSAGE
          : err.message
        : err instanceof DOMException && err.name === 'AbortError'
          ? 'Request timed out.'
          : 'Could not reach the assistant service.';
    reportAssistantError(signals, message);
  } finally {
    inFlight = false;
  }
}

function reportAssistantError(
  signals: { onResponse: (response: DeepChatResponse) => void },
  message: string
): void {
  signals.onResponse({ error: message });
  const attachments = document.querySelector('.assistant-attachments') as HTMLElement | null;
  if (attachments) appendMessage(attachments, 'assistant-error', message);
  showToast(message, 5000, 'error');
}

function updateMarketFreshness(state: FeatureContext['state']): void {
  const label = document.getElementById('assistant-data-freshness');
  if (!label) return;
  const marketData = buildContextSummary(state).nifty50;
  label.textContent = marketData
    ? `Nifty 50 data: ${new Date(marketData.asOf).toLocaleString()} · ${marketData.freshness}`
    : 'Nifty 50 data unavailable';
}

function resetConversationForScopeChange(): void {
  const nextScope = getScope();
  if (conversationScope === nextScope) return;
  conversationScope = nextScope;
  pendingProposal = null;
  document.querySelector('.assistant-attachments')?.replaceChildren();
}

/* ------------------------------------------------------------------ *
 * Proposal card: human summary + field diff + two-step confirm       *
 * ------------------------------------------------------------------ */

function formatValue(value: unknown): string {
  if (value === undefined) return '(not set)';
  if (value === null) return 'null';
  if (typeof value === 'number') return value.toLocaleString('en-IN');
  if (typeof value === 'string') return value;
  // Compact shapes for structured values so a diff line stays a single,
  // scannable token instead of a JSON blob.
  if (Array.isArray(value)) {
    return value.length === 0 ? 'no items' : `${value.length} item${value.length === 1 ? '' : 's'}`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    return keys.length === 0 ? '{}' : `${keys.length} field${keys.length === 1 ? '' : 's'}`;
  }
  return String(value);
}

const HOLDING_LABELS: Record<string, string> = {
  mf: 'MF',
  sip: 'SIP',
  fd: 'FD',
  epf: 'EPF',
  esop: 'ESOP',
  bonds: 'Bonds',
  otherHoldings: 'Custom',
  demat: 'Demat',
};

/**
 * Human labels for the top-level sections that can appear in a proposal diff
 * (only ASSISTANT_WRITABLE_KEYS from lib/assistant/proposal.ts reach the card).
 */
const FIELD_LABELS: Record<string, string> = {
  profile: 'Profile',
  mf: 'MF',
  fd: 'Fixed deposits',
  epf: 'EPF',
  sip: 'SIP',
  esop: 'ESOP',
  bonds: 'Bonds',
  otherHoldings: 'Custom holdings',
  liabilities: 'Liabilities',
  demat: 'Demat',
  goals: 'Goals',
  fundBuckets: 'Fund buckets',
  watchdogRules: 'Watchdog rules',
  swpSchedule: 'SWP schedule',
  taxCalendar: 'Tax calendar',
  expenses: 'Expenses',
  completedActions: 'Completed actions',
  achievedMilestones: 'Milestones',
  insurance: 'Insurance',
  esopDetails: 'ESOP details',
  liquidationRules: 'Liquidation rules',
  todos: 'Tasks',
};

/** Preferred labels for common nested diff segments ("profile.fiTarget"). */
const NESTED_FIELD_LABELS: Record<string, string> = {
  fiTarget: 'FI target',
  annualExpenses: 'Annual expenses',
  monthlyIncome: 'Monthly income',
  age: 'Age',
  name: 'Name',
  dateOfBirth: 'Date of birth',
  taxSlabRate: 'Tax slab rate',
  assumptions: 'Assumptions',
  expectedReturn: 'Expected return',
  inflation: 'Inflation',
  withdrawalRate: 'Withdrawal rate',
  sipStepUp: 'SIP step-up',
  monthlyAmount: 'Monthly amount',
  units: 'Units',
  costBasis: 'Cost basis',
  schemeCode: 'Scheme code',
  startDate: 'Start date',
  quantity: 'Quantity',
  currentValue: 'Current value',
  amount: 'Amount',
};

function prettifySegment(segment: string): string {
  return segment.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
}

/**
 * Human-readable label for a dotted diff path:
 * "sip.sip1.monthlyAmount" → "SIP › sip1 › Monthly amount".
 * Task diffs (todos.<id>) carry the task title as the value, so they read
 * as a single "Task" label.
 */
function fieldLabel(path: string): string {
  const [top, ...rest] = path.split('.');
  if (top === 'todos') return 'Task';
  const head = FIELD_LABELS[top] ?? prettifySegment(top);
  if (rest.length === 0) return head;
  return `${head} › ${rest.map((s) => NESTED_FIELD_LABELS[s] ?? prettifySegment(s)).join(' › ')}`;
}

function holdingsLabel(summary: SanitizedContext['holdingsSummary']): string {
  const populated = Object.entries(summary)
    .filter(([, entry]) => entry.count > 0)
    .map(([key, entry]) => `${HOLDING_LABELS[key] ?? key} ${entry.count}`);
  return populated.length > 0 ? populated.join(' · ') : 'None recorded';
}

function marketLabel(nifty: NiftyContext | null): string {
  if (!nifty) return 'Nifty 50 unavailable';
  const when = new Date(nifty.asOf).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return `Nifty 50 · ${when} · ${nifty.freshness}`;
}

/**
 * Assumptions block: the sanitized context the model answered from, shown
 * beside the diff so a reviewer can judge the suggestion before confirming.
 * Ranges/bands only — never raw identifiers or unbucketed balances.
 */
function renderAssumptions(context: SanitizedContext): HTMLElement {
  const block = document.createElement('div');
  block.className = 'assistant-proposal-assumptions';

  const title = document.createElement('div');
  title.className = 'assistant-proposal-assumptions-title';
  title.textContent = 'Assumptions';
  block.appendChild(title);

  const list = document.createElement('dl');
  list.className = 'assistant-proposal-assumptions-list';
  const rows: Array<[string, string]> = [
    ['Age band', context.ageBand],
    ['Net worth', context.netWorthRange],
    ['FI target', context.fiTargetRange],
    ['Annual expenses', context.profileMasked.monthlyExpenses],
    ['Retirement outlook', `${context.retirementProjection.status} · eligible ${context.retirementProjection.fireEligibleCorpusRange}`],
    ['Safety runway', `${context.safety.runway} · accessible ${context.safety.accessibleValueRange}`],
    ['Crash / drift', `${context.safety.crashStatus} · ${context.safety.driftActions === 'unavailable' ? 'drift unavailable' : `${context.safety.driftActions} action(s)`}`],
    ['Holdings', holdingsLabel(context.holdingsSummary)],
    ['Market data', marketLabel(context.nifty50)],
    ['Precision', context.sendExact ? 'Exact figures sent' : 'Range estimates only'],
  ];
  for (const [label, value] of rows) {
    const term = document.createElement('dt');
    term.textContent = label;
    const detail = document.createElement('dd');
    detail.textContent = value;
    list.append(term, detail);
  }
  block.appendChild(list);

  const note = document.createElement('p');
  note.className = 'assistant-proposal-assumptions-note';
  note.textContent = 'Captured with this proposal from your local data.';
  block.appendChild(note);

  return block;
}

function renderProposalCard(
  messages: HTMLElement,
  proposal: { question: string; proposedChanges: Record<string, unknown>; context: SanitizedContext; fingerprint: string; scope: string }
): void {
  if (!activeContext) return;
  const { question, proposedChanges, context } = proposal;

  const validation = applyAssistantProposal(activeContext.state, proposedChanges);

  const card = document.createElement('div');
  card.className = 'assistant-proposal';

  if (!validation.ok) {
    card.innerHTML = '';
    card.appendChild(document.createTextNode('Assistant proposed a change that failed validation.'));
    const detail = document.createElement('div');
    detail.className = 'assistant-proposal-invalid';
    detail.textContent = validation.reason;
    card.appendChild(detail);
    messages.appendChild(card);
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff: [],
      decision: 'validation-failed',
      cloudSaved: false,
      notes: [validation.reason],
    });
    messages.scrollTop = messages.scrollHeight;
    return;
  }

  if (!consent.allowWrites) {
    appendMessage(
      messages,
      'assistant-proposal-notice',
      'Assistant proposed changes. Agree to write access to review and confirm them.'
    );
    return;
  }

  const { diff } = validation;
  const analysis = classifyProposal(activeContext.state, proposedChanges);

  const summary = document.createElement('div');
  summary.className = 'assistant-proposal-summary';
  summary.textContent = `Proposed changes (${diff.length} field${diff.length === 1 ? '' : 's'}):`;
  card.appendChild(summary);

  const list = document.createElement('ul');
  list.className = 'assistant-proposal-diff';
  for (const entry of diff) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'diff-label';
    label.textContent = fieldLabel(entry.path);
    const path = document.createElement('code');
    path.textContent = entry.path;
    const before = document.createElement('span');
    before.className = 'diff-before';
    before.textContent = formatValue(entry.before);
    const arrow = document.createElement('span');
    arrow.className = 'diff-arrow';
    arrow.textContent = ' → ';
    const after = document.createElement('span');
    after.className = 'diff-after';
    after.textContent = formatValue(entry.after);
    item.append(label, path, before, arrow, after);
    list.appendChild(item);
  }
  card.appendChild(list);
  card.appendChild(renderAssumptions(context));

  if (analysis.requiresReauth) {
    const warn = document.createElement('div');
    warn.className = 'assistant-proposal-warning';
    warn.textContent = `Re-authentication required: ${analysis.reasons.join('; ')}`;
    card.appendChild(warn);
  }

  const cloudRow = document.createElement('label');
  cloudRow.className = 'assistant-proposal-cloud';
  const cloudCheck = document.createElement('input');
  cloudCheck.type = 'checkbox';
  cloudCheck.id = 'assistant-cloud-save';
  cloudCheck.checked = Boolean(activeContext.state.currentUser?.uid);
  cloudCheck.disabled = !activeContext.state.currentUser?.uid;
  const cloudText = document.createElement('span');
  cloudText.textContent = activeContext.state.currentUser?.uid
    ? 'Save to cloud after confirm'
    : 'Sign in to enable cloud save (local save only)';
  cloudRow.append(cloudCheck, cloudText);
  card.appendChild(cloudRow);

  const actions = document.createElement('div');
  actions.className = 'assistant-proposal-actions';
  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'button';
  confirmBtn.className = 'btn-confirm';
  confirmBtn.textContent = 'Confirm changes';
  const rejectBtn = document.createElement('button');
  rejectBtn.type = 'button';
  rejectBtn.className = 'btn-reject';
  rejectBtn.textContent = 'Reject';
  actions.append(confirmBtn, rejectBtn);
  card.appendChild(actions);

  rejectBtn.addEventListener('click', () => {
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff,
      decision: 'rejected',
      cloudSaved: false,
    });
    card.remove();
    appendMessage(messages, 'assistant-note', 'Proposal rejected. Nothing was changed.');
    refreshAuditSection();
  });

  confirmBtn.addEventListener('click', () => {
    confirmBtn.disabled = true;
    rejectBtn.disabled = true;
    const cloudSave = cloudCheck.checked && Boolean(activeContext?.state.currentUser?.uid);
    if (analysis.requiresReauth) {
      openReauthGate(analysis.reasons, (passed) => {
        if (!passed) {
          confirmBtn.disabled = false;
          rejectBtn.disabled = false;
          appendAssistantAction(getScope(), {
            question: question.slice(0, 200),
            diff,
            decision: 'reauth-required',
            cloudSaved: false,
            notes: analysis.reasons,
          });
          refreshAuditSection();
          return;
        }
        void commitProposal(card, messages, question, proposedChanges, diff, cloudSave, proposal.fingerprint, proposal.scope);
      });
    } else {
      void commitProposal(card, messages, question, proposedChanges, diff, cloudSave, proposal.fingerprint, proposal.scope);
    }
  });

  messages.appendChild(card);
  messages.scrollTop = messages.scrollHeight;
}

/**
 * Re-authentication gate for destructive/high-value changes.
 * Google users: popup. Password users: password prompt. Guests: typed CONFIRM.
 */
function openReauthGate(reasons: string[], onResult: (passed: boolean) => void): void {
  const provider = activeContext?.state.currentUser ? reauthProviderFor() : null;
  const reasonsHtml = reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('');

  if (provider === 'google.com') {
    createModal(
      'Re-authentication required',
      `<p>This change is destructive or high-value and requires re-authentication:</p>
       <ul>${reasonsHtml}</ul>`,
      [
        { label: 'Cancel', onClick: () => { closeModal(); onResult(false); } },
        {
          label: 'Re-authenticate with Google',
          isPrimary: true,
          onClick: () => {
            void (async () => {
              const { reauthenticateGoogle } = await import('../../lib/assistant/reauth');
              const result = await reauthenticateGoogle();
              closeModal();
              onResult(result.ok);
              if (!result.ok) showToast(result.reason, 5000, 'error');
            })();
          },
        },
      ],
      { html: true },
    );
    return;
  }

  if (provider === 'password') {
    createModal(
      'Re-authentication required',
      `<p>This change is destructive or high-value. Re-enter your password:</p>
       <ul>${reasonsHtml}</ul>
       <input type="password" id="reauth-password" placeholder="Password"
              style="width:100%;padding:0.6rem;border-radius:6px;border:1px solid #555;background:#1a1a1a;color:#fff;">`,
      [
        { label: 'Cancel', onClick: () => { closeModal(); onResult(false); } },
        {
          label: 'Re-authenticate',
          isPrimary: true,
          onClick: () => {
            const pw = (document.getElementById('reauth-password') as HTMLInputElement | null)?.value ?? '';
            if (!pw) return;
            void (async () => {
              const { reauthenticatePassword } = await import('../../lib/assistant/reauth');
              const result = await reauthenticatePassword(pw);
              closeModal();
              onResult(result.ok);
              if (!result.ok) showToast(result.reason, 5000, 'error');
            })();
          },
        },
      ],
      { html: true },
    );
    const pwField = document.getElementById('reauth-password') as HTMLInputElement | null;
    pwField?.focus();
    return;
  }

  // Guest / no account: typed confirmation phrase
  createModal(
    'Confirm destructive change',
    `<p>This change is destructive or high-value:</p>
     <ul>${reasonsHtml}</ul>
     <p>Type <strong>CONFIRM</strong> to proceed. The change is saved locally only.</p>
     <input type="text" id="reauth-phrase" placeholder="CONFIRM"
            style="width:100%;padding:0.6rem;border-radius:6px;border:1px solid #555;background:#1a1a1a;color:#fff;">`,
    [
      { label: 'Cancel', onClick: () => { closeModal(); onResult(false); } },
      {
        label: 'Confirm',
        isPrimary: true,
        onClick: () => {
          const value = (document.getElementById('reauth-phrase') as HTMLInputElement | null)?.value ?? '';
          closeModal();
          onResult(value.trim().toUpperCase() === 'CONFIRM');
        },
      },
    ],
    { html: true },
  );
}

function reauthProviderFor(): 'google.com' | 'password' | null {
  const user = activeContext?.state.currentUser;
  if (!user) return null;
  const providerId = user.providerData?.[0]?.providerId;
  if (providerId === 'google.com') return 'google.com';
  if (providerId === 'password') return 'password';
  return null;
}

/**
 * Final write step: snapshot → validate → apply → persist → audit.
 */
async function commitProposal(
  card: HTMLElement,
  messages: HTMLElement,
  question: string,
  proposedChanges: Record<string, unknown>,
  diff: ProposalDiffEntry[],
  cloudSave: boolean,
  expectedFingerprint: string,
  expectedScope: string
): Promise<void> {
  if (!activeContext) return;
  const state = activeContext.state;

  if (!readConsent(getScope()).allowWrites) {
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff,
      decision: 'validation-failed',
      cloudSaved: false,
      notes: ['Write consent was revoked after the proposal review.'],
    });
    card.remove();
    appendMessage(messages, 'assistant-note', 'Write access was revoked; nothing was changed.');
    refreshAuditSection();
    return;
  }

  if (getScope() !== expectedScope || proposalStateFingerprint(state) !== expectedFingerprint) {
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff,
      decision: 'validation-failed',
      cloudSaved: false,
      notes: ['Proposal is stale because portfolio state changed after review.'],
    });
    card.remove();
    appendMessage(messages, 'assistant-note', 'Proposal is stale; nothing was changed. Ask the assistant again.');
    refreshAuditSection();
    return;
  }

  const validation = applyAssistantProposal(state, proposedChanges);
  if (!validation.ok) {
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff,
      decision: 'validation-failed',
      cloudSaved: false,
      notes: [validation.reason],
    });
    showToast(validation.reason, 5000, 'error');
    refreshAuditSection();
    return;
  }

  // Snapshot pre-change state so Undo works even before saveData runs
  const storageKey = getPortfolioStorageKey();
  const beforeSnapshot = stripRuntime(state);
  if (!storageKey || !recordAssistantUndo(storageKey, beforeSnapshot, proposalStateFingerprint(validation.candidate))) {
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff,
      decision: 'validation-failed',
      cloudSaved: false,
      notes: ['Assistant undo storage is unavailable; nothing was changed.'],
    });
    card.remove();
    appendMessage(messages, 'assistant-note', 'Assistant undo is unavailable; nothing was changed.');
    refreshAuditSection();
    return;
  }
  if (storageKey) recordPortfolioSnapshot(storageKey, beforeSnapshot);

  applyValidatedProposal(state, proposedChanges);

  try {
    if (cloudSave) {
      await persistPortfolioState(state, { awaitCloud: true });
    } else {
      persistPortfolioState(state);
    }
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff,
      decision: 'confirmed',
      cloudSaved: cloudSave,
    });
    card.remove();
    appendMessage(
      messages,
      'assistant-success',
      cloudSave
        ? 'Changes confirmed and saved to cloud.'
        : 'Changes confirmed and saved locally.'
    );
    showToast('Assistant change applied', 3000, 'success');
  } catch (err) {
    appendAssistantAction(getScope(), {
      question: question.slice(0, 200),
      diff,
      decision: 'save-failed',
      cloudSaved: false,
      notes: [err instanceof Error ? err.message : 'Save failed'],
    });
    showToast('Cloud save failed; local change kept. Use Undo if needed.', 6000, 'error');
    appendMessage(messages, 'assistant-error', 'Cloud save failed; local change kept.');
  }

  refreshAuditSection();
}

/* ------------------------------------------------------------------ *
 * Audit log + undo                                                    *
 * ------------------------------------------------------------------ */

function refreshAuditSection(): void {
  const section = document.getElementById('assistant-audit');
  const list = document.getElementById('audit-list') as HTMLUListElement | null;
  const undoBtn = document.getElementById('undo-assistant-btn') as HTMLButtonElement | null;
  if (!section || !list || !undoBtn) return;

  const entries = readAssistantAudit(getScope());
  if (entries.length === 0) {
    section.style.display = 'none';
    return;
  }
  section.style.display = 'block';

  list.innerHTML = '';
  for (const entry of [...entries].reverse()) {
    const item = document.createElement('li');
    item.className = `audit-entry audit-${entry.decision}`;
    const time = new Date(entry.timestamp).toLocaleString();
    const badge = document.createElement('span');
    badge.className = 'audit-badge';
    badge.textContent = entry.decision;
    const meta = document.createElement('span');
    meta.className = 'audit-meta';
    meta.textContent = `${time} · ${entry.diff.length} field${entry.diff.length === 1 ? '' : 's'}${
      entry.cloudSaved ? ' · cloud' : ''
    }`;
    const q = document.createElement('div');
    q.className = 'audit-question';
    q.textContent = entry.question;
    item.append(badge, meta, q);
    if (entry.notes?.length) {
      const notes = document.createElement('div');
      notes.className = 'audit-notes';
      notes.textContent = entry.notes.join('; ');
      item.appendChild(notes);
    }
    list.appendChild(item);
  }

  const storageKey = getPortfolioStorageKey();
  undoBtn.disabled = !storageKey || !activeContext || !canUndoAssistantAction(storageKey, activeContext.state);
}

async function handleUndo(): Promise<void> {
  if (!activeContext) return;
  const state = activeContext.state;
  const storageKey = getPortfolioStorageKey();
  if (!storageKey || !undoLastAssistantAction(storageKey, state)) {
    showToast('The last assistant change is no longer undoable because the portfolio changed.', 4000, 'warning');
    return;
  }
  try {
    await activeContext.portfolio.save(state);
    showToast('Last assistant change undone', 3000, 'success');
  } catch {
    showToast('Undo applied locally; cloud sync failed.', 5000, 'error');
  }
  refreshAuditSection();
}

/* ------------------------------------------------------------------ *
 * Helpers                                                             *
 * ------------------------------------------------------------------ */

function appendMessage(container: HTMLElement, className: string, text: string): HTMLElement {
  const div = document.createElement('div');
  div.className = className;
  if (className === 'assistant-reply') {
    renderAssistantMarkdown(div, text);
  } else {
    div.textContent = text;
  }
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
  return div;
}

function renderAssistantMarkdown(container: HTMLElement, text: string): void {
  const lines = text.split(/\r?\n/);
  let list: HTMLUListElement | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      list = null;
      continue;
    }

    const bullet = trimmed.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      if (!list) {
        list = document.createElement('ul');
        container.appendChild(list);
      }
      const item = document.createElement('li');
      appendInlineMarkdown(item, bullet[1]);
      list.appendChild(item);
      continue;
    }

    list = null;
    const paragraph = document.createElement(trimmed.startsWith('#') ? 'h3' : 'p');
    appendInlineMarkdown(paragraph, trimmed.replace(/^#{1,3}\s+/, ''));
    container.appendChild(paragraph);
  }
}

function appendInlineMarkdown(container: HTMLElement, text: string): void {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  for (const part of parts) {
    if (part.startsWith('**') && part.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      container.appendChild(strong);
    } else if (part.startsWith('`') && part.endsWith('`')) {
      const code = document.createElement('code');
      code.textContent = part.slice(1, -1);
      container.appendChild(code);
    } else {
      container.appendChild(document.createTextNode(part));
    }
  }
}

