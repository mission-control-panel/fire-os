/** Pure React rendering helpers for Assistant markdown replies and deterministic tool results. */
import type { ReactNode } from 'react';
import { formatCurrency } from '@/lib/formatters';
import type { AssistantToolName, ToolResult } from '@/lib/assistant/tools';
import {
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableNumericCell,
  TableRow,
} from '@/app/ui';

export const TOOL_META: Record<AssistantToolName, { label: string; description: string }> = {
  portfolio_summary: { label: 'Portfolio summary', description: 'Net worth, liabilities, and asset mix' },
  allocation_drift: { label: 'Allocation drift', description: 'Rebalancing actions against target' },
  emergency_runway: { label: 'Emergency runway', description: 'Accessible cash runway in months' },
  retirement_projection: { label: 'Retirement check', description: 'FIRE corpus, target, and shortfall' },
  goals_progress: { label: 'Goals progress', description: 'Funding status for each saved goal' },
  insurance_gap: { label: 'Insurance gap', description: 'Term and health protection vs need' },
  todos_list: { label: 'Open tasks', description: 'Pending and overdue Plan tasks' },
};

function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-(--color-foreground)">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-(--color-muted) px-1 py-0.5 font-mono text-[12px] text-(--color-foreground)"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

/**
 * Minimal safe markdown renderer: paragraphs, bullet/numbered lists, bold, inline code.
 * Never uses dangerouslySetInnerHTML.
 */
export function AssistantMarkdown({ content }: { content: string }) {
  const lines = content.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let listOrdered = false;

  const flushList = (key: string) => {
    if (listItems.length === 0) return;
    const Tag = listOrdered ? 'ol' : 'ul';
    blocks.push(
      <Tag
        key={key}
        className={`my-1.5 space-y-1 pl-5 text-sm leading-relaxed ${listOrdered ? 'list-decimal' : 'list-disc'}`}
      >
        {listItems.map((item, i) => (
          <li key={i}>{renderInline(item)}</li>
        ))}
      </Tag>,
    );
    listItems = [];
  };

  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line) {
      flushList(`list-${idx}`);
      return;
    }
    const bulletMatch = line.match(/^[-*]\s+(.*)$/);
    const orderedMatch = line.match(/^\d+\.\s+(.*)$/);
    if (bulletMatch) {
      if (listItems.length > 0 && listOrdered) flushList(`list-switch-${idx}`);
      listOrdered = false;
      listItems.push(bulletMatch[1]);
      return;
    }
    if (orderedMatch) {
      if (listItems.length > 0 && !listOrdered) flushList(`list-switch-${idx}`);
      listOrdered = true;
      listItems.push(orderedMatch[1]);
      return;
    }
    flushList(`list-${idx}`);
    if (line.startsWith('### ')) {
      blocks.push(
        <p key={idx} className="mt-2 font-(--font-display) text-sm font-semibold text-(--color-foreground)">
          {renderInline(line.slice(4))}
        </p>,
      );
      return;
    }
    blocks.push(
      <p key={idx} className="my-1 text-sm leading-relaxed">
        {renderInline(line)}
      </p>,
    );
  });

  flushList('list-end');
  return <div className="space-y-1">{blocks}</div>;
}

const fmt = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? formatCurrency(value, 0) : 'Unavailable';

export function ToolResultView({ result }: { result: ToolResult }) {
  const { tool, data } = result;

  if (tool === 'portfolio_summary') {
    const breakdown = (data.breakdown ?? {}) as Record<string, number>;
    const rows = Object.entries(breakdown)
      .filter(([, val]) => Number.isFinite(val) && val > 0)
      .sort((a, b) => b[1] - a[1]);
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Net worth</p>
            <p className="font-mono text-base font-semibold tabular-nums">{fmt(data.netWorth)}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Liabilities</p>
            <p className="font-mono text-base font-semibold tabular-nums">{fmt(data.liabilities)}</p>
          </div>
        </div>
        {rows.length > 0 ? (
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Bucket</TableHeaderCell>
                <TableHeaderCell align="right">Value</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map(([bucket, value]) => (
                <TableRow key={bucket}>
                  <TableCell className="capitalize">{bucket.replace(/([A-Z])/g, ' $1')}</TableCell>
                  <TableNumericCell>{formatCurrency(value, 0)}</TableNumericCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-xs text-(--color-muted-foreground)">No priced holdings recorded yet.</p>
        )}
      </div>
    );
  }

  if (tool === 'allocation_drift') {
    const recs = (data.recommendations ?? []) as string[];
    return (
      <div className="space-y-2 text-sm">
        <p className="text-xs text-(--color-muted-foreground)">Status: {String(data.status ?? 'unavailable')}</p>
        {recs.length === 0 ? (
          <p className="text-xs text-(--color-muted-foreground)">
            {data.status === 'available'
              ? 'Portfolio is aligned with target allocation.'
              : 'Add holdings and target allocation in Profile to compute drift.'}
          </p>
        ) : (
          <ul className="space-y-1.5 text-xs text-(--color-foreground)">
            {recs.map((rec, i) => (
              <li key={i} className="rounded-md border border-(--color-border) bg-(--color-surface-raised) px-2.5 py-1.5">
                {rec}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (tool === 'emergency_runway') {
    const months = typeof data.runwayMonths === 'number' ? `${data.runwayMonths.toFixed(1)} months` : 'Unavailable';
    return (
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <p className="text-xs text-(--color-muted-foreground)">Runway</p>
          <p className="font-mono text-base font-semibold tabular-nums">{months}</p>
        </div>
        <div>
          <p className="text-xs text-(--color-muted-foreground)">Accessible cash</p>
          <p className="font-mono text-base font-semibold tabular-nums">{fmt(data.accessibleValue)}</p>
        </div>
      </div>
    );
  }

  if (tool === 'retirement_projection') {
    const status = String(data.status ?? 'unavailable');
    return (
      <div className="space-y-2 text-sm">
        <div className="flex items-center gap-2">
          <StatusBadge variant={status === 'projected' || status === 'already-retired' ? 'positive' : 'warning'}>
            {status}
          </StatusBadge>
          {typeof data.yearsToRetirement === 'number' && (
            <span className="text-xs text-(--color-muted-foreground) tabular-nums">
              {data.yearsToRetirement} yrs to target age
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-xs text-(--color-muted-foreground)">FIRE-eligible corpus</p>
            <p className="font-mono font-semibold tabular-nums">{fmt(data.fireEligibleCorpus)}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Required at retirement</p>
            <p className="font-mono font-semibold tabular-nums">{fmt(data.requiredCorpusAtRetirement)}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Projected corpus</p>
            <p className="font-mono font-semibold tabular-nums">{fmt(data.projectedCorpusAtRetirement)}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Shortfall</p>
            <p className="font-mono font-semibold tabular-nums">{fmt(data.shortfallAtRetirement)}</p>
          </div>
        </div>
      </div>
    );
  }

  if (tool === 'goals_progress') {
    const goals = (data.goals ?? []) as Array<{
      id: string;
      name?: string;
      kind?: string;
      status?: string;
      shortfallAtDate?: number | null;
      requiredMonthly?: number | null;
    }>;
    if (goals.length === 0) {
      return <p className="text-xs text-(--color-muted-foreground)">No goals added yet. Add one in Goals.</p>;
    }
    return (
      <ul className="divide-y divide-(--color-border)">
        {goals.map((g) => (
          <li key={g.id} className="flex items-center justify-between gap-2 py-2 text-xs">
            <div className="min-w-0">
              <p className="truncate font-medium text-(--color-foreground)">{g.name ?? g.kind ?? 'Goal'}</p>
              <p className="text-(--color-muted-foreground)">
                Shortfall: {fmt(g.shortfallAtDate)}
              </p>
            </div>
            <StatusBadge variant={g.status === 'on-track' ? 'positive' : g.status === 'missing-data' ? 'neutral' : 'warning'}>
              {g.status ?? 'unknown'}
            </StatusBadge>
          </li>
        ))}
      </ul>
    );
  }

  if (tool === 'insurance_gap') {
    return (
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <p className="text-xs text-(--color-muted-foreground)">Term cover / Target</p>
          <p className="font-mono text-xs font-semibold tabular-nums">
            {fmt(data.termCover)} / {fmt(data.termTarget)}
          </p>
          <p className="mt-0.5 text-xs text-(--color-muted-foreground)">Gap: {fmt(data.termGap)}</p>
        </div>
        <div>
          <p className="text-xs text-(--color-muted-foreground)">Health cover / Target</p>
          <p className="font-mono text-xs font-semibold tabular-nums">
            {fmt(data.healthCover)} / {fmt(data.healthTarget)}
          </p>
          <p className="mt-0.5 text-xs text-(--color-muted-foreground)">Gap: {fmt(data.healthGap)}</p>
        </div>
      </div>
    );
  }

  const todos = (data.todos ?? []) as Array<{ id: string; title: string; dueDate: string | null }>;
  return (
    <div className="space-y-2 text-sm">
      <p className="text-xs text-(--color-muted-foreground) tabular-nums">
        {String(data.openCount ?? 0)} open · {String(data.overdueCount ?? 0)} overdue
      </p>
      {todos.length === 0 ? (
        <p className="text-xs text-(--color-muted-foreground)">No open tasks in Plan.</p>
      ) : (
        <ul className="divide-y divide-(--color-border)">
          {todos.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-2 py-1.5 text-xs">
              <span className="truncate font-medium text-(--color-foreground)">{t.title}</span>
              <span className="shrink-0 font-mono text-(--color-muted-foreground) tabular-nums">
                {t.dueDate ?? 'No due date'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
