/** Insurance route (React port): gap analyzer + policy lifecycle. */
import { useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { assessInsuranceNeeds, goalShortfallForInsurance, policyLifecycle, safeInsuranceSum } from '../../modules/insurance/insurance-planning';
import { portfolioSafetyReport } from '../../modules/financial-safety/safety-engine';
import { usePortfolioSaved } from '../providers';
import { Button, Card, CardTitle, EmptyState, Input, ListItem, ListItemLead, ListItemMeta, ListItemValue, MetricRow, Progress, StatusBadge } from '../ui';
import type { InsurancePolicy } from '../../types/state';

export function InsuranceRoute() {
  usePortfolioSaved();
  const state = appState;
  const [, force] = useState(0);
  const rerender = () => force((n) => n + 1);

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

  const save = () => { persistPortfolioState(state, { sync: false }); rerender(); };
  const num = (id: string) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    return el ? parseFloat(el.value) || 0 : 0;
  };
  const str = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';

  const addPolicy = () => {
    const policy: InsurancePolicy = {
      id: `policy-${Date.now()}`,
      kind: (str('policy-kind') as InsurancePolicy['kind']) || 'term',
      ownerType: (str('policy-owner') as InsurancePolicy['ownerType']) || 'personal',
      provider: str('policy-provider'),
      coverAmount: num('policy-cover'),
      annualPremium: num('policy-premium'),
      topUpCover: num('policy-topup'),
      deductible: num('policy-deductible'),
      expiryDate: str('policy-expiry'),
      dependents: num('policy-dependents'),
      waitingPeriodMonths: num('policy-waiting'),
      exclusions: str('policy-exclusions'),
    };
    if (!policy.provider || policy.coverAmount <= 0) return;
    state.insurance.policies = [...(state.insurance.policies ?? []), policy];
    save();
  };



  const termCover = state.insurance.termLife.currentCover || 0;
  const healthCover = state.insurance.health.currentCover || 0;
  const termGap = needs.termGap ?? 0;
  const healthGap = needs.healthGap ?? 0;
  const termCovered = needs.requiredTermCover && needs.requiredTermCover > 0 ? Math.min(100, Math.round((termCover / needs.requiredTermCover) * 100)) : 0;
  const healthCovered = needs.requiredHealthCover > 0 ? Math.min(100, Math.round((healthCover / needs.requiredHealthCover) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">Insurance Gap Analyzer</h1>
        <p className="mt-1 text-sm text-(--color-muted-foreground)">Planning guidance from your household assumptions — not a universal coverage recommendation.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow label="Term cover" value={formatCurrency(termCover, 0)} context={termGap > 0 ? `₹${formatCurrency(termGap, 0)} gap` : 'Adequate'} />
        <MetricRow label="Health cover" value={formatCurrency(healthCover, 0)} context={healthGap > 0 ? `₹${formatCurrency(healthGap, 0)} gap` : 'Adequate'} />
        <MetricRow label="Term gap" value={formatCurrency(termGap, 0)} context={termGap === 0 ? 'Fully covered' : 'Below target'} />
        <MetricRow label="Health gap" value={formatCurrency(healthGap, 0)} context={healthGap === 0 ? 'Fully covered' : 'Below target'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <CardTitle>Term Life Insurance</CardTitle>
          <StatusBadge variant={termGap === 0 ? 'positive' : 'warning'}>{termGap === 0 ? 'Adequate Cover' : 'Underinsured'}</StatusBadge>
          <Progress value={termCovered} label="Coverage vs target" detail={termGap === 0 ? 'Fully covered' : `₹${formatCurrency(termGap, 0)} below target`} />
          <Input id="term-cover" label="Current Cover Amount (₹)" type="number" defaultValue={state.insurance.termLife.currentCover || ''} onBlur={(e) => { state.insurance.termLife.currentCover = parseFloat(e.target.value) || 0; save(); }} />
          <Input id="term-premium" label="Annual Premium (₹)" type="number" defaultValue={state.insurance.termLife.annualPremium || ''} onBlur={(e) => { state.insurance.termLife.annualPremium = parseFloat(e.target.value) || 0; save(); }} />
          <Input id="term-expiry" label="Expiry date" type="date" defaultValue={state.insurance.termLife.expiryDate || ''} onBlur={(e) => { state.insurance.termLife.expiryDate = e.target.value; save(); }} />
          <Input id="term-provider" label="Provider" type="text" defaultValue={state.insurance.termLife.provider || ''} onBlur={(e) => { state.insurance.termLife.provider = e.target.value; save(); }} />
        </Card>
        <Card className="flex flex-col gap-3">
          <CardTitle>Health Insurance</CardTitle>
          <StatusBadge variant={healthGap === 0 ? 'positive' : 'warning'}>{healthGap === 0 ? 'Adequate Cover' : 'Underinsured'}</StatusBadge>
          <Progress value={healthCovered} label="Coverage vs target" detail={healthGap === 0 ? 'Fully covered' : `₹${formatCurrency(healthGap, 0)} below target`} />
          <Input id="health-cover" label="Current Cover Amount (₹)" type="number" defaultValue={state.insurance.health.currentCover || ''} onBlur={(e) => { state.insurance.health.currentCover = parseFloat(e.target.value) || 0; save(); }} />
          <Input id="health-premium" label="Annual Premium (₹)" type="number" defaultValue={state.insurance.health.annualPremium || ''} onBlur={(e) => { state.insurance.health.annualPremium = parseFloat(e.target.value) || 0; save(); }} />
          <Input id="health-family" label="Family Size" type="number" defaultValue={state.insurance.health.familySize || ''} onBlur={(e) => { state.insurance.health.familySize = parseFloat(e.target.value) || 1; save(); }} />
          <Input id="health-expiry" label="Expiry date" type="date" defaultValue={state.insurance.health.expiryDate || ''} onBlur={(e) => { state.insurance.health.expiryDate = e.target.value; save(); }} />
          <Input id="health-provider" label="Provider" type="text" defaultValue={state.insurance.health.provider || ''} onBlur={(e) => { state.insurance.health.provider = e.target.value; save(); }} />
        </Card>
      </div>
      <Card className="flex flex-col gap-3">
        <CardTitle>Policy lifecycle</CardTitle>
        {(state.insurance.policies ?? []).length === 0 ? (
          <EmptyState reason="No separate policy records yet." benefit="Add term, health, or other policies below." />
        ) : (
          <div className="flex flex-col gap-0">
            {(state.insurance.policies ?? []).map((policy) => {
              const lifecycle = policyLifecycle(policy);
              const label = lifecycle.status === 'expiring-soon' ? `Renew within ${lifecycle.daysRemaining} days` : lifecycle.status.replace('-', ' ');
              return (
                <ListItem key={policy.id}>
                  <ListItemLead>
                    <span className="font-medium text-(--color-foreground)">{policy.kind}</span>
                    <ListItemMeta>{policy.provider || 'Provider not recorded'}</ListItemMeta>
                    <ListItemMeta>{label}</ListItemMeta>
                  </ListItemLead>
                  <ListItemValue>
                    <Button size="sm" variant="danger" onClick={() => { state.insurance.policies = (state.insurance.policies ?? []).filter((p) => p.id !== policy.id); save(); }}>Remove</Button>
                  </ListItemValue>
                </ListItem>
              );
            })}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input id="policy-kind" label="Policy type" type="text" defaultValue="term" />
          <Input id="policy-owner" label="Owner" type="text" defaultValue="personal" />
          <Input id="policy-provider" label="Provider" type="text" />
          <Input id="policy-cover" label="Cover amount (₹)" type="number" />
          <Input id="policy-premium" label="Annual premium (₹)" type="number" defaultValue="0" />
          <Input id="policy-topup" label="Health top-up (₹)" type="number" defaultValue="0" />
          <Input id="policy-deductible" label="Deductible (₹)" type="number" defaultValue="0" />
          <Input id="policy-expiry" label="Expiry date" type="date" />
          <Input id="policy-dependents" label="Dependents" type="number" defaultValue="0" />
          <Input id="policy-waiting" label="Waiting period (months)" type="number" defaultValue="0" />
          <Input id="policy-exclusions" label="Exclusions / notes" type="text" />
        </div>
        <Button variant="primary" onClick={addPolicy}>Add policy record</Button>
        <p className="text-xs text-(--color-muted-foreground)">{needs.assumptions.join(' ')}</p>
      </Card>
    </div>
  );
}
