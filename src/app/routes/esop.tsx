/** ESOP route: live valuation, triggers, tax planner, grants with controlled forms & cloud sync. */
import { useEffect, useState } from 'react';
import { appState } from '../../lib/appState';
import { formatCurrency } from '../../lib/formatters';
import { persistPortfolioState } from '../../lib/storage';
import { createFeatureContext } from '../../core/feature-context';
import { planEmployeeEquity, equityInstrumentLabels } from '../../modules/esop/equity-planning';
import { totalNetWorth } from '../../modules/dashboard/kpis';
import { usePortfolioSaved } from '../providers';
import {
  Button,
  Card,
  CardTitle,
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
import type { EsopValuation } from '../../modules/api/esop';
import type { EquityGrant } from '../../types/state';

function formatCompactInr(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '₹0';
  if (Math.abs(value) >= 10_000_000) return `₹${(value / 10_000_000).toFixed(2)}Cr`;
  if (Math.abs(value) >= 100_000) return `₹${(value / 100_000).toFixed(2)}L`;
  return formatCurrency(value, 0);
}

const EMPTY_GRANT = {
  kind: 'esop' as EquityGrant['kind'],
  symbol: '',
  grantedQuantity: '',
  vestedQuantity: '',
  exercisedQuantity: '0',
  soldQuantity: '0',
  strikePrice: '0',
  fairMarketValue: '',
  currency: 'INR',
  valuationAsOf: '',
};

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
  const [grantDraft, setGrantDraft] = useState(EMPTY_GRANT);
  const [grantError, setGrantError] = useState<string | null>(null);
  const [, force] = useState(0);
  const rerender = () => force((n) => n + 1);

  const fetchLive = async () => {
    setLoading(true);
    try {
      const holdings = state.esopDetails.holdings || [];
      if (holdings.length === 0) {
        setValuations([]);
        return;
      }
      const context = createFeatureContext(state);
      const results = await context.ports.marketData.fetchEsopValuations(holdings);
      setValuations(results);
      const live = results.find((r) => r.quote !== null)?.quote?.price;
      if (live !== undefined && !priceEdited) setPrice(live);
      const pricedResults = results.filter((r) => r.value !== null && Number.isFinite(r.value) && (r.value ?? 0) > 0);
      // Only overwrite stored valuation when live quotes actually returned a positive total.
      if (pricedResults.length > 0) {
        const total = pricedResults.reduce((sum, r) => sum + (r.value ?? 0), 0);
        state.esop.esop = { amount: total, currency: 'INR' };
        persistPortfolioState(state);
      }
    } catch {
      setValuations([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchLive();
  }, []);

  const first = valuations.find((r) => r.quote !== null);
  const rate = first?.rate ?? null;
  const currency = first?.holding.currency ?? state.esopDetails.holdings?.[0]?.currency ?? 'INR';
  const isInr = currency.toUpperCase() === 'INR';
  const fxReady = isInr || (rate !== null && rate > 0);
  const fxRate = isInr ? 1 : (rate ?? 0);

  const grossInr = valuations.reduce((sum, r) => sum + (r.value ?? 0), 0) || state.esop.esop?.amount || 0;
  const { netWorth } = totalNetWorth(state);
  const percent = netWorth > 0 ? (grossInr / netWorth) * 100 : 0;

  const equityPlan = planEmployeeEquity(state.esopDetails.grants ?? [], {
    investableAssetsInr: netWorth > 0 ? netWorth : null,
    goalShortfallInr: state.goals.length ? state.goals.reduce((t, g) => t + Math.max(0, g.targetToday - g.currentAmount), 0) : null,
  });
  const legacyRows =
    (state.esopDetails.grants?.length ?? 0) === 0
      ? (state.esopDetails.holdings ?? []).map((h) => ({
          symbol: h.symbol || h.name,
          quantity: h.quantity,
          currency: h.currency,
          valueInr: valuations.find((r) => r.holding === h)?.value ?? null,
        }))
      : [];

  const gross = fxReady ? shares * price * fxRate : 0;
  const perquisiteTax = fxReady ? shares * fmv * fxRate * (slab / 100) : 0;
  const ltcgTax = fxReady ? shares * Math.max(0, price - fmv) * fxRate * 0.125 : 0;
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
    persistPortfolioState(state);
  };

  const addGrant = () => {
    const symbol = grantDraft.symbol.trim();
    const grantedQuantity = parseFloat(grantDraft.grantedQuantity) || 0;
    if (!symbol || grantedQuantity <= 0) {
      setGrantError('Enter a symbol and a granted quantity greater than 0.');
      return;
    }
    const curr = grantDraft.currency.trim().toUpperCase() || 'INR';
    const grant: EquityGrant = {
      id: `grant-${Date.now()}`,
      kind: grantDraft.kind,
      symbol,
      grantedQuantity,
      vestedQuantity: Math.max(0, parseFloat(grantDraft.vestedQuantity) || 0),
      exercisedQuantity: Math.max(0, parseFloat(grantDraft.exercisedQuantity) || 0),
      soldQuantity: Math.max(0, parseFloat(grantDraft.soldQuantity) || 0),
      strikePrice: Math.max(0, parseFloat(grantDraft.strikePrice) || 0),
      fairMarketValue: Math.max(0, parseFloat(grantDraft.fairMarketValue) || 0),
      currency: curr,
      valuationAsOf: grantDraft.valuationAsOf,
      fxToInr: curr === 'INR' ? 1 : rate ?? undefined,
      fxAsOf: grantDraft.valuationAsOf || undefined,
    };
    state.esopDetails.grants = [...(state.esopDetails.grants ?? []), grant];
    setGrantDraft(EMPTY_GRANT);
    setGrantError(null);
    persistPortfolioState(state);
    rerender();
  };

  const removeGrant = (id: string) => {
    state.esopDetails.grants = (state.esopDetails.grants ?? []).filter((g) => g.id !== id);
    persistPortfolioState(state);
    rerender();
  };

  const grossCovered = gross > 0 ? Math.min(100, Math.round((netRealized / gross) * 100)) : 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-(--font-display) text-[28px] leading-tight font-bold tracking-tight text-(--color-foreground)">
            ESOP Valuation &amp; Liquidation Planner
          </h1>
          <p className="mt-1 text-sm text-(--color-muted-foreground)">
            Manage, track, and plan employee stock holdings
          </p>
        </div>
        <Button variant="secondary" onClick={() => void fetchLive()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh Live Data'}
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricRow label="Gross value" value={formatCompactInr(grossInr)} context="INR" />
        <MetricRow
          label="Net realized"
          value={fxReady ? formatCurrency(netRealized, 0) : 'FX pending'}
          context={fxReady ? 'After taxes' : `Waiting for ${currency} → INR`}
        />
        <MetricRow
          label="Taxes"
          value={fxReady ? formatCurrency(perquisiteTax + ltcgTax, 0) : '—'}
          context="Perquisite + LTCG"
        />
        <MetricRow label="Of net worth" value={`${percent.toFixed(0)}%`} context="ESOP share of net worth" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Live Valuation</CardTitle>
            <StatusBadge variant={loading ? 'neutral' : fxReady ? 'info' : 'warning'}>
              {loading ? 'Refreshing…' : fxReady ? 'Ready' : 'FX pending'}
            </StatusBadge>
          </div>
          <p className="text-sm text-(--color-muted-foreground)">
            Holdings: {state.esopDetails.holdings?.length || 0} positions · {state.esopDetails.shares ?? 0} shares ·{' '}
            {percent.toFixed(0)}% of net worth
          </p>
          <p className="text-sm text-(--color-muted-foreground)">
            1 {currency} = {isInr ? '₹1.00' : rate === null ? 'FX pending' : formatCurrency(rate, 2)}
          </p>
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
                  onChange={(event) => {
                    rule.active = event.target.checked;
                    persistPortfolioState(state);
                    rerender();
                  }}
                />
              </ListItemValue>
            </ListItem>
          ))}
          {(state.liquidationRules ?? []).length === 0 ? (
            <EmptyState
              reason="No liquidation rules configured."
              benefit="Add rules to automate sell decisions at price targets."
            />
          ) : null}
        </Card>
      </div>

      <Card className="flex flex-col gap-4">
        <CardTitle>Tax Calculator &amp; Liquidation Planner</CardTitle>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            id="calc-shares"
            label="Shares to Liquidate"
            type="number"
            min="0"
            value={shares || ''}
            onChange={(e) => setShares(parseFloat(e.target.value) || 0)}
            onBlur={persistCalc}
          />
          <Input
            id="calc-fmv"
            label={`Vesting FMV (${currency})`}
            type="number"
            min="0"
            value={fmv || ''}
            onChange={(e) => setFmv(parseFloat(e.target.value) || 0)}
            onBlur={persistCalc}
          />
          <Input
            id="calc-price"
            label={`Current Price (${currency})`}
            type="number"
            min="0"
            value={price || ''}
            onChange={(e) => {
              setPrice(parseFloat(e.target.value) || 0);
              setPriceEdited(true);
            }}
            onBlur={persistCalc}
          />
          <Input
            id="calc-slab"
            label="Income Tax Slab Rate (%)"
            type="number"
            min="0"
            max="50"
            value={slab}
            onChange={(e) => setSlab(parseFloat(e.target.value) || 0)}
            onBlur={persistCalc}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Gross Sale Value</p>
            <p className="font-mono font-bold tabular-nums">{fxReady ? formatCurrency(gross, 0) : 'FX pending'}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Perquisite Tax (Slab)</p>
            <p className="font-mono font-bold tabular-nums">{fxReady ? formatCurrency(perquisiteTax, 0) : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">LTCG Tax (12.5%)</p>
            <p className="font-mono font-bold tabular-nums">{fxReady ? formatCurrency(ltcgTax, 0) : '—'}</p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Net Realized Value</p>
            <p className="font-mono font-bold tabular-nums">{fxReady ? formatCurrency(netRealized, 0) : 'FX pending'}</p>
          </div>
        </div>
        {fxReady && (
          <Progress value={grossCovered} label="Net realized vs gross" detail={`${100 - grossCovered}% to taxes`} />
        )}
        {goalAllocations.map((a) => (
          <p key={a.label} className="text-sm">
            <span className="text-(--color-muted-foreground)">{a.label} goal:</span>{' '}
            <strong className="font-mono tabular-nums">{formatCurrency(a.amount, 0)}</strong>
          </p>
        ))}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {bucketAllocations.map((b) => (
            <p key={b.label} className="text-sm">
              <span className="text-(--color-muted-foreground)">{b.label} — {b.percent}%:</span>{' '}
              <strong className="font-mono tabular-nums">{formatCurrency(b.amount, 0)}</strong>
            </p>
          ))}
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <CardTitle>Employee equity lifecycle</CardTitle>
        <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Available value</p>
            <p className="font-mono font-bold tabular-nums">
              {equityPlan.availableValueInr === null ? 'Not yet priced' : formatCurrency(equityPlan.availableValueInr, 0)}
            </p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Restricted / unvested</p>
            <p className="font-mono font-bold tabular-nums">
              {equityPlan.restrictedValueInr === null ? 'Not yet priced' : formatCurrency(equityPlan.restrictedValueInr, 0)}
            </p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Grant concentration</p>
            <p className="font-mono font-bold tabular-nums">
              {equityPlan.concentrationPercent === null ? 'Not yet priced' : `${equityPlan.concentrationPercent.toFixed(1)}%`}
            </p>
          </div>
          <div>
            <p className="text-xs text-(--color-muted-foreground)">Grant goal scenario</p>
            <p className="font-mono font-bold tabular-nums">
              {equityPlan.liquidationToGoalsInr === null ? 'Not yet priced' : formatCurrency(equityPlan.liquidationToGoalsInr, 0)}
            </p>
          </div>
        </div>
        {equityPlan.grants.length > 0 ? (
          <div className="flex flex-col gap-0">
            {equityPlan.grants.map((summary) => (
              <ListItem key={summary.grant.id}>
                <ListItemLead>
                  <span className="font-medium text-(--color-foreground)">{summary.grant.symbol || 'Unnamed'}</span>
                  <ListItemMeta>
                    {equityInstrumentLabels[summary.grant.kind]} · {summary.lifecycle}
                  </ListItemMeta>
                </ListItemLead>
                <ListItemValue className="flex items-center gap-3">
                  <span className="font-mono tabular-nums">
                    {summary.valuationStatus === 'current' && summary.valueInr !== null
                      ? formatCurrency(summary.valueInr, 0)
                      : 'Not yet priced'}
                  </span>
                  <Button size="sm" variant="danger" onClick={() => removeGrant(summary.grant.id)}>
                    Remove
                  </Button>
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
                  <ListItemMeta>
                    Legacy holding (from Profile) · {row.quantity} shares · {row.currency}
                  </ListItemMeta>
                </ListItemLead>
                <ListItemValue>
                  <span className="font-mono tabular-nums">
                    {row.valueInr !== null ? formatCurrency(row.valueInr, 0) : 'Not yet priced'}
                  </span>
                </ListItemValue>
              </ListItem>
            ))}
          </div>
        ) : (
          <EmptyState
            reason="No detailed grants recorded yet."
            benefit="Add grants below to track vesting, exercise, and liquidation."
          />
        )}

        <div className="grid gap-3 pt-2 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="equity-kind">Type</FieldLabel>
            <Select
              id="equity-kind"
              value={grantDraft.kind}
              onValueChange={(v) => setGrantDraft((p) => ({ ...p, kind: v as EquityGrant['kind'] }))}
            >
              <SelectItem value="esop">ESOP</SelectItem>
              <SelectItem value="rsu">RSU</SelectItem>
              <SelectItem value="option">Option</SelectItem>
            </Select>
          </div>
          <Input
            id="equity-symbol"
            label="Symbol"
            value={grantDraft.symbol}
            onChange={(e) => {
              setGrantDraft((p) => ({ ...p, symbol: e.target.value }));
              if (grantError) setGrantError(null);
            }}
          />
          <Input
            id="equity-granted"
            label="Granted"
            type="number"
            min="0"
            value={grantDraft.grantedQuantity}
            onChange={(e) => {
              setGrantDraft((p) => ({ ...p, grantedQuantity: e.target.value }));
              if (grantError) setGrantError(null);
            }}
          />
          <Input
            id="equity-vested"
            label="Vested"
            type="number"
            min="0"
            value={grantDraft.vestedQuantity}
            onChange={(e) => setGrantDraft((p) => ({ ...p, vestedQuantity: e.target.value }))}
          />
          <Input
            id="equity-exercised"
            label="Exercised"
            type="number"
            min="0"
            value={grantDraft.exercisedQuantity}
            onChange={(e) => setGrantDraft((p) => ({ ...p, exercisedQuantity: e.target.value }))}
          />
          <Input
            id="equity-sold"
            label="Sold"
            type="number"
            min="0"
            value={grantDraft.soldQuantity}
            onChange={(e) => setGrantDraft((p) => ({ ...p, soldQuantity: e.target.value }))}
          />
          <Input
            id="equity-strike"
            label="Strike / cost"
            type="number"
            min="0"
            value={grantDraft.strikePrice}
            onChange={(e) => setGrantDraft((p) => ({ ...p, strikePrice: e.target.value }))}
          />
          <Input
            id="equity-price"
            label="FMV / price"
            type="number"
            min="0"
            value={grantDraft.fairMarketValue}
            onChange={(e) => setGrantDraft((p) => ({ ...p, fairMarketValue: e.target.value }))}
          />
          <Input
            id="equity-currency"
            label="Currency"
            value={grantDraft.currency}
            onChange={(e) => setGrantDraft((p) => ({ ...p, currency: e.target.value }))}
          />
          <Input
            id="equity-date"
            label="Valuation date"
            type="date"
            value={grantDraft.valuationAsOf}
            onChange={(e) => setGrantDraft((p) => ({ ...p, valuationAsOf: e.target.value }))}
          />
        </div>
        {grantError && <p className="text-xs text-(--color-status-danger)">{grantError}</p>}
        <Button variant="primary" onClick={addGrant} className="self-start">
          Add grant
        </Button>
        <p className="text-xs text-(--color-muted-foreground)">{equityPlan.assumptions.join(' ')}</p>
      </Card>
    </div>
  );
}
