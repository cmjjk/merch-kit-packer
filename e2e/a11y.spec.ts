import { expect, test, type Page } from '@playwright/test';
import { demoFile, openFresh, stepTo } from './helpers';

const DEMO = 'Открыть демо: 12 участников, 10 футболок';

async function focusedInfo(page: Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const r = el.getBoundingClientRect();
    // Учитываем прокрутку внутри контейнеров таблиц, иначе смещение контейнера выглядит как скачок фокуса.
    let inner = 0;
    for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) inner += n.scrollTop;
    return { y: r.top + window.scrollY + inner - document.documentElement.scrollTop, text: (el.getAttribute('aria-label') ?? el.textContent ?? el.id).trim().slice(0, 40) };
  });
}

test.describe('узкий экран 360 px', () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test('нет горизонтальной прокрутки страницы на всех шагах', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: DEMO }).click();
    for (const step of ['Участники', 'Остатки', 'Распределение', 'Листы упаковки']) {
      await stepTo(page, step);
      for (const w of [360, 320]) {
        await page.setViewportSize({ width: w, height: 780 });
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw, `${step} при ${w}px`).toBeLessThanOrEqual(w);
      }
      await page.setViewportSize({ width: 360, height: 780 });
    }
  });

  test('порядок фокуса совпадает с порядком на экране (шаг «Распределение»)', async ({ page }) => {
    await openFresh(page);
    await page.getByRole('button', { name: DEMO }).click();
    await stepTo(page, 'Распределение');
    await page.reload();
    await stepTo(page, 'Распределение');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.keyboard.press('Tab');
    const stops: Array<{ y: number; text: string }> = [];
    for (let i = 0; i < 45; i += 1) {
      const cur = await focusedInfo(page);
      if (!cur) break;
      stops.push(cur);
      await page.keyboard.press('Tab');
    }
    const jumps: string[] = [];
    for (let i = 1; i < stops.length; i += 1) {
      if (stops[i].y < stops[i - 1].y - 60) jumps.push(`«${stops[i - 1].text}» (${Math.round(stops[i - 1].y)}) → «${stops[i].text}» (${Math.round(stops[i].y)})`);
    }
    expect(stops.length).toBeGreaterThan(20);
    expect(jumps, 'фокус прыгает вверх').toEqual([]);
  });
});

test('импорт с клавиатуры: кнопка открывает выбор файла, результат объявляется', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: 'Создать пустой проект' }).focus();
  await page.keyboard.press('Enter');
  const pick = page.getByRole('button', { name: 'Выбрать CSV-файл' });
  await pick.focus();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
  await chooser.setFiles(demoFile('participants-12.csv'));
  await expect(page.getByTestId('participants-status')).toContainText('Строк: 12');
  await expect(page.getByTestId('announcer')).toHaveText('Загружен файл participants-12.csv');
  // Дальше — только клавиатурой.
  await page.getByRole('button', { name: 'Дальше: остатки' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '2. Остатки склада' })).toBeFocused();
});

test('диалог замены: Esc закрывает и возвращает фокус, после подтверждения фокус не теряется', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: DEMO }).click();
  await stepTo(page, 'Распределение');
  const trigger = page.locator('[data-testid="shortage-row"][data-participant="P12"]').getByRole('button', { name: 'Заменить размер' });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Ручная замена размера' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Выдать размер')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.keyboard.press('Enter');
  await dialog.getByLabel('Выдать размер').selectOption('L');
  await dialog.getByRole('button', { name: 'Подтвердить замену' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  // Строка дефицита P12 исчезла вместе с кнопкой — фокус должен оказаться в осмысленном месте.
  const focused = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el && el !== document.body ? (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() : null;
  });
  expect(focused).not.toBeNull();
  await expect(page.getByTestId('announcer')).toHaveText('Ручная замена подтверждена, распределение пересчитано');
});

test('кнопки и поля не меньше 40 px по высоте', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: DEMO }).click();
  for (const step of ['Участники', 'Остатки', 'Распределение']) {
    await stepTo(page, step);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('button, input:not([type=file]), select')]
        .map((el) => ({ el: (el.getAttribute('aria-label') ?? el.textContent ?? el.id).trim().slice(0, 30), h: el.getBoundingClientRect().height }))
        .filter((x) => x.h > 0 && x.h < 40),
    );
    expect(small, step).toEqual([]);
  }
});

test('безразмерные позиции подписаны понятно, а не кодом ONE', async ({ page }) => {
  await openFresh(page);
  await page.getByRole('button', { name: DEMO }).click();
  await stepTo(page, 'Распределение');
  await expect(page.locator('[data-testid="issue-row"][data-participant="P01"]').getByTestId('cell-BADGE')).toHaveText('без размера');
  await stepTo(page, 'Листы упаковки');
  await expect(page.locator('[data-testid="sheet"][data-participant="P01"] [data-sku="BADGE"]')).toContainText('без размера');
});
