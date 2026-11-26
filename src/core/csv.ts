/**
 * Разбор и запись CSV по RFC 4180: кавычки, экранирование "", переводы строк внутри кавычек.
 * Разделитель — запятая, точка с запятой (Excel в русской локали сохраняет с «;») или табуляция
 * (так вставляются ячейки из Excel и Google Таблиц). Определяется по строке заголовка.
 */

export interface CsvRow {
  /** Номер строки в исходном тексте (с 1), где начинается запись. */
  line: number;
  cells: string[];
}

export interface CsvTable {
  delimiter: Delimiter;
  header: string[];
  rows: CsvRow[];
  /** Ошибки синтаксиса: незакрытая кавычка и т. п. */
  syntaxErrors: Array<{ line: number; message: string }>;
}

export type Delimiter = ',' | ';' | '\t';

export function detectDelimiter(text: string): Delimiter {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  let quoted = false;
  for (const ch of firstLine) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === ',') commas += 1;
    else if (!quoted && ch === ';') semis += 1;
    else if (!quoted && ch === '\t') tabs += 1;
  }
  if (tabs > 0 && tabs >= commas && tabs >= semis) return '\t';
  return semis > commas ? ';' : ',';
}

export function parseCsv(input: string): CsvTable {
  const text = input.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(text);
  const records: CsvRow[] = [];
  const syntaxErrors: CsvTable['syntaxErrors'] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let i = 0;
  let cellStarted = false;
  const pushCell = () => {
    cells.push(cell);
    cell = '';
    cellStarted = false;
  };
  const pushRecord = () => {
    pushCell();
    // Пустые строки пропускаем.
    if (!(cells.length === 1 && cells[0].trim() === '')) records.push({ line: recordLine, cells });
    cells = [];
  };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      if (ch === '\n') line += 1;
      cell += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && (!cellStarted || cell.trim() === '')) {
      quoted = true;
      cellStarted = true;
      cell = '';
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      pushCell();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      pushRecord();
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      i += 1;
      line += 1;
      recordLine = line;
      continue;
    }
    cell += ch;
    cellStarted = true;
    i += 1;
  }
  if (quoted) syntaxErrors.push({ line: recordLine, message: 'Незакрытая кавычка' });
  if (cell !== '' || cells.length > 0) pushRecord();
  const [head, ...rows] = records;
  return {
    delimiter,
    header: head ? head.cells.map((h) => h.trim()) : [],
    rows: rows.map((r) => ({ line: r.line, cells: r.cells.map((c) => c.trim()) })),
    syntaxErrors,
  };
}

function escapeCell(value: string, delimiter: string): string {
  // Защита от формул при открытии в Excel: значения, начинающиеся с = + - @, экранируются апострофом.
  const safe = /^[=+\-@\t\r]/.test(value) && !/^-?\d+([.,]\d+)?$/.test(value) && value !== '-' ? `'${value}` : value;
  return /["\r\n]/.test(safe) || safe.includes(delimiter) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(header: string[], rows: Array<Array<string | number>>, delimiter: ',' | ';' = ','): string {
  const lines = [header, ...rows].map((r) => r.map((c) => escapeCell(String(c), delimiter)).join(delimiter));
  return `${lines.join('\r\n')}\r\n`;
}
