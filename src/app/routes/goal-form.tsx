/** Goal form for the Goals route. */
import { useState } from 'react';
import { Button, FieldLabel, Input, Select } from '../ui';
import { formatCurrency } from '../../lib/formatters';
import type { Goal, GoalKind, GoalRiskBucket } from '../../types/state';

const KIND_OPTIONS = [
  { value: 'fi', label: 'Financial Independence' },
  { value: 'home', label: 'Home' },
  { value: 'education', label: 'Education' },
  { value: 'marriage', label: 'Marriage' },
  { value: 'vehicle', label: 'Vehicle' },
  { value: 'custom', label: 'Custom' },
];

const RISK_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

export interface LinkableAsset {
  id: string;
  label: string;
  value: number;
}

export interface GoalFormErrors {
  name?: string;
  targetToday?: string;
  targetDate?: string;
  monthlyContribution?: string;
  priority?: string;
}

export function GoalForm({
  initialGoal,
  linkableAssets = [],
  onSubmit,
  onCancel,
}: {
  initialGoal?: Partial<Goal>;
  linkableAssets?: LinkableAsset[];
  onSubmit: (goal: Goal) => void;
  onCancel?: () => void;
}) {
  const [id] = useState(initialGoal?.id ?? crypto.randomUUID());
  const [name, setName] = useState(initialGoal?.name ?? '');
  const [kind, setKind] = useState<GoalKind>(initialGoal?.kind ?? 'fi');
  const [targetToday, setTargetToday] = useState(initialGoal?.targetToday?.toString() ?? '');
  const [targetDate, setTargetDate] = useState(initialGoal?.targetDate ?? '');
  const [monthlyContribution, setMonthlyContribution] = useState(initialGoal?.monthlyContribution?.toString() ?? '');
  const [priority, setPriority] = useState(initialGoal?.priority?.toString() ?? '1');
  const [riskBucket, setRiskBucket] = useState<GoalRiskBucket>(initialGoal?.riskBucket ?? 'medium');
  const [linkedAssetIds, setLinkedAssetIds] = useState<string[]>(initialGoal?.linkedAssetIds ?? []);
  const [errors, setErrors] = useState<GoalFormErrors>({});

  const toggleAsset = (assetId: string) => {
    setLinkedAssetIds((prev) =>
      prev.includes(assetId) ? prev.filter((item) => item !== assetId) : [...prev, assetId],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: GoalFormErrors = {};
    if (!name.trim()) next.name = 'Give the goal a name so you can recognise it later.';
    if (!targetToday || Number(targetToday) <= 10) next.targetToday = 'Enter a target above ₹10.';
    if (!/^\d{4}-\d{2}$/.test(targetDate)) next.targetDate = 'Pick a target month.';
    const monthly = monthlyContribution.trim() === '' ? undefined : Number(monthlyContribution);
    if (monthly !== undefined && (!Number.isFinite(monthly) || monthly < 0)) {
      next.monthlyContribution = 'Enter a non-negative monthly contribution.';
    }
    if (!priority || Number(priority) < 1) next.priority = 'Priority starts at 1.';

    setErrors(next);
    if (Object.keys(next).length > 0) return;

    onSubmit({
      id,
      name: name.trim(),
      kind,
      targetToday: Number(targetToday),
      targetDate,
      monthlyContribution: monthly,
      inflation: 'cpi',
      linkedAssetIds,
      currentAmount: initialGoal?.currentAmount ?? 0,
      priority: Number(priority),
      riskBucket,
    });
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Goal name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
          placeholder="e.g. Coorg house"
          autoFocus
        />
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="goal-kind">Goal type</FieldLabel>
          <Select id="goal-kind" value={kind} onValueChange={(v) => setKind(v as GoalKind)} options={KIND_OPTIONS} />
        </div>
        <Input
          label="Target amount (₹)"
          type="number"
          inputMode="numeric"
          min="10"
          step="10000"
          value={targetToday}
          onChange={(e) => setTargetToday(e.target.value)}
          error={errors.targetToday}
          hint="In today’s rupees, so inflation does not distort the target."
        />
        <Input label="Target date" type="month" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} error={errors.targetDate} />
        <Input
          label="Monthly contribution (optional)"
          type="number"
          inputMode="numeric"
          min="0"
          step="500"
          value={monthlyContribution}
          onChange={(e) => setMonthlyContribution(e.target.value)}
          error={errors.monthlyContribution}
          hint="What you plan to add each month towards this goal."
        />
        <Input
          label="Priority"
          type="number"
          inputMode="numeric"
          min="1"
          step="1"
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
          error={errors.priority}
          hint="1 is the most important goal."
        />
        <div className="flex flex-col gap-1 sm:col-span-2">
          <FieldLabel htmlFor="goal-risk">Risk bucket</FieldLabel>
          <Select id="goal-risk" value={riskBucket} onValueChange={(v) => setRiskBucket(v as GoalRiskBucket)} options={RISK_OPTIONS} />
        </div>
      </div>

      {linkableAssets.length > 0 && (
        <div className="space-y-2 rounded-lg border border-(--color-border) p-3">
          <p className="text-xs font-medium text-(--color-foreground)">Link holdings to this goal (optional)</p>
          <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
            {linkableAssets.map((asset) => (
              <label key={asset.id} className="flex cursor-pointer items-center justify-between gap-2 text-xs">
                <span className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={linkedAssetIds.includes(asset.id)}
                    onChange={() => toggleAsset(asset.id)}
                  />
                  <span className="truncate text-(--color-foreground)">{asset.label}</span>
                </span>
                <span className="shrink-0 font-mono text-(--color-muted-foreground) tabular-nums">
                  {formatCurrency(asset.value, 0)}
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <Button type="submit">{initialGoal?.name ? 'Save changes' : 'Create goal'}</Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
