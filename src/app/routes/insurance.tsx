/** Insurance route: gap analyzer + policy lifecycle with controlled forms & cloud sync. */
import { useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import {
  assessInsuranceNeeds,
  goalShortfallForInsurance,
  policyLifecycle,
  safeInsuranceSum,
} from '../../modules/insurance/insurance-planning';
import { portfolioSafetyReport } from '../../modules/financial-safety/safety-engine';
import { usePortfolioSaved } from '../providers';
import {
  Button,
  Card,
  CardTitle,
  Dialog,
  EmptyState,
  FieldLabel,
  Input,
  ListItem,
  ListItemLead,
  ListItemMeta,
  ListItemValue,
  MetricRow,
  Progress,
  Select,
  SelectItem,
  StatusBadge,
} from '../ui';
import type { InsurancePolicy } from '../../types/state';

const EMPTY_POLICY = {
  kind: 'term' as InsurancePolicy['kind'],
  ownerType: 'personal' as InsurancePolicy['ownerType'],
  provider: '',
  coverAmount: '',
  annualPremium: '0',
  topUpCover: '0',
  deductible: '0',
  expiryDate: '',
  dependents: '0',
  waitingPeriodMonths: '0',
  exclusions: '',
};

export function InsuranceRoute() {
  usePortfolioSaved();
  const state = appState;
  const [, force] = useState(0);
  const rerender = () => force((n) => n + 1);

  const [policyDraft, setPolicyDraft] = useState(EMPTY_POLICY);
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InsurancePolicy | null>(null);

  const safety = portfolioSafetyReport(state);
  const needs = assessInsuranceNeeds({
    annualIncome: (state.profile.monthlyIncome || 0) * 12,
    dependents: Math.max(0, (state.insurance.health.familySize || 1) - 1),
    outstandingDebt: safeInsuranceSum(Object.values(state.liabilities ?? {}).map((l) => Math.max(0, l.amount || 0))),
    futureGoalShortfall: goalShortfallForInsurance(state),
    accessibleAssets: safety.liquidity.status === 'available' ? safety.liquidity.accessibleValue : null,
    familySize: state.insurance.health.familySize || 1,
    currentTermCover: state.insurance.termLife.currentCover || 0,
    currentHealthCover: state.insurance.health.currentCover || 0,
    legacyTermExpiryDate: state.insurance.termLife.expiryDate,
    legacyHealthExpiryDate: state.insurance.health.expiryDate,
    policies: state.insurance.policies,
  });

  const save = () => {
    persistPortfolioState(state);
    rerender();
  };

  const addPolicy = () => {
    const provider = policyDraft.provider.trim();
    const coverAmount = parseFloat(policyDraft.coverAmount) || 0;
    if (!provider || coverAmount <= 0) {
      setPolicyError('Enter a provider name and a cover amount greater than ₹0.');
      return;
    }
    const policy: InsurancePolicy = {
      id: `policy-${Date.now()}`,
      kind: policyDraft.kind,
      ownerType: policyDraft.ownerType,
      provider,
      coverAmount,
      annualPremium: Math.max(0, parseFloat(policyDraft.annualPremium) || 0),
      topUpCover: Math.max(0, parseFloat(policyDraft.topUpCover) || 0),
      deductible: Math.max(0, parseFloat(policyDraft.deductible) || 0),
      expiryDate: policyDraft.expiryDate,
      dependents: Math.max(0, parseInt(policyDraft.dependents, 10) || 0),
      waitingPeriodMonths: Math.max(0, parseInt(policyDraft.waitingPeriodMonths, 10) || 0),
      exclusions: policyDraft.exclusions.trim(),
    };
    state.insurance.policies = [...(state.insurance.policies ?? []), policy];
    setPolicyDraft(EMPTY_POLICY);
    setPolicyError(null);
    save();
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    state.insurance.policies = (state.insurance.policies ?? []).filter((p) => p.id !== deleteTarget.id);
    setDeleteTarget(null);
    save();
  };

  const termCover = needs.currentTermCover;
  const healthCover = needs.currentHealthCover;
  const termGap = needs.termGap ?? 0;
  const healthGap = needs.healthGap ?? 0;
  const termCovered =
    needs.requiredTermCover && needs.requiredTermCover > 0
      ? Math.min(100, Math.round((termCover / needs.requiredTermCover) * 100))
      : 0;
  const healthCovered =
    needs.requiredHealthCover > 0
      ? Math.min(100, Math.round((healthCover / needs.requiredHealthCover) * 100))
      : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
          Insurance Gap Analyzer
        </h1>
        <p className="mt-1 text-sm text-(--color-muted-foreground)">
          Planning guidance from your household assumptions — not a universal coverage recommendation.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow
          label="Term cover"
          value={formatCurrency(termCover, 0)}
          context={termGap > 0 ? `${formatCurrency(termGap, 0)} gap` : 'Adequate'}
        />
        <MetricRow
          label="Health cover"
          value={formatCurrency(healthCover, 0)}
          context={healthGap > 0 ? `${formatCurrency(healthGap, 0)} gap` : 'Adequate'}
        />
        <MetricRow
          label="Term gap"
          value={formatCurrency(termGap, 0)}
          context={termGap === 0 ? 'Fully covered' : 'Below target'}
        />
        <MetricRow
          label="Health gap"
          value={formatCurrency(healthGap, 0)}
          context={healthGap === 0 ? 'Fully covered' : 'Below target'}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Term Life Insurance</CardTitle>
            <StatusBadge variant={termGap === 0 ? 'positive' : 'warning'}>
              {termGap === 0 ? 'Adequate Cover' : 'Underinsured'}
            </StatusBadge>
          </div>
          <Progress
            value={termCovered}
            label="Coverage vs target"
            detail={termGap === 0 ? 'Fully covered' : `${formatCurrency(termGap, 0)} below target`}
          />
          <Input
            id="term-cover"
            label="Current Cover Amount (₹)"
            type="number"
            min="0"
            value={state.insurance.termLife.currentCover || ''}
            onChange={(e) => {
              state.insurance.termLife.currentCover = parseFloat(e.target.value) || 0;
              rerender();
            }}
            onBlur={save}
          />
          <Input
            id="term-premium"
            label="Annual Premium (₹)"
            type="number"
            min="0"
            value={state.insurance.termLife.annualPremium || ''}
            onChange={(e) => {
              state.insurance.termLife.annualPremium = parseFloat(e.target.value) || 0;
              rerender();
            }}
            onBlur={save}
          />
          <Input
            id="term-expiry"
            label="Expiry date"
            type="date"
            value={state.insurance.termLife.expiryDate || ''}
            onChange={(e) => {
              state.insurance.termLife.expiryDate = e.target.value;
              save();
            }}
          />
          <Input
            id="term-provider"
            label="Provider"
            type="text"
            value={state.insurance.termLife.provider || ''}
            onChange={(e) => {
              state.insurance.termLife.provider = e.target.value;
              rerender();
            }}
            onBlur={save}
          />
        </Card>

        <Card className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Health Insurance</CardTitle>
            <StatusBadge variant={healthGap === 0 ? 'positive' : 'warning'}>
              {healthGap === 0 ? 'Adequate Cover' : 'Underinsured'}
            </StatusBadge>
          </div>
          <Progress
            value={healthCovered}
            label="Coverage vs target"
            detail={healthGap === 0 ? 'Fully covered' : `${formatCurrency(healthGap, 0)} below target`}
          />
          <Input
            id="health-cover"
            label="Current Cover Amount (₹)"
            type="number"
            min="0"
            value={state.insurance.health.currentCover || ''}
            onChange={(e) => {
              state.insurance.health.currentCover = parseFloat(e.target.value) || 0;
              rerender();
            }}
            onBlur={save}
          />
          <Input
            id="health-premium"
            label="Annual Premium (₹)"
            type="number"
            min="0"
            value={state.insurance.health.annualPremium || ''}
            onChange={(e) => {
              state.insurance.health.annualPremium = parseFloat(e.target.value) || 0;
              rerender();
            }}
            onBlur={save}
          />
          <Input
            id="health-family"
            label="Family Size"
            type="number"
            min="1"
            value={state.insurance.health.familySize || ''}
            onChange={(e) => {
              state.insurance.health.familySize = Math.max(1, parseInt(e.target.value, 10) || 1);
              rerender();
            }}
            onBlur={save}
          />
          <Input
            id="health-expiry"
            label="Expiry date"
            type="date"
            value={state.insurance.health.expiryDate || ''}
            onChange={(e) => {
              state.insurance.health.expiryDate = e.target.value;
              save();
            }}
          />
          <Input
            id="health-provider"
            label="Provider"
            type="text"
            value={state.insurance.health.provider || ''}
            onChange={(e) => {
              state.insurance.health.provider = e.target.value;
              rerender();
            }}
            onBlur={save}
          />
        </Card>
      </div>

      <Card className="flex flex-col gap-3">
        <CardTitle>Policy lifecycle</CardTitle>
        {(state.insurance.policies ?? []).length === 0 ? (
          <EmptyState reason="No separate policy records yet." benefit="Add term, health, or vehicle policies below." />
        ) : (
          <div className="flex flex-col gap-0">
            {(state.insurance.policies ?? []).map((policy) => {
              const lifecycle = policyLifecycle(policy);
              const label =
                lifecycle.status === 'expiring-soon'
                  ? `Renew within ${lifecycle.daysRemaining} days`
                  : lifecycle.status.replace('-', ' ');
              return (
                <ListItem key={policy.id}>
                  <ListItemLead>
                    <span className="font-medium capitalize text-(--color-foreground)">
                      {policy.kind} · {policy.ownerType}
                    </span>
                    <ListItemMeta>{policy.provider || 'Provider not recorded'}</ListItemMeta>
                    <ListItemMeta>
                      {formatCurrency(policy.coverAmount, 0)} · {label}
                    </ListItemMeta>
                  </ListItemLead>
                  <ListItemValue>
                    <Button size="sm" variant="danger" onClick={() => setDeleteTarget(policy)}>
                      Remove
                    </Button>
                  </ListItemValue>
                </ListItem>
              );
            })}
          </div>
        )}

        <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="policy-kind">Policy type</FieldLabel>
            <Select
              id="policy-kind"
              value={policyDraft.kind}
              onValueChange={(v) => setPolicyDraft((p) => ({ ...p, kind: v as InsurancePolicy['kind'] }))}
            >
              <SelectItem value="term">Term life</SelectItem>
              <SelectItem value="health">Health</SelectItem>
              <SelectItem value="vehicle">Vehicle</SelectItem>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="policy-owner">Owner</FieldLabel>
            <Select
              id="policy-owner"
              value={policyDraft.ownerType}
              onValueChange={(v) => setPolicyDraft((p) => ({ ...p, ownerType: v as InsurancePolicy['ownerType'] }))}
            >
              <SelectItem value="personal">Personal</SelectItem>
              <SelectItem value="employer">Employer</SelectItem>
            </Select>
          </div>
          <Input
            id="policy-provider"
            label="Provider"
            value={policyDraft.provider}
            onChange={(e) => {
              setPolicyDraft((p) => ({ ...p, provider: e.target.value }));
              if (policyError) setPolicyError(null);
            }}
          />
          <Input
            id="policy-cover"
            label="Cover amount (₹)"
            type="number"
            min="0"
            value={policyDraft.coverAmount}
            onChange={(e) => {
              setPolicyDraft((p) => ({ ...p, coverAmount: e.target.value }));
              if (policyError) setPolicyError(null);
            }}
          />
          <Input
            id="policy-premium"
            label="Annual premium (₹)"
            type="number"
            min="0"
            value={policyDraft.annualPremium}
            onChange={(e) => setPolicyDraft((p) => ({ ...p, annualPremium: e.target.value }))}
          />
          <Input
            id="policy-topup"
            label="Health top-up (₹)"
            type="number"
            min="0"
            value={policyDraft.topUpCover}
            onChange={(e) => setPolicyDraft((p) => ({ ...p, topUpCover: e.target.value }))}
          />
          <Input
            id="policy-deductible"
            label="Deductible (₹)"
            type="number"
            min="0"
            value={policyDraft.deductible}
            onChange={(e) => setPolicyDraft((p) => ({ ...p, deductible: e.target.value }))}
          />
          <Input
            id="policy-expiry"
            label="Expiry date"
            type="date"
            value={policyDraft.expiryDate}
            onChange={(e) => setPolicyDraft((p) => ({ ...p, expiryDate: e.target.value }))}
          />
          <Input
            id="policy-dependents"
            label="Dependents"
            type="number"
            min="0"
            value={policyDraft.dependents}
            onChange={(e) => setPolicyDraft((p) => ({ ...p, dependents: e.target.value }))}
          />
          <Input
            id="policy-waiting"
            label="Waiting period (months)"
            type="number"
            min="0"
            value={policyDraft.waitingPeriodMonths}
            onChange={(e) => setPolicyDraft((p) => ({ ...p, waitingPeriodMonths: e.target.value }))}
          />
          <Input
            id="policy-exclusions"
            label="Exclusions / notes"
            value={policyDraft.exclusions}
            onChange={(e) => setPolicyDraft((p) => ({ ...p, exclusions: e.target.value }))}
            className="sm:col-span-2"
          />
        </div>
        {policyError && <p className="text-xs text-(--color-status-danger)">{policyError}</p>}
        <Button variant="primary" onClick={addPolicy} className="self-start">
          Add policy record
        </Button>
        <p className="text-xs text-(--color-muted-foreground)">{needs.assumptions.join(' ')}</p>
      </Card>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title="Remove policy?"
        description={deleteTarget ? `Remove the ${deleteTarget.kind} policy from ${deleteTarget.provider || 'this provider'}?` : ''}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={confirmDelete}>
              Remove
            </Button>
          </>
        }
      />
    </div>
  );
}
