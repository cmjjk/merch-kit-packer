import { describe, expect, it } from 'vitest';
import { allocate, type Override } from './allocator';
import type { Participant, StockItem } from './csv-import';

/**
 * Эталон, написанный отдельно и максимально буквально по псевдокоду ТЗ: склад как список единиц,
 * каждая выдача удаляет одну единицу из списка. Сравниваем с allocate() на случайных данных.
 */
function reference(participants: Participant[], stock: StockItem[], overrides: Override[]) {
  const units: Array<{ sku: string; size: string }> = [];
  for (const s of stock) for (let i = 0; i < s.qty; i += 1) units.push({ sku: s.sku, size: s.size });
  const take = (sku: string, size: string) => {
    const i = units.findIndex((u) => u.sku === sku && u.size === size);
    if (i === -1) return false;
    units.splice(i, 1);
    return true;
  };
  const given: string[] = [];
  const short: string[] = [];
  const done = new Set<string>();
  const known = new Set(stock.map((s) => `${s.sku}|${s.size}`));
  for (const o of [...overrides].sort((a, b) => a.confirmedAt - b.confirmedAt || a.id.localeCompare(b.id))) {
    const p = participants.find((x) => x.id === o.participantId);
    if (!p || !p.needs.some((n) => n.sku === o.sku) || done.has(`${p.id}|${o.sku}`) || !known.has(`${o.sku}|${o.size}`)) continue;
    if (take(o.sku, o.size)) {
      done.add(`${p.id}|${o.sku}`);
      given.push(`${p.id}|${o.sku}|${o.size}|manual`);
    }
  }
  for (const p of [...participants].sort((a, b) => a.line - b.line)) {
    for (const n of p.needs) {
      if (done.has(`${p.id}|${n.sku}`)) continue;
      if (take(n.sku, n.size)) given.push(`${p.id}|${n.sku}|${n.size}|auto`);
      else short.push(`${p.id}|${n.sku}|${n.size}`);
    }
  }
  const left = new Map<string, number>();
  for (const u of units) left.set(`${u.sku}|${u.size}`, (left.get(`${u.sku}|${u.size}`) ?? 0) + 1);
  return { given: given.sort(), short: short.sort(), left };
}

describe('allocate() совпадает с эталоном', () => {
  it('500 случайных наборов с ручными заменами, повторами и конфликтами', () => {
    let seed = 20261120;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
    const sizes = ['S', 'M', 'L', 'XL', 'ONE'];
    const skus = ['TSHIRT', 'HOODIE', 'CAP'];
    for (let round = 0; round < 500; round += 1) {
      const n = 1 + Math.floor(rand() * 30);
      const participants: Participant[] = Array.from({ length: n }, (_, i) => ({
        id: `U${i}`,
        name: `U${i}`,
        team: '',
        // Порядок строк не совпадает с порядком в массиве — распределитель обязан сортировать.
        line: 2 + ((i * 7) % n) + (i >= n ? n : 0),
        needs: skus.filter(() => rand() < 0.8).map((sku) => ({ sku, size: pick(sizes) })),
      }));
      // Делаем номера строк уникальными.
      participants.forEach((p, i) => (p.line = 2 + ((i * 7919) % 1000) * 100 + i));
      const stock: StockItem[] = [];
      for (const sku of skus) for (const size of sizes) if (rand() < 0.7) stock.push({ sku, size, qty: Math.floor(rand() * 6), name: '' });
      const overrides: Override[] = Array.from({ length: Math.floor(rand() * 8) }, (_, i) => ({
        id: `o${i}`,
        participantId: rand() < 0.1 ? 'ghost' : `U${Math.floor(rand() * n)}`,
        sku: pick(skus),
        size: pick(sizes),
        confirmedAt: Math.floor(rand() * 5), // одинаковые моменты — порядок по id
      }));
      const got = allocate(participants, stock, overrides);
      const ref = reference(participants, stock, overrides);
      const gotGiven = got.assignments.map((a) => `${a.participantId}|${a.sku}|${a.size}|${a.source}`).sort();
      const gotShort = got.shortages.map((s) => `${s.participantId}|${s.sku}|${s.size}`).sort();
      expect(gotGiven).toEqual(ref.given);
      expect(gotShort).toEqual(ref.short);
      for (const r of got.remaining) expect(r.qty).toBe(ref.left.get(`${r.sku}|${r.size}`) ?? 0);
    }
  });
});
