import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv';
import { compareSizes, parseParticipants, parseStock, validateStockRows } from './csv-import';
import { importProject, exportProject, emptyProject, normalizeProject } from './project-store';

describe('parseCsv', () => {
  it('кавычки, экранирование, перевод строки внутри ячейки, BOM, CRLF', () => {
    const t = parseCsv('\uFEFFa,b,c\r\n1,"x, y","say ""hi"""\r\n2,"много\nстрок",z\r\n\r\n');
    expect(t.header).toEqual(['a', 'b', 'c']);
    expect(t.rows.map((r) => r.cells)).toEqual([
      ['1', 'x, y', 'say "hi"'],
      ['2', 'много\nстрок', 'z'],
    ]);
    expect(t.rows.map((r) => r.line)).toEqual([2, 3]);
  });

  it('точка с запятой и табуляция определяются автоматически', () => {
    expect(parseCsv('id;name\n1;A').rows[0].cells).toEqual(['1', 'A']);
    // вставка из таблицы: табуляция, запятая внутри значения — часть текста
    expect(parseCsv('id\tname\n1\tИванов, мл.').rows[0].cells).toEqual(['1', 'Иванов, мл.']);
  });

  it('незакрытая кавычка — синтаксическая ошибка', () => {
    expect(parseCsv('a,b\n1,"oops\n').syntaxErrors).toHaveLength(1);
  });

  it('toCsv экранирует разделитель, кавычки и формулы', () => {
    expect(toCsv(['a', 'b'], [['x,y', '=SUM(A1)'], ['-', '-5']])).toBe('a,b\r\n"x,y",\'=SUM(A1)\r\n-,-5\r\n');
    const round = parseCsv(toCsv(['a'], [['say "hi"\nnext']]));
    expect(round.rows[0].cells[0]).toBe('say "hi"\nnext');
  });
});

describe('parseParticipants', () => {
  it('дубликат id, пустой размер и «-» как отсутствие позиции', () => {
    const text = readFileSync(new URL('../../demo/participants-with-errors.csv', import.meta.url), 'utf8');
    const r = parseParticipants(text);
    expect(r.fileErrors).toEqual([]);
    expect(r.skus).toEqual(['TSHIRT', 'BADGE']);
    expect(r.errors.map((e) => [e.line, e.column, e.message])).toEqual([
      [3, 'TSHIRT', 'Пустой размер TSHIRT: укажите размер, ONE или «-»'],
      [4, 'id', 'Дубликат id «P01» (первый раз в строке 2)'],
    ]);
    expect(r.participants.map((p) => p.id)).toEqual(['P01', 'P04']);
    expect(r.participants[1].needs).toEqual([{ sku: 'TSHIRT', size: 'XL' }]);
  });

  it('ошибки уровня файла', () => {
    expect(parseParticipants('').fileErrors[0]).toMatch(/пустой/);
    expect(parseParticipants('name,TSHIRT\nA,M').fileErrors).toEqual(['Нет колонки id']);
    expect(parseParticipants('id,name\n1,A').fileErrors).toEqual(['Нет колонок позиций комплекта (например, TSHIRT, BADGE)']);
    expect(parseParticipants('id,name,TSHIRT,tshirt\n1,A,M,M').fileErrors).toEqual(['Колонка TSHIRT повторяется']);
  });

  it('русские заголовки и нормализация регистра', () => {
    const r = parseParticipants('ИД,ФИО,Команда,tshirt\n1,Ая Бэ,Альфа, m ');
    expect(r.errors).toEqual([]);
    expect(r.participants[0]).toMatchObject({ id: '1', name: 'Ая Бэ', team: 'Альфа', needs: [{ sku: 'TSHIRT', size: 'M' }] });
  });

  it('лишние значения в строке — ошибка', () => {
    expect(parseParticipants('id,name,TSHIRT\n1,A,M,extra').errors[0].message).toMatch(/Лишние значения/);
  });
});

describe('parseStock', () => {
  it('отрицательное или дробное количество, пустой размер, повтор позиции', () => {
    const r = parseStock('sku,size,qty\nTSHIRT,M,-1\nTSHIRT,,3\nTSHIRT,L,2.5\nBADGE,ONE,4\nbadge,one,1');
    expect(r.items).toEqual([{ sku: 'BADGE', size: 'ONE', qty: 4, name: '' }]);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 4, 6]);
  });

  it('валидация таблицы, отредактированной вручную', () => {
    const v = validateStockRows([{ line: 1, sku: 'tshirt', size: 'xl', qty: ' 3 ', name: 'Футболка' }]);
    expect(v.items).toEqual([{ sku: 'TSHIRT', size: 'XL', qty: 3, name: 'Футболка' }]);
  });
});

describe('порядок размеров', () => {
  it('буквенные по шкале, числа по возрастанию', () => {
    expect(['XL', 'S', 'ONE', 'M', '3XL', 'XS'].sort(compareSizes)).toEqual(['XS', 'S', 'M', 'XL', '3XL', 'ONE']);
    expect(['44', '38', '40'].sort(compareSizes)).toEqual(['38', '40', '44']);
  });
});

describe('экспорт и импорт проекта', () => {
  it('JSON проекта восстанавливается с новым id, мусорные поля отбрасываются', () => {
    const p = { ...emptyProject('a', 'Хакатон', 1), participantsCsv: 'id,name,TSHIRT\n1,A,M', overrides: [{ id: 'o', participantId: '1', sku: 'TSHIRT', size: 'L', confirmedAt: 5 }] };
    const r = importProject(exportProject(p), 'b', 9);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.project).toMatchObject({ id: 'b', name: 'Хакатон', participantsCsv: p.participantsCsv, overrides: p.overrides, createdAt: 9 });
    expect(importProject('{', 'x', 1)).toEqual({ ok: false, error: 'Файл не похож на JSON' });
    expect(importProject('{"format":"other"}', 'x', 1)).toMatchObject({ ok: false });
    expect(normalizeProject({ id: 'x', name: 'N', overrides: [{ id: 1 }], stockRows: [{ sku: 'A', qty: 3 }] })).toMatchObject({
      overrides: [],
      stockRows: [{ sku: 'A', size: '', qty: '3', name: '' }],
    });
  });
});
