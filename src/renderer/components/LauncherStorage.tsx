import { useCallback, useEffect, useState } from 'react';
import type { StorageTarget, StorageUsage } from '../../shared/types';
import { call, errMsg } from '../api';
import { crashReportsEnabled, setCrashReports } from '../crashReports';
import { useI18n } from '../i18n';
import { activeOp, useStore } from '../store';
import { Icon } from './Icon';
import { Switch } from './ui';

type Sub = 'overview' | 'clean' | 'keep';
const SUBS: Sub[] = ['overview', 'clean', 'keep'];

function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = bytes > 0 ? Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024))) : 0;
  return `${(bytes / 1024 ** i).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

export function LauncherStorage() {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  // a download in progress writes into the cache, so cleaning waits for it
  const busy = useStore((s) => !!activeOp(s.ops));
  const [sub, setSub] = useState<Sub>('overview');
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<StorageTarget | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [reports, setReports] = useState(crashReportsEnabled);

  const load = useCallback(async () => {
    setError(null);
    setUsage(null);
    try {
      setUsage(await call('storage:usage'));
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const clean = async (target: StorageTarget) => {
    if (confirm !== target) return setConfirm(target);
    setConfirm(null);
    setCleaning(true);
    try {
      const { freed } = await call('storage:clean', { target });
      toast('ok', t('storage.freed', { size: formatSize(freed) }));
      await load();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setCleaning(false);
    }
  };

  const row = (id: keyof StorageUsage, target?: StorageTarget) => (
    <div key={id} className="row row--between">
      <span>
        {t(`storage.${id}`)}
        <small className="muted" style={{ display: 'block' }}>{t(`storage.${id}Hint`)}</small>
      </span>
      <span className="row">
        <strong>{formatSize(usage![id] as number)}</strong>
        {target && (
          <button type="button" className="btn btn--sm" disabled={busy || cleaning || !usage![id]} onClick={() => void clean(target)}>
            {t(confirm === target ? 'storage.confirm' : 'storage.clean')}
          </button>
        )}
      </span>
    </div>
  );

  return (
    <section className="pcard pcard--wide settings-card">
      <h3><span className="settings-card__icon"><Icon name="cube" size={16} /></span> {t('settings.tabLauncher')}</h3>
      <div className="stack">
        <div className="row row--between">
          <span>
            {t('crash.title')}
            <small className="muted" style={{ display: 'block' }}>{t('crash.hint')}</small>
          </span>
          <Switch checked={reports} label={t('crash.title')} onChange={(v) => { setReports(v); setCrashReports(v); }} />
        </div>
        <div className="tabs" role="tablist">
          {SUBS.map((x) => (
            <button key={x} type="button" role="tab" aria-selected={sub === x} className={`tab${sub === x ? ' is-on' : ''}`} onClick={() => { setSub(x); setConfirm(null); }}>
              {t(`storage.tab.${x}`)}
            </button>
          ))}
        </div>
        {error && <p className="muted" role="alert">{error}</p>}
        {!usage && !error && <p className="muted" role="status">{t('storage.counting')}</p>}
        {usage && sub === 'overview' && <>
          {row('total')}
          {(['instances', 'shared', 'cache', 'updates', 'logs', 'other'] as const).map((id) => row(id))}
          <p className="muted mono">{usage.dir}</p>
        </>}
        {usage && sub === 'clean' && <>
          {busy && <p className="muted">{t('storage.busy')}</p>}
          {row('cache', 'cache')}
          {row('updates', 'updates')}
          {row('logs', 'logs')}
        </>}
        {usage && sub === 'keep' && <>
          <p className="muted">{t('storage.keepNote')}</p>
          {row('instances')}
          {row('shared')}
        </>}
        <button type="button" className="btn btn--sm" disabled={!usage && !error} onClick={() => void load()}>
          <Icon name="refresh" size={14} /> {t('storage.refresh')}
        </button>
      </div>
    </section>
  );
}
