/**
 * Deterministic, read-only assistant tools (FIRE26-21). Every number comes from
 * the same engines the UI uses; nothing here mutates state, places orders, or
 * treats tool arguments (fund names, free text) as instructions.
 */
import type { FireOSState } from '../../types/state';
import { totalNetWorth } from '../../modules/dashboard/kpis';
import { portfolioSafetyReport } from '../../modules/financial-safety/safety-engine';
import { assessInsuranceNeeds, goalShortfallForInsurance, safeInsuranceSum } from '../../modules/insurance/insurance-planning';
import { projectDefaultRetirement } from '../../modules/retirement/retirement-engine';
import { planGoal } from '../../modules/plan/goal-planning';
import { resolveAssumptions } from '../../types/portfolio';
import { localISODate } from '../formatters';

export const ASSISTANT_TOOL_NAMES = [
  'portfolio_summary', 'allocation_drift', 'emergency_runway', 'retirement_projection', 'goals_progress', 'insurance_gap', 'todos_list',
] as const;
export type AssistantToolName = (typeof ASSISTANT_TOOL_NAMES)[number];

export interface ToolResult {
  tool: AssistantToolName;
  ok: boolean;
  data: Record<string, unknown>;
  provenance: { source: string; valuationStatus: 'complete' | 'partial' };
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function runAssistantTool(state: FireOSState, tool: string): ToolResult {
  const { netWorth, breakdown, liabilities, valuation } = totalNetWorth(state);
  const provenance = { source: 'fire-os deterministic engines (same as dashboard)', valuationStatus: valuation.hasUnknownValues ? 'partial' as const : 'complete' as const };
  const safety = portfolioSafetyReport(state);

  switch (tool as AssistantToolName) {
    case 'portfolio_summary':
      return { tool: 'portfolio_summary', ok: true, provenance, data: {
        netWorth, liabilities, breakdown,
        pricedPercent: valuation.coveragePercent === null ? null : Number(valuation.coveragePercent.toFixed(1)),
        unpricedHoldings: valuation.unpricedHoldings, staleHoldings: valuation.staleHoldings,
      } };
    case 'allocation_drift':
      return { tool: 'allocation_drift', ok: safety.allocation.status === 'available', provenance, data: {
        status: safety.allocation.status,
        recommendations: safety.allocation.status === 'available' ? safety.allocation.recommendations : [],
      } };
    case 'emergency_runway':
      return { tool: 'emergency_runway', ok: safety.liquidity.status === 'available', provenance, data: {
        status: safety.liquidity.status, runwayMonths: safety.liquidity.runwayMonths,
        accessibleValue: safety.liquidity.accessibleValue,
      } };
    case 'retirement_projection': {
      const monthlyExpenses = num(state.profile.monthlyExpenses);
      const assumptions = resolveAssumptions(state.profile);
      const projection = projectDefaultRetirement({
        ...breakdown,
        liabilities: valuation.hasUnknownValues ? 0 : liabilities,
        currentAge: num(state.profile.age) > 0 ? num(state.profile.age) : 30,
        monthlyExpenses: monthlyExpenses * 12,
        monthlyContribution: Object.values(state.sip).reduce((s, f) => s + num(f.monthlyAmount), 0),
        taxRate: Math.min(0.99, Math.max(0, num(state.profile.taxSlabRate) / 100)),
        dataComplete: !valuation.hasUnknownValues,
        assumptions,
        retirementAge: state.profile.retirementAge ?? undefined,
        lifeExpectancy: state.profile.lifeExpectancy ?? undefined,
      });
      return {
        tool: 'retirement_projection',
        ok: projection.status !== 'unavailable',
        provenance,
        data: {
          status: projection.status,
          uncertainty: projection.uncertainty,
          yearsToRetirement: projection.yearsToRetirement,
          fireEligibleCorpus: projection.corpus.netFireEligibleCorpus,
          requiredCorpusAtRetirement: projection.requiredCorpusAtRetirement,
          projectedCorpusAtRetirement: projection.projectedCorpusAtRetirement,
          shortfallAtRetirement: projection.shortfallAtRetirement,
          assumptions,
        },
      };
    }
    case 'goals_progress':
      return { tool: 'goals_progress', ok: true, provenance, data: {
        goals: state.goals.map((g) => ({ id: g.id, name: g.name, kind: g.kind, ...planGoal(g) })),
      } };
    case 'insurance_gap': {
      const annualIncome = num(state.profile.monthlyIncome) * 12;
      const familySize = Math.max(1, state.insurance.health.familySize || 1);
      const needs = assessInsuranceNeeds({
        annualIncome,
        dependents: Math.max(0, familySize - 1),
        outstandingDebt: safeInsuranceSum(Object.values(state.liabilities ?? {}).map((l) => Math.max(0, l.amount || 0))),
        futureGoalShortfall: goalShortfallForInsurance(state),
        accessibleAssets: safety.liquidity.status === 'available' ? safety.liquidity.accessibleValue : null,
        familySize,
        currentTermCover: num(state.insurance.termLife.currentCover),
        currentHealthCover: num(state.insurance.health.currentCover),
        legacyTermExpiryDate: state.insurance.termLife.expiryDate,
        legacyHealthExpiryDate: state.insurance.health.expiryDate,
        policies: state.insurance.policies,
      });
      return {
        tool: 'insurance_gap',
        ok: annualIncome > 0 || needs.currentTermCover > 0 || needs.currentHealthCover > 0,
        provenance: { source: 'fire-os insurance planning engine (same as /insurance)', valuationStatus: needs.status === 'available' ? 'complete' : 'partial' },
        data: {
          status: needs.status,
          termCover: needs.currentTermCover,
          termTarget: needs.requiredTermCover ?? 0,
          termGap: needs.termGap ?? 0,
          healthCover: needs.currentHealthCover,
          healthTarget: needs.requiredHealthCover,
          healthGap: needs.healthGap,
          assumptions: needs.assumptions,
        },
      };
    }
    case 'todos_list': {
      const today = localISODate();
      const open = (state.todos ?? []).filter((t) => !t.done);
      return { tool: 'todos_list', ok: true, provenance: { source: 'fire-os task list (Plan > My tasks)', valuationStatus: 'complete' }, data: {
        openCount: open.length,
        overdueCount: open.filter((t) => t.dueDate && t.dueDate < today).length,
        todos: open.map((t) => ({ id: t.id, title: t.title, dueDate: t.dueDate ?? null })),
      } };
    }
    default:
      return { tool: tool as AssistantToolName, ok: false, provenance, data: { error: `Unknown tool "${tool}". ` +
        `Available: ${ASSISTANT_TOOL_NAMES.join(', ')}.` } };
  }
}
