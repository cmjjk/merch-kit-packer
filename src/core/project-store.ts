/**
 * Проекты хранятся в IndexedDB (база merch-kit-packer, хранилище projects).
 * Если IndexedDB недоступен, работает хранилище в памяти и интерфейс предупреждает, что данные не сохранятся.
 */
import type { Override } from './allocator';
import type { StockDraftRow } from './csv-import';

export interface Project {
  version: 1;
  id: string;
  name: string;
  /** Исходный текст CSV участников — источник истины, разбирается при каждом расчёте. */
  participantsCsv: string;
  /** Строки остатков как ввёл пользователь (строками, чтобы сохранять и черновик с ошибками). */
  stockRows: StockDraftRow[];
  overrides: Override[];
  delimiter: ',' | ';';
  createdAt: number;
  updatedAt: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
}

export type PutResult = { ok: true } | { ok: false; current: Project };

export interface ProjectStore {
  readonly persistent: boolean;
  list(): Promise<ProjectSummary[]>;
  get(id: string): Promise<Project | null>;
  put(p: Project): Promise<void>;
  /**
   * Оптимистичная запись: сохраняет, только если в базе та версия (updatedAt), от которой шла правка.
   * Иначе возвращает текущую запись — её изменила другая вкладка. Проверка и запись — в одной транзакции.
   */
  putIfVersion(p: Project, expectedUpdatedAt: number): Promise<PutResult>;
  remove(id: string): Promise<void>;
}

const DB = 'merch-kit-packer';
const STORE = 'projects';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export class IdbProjectStore implements ProjectStore {
  readonly persistent = true;
  private constructor(private readonly db: IDBDatabase) {}

  static open(factory: IDBFactory = indexedDB): Promise<IdbProjectStore> {
    return new Promise((resolve, reject) => {
      let r: IDBOpenDBRequest;
      try {
        r = factory.open(DB, 1);
      } catch (e) {
        reject(e);
        return;
      }
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(new IdbProjectStore(r.result));
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('IndexedDB заблокирован другой вкладкой'));
    });
  }

  async list(): Promise<ProjectSummary[]> {
    const all = await req(this.db.transaction(STORE, 'readonly').objectStore(STORE).getAll());
    return (all as Project[]).map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async get(id: string): Promise<Project | null> {
    const p = await req(this.db.transaction(STORE, 'readonly').objectStore(STORE).get(id));
    return p ? normalizeProject(p) : null;
  }

  put(p: Project): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(p);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Запись прервана'));
    });
  }

  putIfVersion(p: Project, expectedUpdatedAt: number): Promise<PutResult> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      let result: PutResult = { ok: true };
      const getReq = store.get(p.id);
      getReq.onsuccess = () => {
        const cur = getReq.result ? normalizeProject(getReq.result) : null;
        if (cur && cur.updatedAt !== expectedUpdatedAt) {
          result = { ok: false, current: cur };
          return;
        }
        store.put(p);
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Запись прервана'));
    });
  }

  remove(id: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export class MemoryProjectStore implements ProjectStore {
  readonly persistent = false;
  private readonly map = new Map<string, Project>();
  async list() {
    return [...this.map.values()].map((p) => ({ id: p.id, name: p.name, updatedAt: p.updatedAt })).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async get(id: string) {
    const p = this.map.get(id);
    return p ? structuredClone(p) : null;
  }
  async put(p: Project) {
    this.map.set(p.id, structuredClone(p));
  }
  async putIfVersion(p: Project, expectedUpdatedAt: number): Promise<PutResult> {
    const cur = this.map.get(p.id);
    if (cur && cur.updatedAt !== expectedUpdatedAt) return { ok: false, current: structuredClone(cur) };
    this.map.set(p.id, structuredClone(p));
    return { ok: true };
  }
  async remove(id: string) {
    this.map.delete(id);
  }
}

export async function openStore(): Promise<ProjectStore> {
  try {
    if (typeof indexedDB === 'undefined') throw new Error('нет IndexedDB');
    return await IdbProjectStore.open();
  } catch {
    return new MemoryProjectStore();
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Приводит запись к актуальной форме и отбрасывает некорректные поля. null — запись непригодна. */
export function normalizeProject(raw: unknown): Project | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string') return null;
  const rows = Array.isArray(raw.stockRows) ? raw.stockRows : [];
  const stockRows: StockDraftRow[] = rows
    .filter(isObj)
    .map((r, i) => ({
      line: typeof r.line === 'number' ? r.line : i + 2,
      sku: String(r.sku ?? ''),
      size: String(r.size ?? ''),
      qty: String(r.qty ?? ''),
      name: String(r.name ?? ''),
    }));
  const overrides: Override[] = (Array.isArray(raw.overrides) ? raw.overrides : [])
    .filter(isObj)
    .filter((o) => typeof o.id === 'string' && typeof o.participantId === 'string' && typeof o.sku === 'string' && typeof o.size === 'string')
    .map((o) => ({
      id: o.id as string,
      participantId: o.participantId as string,
      sku: o.sku as string,
      size: o.size as string,
      confirmedAt: typeof o.confirmedAt === 'number' ? o.confirmedAt : 0,
    }));
  return {
    version: 1,
    id: raw.id,
    name: raw.name.slice(0, 80) || 'Без названия',
    participantsCsv: typeof raw.participantsCsv === 'string' ? raw.participantsCsv : '',
    stockRows,
    overrides,
    delimiter: raw.delimiter === ';' ? ';' : ',',
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export const EXPORT_FORMAT = 'merch-kit-packer/project';

export function exportProject(p: Project): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: 1, exportedAt: new Date().toISOString(), project: p }, null, 2);
}

export type ImportResult = { ok: true; project: Project } | { ok: false; error: string };

export function importProject(text: string, newId: string, now: number): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Файл не похож на JSON' };
  }
  if (!isObj(data) || data.format !== EXPORT_FORMAT) return { ok: false, error: 'Это не файл проекта комплектовщика' };
  if (data.version !== 1) return { ok: false, error: `Неизвестная версия файла: ${String(data.version)}` };
  const p = normalizeProject(data.project);
  if (!p) return { ok: false, error: 'Файл проекта повреждён' };
  return { ok: true, project: { ...p, id: newId, createdAt: now, updatedAt: now } };
}

export function emptyProject(id: string, name: string, now: number): Project {
  return { version: 1, id, name, participantsCsv: '', stockRows: [], overrides: [], delimiter: ',', createdAt: now, updatedAt: now };
}
