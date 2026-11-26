import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { allocate, type Override } from './core/allocator';
import { parseParticipants, parseStock, validateStockRows, type StockDraftRow } from './core/csv-import';
import { removeOverride, upsertOverride } from './core/manual-overrides';
import { buildSheets, itemNames, summarize } from './core/packing-export';
import {
  emptyProject,
  exportProject,
  importProject,
  normalizeProject,
  openStore,
  type Project,
  type ProjectStore,
  type ProjectSummary,
} from './core/project-store';
import { downloadText, fileSlug, makeId } from './core/util';
import demoParticipants from '../demo/participants-12.csv?raw';
import demoStock from '../demo/stock-10-tshirts.csv?raw';
import { ParticipantsStep } from './ui/ParticipantsStep';
import { StockStep } from './ui/StockStep';
import { ResultStep } from './ui/ResultStep';
import { PrintStep } from './ui/PrintStep';
import { ProjectBar } from './ui/ProjectBar';

export type Step = 'participants' | 'stock' | 'result' | 'print';
const STEPS: Array<{ id: Step; title: string }> = [
  { id: 'participants', title: 'Участники' },
  { id: 'stock', title: 'Остатки' },
  { id: 'result', title: 'Распределение' },
  { id: 'print', title: 'Листы упаковки' },
];
const LAST_KEY = 'mkp.lastProject';
const SAVE_DELAY = 400;

type SaveState = { kind: 'saved' } | { kind: 'pending' } | { kind: 'error'; message: string };

function rememberLast(id: string | null) {
  try {
    if (id) localStorage.setItem(LAST_KEY, id);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    /* не критично */
  }
}

function readLast(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

export function demoProject(now: number): Project {
  const stock = parseStock(demoStock);
  const stockRows: StockDraftRow[] = stock.items.map((s, i) => ({ line: i + 2, sku: s.sku, size: s.size, qty: String(s.qty), name: s.name }));
  return { ...emptyProject(makeId(), 'Демо: хакатон, 12 участников', now), participantsCsv: demoParticipants, stockRows };
}

const BACKUP_KEY = 'mkp.unsaved';
const TAB_ID = makeId();
type SyncMessage = { tab: string; type: 'saved' | 'created' | 'deleted'; id: string; updatedAt?: number };

/** Синхронная резервная копия несохранённой правки при выгрузке страницы (IndexedDB асинхронен и может не успеть). */
function writeBackup(project: Project, base: number | null) {
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify({ project, base }));
  } catch {
    /* переполнение — остаётся попытка записи в IndexedDB */
  }
}

function takeBackup(): { project: Project; base: number | null } | null {
  try {
    const raw = localStorage.getItem(BACKUP_KEY);
    localStorage.removeItem(BACKUP_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as { project?: unknown; base?: unknown };
    const project = normalizeProject(data.project);
    return project ? { project, base: typeof data.base === 'number' ? data.base : null } : null;
  } catch {
    return null;
  }
}

function clearBackup() {
  try {
    localStorage.removeItem(BACKUP_KEY);
  } catch {
    /* не критично */
  }
}

export function App() {
  const [store, setStore] = useState<ProjectStore | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [step, setStep] = useState<Step>('participants');
  const [save, setSave] = useState<SaveState>({ kind: 'saved' });
  const [announcement, setAnnouncement] = useState('');
  const [loading, setLoading] = useState(true);
  const [conflict, setConflict] = useState<Project | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pendingRef = useRef<Project | null>(null);
  /** Версия (updatedAt) в базе, от которой идут текущие правки. */
  const baseRef = useRef<number | null>(null);
  const projectRef = useRef<Project | null>(null);
  projectRef.current = project;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const channelRef = useRef<BroadcastChannel | null>(null);
  const mainHeadingRef = useRef<HTMLHeadingElement>(null);

  const announce = useCallback((text: string) => {
    setAnnouncement('');
    window.setTimeout(() => setAnnouncement(text), 30);
  }, []);

  const post = useCallback((m: Omit<SyncMessage, 'tab'>) => {
    try {
      channelRef.current?.postMessage({ ...m, tab: TAB_ID });
    } catch {
      /* канал закрыт */
    }
  }, []);

  const refreshList = useCallback(async (s: ProjectStore) => setProjects(await s.list()), []);

  const show = useCallback((p: Project | null) => {
    setProject(p);
    baseRef.current = p?.updatedAt ?? null;
    pendingRef.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const s = await openStore();
      if (cancelled) return;
      setStore(s);
      let list = await s.list();
      const last = readLast();
      let target = list.find((p) => p.id === last) ?? list[0];
      // Несохранённая правка с прошлого закрытия вкладки.
      const backup = takeBackup();
      if (backup) {
        const db = await s.get(backup.project.id);
        if (db && db.updatedAt === backup.base) {
          await s.put(backup.project);
          list = await s.list();
          target = list.find((p) => p.id === backup.project.id) ?? target;
          setNotice('Восстановлены изменения, которые не успели сохраниться при закрытии страницы.');
        } else if (db) {
          setNotice('Несохранённые изменения с прошлого закрытия не применены: проект уже изменили в другой вкладке.');
        }
      }
      setProjects(list);
      if (target) show(await s.get(target.id));
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [show]);

  const doFlush = useCallback(async () => {
    const p = pendingRef.current;
    if (!p || !store) return;
    pendingRef.current = null;
    try {
      const base = baseRef.current;
      const r = base === null ? (await store.put(p), { ok: true as const }) : await store.putIfVersion(p, base);
      if (r.ok) {
        baseRef.current = p.updatedAt;
        if (!pendingRef.current) {
          setSave({ kind: 'saved' });
          clearBackup();
        }
        post({ type: 'saved', id: p.id, updatedAt: p.updatedAt });
        await refreshList(store);
      } else {
        pendingRef.current = pendingRef.current ?? p;
        setConflict(r.current);
        setSave({ kind: 'error', message: 'проект изменён в другой вкладке' });
      }
    } catch (e) {
      pendingRef.current = pendingRef.current ?? p;
      setSave({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [store, refreshList, post]);

  /** Записи идут строго по очереди: иначе вторая запись сравнивала бы версию до окончания первой. */
  const flush = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    chainRef.current = chainRef.current.then(doFlush, doFlush);
    return chainRef.current;
  }, [doFlush]);

  // Перед выгрузкой: синхронная копия в localStorage и попытка записи.
  useEffect(() => {
    const onHide = () => {
      if (!pendingRef.current) return;
      writeBackup(pendingRef.current, baseRef.current);
      void flush();
    };
    const onVisibility = () => document.visibilityState === 'hidden' && onHide();
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flush]);

  // Другие вкладки: список проектов, обновление открытого проекта, конфликт.
  useEffect(() => {
    if (!store || typeof BroadcastChannel === 'undefined') return undefined;
    const ch = new BroadcastChannel('merch-kit-packer');
    channelRef.current = ch;
    ch.onmessage = async (e: MessageEvent<SyncMessage>) => {
      const m = e.data;
      if (!m || m.tab === TAB_ID) return;
      await refreshList(store);
      const cur = projectRef.current;
      if (!cur || cur.id !== m.id) return;
      if (m.type === 'deleted') {
        const list = await store.list();
        show(list[0] ? await store.get(list[0].id) : null);
        setNotice(`Проект «${cur.name}» удалён в другой вкладке.`);
        return;
      }
      if (m.type === 'saved' && m.updatedAt !== baseRef.current) {
        const theirs = await store.get(m.id);
        if (!theirs) return;
        if (pendingRef.current) {
          setConflict(theirs);
        } else {
          show(theirs);
          announce('Проект обновлён: изменения из другой вкладки');
        }
      }
    };
    return () => {
      ch.close();
      channelRef.current = null;
    };
  }, [store, refreshList, show, announce]);

  const update = useCallback(
    (patch: Partial<Project>) => {
      setProject((cur) => {
        if (!cur) return cur;
        const next = { ...cur, ...patch, updatedAt: Math.max(Date.now(), cur.updatedAt + 1) };
        pendingRef.current = next;
        return next;
      });
      setSave({ kind: 'pending' });
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void flush(), SAVE_DELAY);
    },
    [flush],
  );

  const resolveConflict = async (keep: 'theirs' | 'mine') => {
    const theirs = conflict;
    if (!theirs) return;
    setConflict(null);
    if (keep === 'theirs') {
      if (timerRef.current) clearTimeout(timerRef.current);
      show(theirs);
      clearBackup();
      setSave({ kind: 'saved' });
      announce('Загружена версия из другой вкладки');
    } else {
      baseRef.current = theirs.updatedAt;
      const mine = projectRef.current;
      if (mine) pendingRef.current = { ...mine, updatedAt: Math.max(Date.now(), theirs.updatedAt + 1) };
      await flush();
      announce('Ваша версия сохранена поверх');
    }
  };

  const openProject = useCallback(
    async (id: string) => {
      if (!store) return;
      await flush();
      const p = await store.get(id);
      show(p);
      rememberLast(p?.id ?? null);
      setStep('participants');
      if (p) announce(`Открыт проект «${p.name}»`);
    },
    [store, flush, announce, show],
  );

  const addProject = useCallback(
    async (p: Project, message: string) => {
      if (!store) return;
      await flush();
      try {
        await store.put(p);
      } catch (e) {
        setSave({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
        return;
      }
      show(p);
      rememberLast(p.id);
      post({ type: 'created', id: p.id });
      await refreshList(store);
      setStep('participants');
      announce(message);
      mainHeadingRef.current?.focus();
    },
    [store, flush, refreshList, announce, show, post],
  );

  const createEmpty = () => void addProject(emptyProject(makeId(), `Проект ${new Date().toLocaleDateString('ru-RU')}`, Date.now()), 'Создан пустой проект');
  const createDemo = () => void addProject(demoProject(Date.now()), 'Загружен демо-проект: 12 участников, 10 футболок');

  const deleteProject = async () => {
    if (!store || !project) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    pendingRef.current = null;
    clearBackup();
    await store.remove(project.id);
    post({ type: 'deleted', id: project.id });
    const list = await store.list();
    setProjects(list);
    const next = list[0] ? await store.get(list[0].id) : null;
    show(next);
    rememberLast(next?.id ?? null);
    setSave({ kind: 'saved' });
    announce(`Проект «${project.name}» удалён`);
  };

  const importJson = async (text: string): Promise<string | null> => {
    const r = importProject(text, makeId(), Date.now());
    if (!r.ok) return r.error;
    const taken = new Set(projects.map((p) => p.name));
    const name = taken.has(r.project.name) ? `${r.project.name} (импорт)` : r.project.name;
    await addProject({ ...r.project, name }, `Проект «${name}» импортирован`);
    return null;
  };

  // Производные данные: разбор CSV и расчёт. Текст CSV откладываем, чтобы ввод не тормозил на больших файлах.
  const csvText = useDeferredValue(project?.participantsCsv ?? '');
  const parsed = useMemo(() => parseParticipants(csvText), [csvText]);
  const stockCheck = useMemo(() => validateStockRows(project?.stockRows ?? []), [project?.stockRows]);
  const overrides = useMemo(() => project?.overrides ?? [], [project?.overrides]);
  const blockers = useMemo(() => {
    const b: Array<{ step: Step; text: string }> = [];
    if (!project) return b;
    if (project.participantsCsv.trim() === '') b.push({ step: 'participants', text: 'Загрузите CSV участников' });
    else if (parsed.fileErrors.length > 0) b.push({ step: 'participants', text: parsed.fileErrors.join('. ') });
    else if (parsed.errors.length > 0) b.push({ step: 'participants', text: `Исправьте ошибки в CSV участников: ${new Set(parsed.errors.map((e) => e.line)).size} стр.` });
    if (project.stockRows.length === 0) b.push({ step: 'stock', text: 'Добавьте остатки' });
    else if (stockCheck.errors.length > 0) b.push({ step: 'stock', text: `Исправьте ошибки в остатках: ${new Set(stockCheck.errors.map((e) => e.line)).size} стр.` });
    return b;
  }, [project, parsed, stockCheck]);

  const result = useMemo(
    () => (blockers.length === 0 && project ? allocate(parsed.participants, stockCheck.items, overrides) : null),
    [blockers, project, parsed, stockCheck, overrides],
  );
  const names = useMemo(() => itemNames(stockCheck.items), [stockCheck.items]);
  const sheets = useMemo(() => (result ? buildSheets(parsed.participants, result, names) : []), [result, parsed, names]);
  const summary = useMemo(() => (result ? summarize(sheets, result) : null), [result, sheets]);

  const confirmOverride = (o: Override) => {
    if (!project) return;
    const { list, replaced } = upsertOverride(project.overrides, o);
    update({ overrides: list });
    announce(replaced ? 'Ручная замена обновлена, распределение пересчитано' : 'Ручная замена подтверждена, распределение пересчитано');
  };
  const cancelOverride = (id: string) => {
    if (!project) return;
    update({ overrides: removeOverride(project.overrides, id) });
    announce('Ручная замена отменена, распределение пересчитано');
  };

  const goto = (s: Step) => {
    setStep(s);
    requestAnimationFrame(() => mainHeadingRef.current?.focus());
  };

  const saveLabel =
    save.kind === 'saved' ? (store?.persistent ? 'Сохранено в браузере' : 'Не сохраняется: хранилище недоступно') : save.kind === 'pending' ? 'Сохранение…' : `Ошибка сохранения: ${save.message}`;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            ▣
          </span>
          <div>
            <p className="brand__name">Комплектовщик мерча</p>
            <p className="brand__sub">CSV участников + остатки → комплекты, дефицит и упаковочные листы</p>
          </div>
        </div>
        <ProjectBar
          projects={projects}
          project={project}
          onOpen={(id) => void openProject(id)}
          onCreate={createEmpty}
          onDemo={createDemo}
          onRename={(name) => update({ name })}
          onExport={() => project && downloadText(`${fileSlug(project.name)}.merch.json`, exportProject(project), 'application/json')}
          onImport={importJson}
          onDelete={() => void deleteProject()}
        />
        <p className={`save save--${save.kind}`} role="status" data-testid="save-state">
          {saveLabel}
        </p>
      </header>

      {conflict && (
        <div className="banner banner--warn" role="alert" data-testid="conflict-banner">
          <strong>Проект изменён в другой вкладке.</strong> Ваши несохранённые правки расходятся с той версией.{' '}
          <span className="banner__actions">
            <button type="button" className="btn btn--sm" onClick={() => void resolveConflict('theirs')}>
              Загрузить версию из другой вкладки
            </button>
            <button type="button" className="btn btn--sm btn--danger" onClick={() => void resolveConflict('mine')}>
              Сохранить мою поверх
            </button>
          </span>
        </div>
      )}
      {notice && (
        <p className="banner banner--info" role="status">
          {notice}{' '}
          <button type="button" className="btn btn--sm btn--ghost" onClick={() => setNotice(null)}>
            Скрыть
          </button>
        </p>
      )}
      {store && !store.persistent && (
        <p className="banner banner--warn">IndexedDB недоступен: проекты живут только до закрытия вкладки. Сохраните проект в JSON.</p>
      )}

      {loading ? (
        <p className="loading">Загрузка…</p>
      ) : !project ? (
        <section className="welcome card">
          <h1 ref={mainHeadingRef} tabIndex={-1}>
            С чего начать
          </h1>
          <p>Комплектовщик распределяет мерч по участникам: берёт CSV со списком участников и размерами, остатки склада и собирает комплекты в порядке строк CSV. Нехватка закрепляется за конкретными участниками.</p>
          <div className="welcome__actions">
            <button type="button" className="btn btn--primary" onClick={createDemo}>
              Открыть демо: 12 участников, 10 футболок
            </button>
            <button type="button" className="btn" onClick={createEmpty}>
              Создать пустой проект
            </button>
          </div>
          <p className="hint">Данные хранятся только в этом браузере (IndexedDB). Сервер не нужен.</p>
        </section>
      ) : (
        <>
          <nav className="steps" aria-label="Шаги">
            <ol>
              {STEPS.map((s, i) => {
                const blocked = s.id === 'result' || s.id === 'print' ? blockers.length > 0 : false;
                const badge =
                  s.id === 'participants'
                    ? parsed.errors.length + parsed.fileErrors.length > 0
                      ? '!'
                      : parsed.participants.length || ''
                    : s.id === 'stock'
                      ? stockCheck.errors.length > 0
                        ? '!'
                        : stockCheck.items.length || ''
                      : s.id === 'result' && summary
                        ? summary.shortageUnits > 0
                          ? `−${summary.shortageUnits}`
                          : '✓'
                        : '';
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      className={`step ${step === s.id ? 'step--current' : ''} ${blocked ? 'step--blocked' : ''}`}
                      aria-current={step === s.id ? 'step' : undefined}
                      onClick={() => goto(s.id)}
                    >
                      <span className="step__num">{i + 1}</span>
                      <span className="step__title">{s.title}</span>
                      {badge !== '' && <span className={`step__badge ${badge === '!' ? 'step__badge--err' : ''}`}>{badge}</span>}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <main className="main">
            {step === 'participants' && (
              <ParticipantsStep
                headingRef={mainHeadingRef}
                csv={project.participantsCsv}
                parsed={parsed}
                onChange={(participantsCsv) => update({ participantsCsv })}
                onNext={() => goto('stock')}
                announce={announce}
              />
            )}
            {step === 'stock' && (
              <StockStep
                headingRef={mainHeadingRef}
                rows={project.stockRows}
                check={stockCheck}
                skus={parsed.skus}
                onChange={(stockRows) => update({ stockRows })}
                onNext={() => goto('result')}
                announce={announce}
              />
            )}
            {step === 'result' && (
              <ResultStep
                headingRef={mainHeadingRef}
                project={project}
                participants={parsed.participants}
                stock={stockCheck.items}
                result={result}
                sheets={sheets}
                summary={summary}
                blockers={blockers}
                onGoto={goto}
                onConfirmOverride={confirmOverride}
                onCancelOverride={cancelOverride}
                onDelimiter={(delimiter) => update({ delimiter })}
              />
            )}
            {step === 'print' && (
              <PrintStep headingRef={mainHeadingRef} projectName={project.name} sheets={sheets} summary={summary} blockers={blockers} onGoto={goto} />
            )}
          </main>
        </>
      )}

      <footer className="footer">Данные проектов хранятся только в этом браузере. Расчёт и выгрузка выполняются локально, без сервера.</footer>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-testid="announcer">
        {announcement}
      </div>
    </div>
  );
}
