/** Calculators route: 6 interactive FI calculators wired to pure domain engines. */
import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/ui';
import { CrashProtocolPanel, SwpSchedulerPanel, TaxPlannerPanel } from './panels-core';
import { LoanPrepayPanel, ScenarioComparePanel, ScenarioLabPanel } from './panels-scenarios';

type CalcKey = 'crash' | 'tax-planner' | 'swp-scheduler' | 'scenario-compare' | 'scenario-lab' | 'loan-prepay';

const TABS: Array<{ key: CalcKey; label: string }> = [
  { key: 'crash', label: 'Crash Protocol' },
  { key: 'tax-planner', label: 'Tax Planner' },
  { key: 'swp-scheduler', label: 'SWP Scheduler' },
  { key: 'scenario-compare', label: 'Scenario Compare' },
  { key: 'scenario-lab', label: 'Scenario Lab' },
  { key: 'loan-prepay', label: 'Loan Prepay' },
];

export function CalculatorsRoute() {
  const [activeTab, setActiveTab] = useState<CalcKey>('crash');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
          Calculators
        </h1>
        <p className="mt-1 text-sm text-(--color-muted-foreground)">
          Interactive modeling powered by your saved portfolio and assumptions.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as CalcKey)}>
        <TabsList className="flex flex-wrap">
          {TABS.map((t) => (
            <TabsTrigger key={t.key} value={t.key} className="whitespace-nowrap">
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="crash" className="mt-5">
          <CrashProtocolPanel />
        </TabsContent>
        <TabsContent value="tax-planner" className="mt-5">
          <TaxPlannerPanel />
        </TabsContent>
        <TabsContent value="swp-scheduler" className="mt-5">
          <SwpSchedulerPanel />
        </TabsContent>
        <TabsContent value="scenario-compare" className="mt-5">
          <ScenarioComparePanel />
        </TabsContent>
        <TabsContent value="scenario-lab" className="mt-5">
          <ScenarioLabPanel />
        </TabsContent>
        <TabsContent value="loan-prepay" className="mt-5">
          <LoanPrepayPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}