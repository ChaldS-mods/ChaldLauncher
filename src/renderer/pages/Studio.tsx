import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  STUDIO_TEMPLATES,
  studioBuildFiles,
  studioCheck,
  studioFilesFromTemplate,
  studioTemplate,
  type StudioBuildMode,
  type StudioProject,
  type StudioTemplateId,
} from '../../shared/studio';
import { call, errMsg } from '../api';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { ConfirmModal, Empty, Field, Modal, Select } from '../components/ui';
import { useI18n } from '../i18n';
import { reloadPlugins, validatePluginSource } from '../plugins';
import { useStore } from '../store';

const STORAGE_KEY = 'chald-studio-projects-v1';
const OUTPUT_KEY = 'chald-studio-output-v1';

function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function isProject(value: unknown): value is StudioProject {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<StudioProject>;
  return typeof p.id === 'string' && typeof p.name === 'string'
    && typeof p.files === 'object' && p.files !== null
    && Object.values(p.files).every((v) => typeof v === 'string')
    && typeof p.template === 'string';
}

function loadProjects(): StudioProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isProject) : [];
  } catch {
    return [];
  }
}

function seedProject(): StudioProject {
  const now = Date.now();
  return {
    id: newId(),
    name: 'Мой первый мод',
    template: 'fabric',
    createdAt: now,
    updatedAt: now,
    files: studioFilesFromTemplate('fabric', 'Мой первый мод'),
  };
}

function downloadText(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  try {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    /* WebView may block downloads; the editor still keeps the data. */
  }
}

function CodeEditor({
  path,
  value,
  onChange,
  onSave,
}: {
  path: string;
  value: string;
  onChange: (next: string) => void;
  onSave: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => value.split('\n').length, [value]);

  const replaceSelection = (text: string) => {
    const el = ref.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    onChange(value.slice(0, start) + text + value.slice(end));
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + text.length;
      el.focus();
    });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onSave();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      replaceSelection('    ');
      return;
    }
    if (e.key === 'Enter') {
      const el = ref.current;
      if (!el) return;
      const before = value.slice(0, el.selectionStart);
      const line = before.slice(before.lastIndexOf('\n') + 1);
      const indent = line.match(/^\s*/)?.[0] ?? '';
      if (indent) {
        e.preventDefault();
        replaceSelection('\n' + indent);
      }
    }
  };

  return (
    <div className="studio-editor">
      <div className="studio-editor__gutter" ref={gutter} aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}
      </div>
      <textarea
        ref={ref}
        className="studio-editor__area mono"
        value={value}
        spellCheck={false}
        aria-label={path}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onScroll={() => {
          if (gutter.current && ref.current) gutter.current.scrollTop = ref.current.scrollTop;
        }}
      />
    </div>
  );
}

export function StudioPage() {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);

  const [projects, setProjects] = useState<StudioProject[]>(() => {
    const loaded = loadProjects();
    return loaded.length ? loaded : [seedProject()];
  });
  const [activeId, setActiveId] = useState<string>(() => projects[0]?.id ?? '');
  const [openFiles, setOpenFiles] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string>('');
  const [dirty, setDirty] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [building, setBuilding] = useState(false);
  const [preview, setPreview] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [template, setTemplate] = useState<StudioTemplateId>('fabric');
  const [fileName, setFileName] = useState('');
  const [output, setOutput] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(OUTPUT_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const importRef = useRef<HTMLInputElement>(null);

  const project = projects.find((p) => p.id === activeId) ?? projects[0] ?? null;
  const filePaths = useMemo(() => (project ? Object.keys(project.files).sort() : []), [project]);
  const isMarkdown = activeFile.toLowerCase().endsWith('.md');

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  }, [projects]);

  /** Persist immediately and refresh running launcher plugins from the saved sources. */
  const persist = (next: StudioProject[]) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    reloadPlugins();
  };

  useEffect(() => {
    localStorage.setItem(OUTPUT_KEY, JSON.stringify(output));
  }, [output]);

  useEffect(() => {
    if (!project) return;
    const first = Object.keys(project.files).sort()[0] ?? '';
    if (!openFiles.some((f) => f in project.files)) {
      setOpenFiles(first ? [first] : []);
      setActiveFile(first);
    } else if (!(activeFile in project.files)) {
      setActiveFile(openFiles.find((f) => f in project.files) ?? '');
    }
  }, [project, openFiles, activeFile]);

  const updateProject = (next: StudioProject) => {
    setProjects((prev) => prev.map((p) => (p.id === next.id ? next : p)));
    setDirty(true);
  };

  const changeFile = (next: string) => {
    if (!project || !activeFile) return;
    updateProject({
      ...project,
      files: { ...project.files, [activeFile]: next },
      updatedAt: Date.now(),
    });
  };

  const openFile = (path: string) => {
    if (!(path in (project?.files ?? {}))) return;
    setActiveFile(path);
    setOpenFiles((prev) => (prev.includes(path) ? prev : [...prev, path]));
  };

  const closeFile = (path: string) => {
    setOpenFiles((prev) => {
      const next = prev.filter((p) => p !== path);
      if (path === activeFile) setActiveFile(next[next.length - 1] ?? '');
      return next;
    });
  };

  const createProject = () => {
    const name = projectName.trim();
    if (!name) {
      toast('error', t('studio.nameRequired'));
      return;
    }
    const now = Date.now();
    const created: StudioProject = {
      id: newId(),
      name,
      template,
      createdAt: now,
      updatedAt: now,
      files: studioFilesFromTemplate(template, name),
    };
    const next = [created, ...projects];
    setProjects(next);
    persist(next);
    setActiveId(created.id);
    setOpenFiles(Object.keys(created.files).sort().slice(0, 1));
    setActiveFile(Object.keys(created.files).sort()[0] ?? '');
    setProjectName('');
    setNewProjectOpen(false);
    setOutput([t('studio.checkOk')]);
    toast('ok', t('studio.created'));
  };

  const createFile = () => {
    const path = fileName.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!project || !path) return;
    if (path in project.files) {
      toast('error', t('studio.fileExists'));
      return;
    }
    updateProject({
      ...project,
      files: { ...project.files, [path]: '' },
      updatedAt: Date.now(),
    });
    setOpenFiles((prev) => [...prev, path]);
    setActiveFile(path);
    setFileName('');
    setNewFileOpen(false);
  };

  const deleteFile = () => {
    if (!project || !activeFile) return;
    const files = { ...project.files };
    delete files[activeFile];
    const remaining = Object.keys(files).sort();
    updateProject({ ...project, files, updatedAt: Date.now() });
    setOpenFiles(remaining.slice(0, 3));
    setActiveFile(remaining[0] ?? '');
    setOutput([]);
  };

  const deleteProject = () => {
    if (!project) return;
    const rest = projects.filter((p) => p.id !== project.id);
    setProjects(rest);
    persist(rest);
    setActiveId(rest[0]?.id ?? '');
    setOpenFiles([]);
    setActiveFile('');
    setConfirmDelete(false);
  };

  const save = () => {
    persist(projects);
    setDirty(false);
    toast('ok', t('studio.saved'));
  };

  const runCheck = () => {
    if (!project) return;
    const issues = studioCheck(project);
    setOutput(issues.length ? issues : [t('studio.checkOk')]);
  };

  const runBuild = async (mode: StudioBuildMode) => {
    if (!project || building) return;
    // Make sure the plugin host sees exactly the sources currently in the editor.
    persist(projects);
    setDirty(false);
    setBuilding(true);
    const lines: string[] = [t('studio.building')];
    if (project.template === 'launcher') lines.push(...validatePluginSource(project.files['index.js'] ?? ''));
    setOutput(lines);
    try {
      const res = await call('studio:build', {
        id: project.id,
        name: project.name,
        template: project.template,
        files: studioBuildFiles(project),
        mode,
      });
      const next = [...lines, ...res.output];
      if (res.artifact) next.push(t('studio.artifact') + ': ' + res.artifact);
      next.push(res.ok ? t('studio.buildOk') : t('studio.buildFail'));
      next.push(t('studio.buildTime', { ms: String(res.durationMs) }));
      setOutput(next);
      toast(res.ok ? 'ok' : 'error', res.ok ? t('studio.buildOk') : t('studio.buildFail'));
    } catch (e) {
      setOutput([...lines, errMsg(e)]);
      toast('error', errMsg(e));
    } finally {
      setBuilding(false);
      reloadPlugins();
    }
  };

  const exportProject = () => {
    if (!project) return;
    downloadText(
      project.name.replace(/[^A-Za-z0-9_-]+/g, '_') + '.studio.json',
      JSON.stringify(project, null, 2),
      'application/json',
    );
  };

  const importProject = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isProject(parsed)) throw new Error('bad project');
      const imported: StudioProject = {
        ...parsed,
        id: newId(),
        name: parsed.name,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      const next = [imported, ...projects];
      setProjects(next);
      persist(next);
      setActiveId(imported.id);
      setOpenFiles(Object.keys(imported.files).sort().slice(0, 1));
      setActiveFile(Object.keys(imported.files).sort()[0] ?? '');
      toast('ok', t('studio.importOk'));
    } catch {
      toast('error', t('studio.importFail'));
    }
  };

  if (!project) {
    return (
      <div className="page">
        <header className="page-head">
          <div className="page-head__title">
            <Icon name="terminal" size={40} />
            <div>
              <h1>{t('studio.title')}</h1>
              <p>{t('studio.subtitle')}</p>
            </div>
          </div>
        </header>
        <Empty
          icon="folder"
          title={t('studio.noProjects')}
          text={t('studio.noProjectsHint')}
          action={<button className="btn btn--primary" onClick={() => setNewProjectOpen(true)}>{t('studio.newProject')}</button>}
        />
        {newProjectOpen && renderNewProjectModal()}
      </div>
    );
  }

  function renderNewProjectModal() {
    return (
      <Modal title={t('studio.newProject')} onClose={() => setNewProjectOpen(false)}>
        <div className="stack">
          <Field label={t('studio.projectName')}>
            <input
              className="input"
              value={projectName}
              autoFocus
              onChange={(e) => setProjectName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') createProject(); }}
            />
          </Field>
          <Field label={t('studio.template')}>
            <Select value={template} onChange={(e) => setTemplate(e.target.value as StudioTemplateId)}>
              {STUDIO_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>{t('studio.template.' + tpl.id)}</option>
              ))}
            </Select>
          </Field>
          <div className="row row--end">
            <button className="btn" onClick={() => setNewProjectOpen(false)}>{t('action.cancel')}</button>
            <button className="btn btn--primary" onClick={createProject}>{t('studio.create')}</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <div className="page page--studio">
      <header className="page-head">
        <div className="page-head__title">
          <Icon name="terminal" size={40} />
          <div>
            <h1>{t('studio.title')}</h1>
            <p>{t('studio.subtitle')}</p>
          </div>
        </div>
        <div className="page-head__actions">
          <button className="btn" onClick={() => setNewProjectOpen(true)}><Icon name="plus" size={14} /> {t('studio.newProject')}</button>
          <button className="btn" onClick={() => importRef.current?.click()}><Icon name="upload" size={14} /> {t('studio.import')}</button>
          <button className="btn" onClick={exportProject}><Icon name="download" size={14} /> {t('studio.export')}</button>
          <button className="btn btn--primary" onClick={save} disabled={!dirty}><Icon name="check" size={14} /> {t('studio.save')}</button>
        </div>
      </header>
      <input ref={importRef} type="file" accept=".json,application/json" hidden onChange={(e) => void importProject(e)} />

      <div className="studio-layout">
        <aside className="studio-sidebar">
          <div className="studio-sidebar__head">
            <strong>{t('studio.projects')}</strong>
            <button className="btn btn--sm" onClick={() => setNewProjectOpen(true)} title={t('studio.newProject')}>
              <Icon name="plus" size={14} />
            </button>
          </div>
          <div className="studio-projects">
            {projects.map((p) => (
              <button
                key={p.id}
                className={`studio-project${p.id === project.id ? ' is-active' : ''}`}
                onClick={() => { setActiveId(p.id); setOpenFiles([]); setActiveFile(''); }}
              >
                <Icon name={studioTemplate(p.template).icon} size={15} />
                <span>{p.name}</span>
                {p.id === project.id && <span className="studio-dot" />}
              </button>
            ))}
          </div>

          <div className="studio-sidebar__head studio-sidebar__head--files">
            <strong>{t('studio.files')}</strong>
            <button className="btn btn--sm" onClick={() => setNewFileOpen(true)} title={t('studio.newFile')}>
              <Icon name="plus" size={14} />
            </button>
          </div>
          <div className="studio-files">
            {filePaths.map((path) => {
              const depth = path.split('/').length - 1;
              const leaf = path.split('/').pop() ?? path;
              return (
                <button
                  key={path}
                  className={`studio-file${path === activeFile ? ' is-active' : ''}`}
                  style={{ paddingLeft: 8 + depth * 14 }}
                  onClick={() => openFile(path)}
                  title={path}
                >
                  <Icon name={leaf.includes('.') ? 'edit' : 'folder'} size={13} />
                  <span>{leaf}</span>
                </button>
              );
            })}
          </div>
          <div className="studio-sidebar__foot">
            <button className="btn btn--sm" onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={13} /> {t('studio.deleteProject')}
            </button>
          </div>
        </aside>

        <section className="studio-main">
          <div className="studio-tabs">
            {openFiles.map((path) => (
              <div key={path} className={`studio-tab${path === activeFile ? ' is-active' : ''}`}>
                <button onClick={() => setActiveFile(path)} title={path}>
                  <Icon name="edit" size={13} /> {path.split('/').pop()}
                </button>
                <button className="studio-tab__close" onClick={() => closeFile(path)} aria-label={t('action.close')}>
                  <Icon name="x" size={11} />
                </button>
              </div>
            ))}
            {isMarkdown && (
              <button className={`studio-preview-toggle${preview ? ' is-active' : ''}`} onClick={() => setPreview((v) => !v)}>
                <Icon name={preview ? 'edit' : 'photo'} size={13} /> {t(preview ? 'studio.editor' : 'studio.preview')}
              </button>
            )}
            <div className="studio-tabs__spacer" />
            <div className="studio-status">
              {dirty ? t('studio.unsaved') : t('studio.autosaved')}
            </div>
          </div>

          {activeFile ? (
            isMarkdown && preview ? (
              <div className="studio-preview">
                <Markdown text={project.files[activeFile] ?? ''} />
              </div>
            ) : (
              <CodeEditor
                path={activeFile}
                value={project.files[activeFile] ?? ''}
                onChange={changeFile}
                onSave={save}
              />
            )
          ) : (
            <Empty icon="edit" title={t('studio.noFile')} text={t('studio.noFileHint')} />
          )}

          <div className="studio-output">
            <div className="studio-output__head">
              <strong>{t('studio.output')}</strong>
              <div className="row">
                <button className="btn btn--sm" onClick={runCheck} disabled={building}><Icon name="check" size={13} /> {t('studio.check')}</button>
                <button className="btn btn--sm" onClick={() => void runBuild('compile')} disabled={building}><Icon name="wrench" size={13} /> {t('studio.compile')}</button>
                <button className="btn btn--primary btn--sm" onClick={() => void runBuild('package')} disabled={building}><Icon name="package" size={13} /> {t('studio.package')}</button>
                <button className="btn btn--sm" onClick={() => activeFile && downloadText(activeFile.split('/').pop() ?? 'file.txt', project.files[activeFile] ?? '')} disabled={!activeFile}>
                  <Icon name="download" size={13} /> {t('studio.downloadFile')}
                </button>
                {activeFile && Object.keys(project.files).length > 1 && (
                  <button className="btn btn--sm" onClick={deleteFile}><Icon name="trash" size={13} /> {t('studio.deleteFile')}</button>
                )}
              </div>
            </div>
            <div className="studio-output__body mono">
              {output.length
                ? output.map((line, i) => <div key={i} className={line === t('studio.checkOk') ? 'studio-output__ok' : ''}>{line}</div>)
                : <span className="muted">{t('studio.outputEmpty')}</span>}
            </div>
          </div>

          <div className="studio-footer mono">
            <span>{activeFile || '—'}</span>
            <span>{(project.files[activeFile] ?? '').split('\n').length} {t('studio.lines')}</span>
            <span>{(project.files[activeFile] ?? '').length} {t('studio.chars')}</span>
          </div>
        </section>
      </div>

      {newProjectOpen && renderNewProjectModal()}

      {newFileOpen && (
        <Modal title={t('studio.newFile')} onClose={() => setNewFileOpen(false)}>
          <div className="stack">
            <Field label={t('studio.fileName')} hint={t('studio.newFileHint')}>
              <input
                className="input"
                value={fileName}
                autoFocus
                onChange={(e) => setFileName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') createFile(); }}
              />
            </Field>
            <div className="row row--end">
              <button className="btn" onClick={() => setNewFileOpen(false)}>{t('action.cancel')}</button>
              <button className="btn btn--primary" onClick={createFile} disabled={!fileName.trim()}>{t('studio.create')}</button>
            </div>
          </div>
        </Modal>
      )}

      {confirmDelete && (
        <ConfirmModal
          title={t('studio.deleteProject')}
          confirmLabel={t('action.delete')}
          danger
          onClose={() => setConfirmDelete(false)}
          onConfirm={deleteProject}
        >
          {t('studio.deleteProjectConfirm', { name: project.name })}
        </ConfirmModal>
      )}
    </div>
  );
}
