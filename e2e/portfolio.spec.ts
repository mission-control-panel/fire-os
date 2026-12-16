import { expect, test } from '@playwright/test';

test('starts in guest mode and exposes every dashboard section', async ({ page }) => {
  // Eleven full navigations against a cold Vite dev server shared by four
  // parallel workers: ~20s solo, over the 30s default under load. The
  // assertions are unchanged; only the budget reflects the navigation count.
  test.setTimeout(90_000);
  await page.goto('/');
  await expect(page).toHaveTitle(/FIRE OS/);
  await expect(page.locator('#auth-screen-root')).toBeHidden();
  await expect(
    page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Profile' }),
  ).toBeVisible();

  for (const section of [
    'profile',
    'dashboard',
    'calculators',
    'insurance',
    'plan',
    'goals',
    'esop',
    'assistant',
  ]) {
    await page.goto(`/${section}`);
    await expect(page.locator(`#${section}.active`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${section}$`));
  }

  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Dashboard' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.goto('/profile');
  await expect(
    page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Profile', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await page.goto('/dashboard');
  await expect(
    page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Profile', exact: true }),
  ).not.toHaveAttribute('aria-current');
});

test('loads the authenticated portfolio when credentials are provided', async ({ page }) => {
  test.skip(!process.env.E2E_EMAIL || !process.env.E2E_PASSWORD, 'E2E credentials not configured');

  await page.goto('/');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#auth-screen-root')).toBeVisible();
  await page.locator('#login-email').fill(process.env.E2E_EMAIL!);
  await page.locator('#login-password').fill(process.env.E2E_PASSWORD!);
  await page.locator('#login-submit').click();

  await expect(page.locator('#auth-screen-root')).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Portfolio Profile' })).toBeVisible();

  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.locator('#dashboard')).toBeVisible();
  await expect(page.getByText('Total Net Worth')).toBeVisible();
});

test('keeps profile controls usable on a narrow viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/profile');

  await expect(page.getByRole('heading', { name: 'Portfolio Profile' })).toBeVisible();
  await page.getByRole('tab', { name: 'Holdings' }).click();
  await expect(page.getByRole('heading', { name: 'Liabilities' })).toBeVisible();
  await page.getByRole('button', { name: /Add Liability/ }).click();
  await page.getByRole('button', { name: 'Edit liability' }).click();
  await page.locator('#liability-name-1').fill('Home loan');
  await page.locator('#liability-amount-1').fill('500000');
  await page.getByRole('button', { name: 'Save liability' }).click();
  await page.getByRole('button', { name: 'Edit liability' }).click();
  await page.locator('#liability-amount-1').fill('450000');
  await page.getByRole('button', { name: 'Save liability' }).click();
  await page.getByRole('button', { name: 'Delete liability' }).click();
  await expect(page.locator('#liability-name-1')).toHaveCount(0);
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
});

test('closes the mobile navigation after keyboard route selection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/profile');

  const menu = page.locator('details').first();
  const summary = menu.locator('summary');
  await expect(summary).toHaveAttribute('aria-controls', 'mobile-primary-navigation');
  await summary.press('Enter');
  await expect(menu).toHaveJSProperty('open', true);

  await menu.getByRole('link', { name: 'Dashboard' }).press('Enter');
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(menu).toHaveJSProperty('open', false);
  await expect(summary).toBeFocused();
});

test('downloads a portfolio CSV from Profile', async ({ page }) => {
  await page.goto('/profile');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('tab', { name: 'Data Management' }).click();
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/^fire-os-portfolio-\d{4}-\d{2}-\d{2}\.csv$/);
});
