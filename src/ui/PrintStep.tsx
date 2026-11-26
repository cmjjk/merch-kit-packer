import { useState, type RefObject } from 'react';
import { sizeLabel } from '../core/csv-import';
import type { PackingSheet, Summary } from '../core/packing-export';
import type { Step } from '../App';

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>;
  projectName: string;
  sheets: PackingSheet[];
  summary: Summary | null;
  blockers: Array<{ step: Step; text: string }>;
  onGoto: (s: Step) => void;
}

export function PrintStep({ headingRef, projectName, sheets, summary, blockers, onGoto }: Props) {
  const [only, setOnly] = useState<'all' | 'complete' | 'incomplete'>('all');
  if (!summary) {
    return (
      <section className="card" aria-labelledby="print-heading">
        <h1 id="print-heading" ref={headingRef} tabIndex={-1}>
          4. Листы упаковки
        </h1>
        <p>Листы появятся после расчёта.</p>
        <ul className="blockers">
          {blockers.map((b) => (
            <li key={b.text}>
              {b.text}{' '}
              <button type="button" className="btn btn--sm" onClick={() => onGoto(b.step)}>
                Перейти
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const list = sheets.filter((s) => (only === 'complete' ? s.complete : only === 'incomplete' ? !s.complete : true));
  const date = new Date().toLocaleDateString('ru-RU');
  return (
    <section className="card print-area" aria-labelledby="print-heading">
      <div className="card__head no-print">
        <h1 id="print-heading" ref={headingRef} tabIndex={-1}>
          4. Листы упаковки
        </h1>
        <div className="toolbar">
          <div className="field field--inline">
            <label htmlFor="print-filter">Печатать</label>
            <select id="print-filter" value={only} onChange={(e) => setOnly(e.target.value as typeof only)}>
              <option value="all">все листы ({sheets.length})</option>
              <option value="complete">только полные ({summary.completeKits})</option>
              <option value="incomplete">только неполные ({summary.incompleteKits})</option>
            </select>
          </div>
          <button type="button" className="btn btn--primary" onClick={() => window.print()}>
            Печать
          </button>
        </div>
      </div>
      <p className="hint no-print">
        Каждый лист повторяет строку таблицы выдачи. При печати меню и кнопки скрываются, на странице A4 помещается три листа.
      </p>
      <div className="sheets" data-testid="sheets">
        {list.map((s, i) => (
          <article key={s.participant.id} className={`sheet ${s.complete ? '' : 'sheet--short'}`} data-testid="sheet" data-participant={s.participant.id} aria-label={`Лист ${s.participant.name}`}>
            <header className="sheet__head">
              <span className="sheet__no">
                {i + 1}/{list.length}
              </span>
              <span className="sheet__name">{s.participant.name}</span>
              <span className="sheet__id">{s.participant.id}</span>
              {s.participant.team && <span className="sheet__team">{s.participant.team}</span>}
            </header>
            <ul className="sheet__lines">
              {s.lines.map((l) => (
                <li key={l.sku} className={l.status === 'short' ? 'sheet__line sheet__line--short' : 'sheet__line'} data-testid="sheet-line" data-sku={l.sku}>
                  <span className="box" aria-hidden="true">
                    {l.status === 'short' ? '✕' : '☐'}
                  </span>
                  <span className="sheet__item">{l.name}</span>
                  <span className="sheet__size">{l.status === 'short' ? `НЕ ХВАТАЕТ ${sizeLabel(l.size)}` : sizeLabel(l.size)}</span>
                  {l.manual && <span className="sheet__note">замена: просили {l.requestedSize}</span>}
                </li>
              ))}
            </ul>
            <footer className="sheet__foot">
              <span>{s.complete ? 'Комплект полный' : 'Комплект НЕПОЛНЫЙ'}</span>
              <span>
                {projectName} · {date} · собрал: ________
              </span>
            </footer>
          </article>
        ))}
      </div>
    </section>
  );
}
