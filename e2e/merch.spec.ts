import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { demoFile, importDemoFiles, openFresh, stepTo, waitSaved } from './helpers';

test.describe('сценарий приёмки ТЗ', () => {
  test('12 участников и 10 футболок → дефицит 2 с привязкой к участникам → +2 футболки → дефицит исчез', async ({ page }) => {
    await openFresh(page);
    await importDemoFiles(page);

    await expect(page.getByTestId('kpi-participants')).toHaveText('12');
    await expect(page.getByTestId('kpi-shortage')).toHaveText('2');
    await expect(page.getByTestId('kpi-complete')).toHaveText('10');
    await expect(page.getByTestId('short-summary')).toHaveText('Не хватает: Футболка L — 1; Футболка XL — 1.');
    const rows = page.getByTestId('shortage-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toHaveAttribute('data-participant', 'P11');
    await expect(rows.nth(0)).toContainText('Лидия Клёнова');
    await expect(rows.nth(0)).toContainText('L');
    await expect(rows.nth(1)).toHaveAttribute('data-participant', 'P12');
    await expect(rows.nth(1)).toContainText('XL');
    // Собранная часть неполного комплекта видна в таблице выдачи.
    const p11 = page.locator('[data-testid="issue-row"][data-participant="P11"]');
    await expect(p11.getByTestId('cell-TSHIRT')).toHaveText('нет L');
    await expect(p11.getByTestId('cell-BADGE')).toHaveText('без размера');

    // Добавляем две футболки нужных размеров прямо в таблице остатков.
    await stepTo(page, 'Остатки');
    await page.getByLabel('Количество, строка TSHIRT L').fill('4');
    await page.getByLabel('Количество, строка TSHIRT XL').fill('2');
    await stepTo(page, 'Распределение');
    await expect(page.getByTestId('kpi-shortage')).toHaveText('0');
    await expect(page.getByTestId('no-shortage')).toBeVisible();
    await expect(page.getByTestId('kpi-complete')).toHaveText('12');

    // Итоговые количества сходятся с остатками: выдано + осталось = было.
    for (const row of await page.getByTestId('position-row').all()) {
      const [, , was, issued, left] = (await row.locator('td').allTextContents()).map((t) => t.trim());
      expect(Number(issued) + Number(left)).toBe(Number(was));
    }
    await expect(page.locator('[data-testid="position-row"][data-key="TSHIRT|L"] td').nth(4)).toHaveText('0');

    // Проект переживает перезагрузку.
    await waitSaved(page);
    await page.reload();
    await stepTo(page, 'Распределение');
    await expect(page.getByTestId('kpi-shortage')).toHaveText('0');
  });

  test('демо-проект одной кнопкой даёт тот же результат', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
    await stepTo(page, 'Распределение');
    await expect(page.getByTestId('kpi-shortage')).toHaveText('2');
  });
});

test.describe('ошибки CSV', () => {
  test('дубликат id и пустой размер подсвечены, расчёт заблокирован до исправления', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Создать пустой проект' }).click();
    await page.getByTestId('participants-file').setInputFiles(demoFile('participants-with-errors.csv'));
    const errors = page.getByTestId('row-error');
    await expect(errors).toHaveCount(2);
    await expect(errors.nth(0)).toContainText('Строка 3, TSHIRT: Пустой размер');
    await expect(errors.nth(1)).toContainText('Строка 4, id: Дубликат id «P01»');
    await expect(page.locator('tr.row--error')).toHaveCount(2);

    await stepTo(page, 'Распределение');
    await expect(page.getByText('Исправьте ошибки в CSV участников: 2 стр.')).toBeVisible();

    // «Показать в тексте» выделяет строку в редакторе.
    await stepTo(page, 'Участники');
    await errors.nth(1).getByRole('button', { name: 'Показать в тексте' }).click();
    const area = page.getByLabel('Текст CSV (можно вставить или исправить прямо здесь)');
    await expect(area).toBeFocused();
    expect(await area.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe('P01;Вера Лугова;L;ONE');

    await area.fill('id;name;TSHIRT;BADGE\nP01;Анна Ветрова;M;ONE\nP02;Борис Кедров;S;ONE\nP03;Вера Лугова;L;ONE\nP04;Глеб Осокин;XL;-\n');
    await expect(errors).toHaveCount(0);
    await expect(page.getByTestId('participants-status')).toContainText('без ошибок: 4');
  });

  test('ошибки в таблице остатков показываются у ячеек', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
    await stepTo(page, 'Остатки');
    await page.getByLabel('Количество, строка TSHIRT M').fill('-3');
    await expect(page.getByText('Количество — целое число от 0')).toBeVisible();
    await expect(page.getByLabel('Количество, строка TSHIRT M')).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('Размер, строка TSHIRT XL').fill('');
    await expect(page.getByText('Пустой размер: для безразмерных позиций укажите ONE')).toBeVisible();
    await stepTo(page, 'Распределение');
    await expect(page.getByText('Исправьте ошибки в остатках: 2 стр.')).toBeVisible();
  });
});

test.describe('ручные замены', () => {
  test('замена требует подтверждения, показывает последствия и видна в результате', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
    await stepTo(page, 'Распределение');
    await page.locator('[data-testid="shortage-row"][data-participant="P12"]').getByRole('button', { name: 'Заменить размер' }).click();
    const dialog = page.getByRole('dialog', { name: 'Ручная замена размера' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Выдать размер').selectOption('L');
    await expect(dialog.getByTestId('override-preview')).toContainText('Появится дефицит у: Захар Тополев (TSHIRT L)');
    // Отмена ничего не меняет.
    await dialog.getByRole('button', { name: 'Отмена' }).click();
    await expect(page.getByTestId('override')).toHaveCount(0);

    await page.locator('[data-testid="shortage-row"][data-participant="P12"]').getByRole('button', { name: 'Заменить размер' }).click();
    await dialog.getByLabel('Выдать размер').selectOption('L');
    await dialog.getByRole('button', { name: 'Подтвердить замену' }).click();
    await expect(dialog).toBeHidden();
    const p12 = page.locator('[data-testid="issue-row"][data-participant="P12"]').getByTestId('cell-TSHIRT');
    await expect(p12).toContainText('L');
    await expect(p12).toContainText('замена XL→L');
    await expect(page.getByTestId('override')).toHaveCount(1);
    await expect(page.getByTestId('shortage-row')).toHaveCount(2);
    await expect(page.locator('[data-testid="shortage-row"][data-participant="P08"]')).toBeVisible();

    // Лист упаковки повторяет таблицу.
    await stepTo(page, 'Листы упаковки');
    const sheet = page.locator('[data-testid="sheet"][data-participant="P12"]');
    await expect(sheet.locator('[data-sku="TSHIRT"]')).toContainText('L');
    await expect(sheet.locator('[data-sku="TSHIRT"]')).toContainText('замена: просили XL');

    await waitSaved(page);
    await page.reload();
    await stepTo(page, 'Распределение');
    await expect(page.getByTestId('override')).toHaveCount(1);

    // Отмена замены возвращает исходное распределение.
    await page.getByTestId('override').getByRole('button', { name: /Отменить замену/ }).click();
    await expect(page.locator('[data-testid="shortage-row"][data-participant="P12"]')).toBeVisible();
  });

  test('вторая замена на последнюю единицу недоступна', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
    await stepTo(page, 'Распределение');
    const dialog = page.getByRole('dialog', { name: 'Ручная замена размера' });
    await page.getByRole('button', { name: 'Заменить размер: Анна Ветрова' }).click();
    await dialog.getByLabel('Выдать размер').selectOption('XL');
    await dialog.getByRole('button', { name: 'Подтвердить замену' }).click();
    await page.getByRole('button', { name: 'Заменить размер: Ирина Ясенева' }).click();
    await dialog.getByLabel('Выдать размер').selectOption('XL');
    await expect(dialog.getByTestId('override-preview')).toContainText('Свободных TSHIRT XL нет');
    await expect(dialog.getByRole('button', { name: 'Подтвердить замену' })).toBeDisabled();
  });
});

test.describe('печать и выгрузки', () => {
  test('режим печати: только листы, данные совпадают с таблицей выдачи', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
    await stepTo(page, 'Распределение');
    const table: Record<string, string> = {};
    for (const row of await page.getByTestId('issue-row').all()) {
      table[(await row.getAttribute('data-participant')) ?? ''] = ((await row.getByTestId('cell-TSHIRT').textContent()) ?? '').trim();
    }
    await stepTo(page, 'Листы упаковки');
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('navigation', { name: 'Шаги' })).toBeHidden();
    await expect(page.getByRole('button', { name: 'Печать' })).toBeHidden();
    await expect(page.getByTestId('sheet')).toHaveCount(12);
    for (const [pid, cell] of Object.entries(table)) {
      const line = page.locator(`[data-testid="sheet"][data-participant="${pid}"] [data-sku="TSHIRT"]`);
      const text = ((await line.textContent()) ?? '').trim();
      if (cell.startsWith('нет ')) expect(text).toContain(`НЕ ХВАТАЕТ ${cell.slice(4)}`);
      else expect(text).toContain(cell);
    }
    await page.emulateMedia({ media: 'screen' });
  });

  test('CSV выдачи и дефицита скачиваются и совпадают с экраном', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
    await stepTo(page, 'Распределение');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Дефицит', exact: true }).click()]);
    const text = readFileSync(await dl.path(), 'utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text.slice(1).trim().split('\r\n')).toEqual([
      'participant_id,name,sku,item,size,missing_qty',
      'P11,Лидия Клёнова,TSHIRT,Футболка,L,1',
      'P12,Марк Берёзов,TSHIRT,Футболка,XL,1',
    ]);
    await page.getByLabel('Разделитель').selectOption(';');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Выдача', exact: true }).click()]);
    const lines = readFileSync(await dl2.path(), 'utf8').slice(1).trim().split('\r\n');
    expect(lines).toHaveLength(1 + 36);
    expect(lines[0]).toBe('participant_id;name;team;sku;item;requested_size;issued_size;status');
    expect(lines.filter((l) => l.endsWith(';дефицит'))).toHaveLength(2);
  });

  test('проект сохраняется в JSON и открывается как новый', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: 'Открыть демо: 12 участников, 10 футболок' }).click();
    await waitSaved(page);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Сохранить JSON' }).click()]);
    const path = await dl.path();
    await page.getByTestId('project-file').setInputFiles(path);
    await expect(page.getByLabel('Проект', { exact: true })).toContainText('(импорт)');
    await expect(page.getByLabel('Проект', { exact: true }).locator('option')).toHaveCount(2);
    await stepTo(page, 'Распределение');
    await expect(page.getByTestId('kpi-shortage')).toHaveText('2');
    await page.getByTestId('project-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"x"}') });
    await expect(page.getByRole('alert')).toHaveText('Это не файл проекта комплектовщика');
  });
});
