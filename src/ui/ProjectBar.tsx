import { useRef, useState } from 'react';
import type { Project, ProjectSummary } from '../core/project-store';

interface Props {
  projects: ProjectSummary[];
  project: Project | null;
  onOpen: (id: string) => void;
  onCreate: () => void;
  onDemo: () => void;
  onRename: (name: string) => void;
  onExport: () => void;
  onImport: (text: string) => Promise<string | null>;
  onDelete: () => void;
}

export function ProjectBar({ projects, project, onOpen, onCreate, onDemo, onRename, onExport, onImport, onDelete }: Props) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const startRename = () => {
    setName(project?.name ?? '');
    setRenaming(true);
  };
  const commitRename = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean) onRename(clean.slice(0, 80));
    setRenaming(false);
  };

  return (
    <div className="projectbar">
      {project && !renaming && (
        <div className="field field--inline">
          <label htmlFor="project-select">Проект</label>
          <select id="project-select" value={project.id} onChange={(e) => onOpen(e.target.value)}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {renaming && (
        <form className="rename" onSubmit={commitRename}>
          <label htmlFor="project-name" className="sr-only">
            Название проекта
          </label>
          <input id="project-name" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)} />
          <button type="submit" className="btn btn--sm btn--primary">
            Сохранить
          </button>
          <button type="button" className="btn btn--sm" onClick={() => setRenaming(false)}>
            Отмена
          </button>
        </form>
      )}
      <div className="projectbar__actions">
        <button type="button" className="btn btn--sm" onClick={onCreate}>
          Новый
        </button>
        <button type="button" className="btn btn--sm" onClick={onDemo}>
          Демо
        </button>
        {project && !renaming && (
          <button type="button" className="btn btn--sm" onClick={startRename}>
            Переименовать
          </button>
        )}
        {project && (
          <button type="button" className="btn btn--sm" onClick={onExport}>
            Сохранить JSON
          </button>
        )}
        <button type="button" className="btn btn--sm" onClick={() => fileRef.current?.click()}>
          Открыть JSON
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          tabIndex={-1}
          aria-label="Файл проекта JSON"
          data-testid="project-file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setImportError(await onImport(await f.text()));
          }}
        />
        {project &&
          (confirmDelete ? (
            <span className="inline-confirm" role="group" aria-label="Подтверждение удаления проекта">
              <span>Удалить «{project.name}»?</span>
              <button
                type="button"
                className="btn btn--sm btn--danger"
                autoFocus
                onClick={() => {
                  setConfirmDelete(false);
                  onDelete();
                }}
              >
                Удалить
              </button>
              <button type="button" className="btn btn--sm" onClick={() => setConfirmDelete(false)}>
                Отмена
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn--sm btn--ghost" onClick={() => setConfirmDelete(true)}>
              Удалить проект
            </button>
          ))}
      </div>
      {importError && (
        <p className="error" role="alert">
          {importError}
        </p>
      )}
    </div>
  );
}
