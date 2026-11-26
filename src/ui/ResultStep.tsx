import { useMemo, useRef, useState, type RefObject } from 'react';
import type { AllocationResult, Override } from '../core/allocator';
import { sizeLabel, type Participant, type StockItem } from '../core/csv-import';
import { assignmentsCsv, itemNames, remainingCsv, shortagesCsv, type PackingSheet, type Summary } from '../core/packing-export';
import type { Project } from '../core/project-store';
import { downloadText, fileSlug } from '../core/util';
import type { Step } from '../App';
import { OverrideDialog } from './OverrideDialog';

interface Props {
  headingRef: RefObject<HTMLHeadingElement | null>;
  project: Project;
  participants: Participant[];
  stock: StockItem[];
  result: AllocationResult | null;
  sheets: PackingSheet[];
  summary: Summary | null;
  blockers: Array<{ step: Step; text: string }>;
  onGoto: (s: Step) => void;
  onConfirmOverride: (o: Override) => void;
  onCancelOverride: (id: string) => void;
  onDelimiter: (d: ',' | ';') => void;
}

const PAGE = 100;
const SHORT_LIMIT = 100;

export function ResultStep(props: Props) {
  const { headingRef, project, participants, stock, result, sheets, summary, blockers, onGoto, onConfirmOverride, onCancelOverride, onDelimiter } = props;
  const [dialog, setDialog] = useState<{ participant: Participant; sku: string } | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const overridesHeadingRef = useRef<HTMLHeadingElement>(null);
  const [filter, setFilter] = useState<'all' | 'incomplete' | 'manual'>('all');
  const [allShortages, setAllShortages] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const names = useMemo(() => itemNames(stock), [stock]);
  const byId = useMemo(() => new Map(participants.map((p) => [p.id, p])), [participants]);
  const skus = useMemo(() => [...new Set(participants.flatMap((p) => p.needs.map((n) => n.sku)))], [participants]);

  if (!result || !summary) {
    return (
      <section className="card" aria-labelledby="result-heading">
        <h1 id="result-heading" ref={headingRef} tabIndex={-1}>
          3. Распределение
        </h1>
        <p>Расчёт запустится, когда данные будут без ошибок:</p>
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

  const slug = fileSlug(project.name);
  const d = project.delimiter;
  const visible = sheets.filter((s) => (filter === 'incomplete' ? !s.complete : filter === 'manual' ? s.lines.some((l) => l.manual) : true));
  const openDialog = (participantId: string, sku: string) => {
    const p = byId.get(participantId);
    if (!p) return;
    returnFocusRef.current = document.activeElement as HTMLElement | null;
    setDialog({ participant: p, sku });
  };
  /** После закрытия фокус возвращается на кнопку, открывшую диалог; если её строки больше нет — к списку замен. */
  const closeDialog = (confirmed: boolean) => {
    setDialog(null);
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    requestAnimationFrame(() => {
      if (!confirmed && back && back.isConnected) back.focus();
      else overridesHeadingRef.current?.focus();
    });
  };

  return (
    <section className="card" aria-labelledby="result-heading">
      <div className="card__head">
        <h1 id="result-heading" ref={headingRef} tabIndex={-1}>
          3. Распределение
        </h1>
        <button type="button" className="btn btn--primary" onClick={() => onGoto('print')}>
          Листы упаковки
        </button>
      </div>

      <dl className="kpis" data-testid="summary">
        <div className="kpi">
          <dt>Участников</dt>
          <dd data-testid="kpi-participants">{summary.participants}</dd>
        </div>
        <div className="kpi kpi--ok">
          <dt>Собрано полностью</dt>
          <dd data-testid="kpi-complete">{summary.completeKits}</dd>
        </div>
        <div className={`kpi ${summary.incompleteKits ? 'kpi--warn' : ''}`}>
          <dt>Неполных комплектов</dt>
          <dd data-testid="kpi-incomplete">{summary.incompleteKits}</dd>
        </div>
        <div className={`kpi ${summary.shortageUnits ? 'kpi--err' : 'kpi--ok'}`}>
          <dt>Не хватает, шт.</dt>
          <dd data-testid="kpi-shortage">{summary.shortageUnits}</dd>
        </div>
        <div className="kpi">
          <dt>Выдано, шт.</dt>
          <dd data-testid="kpi-issued">
            {summary.issuedUnits}
            {summary.manualUnits > 0 && <small> из них вручную {summary.manualUnits}</small>}
          </dd>
        </div>
      </dl>

      {result.conflicts.length > 0 && (
        <div className="banner banner--warn" role="region" aria-label="Конфликты ручных замен">
          <h2>Ручные замены не применены</h2>
          <ul>
            {result.conflicts.map((c) => (
              <li key={c.overrideId} data-testid="conflict">
                {c.message}{' '}
                <button type="button" className="btn btn--sm" onClick={() => onCancelOverride(c.overrideId)}>
                  Удалить замену
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <section aria-labelledby="short-heading" className="block">
        <h2 id="short-heading">Дефицит</h2>
        {result.shortages.length === 0 ? (
          <p className="ok-line" data-testid="no-shortage">
            Дефицита нет: все комплекты собраны.
          </p>
        ) : (
          <>
          <p className="short-summary" data-testid="short-summary">
            Не хватает:{' '}
            {result.positions
              .filter((p) => p.short > 0)
              .map((p) => `${names.get(p.sku) ?? p.sku} ${sizeLabel(p.size)} — ${p.short}`)
              .join('; ')}
            .
          </p>
          <div className="table-wrap" role="region" aria-label="Дефицит по участникам" tabIndex={0}>
            <table className="table" data-testid="shortage-table">
              <caption className="sr-only">Кому чего не хватило</caption>
              <thead>
                <tr>
                  <th scope="col">Участник</th>
                  <th scope="col">Позиция</th>
                  <th scope="col">Размер</th>
                  <th scope="col">
                    <span className="sr-only">Действия</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(allShortages ? result.shortages : result.shortages.slice(0, SHORT_LIMIT)).map((s) => {
                  const p = byId.get(s.participantId);
                  return (
                    <tr key={`${s.participantId}|${s.sku}`} data-testid="shortage-row" data-participant={s.participantId}>
                      <td>
                        {p?.name} <span className="muted">{s.participantId}</span>
                      </td>
                      <td>{names.get(s.sku) ?? s.sku}</td>
                      <td>
                        <strong>{sizeLabel(s.size)}</strong>
                      </td>
                      <td>
                        <button type="button" className="btn btn--sm" onClick={() => openDialog(s.participantId, s.sku)}>
                          Заменить размер
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {result.shortages.length > SHORT_LIMIT && (
            <p className="hint">
              {allShortages ? `Показаны все ${result.shortages.length}.` : `Показаны первые ${SHORT_LIMIT} из ${result.shortages.length} в порядке списка.`}{' '}
              <button type="button" className="btn btn--sm" onClick={() => setAllShortages((v) => !v)}>
                {allShortages ? 'Свернуть' : `Показать все (${result.shortages.length})`}
              </button>
            </p>
          )}
          </>
        )}
      </section>

      <section aria-labelledby="pos-heading" className="block">
        <h2 id="pos-heading">Остатки по позициям</h2>
        <div className="table-wrap" role="region" aria-label="Остатки по позициям" tabIndex={0}>
          <table className="table table--num" data-testid="positions-table">
            <caption className="sr-only">Было, выдано, осталось, не хватило</caption>
            <thead>
              <tr>
                <th scope="col">Позиция</th>
                <th scope="col">Размер</th>
                <th scope="col">Было</th>
                <th scope="col">Выдано</th>
                <th scope="col">Осталось</th>
                <th scope="col">Не хватило</th>
              </tr>
            </thead>
            <tbody>
              {result.positions.map((p) => (
                <tr key={`${p.sku}|${p.size}`} className={p.short ? 'row--warn' : undefined} data-testid="position-row" data-key={`${p.sku}|${p.size}`}>
                  <td>
                    {names.get(p.sku) ?? p.sku} <span className="muted">{p.sku}</span>
                  </td>
                  <td>{sizeLabel(p.size)}</td>
                  <td>{p.initial}</td>
                  <td>{p.issued}</td>
                  <td>{p.remaining}</td>
                  <td>{p.short || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="issue-heading" className="block">
        <div className="block__head">
          <h2 id="issue-heading">Выдача по участникам</h2>
          <div className="field field--inline">
            <label htmlFor="issue-filter">Показать</label>
            <select
              id="issue-filter"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as typeof filter);
                setShown(PAGE);
              }}
            >
              <option value="all">всех ({sheets.length})</option>
              <option value="incomplete">неполные ({summary.incompleteKits})</option>
              <option value="manual">с ручной заменой ({new Set(result.assignments.filter((a) => a.source === 'manual').map((a) => a.participantId)).size})</option>
            </select>
          </div>
        </div>
        <div className="table-wrap" role="region" aria-label="Выдача по участникам" tabIndex={0}>
          <table className="table" data-testid="issue-table">
            <caption className="sr-only">Размер выдачи по каждой позиции комплекта</caption>
            <thead>
              <tr>
                <th scope="col">№</th>
                <th scope="col">Участник</th>
                {skus.map((s) => (
                  <th scope="col" key={s}>
                    {names.get(s) ?? s}
                  </th>
                ))}
                <th scope="col">Комплект</th>
                <th scope="col">
                  <span className="sr-only">Действия</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.slice(0, shown).map((s, i) => (
                <tr key={s.participant.id} className={s.complete ? undefined : 'row--warn'} data-testid="issue-row" data-participant={s.participant.id}>
                  <td className="muted">{i + 1}</td>
                  <td>
                    {s.participant.name} <span className="muted">{s.participant.id}</span>
                  </td>
                  {skus.map((sku) => {
                    const l = s.lines.find((x) => x.sku === sku);
                    if (!l) return <td key={sku} className="muted">—</td>;
                    if (l.status === 'short')
                      return (
                        <td key={sku} className="cell--short" data-testid={`cell-${sku}`}>
                          нет {sizeLabel(l.size)}
                        </td>
                      );
                    return (
                      <td key={sku} className={l.manual ? 'cell--manual' : undefined} data-testid={`cell-${sku}`}>
                        {sizeLabel(l.size)}
                        {l.manual && <span className="tag"> замена {l.requestedSize}→{l.size}</span>}
                      </td>
                    );
                  })}
                  <td>{s.complete ? 'полный' : 'неполный'}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn--sm btn--ghost"
                      aria-label={`Заменить размер: ${s.participant.name}`}
                      onClick={() => openDialog(s.participant.id, s.lines.find((l) => l.status === 'short')?.sku ?? s.participant.needs.find((n) => n.size !== 'ONE')?.sku ?? s.participant.needs[0]?.sku ?? '')}
                    >
                      Заменить
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length > shown && (
            <p className="hint table-more">
              Показаны {shown} из {visible.length}. Полный список — в выгрузке CSV и на листах упаковки.{' '}
              <button type="button" className="btn btn--sm" onClick={() => setShown((n) => n + PAGE)}>
                Показать ещё {Math.min(PAGE, visible.length - shown)}
              </button>
            </p>
          )}
        </div>
      </section>

      <section aria-labelledby="ovr-heading" className="block">
        <h2 id="ovr-heading" ref={overridesHeadingRef} tabIndex={-1}>
          Ручные замены
        </h2>
        {project.overrides.length === 0 ? (
          <p className="hint">Замен нет. Нажмите «Заменить размер» в строке дефицита или «Заменить» в таблице выдачи.</p>
        ) : (
          <ul className="overrides">
            {project.overrides.map((o) => {
              const p = byId.get(o.participantId);
              const conflict = result.conflicts.find((c) => c.overrideId === o.id);
              const req = p?.needs.find((n) => n.sku === o.sku)?.size;
              return (
                <li key={o.id} data-testid="override" className={conflict ? 'overrides__item overrides__item--bad' : 'overrides__item'}>
                  <span>
                    {p?.name ?? o.participantId}: {names.get(o.sku) ?? o.sku} {req ?? '?'} → <strong>{o.size}</strong>
                    {conflict ? ' — не применена' : ''}
                    <span className="muted"> · подтверждена {new Date(o.confirmedAt).toLocaleString('ru-RU')}</span>
                  </span>
                  <button type="button" className="btn btn--sm btn--ghost" onClick={() => onCancelOverride(o.id)} aria-label={`Отменить замену: ${p?.name ?? o.participantId}, ${o.sku}`}>
                    Отменить
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="exp-heading" className="block">
        <h2 id="exp-heading">Выгрузка CSV</h2>
        <div className="exports">
          <div className="field field--inline">
            <label htmlFor="delim">Разделитель</label>
            <select id="delim" value={d} onChange={(e) => onDelimiter(e.target.value === ';' ? ';' : ',')}>
              <option value=",">запятая (Google Таблицы)</option>
              <option value=";">точка с запятой (Excel)</option>
            </select>
          </div>
          <button type="button" className="btn" onClick={() => downloadText(`${slug}-vydacha.csv`, assignmentsCsv(sheets, d), 'text/csv;charset=utf-8')}>
            Выдача
          </button>
          <button type="button" className="btn" onClick={() => downloadText(`${slug}-deficit.csv`, shortagesCsv(participants, result, names, d), 'text/csv;charset=utf-8')}>
            Дефицит
          </button>
          <button type="button" className="btn" onClick={() => downloadText(`${slug}-ostatki.csv`, remainingCsv(result, d), 'text/csv;charset=utf-8')}>
            Остатки по позициям
          </button>
        </div>
      </section>

      {dialog && (
        <OverrideDialog
          participant={dialog.participant}
          initialSku={dialog.sku}
          participants={participants}
          stock={stock}
          overrides={project.overrides}
          result={result}
          names={names}
          onConfirm={(o) => {
            onConfirmOverride(o);
            closeDialog(true);
          }}
          onClose={() => closeDialog(false)}
        />
      )}
    </section>
  );
}
