import { expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

export const demoFile = (name: string) => fileURLToPath(new URL(`../demo/${name}`, import.meta.url));

export async function openFresh(page: Page): Promise<void> {
  await page.goto('./');
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise<void>((resolve) => {
      const r = indexedDB.deleteDatabase('merch-kit-packer');
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'С чего начать' })).toBeVisible();
}

export async function stepTo(page: Page, title: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Шаги' }).getByRole('button', { name: new RegExp(title) }).click();
}

/** Пустой проект → импорт демо-участников и остатков из файлов, как сделает пользователь. */
export async function importDemoFiles(page: Page, stockFile = 'stock-10-tshirts.csv'): Promise<void> {
  await page.getByRole('button', { name: 'Создать пустой проект' }).click();
  await page.getByTestId('participants-file').setInputFiles(demoFile('participants-12.csv'));
  await expect(page.getByTestId('participants-status')).toContainText('Строк: 12');
  await expect(page.getByTestId('participants-status')).toContainText('с ошибками: 0');
  await page.getByRole('button', { name: 'Дальше: остатки' }).click();
  await page.getByTestId('stock-file').setInputFiles(demoFile(stockFile));
  await expect(page.getByTestId('stock-row')).toHaveCount(6);
  await page.getByRole('button', { name: 'Дальше: распределение' }).click();
  await expect(page.getByTestId('summary')).toBeVisible();
}

export async function waitSaved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-state')).toHaveText('Сохранено в браузере');
}
