import { useCallback, useEffect, useRef, useState } from 'react';
import type { ArchiveAnalysis } from '../../shared/archive';
import type { ChaldFriendsList, ContentEntry, InstanceView, ModrinthHit, SkinEntry } from '../../shared/types';
import { mcHeadUrl } from '../../shared/types';
import { call, errMsg } from '../api';
import { useI18n } from '../i18n';
import { useStore } from '../store';
import { kindLabel, loaderText, stateText } from '../util';
import { ArchiveDialog } from './ArchiveDialog';
import { Icon } from './Icon';
import { InstanceDialogs, instanceMenuItems, type InstanceDialog } from './InstanceMenu';
import { SkinPreview } from './SkinPreview';
import { ConfirmModal, Cover, Empty, Menu, Skeleton, Switch } from './ui';

/* ==========================================================================
   In-place panels of the home stage. They intentionally reuse the same IPC
   calls as the full pages, so the user can act without leaving the home tab.
   ========================================================================== */

/** All builds: select, play, stop or install right from the home screen. */
export function InstancesPanel({ onPlay }: { onPlay: () => void }) {
  const { t } = useI18n();
  const instances = useStore((s) => s.instances);
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const openWizard = useStore((s) => s.openWizard);
  const play = useStore((s) => s.play);
  const stop = useStore((s) => s.stop);
  const install = useStore((s) => s.install);
  const [dialog, setDialog] = useState<InstanceDialog>(null);

  return (
    <div className="home-panel">
      <div className="home-pop__bar">
        <p className="muted grow">{t('home.sheet.instancesHint')}</p>
        <button className="btn btn--primary" onClick={() => openWizard()}>
          <Icon name="plus" size={16} /> {t('home.create')}
        </button>
      </div>

      {instances.length === 0 ? (
        <Empty
          icon="cube"
          title={t('home.noInstances')}
          text={t('home.noInstancesHint')}
          action={
            <button className="btn btn--primary" onClick={() => openWizard()}>
              <Icon name="plus" size={18} /> {t('home.create')}
            </button>
          }
        />
      ) : (
        <ul className="home-inst" aria-label={t('home.allInstances')}>
          {instances.map((i) => (
            <InstanceRow
              key={i.id}
              inst={i}
              selected={i.id === selectedId}
              onSelect={() => select(i.id)}
              onPlay={() => {
                onPlay();
                void play(i.id);
              }}
              onStop={() => void stop(i.id)}
              onInstall={() => void install(i.id)}
              openDialog={setDialog}
            />
          ))}
        </ul>
      )}

      <InstanceDialogs dialog={dialog} close={() => setDialog(null)} />
    </div>
  );
}

function InstanceRow({
  inst,
  selected,
  onSelect,
  onPlay,
  onStop,
  onInstall,
  openDialog,
}: {
  inst: InstanceView;
  selected: boolean;
  onSelect: () => void;
  onPlay: () => void;
  onStop: () => void;
  onInstall: () => void;
  openDialog: (d: InstanceDialog) => void;
}) {
  const { t } = useI18n();
  const busy = inst.state === 'installing';
  const state = inst.running ? t('status.running') : stateText(inst.state, t);

  return (
    <li className={`home-inst__row${selected ? ' is-selected' : ''}`}>
      <button className="home-inst__main" onClick={onSelect} aria-pressed={selected}>
        <Cover inst={inst} className="home-inst__cover" />
        <span className="home-inst__text">
          <strong>{inst.name}</strong>
          <small>{kindLabel(inst.kind, t)} · {loaderText(inst)} · {inst.mcVersion}</small>
          <span className={`home-inst__state is-${inst.running ? 'running' : inst.state}`}>{state}</span>
        </span>
      </button>
      <span className="home-inst__actions">
        {inst.running ? (
          <button className="btn btn--sm btn--stop" onClick={onStop}>
            <Icon name="stop" size={15} /> {t('action.stop')}
          </button>
        ) : inst.state === 'ready' ? (
          <button className="btn btn--sm btn--primary" onClick={onPlay}>
            <Icon name="play" size={15} /> {t('action.play')}
          </button>
        ) : (
          <button className="btn btn--sm" disabled={busy} onClick={onInstall}>
            <Icon name="download" size={15} /> {busy ? t('state.installing') : t('action.install')}
          </button>
        )}
        <Menu items={instanceMenuItems(inst, openDialog)} />
      </span>
    </li>
  );
}

/** Mods of the selected build: toggle, add, open the folder, remove. */
export function ModsPanel() {
  const { t } = useI18n();
  const instances = useStore((s) => s.instances);
  const selectedId = useStore((s) => s.selectedId);
  const select = useStore((s) => s.select);
  const toast = useStore((s) => s.toast);
  const refreshInstances = useStore((s) => s.refreshInstances);
  const openWizard = useStore((s) => s.openWizard);
  const inst = instances.find((i) => i.id === selectedId) ?? null;
  const id = inst?.id ?? null;
  const locked = !!inst && (inst.running || inst.state === 'installing');

  const [items, setItems] = useState<ContentEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'installed' | 'download'>('installed');
  const [confirm, setConfirm] = useState<ContentEntry | null>(null);
  const [pending, setPending] = useState<ArchiveAnalysis | null>(null);

  const load = useCallback(async () => {
    if (!id) {
      setItems([]);
      return;
    }
    try {
      setItems(await call('content:list', { id, kind: 'mods' }));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
      setItems([]);
    }
  }, [id]);

  useEffect(() => {
    setItems(null);
    setConfirm(null);
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await load();
      void refreshInstances();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (!inst) return;
    setBusy(true);
    try {
      const r = await call('content:add', { id: inst.id, paths: null });
      if (r.imported > 0 || r.skipped > 0) {
        toast(r.imported > 0 ? 'ok' : 'info', r.skipped > 0 ? t('archive.addedSkipped', { n: r.imported, s: r.skipped }) : t('archive.added', { n: r.imported }));
      }
      for (const m of r.errors) toast('error', m);
      if (r.pending.length) setPending(r.pending[0] ?? null);
      await load();
      void refreshInstances();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (!inst) {
    return (
      <div className="home-panel">
        <Empty
          icon="puzzle"
          title={t('instances.notSelected')}
          text={t('content.selectFirst')}
          action={
            <button className="btn btn--primary" onClick={() => openWizard()}>
              <Icon name="plus" size={18} /> {t('home.create')}
            </button>
          }
        />
      </div>
    );
  }

  return (
    <div className="home-panel">
      <div className="home-pop__bar">
        <select className="input input--auto" aria-label={t('instances.title')} value={inst.id} onChange={(e) => select(e.target.value)}>
          {instances.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </select>
        {tab === 'installed' && (
          <>
            <span className="grow" />
            <button className="btn" onClick={() => void call('content:openFolder', { id: inst.id, kind: 'mods' }).catch((e) => toast('error', errMsg(e)))}>
              <Icon name="folder" size={16} /> {t('instances.openFolder')}
            </button>
            <button className="btn btn--primary" disabled={busy || locked} onClick={() => void add()}>
              <Icon name="plus" size={16} /> {t('mods.add')}
            </button>
          </>
        )}
      </div>

      <div className="segmented" role="tablist" aria-label={t('nav.mods')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'installed'}
          className={tab === 'installed' ? 'is-on' : ''}
          onClick={() => setTab('installed')}
        >
          {t('home.modsTab.installed')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'download'}
          className={tab === 'download' ? 'is-on' : ''}
          onClick={() => setTab('download')}
        >
          <Icon name="download" size={14} /> {t('home.modsTab.download')}
        </button>
      </div>

      {locked && (
        <p className="notice">
          <Icon name="alert" size={16} /> {inst.running ? t('status.running') : t('state.installing')}
        </p>
      )}

      {tab === 'download' ? (
        <ModDownloader inst={inst} locked={locked} vanilla={inst.loader.type === 'vanilla'} onInstalled={() => void load()} />
      ) : (
        <>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          {items === null ? (
            <Skeleton rows={4} />
          ) : items.length === 0 ? (
            <Empty icon="puzzle" title={t('mods.empty')} text={t('instances.noModsHint')} />
          ) : (
            <ul className="clist">
              <li className="clist__count muted">
                {items.length} • {items.filter((x) => x.enabled).length}
              </li>
              {items.map((it) => (
                <li key={it.file} className={`crow${it.enabled ? '' : ' is-off'}`}>
                  {it.iconDataUrl ? (
                    <img className="crow__icon" src={it.iconDataUrl} alt="" />
                  ) : (
                    <span className="crow__icon crow__icon--ph">
                      <Icon name="puzzle" size={22} />
                    </span>
                  )}
                  <div className="grow">
                    <strong>{it.name}</strong>
                    <p className="muted">{[it.version, it.isDir ? 'dir' : null].filter(Boolean).join(' • ')}</p>
                    {it.warning && (
                      <p className="crow__warn">
                        <Icon name="alert" size={14} /> {it.warning}
                      </p>
                    )}
                  </div>
                  <Switch
                    checked={it.enabled}
                    disabled={busy || locked}
                    label={it.name}
                    onChange={() => void run(async () => call('content:toggle', { id: inst.id, kind: 'mods', file: it.file }))}
                  />
                  <button className="icon-btn" disabled={busy || locked} aria-label={t('action.delete')} onClick={() => setConfirm(it)}>
                    <Icon name="trash" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {confirm && (
        <ConfirmModal
          title={t('action.delete')}
          confirmLabel={t('action.delete')}
          danger
          busy={busy}
          onConfirm={() =>
            void run(async () => {
              await call('content:remove', { id: inst.id, kind: 'mods', file: confirm.file, confirm: true });
              setConfirm(null);
            })
          }
          onClose={() => setConfirm(null)}
        >
          <p>
            <strong>{confirm.name}</strong>
          </p>
        </ConfirmModal>
      )}
      {pending && (
        <ArchiveDialog
          key={pending.token}
          analysis={pending}
          instanceId={inst.id}
          onClose={(r) => {
            setPending(null);
            if (r) {
              toast('ok', t('archive.done', { mods: r.mods, other: r.other, skipped: r.skipped }));
              void load();
              void refreshInstances();
            }
          }}
        />
      )}
    </div>
  );
}

/** Modrinth search + one-click install right inside the home Mods panel. */
function ModDownloader({ inst, locked, vanilla, onInstalled }: { inst: InstanceView; locked: boolean; vanilla: boolean; onInstalled: () => void }) {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  const refreshInstances = useStore((s) => s.refreshInstances);
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ModrinthHit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [installed, setInstalled] = useState<Set<string>>(new Set());
  const seq = useRef(0);

  useEffect(() => {
    const id = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(id);
  }, [text]);

  const search = useCallback(
    async (offset: number) => {
      if (vanilla) {
        setHits([]);
        return;
      }
      const my = ++seq.current;
      if (offset === 0) setHits(null);
      try {
        const r = await call('modrinth:search', {
          query,
          type: 'mod',
          mcVersion: inst.mcVersion,
          loader: inst.loader.type === 'vanilla' ? null : inst.loader.type,
          sort: 'downloads',
          offset,
        });
        if (my !== seq.current) return;
        setHits((prev) =>
          offset === 0 ? r.hits : [...(prev ?? []), ...r.hits.filter((h) => !(prev ?? []).some((p) => p.id === h.id))],
        );
        setTotal(r.total);
        setError(null);
      } catch (e) {
        if (my !== seq.current) return;
        setError(errMsg(e));
        if (offset === 0) setHits([]);
      } finally {
        if (my === seq.current) setMore(false);
      }
    },
    [query, inst.mcVersion, inst.loader.type, vanilla],
  );

  useEffect(() => {
    void search(0);
  }, [search, inst.id]);

  const loadInstalled = useCallback(async () => {
    try {
      setInstalled(new Set(await call('modrinth:installed', { id: inst.id, kind: 'mod' })));
    } catch {
      setInstalled(new Set());
    }
  }, [inst.id]);
  useEffect(() => {
    void loadInstalled();
  }, [loadInstalled]);

  const install = async (hit: ModrinthHit) => {
    setBusy(hit.id);
    try {
      await call('modrinth:install', { id: inst.id, projectId: hit.id, kind: 'mod' });
      toast('ok', hit.title);
      onInstalled();
      void refreshInstances();
      void loadInstalled();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const count = (n: number) => n.toLocaleString();

  return (
    <div className="home-panel">
      <input
        className="input"
        type="search"
        value={text}
        placeholder={t('home.modsSearch')}
        aria-label={t('home.modsSearch')}
        onChange={(e) => setText(e.target.value)}
      />

      {vanilla && (
        <p className="notice">
          <Icon name="alert" size={16} /> {t('mods.vanillaWarning')}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!vanilla && (hits === null ? (
        <Skeleton rows={5} />
      ) : hits.length === 0 ? (
        <Empty icon="download" title={t('modrinth.none')} text={t('modrinth.noneHint')} />
      ) : (
        <>
          <ul className="clist">
            <li className="clist__count muted">{total} • Modrinth</li>
            {hits.map((h) => {
              const done = installed.has(h.id);
              return (
                <li key={h.id} className="crow">
                  {h.iconDataUrl ? (
                    <img className="crow__icon" src={h.iconDataUrl} alt="" />
                  ) : (
                    <span className="crow__icon crow__icon--ph">
                      <Icon name="puzzle" size={22} />
                    </span>
                  )}
                  <div className="grow home-mod-hit">
                    <strong>{h.title}</strong>
                    <p className="muted">{h.author} · {count(h.downloads)}</p>
                  </div>
                  <button
                    className={`btn btn--sm${done ? ' btn--done' : ' btn--primary'}`}
                    disabled={done || locked || busy !== null}
                    onClick={() => void install(h)}
                  >
                    {done ? t('modrinth.installed') : busy === h.id ? '…' : t('modrinth.install')}
                  </button>
                </li>
              );
            })}
          </ul>
          {hits.length < total && (
            <button
              className="btn"
              disabled={more || busy !== null}
              onClick={() => {
                setMore(true);
                void search(hits.length);
              }}
            >
              {t('modrinth.more')}
            </button>
          )}
        </>
      ))}
    </div>
  );
}

function presenceLine(u: { online: boolean; presence?: string; activity?: string }, t: (k: string, p?: Record<string, string | number>) => string): string {
  if (!u.online) return t('friends.statusOffline');
  if (u.presence === 'game' && u.activity) return t('friends.statusPlaying', { name: u.activity });
  if (u.presence === 'game') return t('friends.statusInGame');
  if (u.presence === 'idle') return t('friends.statusIdle');
  return t('friends.statusLauncher');
}

/** Friends at a glance; the full messenger is one click away. */
export function FriendsPanel({ onOpenPage }: { onOpenPage: () => void }) {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [list, setList] = useState<ChaldFriendsList | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const has = await call('friends:hasSession');
      setHasSession(has);
      if (!has) {
        setList(null);
        setError(null);
        return;
      }
      setList(await call('friends:list'));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  useEffect(() => {
    setHasSession(null);
    setList(null);
    void load();
  }, [load]);

  if (hasSession === false) {
    return (
      <div className="home-panel">
        <Empty
          icon="user"
          title={t('friends.title')}
          text={t('home.friendsNoSession')}
          action={
            <button className="btn btn--primary" onClick={onOpenPage}>
              <Icon name="user" size={18} /> {t('home.openFriends')}
            </button>
          }
        />
      </div>
    );
  }

  if (hasSession === null || list === null) {
    return (
      <div className="home-panel">
        {error ? <p className="form-error" role="alert">{error}</p> : <Skeleton rows={4} />}
      </div>
    );
  }

  const online = list.friends.filter((f) => f.online);
  const offline = list.friends.filter((f) => !f.online);
  const group = (title: string, users: typeof list.friends) =>
    users.length === 0 ? null : (
      <section className="home-friends__group">
        <h3>{title} ({users.length})</h3>
        <ul className="home-friends">
          {users.map((u) => (
            <li key={u.id}>
              <button className="home-friend" onClick={onOpenPage}>
                <img src={mcHeadUrl(u.mcName, u.mcUuid, 64)} alt="" />
                <span>
                  <strong>{u.displayName || u.mcName}</strong>
                  <small>{presenceLine(u, t)}</small>
                </span>
                <Icon name="chevron" size={16} />
              </button>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <div className="home-panel">
      {list.friends.length === 0 ? (
        <Empty
          icon="user"
          title={t('friends.empty')}
          text={t('friends.emptyHint')}
          action={
            <button className="btn btn--primary" onClick={onOpenPage}>
              <Icon name="user" size={18} /> {t('home.openFriends')}
            </button>
          }
        />
      ) : (
        <>
          <div className="home-pop__bar">
            <p className="muted grow">{t('home.sheet.friendsHint')}</p>
            <button className="btn" onClick={() => void load()}>
              <Icon name="refresh" size={16} /> {t('action.refresh')}
            </button>
          </div>
          {group(t('friends.sectionOnline'), online)}
          {group(t('friends.sectionOffline'), offline)}
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Wardrobe: preview and equip skins without opening the full page. */
export function WardrobePanel() {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  const auth = useStore((s) => s.auth);
  const online = auth?.mode === 'microsoft' && auth.loggedIn;
  const [skins, setSkins] = useState<SkinEntry[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await call('wardrobe:list');
      setSkins(next);
      setError(null);
      if (online) {
        try {
          const cur = await call('wardrobe:current');
          setCurrent(cur?.dataUrl ?? null);
        } catch {
          setCurrent(null); // the local wardrobe still works without the account skin
        }
      }
    } catch (e) {
      setSkins([]);
      setError(errMsg(e));
    }
  }, [online]);

  useEffect(() => {
    setSkins(null);
    void load();
  }, [load]);

  const add = async () => {
    setBusy('add');
    try {
      const r = await call('wardrobe:import');
      if (r.added.length > 0) toast('ok', r.added.length === 1 ? t('wardrobe.added') : t('wardrobe.addedN', { n: r.added.length }));
      for (const p of r.problems) toast('error', p);
      await load();
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const equip = async (id: string) => {
    setBusy(id);
    try {
      const skin = await call('wardrobe:apply', { id });
      setCurrent(skin.dataUrl);
      window.dispatchEvent(new CustomEvent('chald:hero-skin', { detail: skin }));
      toast('ok', t('wardrobe.equippedToast'));
    } catch (e) {
      toast('error', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="home-panel">
      <div className="home-pop__bar">
        <p className="muted grow">{online ? t('home.sheet.wardrobeHint') : t('wardrobe.loginHint')}</p>
        <button className="btn" disabled={busy !== null} onClick={() => void add()}>
          <Icon name="plus" size={16} /> {t('wardrobe.add')}
        </button>
      </div>

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {skins === null ? (
        <Skeleton rows={3} />
      ) : skins.length === 0 ? (
        <Empty
          icon="shirt"
          title={t('wardrobe.empty')}
          text={t('wardrobe.emptyHint')}
          action={
            <button className="btn btn--primary" disabled={busy !== null} onClick={() => void add()}>
              <Icon name="plus" size={18} /> {t('wardrobe.add')}
            </button>
          }
        />
      ) : (
        <ul className="home-skins" aria-label={t('wardrobe.title')}>
          {skins.map((s) => {
            const worn = !!current && current === s.dataUrl;
            return (
              <li key={s.id} className={`home-skin${worn ? ' is-worn' : ''}`}>
                <SkinPreview dataUrl={s.dataUrl} variant={s.variant} scale={4} label={s.name} />
                <strong>{s.name}</strong>
                <span className="home-skin__meta">
                  <span className="badge badge--plain">{s.variant === 'slim' ? 'Alex' : 'Steve'}</span>
                  {worn && <span className="badge badge--ok">{t('wardrobe.equipped')}</span>}
                </span>
                <button className="btn btn--sm" disabled={!online || busy !== null || worn} onClick={() => void equip(s.id)}>
                  <Icon name="shirt" size={14} /> {busy === s.id ? t('common.loading') : worn ? t('wardrobe.equipped') : t('action.apply')}
                </button>
              </li>
            );
          })}
        </ul>
      )}

    </div>
  );
}
