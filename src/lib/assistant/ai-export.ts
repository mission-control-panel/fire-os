/** AI-ready profile export: sanitized snapshot reusing the Assistant context builder. */
import type { FireOSState } from '../../types/state';
import { buildContextSummary } from './sanitize';

export interface AiProfileExport {
  exportedAt: string;
  sendExact: boolean;
  context: ReturnType<typeof buildContextSummary>;
  suggestedPrompts: string[];
}

export function buildAiProfileExport(state: FireOSState): AiProfileExport {
  const context = buildContextSummary(state, state.assistant?.sendExactFigures === true);
  return {
    exportedAt: new Date().toISOString(),
    sendExact: context.sendExact,
    context,
    suggestedPrompts: [
      'Review my allocation and flag concentration risks.',
      'Am I on track for my FI target? Show the assumptions.',
      'Which upcoming maturities or renewals need attention?',
      'Summarize my insurance gaps and next actions.',
    ],
  };
}
