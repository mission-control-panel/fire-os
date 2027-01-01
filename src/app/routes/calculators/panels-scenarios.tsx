/** Scenario calculators: Scenario Compare, Scenario Lab, and Loan Prepay. */
import { useMemo, useState } from 'react';
import { appState } from '@/lib/appState';
import { formatCurrency } from '@/lib/formatters';
import { compareFIScenarios } from '@/modules/calculators/scenario-modeler';
import {
  debtPayoffMonths,
  fdLadderValue,
  projectInflation,
  rentVsBuy,
  salaryGrowth,
  withdrawalSequenceRisk,
} from '@/modules/calculators/scenario-lab';
import { emiFor, prepayImpact } from '@/modules/loans/loan-engine';
import { totalNetWorth } from '@/modules/dashboard/kpis';
import { usePortfolioSaved } from '@/app/providers';
import {
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Input,
  MetricRow,
  Select,
  SelectItem,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableNumericCell,
  TableRow,
} from '@/app/ui';

export function ScenarioComparePanel() {
  usePortfolioSaved();
  const nw = useMemo(() => totalNetWorth(appState).netWorth, [appState._lastSavedAt]);
  const defaultSip = useMemo(
    () => Object.values(appState.sip).reduce((sum, f) => sum + (Number.isFinite(f.monthlyAmount) ? f.monthlyAmount : 0), 0),
    [appState._lastSavedAt],
  );

  const [corpus, setCorpus] = useState(String(Math.max(0, Math.round(nw))));
  const [sip, setSip] = useState(String(Math.max(0, Math.round(defaultSip || 50000))));
  const [stepUp, setStepUp] = useState('10');
  const [goal, setGoal] = useState(String(Math.max(1000000, Math.round(appState.profile.fiTarget || 50000000))));
  const [age, setAge] = useState(String(appState.profile.age || 32));

  const results = useMemo(() => {
    const base = {
      currentCorpus: Math.max(0, parseFloat(corpus) || 0),
      monthlySip: Math.max(0, parseFloat(sip) || 0),
      annualStepUpPercent: Math.max(0, parseFloat(stepUp) || 0),
      fiGoal: Math.max(1, parseFloat(goal) || 1),
      currentAge: Math.max(0, parseFloat(age) || 30),
    };
    return compareFIScenarios([
      { ...base, label: 'Conservative (8%)', annualReturnPercent: 8 },
      { ...base, label: 'Moderate (10%)', annualReturnPercent: 10 },
      { ...base, label: 'Base (12%)', annualReturnPercent: 12 },
      { ...base, label: 'Optimistic (15%)', annualReturnPercent: 15 },
      { ...base, label: 'Higher SIP (+25%)', monthlySip: Math.round(base.monthlySip * 1.25), annualReturnPercent: 12 },
    ]);
  }, [corpus, sip, stepUp, goal, age]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Baseline assumptions</CardTitle>
        </CardHeader>
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <label htmlFor="sc-corpus" className="text-xs font-medium text-(--color-foreground)">Current corpus (₹)</label>
            <Input id="sc-corpus" type="number" min="0" step="100000" value={corpus} onChange={(e) => setCorpus(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="sc-sip" className="text-xs font-medium text-(--color-foreground)">Monthly SIP (₹)</label>
            <Input id="sc-sip" type="number" min="0" step="5000" value={sip} onChange={(e) => setSip(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="sc-stepup" className="text-xs font-medium text-(--color-foreground)">Annual step-up (%)</label>
            <Input id="sc-stepup" type="number" min="0" max="50" step="1" value={stepUp} onChange={(e) => setStepUp(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="sc-goal" className="text-xs font-medium text-(--color-foreground)">FI target (₹)</label>
            <Input id="sc-goal" type="number" min="100000" step="500000" value={goal} onChange={(e) => setGoal(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="sc-age" className="text-xs font-medium text-(--color-foreground)">Current age</label>
            <Input id="sc-age" type="number" min="18" max="80" step="1" value={age} onChange={(e) => setAge(e.target.value)} />
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Side-by-side FI timeline</CardTitle>
        </CardHeader>
        <CardBody className="p-0">
          <Table>
            <TableHead>
              <TableRow>
                <TableHeaderCell>Scenario</TableHeaderCell>
                <TableHeaderCell align="right">Monthly SIP</TableHeaderCell>
                <TableHeaderCell align="right">Return</TableHeaderCell>
                <TableHeaderCell align="right">Years to FI</TableHeaderCell>
                <TableHeaderCell align="right">FI age</TableHeaderCell>
                <TableHeaderCell align="right">Projected corpus</TableHeaderCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {results.map((r) => (
                <TableRow key={r.label}>
                  <TableCell className="font-medium">{r.label}</TableCell>
                  <TableNumericCell>{formatCurrency(r.assumptions.monthlySip, 0)}</TableNumericCell>
                  <TableNumericCell>{r.assumptions.annualReturnPercent}%</TableNumericCell>
                  <TableNumericCell>
                    {r.unreachable || r.monthsToGoal === null ? 'Unreachable' : `${(r.monthsToGoal / 12).toFixed(1)} yrs`}
                  </TableNumericCell>
                  <TableNumericCell>
                    {r.unreachable || r.ageAtGoal === null ? (
                      <StatusBadge variant="warning">83+ yrs</StatusBadge>
                    ) : (
                      `${r.ageAtGoal.toFixed(1)}`
                    )}
                  </TableNumericCell>
                  <TableNumericCell>{formatCurrency(r.projectedCorpus, 0)}</TableNumericCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardBody>
      </Card>
    </div>
  );
}

type LabMode = 'inflation' | 'fd-ladder' | 'debt-payoff' | 'rent-buy' | 'salary-growth' | 'withdrawal-sequence';

export function ScenarioLabPanel() {
  const [mode, setMode] = useState<LabMode>('inflation');
  const [a, setA] = useState('1000000');
  const [b, setB] = useState('6');
  const [c, setC] = useState('15');
  const [d, setD] = useState('40000');
  const [e, setE] = useState('8000000');
  const [seed, setSeed] = useState('42');

  const nA = parseFloat(a) || 0;
  const nB = parseFloat(b) || 0;
  const nC = parseFloat(c) || 0;
  const nD = parseFloat(d) || 0;
  const nE = parseFloat(e) || 0;
  const nSeed = parseInt(seed, 10) || 42;

  const output = useMemo(() => {
    switch (mode) {
      case 'inflation': {
        const val = projectInflation(nA, nB, nC);
        return {
          title: 'Future cost after inflation',
          value: val !== null ? formatCurrency(val, 0) : 'Invalid inputs',
          sub: `${formatCurrency(nA, 0)} today at ${nB}% inflation over ${nC} years`,
        };
      }
      case 'fd-ladder': {
        const val = fdLadderValue(nA, nB, nC, 4);
        return {
          title: 'Maturity value (quarterly compounding)',
          value: val !== null ? formatCurrency(val, 0) : 'Invalid inputs',
          sub: `${formatCurrency(nA, 0)} principal at ${nB}% for ${nC} years`,
        };
      }
      case 'debt-payoff': {
        const months = debtPayoffMonths(nA, nB, nD);
        return {
          title: 'Payoff duration',
          value: months !== null ? `${months} months (${(months / 12).toFixed(1)} yrs)` : 'Payment below interest',
          sub: `${formatCurrency(nA, 0)} balance at ${nB}% with ${formatCurrency(nD, 0)}/mo payment`,
        };
      }
      case 'rent-buy': {
        const res = rentVsBuy({
          monthlyRent: nD,
          annualRentIncreasePercent: nB,
          homePrice: Math.max(1, nE),
          downPayment: Math.min(nA, nE),
          annualHomeGrowthPercent: 6,
          years: Math.max(1, nC),
        });
        return {
          title: 'Rent paid vs home equity',
          value: res ? `${formatCurrency(res.rentCost, 0)} / ${formatCurrency(res.equity, 0)}` : 'Invalid inputs',
          sub: res ? `Projected home value: ${formatCurrency(res.homeValue, 0)} after ${nC} yrs` : 'Check down payment <= home price',
        };
      }
      case 'salary-growth': {
        const list = salaryGrowth(nA, nB, Math.min(40, nC));
        const final = list ? list[list.length - 1] : null;
        return {
          title: 'Projected salary at end of horizon',
          value: final !== null ? formatCurrency(final, 0) : 'Invalid inputs',
          sub: `${formatCurrency(nA, 0)} growing at ${nB}% for ${Math.min(40, nC)} years`,
        };
      }
      case 'withdrawal-sequence': {
        const res = withdrawalSequenceRisk(nA, nD * 12, nB, Math.min(50, nC), nSeed);
        return {
          title: 'Stress-tested ending corpus',
          value: res ? formatCurrency(res.endingCorpus, 0) : 'Invalid inputs',
          sub: res ? (res.depleted ? 'Depleted under volatile sequence' : 'Survived volatile return sequence') : 'Check inputs',
        };
      }
    }
  }, [mode, nA, nB, nC, nD, nE, nSeed]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>Choose model</CardTitle>
          <div className="w-56">
            <Select value={mode} onValueChange={(v) => setMode(v as LabMode)} aria-label="Scenario lab model">
              <SelectItem value="inflation">Inflation impact</SelectItem>
              <SelectItem value="fd-ladder">FD compounding ladder</SelectItem>
              <SelectItem value="debt-payoff">Debt payoff months</SelectItem>
              <SelectItem value="rent-buy">Rent vs buy</SelectItem>
              <SelectItem value="salary-growth">Salary growth</SelectItem>
              <SelectItem value="withdrawal-sequence">Sequence of returns risk</SelectItem>
            </Select>
          </div>
        </CardHeader>
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="lab-a" className="text-xs font-medium text-(--color-foreground)">
              {mode === 'rent-buy' ? 'Down payment (₹)' : mode === 'salary-growth' ? 'Current salary (₹)' : 'Principal / amount (₹)'}
            </label>
            <Input id="lab-a" type="number" min="0" value={a} onChange={(ev) => setA(ev.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="lab-b" className="text-xs font-medium text-(--color-foreground)">
              {mode === 'rent-buy' ? 'Rent hike (%/yr)' : 'Annual rate (%)'}
            </label>
            <Input id="lab-b" type="number" step="0.5" value={b} onChange={(ev) => setB(ev.target.value)} />
          </div>
          {mode !== 'debt-payoff' && (
            <div className="space-y-1">
              <label htmlFor="lab-c" className="text-xs font-medium text-(--color-foreground)">Years</label>
              <Input id="lab-c" type="number" min="1" max="50" value={c} onChange={(ev) => setC(ev.target.value)} />
            </div>
          )}
          {(mode === 'debt-payoff' || mode === 'rent-buy' || mode === 'withdrawal-sequence') && (
            <div className="space-y-1">
              <label htmlFor="lab-d" className="text-xs font-medium text-(--color-foreground)">
                {mode === 'debt-payoff' ? 'Monthly payment (₹)' : mode === 'rent-buy' ? 'Monthly rent (₹)' : 'Monthly withdrawal (₹)'}
              </label>
              <Input id="lab-d" type="number" min="0" value={d} onChange={(ev) => setD(ev.target.value)} />
            </div>
          )}
          {mode === 'rent-buy' && (
            <div className="space-y-1">
              <label htmlFor="lab-e" className="text-xs font-medium text-(--color-foreground)">Home price (₹)</label>
              <Input id="lab-e" type="number" min="1" value={e} onChange={(ev) => setE(ev.target.value)} />
            </div>
          )}
          {mode === 'withdrawal-sequence' && (
            <div className="space-y-1">
              <label htmlFor="lab-seed" className="text-xs font-medium text-(--color-foreground)">Random seed</label>
              <Input id="lab-seed" type="number" value={seed} onChange={(ev) => setSeed(ev.target.value)} />
            </div>
          )}
        </CardBody>
      </Card>

      <MetricRow label={output.title} value={output.value} context={output.sub} />
    </div>
  );
}

export function LoanPrepayPanel() {
  usePortfolioSaved();
  const savedLoans = useMemo(
    () =>
      Object.entries(appState.liabilities ?? {}).map(([id, item]) => ({
        id,
        label: item.name || id,
        ...item,
      })),
    [appState._lastSavedAt],
  );

  const [selectedId, setSelectedId] = useState<string>(savedLoans[0]?.id ?? 'custom');
  const first = savedLoans[0];
  const [balance, setBalance] = useState(String(first?.amount ?? 3000000));
  const [rate, setRate] = useState(String(first?.annualRatePercent ?? 8.75));
  const [emi, setEmi] = useState(String(first?.emiAmount ?? Math.round(emiFor(3000000, 8.75, 180) ?? 30000)));
  const [prepay, setPrepay] = useState('500000');
  const [investReturn, setInvestReturn] = useState('11');

  const onSelectLoan = (id: string) => {
    setSelectedId(id);
    const match = savedLoans.find((l) => l.id === id);
    if (match) {
      setBalance(String(match.amount));
      setRate(String(match.annualRatePercent ?? 9));
      setEmi(String(match.emiAmount ?? Math.round(emiFor(match.amount, match.annualRatePercent ?? 9, match.tenureMonths ?? 180) ?? 0)));
    }
  };

  const balVal = Math.max(0, parseFloat(balance) || 0);
  const rateVal = Math.max(0, parseFloat(rate) || 0);
  const emiVal = Math.max(0, parseFloat(emi) || 0);
  const prepayVal = Math.max(0, parseFloat(prepay) || 0);
  const invRate = Math.max(0, parseFloat(investReturn) || 0) / 100;

  const impact = useMemo(
    () =>
      prepayImpact(
        { amount: balVal, name: 'Loan', annualRatePercent: rateVal, emiAmount: emiVal },
        prepayVal,
      ),
    [balVal, rateVal, emiVal, prepayVal],
  );

  const altYears = impact.monthsWithoutPrepay ? impact.monthsWithoutPrepay / 12 : 0;
  const altInvestmentGain = altYears > 0 ? prepayVal * (Math.pow(1 + invRate, altYears) - 1) : 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>Loan &amp; prepayment inputs</CardTitle>
          {savedLoans.length > 0 && (
            <div className="w-56">
              <Select value={selectedId} onValueChange={onSelectLoan} aria-label="Choose saved loan">
                {savedLoans.map((l) => (
                  <SelectItem key={l.id} value={l.id}>{l.label}</SelectItem>
                ))}
                <SelectItem value="custom">Custom loan</SelectItem>
              </Select>
            </div>
          )}
        </CardHeader>
        <CardBody className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1">
            <label htmlFor="lp-bal" className="text-xs font-medium text-(--color-foreground)">Balance (₹)</label>
            <Input id="lp-bal" type="number" min="0" step="50000" value={balance} onChange={(e) => setBalance(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="lp-rate" className="text-xs font-medium text-(--color-foreground)">Interest rate (%)</label>
            <Input id="lp-rate" type="number" min="0" max="40" step="0.25" value={rate} onChange={(e) => setRate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="lp-emi" className="text-xs font-medium text-(--color-foreground)">Current EMI (₹)</label>
            <Input id="lp-emi" type="number" min="0" step="1000" value={emi} onChange={(e) => setEmi(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="lp-prepay" className="text-xs font-medium text-(--color-foreground)">One-time prepay (₹)</label>
            <Input id="lp-prepay" type="number" min="0" step="25000" value={prepay} onChange={(e) => setPrepay(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="lp-inv" className="text-xs font-medium text-(--color-foreground)">Alt. invest return (%)</label>
            <Input id="lp-inv" type="number" min="0" max="25" step="0.5" value={investReturn} onChange={(e) => setInvestReturn(e.target.value)} />
          </div>
        </CardBody>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow
          label="Interest saved"
          value={impact.interestSaved !== null ? formatCurrency(impact.interestSaved, 0) : '—'}
          context="Guaranteed return"
        />
        <MetricRow
          label="Months saved"
          value={impact.monthsSaved !== null ? `${impact.monthsSaved} mo` : '—'}
          context={
            impact.monthsWithoutPrepay !== null && impact.monthsWithPrepay !== null
              ? `${impact.monthsWithoutPrepay} → ${impact.monthsWithPrepay} months`
              : 'Increase EMI above interest'
          }
        />
        <MetricRow
          label="Alt. invest gain"
          value={altYears > 0 ? formatCurrency(altInvestmentGain, 0) : '—'}
          context={`Pre-tax at ${investReturn}% over ${altYears.toFixed(1)} yrs`}
        />
        <MetricRow
          label="Verdict (pre-tax)"
          value={
            impact.interestSaved === null
              ? 'Check EMI'
              : altInvestmentGain > impact.interestSaved
                ? 'Investing leads'
                : 'Prepaying leads'
          }
          context="Prepay is risk-free"
        />
      </div>
    </div>
  );
}
