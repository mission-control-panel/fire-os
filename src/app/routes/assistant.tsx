/**
 * Assistant workspace (native React).
 *
 * Connects:
 *   - Real Firebase Auth state + ID token Bearer header
 *   - Existing Worker API proxy (VITE_ASSISTANT_API_URL /api/assistant/query)
 *   - 7 instant on-device deterministic tools (same engines as Dashboard/Insurance/Goals/Plan)
 *   - Consent toggles, field-level proposal diff review, destructive re-auth, undo & audit log
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  PaperPlaneTiltIcon,
  ShieldCheckIcon,
  SparkleIcon,
  WrenchIcon,
  XIcon,
} from '@phosphor-icons/react';
import { appState } from '@/lib/appState';
import { CONFIG } from '@/lib/config';
import { getOptionalAuth } from '@/lib/firebase';
import { getPortfolioStorageKey, persistPortfolioState } from '@/lib/storage';
import { recordPortfolioSnapshot } from '@/lib/snapshot-history';
import { fetchNifty } from '@/modules/api/nifty';
import { showToast } from '@/modules/ui/Toast';
import {
  AssistantRequestError,
  normalizeConversationMessages,
  queryAssistant,
  type AssistantConversationMessage,
  type AssistantProvider,
} from '@/lib/assistant/client';
import { buildContextSummary } from '@/lib/assistant/sanitize';
import { ASSISTANT_TOOL_NAMES, runAssistantTool, type AssistantToolName, type ToolResult } from '@/lib/assistant/tools';
import {
  applyAssistantProposal,
  applyValidatedProposal,
  classifyProposal,
  proposalStateFingerprint,
  stripRuntime,
  type DestructiveAnalysis,
  type ProposalDiffEntry,
} from '@/lib/assistant/proposal';
import { consentScope, readConsent, toggleConsent, type ConsentState } from '@/lib/assistant/consent';
import { appendAssistantAction, readAssistantAudit, type AssistantActionEntry } from '@/lib/assistant/audit';
import { canUndoAssistantAction, recordAssistantUndo, undoLastAssistantAction } from '@/lib/assistant/undo';
import { currentSignInProvider, reauthenticateGoogle, reauthenticatePassword } from '@/lib/assistant/reauth';
import { usePortfolioSaved } from '@/app/providers';
import {
  Alert,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Dialog,
  EmptyState,
  Input,
  StatusBadge,
} from '@/app/ui';
import { AssistantMarkdown, TOOL_META, ToolResultView } from './assistant-tool-view';

interface PendingProposal {
  question: string;
  rawProposal: Record<string, unknown>;
  diff: ProposalDiffEntry[];
  analysis: DestructiveAnalysis;
  stateFingerprint: string;
}

interface ChatMessage extends AssistantConversationMessage {
  provider?: AssistantProvider;
  model?: string;
}

function providerCaption(msg: ChatMessage): string | null {
  if (msg.role !== 'assistant' || !msg.provider) return null;
  if (msg.provider === 'workers-ai') {
    return `Workers AI · ${msg.model ? msg.model.split('/').pop() : 'glm-4.7-flash'}`;
  }
  return 'OpenRouter fallback · free router';
}

const STARTER_PROMPTS = [
  'Summarize my net worth, liquidity runway, and key gaps.',
  'Am I on track for my FIRE target with my current SIP and assumptions?',
  'Check my term and health insurance coverage against my household need.',
  'What are my highest-priority rebalancing or task items right now?',
];

function formatValue(val: unknown): string {
  if (val === undefined) return '(removed)';
  if (val === null) return 'null';
  if (typeof val === 'number') return val.toLocaleString('en-IN');
  if (typeof val === 'string' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function AssistantRoute() {
  usePortfolioSaved();
  const auth = useMemo(() => getOptionalAuth(CONFIG.firebaseConfig), []);
  const [user, setUser] = useState<User | null>(() => auth?.currentUser ?? null);
  const [authReady, setAuthReady] = useState<boolean>(() => !auth);
  const [, forceRefresh] = useState(0);

  const scope = consentScope(user?.uid);
  const [consent, setConsent] = useState<ConsentState>(() => readConsent(consentScope(auth?.currentUser?.uid)));
  const [audit, setAudit] = useState<AssistantActionEntry[]>(() => readAssistantAudit(consentScope(auth?.currentUser?.uid)));

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pendingProposal, setPendingProposal] = useState<PendingProposal | null>(null);
  const [cloudSaveOnConfirm, setCloudSaveOnConfirm] = useState(true);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthConfirmText, setReauthConfirmText] = useState('');
  const [reauthError, setReauthError] = useState<string | null>(null);
  const [reauthBusy, setReauthBusy] = useState(false);

  const [activeTool, setActiveTool] = useState<AssistantToolName>('portfolio_summary');
  const [toolResult, setToolResult] = useState<ToolResult>(() => runAssistantTool(appState, 'portfolio_summary'));

  const endRef = useRef<HTMLDivElement>(null);
  const apiBase = (import.meta.env.VITE_ASSISTANT_API_URL ?? '').trim();
  const hasApiConfig = Boolean(apiBase);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      const nextScope = consentScope(nextUser?.uid);
      setConsent(readConsent(nextScope));
      setAudit(readAssistantAudit(nextScope));
      setAuthReady(true);
    });
    return unsub;
  }, [auth]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending, pendingProposal]);

  const contextSnapshot = useMemo(
    () => buildContextSummary(appState, appState.assistant?.sendExactFigures === true),
    [appState._lastSavedAt, toolResult, consent],
  );

  const storageKey = getPortfolioStorageKey();
  const canUndo = storageKey ? canUndoAssistantAction(storageKey, appState) : false;

  const runTool = (name: AssistantToolName) => {
    setActiveTool(name);
    setToolResult(runAssistantTool(appState, name));
  };

  const toggleSendExact = () => {
    appState.assistant = {
      ...appState.assistant,
      sendExactFigures: !(appState.assistant?.sendExactFigures === true),
    };
    persistPortfolioState(appState);
    forceRefresh((n) => n + 1);
  };

  const toggleShareTasks = () => {
    appState.assistant = {
      ...appState.assistant,
      shareTasks: !(appState.assistant?.shareTasks === true),
    };
    persistPortfolioState(appState);
    forceRefresh((n) => n + 1);
  };

  const handleToggleWriteConsent = () => {
    const next = toggleConsent(scope, 'allowWrites');
    setConsent(next);
    if (!next.allowWrites && pendingProposal) {
      setPendingProposal(null);
      showToast('Write access revoked; pending proposal cleared.', 3000);
    }
  };

  const handleUndo = () => {
    if (!storageKey) return;
    if (undoLastAssistantAction(storageKey, appState)) {
      persistPortfolioState(appState);
      setToolResult(runAssistantTool(appState, activeTool));
      forceRefresh((n) => n + 1);
      showToast('Undid last assistant change.', 3000);
    } else {
      showToast('Cannot undo because portfolio state changed since that edit.', 3500);
    }
  };

  const sendMessage = async (rawQuestion?: string) => {
    const question = (rawQuestion ?? input).trim();
    if (!question || sending) return;
    setError(null);

    if (!user) {
      setError('Sign in to chat with the AI assistant. All 7 on-device tools on the right work immediately in guest mode.');
      return;
    }

    const nextMessages: AssistantConversationMessage[] = [...messages, { role: 'user', content: question }];
    setMessages(nextMessages);
    if (!rawQuestion) setInput('');
    setSending(true);

    try {
      // Refresh Nifty 50 softly so market context is fresh without blocking chat on failure.
      try {
        const freshNifty = await fetchNifty();
        if (freshNifty) {
          appState.niftyData = freshNifty;
          appState.niftyHigh = freshNifty.high52w;
        }
      } catch {
        // Keep existing cached market snapshot.
      }

      const sendExact = appState.assistant?.sendExactFigures === true;
      const summary = buildContextSummary(appState, sendExact);
      const idToken = await user.getIdToken();
      const conversation = normalizeConversationMessages(nextMessages);

      const response = await queryAssistant(question, summary, {
        sendExact,
        idToken,
        messages: conversation,
      });

      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: response.reply || 'No response received from the assistant service.',
          ...(response.provider ? { provider: response.provider } : {}),
          ...(response.model ? { model: response.model } : {}),
        },
      ]);

      if (response.proposedChanges) {
        if (!readConsent(scope).allowWrites) {
          showToast('Assistant suggested changes, but write access is off. Enable "Allow proposed writes" to review them.', 4000);
        } else {
          const validation = applyAssistantProposal(appState, response.proposedChanges);
          if (!validation.ok) {
            appendAssistantAction(scope, {
              question: question.slice(0, 200),
              diff: [],
              decision: 'validation-failed',
              cloudSaved: false,
              notes: [validation.reason],
            });
            setAudit(readAssistantAudit(scope));
            setError(`Assistant proposal rejected: ${validation.reason}`);
          } else if (validation.diff.length > 0) {
            setPendingProposal({
              question,
              rawProposal: response.proposedChanges,
              diff: validation.diff,
              analysis: classifyProposal(appState, response.proposedChanges),
              stateFingerprint: proposalStateFingerprint(appState),
            });
          }
        }
      }
    } catch (err) {
      if (err instanceof AssistantRequestError) {
        setError(
          err.status === 401
            ? 'Your sign-in session expired or was rejected by the assistant API. Please sign out and sign back in.'
            : err.status === 404
              ? 'Assistant API endpoint not found. Configure VITE_ASSISTANT_API_URL to point to your deployed Worker.'
              : err.status === 429
                ? 'The assistant is temporarily rate-limited. Please wait a moment and try again — all 7 on-device tools work normally.'
                : err.message,
        );
      } else if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Assistant request timed out. Please try again in a moment.');
      } else if (!hasApiConfig) {
        setError(
          'Assistant API URL is not configured (VITE_ASSISTANT_API_URL). You can still run all 7 on-device tools on the right.',
        );
      } else {
        setError(
          `Could not reach the assistant Worker (${apiBase}). Verify the Worker is deployed and allows this origin (${window.location.origin}) in ALLOWED_ORIGIN.`,
        );
      }
    } finally {
      setSending(false);
    }
  };

  const commitProposal = async (proposal: PendingProposal) => {
    if (!readConsent(scope).allowWrites) {
      setError('Write consent was revoked before confirming.');
      setPendingProposal(null);
      return;
    }
    if (proposalStateFingerprint(appState) !== proposal.stateFingerprint) {
      setError('Your portfolio changed since this proposal was generated. Ask again to review a fresh diff.');
      setPendingProposal(null);
      return;
    }
    const recheck = applyAssistantProposal(appState, proposal.rawProposal);
    if (!recheck.ok) {
      appendAssistantAction(scope, {
        question: proposal.question.slice(0, 200),
        diff: proposal.diff,
        decision: 'validation-failed',
        cloudSaved: false,
        notes: [recheck.reason],
      });
      setAudit(readAssistantAudit(scope));
      setError(`Proposal failed validation: ${recheck.reason}`);
      setPendingProposal(null);
      return;
    }

    const beforeSnapshot = JSON.parse(JSON.stringify(stripRuntime(appState))) as Record<string, unknown>;
    const key = getPortfolioStorageKey();
    if (key) {
      recordPortfolioSnapshot(key, beforeSnapshot);
    }

    applyValidatedProposal(appState, proposal.rawProposal);
    const shouldCloudSave = Boolean(user && cloudSaveOnConfirm);
    try {
      if (shouldCloudSave) {
        await persistPortfolioState(appState, { sync: true, awaitCloud: true });
      } else {
        persistPortfolioState(appState, { sync: false });
      }
      if (key) {
        recordAssistantUndo(key, beforeSnapshot, proposalStateFingerprint(appState));
      }
      appendAssistantAction(scope, {
        question: proposal.question.slice(0, 200),
        diff: recheck.diff,
        decision: 'confirmed',
        cloudSaved: shouldCloudSave,
      });
      setAudit(readAssistantAudit(scope));
      setPendingProposal(null);
      setToolResult(runAssistantTool(appState, activeTool));
      forceRefresh((n) => n + 1);
      showToast(shouldCloudSave ? 'Applied and saved to cloud.' : 'Applied locally.', 3000);
    } catch {
      appendAssistantAction(scope, {
        question: proposal.question.slice(0, 200),
        diff: recheck.diff,
        decision: 'save-failed',
        cloudSaved: false,
        notes: ['Failed to save confirmed changes.'],
      });
      setAudit(readAssistantAudit(scope));
      setError('Changes were applied locally, but saving to cloud failed.');
      setPendingProposal(null);
    }
  };

  const handleConfirmProposal = async () => {
    if (!pendingProposal) return;
    if (pendingProposal.analysis.requiresReauth) {
      setReauthError(null);
      setReauthPassword('');
      setReauthConfirmText('');
      setReauthOpen(true);
      return;
    }
    await commitProposal(pendingProposal);
  };

  const handleRejectProposal = () => {
    if (!pendingProposal) return;
    appendAssistantAction(scope, {
      question: pendingProposal.question.slice(0, 200),
      diff: pendingProposal.diff,
      decision: 'rejected',
      cloudSaved: false,
    });
    setAudit(readAssistantAudit(scope));
    setPendingProposal(null);
    showToast('Proposed changes rejected.', 2500);
  };

  const handleReauthSubmit = async () => {
    if (!pendingProposal) return;
    setReauthBusy(true);
    setReauthError(null);
    const provider = currentSignInProvider();
    try {
      if (provider === 'google.com') {
        const res = await reauthenticateGoogle();
        if (!res.ok) {
          setReauthError(res.reason);
          return;
        }
      } else if (provider === 'password') {
        const res = await reauthenticatePassword(reauthPassword);
        if (!res.ok) {
          setReauthError(res.reason);
          return;
        }
      } else if (reauthConfirmText.trim().toUpperCase() !== 'CONFIRM') {
        setReauthError('Type CONFIRM to authorize this high-impact change.');
        return;
      }
      setReauthOpen(false);
      await commitProposal(pendingProposal);
    } finally {
      setReauthBusy(false);
    }
  };

  const nifty = contextSnapshot.nifty50;
  const provider = currentSignInProvider();

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
            Assistant
          </h1>
          <p className="mt-1 text-sm text-(--color-muted-foreground)">
            Engine-grounded answers from your portfolio, with explicit consent for any edits.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge variant={consent.allowWrites ? 'warning' : 'neutral'}>
            {consent.allowWrites ? 'Writes need confirmation' : 'Read-only'}
          </StatusBadge>
          <StatusBadge variant={nifty?.freshness === 'fresh' ? 'positive' : 'neutral'}>
            {nifty ? `Nifty ${Math.round(nifty.level).toLocaleString('en-IN')} · ${nifty.freshness}` : 'Nifty unavailable'}
          </StatusBadge>
          {canUndo && (
            <Button variant="secondary" size="sm" onClick={handleUndo}>
              <ArrowCounterClockwiseIcon aria-hidden size={14} className="mr-1.5" />
              Undo last change
            </Button>
          )}
        </div>
      </div>

      {!authReady ? (
        <Card>
          <CardBody>
            <p className="text-sm text-(--color-muted-foreground)">Checking sign-in status…</p>
          </CardBody>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.45fr_1fr]">
          {/* Left: Conversational workspace */}
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="flex flex-col">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SparkleIcon aria-hidden size={18} className="text-(--color-primary)" />
                  <CardTitle>Chat</CardTitle>
                </div>
                <span className="text-xs text-(--color-muted-foreground)">
                  {user ? `Signed in as ${user.email ?? 'Account'}` : 'Guest mode · tools available'}
                </span>
              </CardHeader>
              <CardBody className="flex flex-col gap-4">
                {!user && (
                  <Alert type="info">
                    Sign in using the header button to enable cloud AI chat. Your 7 deterministic portfolio tools work offline in guest mode.
                  </Alert>
                )}
                {user && !hasApiConfig && (
                  <Alert type="warning">
                    <code>VITE_ASSISTANT_API_URL</code> is not set in this environment, so requests go to same-origin <code>/api/assistant/query</code>. Use the on-device tools on the right anytime.
                  </Alert>
                )}
                {error && <Alert type="error">{error}</Alert>}

                <div
                  aria-live="polite"
                  className="flex min-h-[300px] max-h-[460px] flex-col gap-3 overflow-y-auto rounded-lg border border-(--color-border) bg-(--color-background) p-4"
                >
                  {messages.length === 0 ? (
                    <EmptyState
                      reason="Ask about your portfolio"
                      benefit="Your message uses the exact same net worth, retirement, safety, and insurance engines shown in the app."
                    />
                  ) : (
                    messages.map((msg, idx) => {
                      const caption = providerCaption(msg);
                      return (
                        <div
                          key={idx}
                          className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                        >
                          <div
                            className={`max-w-[88%] rounded-lg px-3.5 py-2.5 text-sm ${
                              msg.role === 'user'
                                ? 'bg-(--color-primary) text-(--color-on-primary)'
                                : 'border border-(--color-border) bg-(--color-surface-raised) text-(--color-foreground)'
                            }`}
                          >
                            {msg.role === 'user' ? (
                              <p className="whitespace-pre-wrap">{msg.content}</p>
                            ) : (
                              <AssistantMarkdown content={msg.content} />
                            )}
                          </div>
                          {caption && (
                            <span className="mt-1 px-1 text-[11px] text-(--color-muted-foreground)">
                              {caption}
                            </span>
                          )}
                        </div>
                      );
                    })
                  )}
                  {sending && (
                    <div className="flex justify-start">
                      <div className="rounded-lg border border-(--color-border) bg-(--color-surface-raised) px-3.5 py-2 text-xs text-(--color-muted-foreground)">
                        Thinking with your latest portfolio snapshot…
                      </div>
                    </div>
                  )}
                  <div ref={endRef} />
                </div>

                {/* Starter prompts */}
                <div className="flex flex-wrap gap-2">
                  {STARTER_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={sending}
                      onClick={() => sendMessage(prompt)}
                      className="cursor-pointer rounded-md border border-(--color-border) bg-(--color-surface-raised) px-2.5 py-1.5 text-left text-xs text-(--color-muted-foreground) transition-colors hover:border-(--color-primary) hover:text-(--color-foreground) disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>

                {/* Composer */}
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage();
                  }}
                >
                  <Input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Ask a question about your finances…"
                    aria-label="Message assistant"
                    disabled={sending}
                    className="flex-1"
                  />
                  <Button type="submit" disabled={sending || !input.trim()}>
                    <PaperPlaneTiltIcon aria-hidden size={15} className="mr-1.5" />
                    Send
                  </Button>
                </form>
              </CardBody>
            </Card>

            {/* Pending proposal review card */}
            {pendingProposal && (
              <Card>
                <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Review proposed changes</CardTitle>
                  {pendingProposal.analysis.requiresReauth && (
                    <StatusBadge variant="warning">Re-auth required</StatusBadge>
                  )}
                </CardHeader>
                <CardBody className="space-y-4">
                  <p className="text-xs text-(--color-muted-foreground)">
                    Nothing is applied until you confirm. Review every changed field below:
                  </p>
                  {pendingProposal.analysis.reasons.length > 0 && (
                    <Alert type="warning">
                      <ul className="list-disc space-y-0.5 pl-4 text-xs">
                        {pendingProposal.analysis.reasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </Alert>
                  )}
                  <div className="divide-y divide-(--color-border) rounded-lg border border-(--color-border)">
                    {pendingProposal.diff.map((entry, idx) => (
                      <div key={idx} className="grid gap-1 p-3 text-xs sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:gap-3">
                        <div className="font-mono font-medium text-(--color-foreground)">{entry.path}</div>
                        <div className="hidden text-(--color-muted-foreground) sm:block">→</div>
                        <div className="space-y-0.5 sm:text-right">
                          <p className="text-(--color-muted-foreground) line-through">{formatValue(entry.before)}</p>
                          <p className="font-mono font-semibold text-(--color-status-positive)">{formatValue(entry.after)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                  {user && (
                    <label className="flex items-center gap-2 text-xs text-(--color-foreground)">
                      <input
                        type="checkbox"
                        checked={cloudSaveOnConfirm}
                        onChange={(e) => setCloudSaveOnConfirm(e.target.checked)}
                      />
                      Save to cloud after confirm
                    </label>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={handleConfirmProposal}>
                      <CheckIcon aria-hidden size={14} className="mr-1.5" />
                      Confirm changes
                    </Button>
                    <Button variant="secondary" onClick={handleRejectProposal}>
                      <XIcon aria-hidden size={14} className="mr-1.5" />
                      Reject
                    </Button>
                  </div>
                </CardBody>
              </Card>
            )}
          </div>

          {/* Right: On-device tools, privacy & audit */}
          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <CardHeader className="flex items-center gap-2">
                <WrenchIcon aria-hidden size={16} className="text-(--color-primary)" />
                <CardTitle>On-device tools</CardTitle>
              </CardHeader>
              <CardBody className="space-y-4">
                <div className="grid grid-cols-2 gap-1.5">
                  {ASSISTANT_TOOL_NAMES.map((name) => {
                    const selected = activeTool === name;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => runTool(name)}
                        className={`cursor-pointer rounded-md border px-2.5 py-2 text-left text-xs transition-colors ${
                          selected
                            ? 'border-(--color-primary) bg-(--color-primary)/10 font-semibold text-(--color-primary)'
                            : 'border-(--color-border) bg-transparent text-(--color-foreground) hover:bg-(--color-surface-raised)'
                        }`}
                      >
                        {TOOL_META[name].label}
                      </button>
                    );
                  })}
                </div>
                <div className="rounded-lg border border-(--color-border) bg-(--color-background) p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-(--color-foreground)">
                      {TOOL_META[activeTool].label}
                    </span>
                    <StatusBadge variant={toolResult.provenance.valuationStatus === 'complete' ? 'positive' : 'warning'}>
                      {toolResult.provenance.valuationStatus}
                    </StatusBadge>
                  </div>
                  <ToolResultView result={toolResult} />
                  <p className="mt-2.5 text-[11px] text-(--color-muted-foreground)">
                    Source: {toolResult.provenance.source}
                  </p>
                </div>
              </CardBody>
            </Card>

            <Card>
              <CardHeader className="flex items-center gap-2">
                <ShieldCheckIcon aria-hidden size={16} className="text-(--color-primary)" />
                <CardTitle>Privacy &amp; consent</CardTitle>
              </CardHeader>
              <CardBody className="space-y-3 text-xs">
                <label className="flex cursor-pointer items-start justify-between gap-3">
                  <span>
                    <span className="block font-medium text-(--color-foreground)">Send exact figures</span>
                    <span className="text-(--color-muted-foreground)">
                      Off by default; sends bucketed ranges unless enabled.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={appState.assistant?.sendExactFigures === true}
                    onChange={toggleSendExact}
                    className="mt-0.5"
                  />
                </label>

                <label className="flex cursor-pointer items-start justify-between gap-3">
                  <span>
                    <span className="block font-medium text-(--color-foreground)">Share task titles</span>
                    <span className="text-(--color-muted-foreground)">
                      Includes open task titles &amp; due dates (never notes).
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={appState.assistant?.shareTasks === true}
                    onChange={toggleShareTasks}
                    className="mt-0.5"
                  />
                </label>

                <label className="flex cursor-pointer items-start justify-between gap-3 border-t border-(--color-border) pt-3">
                  <span>
                    <span className="block font-medium text-(--color-foreground)">Allow proposed writes</span>
                    <span className="text-(--color-muted-foreground)">
                      Lets the assistant propose diffs you review &amp; confirm.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={consent.allowWrites}
                    onChange={handleToggleWriteConsent}
                    className="mt-0.5"
                  />
                </label>
              </CardBody>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Audit log</CardTitle>
              </CardHeader>
              <CardBody>
                {audit.length === 0 ? (
                  <p className="text-xs text-(--color-muted-foreground)">No proposed actions recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-(--color-border)">
                    {audit.slice(-6).reverse().map((entry) => (
                      <li key={entry.id} className="space-y-1 py-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-medium text-(--color-foreground)">
                            {entry.question || 'Assistant action'}
                          </span>
                          <StatusBadge
                            variant={
                              entry.decision === 'confirmed'
                                ? 'positive'
                                : entry.decision === 'rejected'
                                  ? 'neutral'
                                  : 'warning'
                            }
                          >
                            {entry.decision}
                          </StatusBadge>
                        </div>
                        <p className="text-[11px] text-(--color-muted-foreground) tabular-nums">
                          {new Date(entry.timestamp).toLocaleString()} · {entry.diff.length} field(s)
                          {entry.cloudSaved ? ' · cloud synced' : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </CardBody>
            </Card>
          </div>
        </div>
      )}

      {/* Re-auth confirmation dialog for destructive or high-value proposals */}
      <Dialog
        open={reauthOpen}
        onOpenChange={(open) => {
          setReauthOpen(open);
          if (!open) setReauthError(null);
        }}
        title="Verify identity to apply changes"
        description="This proposal deletes entries or changes values by ₹10L or more."
      >
        <div className="space-y-4">
          {reauthError && <Alert type="error">{reauthError}</Alert>}
          {provider === 'google.com' && (
            <p className="text-sm text-(--color-muted-foreground)">
              Click below to re-authenticate with Google before applying these changes.
            </p>
          )}
          {provider === 'password' && (
            <div className="space-y-1.5">
              <label htmlFor="reauth-password" className="text-xs font-medium text-(--color-foreground)">
                Account password
              </label>
              <Input
                id="reauth-password"
                type="password"
                value={reauthPassword}
                onChange={(e) => setReauthPassword(e.target.value)}
                placeholder="Enter password"
              />
            </div>
          )}
          {provider === null && (
            <div className="space-y-1.5">
              <label htmlFor="reauth-confirm-text" className="text-xs font-medium text-(--color-foreground)">
                Type CONFIRM to continue
              </label>
              <Input
                id="reauth-confirm-text"
                value={reauthConfirmText}
                onChange={(e) => setReauthConfirmText(e.target.value)}
                placeholder="CONFIRM"
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReauthOpen(false)} disabled={reauthBusy}>
              Cancel
            </Button>
            <Button onClick={handleReauthSubmit} disabled={reauthBusy}>
              {reauthBusy ? 'Verifying…' : provider === 'google.com' ? 'Re-authenticate & apply' : 'Confirm & apply'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}