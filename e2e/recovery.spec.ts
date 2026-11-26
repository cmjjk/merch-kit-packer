import { expect, test } from '@playwright/test';
import { openFresh, stepTo, waitSaved } from './helpers';

const DEMO = 'Открыть демо: 12 участников, 10 футболок';

test('вставка из Excel/Google Таблиц (табуляция) распознаётся', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: 'Создать пустой проект' }).click();
  const area = page.getByLabel('Текст CSV (можно вставить или исправить прямо здесь)');
  await area.fill('id\tname\tTSHIRT\tBADGE\nP01\tАнна Ветрова\tM\tONE\nP02\t"Борис, мл."\tL\tONE\n');
  await expect(page.getByTestId('participants-status')).toContainText('без ошибок: 2');
  await expect(page.getByTestId('participants-status')).toContainText('позиции комплекта: TSHIRT, BADGE');
});

test('правка и сразу перезагрузка: изменение не теряется', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: DEMO }).click();
  await waitSaved(page);
  await stepTo(page, 'Остатки');
  await page.getByLabel('Количество, строка TSHIRT L').fill('7');
  // Без ожидания автосохранения.
  await page.reload();
  await stepTo(page, 'Остатки');
  await expect(page.getByLabel('Количество, строка TSHIRT L')).toHaveValue('7');
});

test('две вкладки с одним проектом: вторая видит изменения первой и не затирает их', async ({ page, context }) => {
  await openFresh(page);
  await page.getByRole('button', { name: DEMO }).click();
  await waitSaved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await stepTo(other, 'Остатки');
  await expect(other.getByLabel('Количество, строка TSHIRT L')).toHaveValue('3');

  await stepTo(page, 'Остатки');
  await page.getByLabel('Количество, строка TSHIRT L').fill('5');
  await waitSaved(page);
  // Вторая вкладка без перезагрузки получает новую версию.
  await expect(other.getByLabel('Количество, строка TSHIRT L')).toHaveValue('5');
  // Правка во второй вкладке не откатывает первую.
  await other.getByLabel('Количество, строка TSHIRT XL').fill('2');
  await waitSaved(other);
  await page.reload();
  await stepTo(page, 'Остатки');
  await expect(page.getByLabel('Количество, строка TSHIRT L')).toHaveValue('5');
  await expect(page.getByLabel('Количество, строка TSHIRT XL')).toHaveValue('2');
  await other.close();
});

test('IndexedDB недоступен: предупреждение, работа в памяти', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => undefined });
  });
  await page.goto('./');
  await expect(page.getByText('IndexedDB недоступен')).toBeVisible();
  await page.getByRole('button', { name: DEMO }).click();
  await stepTo(page, 'Распределение');
  await expect(page.getByTestId('kpi-shortage')).toHaveText('2');
});

test('повреждённые файлы: бинарный, незакрытая кавычка, пустой', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: 'Создать пустой проект' }).click();
  await page.getByTestId('participants-file').setInputFiles({ name: 'photo.csv', mimeType: 'text/csv', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3]) });
  await expect(page.getByRole('alert')).toHaveText('Файл не похож на текстовый CSV');
  const area = page.getByLabel('Текст CSV (можно вставить или исправить прямо здесь)');
  await area.fill('id,name,TSHIRT\nP01,"Анна,M\nP02,Борис,L\n');
  await expect(page.getByTestId('row-error').first()).toContainText('Незакрытая кавычка');
  await page.getByTestId('participants-file').setInputFiles({ name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.from('') });
  await expect(page.getByText('Файл пустой')).toBeVisible();
  await stepTo(page, 'Остатки');
  await page.getByTestId('stock-file').setInputFiles({ name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from('артикул;размер\nTSHIRT;M\n') });
  await expect(page.getByRole('alert')).toHaveText('Нет колонки qty');
});

test('одновременные правки в двух вкладках: конфликт показывается, выбор версии работает', async ({ page, context }) => {
  await openFresh(page);
  await page.getByRole('button', { name: DEMO }).click();
  await waitSaved(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await stepTo(page, 'Остатки');
  await stepTo(other, 'Остатки');
  // Обе правки сделаны до автосохранения (400 мс).
  await page.getByLabel('Количество, строка TSHIRT L').fill('5');
  await other.getByLabel('Количество, строка TSHIRT XL').fill('9');
  await expect(other.getByTestId('conflict-banner')).toBeVisible({ timeout: 5_000 });
  await expect(page.getByTestId('conflict-banner')).toHaveCount(0);
  // Вторая вкладка берёт чужую версию: L=5 из первой, своя правка XL отброшена.
  await other.getByRole('button', { name: 'Загрузить версию из другой вкладки' }).click();
  await expect(other.getByLabel('Количество, строка TSHIRT L')).toHaveValue('5');
  await expect(other.getByLabel('Количество, строка TSHIRT XL')).toHaveValue('1');

  // Снова конфликт, теперь «оставить мою»: первая вкладка получает версию второй.
  await page.getByLabel('Количество, строка TSHIRT M').fill('6');
  await other.getByLabel('Количество, строка TSHIRT S').fill('8');
  await expect(other.getByTestId('conflict-banner')).toBeVisible({ timeout: 5_000 });
  await other.getByRole('button', { name: 'Сохранить мою поверх' }).click();
  await waitSaved(other);
  await expect(page.getByLabel('Количество, строка TSHIRT S')).toHaveValue('8');
  await expect(page.getByLabel('Количество, строка TSHIRT M')).toHaveValue('4');
  await other.close();
});
