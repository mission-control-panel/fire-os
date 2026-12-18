/** One-line footnote explaining which projection assumptions are in effect. */
import { assumptionProvenance, type PortfolioProfile } from '../../types/portfolio';

const FIELD_LABELS = {
  expectedReturn: 'return',
  inflation: 'inflation',
  withdrawalRate: 'withdrawal',
  sipStepUp: 'SIP step-up',
} as const;

interface AssumptionsNoteProps {
  profile: PortfolioProfile;
  /** Also flag when the goal being shown is still the built-in default. */
  showGoalDefault?: boolean;
  /** FI age if the expected return drops 5 points; null = out of reach; undefined = omit. */
  sensitivityYears?: number | null;
}

export function AssumptionsNote({ profile, showGoalDefault, sensitivityYears }: AssumptionsNoteProps) {
  const provenance = assumptionProvenance(profile);
  const defaults = provenance.defaultsInUse.map((field) => FIELD_LABELS[field]);
  return (
    <p className="text-xs text-(--color-muted-foreground)">
      {defaults.length > 0
        ? `defaults in effect: ${defaults.join(', ')} — adjust in Profile.`
        : 'using your assumptions.'}
      {showGoalDefault && provenance.goalIsDefault ? ' default goal in effect — set your own in Profile.' : ''}
      {sensitivityYears !== undefined
        ? sensitivityYears === null
          ? ' sensitivity: at 5pp lower return the goal is not reached within ~83 years.'
          : ` sensitivity: at 5pp lower return, FI at age ${sensitivityYears}.`
        : ''}
    </p>
  );
}
