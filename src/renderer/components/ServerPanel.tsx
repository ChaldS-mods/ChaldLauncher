import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { LocalServerStatus, McVersionEntry, ServerConfig, ServerStats } from '../../shared/types';
import { SERVER_CORES } from '../../shared/types';
import { SERVER_PRESETS } from '../../shared/serverConfig';
import { call, errMsg, on } from '../api';
import { useI18n } from '../i18n';
import { useStore } from '../store';
import { Icon } from './Icon';
import { Field, Modal, ProgressBar, Select } from './ui';

type Tab = 'console' | 'stats' | 'limits' | 'config';

type ConfigFile = { name: string; content: string };

type LimitsDraft = {
  name: string;
  version: string;
  port: string;
  cpuLimit: string;
  memoryLimitMb: string;
  diskLimitGb: string;
};

const LOG_LIMIT = 400;

function draftFrom(server: ServerConfig): LimitsDraft {
  return {
    name: server.name,
    version: server.version ?? '',
    port: String(server.port),
    cpuLimit: server.cpuLimit == null ? '' : String(server.cpuLimit),
    memoryLimitMb: server.memoryLimitMb == null ? '' : String(server.memoryLimitMb),
    diskLimitGb: server.diskLimitGb == null ? '' : String(server.diskLimitGb),
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days) return `${days}d ${hours}h ${minutes}m`;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function Meter({ icon, label, value, limit, fraction, showBar = true }: {
  icon: string;
  label: string;
  value: string;
  limit: string;
  fraction: number;
  showBar?: boolean;
}) {
  const filled = clamp01(fraction);
  return (
    <div className="server-panel__meter">
      <div className="server-panel__meter-head">
        <span className="server-panel__meter-label"><Icon name={icon} size={15} /> {label}</span>
        <strong>{value}</strong>
      </div>
      <div className="server-panel__meter-track">
        {showBar && <span style={{ width: `${Math.round(filled * 100)}%` }} />}
      </div>
      <div className="server-panel__meter-foot">
        <span>{showBar ? `${Math.round(filled * 100)}%` : '—'}</span>
        <span>{limit}</span>
      </div>
    </div>
  );
}

/** Live control panel for one persistent server: console, resource stats and editable limits. */
export function ServerPanel({ server, onClose, onChanged }: {
  server: ServerConfig;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  const [tab, setTab] = useState<Tab>('console');
  const [logs, setLogs] = useState<string[]>([]);
  const [stats, setStats] = useState<ServerStats | null>(null);
  const [versions, setVersions] = useState<McVersionEntry[]>([]);
  const [status, setStatus] = useState<LocalServerStatus | null>(null);
  const [command, setCommand] = useState('');
  const [draft, setDraft] = useState<LimitsDraft>(() => draftFrom(server));
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoscroll, setAutoscroll] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [configFiles, setConfigFiles] = useState<ConfigFile[] | null>(null);
  const [configName, setConfigName] = useState('');
  const [configText, setConfigText] = useState('');
  const [configBusy, setConfigBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  const running = status?.running === true;
  const coreLabel = SERVER_CORES.find((c) => c.id === server.core)?.label ?? server.core;

  const loadStats = useCallback(async () => {
    setStats(await call('servers:stats', { id: server.id }));
  }, [server.id]);

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await call('servers:status', { id: server.id }));
    } catch {
      setStatus(null);
    }
  }, [server.id]);

  useEffect(() => {
    let alive = true;
    void call('versions:minecraft', { refresh: false })
      .then((list) => { if (alive) setVersions(list); })
      .catch(() => { if (alive) setVersions([]); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    void call('servers:logs', { id: server.id })
      .then((lines) => { if (alive) setLogs(lines.slice(-LOG_LIMIT)); })
      .catch(() => { if (alive) setLogs([]); });
    const off = on('server:log', (event) => {
      if (event.serverId !== server.id) return;
      setLogs((prev) => [...prev, event.line].slice(-LOG_LIMIT));
    });
    return () => { alive = false; off(); };
  }, [server.id]);

  useEffect(() => {
    void loadStatus();
    const off = on('server:status', (event) => {
      if (event.serverId === server.id) void loadStatus();
    });
    return off;
  }, [loadStatus, server.id]);

  useEffect(() => {
    void loadStats().catch(() => setStats(null));
    const off = on('server:stats', (event) => {
      if (event.serverId === server.id) setStats(event);
    });
    const timer = window.setInterval(() => { void loadStats().catch(() => undefined); }, 2000);
    return () => { off(); window.clearInterval(timer); };
  }, [loadStats, server.id]);

  useEffect(() => {
    if (!autoscroll || tab !== 'console') return;
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs, tab, autoscroll]);

  useEffect(() => {
    setDraft(draftFrom(server));
  }, [server.id, server.name, server.version, server.port, server.cpuLimit, server.memoryLimitMb, server.diskLimitGb]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const line = command.trim();
    if (!line || sending) return;
    setSending(true);
    try {
      await call('servers:command', { id: server.id, command: line });
      setCommand('');
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setSending(false);
    }
  };

  const control = async (action: 'start' | 'stop' | 'restart') => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action !== 'start') await call('servers:stop', { id: server.id });
      if (action !== 'stop') await call('servers:host', { id: server.id });
      await loadStatus();
      void loadStats().catch(() => undefined);
      await onChanged();
    } catch (e) {
      const message = errMsg(e);
      setError(message);
      toast('error', message);
    } finally {
      setBusy(false);
    }
  };

  const refreshStats = async () => {
    try {
      await loadStats();
    } catch (e) {
      toast('error', errMsg(e));
    }
  };

  const loadConfigs = useCallback(async () => {
    const files = await call('servers:configFiles', { id: server.id });
    setConfigFiles(files);
    setConfigName((prev) => {
      if (prev && files.some((f) => f.name === prev)) {
        setConfigText(files.find((f) => f.name === prev)!.content);
        return prev;
      }
      const first = files[0];
      setConfigText(first?.content ?? '');
      return first?.name ?? '';
    });
  }, [server.id]);

  useEffect(() => {
    if (tab !== 'config') return;
    let alive = true;
    void call('servers:configFiles', { id: server.id })
      .then((files) => {
        if (!alive) return;
        setConfigFiles(files);
        setConfigName((prev) => {
          const chosen = prev && files.some((f) => f.name === prev) ? prev : (files[0]?.name ?? '');
          setConfigText(files.find((f) => f.name === chosen)?.content ?? '');
          return chosen;
        });
      })
      .catch((e) => { if (alive) toast('error', errMsg(e)); });
    return () => { alive = false; };
  }, [tab, server.id, toast]);

  const selectConfig = (name: string) => {
    const file = configFiles?.find((f) => f.name === name);
    if (!file) return;
    setConfigName(name);
    setConfigText(file.content);
  };

  const saveConfig = async () => {
    if (!configName || configBusy) return;
    setConfigBusy(true);
    try {
      await call('servers:writeConfig', { id: server.id, file: configName, content: configText });
      setConfigFiles((prev) => prev?.map((f) => f.name === configName ? { ...f, content: configText } : f) ?? null);
      toast('ok', t('servers.configSaved'));
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setConfigBusy(false);
    }
  };

  const applyPreset = async (id: string) => {
    if (configBusy) return;
    setConfigBusy(true);
    try {
      await call('servers:applyPreset', { id: server.id, preset: id });
      await loadConfigs();
      toast('ok', t('servers.presetApplied'));
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setConfigBusy(false);
    }
  };

  const sync = async (force: boolean) => {
    if (syncBusy) return;
    setSyncBusy(true);
    try {
      const result = await call('servers:sync', { id: server.id, force });
      toast('ok', t('servers.syncDone', {
        copied: String(result.copied), updated: String(result.updated),
        preserved: String(result.preserved), removed: String(result.removed),
      }));
      if (tab === 'config') await loadConfigs();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setSyncBusy(false);
    }
  };

  const copyLogs = async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(logs.join('\n'));
        ok = true;
      }
    } catch {
      ok = false;
    }
    toast(ok ? 'ok' : 'error', ok ? t('console.copied') : t('console.copyFail'));
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const name = draft.name.trim();
    if (!name || name.length > 64) {
      setError(t('servers.name'));
      return;
    }
    const port = Number(draft.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setError(t('server.port'));
      return;
    }
    const parseLimit = (raw: string, min: number, max: number, label: string): number | null => {
      if (!raw.trim()) return null;
      const value = Number(raw);
      if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${label}: ${min}–${max}`);
      return value;
    };
    try {
      const cpuLimit = parseLimit(draft.cpuLimit, 1, 100, t('servers.cpu'));
      const memoryLimitMb = parseLimit(draft.memoryLimitMb, 512, 65536, t('servers.ram'));
      const diskLimitGb = parseLimit(draft.diskLimitGb, 1, 4096, t('servers.disk'));
      setError(null);
      setSaving(true);
      await call('servers:update', { id: server.id, name, version: draft.version || undefined, port, cpuLimit, memoryLimitMb, diskLimitGb });
      toast('ok', t('servers.saved'));
      await onChanged();
      void loadStats().catch(() => undefined);
    } catch (e) {
      const message = errMsg(e);
      setError(message);
      toast('error', message);
    } finally {
      setSaving(false);
    }
  };

  const tabs: { id: Tab; label: string; icon: string }[] = [
    { id: 'console', label: t('servers.panelConsole'), icon: 'terminal' },
    { id: 'stats', label: t('servers.panelStats'), icon: 'bolt' },
    { id: 'limits', label: t('servers.panelLimits'), icon: 'gear' },
    { id: 'config', label: t('servers.tabConfig'), icon: 'folder' },
  ];

  const resourceMeters = (
    <>
      {stats?.limitStopped && (
        <p className="notice"><Icon name="alert" size={16} /> {t('servers.limitStopped')}</p>
      )}
      <Meter
        icon="bolt"
        label={t('servers.cpu')}
        value={`${(stats?.cpuPercent ?? 0).toFixed(1)}%`}
        limit={stats?.cpuLimit == null ? t('servers.unlimited') : `${stats.cpuLimit}%`}
        fraction={(stats?.cpuPercent ?? 0) / (stats?.cpuLimit ?? 100)}
      />
      <Meter
        icon="layers"
        label={t('servers.ram')}
        value={`${Math.round(stats?.memoryMb ?? 0)} MiB`}
        limit={stats?.memoryLimitMb == null ? t('servers.unlimited') : `${stats.memoryLimitMb} MiB`}
        fraction={stats?.memoryLimitMb ? (stats?.memoryMb ?? 0) / stats.memoryLimitMb : 0}
        showBar={stats?.memoryLimitMb != null}
      />
      <Meter
        icon="folder"
        label={t('servers.disk')}
        value={`${((stats?.diskBytes ?? 0) / 1048576).toFixed(1)} MiB`}
        limit={stats?.diskLimitBytes == null ? t('servers.unlimited') : `${(stats.diskLimitBytes / 1073741824).toFixed(1)} GiB`}
        fraction={stats?.diskLimitBytes ? (stats?.diskBytes ?? 0) / stats.diskLimitBytes : 0}
        showBar={stats?.diskLimitBytes != null}
      />
      <div className="server-panel__uptime">
        <span><Icon name="clock" size={15} /> {t('servers.uptime')}</span>
        <strong>{formatUptime(stats?.uptimeSec ?? 0)}</strong>
      </div>
      {!stats && <p className="server-panel__hint">{t('servers.noStats')}</p>}
    </>
  );

  return (
    <Modal
      wide
      className="modal--server"
      title={`${server.name} · ${t('servers.panelTitle')}`}
      onClose={onClose}
    >
      <div className="server-panel">
        <header className="server-panel__head">
          <div className="server-panel__identity">
            <div className="server-panel__badges">
              <span className={`badge${running ? ' badge--ok' : ''}`}>
                {running ? t('servers.running', { port: status?.port ?? server.port }) : t('servers.stopped')}
              </span>
              <span className="server-panel__tag">{coreLabel}</span>
              <span className="server-panel__tag">{server.version || t('servers.versionInstance')}</span>
            </div>
            <span className="server-panel__world"><Icon name="folder" size={14} /> {server.world}</span>
          </div>
          <div className="server-panel__power">
            <button className="btn server-panel__start" disabled={busy || running} onClick={() => void control('start')}>
              <Icon name="play" size={15} /> {t('servers.start')}
            </button>
            <button className="btn" disabled={busy || !running} onClick={() => void control('restart')}>
              <Icon name="refresh" size={15} /> {t('servers.restart')}
            </button>
            <button className="btn btn--stop" disabled={busy || !running} onClick={() => void control('stop')}>
              <Icon name="stop" size={15} /> {t('servers.stop')}
            </button>
          </div>
        </header>

        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="server-panel__layout">
          <div className="server-panel__main">
            <div className="tabs server-panel__tabs" role="tablist">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  className={`tab${tab === item.id ? ' is-on' : ''}`}
                  onClick={() => { setTab(item.id); setError(null); }}
                >
                  <Icon name={item.icon} size={15} /> {item.label}
                </button>
              ))}
            </div>

            {tab === 'console' && (
              <section className="server-panel__console">
                <div className="server-panel__toolbar">
                  <span className="server-panel__toolbar-title"><Icon name="terminal" size={15} /> {t('servers.panelConsole')}</span>
                  <div className="server-panel__toolbar-actions">
                    <button className="btn btn--sm" onClick={() => setLogs([])} aria-label={t('action.clear')} title={t('action.clear')}>
                      <Icon name="x" size={14} /> {t('action.clear')}
                    </button>
                    <button className="btn btn--sm" onClick={() => void copyLogs()} aria-label={t('action.copy')} title={t('action.copy')}>
                      <Icon name="copy" size={14} /> {t('action.copy')}
                    </button>
                    <button
                      className={`btn btn--sm${autoscroll ? ' is-on' : ''}`}
                      aria-pressed={autoscroll}
                      onClick={() => setAutoscroll(!autoscroll)}
                      title={t('console.follow')}
                    >
                      <Icon name="down" size={14} /> {t('console.follow')}
                    </button>
                  </div>
                </div>
                <pre ref={logRef} className="mono server-panel__log">{logs.join('\n') || t('servers.noLogs')}</pre>
                <form className="server-panel__command" onSubmit={(e) => void send(e)}>
                  <span className="server-panel__prompt" aria-hidden="true">&gt;</span>
                  <input
                    className="input grow"
                    type="text"
                    value={command}
                    placeholder={t('servers.commandPlaceholder')}
                    aria-label={t('servers.commandPlaceholder')}
                    onChange={(e) => setCommand(e.target.value)}
                  />
                  <button className="btn btn--primary" type="submit" disabled={sending || !command.trim()}>
                    <Icon name="send" size={15} /> {t('servers.send')}
                  </button>
                </form>
              </section>
            )}

            {tab === 'stats' && (
              <section className="server-panel__stats">
                {stats ? (
                  <div className="server-panel__grid">
                    {resourceMeters}
                  </div>
                ) : (
                  <p className="notice"><Icon name="alert" size={16} /> {t('servers.noStats')}</p>
                )}
              </section>
            )}

            {tab === 'limits' && (
              <form className="stack server-panel__settings" onSubmit={(e) => void save(e)}>
                <div className="server-panel__form-grid">
                  <Field label={t('servers.name')}>
                    <input
                      className="input"
                      type="text"
                      maxLength={64}
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    />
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
                  <Field label={t('servers.version')} hint={t('servers.versionHint')}>
                    <Select className="input" value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.target.value })}>
                      <option value="">{t('servers.versionInstance')}</option>
                      {draft.version && !versions.some((v) => v.id === draft.version) && <option value={draft.version}>{draft.version}</option>}
                      {versions.map((v) => <option key={v.id} value={v.id}>{v.id}</option>)}
                    </Select>
                  </Field>
                  <Field label={t('servers.cpu')} hint={t('servers.limitCpuHint')}>
                    <input
                      className="input"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={draft.cpuLimit}
                      onChange={(e) => setDraft({ ...draft, cpuLimit: e.target.value.replace(/[^0-9]/g, '') })}
                    />
                  </Field>
                  <Field label={t('servers.ram')} hint={t('servers.limitMemHint')}>
                    <input
                      className="input"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={draft.memoryLimitMb}
                      onChange={(e) => setDraft({ ...draft, memoryLimitMb: e.target.value.replace(/[^0-9]/g, '') })}
                    />
                  </Field>
                  <Field label={t('servers.disk')} hint={t('servers.limitDiskHint')}>
                    <input
                      className="input"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={draft.diskLimitGb}
                      onChange={(e) => setDraft({ ...draft, diskLimitGb: e.target.value.replace(/[^0-9]/g, '') })}
                    />
                  </Field>
                </div>
                <div className="server-panel__form-foot">
                  <button className="btn btn--primary" type="submit" disabled={saving}>
                    {saving ? '…' : t('action.save')}
                  </button>
                </div>
              </form>
            )}

            {tab === 'config' && (
              <section className="stack server-panel__config">
                <div className="server-panel__config-head">
                  <p className="muted">{t('servers.configHint')}</p>
                  <div className="row row--wrap">
                    <button className="btn btn--sm" disabled={syncBusy} onClick={() => void sync(false)}>
                      <Icon name="refresh" size={14} /> {t('servers.sync')}
                    </button>
                    <button className="btn btn--sm" disabled={syncBusy} onClick={() => void sync(true)} title={t('servers.syncForce')}>
                      <Icon name="down" size={14} /> {t('servers.syncForce')}
                    </button>
                  </div>
                </div>

                <div className="server-panel__presets">
                  <span className="field__label">{t('servers.presets')}</span>
                  <div className="row row--wrap">
                    {SERVER_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="btn btn--sm"
                        disabled={configBusy}
                        title={t(preset.hintKey)}
                        onClick={() => void applyPreset(preset.id)}
                      >
                        {t(preset.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>

                {configFiles === null ? (
                  <p className="muted">…</p>
                ) : configFiles.length === 0 ? (
                  <p className="notice">{t('servers.configEmpty')}</p>
                ) : (
                  <>
                    <Field label={t('servers.config')}>
                      <Select className="input" value={configName} onChange={(e) => selectConfig(e.target.value)}>
                        {configFiles.map((file) => <option key={file.name} value={file.name}>{file.name}</option>)}
                      </Select>
                    </Field>
                    <textarea
                      className="input mono server-panel__config-text"
                      spellCheck={false}
                      value={configText}
                      onChange={(e) => setConfigText(e.target.value)}
                      aria-label={configName}
                    />
                    <div className="row row--between">
                      <span className="muted">{configName}</span>
                      <button className="btn btn--primary" disabled={configBusy || !configName} onClick={() => void saveConfig()}>
                        {t('servers.configSave')}
                      </button>
                    </div>
                  </>
                )}
              </section>
            )}
          </div>

          <aside className="server-panel__aside">
            <div className="server-panel__aside-head">
              <span><Icon name="bolt" size={15} /> {t('servers.panelStats')}</span>
              <button className="icon-btn" onClick={() => void refreshStats()} aria-label={t('action.refresh')} title={t('action.refresh')}>
                <Icon name="refresh" size={15} />
              </button>
            </div>
            <div className="server-panel__meters">{resourceMeters}</div>
            <div className="server-panel__details">
              <div><span>{t('server.port')}</span><strong>{server.port}</strong></div>
              <div><span>{t('servers.core')}</span><strong>{coreLabel}</strong></div>
              <div><span>{t('servers.version')}</span><strong>{server.version || t('servers.versionInstance')}</strong></div>
            </div>
          </aside>
        </div>
      </div>
    </Modal>
  );
}
