/**
 * Импорт CSV участников и остатков с построчной проверкой.
 *
 * Участники: id,name[,team][,comment],<SKU>,<SKU>… — в колонке позиции стоит размер.
 *   ONE — безразмерная позиция (бейдж, стикеры), «-» — позиция участнику не нужна,
 *   пустая ячейка — ошибка «пустой размер».
 * Остатки: sku,size,qty[,name]. Для безразмерных позиций size = ONE.
 */
import { parseCsv } from './csv';

export const ONE_SIZE = 'ONE';
/** Подпись размера для людей: код ONE остаётся в CSV, на экране и в листах — «без размера». */
export const sizeLabel = (size: string) => (size === ONE_SIZE ? 'без размера' : size);
export const NOT_NEEDED = '-';

export interface Need {
  sku: string;
  size: string;
}

export interface Participant {
  id: string;
  name: string;
  team: string;
  /** Номер строки CSV — порядок распределения. */
  line: number;
  needs: Need[];
}

export interface StockItem {
  sku: string;
  size: string;
  qty: number;
  name: string;
}

export interface RowError {
  line: number;
  column?: string;
  message: string;
}

export interface ParticipantsImport {
  participants: Participant[];
  skus: string[];
  errors: RowError[];
  /** Ошибки уровня файла: нет колонок id/name, нет позиций и т. п. */
  fileErrors: string[];
  rowCount: number;
}

export interface StockImport {
  items: StockItem[];
  errors: RowError[];
  fileErrors: string[];
  rowCount: number;
}

const ALIASES: Record<string, string> = {
  id: 'id',
  'ид': 'id',
  'номер': 'id',
  name: 'name',
  'имя': 'name',
  'фио': 'name',
  team: 'team',
  'команда': 'team',
  comment: 'comment',
  'комментарий': 'comment',
  sku: 'sku',
  'артикул': 'sku',
  size: 'size',
  'размер': 'size',
  qty: 'qty',
  quantity: 'qty',
  'количество': 'qty',
  'кол-во': 'qty',
  'остаток': 'qty',
  'название': 'name',
};

const META = new Set(['id', 'name', 'team', 'comment']);
const SIZE_RE = /^[\p{L}\p{N}][\p{L}\p{N}./ -]{0,11}$/u;
const SKU_RE = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,31}$/u;

export const normSku = (s: string) => s.trim().toUpperCase();
export const normSize = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
const canon = (h: string) => ALIASES[h.trim().toLowerCase()] ?? null;

export function parseParticipants(text: string): ParticipantsImport {
  const table = parseCsv(text);
  const errors: RowError[] = table.syntaxErrors.map((e) => ({ line: e.line, message: e.message }));
  const fileErrors: string[] = [];
  if (table.header.length === 0) {
    return { participants: [], skus: [], errors, fileErrors: ['Файл пустой: нужна строка заголовка id,name,<позиции>'], rowCount: 0 };
  }
  const roles = table.header.map((h) => {
    const c = canon(h);
    return c && META.has(c) ? c : null;
  });
  const idCol = roles.indexOf('id');
  const nameCol = roles.indexOf('name');
  const teamCol = roles.indexOf('team');
  if (idCol === -1) fileErrors.push('Нет колонки id');
  if (nameCol === -1) fileErrors.push('Нет колонки name');
  const skuCols: Array<{ index: number; sku: string }> = [];
  const seenSku = new Set<string>();
  table.header.forEach((h, index) => {
    if (roles[index]) return;
    const sku = normSku(h);
    if (sku === '') {
      fileErrors.push(`Пустое название колонки №${index + 1}`);
      return;
    }
    if (!SKU_RE.test(sku)) {
      fileErrors.push(`Недопустимый артикул в заголовке: «${h}»`);
      return;
    }
    if (seenSku.has(sku)) {
      fileErrors.push(`Колонка ${sku} повторяется`);
      return;
    }
    seenSku.add(sku);
    skuCols.push({ index, sku });
  });
  if (skuCols.length === 0) fileErrors.push('Нет колонок позиций комплекта (например, TSHIRT, BADGE)');
  if (fileErrors.length > 0) {
    return { participants: [], skus: skuCols.map((c) => c.sku), errors, fileErrors, rowCount: table.rows.length };
  }

  const firstLineById = new Map<string, number>();
  const participants: Participant[] = [];
  for (const row of table.rows) {
    const rowErrors: RowError[] = [];
    if (row.cells.length > table.header.length) {
      rowErrors.push({ line: row.line, message: `Лишние значения: ${row.cells.length} вместо ${table.header.length}` });
    }
    const id = row.cells[idCol] ?? '';
    const name = row.cells[nameCol] ?? '';
    if (id === '') rowErrors.push({ line: row.line, column: 'id', message: 'Пустой id' });
    else if (firstLineById.has(id)) {
      rowErrors.push({ line: row.line, column: 'id', message: `Дубликат id «${id}» (первый раз в строке ${firstLineById.get(id)})` });
    } else firstLineById.set(id, row.line);
    if (name === '') rowErrors.push({ line: row.line, column: 'name', message: 'Пустое имя' });
    const needs: Need[] = [];
    for (const col of skuCols) {
      const raw = row.cells[col.index] ?? '';
      const size = normSize(raw);
      if (size === '') {
        rowErrors.push({ line: row.line, column: col.sku, message: `Пустой размер ${col.sku}: укажите размер, ONE или «-»` });
      } else if (size === NOT_NEEDED) {
        continue;
      } else if (!SIZE_RE.test(size)) {
        rowErrors.push({ line: row.line, column: col.sku, message: `Недопустимый размер «${raw}» для ${col.sku}` });
      } else {
        needs.push({ sku: col.sku, size });
      }
    }
    if (rowErrors.length > 0) errors.push(...rowErrors);
    else participants.push({ id, name, team: teamCol >= 0 ? (row.cells[teamCol] ?? '') : '', line: row.line, needs });
  }
  if (table.rows.length === 0) fileErrors.push('В файле нет ни одного участника');
  return { participants, skus: skuCols.map((c) => c.sku), errors, fileErrors, rowCount: table.rows.length };
}

/** Все строки CSV остатков как черновик таблицы (ошибочные не отбрасываются — их исправляют в таблице). */
export function stockDraftFromCsv(text: string): StockDraftRow[] {
  const table = parseCsv(text);
  const cols = table.header.map((h) => canon(h));
  const at = (name: string) => cols.indexOf(name);
  const [skuCol, sizeCol, qtyCol, nameCol] = [at('sku'), at('size'), at('qty'), at('name')];
  return table.rows.map((r) => ({
    line: r.line,
    sku: skuCol >= 0 ? (r.cells[skuCol] ?? '') : '',
    size: sizeCol >= 0 ? (r.cells[sizeCol] ?? '') : '',
    qty: qtyCol >= 0 ? (r.cells[qtyCol] ?? '') : '',
    name: nameCol >= 0 ? (r.cells[nameCol] ?? '') : '',
  }));
}

export function parseStock(text: string): StockImport {
  const table = parseCsv(text);
  const errors: RowError[] = table.syntaxErrors.map((e) => ({ line: e.line, message: e.message }));
  const fileErrors: string[] = [];
  if (table.header.length === 0) return { items: [], errors, fileErrors: ['Файл пустой: нужна строка заголовка sku,size,qty'], rowCount: 0 };
  const cols = table.header.map((h) => canon(h));
  if (!cols.includes('sku')) fileErrors.push('Нет колонки sku');
  if (!cols.includes('size')) fileErrors.push('Нет колонки size');
  if (!cols.includes('qty')) fileErrors.push('Нет колонки qty');
  if (fileErrors.length > 0) return { items: [], errors, fileErrors, rowCount: table.rows.length };
  const v = validateStockRows(stockDraftFromCsv(text));
  if (table.rows.length === 0) fileErrors.push('В файле нет ни одной позиции');
  return { items: v.items, errors: [...errors, ...v.errors], fileErrors, rowCount: table.rows.length };
}

export interface StockDraftRow {
  line: number;
  sku: string;
  size: string;
  qty: string;
  name: string;
}

/** Проверка строк остатков — общая для импорта CSV и ручного редактирования таблицы. */
export function validateStockRows(rows: StockDraftRow[]): { items: StockItem[]; errors: RowError[] } {
  const errors: RowError[] = [];
  const items: StockItem[] = [];
  const firstLine = new Map<string, number>();
  for (const r of rows) {
    const sku = normSku(r.sku);
    const size = normSize(r.size);
    const qtyText = r.qty.trim();
    const rowErrors: RowError[] = [];
    if (sku === '') rowErrors.push({ line: r.line, column: 'sku', message: 'Пустой артикул' });
    else if (!SKU_RE.test(sku)) rowErrors.push({ line: r.line, column: 'sku', message: `Недопустимый артикул «${r.sku}»` });
    if (size === '') rowErrors.push({ line: r.line, column: 'size', message: 'Пустой размер: для безразмерных позиций укажите ONE' });
    else if (!SIZE_RE.test(size)) rowErrors.push({ line: r.line, column: 'size', message: `Недопустимый размер «${r.size}»` });
    if (!/^\d+$/.test(qtyText)) rowErrors.push({ line: r.line, column: 'qty', message: 'Количество — целое число от 0' });
    else if (Number(qtyText) > 1_000_000) rowErrors.push({ line: r.line, column: 'qty', message: 'Слишком большое количество' });
    const key = `${sku}|${size}`;
    if (sku && size && firstLine.has(key)) {
      rowErrors.push({ line: r.line, column: 'size', message: `Повтор позиции ${sku} ${size} (первый раз в строке ${firstLine.get(key)})` });
    } else if (sku && size) firstLine.set(key, r.line);
    if (rowErrors.length > 0) errors.push(...rowErrors);
    else items.push({ sku, size, qty: Number(qtyText), name: r.name.trim() });
  }
  return { items, errors };
}

const SIZE_ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', '3XL', 'XXXL', '4XL', ONE_SIZE];

/** Порядок размеров для отображения: XS < S < M < L < XL …, числа по возрастанию, остальное по алфавиту. */
export function compareSizes(a: string, b: string): number {
  const ia = SIZE_ORDER.indexOf(a);
  const ib = SIZE_ORDER.indexOf(b);
  if (ia !== -1 && ib !== -1) return ia - ib;
  if (ia !== -1) return -1;
  if (ib !== -1) return 1;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return a.localeCompare(b, 'ru');
}
