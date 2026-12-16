import { expect, test } from '@playwright/test';

test('plan tasks: add with due date, complete, and delete', async ({ page }) => {
  await page.goto('/plan');
  await expect(page.getByRole('heading', { name: 'My tasks' })).toBeVisible();

  const dueDate = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('Task', { exact: true }).fill('Renew health insurance');
  await page.getByLabel(/Due date/).fill(dueDate);
  await page.getByRole('button', { name: 'Add task' }).click();

  await expect(page.getByText('Renew health insurance').first()).toBeVisible();
  // Due-date tasks feed the Reminders hub on the same page (title appears twice).
  await page.getByRole('button', { name: 'My tasks' }).click();
  await expect(page.getByText('Renew health insurance').first()).toBeVisible();

  await page.getByLabel(/Mark "Renew health insurance" done/).check();
  await expect(page.getByLabel(/Mark "Renew health insurance" not done/)).toBeChecked();

  await page.getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.getByText('Renew health insurance')).toHaveCount(0);
});
