import { useMemo, useRef, useState, type RefObject } from 'react';
import { compareSizes, parseStock, stockDraftFromCsv, type RowError, type StockDraftRow, type StockItem } from '../core/csv-import';
import { stockCsv } from '../core/packing-export';
import { downloadText } from '../core/util';
import demoStock from '../../demo/stock-10-tshirts.csv?raw';

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>;
  rows: StockDraftRow[];
  check: { items: StockItem[]; errors: RowError[] };
  skus: string[];
  onChange: (rows: StockDraftRow[]) => void;
  onNext: () => void;
  announce: (t: string) => void;
}

const nextLine = (rows: StockDraftRow[]) => rows.reduce((m, r) => Math.max(m, r.line), 1) + 1;

export function StockStep({ headingRef, rows, check, skus, onChange, onNext, announce }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [pendingImport, setPendingImport] = useState<{ rows: StockDraftRow[]; name: string } | null>(null);
  const errorsByLine = useMemo(() => {
    const m = new Map<number, RowError[]>();
    for (const e of check.errors) m.set(e.line, [...(m.get(e.line) ?? []), e]);
    return m;
  }, [check.errors]);

  const totals = useMemo(() => {
    const m = new Map<string, { qty: number; sizes: Array<[string, number]> }>();
    for (const i of check.items) {
      const t = m.get(i.sku) ?? { qty: 0, sizes: [] };
      t.qty += i.qty;
      t.sizes.push([i.size, i.qty]);
      m.set(i.sku, t);
    }
    for (const t of m.values()) t.sizes.sort((a, b) => compareSizes(a[0], b[0]));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [check.items]);

  const missingSkus = skus.filter((s) => !check.items.some((i) => i.sku === s));

  const applyImport = (newRows: StockDraftRow[], name: string) => {
    onChange(newRows);
    setPendingImport(null);
    announce(`Остатки загружены из ${name}: ${newRows.length} строк`);
  };

  const loadFile = async (f: File) => {
    const text = await f.text();
    const r = parseStock(text);
    if (r.fileErrors.length > 0) {
      setFileErrors(r.fileErrors);
      return;
    }
    setFileErrors([]);
    // Строки берём как есть (включая ошибочные), чтобы пользователь исправил их в таблице.
    const draft = stockDraftFromCsv(text);
    if (rows.length > 0) setPendingImport({ rows: draft, name: f.name });
    else applyImport(draft, f.name);
  };

  const setCell = (line: number, field: keyof Omit<StockDraftRow, 'line'>, value: string) => {
    onChange(rows.map((r) => (r.line === line ? { ...r, [field]: value } : r)));
  };

  return (
    <section className="card" aria-labelledby="stock-heading">
      <div className="card__head">
        <h1 id="stock-heading" ref={headingRef} tabIndex={-1}>
          2. Остатки склада
        </h1>
        <div className="toolbar">
          <button type="button" className="btn btn--primary" onClick={() => fileRef.current?.click()}>
            Выбрать CSV-файл
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv,text/plain"
            className="sr-only"
            tabIndex={-1}
            aria-label="CSV остатков"
            data-testid="stock-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void loadFile(f);
            }}
          />
          <button type="button" className="btn" onClick={() => downloadText('stock-example.csv', demoStock, 'text/csv;charset=utf-8')}>
            Скачать пример CSV
          </button>
          {check.items.length > 0 && (
            <button type="button" className="btn btn--ghost" onClick={() => downloadText('stock.csv', stockCsv(check.items), 'text/csv;charset=utf-8')}>
              Выгрузить остатки
            </button>
          )}
        </div>
      </div>

      <p className="hint">
        Формат CSV: <code>sku,size,qty</code> и по желанию <code>name</code>. Для безразмерных позиций размер — <code>ONE</code>. Таблицу можно править вручную: расчёт обновится сразу.
      </p>

      {fileErrors.length > 0 && (
        <p className="error" role="alert">
          {fileErrors.join('. ')}
        </p>
      )}
      {pendingImport && (
        <div className="inline-confirm inline-confirm--block" role="group" aria-label="Замена остатков">
          <span>
            Заменить текущие остатки ({rows.length} строк) данными из «{pendingImport.name}» ({pendingImport.rows.length} строк)?
          </span>
          <button type="button" className="btn btn--sm btn--danger" autoFocus onClick={() => applyImport(pendingImport.rows, pendingImport.name)}>
            Заменить
          </button>
          <button type="button" className="btn btn--sm" onClick={() => setPendingImport(null)}>
            Отмена
          </button>
        </div>
      )}

      {missingSkus.length > 0 && (
        <p className="banner banner--info">
          В комплекте есть позиции без остатков: <strong>{missingSkus.join(', ')}</strong>. Все они уйдут в дефицит — добавьте строки, если вещи есть на складе.
        </p>
      )}

      <div className="table-wrap" role="region" aria-label="Таблица остатков" tabIndex={-1}>
        <table className="table table--edit" data-testid="stock-table">
          <caption className="sr-only">Остатки: артикул, размер, количество, название</caption>
          <thead>
            <tr>
              <th scope="col">Артикул</th>
              <th scope="col">Размер</th>
              <th scope="col">Количество</th>
              <th scope="col">Название</th>
              <th scope="col">
                <span className="sr-only">Действия</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const errs = errorsByLine.get(r.line) ?? [];
              const err = (c: string) => errs.find((e) => e.column === c);
              const rowLabel = `${r.sku || 'новая'} ${r.size}`.trim();
              return (
                <tr key={r.line} className={errs.length ? 'row--error' : undefined} data-testid="stock-row" data-key={`${r.sku.toUpperCase()}|${r.size.toUpperCase()}`}>
                  {(['sku', 'size', 'qty', 'name'] as const).map((f) => (
                    <td key={f}>
                      <input
                        value={r[f]}
                        inputMode={f === 'qty' ? 'numeric' : undefined}
                        aria-label={`${{ sku: 'Артикул', size: 'Размер', qty: 'Количество', name: 'Название' }[f]}, строка ${rowLabel}`}
                        aria-invalid={Boolean(err(f))}
                        aria-describedby={err(f) ? `stock-err-${r.line}-${f}` : undefined}
                        onChange={(e) => setCell(r.line, f, e.target.value)}
                        className={f === 'qty' ? 'num' : undefined}
                      />
                      {err(f) && (
                        <span id={`stock-err-${r.line}-${f}`} className="error error--cell">
                          {err(f)?.message}
                        </span>
                      )}
                    </td>
                  ))}
                  <td>
                    <button type="button" className="btn btn--sm btn--ghost" aria-label={`Удалить строку ${rowLabel}`} onClick={() => onChange(rows.filter((x) => x.line !== r.line))}>
                      Удалить
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="actions">
        <button
          type="button"
          className="btn"
          onClick={() => {
            onChange([...rows, { line: nextLine(rows), sku: skus.find((s) => !check.items.some((i) => i.sku === s)) ?? '', size: '', qty: '0', name: '' }]);
            requestAnimationFrame(() => {
              const inputs = document.querySelectorAll<HTMLInputElement>('[data-testid="stock-row"]:last-child input');
              inputs[inputs[0]?.value ? 1 : 0]?.focus();
            });
          }}
        >
          Добавить строку
        </button>
        <button type="button" className="btn btn--primary" onClick={onNext} disabled={check.items.length === 0}>
          Дальше: распределение
        </button>
      </div>

      {totals.length > 0 && (
        <div className="totals" aria-label="Итого на складе">
          {totals.map(([sku, t]) => (
            <p key={sku}>
              <strong>{sku}</strong>: {t.qty} шт. ({t.sizes.map(([s, q]) => `${s} ${q}`).join(', ')})
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
