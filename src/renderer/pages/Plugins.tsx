import { useEffect, useRef, useState } from 'react';
import { Icon } from '../components/Icon';
import { Empty, Switch } from '../components/ui';
import { useI18n } from '../i18n';
import {
  launcherProjects,
  reloadPlugins,
  setPluginEnabled,
  usePlugins,
  type PluginView,
} from '../plugins';
import { useStore } from '../store';

/** Renders the `html` contributed by a plugin and calls its optional `onMount(root)`. */
export function PluginPageView({ view }: { view: PluginView }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || !view.onMount) return;
    try {
      view.onMount(root);
    } catch {
      /* a broken plugin must not break the launcher page */
    }
  }, [view]);
  return <div className="plugin-page" ref={ref} dangerouslySetInnerHTML={{ __html: view.html }} />;
}

function PluginTabView({ view }: { view: PluginView }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || !view.onMount) return;
    try {
      view.onMount(root);
    } catch {
      /* a broken plugin must not break the launcher page */
    }
  }, [view]);
  return <div className="plugin-view" ref={ref} dangerouslySetInnerHTML={{ __html: view.html }} />;
}

export function PluginsPage() {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  const { plugins, enabled, logs } = usePlugins();
  const [projects, setProjects] = useState(launcherProjects);
  const [tab, setTab] = useState<string>('list');

  useEffect(() => {
    reloadPlugins();
  }, []);

  useEffect(() => {
    const refresh = () => setProjects(launcherProjects());
    window.addEventListener('focus', refresh);
    const id = window.setInterval(refresh, 2000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearInterval(id);
    };
  }, []);

  const activeTab = plugins.flatMap((p) => p.tabs).find((v) => v.id === tab);
  const commands = plugins.flatMap((p) => p.commands);

  const toggle = (projectId: string, on: boolean) => {
    setPluginEnabled(projectId, on);
    toast('info', on ? t('plugins.enabled') : t('plugins.disabled'));
  };

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__title">
          <Icon name="puzzle" size={40} />
          <div>
            <h1>{t('plugins.title')}</h1>
            <p>{t('plugins.subtitle')}</p>
          </div>
        </div>
        <div className="page-head__actions">
          <button className="btn" onClick={() => { reloadPlugins(); setProjects(launcherProjects()); }}>
            <Icon name="refresh" size={14} /> {t('plugins.reload')}
          </button>
        </div>
      </header>

      <div className="plugin-layout">
        <aside className="plugin-sidebar">
          <button className={`plugin-nav${tab === 'list' ? ' is-active' : ''}`} onClick={() => setTab('list')}>
            <Icon name="layers" size={15} /> {t('plugins.installed')}
          </button>
          {plugins.flatMap((p) => p.tabs.map((view) => ({ plugin: p, view }))).map(({ plugin, view }) => (
            <button
              key={`${plugin.id}:${view.id}`}
              className={`plugin-nav${tab === view.id ? ' is-active' : ''}`}
              onClick={() => setTab(view.id)}
            >
              <Icon name={view.icon} size={15} /> {view.title}
            </button>
          ))}
          <button className={`plugin-nav${tab === 'log' ? ' is-active' : ''}`} onClick={() => setTab('log')}>
            <Icon name="terminal" size={15} /> {t('plugins.log')}
          </button>
        </aside>

        <section className="plugin-main">
          {tab === 'list' && (
            <>
              {commands.length > 0 && (
                <div className="plugin-commands">
                  {commands.map((cmd, i) => (
                    <button
                      key={`${cmd.id}-${i}`}
                      className="btn btn--sm"
                      onClick={() => {
                        try {
                          cmd.run();
                        } catch (e) {
                          toast('error', e instanceof Error ? e.message : String(e));
                        }
                      }}
                    >
                      <Icon name="play" size={13} /> {cmd.title}
                    </button>
                  ))}
                </div>
              )}
              {projects.length === 0 && plugins.length === 0 ? (
                <Empty icon="puzzle" title={t('plugins.empty')} text={t('plugins.emptyHint')} />
              ) : (
                <div className="plugin-grid">
                  {projects.map((project) => {
                    const loaded = plugins.find((p) => p.projectId === project.id);
                    const on = enabled.includes(project.id);
                    return (
                      <div className="plugin-card" key={project.id}>
                        <div className="plugin-card__head">
                          <Icon name="puzzle" size={18} />
                          <div>
                            <strong>{loaded?.name ?? project.name}</strong>
                            <span className="muted">v{loaded?.version ?? '0.1.0'}</span>
                          </div>
                          <Switch
                            checked={on}
                            label={on ? t('plugins.disable') : t('plugins.enable')}
                            onChange={(v) => toggle(project.id, v)}
                          />
                        </div>
                        {loaded?.error ? (
                          <p className="plugin-card__error">{loaded.error}</p>
                        ) : (
                          <p className="muted">{t('plugins.tabsCount', { count: loaded?.tabs.length ?? 0 })}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {activeTab && <PluginTabView view={activeTab} />}

          {tab === 'log' && (
            <div className="plugin-log">
              {logs.length === 0 ? (
                <p className="muted">{t('plugins.logEmpty')}</p>
              ) : (
                logs.map((line, i) => (
                  <div className="plugin-log__row" key={i}>
                    <span className="plugin-log__time">{new Date(line.at).toLocaleTimeString()}</span>
                    <span className="plugin-log__name">[{line.pluginId}]</span>
                    <span>{line.text}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
