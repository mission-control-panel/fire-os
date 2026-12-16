/** Insurance route (React port): gap analyzer + policy lifecycle. */
import { useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { assessInsuranceNeeds, goalShortfallForInsurance, policyLifecycle, safeInsuranceSum } from '../../modules/insurance/insurance-planning';
import { portfolioSafetyReport } from '../../modules/financial-safety/safety-engine';
import { usePortfolioSaved } from '../providers';
import { Button, Card, CardTitle, Input } from '../ui';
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

  const display = (value: number | null) => (value === null ? 'Unavailable' : <span className="tabular-nums">{formatCurrency(value, 0)}</span>);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[28px] leading-tight font-bold tracking-tight">Insurance Gap Analyzer</h1>
        <p className="mt-1 text-sm text-(--color-muted-foreground)">Planning guidance from your household assumptions — not a universal coverage recommendation.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <CardTitle>Term Life Insurance</CardTitle>
          <p className="text-sm">
            <strong>{needs.status === 'insufficient-data' ? 'Needs more data' : needs.termGap === 0 ? 'Adequate Cover' : 'Underinsured'}</strong>
            <span className="block text-(--color-muted-foreground)">Planning need: {display(needs.requiredTermCover)} · Gap: {display(needs.termGap)}</span>
          </p>
          <Input id="term-cover" label="Current Cover Amount (₹)" type="number" defaultValue={state.insurance.termLife.currentCover || ''} onBlur={(e) => { state.insurance.termLife.currentCover = parseFloat(e.target.value) || 0; save(); }} />
          <Input id="term-premium" label="Annual Premium (₹)" type="number" defaultValue={state.insurance.termLife.annualPremium || ''} onBlur={(e) => { state.insurance.termLife.annualPremium = parseFloat(e.target.value) || 0; save(); }} />
          <Input id="term-expiry" label="Expiry date" type="date" defaultValue={state.insurance.termLife.expiryDate || ''} onBlur={(e) => { state.insurance.termLife.expiryDate = e.target.value; save(); }} />
          <Input id="term-provider" label="Provider" type="text" defaultValue={state.insurance.termLife.provider || ''} onBlur={(e) => { state.insurance.termLife.provider = e.target.value; save(); }} />
        </Card>
        <Card className="flex flex-col gap-3">
          <CardTitle>Health Insurance</CardTitle>
          <p className="text-sm">
            <strong>{needs.healthGap === 0 ? 'Adequate Cover' : 'Underinsured'}</strong>
            <span className="block text-(--color-muted-foreground)">Planning need: {display(needs.requiredHealthCover)} · Gap: {display(needs.healthGap)}</span>
          </p>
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
          <p className="text-sm text-(--color-muted-foreground)">No separate policy records yet. The summary fields above remain compatible with existing data.</p>
        ) : (
          <ul className="flex flex-col gap-2 text-sm">
            {(state.insurance.policies ?? []).map((policy) => {
              const lifecycle = policyLifecycle(policy);
              const label = lifecycle.status === 'expiring-soon' ? `Renew within ${lifecycle.daysRemaining} days` : lifecycle.status.replace('-', ' ');
              return (
                <li key={policy.id} className="flex items-center justify-between gap-3">
                  <span><strong>{policy.kind}</strong> · {policy.provider || 'Provider not recorded'} · {label}</span>
                  <Button size="sm" variant="danger" onClick={() => { state.insurance.policies = (state.insurance.policies ?? []).filter((p) => p.id !== policy.id); save(); }}>Remove</Button>
                </li>
              );
            })}
          </ul>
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
