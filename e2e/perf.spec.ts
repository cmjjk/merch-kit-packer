import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { openFresh, stepTo, waitSaved } from './helpers';

const script = fileURLToPath(new URL('../scripts/make-synthetic.mjs', import.meta.url));
const gen = (n: number, kind: string) => execFileSync(process.execPath, [script, String(n), kind], { encoding: 'utf8' });

/**
 * Замер внутри страницы: от действия пользователя (keydown/click в фазе перехвата) до момента,
 * когда в DOM появился ожидаемый текст. Так не мешают интервалы опроса expect() в Playwright.
 */
async function arm(page: Page, testId: string, text: string): Promise<void> {
  await page.evaluate(
    ([id, want]) => {
      const w = window as unknown as { __m: { start: number | null; end: number | null } };
      w.__m = { start: null, end: null };
      const onInput = () => {
        if (w.__m.start === null) w.__m.start = performance.now();
      };
      window.addEventListener('keydown', onInput, { capture: true, once: true });
      window.addEventListener('click', onInput, { capture: true, once: true });
      const check = () => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (w.__m.start !== null && w.__m.end === null && el?.textContent?.includes(want)) {
          w.__m.end = performance.now();
          obs.disconnect();
        }
      };
      const obs = new MutationObserver(check);
      obs.observe(document.body, { subtree: true, childList: true, characterData: true });
    },
    [testId, text] as const,
  );
}

async function measured(page: Page): Promise<number> {
  await expect.poll(() => page.evaluate(() => (window as unknown as { __m: { end: number | null } }).__m.end !== null), { timeout: 15_000 }).toBe(true);
  return page.evaluate(() => {
    const m = (window as unknown as { __m: { start: number; end: number } }).__m;
    return Math.round(m.end - m.start);
  });
}

async function observeEvents(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __ev: { long: number[]; events: number[] } };
    w.__ev = { long: [], events: [] };
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__ev.long.push(Math.round(e.duration)))).observe({ type: 'longtask' });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__ev.events.push(Math.round(e.duration)))).observe({
      type: 'event',
      durationThreshold: 16,
    } as PerformanceObserverInit);
  });
}

async function takeEvents(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as { __ev: { long: number[]; events: number[] } };
    const ev = [...w.__ev.events].sort((a, b) => a - b);
    const out = {
      longTasks: w.__ev.long.length,
      longestTaskMs: Math.max(0, ...w.__ev.long),
      slowEvents: ev.length,
      p95EventMs: ev.length ? ev[Math.floor(ev.length * 0.95)] : 0,
      worstEventMs: Math.max(0, ...ev),
    };
    w.__ev.long = [];
    w.__ev.events = [];
    return out;
  });
}

// Вставка — через буфер обмена (Ctrl+V), как у пользователя. locator.fill() вставляет многострочный текст
// через редакторский конвейер построчно (~3 000 перерасчётов раскладки) и даёт ложные 1,8 с.
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test('1 000 участников: вставка, расчёт, ввод и автосохранение', async ({ page }) => {
  test.setTimeout(120_000);
  const participants = gen(1000, 'participants');
  const stock = gen(1000, 'stock');
  await openFresh(page);
  await page.getByRole('button', { name: 'Создать пустой проект' }).click();
  await observeEvents(page);
  const area = page.getByLabel('Текст CSV (можно вставить или исправить прямо здесь)');

  await page.evaluate((t) => navigator.clipboard.writeText(t), participants);
  await area.focus();
  await arm(page, 'participants-status', 'Строк: 1000');
  await page.keyboard.press('Control+V');
  const pasteMs = await measured(page);
  const pasteEv = await takeEvents(page);

  await stepTo(page, 'Остатки');
  await page.getByTestId('stock-file').setInputFiles({ name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from(stock) });
  await expect(page.getByTestId('stock-row')).toHaveCount(14);
  await takeEvents(page);
  await arm(page, 'kpi-participants', '1000');
  await stepTo(page, 'Распределение');
  const resultMs = await measured(page);
  const resultEv = await takeEvents(page);
  const shortage = await page.getByTestId('kpi-shortage').textContent();
  // Таблица выдачи — порциями по 100.
  await expect(page.getByTestId('issue-row')).toHaveCount(100);
  await page.getByRole('button', { name: 'Показать ещё 100' }).click();
  await expect(page.getByTestId('issue-row')).toHaveCount(200);
  // Длинный дефицит показывается частями, полный список — по кнопке.
  await expect(page.getByTestId('shortage-row')).toHaveCount(100);
  await page.getByRole('button', { name: `Показать все (${shortage})` }).click();
  await expect(page.getByTestId('shortage-row')).toHaveCount(Number(shortage));

  // Набор текста в поле CSV с 1 000 строк.
  await stepTo(page, 'Участники');
  await area.focus();
  await page.keyboard.press('Control+End');
  await takeEvents(page);
  await page.keyboard.type('\nS99999,Новый участник,Команда 1,M,-,ONE,ONE', { delay: 15 });
  await expect(page.getByTestId('participants-status')).toContainText('Строк: 1001');
  const typingEv = await takeEvents(page);

  // Автосохранение при пяти больших проектах: от нажатия до «Сохранено» (включая задержку 400 мс).
  await waitSaved(page);
  for (let i = 0; i < 4; i += 1) {
    await page.getByRole('button', { name: 'Новый', exact: true }).click();
    await area.focus();
    await page.keyboard.press('Control+V');
    await expect(page.getByTestId('participants-status')).toContainText('Строк: 1000');
    await waitSaved(page);
  }
  await area.focus();
  await page.keyboard.press('Control+End');
  await arm(page, 'save-state', 'Сохранено в браузере');
  await page.keyboard.type('X');
  const saveMs = await measured(page);

  const result = { pasteMs, pasteEv, resultMs, resultEv, shortage, typingEv, saveWith5ProjectsMs: saveMs };
  console.log(`PERF202 ${JSON.stringify(result)}`);
  test.info().annotations.push({ type: 'perf', description: JSON.stringify(result) });
  expect(pasteMs).toBeLessThan(1000);
  expect(resultMs).toBeLessThan(1000);
  expect(saveMs).toBeLessThan(1500);
});
