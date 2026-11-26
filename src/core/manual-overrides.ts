/**
 * Ручные замены размера. Замена действует только после подтверждения и списывается раньше автоматического
 * распределения, поэтому может забрать единицу у участника ниже по списку. Перед подтверждением показываем последствия.
 */
import { allocate, type AllocationResult, type Override } from './allocator';
import type { Participant, StockItem } from './csv-import';

export interface OverridePreview {
  /** Хватает ли остатка на замену с учётом подтверждённых замен. */
  feasible: boolean;
  /** Участники, у которых из-за замены появится новый дефицит. */
  newShortages: Array<{ participantId: string; name: string; sku: string; size: string }>;
  /** Освободится ли текущая единица участника (была выдана автоматически). */
  freesSize: string | null;
  replacesOverride: Override | null;
  after: AllocationResult;
}

export function upsertOverride(list: Override[], next: Override): { list: Override[]; replaced: Override | null } {
  const idx = list.findIndex((o) => o.participantId === next.participantId && o.sku === next.sku);
  if (idx === -1) return { list: [...list, next], replaced: null };
  const replaced = list[idx];
  return { list: list.map((o, i) => (i === idx ? next : o)), replaced };
}

export function removeOverride(list: Override[], id: string): Override[] {
  return list.filter((o) => o.id !== id);
}

export function previewOverride(
  participants: Participant[],
  stock: StockItem[],
  overrides: Override[],
  current: AllocationResult,
  candidate: Override,
): OverridePreview {
  const { list, replaced } = upsertOverride(overrides, candidate);
  const after = allocate(participants, stock, list);
  const feasible = !after.conflicts.some((c) => c.overrideId === candidate.id);
  const before = new Set(current.shortages.map((s) => `${s.participantId}|${s.sku}`));
  const names = new Map(participants.map((p) => [p.id, p.name]));
  const newShortages = after.shortages
    .filter((s) => !before.has(`${s.participantId}|${s.sku}`) && s.participantId !== candidate.participantId)
    .map((s) => ({ ...s, name: names.get(s.participantId) ?? s.participantId }));
  const own = current.assignments.find((a) => a.participantId === candidate.participantId && a.sku === candidate.sku);
  return { feasible, newShortages, freesSize: own && own.size !== candidate.size ? own.size : null, replacesOverride: replaced, after };
}
