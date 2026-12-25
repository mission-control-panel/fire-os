import { expect, test } from '@playwright/test';

const SECTIONS = ['profile', 'dashboard', 'calculators', 'insurance', 'plan', 'esop', 'assistant'];

test('every route resolves on a cold load and keeps its container id and active class', async ({
  page,
}) => {
  for (const section of SECTIONS) {
    const path = `/${section}`;
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    const container = page.locator(`#${section}`);
    await expect(container).toBeVisible();
    await expect(container).toHaveClass(/active/);
  }
  // Landing: `/` resolves to the dashboard.
  await page.goto('/');
  await expect(page.locator('#dashboard')).toBeVisible();
});

test('no legacy tab containers remain active after navigating to any migrated route', async ({
  page,
}) => {
  // All routes are now React-migrated; the legacy tab div is empty.
  // Navigating between any routes should never leave an active legacy `.tab` behind.
  for (const section of SECTIONS) {
    await page.goto(`/${section}`);
    await expect(page.locator('#legacy-tabs .tab.active')).toHaveCount(0);
  }
});
