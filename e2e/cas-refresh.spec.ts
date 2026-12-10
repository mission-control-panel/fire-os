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
