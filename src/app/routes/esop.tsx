/** ESOP route (React port): live valuation, triggers, tax planner, grants. */
import { useEffect, useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { createFeatureContext } from '../../core/feature-context';
import { planEmployeeEquity, equityInstrumentLabels } from '../../modules/esop/equity-planning';
import { totalNetWorth } from '../../modules/dashboard/kpis';
import { usePortfolioSaved } from '../providers';
import { Button, Card, CardTitle, EmptyState, Input, ListItem, ListItemLead, ListItemMeta, ListItemValue, MetricRow, Progress, StatusBadge } from '../ui';
import type { EsopValuation } from '../../modules/api/esop';
import type { EquityGrant } from '../../types/state';

function formatLakhs(value: number): string {
  return `${(value / 100000).toFixed(0)}L`;
}

export function EsopRoute() {
  usePortfolioSaved();
  const state = appState;
  const [valuations, setValuations] = useState<EsopValuation[]>([]);
  const [loading, setLoading] = useState(true);
  const [shares, setShares] = useState<number>(state.esopDetails.liquidationShares ?? state.esopDetails.shares ?? 0);
  const [fmv, setFmv] = useState<number>(state.esopDetails.vestingFmv ?? state.esopDetails.grantPrice ?? 0);
  const [price, setPrice] = useState<number>(state.esopDetails.currentPrice ?? 0);
  const [priceEdited, setPriceEdited] = useState(false);
  const [slab, setSlab] = useState<number>(state.profile.taxSlabRate ?? 30);
  const [, force] = useState(0);
  const rerender = () => force((n) => n + 1);

  const fetchLive = async () => {
    setLoading(true);
    try {
      const context = createFeatureContext(state);
      const results = await context.ports.marketData.fetchEsopValuations(state.esopDetails.holdings || []);
      setValuations(results);
      const live = results.find((r) => r.quote !== null)?.quote?.price;
      if (live !== undefined && !priceEdited) setPrice(live);
      const total = results.reduce((sum, r) => sum + (r.value ?? 0), 0);
      state.esop.esop = { amount: total, currency: 'INR' };
      persistPortfolioState(state, { sync: false });
    } catch {
      setValuations([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void fetchLive(); }, []);

  const first = valuations.find((r) => r.quote !== null);
  const rate = first?.rate ?? null;
  const currency = first?.holding.currency ?? state.esopDetails.holdings?.[0]?.currency ?? 'local currency';
  const grossInr = valuations.reduce((sum, r) => sum + (r.value ?? 0), 0);
  const { netWorth } = totalNetWorth(state);
  const percent = netWorth > 0 ? (grossInr / netWorth) * 100 : 0;

  const equityPlan = planEmployeeEquity(state.esopDetails.grants ?? [], {
    investableAssetsInr: netWorth > 0 ? netWorth : null,
    goalShortfallInr: state.goals.length ? state.goals.reduce((t, g) => t + Math.max(0, g.targetToday - g.currentAmount), 0) : null,
  });
  const legacyRows = (state.esopDetails.grants?.length ?? 0) === 0
    ? (state.esopDetails.holdings ?? []).map((h) => ({
        symbol: h.symbol || h.name,
        quantity: h.quantity,
        currency: h.currency,
        valueInr: valuations.find((r) => r.holding === h)?.value ?? null,
      }))
    : [];

  const fxRate = rate ?? 1;
  const gross = shares * price * fxRate;
  const perquisiteTax = shares * fmv * fxRate * (slab / 100);
  const ltcgTax = shares * Math.max(0, price - fmv) * fxRate * 0.125;
  const netRealized = gross - perquisiteTax - ltcgTax;
  let remainder = netRealized;
  const goalAllocations: Array<{ label: string; amount: number }> = [];
  for (const rule of state.liquidationRules ?? []) {
    if (!rule.active || rule.kind !== 'goal' || !rule.allocateAmount || rule.allocateAmount <= 0) continue;
    const amount = Math.min(rule.allocateAmount, Math.max(0, remainder));
    if (amount <= 0) continue;
    goalAllocations.push({ label: rule.label, amount });
    remainder -= amount;
  }
  const buckets = state.fundBuckets?.length ? state.fundBuckets : [];
  const targetSum = buckets.reduce((sum, b) => sum + (b.targetPercent || 0), 0);
  const bucketAllocations = buckets.map((b) => {
    const weight = targetSum > 0 ? b.targetPercent / targetSum : 1 / Math.max(1, buckets.length);
    return { label: b.label, percent: Math.round(weight * 1000) / 10, amount: remainder * weight };
  });

  const persistCalc = () => {
    state.esopDetails.liquidationShares = shares;
    state.esopDetails.vestingFmv = fmv;
    state.esopDetails.currentPrice = price;
    state.esopDetails.slabRate = slab;
    persistPortfolioState(state, { sync: false });
  };

  const addGrant = () => {
    const val = (id: string) => (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? '';
    const num = (id: string) => parseFloat(val(id)) || 0;
    const grant: EquityGrant = {
      id: `grant-${Date.now()}`,
      kind: (val('equity-kind') as EquityGrant['kind']) || 'esop',
      symbol: val('equity-symbol'),
      grantedQuantity: num('equity-granted'),
      vestedQuantity: num('equity-vested'),
      exercisedQuantity: num('equity-exercised'),
      soldQuantity: num('equity-sold'),
      strikePrice: num('equity-strike'),
      fairMarketValue: num('equity-price'),
      currency: val('equity-currency') || 'INR',
      valuationAsOf: val('equity-date'),
      fxToInr: (val('equity-currency') || 'INR').toUpperCase() === 'INR' ? 1 : undefined,
      fxAsOf: val('equity-date') || undefined,
    };
    if (!grant.symbol || grant.grantedQuantity <= 0) return;
    state.esopDetails.grants = [...(state.esopDetails.grants ?? []), grant];
    persistPortfolioState(state, { sync: false });
    rerender();
  };

  const grossCovered = grossInr > 0 ? Math.min(100, Math.round((netRealized / grossInr) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">ESOP Valuation &amp; Liquidation Planner</h1>
          <p className="mt-1 text-sm text-(--color-muted-foreground)">Manage, track, and plan employee stock holdings</p>
        </div>
        <Button variant="secondary" onClick={() => void fetchLive()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh Live Data'}</Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow label="Gross value" value={formatLakhs(grossInr)} context="INR" />
        <MetricRow label="Net realized" value={formatCurrency(netRealized, 0)} context="After taxes" />
        <MetricRow label="Taxes" value={formatCurrency(perquisiteTax + ltcgTax, 0)} context="Perquisite + LTCG" />
        <MetricRow label="Of net worth" value={`${percent.toFixed(0)}%`} context="ESOP share of total net worth" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-2">
          <CardTitle>Live Valuation</CardTitle>
          <StatusBadge variant={loading ? 'neutral' : 'info'}>
            {loading ? 'Refreshing…' : 'Live data'}
          </StatusBadge>
          <p className="text-sm text-(--color-muted-foreground)">Holdings: {state.esopDetails.holdings?.length || 0} positions · {state.esopDetails.shares ?? 0} shares · {percent.toFixed(0)}% of net worth</p>
          <p className="text-sm text-(--color-muted-foreground)">1 {currency} = {rate === null ? 'Not yet priced' : formatCurrency(rate, 2)}</p>
        </Card>
        <Card className="flex flex-col gap-3">
          <CardTitle>Trigger Monitor</CardTitle>
          {(state.liquidationRules ?? []).map((rule) => (
            <ListItem key={rule.id}>
              <ListItemLead>
                <span>{rule.label}</span>
                {rule.note && <ListItemMeta>{rule.note}</ListItemMeta>}
              </ListItemLead>
              <ListItemValue>
                <input
                  type="checkbox"
                  checked={rule.active}
                  onChange={(event) => { rule.active = event.target.checked; persistPortfolioState(state, { sync: false }); rerender(); }}
                />
              </ListItemValue>
            </ListItem>
          ))}
          {(state.liquidationRules ?? []).length === 0 ? (
            <EmptyState reason="No liquidation rules configured." benefit="Add rules to automate sell decisions at price targets." />
          ) : null}
        </Card>
      </div>

      <Card className="flex flex-col gap-4">
        <CardTitle>Tax Calculator &amp; Liquidation Planner</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input id="calc-shares" label="Shares to Liquidate" type="number" value={shares || ''} onChange={(e) => setShares(parseFloat(e.target.value) || 0)} onBlur={persistCalc} />
          <Input id="calc-fmv" label={`Vesting FMV (${currency})`} type="number" value={fmv || ''} onChange={(e) => setFmv(parseFloat(e.target.value) || 0)} onBlur={persistCalc} />
          <Input id="calc-price" label={`Current Price (${currency})`} type="number" value={price || ''} onChange={(e) => { setPrice(parseFloat(e.target.value) || 0); setPriceEdited(true); }} onBlur={persistCalc} />
          <Input id="calc-slab" label="Income Tax Slab Rate (%)" type="number" value={slab} onChange={(e) => setSlab(parseFloat(e.target.value) || 0)} onBlur={persistCalc} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div><p className="text-xs text-(--color-muted-foreground)">Gross Sale Value</p><p className="font-bold tabular-nums">{formatCurrency(gross, 0)}</p></div>
          <div><p className="text-xs text-(--color-muted-foreground)">India Perquisite Tax (Slab)</p><p className="font-bold tabular-nums">{formatCurrency(perquisiteTax, 0)}</p></div>
          <div><p className="text-xs text-(--color-muted-foreground)">LTCG Tax (12.5%)</p><p className="font-bold tabular-nums">{formatCurrency(ltcgTax, 0)}</p></div>
          <div><p className="text-xs text-(--color-muted-foreground)">Net Realized Value</p><p className="font-bold tabular-nums">{formatCurrency(netRealized, 0)}</p></div>
        </div>
        <Progress value={grossCovered} label="Net realized vs gross" detail={`${100 - grossCovered}% lost to taxes`} />
        {goalAllocations.map((a) => (
          <p key={a.label} className="text-sm"><span className="text-(--color-muted-foreground)">{a.label} goal:</span> <strong className="tabular-nums">{formatCurrency(a.amount, 0)}</strong></p>
        ))}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {bucketAllocations.map((b) => (
            <p key={b.label} className="text-sm"><span className="text-(--color-muted-foreground)">{b.label} — {b.percent}%:</span> <strong className="tabular-nums">{formatCurrency(b.amount, 0)}</strong></p>
          ))}
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>Employee equity lifecycle</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Available value</p>
            <p className="font-bold tabular-nums">{equityPlan.availableValueInr === null ? 'Not yet priced' : formatCurrency(equityPlan.availableValueInr, 0)}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Restricted / unvested</p>
            <p className="font-bold tabular-nums">{equityPlan.restrictedValueInr === null ? 'Not yet priced' : formatCurrency(equityPlan.restrictedValueInr, 0)}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Detailed-grant concentration</p>
            <p className="font-bold">{equityPlan.concentrationPercent === null ? 'Not yet priced' : `${equityPlan.concentrationPercent.toFixed(1)}%`}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Detailed-grant goal scenario</p>
            <p className="font-bold tabular-nums">{equityPlan.liquidationToGoalsInr === null ? 'Not yet priced' : formatCurrency(equityPlan.liquidationToGoalsInr, 0)}</p>
          </div>
        </div>
        {equityPlan.grants.length > 0 ? (
          <div className="flex flex-col gap-0">
            {equityPlan.grants.map((summary) => (
              <ListItem key={summary.grant.id}>
                <ListItemLead>
                  <span className="font-medium text-(--color-foreground)">{summary.grant.symbol || 'Unnamed'}</span>
                  <ListItemMeta>{equityInstrumentLabels[summary.grant.kind]} · {summary.lifecycle}</ListItemMeta>
                </ListItemLead>
                <ListItemValue>
                  <span className="tabular-nums">{summary.valuationStatus === 'current' && summary.valueInr !== null ? formatCurrency(summary.valueInr, 0) : 'Not yet priced'}</span>
                </ListItemValue>
              </ListItem>
            ))}
          </div>
        ) : legacyRows.length > 0 ? (
          <div className="flex flex-col gap-0">
            {legacyRows.map((row) => (
              <ListItem key={row.symbol}>
                <ListItemLead>
                  <span className="font-medium text-(--color-foreground)">{row.symbol || 'Unnamed'}</span>
                  <ListItemMeta>Legacy holding (from Profile) · {row.quantity} shares · {row.currency}</ListItemMeta>
                </ListItemLead>
                <ListItemValue>
                  <span className="tabular-nums">{row.valueInr !== null ? formatCurrency(row.valueInr, 0) : 'Not yet priced'}</span>
                </ListItemValue>
              </ListItem>
            ))}
          </div>
        ) : (
          <EmptyState reason="No detailed grants recorded yet." benefit="Add grants below to track vesting, exercise, and liquidation." />
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Input id="equity-kind" label="Type" type="text" defaultValue="esop" />
          <Input id="equity-symbol" label="Symbol" type="text" />
          <Input id="equity-granted" label="Granted" type="number" />
          <Input id="equity-vested" label="Vested" type="number" />
          <Input id="equity-exercised" label="Exercised" type="number" defaultValue="0" />
          <Input id="equity-sold" label="Sold" type="number" defaultValue="0" />
          <Input id="equity-strike" label="Strike / cost" type="number" defaultValue="0" />
          <Input id="equity-price" label="Price" type="number" />
          <Input id="equity-currency" label="Currency" type="text" defaultValue="INR" />
          <Input id="equity-date" label="Valuation date" type="date" />
          <Input id="equity-salary-pct" label="Salary % to plan (optional)" type="number" />
          <Input id="equity-dividend" label="Dividend/share (optional)" type="number" />
        </div>
        <Button variant="primary" onClick={addGrant}>Add grant</Button>
        <p className="text-xs text-(--color-muted-foreground)">{equityPlan.assumptions.join(' ')}</p>
      </Card>
    </div>
  );
}
