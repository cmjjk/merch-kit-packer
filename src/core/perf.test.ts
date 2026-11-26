import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { allocate, checkBalance } from './allocator';
import { parseParticipants, parseStock } from './csv-import';
import { buildSheets, itemNames, summarize } from './packing-export';

const script = fileURLToPath(new URL('../../scripts/make-synthetic.mjs', import.meta.url));
const gen = (n: number, kind: string) => execFileSync(process.execPath, [script, String(n), kind], { encoding: 'utf8' });

function time<T>(fn: () => T, repeats = 5): { ms: number; value: T } {
  let value = fn();
  const runs: number[] = [];
  for (let i = 0; i < repeats; i += 1) {
    const t0 = performance.now();
    value = fn();
    runs.push(performance.now() - t0);
  }
  runs.sort((a, b) => a - b);
  return { ms: Math.round(runs[Math.floor(runs.length / 2)] * 100) / 100, value };
}

describe('замер ядра на синтетических данных', () => {
  it('1 000 и 10 000 строк: импорт, распределение, листы', () => {
    const out: Record<string, unknown> = {};
    for (const n of [1000, 10000]) {
      const pText = gen(n, 'participants');
      const sText = gen(n, 'stock');
      const p = time(() => parseParticipants(pText));
      const s = time(() => parseStock(sText));
      expect(p.value.errors).toEqual([]);
      expect(p.value.participants).toHaveLength(n);
      const a = time(() => allocate(p.value.participants, s.value.items, []));
      expect(checkBalance(s.value.items, a.value)).toEqual([]);
      const sheets = time(() => buildSheets(p.value.participants, a.value, itemNames(s.value.items)));
      out[n] = {
        parseMs: p.ms,
        allocateMs: a.ms,
        sheetsMs: sheets.ms,
        shortages: a.value.shortages.length,
        complete: summarize(sheets.value, a.value).completeKits,
      };
      // Ориентир: даже 10 000 строк укладываются в доли секунды.
      expect(p.ms + a.ms + sheets.ms).toBeLessThan(n === 1000 ? 100 : 1000);
    }
    console.log(`PERF202-CORE ${JSON.stringify(out)}`);
  });
});
