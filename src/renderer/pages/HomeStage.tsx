import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { SkinVariant } from '../../shared/skin';
import { call, on } from '../api';
import { DownloadDetailsButton } from '../components/DownloadDetailsButton';
import { FriendsPanel, InstancesPanel, ModsPanel, WardrobePanel } from '../components/HomePanels';
import { Icon } from '../components/Icon';
import { NewYearCountdown, NewYearLetter, NewYearTabs } from '../components/NewYear';
import { SkinViewer3D } from '../components/SkinViewer3D';
import { Cover, ProgressBar } from '../components/ui';
import { DEFAULT_SKIN_DATA_URL, DEFAULT_SKIN_VARIANT } from '../defaultSkin';
import { readHeroCache, writeHeroCache } from '../heroSkinCache';
import { useI18n } from '../i18n';
import { useNewYear, useNyStore } from '../newYear';
import { usePlugins } from '../plugins';
import { sanitizeHtml } from '../sanitize';
import { activeOp, useStore, type Page } from '../store';
import { formatDate, formatPlayTime, kindLabel, loaderText, stateText } from '../util';

interface HeroSkin { dataUrl: string; variant: SkinVariant }
interface HeroState { skin: HeroSkin | null; cape: string | null; loaded: boolean }

/** Built-in classic Steve, used only when neither a custom doll nor an account skin exists. */
const DEFAULT_SKIN: HeroSkin = {
  variant: DEFAULT_SKIN_VARIANT,
  dataUrl: DEFAULT_SKIN_DATA_URL,
};

/** Last worn account skin (and cape) is cached per account, so the hero comes up instantly without a network round-trip. */
function cachedHero(account: string): HeroState {
  const cached = readHeroCache(account);
  return cached ? { ...cached, loaded: true } : { skin: null, cape: null, loaded: false };
}

/** The shrine character: the skin actually worn on the account, cached for instant/offline starts, plus the active cape. */
function useHero(): HeroState {
  const auth = useStore((s) => s.auth);
  const account = auth?.mode === 'microsoft' && auth.loggedIn ? (auth.uuid ?? auth.name ?? '') : '';
  const online = !!account;
  const [hero, setHero] = useState<HeroState>(() => cachedHero(account));
  const heroRef = useRef(hero);
  heroRef.current = hero;

  useEffect(() => {
    let dead = false;
    const initial = cachedHero(account);
    heroRef.current = initial;
    setHero(initial);
    const patch = (next: Partial<HeroState>) => {
      if (dead) return;
      const merged = { ...heroRef.current, ...next };
      heroRef.current = merged;
      writeHeroCache(account, merged);
      setHero(merged);
    };

    // Only the skin actually worn on the account is shown. Never auto-pick the first wardrobe skin:
    // a saved skin is not equipped until it is applied. The cached skin covers slow/offline starts.
    if (online) {
      void (async () => {
        try {
          const cur = await call('wardrobe:current');
          if (dead) return;
          patch({
            skin: cur?.dataUrl
              ? { dataUrl: cur.dataUrl, variant: cur.variant === 'slim' ? 'slim' : 'classic' }
              : null,
            loaded: true,
          });
        } catch {
          // keep the cached skin: it is the last one that was really worn; without cache the UI waits/falls back to Steve
          patch({ loaded: true });
        }
      })();
    } else {
      // Offline / non-Microsoft account: there is no account skin to fetch.
      patch({ loaded: true });
    }

    // The wardrobe panel updates the hero right after the user equips a skin.
    const onSkin = (e: Event) => {
      const detail = (e as CustomEvent<Partial<HeroSkin>>).detail;
      if (detail && typeof detail.dataUrl === 'string' && detail.dataUrl) {
        patch({ skin: { dataUrl: detail.dataUrl, variant: detail.variant === 'slim' ? 'slim' : 'classic' }, loaded: true });
      }
    };
    window.addEventListener('chald:hero-skin', onSkin);

    if (!online) {
      return () => {
        dead = true;
        window.removeEventListener('chald:hero-skin', onSkin);
      };
    }

    // The official cape belongs to the Microsoft profile; its texture arrives separately.
    // Previews are collected even before the profile answers, so a fast download is not lost.
    let activeCapeId: string | null = null;
    const capeTextures = new Map<string, string>();
    const offPreview = on('wardrobe:capePreview', ({ id, dataUrl }) => {
      if (!dataUrl) return;
      capeTextures.set(id, dataUrl);
      if (id === activeCapeId) patch({ cape: dataUrl });
    });
    void (async () => {
      try {
        const r = await call('wardrobe:listCapes');
        activeCapeId = r.activeId;
        if (!r.activeId) {
          patch({ cape: null }); // the cape was removed on the account
          return;
        }
        const active = r.capes.find((c) => c.id === r.activeId);
        const texture = capeTextures.get(r.activeId) ?? active?.dataUrl;
        if (texture) patch({ cape: texture });
      } catch {
        // offline / no account: the cached cape is still better than nothing
      }
    })();

    return () => {
      dead = true;
      window.removeEventListener('chald:hero-skin', onSkin);
      offPreview();
    };
  }, [account]);

  return hero;
}


type HomePanel = 'instances' | 'mods' | 'friends' | 'wardrobe';

interface HomeLink {
  page: Page;
  labelKey: string;
  icon: string;
}

/** Secondary sections live right on the home screen in the new design. */
const HOME_SECTIONS: HomeLink[] = [
  { page: 'versions', labelKey: 'nav.versions', icon: 'layers' },
  { page: 'servers', labelKey: 'nav.servers', icon: 'globe' },
  { page: 'resourcepacks', labelKey: 'nav.resourcepacks', icon: 'image' },
  { page: 'improvements', labelKey: 'nav.improvements', icon: 'bolt' },
  { page: 'mojang', labelKey: 'nav.mojang', icon: 'play' },
  { page: 'console', labelKey: 'nav.console', icon: 'terminal' },
];

/** Chaldi, mod downloads and support sit in the bottom utility row of the home screen. */
const HOME_BOTTOM_LINKS: HomeLink[] = [
  { page: 'modrinth', labelKey: 'nav.modrinth', icon: 'download' },
  { page: 'ai', labelKey: 'nav.ai', icon: 'send' },
  { page: 'support', labelKey: 'nav.support', icon: 'heart' },
];

/**
 * Flyout anchored to a rail tile. It is positioned in viewport coordinates and clamped to
 * the window, so a tall panel (e.g. mods) can never run off the top/right edge.
 */
function RailPop({ anchor, label, children }: { anchor: HTMLElement | null; label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !anchor) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const gap = 14;
      const margin = 12;
      const topMargin = 64; // keep the panel below the title bar
      const bottomMargin = 40; // and above the status bar
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const narrow = vw <= 860;
      const left = narrow
        ? Math.min(Math.max(margin, a.left), vw - r.width - margin)
        : Math.min(Math.max(margin, a.right + gap), vw - r.width - margin);
      const top = narrow
        ? Math.min(Math.max(topMargin, a.bottom + 12), vh - r.height - bottomMargin)
        : Math.min(Math.max(topMargin, a.top + a.height / 2 - r.height / 2), vh - r.height - bottomMargin);
      setPos({ left: Math.round(left), top: Math.round(top) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const ro = new ResizeObserver(place);
    ro.observe(el);
    ro.observe(anchor);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      ro.disconnect();
    };
  }, [anchor]);

  return (
    <aside
      ref={ref}
      className="home-pop home-pop--rail"
      role="region"
      aria-label={label}
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
    >
      {children}
    </aside>
  );
}

export function StageHomePage({ enhanced = false }: { enhanced?: boolean }) {
  const instances = useStore((s) => s.instances);
  const selected = useStore((s) => s.selected());
  const auth = useStore((s) => s.auth);
  const headUrl = useStore((s) => s.headUrl);
  const update = useStore((s) => s.update);
  const ops = useStore((s) => s.ops);
  const { openWizard, go, goPluginPage, select, play, stop } = useStore.getState();
  const { t } = useI18n();
  const [panel, setPanel] = useState<HomePanel | null>(null);
  const wardrobeRef = useRef<HTMLDivElement>(null);
  const friendsRef = useRef<HTMLDivElement>(null);
  const modsRef = useRef<HTMLDivElement>(null);
  const developerMode = useStore((s) => s.settings?.developerMode);
  const hiddenPages = useStore((s) => s.settings?.hiddenPages) ?? [];
  const { plugins } = usePlugins();
  const pluginPages = developerMode === true ? plugins.flatMap((p) => p.pages) : [];

  // Escape closes the in-place panel, like any other dialog.
  useEffect(() => {
    if (!panel) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel]);

  // A click outside the open panel closes it; clicks on the triggers are handled by the click itself.
  useEffect(() => {
    if (!panel) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.home-pop, .overlay')) return;
      if (target.closest('.home__railSlot, .home__dockArea, .status-row')) return;
      setPanel(null);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [panel]);

  useEffect(() => {
    if (!enhanced) setPanel(null);
  }, [enhanced]);

  const openPanel = (next: HomePanel) => {
    if (!enhanced) {
      go(next);
      return;
    }
    setPanel((cur) => (cur === next ? null : next));
  };

  const openPage = (page: 'instances' | 'mods' | 'friends' | 'wardrobe') => {
    setPanel(null);
    go(page);
  };

  const goFromHome = (page: Page) => {
    setPanel(null);
    go(page);
  };

  const panelMeta: Record<HomePanel, { icon: string; title: string; hint: string }> = {
    instances: { icon: 'cube', title: t('home.allInstances'), hint: t('home.sheet.instancesHint') },
    mods: { icon: 'puzzle', title: t('nav.mods'), hint: t('home.sheet.modsHint') },
    friends: { icon: 'user', title: t('nav.friends'), hint: t('home.sheet.friendsHint') },
    wardrobe: { icon: 'shirt', title: t('nav.wardrobe'), hint: t('home.sheet.wardrobeHint') },
  };

  /** Shared card frame: the same header/body chrome as the launcher's modal panels. */
  const panelCard = (kind: HomePanel) => {
    const m = panelMeta[kind];
    return (
      <>
        <header className="home-pop__head">
          <span className="home-pop__icon"><Icon name={m.icon} size={18} /></span>
          <div className="home-pop__title">
            <h2>{m.title}</h2>
            <small>{m.hint}</small>
          </div>
          <button className="icon-btn" onClick={() => openPage(kind)} aria-label={t('home.sheet.openPage')} title={t('home.sheet.openPage')}>
            <Icon name="chevron" />
          </button>
          <button className="icon-btn" onClick={() => setPanel(null)} aria-label={t('action.close')} title={t('action.close')}>
            <Icon name="x" />
          </button>
        </header>
        <div className="home-pop__body">
          {kind === 'instances' && <InstancesPanel onPlay={() => setPanel(null)} />}
          {kind === 'mods' && <ModsPanel />}
          {kind === 'friends' && <FriendsPanel onOpenPage={() => openPage('friends')} />}
          {kind === 'wardrobe' && <WardrobePanel />}
        </div>
      </>
    );
  };

  /** The panels live next to their trigger: a flyout by the rail tile, the builds list above the dock. */
  const renderRailPanel = (kind: HomePanel, anchor: HTMLElement | null) => {
    if (!enhanced || panel !== kind) return null;
    return <RailPop anchor={anchor} label={panelMeta[kind].title}>{panelCard(kind)}</RailPop>;
  };

  const renderDockPanel = () => {
    if (!enhanced || panel !== 'instances') return null;
    return (
      <aside className="home-pop home-pop--dock" role="region" aria-label={panelMeta.instances.title}>
        {panelCard('instances')}
      </aside>
    );
  };

  const customHtml = useStore((s) => s.settings?.customHtml) ?? '';
  const customHomeSkin = useStore((s) => s.settings?.homeSkin) ?? '';
  const customHomeSkinVariant = useStore((s) => s.settings?.homeSkinVariant) ?? 'classic';
  const hero = useHero();
  const heroSkin: HeroSkin | null = customHomeSkin
    ? { dataUrl: customHomeSkin, variant: customHomeSkinVariant }
    : hero.loaded
      ? hero.skin ?? DEFAULT_SKIN
      : null;
  const newYear = useNewYear();
  const nyTab = useNyStore((s) => s.homeTab);
  const showLetter = newYear && nyTab === 'letter';

  const op = selected ? activeOp(ops, selected.id) : null;
  const recent = [...instances]
    .filter((i) => i.lastPlayedAt && i.id !== selected?.id)
    .sort((a, b) => (b.lastPlayedAt ?? '').localeCompare(a.lastPlayedAt ?? ''))
    .slice(0, 3);

  // arrows on the dock walk through the instance list without leaving the home page
  const index = selected ? instances.findIndex((i) => i.id === selected.id) : -1;
  const step = (d: number) => {
    if (instances.length < 2) return;
    const next = instances[(index + d + instances.length) % instances.length];
    if (next) select(next.id);
  };

  const ready = selected?.state === 'ready';
  const busy = selected?.state === 'installing' || !!op;
  const accountName: string = (auth?.loggedIn ? auth.name : null) ?? (auth?.mode === 'offline' ? t('auth.enterName') : t('auth.signIn'));
  const updateText = !update || !update.configured
    ? t('update.check')
    : update.hasUpdate ? `${t('update.available')} ${update.latest}` : t('update.upToDate');
  const visible = (page: Page) => !hiddenPages.includes(page);
  const sectionLinks: HomeLink[] = [
    ...HOME_SECTIONS.filter((item) => visible(item.page)),
    ...(developerMode === true
      ? [
          { page: 'studio' as Page, labelKey: 'nav.studio', icon: 'wrench' },
          { page: 'plugins' as Page, labelKey: 'nav.plugins', icon: 'puzzle' },
        ].filter((item) => visible(item.page))
      : []),
  ];
  const bottomLinks = HOME_BOTTOM_LINKS.filter((item) => visible(item.page));

  return (
    <div className={`home${showLetter ? ' home--letter' : ''}`}>
      {newYear && (
        <div className="home__top">
          <NewYearTabs />
          <NewYearCountdown />
        </div>
      )}

      {showLetter ? (
        <div className="home__scroll"><div className="page page--ny-letter"><NewYearLetter /></div></div>
      ) : (
        <>
          <div className="home__stage">
            {/* ---- left: big shortcuts ---- */}
            <nav className="home__rail" aria-label={t('nav.home')}>
              <div className="home__railSlot" ref={wardrobeRef}>
                <button className={`tile tile--skin${panel === 'wardrobe' ? ' is-open' : ''}`} onClick={() => openPanel('wardrobe')}>
                  <span className="tile__art">
                    {headUrl ? <img src={headUrl} alt="" draggable={false} /> : <Icon name="shirt" size={30} />}
                  </span>
                  <span className="tile__text">
                    <strong>{t('nav.wardrobe')}</strong>
                    <small>{accountName}</small>
                  </span>
                </button>
                {renderRailPanel('wardrobe', wardrobeRef.current)}
              </div>
              <div className="home__railSlot" ref={friendsRef}>
                <button className={`tile tile--friends${panel === 'friends' ? ' is-open' : ''}`} onClick={() => openPanel('friends')}>
                  <span className="tile__art"><Icon name="user" size={30} /></span>
                  <span className="tile__text">
                    <strong>{t('nav.friends')}</strong>
                    <small>{t('nav.profile')}</small>
                  </span>
                </button>
                {renderRailPanel('friends', friendsRef.current)}
              </div>
              <div className="home__railSlot" ref={modsRef}>
                <button className={`tile tile--mods${panel === 'mods' ? ' is-open' : ''}`} onClick={() => openPanel('mods')}>
                  <span className="tile__art"><Icon name="puzzle" size={30} /></span>
                  <span className="tile__text">
                    <strong>{t('nav.mods')}</strong>
                    <small>{selected ? `${selected.modCount}` : '—'}</small>
                  </span>
                </button>
                {renderRailPanel('mods', modsRef.current)}
              </div>
            </nav>

            {/* ---- center: the character ---- */}
            <section className="home__hero" aria-label={accountName}>
              <div className="hero-glow" aria-hidden="true" />
              <div className="hero-figure">
                {heroSkin && (
                  <SkinViewer3D
                    dataUrl={heroSkin.dataUrl}
                    variant={heroSkin.variant}
                    walk={false}
                    label={accountName}
                    capeDataUrl={hero.cape}
                    accessoryMode="cape"
                  />
                )}
              </div>
              <div className="hero-pedestal" aria-hidden="true" />
              <button className="hero-name" onClick={() => go('settings')} title={t('settings.account')}>
                {headUrl && <img src={headUrl} alt="" draggable={false} />}
                <span>{accountName}</span>
                {auth?.mode === 'offline' && <span className="badge badge--warn">{t('auth.offline')}</span>}
              </button>
            </section>

            {/* ---- right: recent builds and status ---- */}
            <aside className="home__side">
              {recent.length > 0 && (
                <section className="side-card">
                  <h3>{t('home.recent')}</h3>
                  <div className="side-list">
                    {recent.map((i) => (
                      <button key={i.id} className="recent__item" onClick={() => select(i.id)}>
                        <Cover inst={i} className="cover--mini" />
                        <span>
                          <strong>{i.name}</strong>
                          <small>{i.mcVersion} · {formatDate(i.lastPlayedAt)}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {(sectionLinks.length > 0 || pluginPages.length > 0) && (
                <section className="side-card side-card--sections">
                  <h3>{t('home.sections')}</h3>
                  <div className="home-links">
                    {sectionLinks.map((item) => (
                      <button
                        key={item.page}
                        className="home-link"
                        onClick={() => goFromHome(item.page)}
                        title={t(item.labelKey)}
                      >
                        <span className="home-link__icon"><Icon name={item.icon} size={16} /></span>
                        <span>{t(item.labelKey)}</span>
                      </button>
                    ))}
                    {developerMode === true && pluginPages.map((view) => {
                      const key = `plugin:${view.pluginId ?? ''}:${view.id}`;
                      return (
                        <button
                          key={key}
                          className="home-link"
                          onClick={() => {
                            setPanel(null);
                            goPluginPage(key);
                          }}
                          title={view.title}
                        >
                          <span className="home-link__icon"><Icon name={view.icon} size={16} /></span>
                          <span>{view.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
              <section className="side-card side-card--status">
                {enhanced && (
                  <button className="status-row" onClick={() => openPanel('instances')}>
                    <span className="status-row__icon"><Icon name="cube" size={16} /></span>
                    <span className="status-row__text">
                      <small>{t('nav.instances')}</small>
                      <strong>{t('home.allInstances')}</strong>
                    </span>
                  </button>
                )}
                <button className="status-row" onClick={() => go('settings')}>
                  <span className="status-row__icon"><Icon name="refresh" size={16} /></span>
                  <span className="status-row__text">
                    <small>{t('settings.updates')}</small>
                    <strong className={update?.hasUpdate ? 'is-accent' : ''}>{updateText}</strong>
                  </span>
                </button>
                <button className="status-row" onClick={() => go('console', { consoleTab: 'network' })}>
                  <span className="status-row__icon"><Icon name="shield" size={16} /></span>
                  <span className="status-row__text">
                    <small>{t('console.network')}</small>
                    <strong>{t('console.title')}</strong>
                  </span>
                </button>
              </section>
              {customHtml.trim() && <div className="custom-html" dangerouslySetInnerHTML={{ __html: sanitizeHtml(customHtml) }} />}
            </aside>
          </div>

          {/* ---- bottom dock: what to play + the big button ---- */}
          <div className="home__dockArea">
            {renderDockPanel()}
            {bottomLinks.length > 0 && (
              <nav className="home__utility" aria-label={t('nav.menu')}>
                {bottomLinks.map((item) => (
                  <button
                    key={item.page}
                    className="home-chip"
                    onClick={() => goFromHome(item.page)}
                    title={t(item.labelKey)}
                  >
                    <Icon name={item.icon} size={16} />
                    <span>{t(item.labelKey)}</span>
                  </button>
                ))}
              </nav>
            )}
            <div className="dock">
            {instances.length === 0 || !selected ? (
              <>
                <div className="dock__pick dock__pick--empty">
                  <span className="dock__cover"><Icon name="cube" size={34} /></span>
                  <span className="dock__info">
                    <strong>{t('home.welcome')}</strong>
                    <small>{t('home.noInstancesHint')}</small>
                  </span>
                </div>
                <button className="play" onClick={() => openWizard()}>
                  <Icon name="plus" size={26} /> {t('home.create')}
                </button>
              </>
            ) : (
              <>
                <div className="dock__pick">
                  <button className="dock__arrow" onClick={() => step(-1)} disabled={instances.length < 2} aria-label="‹">
                    <span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}><Icon name="chevron" size={18} /></span>
                  </button>
                  <button className="dock__main" onClick={() => openPanel('instances')} title={t('home.allInstances')}>
                    <Cover inst={selected} className="dock__cover" />
                    <span className="dock__info">
                      <small>{kindLabel(selected.kind, t)}</small>
                      <strong>{selected.name}</strong>
                      <span className="dock__meta">
                        <span>{loaderText(selected)} · {selected.mcVersion}</span>
                        {(selected.playTimeSec ?? 0) > 0 && (
                          <span><Icon name="clock" size={14} /> {formatPlayTime(selected.playTimeSec, t)}</span>
                        )}
                      </span>
                    </span>
                  </button>
                  <button className="dock__arrow" onClick={() => step(1)} disabled={instances.length < 2} aria-label="›">
                    <Icon name="chevron" size={18} />
                  </button>
                </div>

                {selected.running ? (
                  <button className="play play--stop" onClick={() => void stop(selected.id)}>
                    <Icon name="stop" size={24} /> {t('action.stop')}
                  </button>
                ) : (
                  <button
                    className={`play${busy ? ' is-busy' : ''}`}
                    disabled={selected.state === 'installing'}
                    onClick={() => (ready ? void play(selected.id) : openPanel('instances'))}
                  >
                    {busy && op ? (
                      <span className="play__op">
                        <span className="play__op-label">{op.label}{op.fraction != null ? ` — ${Math.round(op.fraction * 100)}%` : ''}</span>
                        <ProgressBar fraction={op.fraction} />
                      </span>
                    ) : (
                      <>
                        <Icon name={ready ? 'play' : 'cube'} size={26} />
                        {ready ? t('action.play') : t('instances.select')}
                      </>
                    )}
                  </button>
                )}
                {op && <DownloadDetailsButton opId={op.opId} className="dock__more" />}
                {!op && !ready && !selected.running && (
                  <span className="dock__hint">{stateText(selected.state, t)}</span>
                )}
              </>
            )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
