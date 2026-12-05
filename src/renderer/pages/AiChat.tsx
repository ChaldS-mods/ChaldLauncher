import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { InfinityMark } from '../components/InfinityMark';
import type { AiChatResponse, AiLimit, AiMessage, AiModPlanCard, AiModPlanItem, AiModPlanProgress, AiPoll, AiProgressEvent } from '../../shared/ai';
import { ApiError, call, errMsg, on } from '../api';
import { DownloadDetailsButton } from '../components/DownloadDetailsButton';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { Empty, Modal, ProgressBar, Select } from '../components/ui';
import { useI18n } from '../i18n';
import { createInstanceSchema } from '../../shared/schemas';
import type { LoaderType, LoaderVersionEntry, OpProgress } from '../../shared/types';
import { addInstalledPlugin, setPluginEnabled } from '../plugins';
import { useStore } from '../store';

const STORAGE_KEY = 'chald.ai.sessions.v1';
const MAX_SESSIONS = 30;
const MAX_MESSAGES = 120;
const MAX_BUBBLES = 100;
/** Long plans stay compact: the rest is hidden behind a fade and an expand button. */
const PLAN_COLLAPSED_LIMIT = 9;

function rid(): string {
  return Math.random().toString(36).slice(2, 10);
}

function formatReset(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  if (sec < 60) return `${Math.ceil(sec)} с`;
  const minutes = Math.ceil(sec / 60);
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} ч ${rest} мин` : `${hours} ч`;
}

function normalizePlanItem(raw: AiModPlanItem): AiModPlanItem {
  const phase = raw.phase === 'explained' || raw.phase === 'installing'
    || raw.phase === 'installed' || raw.phase === 'failed' ? raw.phase : 'planned';
  return {
    ...raw,
    phase,
    reason: raw.reason || raw.summary || '',
    dependencies: Array.isArray(raw.dependencies) ? raw.dependencies : [],
  };
}

/** A direct mod-picking request is routed to the server planner instead of the agent loop. */
function looksLikeModPlan(text: string): boolean {
  const value = text.toLowerCase();
  const aboutMods = /(мод|модпак|сборк|mod ?pack|mods?)/i.test(value);
  if (!aboutMods) return false;
  // «составь сборку», «придумай список модов», «сам собрал модпак» — всё это подборка Чалди,
  // а не ручные инструменты агента.
  return /(подбер|подыщи|найди|выбери|посоветуй|состав|собери|сделай|создай|сгенерируй|накидай|придумай|какие|что поставить|нужн|хочу|поставь|установи|собрал|сборк)/i.test(value);
}

type PlanPatch = Partial<AiModPlanCard> & {
  item?: { projectId: string; patch: Partial<AiModPlanItem> };
};

function PlanAvatar({ item }: { item: AiModPlanItem }) {
  const src = item.iconDataUrl || item.iconUrl;
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return <span className="ai-plan__avatar ai-plan__avatar--fallback"><Icon name="puzzle" size={18} /></span>;
  }
  return <img className="ai-plan__avatar" src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

function PlanCard({
  card,
  disabled,
  openInstall,
  onRemoveItem,
}: {
  card: AiModPlanCard;
  disabled: boolean;
  openInstall: (id: string) => void;
  onRemoveItem?: (cardId: string, projectId: string) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const collapsed = card.items.length > PLAN_COLLAPSED_LIMIT && !expanded;
  const planning = card.status === 'planning';
  const ready = card.status === 'ready';
  const installing = card.status === 'installing';
  const installed = card.status === 'installed';
  const stopped = card.status === 'stopped';
  const label = planning ? t('ai.modPlanPlanning') : installing ? t('ai.modPlanInstalling')
    : stopped ? t('ai.modPlanStopped') : installed ? t('ai.modPlanInstalled')
      : card.status === 'error' ? t('ai.modPlanError') : t('ai.modPlanReady');
  return (
    <li className={`ai-bubble ai-plan${planning ? ' is-planning' : ''}${installing ? ' is-installing' : ''}`}>
      <div className="ai-plan__glow" />
      <header className="ai-plan__head">
        <span className="ai-plan__mark"><Icon name="bolt" size={16} /></span>
        <div className="ai-plan__heading">
          <div className="ai-bubble__who">{t('ai.modPlanTitle')}</div>
          <div className="ai-plan__request">{card.request}</div>
        </div>
        <span className={`ai-plan__chip${ready ? ' is-ready' : ''}${installed ? ' is-done' : ''}${stopped ? ' is-stopped' : ''}${card.status === 'error' ? ' is-error' : ''}`}>
          {(planning || installing) && <span className="ai-plan__spinner" />}
          {label}
        </span>
      </header>
      {card.summary && <p className="ai-plan__summary">{card.summary}</p>}
      {card.statusText && <div className="ai-plan__status"><span className="ai-plan__spinner" />{card.statusText}</div>}
      {card.error && <div className="ai-plan__error">{card.error}</div>}
      <div className="ai-plan__meta">
        {card.mcVersion && <span>Minecraft {card.mcVersion}</span>}
        {card.loader && <span>{card.loader}</span>}
        <span>{card.items.length} {t('ai.modPlanCount')}</span>
      </div>
      <div className={`ai-plan__items-wrap${collapsed ? ' is-collapsed' : ''}`}>
        <ul className="ai-plan__items">
          {(collapsed ? card.items.slice(0, PLAN_COLLAPSED_LIMIT) : card.items).map((item, index) => {
            const state = item.phase === 'installed' ? 'is-done' : item.phase === 'failed' ? 'is-error'
              : item.phase === 'installing' ? 'is-active' : item.phase === 'explained' ? 'is-explained' : '';
            return (
              <li key={item.projectId} className={`ai-plan__item ${state}`} style={{ animationDelay: `${Math.min(index, 8) * 55}ms` }}>
                <PlanAvatar item={item} />
                <div className="ai-plan__info">
                  <div className="ai-plan__name">
                    {item.title}
                    {item.dependencies.length > 0 && <span className="ai-plan__deps">+{item.dependencies.length} {t('ai.modPlanDeps')}</span>}
                  </div>
                  <div className="ai-plan__reason">{item.reason}</div>
                  {item.dependencies.length > 0 && (
                    <div className="ai-plan__dep-list">{item.dependencies.map((d) => d.title || d.projectId).join(' · ')}</div>
                  )}
                  {item.phase === 'installing' && (
                    <div className="ai-plan__progress">
                      <ProgressBar fraction={item.fraction ?? null} />
                      <span>{item.progressLabel || t('ai.modPlanInstalling')}</span>
                    </div>
                  )}
                  {item.phase === 'installed' && <div className="ai-plan__done">{t('ai.modPlanItemDone')}</div>}
                  {item.phase === 'failed' && <div className="ai-plan__error">{item.progressLabel || t('ai.modPlanError')}</div>}
                </div>
                {onRemoveItem && !installing && !planning && (
                  <button
                    type="button"
                    className="ai-plan__remove"
                    title={t('ai.modPlanRemove')}
                    aria-label={t('ai.modPlanRemove')}
                    onClick={() => onRemoveItem(card.id, item.projectId)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                )}
                <span className="ai-plan__state">
                  {item.phase === 'installed' ? '✓' : item.phase === 'failed' ? '!' : item.phase === 'installing' ? '…' : '·'}
                </span>
              </li>
            );
          })}
        </ul>
        {collapsed && <div className="ai-plan__fade" aria-hidden="true" />}
        {card.items.length > PLAN_COLLAPSED_LIMIT && (
          <div className="ai-plan__more">
            <button type="button" className="ai-plan__more-btn" onClick={() => setExpanded((value) => !value)}>
              <Icon name="chevron" size={13} />
              {expanded ? t('ai.modPlanCollapse') : t('ai.modPlanShowAll', { count: card.items.length - PLAN_COLLAPSED_LIMIT })}
            </button>
          </div>
        )}
      </div>
      <footer className="ai-plan__foot">
        {installing && card.statusText && (
          <div className="ai-plan__install-progress">
            <ProgressBar fraction={card.installFraction ?? null} />
            <span>{card.statusText}</span>
          </div>
        )}
        {installing && <DownloadDetailsButton opId={`modpack:ai-plan:${card.id}`} />}
        <button
          type="button"
          className={`btn ${installed ? 'btn--done' : 'btn--primary'} btn--sm ai-plan__install`}
          disabled={installing || disabled || card.items.length === 0 || !(ready || stopped || card.status === 'error')}
          onClick={() => openInstall(card.id)}
        >
          <Icon name={installed ? 'check' : stopped ? 'x' : 'download'} size={14} />
          {installed ? t('ai.modPlanInstalled') : stopped ? t('ai.modPlanInstall') : installing ? t('ai.modPlanInstalling') : t('ai.modPlanInstall')}
        </button>
        <span className="ai-plan__hint">{stopped ? t('ai.modPlanStopHint') : ready || card.status === 'error' ? t('ai.modPlanHint') : planning ? t('ai.modPlanWait') : ''}</span>
      </footer>
    </li>
  );
}

function PlanInstallModal({
  card,
  onClose,
  patch,
  stopRef,
  stop,
  onInstallingChange,
}: {
  card: AiModPlanCard;
  onClose: () => void;
  patch: (id: string, patch: PlanPatch) => void;
  stopRef: MutableRefObject<boolean>;
  stop: () => Promise<void>;
  onInstallingChange: (value: boolean) => void;
}) {
  const { t } = useI18n();
  const instances = useStore((s) => s.instances);
  const toast = useStore((s) => s.toast);
  const [mode, setMode] = useState<'existing' | 'new'>(instances.length ? 'existing' : 'new');
  const [instanceId, setInstanceId] = useState(card.instanceId || instances[0]?.id || '');
  const [name, setName] = useState(
    (card.instanceName || card.request).slice(0, 48) || t('ai.modPlanNewName'),
  );
  const [mcVersion, setMcVersion] = useState(card.mcVersion || '');
  const [loaderType, setLoaderType] = useState<LoaderType>(
    (['fabric', 'quilt', 'forge', 'neoforge'].includes(card.loader) ? card.loader : 'fabric') as LoaderType,
  );
  const [loaderVersions, setLoaderVersions] = useState<LoaderVersionEntry[]>([]);
  const [loaderVersion, setLoaderVersion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (mode !== 'new' || loaderType === 'vanilla' || !mcVersion.trim()) {
      setLoaderVersions([]);
      setLoaderVersion(null);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        let type = loaderType;
        let list = await call('versions:loaders', { loader: type, mcVersion });
        // NeoForge starts with 1.20.2. A plan inherited from a NeoForge instance but aimed at
        // 1.20.1 has no NeoForge builds: install it on Forge (Modrinth already aliases them).
        if (!list.length && type === 'neoforge') {
          type = 'forge';
          list = await call('versions:loaders', { loader: type, mcVersion });
        }
        if (!alive) return;
        setLoaderType(type);
        setLoaderVersions(list);
        const recommended = list.find((v) => v.recommended) ?? list.find((v) => v.stable) ?? list[0];
        setLoaderVersion(recommended?.version ?? null);
      } catch {
        if (alive) {
          setLoaderVersions([]);
          setLoaderVersion(null);
        }
      }
    })();
    return () => { alive = false; };
  }, [mode, loaderType, mcVersion]);

  const markStopped = () => {
    patch(card.id, {
      status: 'stopped',
      items: card.items.map((item) => item.phase === 'installed' ? item : {
        ...item, phase: 'planned' as const, progressLabel: t('ai.modPlanStopped'), fraction: null,
      }),
    });
    toast('info', t('ai.modPlanStopped'));
    onClose();
  };

  const run = async () => {
    stopRef.current = false;
    // Installation continues in the chat card: close the dialog on the first click so the
    // live progress and the «Стоп» button in the composer stay reachable.
    onInstallingChange(true);
    onClose();
    setBusy(true);
    setError('');
    try {
      let id = instanceId;
      if (mode === 'new') {
        const parsed = createInstanceSchema.safeParse({
          name: name.trim() || t('ai.modPlanNewName'),
          description: '',
          mcVersion: mcVersion.trim(),
          kind: 'modded',
          source: 'chaldi',
          coverColor: 0,
          settings: { javaPath: '', memoryMinMb: null, memoryMaxMb: null, jvmArgs: '', width: null, height: null, fullscreen: null },
          loader: { type: loaderType, version: loaderType === 'vanilla' ? null : loaderVersion },
        });
        if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || t('ai.modPlanBadInstance'));
        const created = await call('instances:create', parsed.data);
        id = created.id;
        patch(card.id, { instanceId: id, instanceName: created.name });
        await call('instances:install', { id });
        await useStore.getState().refreshInstances();
      }
      if (stopRef.current) { markStopped(); return; }
      if (!id) throw new Error(t('ai.modPlanPickInstance'));
      patch(card.id, { status: 'installing', instanceId: id, statusText: t('ai.modPlanInstallingWave') });
      // Rust resolves metadata and downloads in waves of 16 through the shared thread pool;
      // op:progress events mark each wave's items and update the single bottom-bar operation.
      const results = await call('modrinth:installPlan', {
        id,
        items: card.items.map((item) => ({
          projectId: item.projectId,
          versionId: item.versionId || null,
          source: item.source || 'modrinth',
          modId: item.modId || null,
          fileId: item.fileId || null,
          dependencies: item.dependencies.map((dep) => ({
            projectId: dep.projectId,
            versionId: dep.versionId || null,
            source: dep.source || 'modrinth',
            modId: dep.modId || null,
            fileId: dep.fileId || null,
          })),
        })),
      });
      const byProject = new Map(results.map((result) => [result.projectId, result]));
      for (const item of card.items) {
        if (stopRef.current) { markStopped(); return; }
        const result = byProject.get(item.projectId);
        if (!result || result.error) {
          const message = result?.error || t('ai.modPlanError');
          patch(card.id, { item: { projectId: item.projectId, patch: { phase: 'failed', progressLabel: message } } });
          throw new ApiError(result?.code || 'MOD_INSTALL_FAILED', message);
        }
        // Only fill in results that are still pending: waves may have already marked the item.
        patch(card.id, {
          item: {
            projectId: item.projectId,
            patch: result.alreadyInstalled
              ? { phase: 'installed', fraction: 1, progressLabel: t('ai.modPlanAlreadyInstalled') }
              : { phase: 'installed', fraction: 1, files: result.files },
          },
        });
      }
      // When editing the source instance, disable mods the user removed from the card.
      if (mode === 'existing' && id === card.instanceId && card.removedFiles?.length) {
        for (const file of card.removedFiles) {
          if (file.endsWith('.disabled')) continue;
          try {
            await call('content:toggle', { id, kind: 'mods', file });
          } catch {
            // Ignore missing/already-disabled files; the mod may have been removed manually.
          }
        }
      }
      patch(card.id, { status: 'installed', statusText: '' });
      // Помечаем инстанс, чтобы он попал во вкладку «Сделано Чалди» в «Инстансах».
      if (mode === 'existing') {
        await call('instances:update', { id, patch: { source: 'chaldi' } });
        await useStore.getState().refreshInstances();
      }
      toast('ok', t('ai.modPlanInstalled'));
      onClose();
    } catch (e) {
      if (stopRef.current) markStopped();
      else {
        const message = errMsg(e);
        setError(message);
        patch(card.id, { status: 'error', error: message, statusText: '' });
        toast('error', message);
      }
    } finally {
      setBusy(false);
      onInstallingChange(false);
    }
  };

  return (
    <Modal
      title={t('ai.modPlanInstall')}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>{t('action.cancel')}</button>
          {busy && (
            <button
              type="button"
              className="btn btn--stop"
              onClick={() => {
                void stop();
                const id = card.instanceId || instanceId;
                if (id) void call('instances:cancelInstall', { id }).catch(() => {});
              }}
            >
              <Icon name="x" size={14} /> {t('ai.stop')}
            </button>
          )}
          <button type="button" className="btn btn--primary" onClick={() => void run()} disabled={busy}>
            {busy ? t('ai.modPlanInstalling') : mode === 'new' ? t('ai.modPlanCreateInstall') : t('ai.modPlanInstall')}
          </button>
        </>
      }
    >
      <div className="ai-install__modes">
        <button type="button" className={`btn btn--sm${mode === 'existing' ? ' btn--primary' : ''}`} disabled={busy || !instances.length} onClick={() => setMode('existing')}>
          {t('ai.modPlanExisting')}
        </button>
        <button type="button" className={`btn btn--sm${mode === 'new' ? ' btn--primary' : ''}`} disabled={busy} onClick={() => setMode('new')}>
          {t('ai.modPlanCreate')}
        </button>
      </div>
      {mode === 'existing' ? (
        <label className="field">
          <span>{t('ai.modPlanInstance')}</span>
          <Select className="input" value={instanceId} onChange={(e) => setInstanceId(e.target.value)} disabled={busy} aria-label={t('ai.modPlanInstance')}>
            {!instances.length && <option value="" disabled>—</option>}
            {instances.map((i) => <option key={i.id} value={i.id}>{i.name} · {i.mcVersion} · {i.loader.type}</option>)}
          </Select>
        </label>
      ) : (
        <div className="ai-install__new">
          <label className="field"><span>{t('ai.modPlanName')}</span><input className="input" maxLength={48} value={name} onChange={(e) => setName(e.target.value)} disabled={busy} /></label>
          <label className="field"><span>Minecraft</span><input className="input" value={mcVersion} onChange={(e) => setMcVersion(e.target.value)} disabled={busy} placeholder="1.21.1" /></label>
          <label className="field"><span>{t('ai.modPlanLoader')}</span>
            <Select className="input" value={loaderType} onChange={(e) => setLoaderType(e.target.value as LoaderType)} disabled={busy} aria-label={t('ai.modPlanLoader')}>
              {(['fabric', 'quilt', 'forge', 'neoforge', 'vanilla'] as LoaderType[]).map((l) => <option key={l} value={l}>{l}</option>)}
            </Select>
          </label>
          {loaderType !== 'vanilla' && (
            <label className="field"><span>{t('ai.modPlanLoaderVersion')}</span>
              <Select className="input" value={loaderVersion ?? ''} onChange={(e) => setLoaderVersion(e.target.value || null)} disabled={busy || !loaderVersions.length} aria-label={t('ai.modPlanLoaderVersion')}>
                {!loaderVersions.length && <option value="" disabled>—</option>}
                {loaderVersions.map((v) => <option key={v.version} value={v.version}>{v.version}{v.recommended ? ' ★' : ''}</option>)}
              </Select>
            </label>
          )}
        </div>
      )}
      <div className="ai-install__list">
        <div className="ai-install__list-title">{t('ai.modPlanWillInstall')} ({card.items.length})</div>
        {card.items.map((item) => (
          <div key={item.projectId} className="ai-install__row">
            <PlanAvatar item={item} />
            <div><strong>{item.title}</strong><small>{item.versionId || item.mcVersion || ''}</small></div>
            <span className="ai-plan__deps">+{item.dependencies.length}</span>
          </div>
        ))}
      </div>
      <div className="ai-install__note">{t('ai.modPlanNote')}</div>
      {error && <div className="ai-plan__error">{error}</div>}
    </Modal>
  );
}

type Bubble =
  | { id: string; kind: 'user'; text: string }
  | { id: string; kind: 'assistant'; text: string; streaming?: boolean }
  | { id: string; kind: 'thinking'; text: string }
  | { id: string; kind: 'poll'; poll: AiPoll; selected: string[]; /** null = still open; [] = skipped */ answered: string[] | null }
  | {
      id: string;
      kind: 'tool';
      label: string;
      toolName: string;
      status: 'running' | 'done';
      detail?: string;
      open?: boolean;
    }
  | {
      id: string;
      kind: 'modPlan';
      card: AiModPlanCard;
      installOpen?: boolean;
      installing?: boolean;
      installError?: string;
      targetInstanceId?: string;
    };

interface ChatSession {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Full structured conversation sent back on the next turn. */
  messages: AiMessage[];
  /** Display-only transcript (bubbles, polls, tool cards). */
  bubbles: Bubble[];
}

function makeSession(): ChatSession {
  const now = Date.now();
  return { id: rid(), createdAt: now, updatedAt: now, messages: [], bubbles: [] };
}

function isMessage(value: unknown): value is AiMessage {
  if (!value || typeof value !== 'object') return false;
  const message = value as Partial<AiMessage>;
  return typeof message.id === 'string'
    && (message.role === 'user' || message.role === 'assistant' || message.role === 'tool')
    && typeof message.content === 'string'
    && typeof message.at === 'number';
}

function isBubble(value: unknown): value is Bubble {
  if (!value || typeof value !== 'object') return false;
  const bubble = value as { id?: unknown; kind?: unknown };
  return typeof bubble.id === 'string'
    && (
      bubble.kind === 'user' || bubble.kind === 'assistant' || bubble.kind === 'thinking'
      || bubble.kind === 'poll' || bubble.kind === 'tool' || bubble.kind === 'modPlan'
    );
}

function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is Record<string, unknown> => !!value && typeof value === 'object')
      .map((value) => ({
        id: typeof value.id === 'string' && value.id ? value.id : rid(),
        createdAt: typeof value.createdAt === 'number' ? value.createdAt : Date.now(),
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : Date.now(),
        messages: Array.isArray(value.messages) ? value.messages.filter(isMessage).slice(-MAX_MESSAGES) : [],
        bubbles: Array.isArray(value.bubbles) ? value.bubbles.filter(isBubble).slice(-MAX_BUBBLES) : [],
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SESSIONS);
  } catch {
    return [];
  }
}

function saveSessions(sessions: ChatSession[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Storage can be full or blocked. Keep only the essentials and try once more.
    try {
      const trimmed = sessions.slice(0, 10).map((session) => ({
        ...session,
        messages: session.messages.slice(-40),
        bubbles: session.bubbles.slice(-40),
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch { /* storage unavailable — chats stay in memory for this run */ }
  }
}

export function AiChatPage() {
  const { t, localeTag } = useI18n();
  const toast = useStore((s) => s.toast);
  const go = useStore((s) => s.go);

  const initial = useMemo(() => {
    const loaded = loadSessions();
    if (loaded.length) return { sessions: loaded, activeId: loaded[0].id };
    const fresh = makeSession();
    return { sessions: [fresh], activeId: fresh.id };
  }, []);
  const [sessions, setSessions] = useState<ChatSession[]>(initial.sessions);
  const [activeId, setActiveId] = useState(initial.activeId);
  // Progress events are subscribed once, so they need the current chat id via a ref.
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const [input, setInput] = useState('');
  const aiPrefill = useStore((s) => s.aiPrefill);
  const setAiPrefill = useStore((s) => s.setAiPrefill);
  useEffect(() => {
    if (!aiPrefill) return;
    setInput(aiPrefill);
    setAiPrefill(null);
  }, [aiPrefill, setAiPrefill]);
  const [busy, setBusy] = useState(false);
  const [installingPlan, setInstallingPlan] = useState(false);
  const [stopping, setStopping] = useState(false);
  const stopRef = useRef(false);
  const planIdRef = useRef<string | null>(null);
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [limit, setLimit] = useState<AiLimit | null>(null);
  const [instrOpen, setInstrOpen] = useState(false);
  const [installFor, setInstallFor] = useState<string | null>(null);
  const [editBuildOpen, setEditBuildOpen] = useState(false);
  const [editBuildId, setEditBuildId] = useState('');
  const [instrDraft, setInstrDraft] = useState('');
  const [instrSaving, setInstrSaving] = useState(false);
  const savedInstr = useStore((s) => s.settings?.aiInstructions ?? '');
  const instances = useStore((s) => s.instances);
  const bottomRef = useRef<HTMLDivElement>(null);

  const active = sessions.find((session) => session.id === activeId) ?? sessions[0];
  const history = active?.messages ?? [];
  const bubbles = active?.bubbles ?? [];
  const sortedSessions = useMemo(() => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt), [sessions]);

  useEffect(() => { saveSessions(sessions); }, [sessions]);

  const mutateActive = useCallback((fn: (session: ChatSession) => ChatSession) => {
    setSessions((prev) => prev.map((session) => {
      if (session.id !== activeIdRef.current) return session;
      const next = fn(session);
      return next === session ? session : { ...next, updatedAt: Date.now() };
    }));
  }, []);

  const updateBubbles = useCallback((fn: (items: Bubble[]) => Bubble[]) => {
    mutateActive((session) => ({ ...session, bubbles: fn(session.bubbles) }));
  }, [mutateActive]);

  const updateMessages = useCallback((fn: (items: AiMessage[]) => AiMessage[]) => {
    mutateActive((session) => ({ ...session, messages: fn(session.messages) }));
  }, [mutateActive]);

  const patchPlan = useCallback((id: string, patch: PlanPatch) => {
    updateBubbles((prev) => prev.map((b) => {
      if (b.kind !== 'modPlan' || b.card.id !== id) return b;
      const card: AiModPlanCard = { ...b.card };
      const { item, ...rest } = patch;
      Object.assign(card, rest);
      if (item) {
        card.items = card.items.map((i) => (i.projectId === item.projectId ? { ...i, ...item.patch } : i));
      }
      return { ...b, card };
    }));
  }, [updateBubbles]);

  const removePlanItem = useCallback((cardId: string, projectId: string) => {
    updateBubbles((prev) => prev.map((b) => {
      if (b.kind !== 'modPlan' || b.card.id !== cardId) return b;
      const removed = b.card.items.find((i) => i.projectId === projectId);
      const removedFiles = [...(b.card.removedFiles ?? []), ...(removed?.files ?? [])];
      const items = b.card.items.filter((i) => i.projectId !== projectId);
      return { ...b, card: { ...b.card, items, removedFiles, status: items.length ? b.card.status : 'ready' } };
    }));
  }, [updateBubbles]);

  const openInstancePlan = useCallback(async (id: string) => {
    const inst = instances.find((i) => i.id === id);
    if (!inst) return;
    try {
      const plan = await call('ai:planFromInstance', { id });
      const cardId = plan.id || rid();
      const card: AiModPlanCard = {
        id: cardId,
        request: `${t('ai.modPlanFromInstance')}: ${inst.name}`,
        status: 'ready',
        summary: plan.summary || '',
        statusText: '',
        mcVersion: plan.mcVersion || inst.mcVersion,
        loader: plan.loader || (inst.loader.type === 'vanilla' ? '' : inst.loader.type),
        instanceId: inst.id,
        instanceName: plan.instanceName || inst.name,
        items: (plan.items || []).map(normalizePlanItem),
      };
      updateBubbles((prev) => [...prev, { id: cardId, kind: 'modPlan', card }]);
      updateMessages((h) => [...h, {
        id: rid(),
        role: 'assistant' as const,
        content: `${t('ai.modPlanHistory')}: ${card.items.map((i) => i.title).join(', ')}`,
        at: Date.now(),
      }].slice(-MAX_MESSAGES));
      setEditBuildOpen(false);
    } catch (e) {
      toast('error', errMsg(e));
    }
  }, [instances, t, toast, updateBubbles, updateMessages]);

  const refreshLimit = useCallback(async () => {
    try {
      setLimit(await call('ai:status'));
    } catch (e) {
      setLimit(null);
      if (e instanceof ApiError && e.code === 'FRIENDS_AUTH') setHasSession(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const ok = await call('friends:hasSession');
        if (!alive) return;
        setHasSession(ok);
        if (ok) await refreshLimit();
        else setLimit(null);
      } catch {
        if (alive) {
          setHasSession(false);
          setLimit(null);
        }
      }
    })();
    return () => { alive = false; };
  }, [refreshLimit]);

  useEffect(() => {
    const el = bottomRef.current?.parentElement;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [bubbles, busy]);

  useEffect(() => {
    return on('ai:progress', (ev: AiProgressEvent) => {
      updateBubbles((prev) => {
        if (ev.kind === 'thinking') {
          const without = prev.filter((b) => b.kind !== 'thinking');
          return [...without, { id: rid(), kind: 'thinking', text: ev.label || 'Чалди думает…' }];
        }
        if (ev.kind === 'tool_start') {
          const without = prev.filter((b) => b.kind !== 'thinking');
          return [
            ...without,
            {
              id: ev.toolCallId || rid(),
              kind: 'tool',
              label: ev.label || '',
              toolName: ev.toolName || '',
              status: 'running',
              detail: ev.detail,
              open: false,
            },
          ];
        }
        if (ev.kind === 'tool_result') {
          return prev.map((b) =>
            b.kind === 'tool' && (b.id === ev.toolCallId || b.toolName === ev.toolName) && b.status === 'running'
              ? { ...b, status: 'done' as const, detail: ev.detail ?? b.detail }
              : b,
          );
        }
        if (ev.kind === 'delta' && ev.detail) {
          const without = prev.filter((b) => b.kind !== 'thinking');
          const id = ev.id || rid();
          if (without.some((b) => b.kind === 'assistant' && b.id === id)) {
            return without.map((b) =>
              b.kind === 'assistant' && b.id === id
                ? { ...b, text: b.text + ev.detail, streaming: true }
                : b,
            );
          }
          return [...without, { id, kind: 'assistant', text: ev.detail, streaming: true }];
        }
        if (ev.kind === 'retract' && ev.id) {
          return prev.filter((b) => !(b.kind === 'assistant' && b.id === ev.id));
        }
        if (ev.kind === 'text') {
          const without = prev.filter((b) => b.kind !== 'thinking');
          if (ev.streamed && ev.id) {
            if (without.some((b) => b.kind === 'assistant' && b.id === ev.id)) {
              return without.map((b) =>
                b.kind === 'assistant' && b.id === ev.id
                  ? { ...b, text: ev.detail ?? b.text, streaming: false }
                  : b,
              );
            }
          }
          if (ev.detail) {
            return [...without, { id: ev.id || rid(), kind: 'assistant', text: ev.detail }];
          }
          return without;
        }
        return prev;
      });
    });
  }, [updateBubbles]);

  useEffect(() => on('ai:modPlanProgress', (ev: AiModPlanProgress) => {
    // The card id comes from the server's `meta` event; remember it so «Стоп» can mark it.
    planIdRef.current = ev.id;
    updateBubbles((prev) => {
      const existing = prev.find((b) => b.kind === 'modPlan' && b.card.id === ev.id);
      const existingCard = existing?.kind === 'modPlan' ? existing.card : null;
      const request = existingCard?.request || ev.request || '';
      const base: AiModPlanCard = existingCard ? { ...existingCard, request } : {
        id: ev.id,
        request,
        status: 'planning',
        summary: '',
        statusText: '',
        mcVersion: '',
        loader: '',
        items: [],
      };
      let next: AiModPlanCard = base;
      if (ev.kind === 'status') {
        next = { ...base, statusText: ev.text ?? base.statusText };
      }
      if (ev.kind === 'item' && ev.item) {
        const item = normalizePlanItem(ev.item);
        const rest = base.items.filter((i) => i.projectId !== item.projectId);
        next = { ...base, items: [...rest, item] };
      }
      if (ev.kind === 'done') {
        const items = Array.isArray(ev.items) && ev.items.length ? ev.items.map(normalizePlanItem) : base.items;
        next = {
          ...base,
          status: items.length ? 'ready' : 'error',
          statusText: '',
          mcVersion: ev.mcVersion || base.mcVersion,
          loader: ev.loader || base.loader,
          summary: ev.summary || base.summary,
          instanceName: ev.instanceName || base.instanceName,
          instanceId: ev.instanceId ?? base.instanceId,
          items,
        };
      }
      if (ev.kind === 'error') {
        next = { ...base, status: 'error', error: ev.error || 'Не удалось подобрать моды', statusText: '' };
      }
      if (next === base && existing) return prev;
      if (!existing) return [...prev.filter((b) => b.kind !== 'thinking'), { id: ev.id, kind: 'modPlan', card: next }];
      return prev.map((b) => (b.kind === 'modPlan' && b.card.id === ev.id ? { ...b, card: next } : b));
    });
  }), [updateBubbles]);

  // One aggregate operation for the whole AI plan (same bottom bar as a CurseForge pack).
  useEffect(() => on('op:progress', (p: OpProgress) => {
    if (!p.opId.startsWith('modpack:ai-plan:')) return;
    updateBubbles((prev) => prev.map((b) => {
      if (b.kind !== 'modPlan' || b.card.status !== 'installing') return b;
      return {
        ...b,
        card: {
          ...b.card,
          statusText: p.label,
          installFraction: p.fraction,
        },
      };
    }));
  }), [updateBubbles]);

  // Each wave marks its 16 mods; a dependency download updates the owning item.
  useEffect(() => on('op:progress', (p: OpProgress) => {
    // CurseForge items emit `curseforge:{instance}:{modId}`; Modrinth (and our mirror of CF
    // results) emit `modrinth:{instance}:{projectId}`. Both mark the same card item.
    const prefix = p.opId.startsWith('modrinth:') ? 'modrinth:'
      : p.opId.startsWith('curseforge:') ? 'curseforge:' : null;
    if (!prefix) return;
    const projectId = p.opId.slice(prefix.length).split(':').slice(1).join(':');
    updateBubbles((prev) => prev.map((b) => {
      if (b.kind !== 'modPlan') return b;
      const item = b.card.items.find((i) => i.projectId === projectId);
      if (!item) return b;
      const phase = p.status === 'done' ? 'installed' : p.status === 'error' || p.status === 'cancelled' ? 'failed' : 'installing';
      return {
        ...b,
        card: {
          ...b.card,
          items: b.card.items.map((i) => (i.projectId === projectId ? {
            ...i,
            phase,
            progressLabel: p.message || p.label || i.progressLabel,
            fraction: p.fraction ?? i.fraction,
          } : i)),
        },
      };
    }));
  }), [updateBubbles]);

  useEffect(() => on('ai:plugin', (ev) => {
    const files = ev.files && typeof ev.files === 'object' ? ev.files : {};
    if (!ev.id || typeof files['index.js'] !== 'string' || !files['index.js']!.trim()) return;
    let manifest: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(files['plugin.json'] ?? '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) manifest = parsed as Record<string, unknown>;
    } catch { /* the main process supplies a valid default manifest */ }
    const prepared = {
      ...files,
      'plugin.json': JSON.stringify({
        version: '0.1.0', apiVersion: 1, main: 'index.js', ...manifest, id: ev.id, name: ev.name || ev.id,
      }, null, 2),
    };
    const now = Date.now();
    addInstalledPlugin({
      id: ev.id,
      name: ev.name || ev.id,
      template: 'launcher',
      createdAt: now,
      updatedAt: now,
      files: prepared,
    });
    setPluginEnabled(ev.id, true);
    useStore.getState().toast('ok', t('ai.pluginCreated', { name: ev.name || ev.id }));
  }), [t]);

  const saveInstructions = async (text: string) => {
    setInstrSaving(true);
    try {
      await useStore.getState().saveSettings({ aiInstructions: text.trim() });
      useStore.getState().toast('ok', t('ai.instructionsSaved'));
      setInstrOpen(false);
    } catch (e) {
      useStore.getState().toast('error', errMsg(e));
    } finally {
      setInstrSaving(false);
    }
  };

  const newChat = () => {
    if (busy || installingPlan) return;
    const session = makeSession();
    setSessions((prev) => [session, ...prev].slice(0, MAX_SESSIONS));
    activeIdRef.current = session.id;
    setActiveId(session.id);
    setInput('');
  };

  const switchChat = (id: string) => {
    if (busy || id === activeId) return;
    activeIdRef.current = id;
    setActiveId(id);
    setInput('');
  };

  const deleteChat = (id: string) => {
    if (busy || installingPlan) return;
    const next = sessions.filter((session) => session.id !== id);
    if (!next.length) {
      const fresh = makeSession();
      setSessions([fresh]);
      activeIdRef.current = fresh.id;
      setActiveId(fresh.id);
    } else {
      setSessions(next);
      if (id === activeId) {
        activeIdRef.current = next[0].id;
        setActiveId(next[0].id);
      }
    }
  };

  const clearChat = () => mutateActive((session) => ({ ...session, messages: [], bubbles: [] }));

  const undoLast = async () => {
    if (busy || installingPlan) return;
    try {
      const result = await call('ai:undo');
      if (result.ok) toast('ok', t('ai.undone', { what: result.undone || '' }));
      else toast('info', t('ai.nothingToUndo'));
    } catch (error) {
      toast('error', errMsg(error));
    }
  };

  const answerPoll = (id: string, chosen: string[]) => {
    if (busy || installingPlan || !chosen.length) return;
    updateBubbles((prev) => prev.map((b) => (b.kind === 'poll' && b.id === id ? { ...b, answered: chosen } : b)));
    void send(chosen.join(', '));
  };

  const togglePollOption = (id: string, option: string) => {
    updateBubbles((prev) => prev.map((b) => {
      if (b.kind !== 'poll' || b.id !== id || b.answered) return b;
      const has = b.selected.includes(option);
      return { ...b, selected: has ? b.selected.filter((o) => o !== option) : [...b.selected, option] };
    }));
  };

  const toggleTool = (id: string) => {
    updateBubbles((prev) =>
      prev.map((b) => (b.kind === 'tool' && b.id === id ? { ...b, open: !b.open } : b)),
    );
  };

  const applyChatLimit = (res: AiChatResponse) => {
    if (res.limit === null && res.remaining === null && res.resetInSec === null) return;
    setLimit((prev) => ({
      enabled: prev?.enabled ?? true,
      limit: res.limit ?? prev?.limit ?? 0,
      remaining: res.remaining ?? prev?.remaining ?? 0,
      resetInSec: res.resetInSec ?? prev?.resetInSec ?? 0,
      unlimited: res.unlimited ?? prev?.unlimited,
      unlimitedGranted: res.unlimitedGranted ?? prev?.unlimitedGranted,
      unlimitedFrom: res.unlimitedFrom ?? prev?.unlimitedFrom,
      unlimitedUntil: res.unlimitedUntil ?? prev?.unlimitedUntil,
      unlimitedPermanent: res.unlimitedPermanent ?? prev?.unlimitedPermanent,
      sessionClosed: res.sessionClosed ?? false,
      closeRemainingSec: res.closeRemainingSec ?? 0,
      creater: res.creater ?? prev?.creater,
      title: res.title ?? prev?.title,
      warningActive: res.warningActive ?? prev?.warningActive,
      warningsCount: res.warningsCount ?? prev?.warningsCount,
      warningExpiresSec: res.warningExpiresSec ?? prev?.warningExpiresSec,
      selfCorrectionActive: res.selfCorrectionActive ?? prev?.selfCorrectionActive,
      selfCorrectionsCount: res.selfCorrectionsCount ?? prev?.selfCorrectionsCount,
      selfCorrectionExpiresSec: res.selfCorrectionExpiresSec ?? prev?.selfCorrectionExpiresSec,
      moderationStage: res.moderationStage ?? prev?.moderationStage,
      moderationReason: res.moderationReason ?? prev?.moderationReason,
      moderationDetails: res.moderationDetails ?? prev?.moderationDetails,
    }));
  };

  const send = async (override?: string) => {
    const text = (override ?? input).trim();
    if (!text || busy || installingPlan) return;
    stopRef.current = false;
    planIdRef.current = null;
    setStopping(false);
    try {
      if (!(await call('friends:hasSession'))) {
        setHasSession(false);
        setLimit(null);
        toast('error', t('ai.needLogin'));
        return;
      }
    } catch {
      toast('error', t('ai.needLogin'));
      return;
    }
    if (limit?.sessionClosed) {
      toast('error', t('ai.sessionClosed'));
      void refreshLimit();
      return;
    }
    const userMsg: AiMessage = { id: rid(), role: 'user', content: text, at: Date.now() };
    const nextHist = [...history, userMsg];
    updateMessages(() => nextHist);
    // a typed message closes polls that were not answered with a click
    updateBubbles((b) => [
      ...b.map((x) => (x.kind === 'poll' && x.answered === null ? { ...x, answered: [] } : x)),
      { id: userMsg.id, kind: 'user', text },
    ]);
    setInput('');
    setBusy(true);
    try {
      if (looksLikeModPlan(text)) {
        const store = useStore.getState();
        const activeInstance = store.instances.find((i) => i.id === store.selectedId) ?? null;
        const plan = await call('ai:modPlan', {
          message: text,
          mcVersion: activeInstance?.mcVersion ?? '',
          loader: activeInstance && activeInstance.loader.type !== 'vanilla' ? activeInstance.loader.type : '',
        });
        setLimit((prev) => ({
          enabled: prev?.enabled ?? true,
          limit: plan.limit ?? prev?.limit ?? 0,
          remaining: plan.remaining ?? prev?.remaining ?? 0,
          resetInSec: plan.resetInSec ?? prev?.resetInSec ?? 0,
          unlimited: plan.unlimited ?? prev?.unlimited,
          unlimitedGranted: plan.unlimitedGranted ?? prev?.unlimitedGranted,
          unlimitedFrom: plan.unlimitedFrom ?? prev?.unlimitedFrom,
          unlimitedUntil: plan.unlimitedUntil ?? prev?.unlimitedUntil,
          unlimitedPermanent: plan.unlimitedPermanent ?? prev?.unlimitedPermanent,
          sessionClosed: plan.sessionClosed ?? prev?.sessionClosed ?? false,
          closeRemainingSec: prev?.closeRemainingSec ?? 0,
          creater: prev?.creater,
          title: prev?.title,
          warningActive: plan.warningActive ?? prev?.warningActive,
          warningsCount: prev?.warningsCount,
          warningExpiresSec: prev?.warningExpiresSec,
          selfCorrectionActive: plan.selfCorrectionActive ?? prev?.selfCorrectionActive,
          selfCorrectionsCount: plan.selfCorrectionsCount ?? prev?.selfCorrectionsCount,
          selfCorrectionExpiresSec: plan.selfCorrectionExpiresSec ?? prev?.selfCorrectionExpiresSec,
          moderationStage: prev?.moderationStage,
          moderationReason: prev?.moderationReason,
          moderationDetails: prev?.moderationDetails,
        }));
        const cardId = plan.id || rid();
        const card: AiModPlanCard = {
          id: cardId,
          request: text,
          status: 'ready',
          summary: plan.summary || '',
          statusText: '',
          mcVersion: plan.mcVersion || activeInstance?.mcVersion || '',
          loader: plan.loader || '',
          instanceName: plan.instanceName || '',
          items: plan.items.map(normalizePlanItem),
        };
        updateBubbles((prev) => [
          ...prev.filter((b) => !(b.kind === 'modPlan' && b.card.id === cardId)),
          { id: cardId, kind: 'modPlan', card },
        ]);
        updateMessages((h) => [...h, {
          id: rid(),
          role: 'assistant' as const,
          content: `${t('ai.modPlanHistory')}: ${card.items.map((i) => i.title).join(', ')}`,
          at: Date.now(),
        }].slice(-MAX_MESSAGES));
        return;
      }
      const payload = nextHist
        .filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'tool')
        .map((m) => ({
          role: m.role,
          content: m.content,
          toolCalls: m.toolCalls,
          toolCallId: m.toolCallId,
          toolName: m.toolName,
        }));
      const res = await call('ai:chat', { messages: payload });
      applyChatLimit(res);

      // Append structured history for the next turn (tool calls + tool results stay in the conversation).
      const extra: AiMessage[] = [];
      for (const step of res.steps) {
        if (step.toolCalls.length) {
          extra.push({
            id: rid(),
            role: 'assistant',
            content: step.content || '',
            toolCalls: step.toolCalls,
            at: Date.now(),
          });
          for (const tr of step.toolResults) {
            extra.push({
              id: rid(),
              role: 'tool',
              content: tr.result,
              toolCallId: tr.toolCallId,
              toolName: tr.name,
              at: Date.now(),
            });
          }
        }
        if (step.finalContent) {
          extra.push({ id: rid(), role: 'assistant', content: step.finalContent, at: Date.now() });
        } else if (step.content && !step.toolCalls.length) {
          extra.push({ id: rid(), role: 'assistant', content: step.content, at: Date.now() });
        }
      }
      if (extra.length) updateMessages((h) => [...h, ...extra].slice(-MAX_MESSAGES));

      if (res.poll) {
        const poll = res.poll;
        updateBubbles((prev) => [
          ...prev.filter((b) => b.kind !== 'thinking'),
          { id: poll.id, kind: 'poll', poll, selected: [], answered: null },
        ]);
      }

      // If progress events didn't deliver final text, show reply.
      updateBubbles((prev) => {
        const withoutThinking = prev.filter((b) => b.kind !== 'thinking');
        if (res.reply && !withoutThinking.some((b) => b.kind === 'assistant' && b.text.trim() === res.reply.trim())) {
          const lastUserIdx = withoutThinking.map((b) => b.kind === 'user').lastIndexOf(true);
          const after = withoutThinking.slice(lastUserIdx + 1);
          if (!after.some((b) => b.kind === 'assistant')) {
            return [...withoutThinking, { id: rid(), kind: 'assistant', text: res.reply }];
          }
        }
        return withoutThinking;
      });
    } catch (e) {
      const msg = errMsg(e);
      if (e instanceof ApiError && e.code === 'AI_CANCELLED') {
        const id = planIdRef.current;
        if (id) patchPlan(id, { status: 'stopped', statusText: '', error: t('ai.modPlanStopped') });
        updateBubbles((b) => b.filter((x) => x.kind !== 'thinking' && !(x.kind === 'assistant' && x.streaming)));
        toast('info', t('ai.stopped'));
        return;
      }
      const closed = e instanceof ApiError && e.code === 'AI_SESSION_CLOSED';
      toast('error', closed ? t('ai.sessionClosed') : msg);
      void refreshLimit(); // 429/403 also carry quota/ban state, but status is authoritative
      updateBubbles((b) => [
        ...b.filter((x) => x.kind !== 'thinking' && !(x.kind === 'assistant' && x.streaming)),
        { id: rid(), kind: 'assistant', text: `${closed ? '⛔' : '⚠'} ${msg}` },
      ]);
    } finally {
      setBusy(false);
    }
  };

  // One button for every Chaldi activity: the agent loop, the server planner and plan installs.
  const stopAll = async () => {
    stopRef.current = true;
    setStopping(true);
    const active = bubbles.find((b) => b.kind === 'modPlan'
      && (b.card.status === 'planning' || b.card.status === 'installing'));
    if (active?.kind === 'modPlan' && active.card.status === 'planning') {
      patchPlan(active.card.id, { status: 'stopped', statusText: '', error: t('ai.modPlanStopped') });
    }
    try {
      await call('ai:cancel');
    } catch {
      // Cancellation is best effort — the local flag above still stops the next step.
    }
    if (active?.kind === 'modPlan' && active.card.instanceId) {
      void call('instances:cancelInstall', { id: active.card.instanceId }).catch(() => {});
    }
    toast('info', t('ai.stopped'));
    setStopping(false);
  };

  const sessionTitle = (session: ChatSession): string => {
    const first = session.messages.find((m) => m.role === 'user')?.content.trim() ?? '';
    if (!first) return t('ai.newChat');
    return first.length > 42 ? `${first.slice(0, 42)}…` : first;
  };

  if (hasSession === null) {
    return (
      <div className="page page--ai">
        <Empty icon="terminal" title="Чалди" text={t('ai.checking')} />
      </div>
    );
  }

  if (!hasSession) {
    return (
      <div className="page page--ai">
        <header className="page-head page-head--ai">
          <div className="page-head__title">
            <Icon name="terminal" size={36} />
            <div>
              <h1>Чалди</h1>
              <p>{t('ai.subtitle')}</p>
            </div>
          </div>
        </header>
        <Empty
          icon="user"
          title={t('ai.needLogin')}
          text={t('ai.needLoginHint')}
          action={<button type="button" className="btn btn--primary" onClick={() => go('friends')}>{t('nav.friends')}</button>}
        />
      </div>
    );
  }

  const resetText = limit ? formatReset(limit.resetInSec) : '';
  const unlimitedUntilSec = limit?.unlimitedUntil ?? 0;
  const unlimitedUntilText =
    limit?.unlimited && unlimitedUntilSec > 0
      ? new Date(unlimitedUntilSec * 1000).toLocaleString(localeTag, {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
  const sessionClosed = !!limit?.sessionClosed;
  const closeText = limit?.closeRemainingSec === -1
    ? t('ai.sessionClosedForever')
    : limit?.closeRemainingSec && limit.closeRemainingSec > 0
      ? t('ai.sessionClosedUntil', { time: formatReset(limit.closeRemainingSec) })
      : '';
  const warningActive = !!limit?.warningActive;
  const warningCount = limit?.warningsCount || 1;
  const warningText = limit?.warningExpiresSec === -1
    ? t('ai.warningForever')
    : limit?.warningExpiresSec && limit.warningExpiresSec > 0
      ? t('ai.warningUntil', { time: formatReset(limit.warningExpiresSec) })
      : '';

  return (
    <div className="page page--ai">
      <header className="page-head page-head--ai">
        <div className="page-head__title">
          <Icon name="terminal" size={36} />
          <div>
            <h1>Чалди</h1>
            {limit?.creater && (
              <span className="ai-creater" title={t('ai.createrHint')}>
                {limit.title || t('ai.creater')}
              </span>
            )}
            <p>{t('ai.subtitle')}</p>
          </div>
        </div>
        <div className="page-head__actions">
          {limit && (
            <div
              className={`ai-limit${limit.unlimited || !limit.enabled ? ' ai-limit--unlimited' : ''}${!limit.unlimited && limit.enabled && limit.remaining === 0 ? ' is-empty' : ''}`}
              title={unlimitedUntilText ? t('ai.limitUntil', { time: unlimitedUntilText }) : limit.unlimited || !limit.enabled ? t('ai.limitUnlimited') : t('ai.limitHint')}
            >
              {unlimitedUntilText ? (
                <span className="ai-limit__until">{t('ai.limitUntil', { time: unlimitedUntilText })}</span>
              ) : limit.unlimited || !limit.enabled ? (
                <InfinityMark size={52} title={t('ai.limitUnlimited')} />
              ) : (
                <span className="ai-limit__value">{`${limit.remaining}/${limit.limit}`}</span>
              )}
              {!unlimitedUntilText && <span className="ai-limit__label">{t('ai.limit')}</span>}
              {!limit.unlimited && resetText && <span className="ai-limit__reset">{t('ai.limitReset', { time: resetText })}</span>}
            </div>
          )}
          <button type="button" className={`btn${savedInstr ? ' btn--outline' : ''}`} onClick={() => { setInstrDraft(savedInstr); setInstrOpen(true); }} title={t('ai.instructionsHint')}>
            <Icon name="gear" size={16} /> {t('ai.instructions')}
          </button>
          <button type="button" className="btn" onClick={() => void undoLast()} disabled={busy || installingPlan} title={t('ai.undoHint')}>
            {t('ai.undo')}
          </button>
          <button type="button" className="btn" onClick={clearChat} disabled={busy || installingPlan || !bubbles.length}>
            {t('ai.clear')}
          </button>
          <button type="button" className="btn" onClick={() => go('friends')}>
            {t('ai.account')}
          </button>
        </div>
      </header>

      {sessionClosed && (
        <div className="ai-ban" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <strong>{t('ai.sessionClosed')}</strong>
            <div className="ai-ban__hint">{t('ai.sessionClosedHint')}</div>
            {closeText && <div className="ai-ban__time">{closeText}</div>}
          </div>
        </div>
      )}

      {warningActive && !sessionClosed && (
        <div className="ai-warn" role="alert">
          <Icon name="alert" size={20} />
          <div>
            <strong>{t('ai.warning', { count: warningCount })}</strong>
            <div className="ai-warn__hint">{t('ai.warningHint')}</div>
            {warningText && <div className="ai-warn__time">{warningText}</div>}
            {limit?.moderationDetails && <div className="ai-warn__details">{limit.moderationDetails}</div>}
          </div>
        </div>
      )}

      <div className="ai-layout">
        <aside className="ai-sessions" aria-label={t('ai.sessions')}>
          <div className="ai-sessions__head">
            <strong>{t('ai.sessions')}</strong>
            <button type="button" className="btn btn--sm btn--primary" onClick={newChat} disabled={busy || installingPlan} title={t('ai.newChat')}>
              <Icon name="plus" size={14} /> <span>{t('ai.newChat')}</span>
            </button>
          </div>
          <div className="ai-sessions__list">
            {sortedSessions.map((session) => (
              <div key={session.id} className={`ai-session${session.id === active?.id ? ' is-active' : ''}`}>
                <button type="button" className="ai-session__open" onClick={() => switchChat(session.id)} disabled={busy || installingPlan}>
                  <Icon name="terminal" size={14} />
                  <span className="ai-session__title">{sessionTitle(session)}</span>
                  <small className="ai-session__date">
                    {new Date(session.updatedAt).toLocaleDateString(localeTag, { day: '2-digit', month: '2-digit' })}
                  </small>
                </button>
                <button
                  type="button"
                  className="ai-session__del"
                  onClick={() => deleteChat(session.id)}
                  disabled={busy || installingPlan}
                  title={t('ai.deleteChat')}
                  aria-label={t('ai.deleteChat')}
                >
                  <Icon name="x" size={13} />
                </button>
              </div>
            ))}
          </div>
        </aside>

        <section className="ai-conversation">
          <div className="ai-chat__body">
            {bubbles.length === 0 ? (
              <div className="ai-chat__empty">
                <Empty icon="terminal" title="Чалди на связи" text={t('ai.emptyHint')} />
              </div>
            ) : (
              <ul className="ai-chat__list">
                {bubbles.map((b) => {
                  if (b.kind === 'user') {
                    return (
                      <li key={b.id} className="ai-bubble ai-bubble--user">
                        <div className="ai-bubble__text">{b.text}</div>
                      </li>
                    );
                  }
                  if (b.kind === 'assistant') {
                    return (
                      <li key={b.id} className={`ai-bubble ai-bubble--assistant ai-bubble--md${b.streaming ? ' is-streaming' : ''}`}>
                        <div className="ai-bubble__who">Чалди</div>
                        <Markdown text={b.text} />
                      </li>
                    );
                  }
                  if (b.kind === 'poll') {
                    const done = b.answered !== null;
                    return (
                      <li key={b.id} className="ai-bubble ai-bubble--poll">
                        <div className="ai-bubble__who">Чалди спрашивает</div>
                        <div className="ai-poll__q">{b.poll.question}</div>
                        <div className="ai-poll__opts" role={b.poll.multiple ? 'group' : 'radiogroup'}>
                          {(Array.isArray(b.poll.options) ? b.poll.options : []).map((o) => {
                            const picked = done ? b.answered!.includes(o) : b.selected.includes(o);
                            return (
                              <button
                                key={o}
                                type="button"
                                className={`ai-poll__opt${picked ? ' is-picked' : ''}`}
                                disabled={done || busy || installingPlan}
                                aria-pressed={picked}
                                onClick={() => (b.poll.multiple ? togglePollOption(b.id, o) : answerPoll(b.id, [o]))}
                              >
                                {b.poll.multiple && <span className="ai-poll__box">{picked ? '✓' : ''}</span>}
                                {o}
                              </button>
                            );
                          })}
                        </div>
                        {b.poll.multiple && !done && (
                          <button type="button" className="btn btn--primary btn--sm ai-poll__send" disabled={busy || installingPlan || !b.selected.length} onClick={() => answerPoll(b.id, b.selected)}>
                            {t('ai.answer')}
                          </button>
                        )}
                        <div className="ai-poll__hint">
                          {done ? (b.answered!.length ? t('ai.pollSent') : t('ai.pollSkipped')) : t('ai.pollHint')}
                        </div>
                      </li>
                    );
                  }
                  if (b.kind === 'thinking') {
                    return (
                      <li key={b.id} className="ai-bubble ai-bubble--thinking">
                        <span className="ai-dot" /> {b.text}
                      </li>
                    );
                  }
                  if (b.kind === 'modPlan') {
                    return (
                      <PlanCard
                        key={b.id}
                        card={b.card}
                        disabled={busy}
                        openInstall={(id) => setInstallFor(id)}
                        onRemoveItem={removePlanItem}
                      />
                    );
                  }
                  return (
                    <li key={b.id} className={`ai-bubble ai-bubble--tool${b.status === 'running' ? ' is-running' : ''}`}>
                      <button type="button" className="ai-tool__head" onClick={() => toggleTool(b.id)}>
                        <span className="ai-tool__status">{b.status === 'running' ? '…' : '✓'}</span>
                        <span className="ai-tool__label">{b.label}</span>
                        <span className="ai-tool__chev">{b.open ? '▾' : '▸'}</span>
                      </button>
                      {b.open && typeof b.detail === 'string' && b.detail && (
                        <pre className="ai-tool__detail">{b.detail.length > 4000 ? `${b.detail.slice(0, 4000)}…` : b.detail}</pre>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <div ref={bottomRef} />
          </div>

          {sessionClosed && <div className="ai-ban__inline">{closeText || t('ai.sessionClosedForever')}</div>}
          <form
            className="ai-chat__composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input
              className="input ai-chat__input"
              value={input}
              disabled={busy || installingPlan || sessionClosed}
              placeholder={sessionClosed ? t('ai.sessionClosed') : t('ai.placeholder')}
              onChange={(e) => setInput(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={busy || installingPlan || sessionClosed || instances.length === 0}
              title={t('ai.modPlanEditBuildHint')}
              onClick={() => { setEditBuildId((cur) => cur || instances[0]?.id || ''); setEditBuildOpen(true); }}
            >
              <Icon name="edit" size={14} />
            </button>
            {busy || installingPlan ? (
              <button type="button" className="btn btn--stop" onClick={() => void stopAll()} disabled={stopping} title={t('ai.stopHint')}>
                <Icon name="x" size={14} /> {stopping ? t('ai.stopping') : t('ai.stop')}
              </button>
            ) : (
              <button type="submit" className="btn btn--primary" disabled={sessionClosed || !input.trim()}>
                {t('ai.send')}
              </button>
            )}
          </form>
        </section>
      </div>
      {instrOpen && (
        <Modal
          title={t('ai.instructions')}
          onClose={() => setInstrOpen(false)}
          footer={<>
            <button type="button" className="btn" disabled={instrSaving || !instrDraft} onClick={() => setInstrDraft('')}>{t('settings.clear')}</button>
            <button type="button" className="btn btn--primary" disabled={instrSaving || instrDraft.trim() === savedInstr} onClick={() => void saveInstructions(instrDraft)}>{t('action.save')}</button>
          </>}
        >
          <div className="stack">
            <p className="muted">{t('ai.instructionsBody')}</p>
            <textarea
              className="input code-area"
              style={{ font: 'inherit', whiteSpace: 'pre-wrap', minHeight: 200 }}
              value={instrDraft}
              maxLength={4000}
              placeholder={t('ai.instructionsPlaceholder')}
              onChange={(e) => setInstrDraft(e.target.value)}
              aria-label={t('ai.instructions')}
            />
            <span className="faint">{instrDraft.length}/4000</span>
          </div>
        </Modal>
      )}
      {editBuildOpen && (
        <Modal
          title={t('ai.modPlanEditBuild')}
          onClose={() => setEditBuildOpen(false)}
          footer={<>
            <button type="button" className="btn" onClick={() => setEditBuildOpen(false)}>{t('action.cancel')}</button>
            <button type="button" className="btn btn--primary" disabled={!editBuildId} onClick={() => void openInstancePlan(editBuildId)}>{t('action.open')}</button>
          </>}
        >
          <div className="stack">
            <p className="muted">{t('ai.modPlanEditBuildHint')}</p>
            <label className="field">
              <span>{t('ai.modPlanPickSource')}</span>
              <Select className="input" value={editBuildId} onChange={(e) => setEditBuildId(e.target.value)} aria-label={t('ai.modPlanPickSource')}>
                {instances.map((i) => <option key={i.id} value={i.id}>{i.name} · {i.mcVersion} · {i.loader.type}</option>)}
              </Select>
            </label>
          </div>
        </Modal>
      )}
      {installFor && (() => {
        const bubble = bubbles.find((b) => b.kind === 'modPlan' && b.card.id === installFor);
        if (!bubble || bubble.kind !== 'modPlan') return null;
        return <PlanInstallModal card={bubble.card} onClose={() => setInstallFor(null)} patch={patchPlan} stopRef={stopRef} stop={() => stopAll()} onInstallingChange={setInstallingPlan} />;
      })()}
    </div>
  );
}
