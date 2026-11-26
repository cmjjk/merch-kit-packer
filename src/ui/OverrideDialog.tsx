import { useEffect, useMemo, useRef, useState } from 'react';
import type { AllocationResult, Override } from '../core/allocator';
import { compareSizes, sizeLabel, type Participant, type StockItem } from '../core/csv-import';
import { previewOverride } from '../core/manual-overrides';
import { makeId } from '../core/util';

interface Props {
  participant: Participant;
  initialSku: string;
  participants: Participant[];
  stock: StockItem[];
  overrides: Override[];
  result: AllocationResult;
  names: Map<string, string>;
  onConfirm: (o: Override) => void;
  onClose: () => void;
}

/** Модальное окно ручной замены размера на базе <dialog>: фокус удерживается внутри, Esc закрывает. */
export function OverrideDialog({ participant, initialSku, participants, stock, overrides, result, names, onConfirm, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const sizeRef = useRef<HTMLSelectElement>(null);
  const [sku, setSku] = useState(initialSku);
  const need = participant.needs.find((n) => n.sku === sku) ?? participant.needs[0];
  const current = result.assignments.find((a) => a.participantId === participant.id && a.sku === need?.sku);
  const sizes = useMemo(
    () =>
      stock
        .filter((s) => s.sku === need?.sku)
        .map((s) => s.size)
        .sort(compareSizes),
    [stock, need],
  );
  const [size, setSize] = useState(() => sizes.find((s) => s !== (current?.size ?? need?.size)) ?? sizes[0] ?? '');
  const left = (s: string) => result.remaining.find((r) => r.sku === need?.sku && r.size === s)?.qty ?? 0;
  const total = (s: string) => stock.find((r) => r.sku === need?.sku && r.size === s)?.qty ?? 0;

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    // showModal() фокусирует первое поле; главное действие — выбор размера.
    sizeRef.current?.focus();
    return () => d?.close();
  }, []);

  useEffect(() => {
    if (!sizes.includes(size)) setSize(sizes[0] ?? '');
  }, [sizes, size]);

  const [candidateId] = useState(makeId);
  const candidate: Override | null = useMemo(
    () => (need && size ? { id: candidateId, participantId: participant.id, sku: need.sku, size, confirmedAt: Number.MAX_SAFE_INTEGER } : null),
    [candidateId, participant.id, need, size],
  );
  // confirmedAt = MAX: в предпросмотре новая замена идёт после уже подтверждённых, как и после подтверждения.
  const preview = useMemo(
    () => (candidate ? previewOverride(participants, stock, overrides, result, candidate) : null),
    [candidate, participants, stock, overrides, result],
  );
  const same = current?.source !== 'manual' && size === need?.size;

  return (
    <dialog ref={ref} className="dialog" aria-labelledby="ovr-title" onCancel={onClose} onClose={onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (candidate && preview?.feasible && !same) onConfirm({ ...candidate, confirmedAt: Date.now() });
        }}
      >
        <h2 id="ovr-title">Ручная замена размера</h2>
        <p>
          <strong>{participant.name}</strong> <span className="muted">({participant.id})</span>
        </p>
        {participant.needs.length > 1 && (
          <div className="field">
            <label htmlFor="ovr-sku">Позиция</label>
            <select id="ovr-sku" value={sku} onChange={(e) => setSku(e.target.value)}>
              {participant.needs.map((n) => (
                <option key={n.sku} value={n.sku}>
                  {names.get(n.sku) ?? n.sku} ({n.sku}), запрошен {sizeLabel(n.size)}
                </option>
              ))}
            </select>
          </div>
        )}
        <p>
          Запрошено: <strong>{need?.size}</strong>. Сейчас:{' '}
          <strong>{current ? `${current.size}${current.source === 'manual' ? ' (ручная замена)' : ''}` : 'не хватило'}</strong>.
        </p>
        <div className="field">
          <label htmlFor="ovr-size">Выдать размер</label>
          <select id="ovr-size" ref={sizeRef} value={size} onChange={(e) => setSize(e.target.value)}>
            {sizes.map((s) => (
              <option key={s} value={s}>
                {sizeLabel(s)} — на складе {total(s)}, не распределено {left(s)}
              </option>
            ))}
          </select>
        </div>
        {sizes.length === 0 && <p className="error">На складе нет ни одного размера {need?.sku}.</p>}
        <div className="dialog__preview" role="status" data-testid="override-preview">
          {same ? (
            <p>Это запрошенный размер, замена не нужна.</p>
          ) : preview && !preview.feasible ? (
            <p className="error">
              Свободных {need?.sku} {size} нет: всё забрали ранее подтверждённые замены.
            </p>
          ) : preview ? (
            <>
              <p>
                Будет выдано <strong>{size}</strong> вместо <strong>{need?.size}</strong>. Замена списывается раньше автоматического распределения.
              </p>
              {preview.freesSize && <p>Освободится {preview.freesSize}: его получит следующий по списку участник.</p>}
              {preview.newShortages.length > 0 ? (
                <p className="text-warn">
                  Появится дефицит у: {preview.newShortages.map((s) => `${s.name} (${s.sku} ${s.size})`).join(', ')}.
                </p>
              ) : (
                <p>Новых дефицитов не появится.</p>
              )}
              {preview.replacesOverride && <p>Предыдущая замена этой позиции ({preview.replacesOverride.size}) будет отменена.</p>}
            </>
          ) : null}
        </div>
        <div className="dialog__actions">
          <button type="submit" className="btn btn--primary" disabled={!preview?.feasible || same || !candidate}>
            Подтвердить замену
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
        </div>
      </form>
    </dialog>
  );
}
