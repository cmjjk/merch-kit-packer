import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allocate, checkBalance, type Override } from './allocator';
import { parseParticipants, parseStock, type StockItem } from './csv-import';
import { previewOverride, upsertOverride } from './manual-overrides';
import { assignmentsCsv, buildSheets, itemNames, remainingCsv, shortagesCsv, summarize } from './packing-export';

const demo = (f: string) => readFileSync(new URL(`../../demo/${f}`, import.meta.url), 'utf8');

function demoInputs(stockFile = 'stock-10-tshirts.csv') {
  const p = parseParticipants(demo('participants-12.csv'));
  const s = parseStock(demo(stockFile));
  expect(p.errors).toEqual([]);
  expect(p.fileErrors).toEqual([]);
  expect(s.errors).toEqual([]);
  return { participants: p.participants, stock: s.items };
}

const ov = (id: string, participantId: string, sku: string, size: string, confirmedAt: number): Override => ({ id, participantId, sku, size, confirmedAt });

describe('приёмка ТЗ: 12 участников и 10 футболок', () => {
  it('дефицит ровно 2 футболки с привязкой к участникам', () => {
    const { participants, stock } = demoInputs();
    const r = allocate(participants, stock, []);
    expect(r.shortages).toEqual([
      { participantId: 'P11', sku: 'TSHIRT', size: 'L' },
      { participantId: 'P12', sku: 'TSHIRT', size: 'XL' },
    ]);
    expect(checkBalance(stock, r)).toEqual([]);
    const sheets = buildSheets(participants, r, itemNames(stock));
    const sum = summarize(sheets, r);
    expect(sum).toMatchObject({ participants: 12, completeKits: 10, incompleteKits: 2, shortageUnits: 2, issuedUnits: 34 });
    // Собранная часть неполного комплекта сохраняется: у P11 есть бейдж и стикеры.
    const p11 = sheets.find((s) => s.participant.id === 'P11');
    expect(p11?.lines.map((l) => `${l.sku}:${l.status}`)).toEqual(['TSHIRT:short', 'BADGE:issued', 'STICKERS:issued']);
  });

  it('после добавления двух футболок нужных размеров дефицит исчезает, количества сходятся', () => {
    const { participants, stock } = demoInputs('stock-12-tshirts.csv');
    const r = allocate(participants, stock, []);
    expect(r.shortages).toEqual([]);
    expect(checkBalance(stock, r)).toEqual([]);
    const tshirtLeft = r.remaining.filter((x) => x.sku === 'TSHIRT').reduce((s, x) => s + x.qty, 0);
    expect(tshirtLeft).toBe(0);
    expect(r.remaining.find((x) => x.sku === 'STICKERS')?.qty).toBe(8);
  });

  it('повторный расчёт строится от исходных остатков и даёт тот же результат', () => {
    const { participants, stock } = demoInputs();
    const snapshot = JSON.stringify(stock);
    const a = allocate(participants, stock, []);
    const b = allocate(participants, stock, []);
    expect(b).toEqual(a);
    expect(JSON.stringify(stock)).toBe(snapshot); // вход не мутируется
  });
});

describe('ручные замены', () => {
  it('подтверждённая замена списывается первой и видна в результате', () => {
    const { participants, stock } = demoInputs();
    // P12 просит XL, единственный XL уходит P04. Ручная замена: P12 получает L.
    const r = allocate(participants, stock, [ov('o1', 'P12', 'TSHIRT', 'L', 1)]);
    const p12 = r.assignments.find((a) => a.participantId === 'P12' && a.sku === 'TSHIRT');
    expect(p12).toMatchObject({ size: 'L', requestedSize: 'XL', source: 'manual' });
    // L было 3: замена P12 + P02, P06 → P08 и P11 без L.
    expect(r.shortages).toEqual([
      { participantId: 'P08', sku: 'TSHIRT', size: 'L' },
      { participantId: 'P11', sku: 'TSHIRT', size: 'L' },
    ]);
    expect(checkBalance(stock, r)).toEqual([]);
  });

  it('предпросмотр замены показывает, у кого появится дефицит', () => {
    const { participants, stock } = demoInputs();
    const current = allocate(participants, stock, []);
    const pv = previewOverride(participants, stock, [], current, ov('o1', 'P12', 'TSHIRT', 'L', 1));
    expect(pv.feasible).toBe(true);
    expect(pv.newShortages.map((s) => s.participantId)).toEqual(['P08']);
  });

  it('конфликт двух ручных назначений за последнюю единицу: вторая не применяется', () => {
    const { participants, stock } = demoInputs();
    const r = allocate(participants, stock, [ov('a', 'P01', 'TSHIRT', 'XL', 1), ov('b', 'P09', 'TSHIRT', 'XL', 2)]);
    expect(r.assignments.find((a) => a.participantId === 'P01' && a.sku === 'TSHIRT')).toMatchObject({ size: 'XL', source: 'manual' });
    expect(r.conflicts).toEqual([expect.objectContaining({ overrideId: 'b', reason: 'no-stock' })]);
    // Участник с неприменённой заменой распределяется обычным порядком по запрошенному размеру.
    expect(r.assignments.find((a) => a.participantId === 'P09' && a.sku === 'TSHIRT')).toMatchObject({ size: 'S', source: 'auto' });
    expect(checkBalance(stock, r)).toEqual([]);
  });

  it('конфликты: повтор для той же позиции, неизвестный участник, позиции нет в комплекте или на складе', () => {
    const { participants, stock } = demoInputs();
    const r = allocate(participants, stock, [
      ov('a', 'P01', 'TSHIRT', 'M', 1),
      ov('b', 'P01', 'TSHIRT', 'L', 2),
      ov('c', 'NOPE', 'TSHIRT', 'M', 3),
      ov('d', 'P02', 'HOODIE', 'M', 4),
      ov('e', 'P03', 'TSHIRT', '5XL', 5),
    ]);
    expect(r.conflicts.map((c) => `${c.overrideId}:${c.reason}`)).toEqual(['b:duplicate', 'c:unknown-participant', 'd:not-in-kit', 'e:unknown-position']);
    expect(checkBalance(stock, r)).toEqual([]);
  });

  it('upsert заменяет замену той же позиции участника', () => {
    const a = upsertOverride([], ov('a', 'P01', 'TSHIRT', 'M', 1));
    const b = upsertOverride(a.list, ov('b', 'P01', 'TSHIRT', 'L', 2));
    expect(b.list).toHaveLength(1);
    expect(b.replaced?.id).toBe('a');
  });
});

describe('инварианты на случайных данных', () => {
  it('выдано + остаток = исходное, каждое изделие списано один раз', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const sizes = ['S', 'M', 'L', 'XL'];
    for (let round = 0; round < 50; round += 1) {
      const n = 5 + Math.floor(rand() * 60);
      const lines = ['id,name,TSHIRT,HOODIE,BADGE'];
      for (let i = 0; i < n; i += 1) {
        lines.push(`U${i},Участник ${i},${sizes[Math.floor(rand() * 4)]},${rand() < 0.3 ? '-' : sizes[Math.floor(rand() * 4)]},ONE`);
      }
      const p = parseParticipants(lines.join('\n'));
      const stock: StockItem[] = [];
      for (const sku of ['TSHIRT', 'HOODIE']) for (const size of sizes) stock.push({ sku, size, qty: Math.floor(rand() * 15), name: '' });
      stock.push({ sku: 'BADGE', size: 'ONE', qty: Math.floor(rand() * 70), name: '' });
      const overrides = Array.from({ length: 5 }, (_, i) => ov(`o${i}`, `U${Math.floor(rand() * n)}`, 'TSHIRT', sizes[Math.floor(rand() * 4)], i));
      const r = allocate(p.participants, stock, overrides);
      expect(checkBalance(stock, r)).toEqual([]);
      const needed = p.participants.reduce((s, x) => s + x.needs.length, 0);
      expect(r.assignments.length + r.shortages.length).toBe(needed);
      const perItem = new Set(r.assignments.map((a) => `${a.participantId}|${a.sku}`));
      expect(perItem.size).toBe(r.assignments.length);
    }
  });
});

describe('выгрузки', () => {
  it('CSV выдачи, дефицита и остатков согласованы с результатом', () => {
    const { participants, stock } = demoInputs();
    const r = allocate(participants, stock, [ov('o1', 'P01', 'TSHIRT', 'M', 1)]);
    const names = itemNames(stock);
    const sheets = buildSheets(participants, r, names);
    const a = assignmentsCsv(sheets).trim().split('\r\n');
    expect(a[0]).toBe('participant_id,name,team,sku,item,requested_size,issued_size,status');
    expect(a).toHaveLength(1 + 36);
    expect(a.find((l) => l.startsWith('P01,') && l.includes('TSHIRT'))).toBe('P01,Анна Ветрова,Альфа,TSHIRT,Футболка,S,M,"выдано, ручная замена"');
    const s = shortagesCsv(participants, r, names, ';').trim().split('\r\n');
    expect(s.length - 1).toBe(r.shortages.length);
    const rem = remainingCsv(r).trim().split('\r\n');
    expect(rem[0]).toBe('sku,size,initial_qty,issued_qty,remaining_qty,shortage_qty');
    for (const line of rem.slice(1)) {
      const [, , init, issued, left] = line.split(',').map((x) => x);
      expect(Number(issued) + Number(left)).toBe(Number(init));
    }
  });
});
