import { expect, test } from '@playwright/test';

// Та же сборка из корня сервера: относительные пути должны работать в обоих вариантах.
test('сборка открывается из корня сервера, все ресурсы загружаются', async ({ page }) => {
  const failed: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });
  await page.goto('./');
  await page.evaluate(() => indexedDB.deleteDatabase('merch-kit-packer'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'С чего начать' })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
  await expect(page.getByTestId('participants-status')).toContainText('Строк: 12');
  expect(failed).toEqual([]);
});
