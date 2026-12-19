import { expect, test } from '@playwright/test';

test('MF Central refresh is a guided new-tab link with explicit upload instructions', async ({
  page,
}) => {
  await page.goto('/profile');
  const link = page.locator('#mf-central-refresh-btn');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://app.mfcentral.com/investor/signin');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', /noopener/);

  const guidance = page.locator('#mf-central-guidance');
  await expect(guidance).toContainText('Sign in only on MF Central');
  await expect(guidance).toContainText('never uploaded');
  await expect(page.locator('#cas-last-import')).toContainText(/No CAS import yet|Last CAS import/);

  // Manual import path must remain available alongside the guided refresh.
  await expect(page.locator('#import-pdf-btn')).toBeVisible();
});

test('dashboard shows CAS freshness state', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.locator('#cas-freshness-value')).toBeVisible();
});

// S5 regression: a hostile scheme name (as could arrive from a crafted CAS PDF
// or tampered backup) must render as inert text, never as HTML.
const HOSTILE_SCHEME_NAME = '<img src=x onerror="window.__xss=1">Hostile Fund';

test('hostile scheme name renders inert and never executes', async ({ page }) => {
  await page.addInitScript((name) => {
    // Seed guest-mode state as if the hostile name was already imported.
    localStorage.setItem(
      'fireOS_v2:anonymous',
      JSON.stringify({
        sip: {
          sip1: { name, units: 10, startDate: '2026-01', monthlyAmount: 1000 },
        },
      }),
    );
  }, HOSTILE_SCHEME_NAME);

  await page.goto('/profile');
  await page.getByRole('tab', { name: 'Holdings' }).click();

  // The raw string survives as input text (React sets the DOM property),
  // never parsed as HTML.
  const hostileInput = await page
    .locator('input')
    .evaluateAll(
      (inputs, expected) => inputs.some((el) => (el as HTMLInputElement).value === expected),
      HOSTILE_SCHEME_NAME,
    );
  await expect(hostileInput).toBe(true);

  // No payload element was created and no handler ran.
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  const executed = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss);
  expect(executed).toBeUndefined();
});
