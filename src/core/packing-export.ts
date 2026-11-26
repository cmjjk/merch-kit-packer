/**
 * Упаковочные листы и выгрузки CSV. Строятся из одного и того же результата распределения,
 * поэтому печатный лист, таблица выдачи и CSV не расходятся.
 */
import type { AllocationResult } from './allocator';
import { compareSizes, type Participant, type StockItem } from './csv-import';
import { toCsv } from './csv';

export interface SheetLine {
  sku: string;
  name: string;
  size: string;
  requestedSize: string;
  status: 'issued' | 'short';
  manual: boolean;
}

export interface PackingSheet {
  participant: Participant;
  lines: SheetLine[];
  complete: boolean;
}

export interface Summary {
  participants: number;
  completeKits: number;
  incompleteKits: number;
  issuedUnits: number;
  manualUnits: number;
  shortageUnits: number;
  conflicts: number;
}

export function itemNames(stock: StockItem[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of stock) if (s.name && !m.has(s.sku)) m.set(s.sku, s.name);
  return m;
}

export function buildSheets(participants: Participant[], result: AllocationResult, names: Map<string, string>): PackingSheet[] {
  const byParticipant = new Map<string, SheetLine[]>();
  const push = (pid: string, line: SheetLine) => {
    const list = byParticipant.get(pid);
    if (list) list.push(line);
    else byParticipant.set(pid, [line]);
  };
  for (const a of result.assignments) {
    push(a.participantId, {
      sku: a.sku,
      name: names.get(a.sku) ?? a.sku,
      size: a.size,
      requestedSize: a.requestedSize,
      status: 'issued',
      manual: a.source === 'manual',
    });
  }
  for (const s of result.shortages) {
    push(s.participantId, { sku: s.sku, name: names.get(s.sku) ?? s.sku, size: s.size, requestedSize: s.size, status: 'short', manual: false });
  }
  return [...participants]
    .sort((a, b) => a.line - b.line)
    .map((p) => {
      const order = new Map(p.needs.map((n, i) => [n.sku, i]));
      const lines = (byParticipant.get(p.id) ?? []).sort((a, b) => (order.get(a.sku) ?? 0) - (order.get(b.sku) ?? 0));
      return { participant: p, lines, complete: lines.every((l) => l.status === 'issued') };
    });
}

export function summarize(sheets: PackingSheet[], result: AllocationResult): Summary {
  const complete = sheets.filter((s) => s.complete).length;
  return {
    participants: sheets.length,
    completeKits: complete,
    incompleteKits: sheets.length - complete,
    issuedUnits: result.assignments.length,
    manualUnits: result.assignments.filter((a) => a.source === 'manual').length,
    shortageUnits: result.shortages.length,
    conflicts: result.conflicts.length,
  };
}

export type Delimiter = ',' | ';';

export function assignmentsCsv(sheets: PackingSheet[], delimiter: Delimiter = ','): string {
  const rows: Array<Array<string | number>> = [];
  for (const s of sheets) {
    for (const l of s.lines) {
      rows.push([
        s.participant.id,
        s.participant.name,
        s.participant.team,
        l.sku,
        l.name,
        l.requestedSize,
        l.status === 'issued' ? l.size : '',
        l.status === 'issued' ? (l.manual ? 'выдано, ручная замена' : 'выдано') : 'дефицит',
      ]);
    }
  }
  return toCsv(['participant_id', 'name', 'team', 'sku', 'item', 'requested_size', 'issued_size', 'status'], rows, delimiter);
}

export function shortagesCsv(participants: Participant[], result: AllocationResult, names: Map<string, string>, delimiter: Delimiter = ','): string {
  const byId = new Map(participants.map((p) => [p.id, p]));
  const rows = result.shortages.map((s) => [s.participantId, byId.get(s.participantId)?.name ?? '', s.sku, names.get(s.sku) ?? s.sku, s.size, 1]);
  return toCsv(['participant_id', 'name', 'sku', 'item', 'size', 'missing_qty'], rows, delimiter);
}

export function remainingCsv(result: AllocationResult, delimiter: Delimiter = ','): string {
  const rows = [...result.positions]
    .sort((a, b) => a.sku.localeCompare(b.sku) || compareSizes(a.size, b.size))
    .map((p) => [p.sku, p.size, p.initial, p.issued, p.remaining, p.short]);
  return toCsv(['sku', 'size', 'initial_qty', 'issued_qty', 'remaining_qty', 'shortage_qty'], rows, delimiter);
}

/** Остатки в формате импорта (sku,size,qty,name) — чтобы продолжить с того, что осталось. */
export function stockCsv(items: StockItem[], delimiter: Delimiter = ','): string {
  return toCsv(['sku', 'size', 'qty', 'name'], items.map((i) => [i.sku, i.size, i.qty, i.name]), delimiter);
}
