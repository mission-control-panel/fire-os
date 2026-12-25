import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AssumptionsNote } from './assumptions-note';
import type { PortfolioProfile } from '../../types/portfolio';

/**
 * No jsdom here: assert on serialised markup (see ../ui/ui.test.tsx). The note
 * must keep the theme token classes so it cannot silently break dark mode.
 */
const profileOf = (overrides: Partial<PortfolioProfile> = {}): PortfolioProfile => ({
  name: '',
  dateOfBirth: '1990-01-01',
  age: 36,
  taxSlabRate: 0,
  monthlyExpenses: 0,
  fiTarget: null,
  monthlyIncome: 0,
  ...overrides,
});

describe('AssumptionsNote', () => {
  it('lists the assumption fields still falling back to defaults', () => {
    const html = renderToStaticMarkup(<AssumptionsNote profile={profileOf()} />);
    expect(html).toContain('defaults in effect');
    expect(html).toContain('return');
    expect(html).toContain('inflation');
    expect(html).toContain('withdrawal');
    expect(html).toContain('SIP step-up');
  });

  it('omits the defaults line when every assumption is user-set', () => {
    const html = renderToStaticMarkup(
      <AssumptionsNote
        profile={profileOf({
          assumptions: { expectedReturn: 0.12, inflation: 0.05, withdrawalRate: 0.035, sipStepUp: 0.15 },
        })}
      />,
    );
    expect(html).not.toContain('defaults in effect');
    expect(html).toContain('your assumptions');
  });

  it('points at Profile when the goal is still the built-in default', () => {
    const html = renderToStaticMarkup(<AssumptionsNote profile={profileOf()} showGoalDefault />);
    expect(html).toContain('default goal');
    expect(html).toContain('Profile');
  });

  it('skips the goal line unless asked to show it', () => {
    const html = renderToStaticMarkup(
      <AssumptionsNote profile={profileOf({ fiTarget: 40_000_000 })} showGoalDefault />,
    );
    expect(html).not.toContain('default goal');
  });

  it('shows the sensitivity result, or says it is out of reach', () => {
    const reached = renderToStaticMarkup(<AssumptionsNote profile={profileOf()} sensitivityYears={38} />);
    expect(reached).toContain('5pp');
    expect(reached).toContain('38');
    const notReached = renderToStaticMarkup(<AssumptionsNote profile={profileOf()} sensitivityYears={null} />);
    expect(notReached).toContain('not reached');
  });

  it('keeps theme token classes and never the v3 shorthand', () => {
    const html = renderToStaticMarkup(<AssumptionsNote profile={profileOf()} />);
    expect(html).toContain('text-(--color-muted-foreground)');
    expect(html).not.toContain('[--color-');
  });
});
