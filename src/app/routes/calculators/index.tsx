/** Calculators route (React port): financial independence calculators. */
import { useState } from 'react';
import { formatCurrency } from '@/lib/formatters';
import { calculateMonthlyWithdrawal } from '@/modules/calculators/swp-scheduler';
import { showToast } from '@/modules/ui/Toast';
import { Button, Card, CardBody, CardHeader, CardTitle } from '@/app/ui';

type CalcKey = 'crash' | 'tax-planner' | 'swp-scheduler' | 'scenario-compare' | 'scenario-lab' | 'loan-prepay';

const CALCULATOR_TABS: { key: CalcKey; label: string }[] = [
  { key: 'crash', label: 'Crash Protocol' },
  { key: 'tax-planner', label: 'Tax Planner' },
  { key: 'swp-scheduler', label: 'SWP Scheduler' },
  { key: 'scenario-compare', label: 'Scenario Compare' },
  { key: 'scenario-lab', label: 'Scenario Lab' },
  { key: 'loan-prepay', label: 'Loan Prepay' },
];

export function CalculatorsRoute() {
  const [activeTab, setActiveTab] = useState<CalcKey>('crash');

  const handleCalculate = (tab: CalcKey) => {
    if (tab === 'swp-scheduler') {
      const result = calculateMonthlyWithdrawal(5000);
      showToast(`SWP monthly withdrawal: ${formatCurrency(result.actualAmount)}`, 3000);
    } else {
      showToast(`${CALCULATOR_TABS.find((t) => t.key === tab)?.label} calculation triggered`, 3000);
    }
  };

  const activePanel = CALCULATOR_TABS.find((t) => t.key === activeTab);

  return (
    <div className="calculators-container">
      <div className="calc-tabs">
        {CALCULATOR_TABS.map((calc) => (
          <Button
            key={calc.key}
            variant={calc.key === activeTab ? 'primary' : 'secondary'}
            onClick={() => setActiveTab(calc.key)}
            className="calc-tab"
          >
            {calc.label}
          </Button>
        ))}
      </div>

      {activePanel && (
        <Card>
          <CardHeader>
            <CardTitle>{activePanel.label}</CardTitle>
          </CardHeader>
          <CardBody>
            <Button onClick={() => handleCalculate(activePanel.key)}>Calculate</Button>
          </CardBody>
        </Card>
      )}
    </div>
  );
}