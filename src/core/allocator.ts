/**
 * allocate(participants, stock, overrides) → assignments, shortages, remaining, conflicts
 *
 * 1. Остатки копируются из исходных: повторный расчёт всегда строится от входа, а не от прошлого результата.
 * 2. Подтверждённые ручные назначения списываются первыми, в порядке подтверждения.
 * 3. Участники проходятся в порядке строк CSV. Для каждой ещё не закрытой позиции списывается
 *    единица нужного артикула и размера или фиксируется дефицит за участником. Собранная часть комплекта сохраняется.
 * Каждое изделие списывается один раз: для каждой позиции выдано + остаток = исходное количество.
 */
import { compareSizes, type Participant, type StockItem } from './csv-import';

export interface Override {
  id: string;
  participantId: string;
  sku: string;
  /** Размер, который выдаётся вместо запрошенного. */
  size: string;
  confirmedAt: number;
}

export interface Assignment {
  participantId: string;
  sku: string;
  size: string;
  requestedSize: string;
  source: 'auto' | 'manual';
  overrideId?: string;
}

export interface Shortage {
  participantId: string;
  sku: string;
  size: string;
}

export type ConflictReason = 'unknown-participant' | 'not-in-kit' | 'duplicate' | 'unknown-position' | 'no-stock';

export interface Conflict {
  overrideId: string;
  participantId: string;
  sku: string;
  size: string;
  reason: ConflictReason;
  message: string;
}

export interface PositionSummary {
  sku: string;
  size: string;
  initial: number;
  issued: number;
  remaining: number;
  /** Сколько единиц этой позиции не хватило участникам. */
  short: number;
}

export interface AllocationResult {
  assignments: Assignment[];
  shortages: Shortage[];
  remaining: StockItem[];
  conflicts: Conflict[];
  positions: PositionSummary[];
}

export const key = (sku: string, size: string) => `${sku}|${size}`;

export function allocate(participants: Participant[], stock: StockItem[], overrides: Override[]): AllocationResult {
  const initial = new Map<string, number>();
  const names = new Map<string, string>();
  for (const s of stock) {
    initial.set(key(s.sku, s.size), (initial.get(key(s.sku, s.size)) ?? 0) + s.qty);
    if (s.name) names.set(s.sku, s.name);
  }
  const remaining = new Map(initial);
  const assignments: Assignment[] = [];
  const shortages: Shortage[] = [];
  const conflicts: Conflict[] = [];
  const covered = new Set<string>();
  const byId = new Map(participants.map((p) => [p.id, p]));

  const ordered = [...overrides].sort((a, b) => a.confirmedAt - b.confirmedAt || a.id.localeCompare(b.id));
  for (const o of ordered) {
    const p = byId.get(o.participantId);
    const base = { overrideId: o.id, participantId: o.participantId, sku: o.sku, size: o.size };
    if (!p) {
      conflicts.push({ ...base, reason: 'unknown-participant', message: `Участника ${o.participantId} нет в текущем списке` });
      continue;
    }
    const need = p.needs.find((n) => n.sku === o.sku);
    if (!need) {
      conflicts.push({ ...base, reason: 'not-in-kit', message: `${p.name}: позиции ${o.sku} нет в его комплекте` });
      continue;
    }
    const pk = `${p.id}|${o.sku}`;
    if (covered.has(pk)) {
      conflicts.push({ ...base, reason: 'duplicate', message: `${p.name}: для ${o.sku} уже есть подтверждённая замена` });
      continue;
    }
    const k = key(o.sku, o.size);
    const left = remaining.get(k);
    if (left === undefined) {
      conflicts.push({ ...base, reason: 'unknown-position', message: `${p.name}: на складе нет позиции ${o.sku} ${o.size}` });
      continue;
    }
    if (left <= 0) {
      conflicts.push({ ...base, reason: 'no-stock', message: `${p.name}: ${o.sku} ${o.size} закончился, замена не применена` });
      continue;
    }
    remaining.set(k, left - 1);
    covered.add(pk);
    assignments.push({ participantId: p.id, sku: o.sku, size: o.size, requestedSize: need.size, source: 'manual', overrideId: o.id });
  }

  const inOrder = [...participants].sort((a, b) => a.line - b.line);
  const shortBy = new Map<string, number>();
  for (const p of inOrder) {
    for (const need of p.needs) {
      if (covered.has(`${p.id}|${need.sku}`)) continue;
      const k = key(need.sku, need.size);
      const left = remaining.get(k) ?? 0;
      if (left > 0) {
        remaining.set(k, left - 1);
        assignments.push({ participantId: p.id, sku: need.sku, size: need.size, requestedSize: need.size, source: 'auto' });
      } else {
        shortages.push({ participantId: p.id, sku: need.sku, size: need.size });
        shortBy.set(k, (shortBy.get(k) ?? 0) + 1);
      }
    }
  }

  const allKeys = new Set([...initial.keys(), ...shortBy.keys()]);
  const positions: PositionSummary[] = [...allKeys]
    .map((k) => {
      const [sku, size] = k.split('|');
      const init = initial.get(k) ?? 0;
      const rem = remaining.get(k) ?? 0;
      return { sku, size, initial: init, issued: init - rem, remaining: rem, short: shortBy.get(k) ?? 0 };
    })
    .sort((a, b) => a.sku.localeCompare(b.sku) || compareSizes(a.size, b.size));

  return {
    assignments,
    shortages,
    remaining: positions.filter((p) => initial.has(key(p.sku, p.size))).map((p) => ({ sku: p.sku, size: p.size, qty: p.remaining, name: names.get(p.sku) ?? '' })),
    conflicts,
    positions,
  };
}

/** Проверка инварианта: по каждой позиции выдано + остаток = исходное количество, выдано не больше исходного. */
export function checkBalance(stock: StockItem[], result: AllocationResult): string[] {
  const problems: string[] = [];
  const issued = new Map<string, number>();
  for (const a of result.assignments) issued.set(key(a.sku, a.size), (issued.get(key(a.sku, a.size)) ?? 0) + 1);
  const rem = new Map(result.remaining.map((r) => [key(r.sku, r.size), r.qty]));
  for (const s of stock) {
    const k = key(s.sku, s.size);
    const i = issued.get(k) ?? 0;
    const r = rem.get(k) ?? 0;
    if (i + r !== s.qty) problems.push(`${k}: выдано ${i} + остаток ${r} ≠ ${s.qty}`);
    if (r < 0) problems.push(`${k}: отрицательный остаток`);
  }
  for (const k of issued.keys()) if (!stock.some((s) => key(s.sku, s.size) === k)) problems.push(`${k}: выдано то, чего нет на складе`);
  return problems;
}
