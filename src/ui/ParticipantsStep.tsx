import { useDeferredValue, useMemo, useRef, useState, type RefObject } from 'react';
import { parseCsv } from '../core/csv';
import type { ParticipantsImport, RowError } from '../core/csv-import';
import { downloadText, plural } from '../core/util';
import demoParticipants from '../../demo/participants-12.csv?raw';

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>;
  csv: string;
  parsed: ParticipantsImport;
  onChange: (csv: string) => void;
  onNext: () => void;
  announce: (t: string) => void;
}

const PREVIEW_LIMIT = 200;

/** Позиции начала и конца строки с номером line (с 1) в тексте. */
function lineRange(text: string, line: number): [number, number] {
  let start = 0;
  for (let i = 1; i < line; i += 1) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) return [text.length, text.length];
    start = nl + 1;
  }
  const end = text.indexOf('\n', start);
  return [start, end === -1 ? text.length : end];
}

export function ParticipantsStep({ headingRef, csv, parsed, onChange, onNext, announce }: Props) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const deferred = useDeferredValue(csv);
  const table = useMemo(() => parseCsv(deferred), [deferred]);
  const errorsByLine = useMemo(() => {
    const m = new Map<number, RowError[]>();
    for (const e of parsed.errors) m.set(e.line, [...(m.get(e.line) ?? []), e]);
    return m;
  }, [parsed.errors]);
  const errorLines = errorsByLine.size;
  const valid = parsed.participants.length;

  const showLine = (line: number) => {
    const area = areaRef.current;
    if (!area) return;
    const [s, e] = lineRange(area.value, line);
    area.focus();
    area.setSelectionRange(s, e);
    // Прокрутка к выделенной строке.
    const lh = parseFloat(getComputedStyle(area).lineHeight) || 20;
    area.scrollTop = Math.max(0, (line - 3) * lh);
  };

  const loadFile = async (f: File) => {
    if (f.size > 5_000_000) {
      setFileError('Файл больше 5 МБ — проверьте, что выбран CSV участников');
      return;
    }
    const text = await f.text();
    if (text.includes('\u0000')) {
      setFileError('Файл не похож на текстовый CSV');
      return;
    }
    setFileError(null);
    onChange(text);
    announce(`Загружен файл ${f.name}`);
  };

  const skuCols = parsed.skus;
  const header = table.header;

  return (
    <section className="card" aria-labelledby="participants-heading">
      <div className="card__head">
        <h1 id="participants-heading" ref={headingRef} tabIndex={-1}>
          1. Участники и параметры комплекта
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
            aria-label="CSV участников"
            data-testid="participants-file"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void loadFile(f);
            }}
          />
          <button type="button" className="btn" onClick={() => downloadText('participants-example.csv', demoParticipants, 'text/csv;charset=utf-8')}>
            Скачать пример CSV
          </button>
        </div>
      </div>

      <details className="format">
        <summary>Формат файла</summary>
        <p>
          Первая строка — заголовок: <code>id,name</code>, по желанию <code>team</code>, дальше по колонке на каждую позицию комплекта (артикул, например <code>TSHIRT</code>). В ячейке
          позиции — размер участника; <code>ONE</code> — для безразмерных вещей; <code>-</code> — позиция не нужна. Пустая ячейка считается ошибкой. Разделитель — запятая или точка с запятой.
          Порядок строк — порядок распределения.
        </p>
        <pre>
          id,name,team,TSHIRT,BADGE{'\n'}P01,Анна Ветрова,Альфа,S,ONE{'\n'}P02,Борис Кедров,Альфа,L,-
        </pre>
      </details>

      {fileError && (
        <p className="error" role="alert">
          {fileError}
        </p>
      )}

      <div className="field">
        <label htmlFor="participants-csv">Текст CSV (можно вставить или исправить прямо здесь)</label>
        <textarea
          id="participants-csv"
          ref={areaRef}
          className="csv-area"
          spellCheck={false}
          value={csv}
          rows={10}
          aria-describedby="participants-status"
          aria-invalid={parsed.errors.length + parsed.fileErrors.length > 0}
          onChange={(e) => onChange(e.target.value)}
          placeholder="id,name,team,TSHIRT,BADGE"
        />
      </div>

      <div id="participants-status" className="status-line" data-testid="participants-status">
        {csv.trim() === '' ? (
          'Пока пусто: выберите файл или вставьте текст.'
        ) : (
          <>
            Строк: <strong>{parsed.rowCount}</strong> · без ошибок: <strong>{valid}</strong> · с ошибками: <strong className={errorLines ? 'text-err' : ''}>{errorLines}</strong>
            {parsed.fileErrors.length > 0 && <strong className="text-err"> · ошибка формата файла</strong>}
            {skuCols.length > 0 && (
              <>
                {' '}
                · позиции комплекта: <strong>{skuCols.join(', ')}</strong>
              </>
            )}
          </>
        )}
      </div>

      {(parsed.fileErrors.length > 0 || parsed.errors.length > 0) && (
        <div className="errors" role="region" aria-label="Ошибки CSV участников">
          <h2>Исправьте выделенные строки</h2>
          <ul>
            {parsed.fileErrors.map((e) => (
              <li key={e} className="errors__item">
                {e}
              </li>
            ))}
            {parsed.errors.slice(0, 50).map((e, i) => (
              <li key={`${e.line}-${e.column}-${i}`} className="errors__item" data-testid="row-error">
                <span>
                  Строка {e.line}
                  {e.column ? `, ${e.column}` : ''}: {e.message}
                </span>
                <button type="button" className="btn btn--sm" onClick={() => showLine(e.line)}>
                  Показать в тексте
                </button>
              </li>
            ))}
            {parsed.errors.length > 50 && <li className="hint">…и ещё {parsed.errors.length - 50}</li>}
          </ul>
        </div>
      )}

      {table.rows.length > 0 && header.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="Предпросмотр импорта">
          <table className="table" data-testid="participants-preview">
            <caption>
              Предпросмотр{table.rows.length > PREVIEW_LIMIT ? `: первые ${PREVIEW_LIMIT} из ${table.rows.length}` : ''}
            </caption>
            <thead>
              <tr>
                <th scope="col">Стр.</th>
                {header.map((h, i) => (
                  <th scope="col" key={`${h}-${i}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.slice(0, PREVIEW_LIMIT).map((r) => {
                const errs = errorsByLine.get(r.line);
                return (
                  <tr key={r.line} className={errs ? 'row--error' : undefined} data-line={r.line}>
                    <th scope="row">{r.line}</th>
                    {header.map((h, i) => {
                      const cellErr = errs?.find((e) => e.column === h.toUpperCase() || e.column === h.toLowerCase() || (e.column === 'id' && i === 0));
                      return (
                        <td key={i} className={cellErr ? 'cell--error' : undefined} title={cellErr?.message}>
                          {r.cells[i] || (cellErr ? '∅' : '')}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="actions">
        <button type="button" className="btn btn--primary" onClick={onNext} disabled={valid === 0}>
          Дальше: остатки
        </button>
        {valid > 0 && errorLines === 0 && parsed.fileErrors.length === 0 && (
          <span className="hint">
            Готово к расчёту: {valid} {plural(valid, 'участник', 'участника', 'участников')}.
          </span>
        )}
      </div>
    </section>
  );
}
