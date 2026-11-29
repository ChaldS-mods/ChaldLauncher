import { useCallback, useEffect, useState } from 'react';
import { SERVER_CORES, type LocalServerStatus, type McVersionEntry, type ServerConfig, type ServerCoreId } from '../../shared/types';
import { call, errMsg, on } from '../api';
import { DownloadDetailsButton } from '../components/DownloadDetailsButton';
import { Icon } from '../components/Icon';
import { ServerPanel } from '../components/ServerPanel';
import { ConfirmModal, Empty, Field, Modal, ProgressBar, Select, Skeleton, Switch } from '../components/ui';
import { useI18n } from '../i18n';
import { useStore } from '../store';

type StatusMap = Record<string, LocalServerStatus | null | undefined>;
type Draft = {
  name: string;
  instanceId: string;
  world: string;
  version: string;
  core: ServerCoreId;
  port: string;
  sharedWorld: boolean;
};

/** Persistent local servers, each pointing at one instance world and one server core. */
export function ServersPage() {
  const { t } = useI18n();
  const instances = useStore((s) => s.instances);
  const toast = useStore((s) => s.toast);
  const [configs, setConfigs] = useState<ServerConfig[] | null>(null);
  const [statuses, setStatuses] = useState<StatusMap>({});
  const [progress, setProgress] = useState<Record<string, { label: string; fraction: number | null }>>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [worlds, setWorlds] = useState<string[] | null>(null);
  const [versions, setVersions] = useState<McVersionEntry[]>([]);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panelId, setPanelId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const list = await call('servers:list');
    setConfigs(list);
    const statusPairs = await Promise.all(list.map(async (s) => [
      s.id,
      await call('servers:status', { id: s.id }).catch(() => null),
    ] as const));
    setStatuses(Object.fromEntries(statusPairs));
  }, []);

  useEffect(() => {
    void refresh().catch((e) => setError(errMsg(e)));
  }, [refresh]);

  useEffect(() => {
    let alive = true;
    void call('versions:minecraft', { refresh: false })
      .then((list) => { if (alive) setVersions(list); })
      .catch(() => { if (alive) setVersions([]); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const offStatus = on('server:status', (event) => {
      if (!event.serverId) return;
      setStatuses((prev) => {
        const old = prev[event.serverId!];
        if (!old) return prev;
        return { ...prev, [event.serverId!]: { ...old, running: event.status === 'running', exitCode: event.exitCode } };
      });
    });
    // Persistent server progress uses opId `server:server:<id>` (namespaced process key).
    const offProgress = on('op:progress', (p) => {
      const id = /^server:server:(.+)$/.exec(p.opId)?.[1];
      if (!id) return;
      if (p.status === 'done' || p.status === 'error') {
        setProgress((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      } else {
        setProgress((prev) => ({ ...prev, [id]: { label: p.label, fraction: p.fraction } }));
      }
    });
    return () => { offStatus(); offProgress(); };
  }, []);

  useEffect(() => {
    if (!draft) return;
    let alive = true;
    setWorlds(null);
    void call('instances:worlds', { id: draft.instanceId }).then((list) => {
      if (!alive) return;
      setWorlds(list);
      setDraft((prev) => prev && prev.instanceId === draft.instanceId
        ? { ...prev, world: prev.world && list.includes(prev.world) ? prev.world : (list[0] ?? '') }
        : prev);
    }).catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [draft?.instanceId]);

  const openCreate = () => {
    const first = instances[0];
    if (!first) {
      toast('error', t('servers.noInstances'));
      return;
    }
    setError(null);
    setDraft({
      name: '',
      instanceId: first.id,
      world: '',
      version: first.mcVersion || versions.find((v) => v.type === 'release')?.id || versions[0]?.id || '',
      core: 'vanilla',
      port: String(25565 + (configs?.length ?? 0)),
      sharedWorld: true,
    });
  };

  const create = async () => {
    if (!draft) return;
    const port = Number(draft.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError(t('server.port'));
      return;
    }
    setBusyId('new');
    setError(null);
    try {
      await call('servers:create', { ...draft, port, cpuLimit: null, memoryLimitMb: null, diskLimitGb: null });
      setDraft(null);
      await refresh();
      toast('ok', t('servers.created'));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  };

  const start = async (s: ServerConfig) => {
    setBusyId(s.id);
    setError(null);
    try {
      await call('servers:host', { id: s.id });
      await refresh();
      toast('ok', t('servers.running', { port: s.port }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  };

  const stop = async (s: ServerConfig) => {
    setBusyId(s.id);
    try {
      await call('servers:stop', { id: s.id });
      await refresh();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!deleteId) return;
    setBusyId(deleteId);
    try {
      await call('servers:remove', { id: deleteId });
      setDeleteId(null);
      await refresh();
      toast('ok', t('servers.deleted'));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusyId(null);
    }
  };

  const openFolder = async (s: ServerConfig) => {
    try {
      await call('servers:openFolder', { id: s.id });
    } catch (e) {
      toast('error', errMsg(e));
    }
  };

  const instanceName = (id: string) => instances.find((i) => i.id === id)?.name ?? id;
  const instanceVersion = (id: string) => instances.find((i) => i.id === id)?.mcVersion || '—';
  const panelServer = configs?.find((s) => s.id === panelId) ?? null;

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__title">
          <Icon name="globe" size={40} />
          <div>
            <h1>{t('servers.title')}</h1>
            <p>{t('servers.subtitle')}</p>
          </div>
        </div>
        <button className="btn btn--primary" onClick={openCreate} disabled={instances.length === 0}>
          <Icon name="plus" size={18} /> {t('servers.create')}
        </button>
      </header>

      <p className="notice"><Icon name="shield" size={16} /> {t('servers.hint')}</p>
      {error && <p className="form-error" role="alert">{error}</p>}

      {configs === null ? (
        <Skeleton rows={4} />
      ) : configs.length === 0 ? (
        <Empty
          icon="globe"
          title={t('servers.empty')}
          text={t('servers.emptyHint')}
          action={
            <button className="btn btn--primary" onClick={openCreate} disabled={instances.length === 0}>
              <Icon name="plus" size={18} /> {t('servers.create')}
            </button>
          }
        />
      ) : (
        <div className="servers-grid">
          {configs.map((s) => {
            const status = statuses[s.id];
            const running = status?.running === true;
            const active = progress[s.id];
            return (
              <article className="server-card" key={s.id}>
                <div className="server-card__head">
                  <Icon name="globe" size={26} />
                  <div className="server-card__title">
                    <h2>{s.name}</h2>
                    <p>{instanceName(s.instanceId)}</p>
                  </div>
                  <span className={`badge${running ? ' badge--ok' : ''}`}>
                    {running ? t('servers.running', { port: s.port }) : t('servers.stopped')}
                  </span>
                </div>
                <div className="server-card__meta">
                  <span><Icon name="folder" size={14} /> {t('servers.world')}: {s.world}</span>
                  <span><Icon name="layers" size={14} /> {t('servers.core')}: {s.core}</span>
                  <span><Icon name="clock" size={14} /> {t('servers.version')}: {s.version || instanceVersion(s.instanceId)}</span>
                  <span><Icon name="terminal" size={14} /> {t('server.port')}: {s.port}</span>
                  <span><Icon name="copy" size={14} /> {s.sharedWorld ? t('servers.sharedYes') : t('servers.sharedNo')}</span>
                </div>
                {active && (
                  <div className="server-card__progress">
                    <p>{active.label}</p>
                    <ProgressBar fraction={active.fraction} />
                    <DownloadDetailsButton opId={`server:server:${s.id}`} />
                  </div>
                )}
                <div className="server-card__actions">
                  <button className={`btn ${running ? '' : 'btn--primary'}`} disabled={busyId === s.id} onClick={() => void (running ? stop(s) : start(s))}>
                    <Icon name={running ? 'stop' : 'play'} size={16} /> {running ? t('servers.stop') : t('servers.start')}
                  </button>
                  <button className="btn" onClick={() => setPanelId(s.id)}>
                    <Icon name="terminal" size={16} /> {t('servers.open')}
                  </button>
                  <button className="icon-btn" aria-label={t('servers.openFolder')} title={t('servers.openFolder')} onClick={() => void openFolder(s)}>
                    <Icon name="folder" size={18} />
                  </button>
                  <button className="icon-btn" aria-label={t('servers.delete')} onClick={() => setDeleteId(s.id)}>
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {draft && (
        <Modal
          title={t('servers.create')}
          onClose={() => setDraft(null)}
          footer={
            <>
              <button className="btn" onClick={() => setDraft(null)}>{t('action.cancel')}</button>
              <button className="btn btn--primary" disabled={busyId === 'new' || !draft.world || !draft.name.trim()} onClick={() => void create()}>
                {busyId === 'new' ? t('server.preparing') : t('servers.create')}
              </button>
            </>
          }
        >
          <div className="stack">
            <Field label={t('servers.name')}>
              <input className="input" value={draft.name} maxLength={64} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label={t('servers.instance')}>
              <Select className="input" value={draft.instanceId} onChange={(e) => {
                const next = instances.find((i) => i.id === e.target.value);
                setDraft({ ...draft, instanceId: e.target.value, world: '', version: next?.mcVersion || draft.version });
              }}>
                {instances.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </Select>
            </Field>
            <Field label={t('server.world')} hint={t('servers.worldHint')}>
              {worlds === null ? <Skeleton rows={1} /> : worlds.length === 0 ? (
                <p className="notice">{t('server.noWorlds')}</p>
              ) : (
                <Select className="input" value={draft.world} onChange={(e) => setDraft({ ...draft, world: e.target.value })}>
                  {worlds.map((w) => <option key={w} value={w}>{w}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t('servers.version')} hint={t('servers.versionHint')}>
              <Select className="input" value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.target.value })}>
                {!versions.some((v) => v.id === draft.version) && draft.version && <option value={draft.version}>{draft.version}</option>}
                {versions.map((v) => <option key={v.id} value={v.id}>{v.id}{v.type === 'release' ? '' : ` (${v.type})`}</option>)}
              </Select>
            </Field>
            <Field label={t('servers.core')}>
              <Select className="input" value={draft.core} onChange={(e) => setDraft({ ...draft, core: e.target.value as ServerCoreId })}>
                {SERVER_CORES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </Select>
            </Field>
            <Field label={t('server.port')}>
              <input
                className="input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={5}
                value={draft.port}
                onChange={(e) => setDraft({ ...draft, port: e.target.value.replace(/[^0-9]/g, '') })}
              />
            </Field>
            <label className="field">
              <span className="field__label">{t('servers.shared')}</span>
              <Switch checked={draft.sharedWorld} onChange={(v) => setDraft({ ...draft, sharedWorld: v })} label={t('servers.shared')} />
              <span className="field__hint">{t('servers.sharedHint')}</span>
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
          </div>
        </Modal>
      )}

      {deleteId && (
        <ConfirmModal
          title={t('servers.delete')}
          confirmLabel={t('action.delete')}
          danger
          busy={busyId === deleteId}
          onClose={() => setDeleteId(null)}
          onConfirm={() => void remove()}
        >
          {t('servers.deleteHint')}
        </ConfirmModal>
      )}

      {panelServer && (
        <ServerPanel server={panelServer} onClose={() => setPanelId(null)} onChanged={refresh} />
      )}
    </div>
  );
}
