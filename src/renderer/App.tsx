import { useEffect, useState } from 'react';
import { call, errMsg, on } from './api';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Icon } from './components/Icon';
import { LogoMark } from './components/Logo';
import { CreateWizard } from './components/CreateWizard';
import { Sidebar, StatusBar, TitleBar, Toasts } from './components/Shell';
import { LauncherImportOffer } from './components/LauncherImport';
import { RepairDialog } from './components/RepairDialog';
import { ChaldiGreeting, NewYearLayer } from './components/NewYear';
import { Modal, ProgressBar } from './components/ui';
import { ConsolePage } from './pages/Console';
import { ContentPage } from './pages/Content';
import { HomePage } from './pages/Home';
import { ImprovementsPage } from './pages/Improvements';
import { InstancesPage } from './pages/Instances';
import { ModrinthPage } from './pages/Modrinth';
import { MojangPage } from './pages/Mojang';
import { ServersPage } from './pages/Servers';
import { SettingsPage } from './pages/Settings';
import { VersionsPage } from './pages/Versions';
import { WardrobePage } from './pages/Wardrobe';
import { FriendsPage } from './pages/Friends';
import { ProfilePage } from './pages/Profile';
import { SupportPage } from './pages/Support';
import { SantaAdminPage } from './pages/SantaAdmin';
import { AiChatPage } from './pages/AiChat';
import { StudioPage } from './pages/Studio';
import { PluginPageView, PluginsPage } from './pages/Plugins';
import { useI18n } from './i18n';
import { getPluginsState, reloadPlugins, usePlugins } from './plugins';
import { isStageHome } from './homeLayout';
import { useStore, type Page } from './store';

function PageView({ page }: { page: Page }) {
  const pluginPageId = useStore((s) => s.pluginPageId);
  const { plugins } = usePlugins();
  const pluginPages = plugins.flatMap((p) => p.pages);
  const developerMode = useStore((s) => s.settings?.developerMode);
  const pluginPage = developerMode === true
    ? pluginPages.find((v) => `plugin:${v.pluginId ?? ''}:${v.id}` === pluginPageId)
    : undefined;

  if (pluginPage) {
    return (
      <div className="page">
        <header className="page-head">
          <div className="page-head__title">
            <Icon name={pluginPage.icon} size={40} />
            <div><h1>{pluginPage.title}</h1></div>
          </div>
        </header>
        <PluginPageView view={pluginPage} />
      </div>
    );
  }

  switch (page) {
    case 'home': return <HomePage />;
    case 'instances': return <InstancesPage />;
    case 'servers': return <ServersPage />;
    case 'versions': return <VersionsPage />;
    case 'mods': return <ContentPage kind="mods" />;
    case 'resourcepacks': return <ContentPage kind="resourcepacks" />;
    case 'wardrobe': return <WardrobePage />;
    case 'profile': return <ProfilePage />;
    case 'friends': return <FriendsPage />;
    case 'support': return <SupportPage />;
    case 'santa': return <SantaAdminPage />;
    case 'ai': return <AiChatPage />;
    case 'studio': return <StudioPage />;
    case 'plugins': return <PluginsPage />;
    case 'modrinth': return <ModrinthPage />;
    case 'console': return <ConsolePage />;
    case 'improvements': return <ImprovementsPage />;
    case 'mojang': return <MojangPage />;
    case 'settings': return <SettingsPage />;
  }
}

/** Messages about a launch (for example: the licence servers were unreachable, the game starts offline). */
function GameNotices() {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  useEffect(() => on('game:notice', (e) => {
    if (e.kind === 'offline-fallback') toast('info', t('game.offlineFallback', { name: e.name }));
  }), [t, toast]);
  // an old Chald account was reset by the update: registration now accepts a custom login
  useEffect(() => {
    void call('friends:legacyReset').then((reset) => { if (reset) toast('info', t('chald.legacyReset')); }).catch(() => undefined);
  }, [t, toast]);
  return null;
}

/** Microsoft device-code sign-in: the user enters the code on microsoft.com. */
function DeviceCodeModal() {
  const dc = useStore((s) => s.deviceCode);
  const { t } = useI18n();
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!dc) return;
    const end = Date.now() + dc.expiresInSec * 1000;
    const tick = () => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [dc]);
  if (!dc) return null;
  const cancel = () => void call('auth:cancel').catch(() => undefined);
  return (
    <Modal
      title={t('auth.msTitle')}
      onClose={cancel}
      footer={<button className="btn" onClick={cancel}>{t('auth.cancelLogin')}</button>}
    >
      <div className="stack">
        <p><strong className="mono">{dc.verificationUri}</strong></p>
        <div className="devcode" aria-label={t('auth.msCode')}>{dc.userCode}</div>
        <button className="btn btn--sm" onClick={() => void navigator.clipboard?.writeText(dc.userCode)}>{t('auth.copyCode')}</button>
        <ProgressBar fraction={null} />
        <p className="muted">{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} — {t('auth.msBrowserHint')}</p>
      </div>
    </Modal>
  );
}

/** Browser sign-in: the page opens in the system browser, here we only wait. */
function BrowserLoginModal() {
  const waiting = useStore((s) => s.loginWait);
  const dc = useStore((s) => s.deviceCode);
  const { t } = useI18n();
  if (waiting !== 'browser' || dc) return null;
  const cancel = () => void call('auth:cancel').catch(() => undefined);
  return (
    <Modal
      title={t('auth.msTitle')}
      onClose={cancel}
      footer={<button className="btn" onClick={cancel}>{t('auth.cancelLogin')}</button>}
    >
      <div className="stack">
        <p>{t('auth.msBrowser')}</p>
        <ProgressBar fraction={null} />
        <p className="muted">{t('auth.msBrowserHint')}</p>
      </div>
    </Modal>
  );
}

function Boot({ error, retry }: { error: string | null; retry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="boot" role="status" aria-live="polite">
      <div className="boot__inner">
        <LogoMark size={64} />
        <div className="wordmark">Chald<span>Launcher</span></div>
        {error ? (
          <>
            <p className="boot__error"><Icon name="alert" size={16} /> {error}</p>
            <button className="btn" onClick={retry}>{t('boot.retry')}</button>
          </>
        ) : (
          <>
            <ProgressBar fraction={null} />
            <p className="muted">{t('boot.loading')}</p>
          </>
        )}
      </div>
    </div>
  );
}

export function App() {
  const ready = useStore((s) => s.ready);
  const page = useStore((s) => s.page);
  const developerMode = useStore((s) => s.settings?.developerMode);
  const homeStyle = useStore((s) => s.settings?.homeStyle ?? 'unified');
  const pluginPageId = useStore((s) => s.pluginPageId);
  const wizardOpen = useStore((s) => s.wizard.open);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Only the new stage home is immersive. The old 1.1.0 design keeps the normal sidebar and page padding.
  const stageHome = isStageHome(page, pluginPageId, homeStyle);
  const [navOpen, setNavOpen] = useState(false);
  const navHidden = stageHome && !navOpen;

  useEffect(() => {
    if (stageHome) setNavOpen(false);
  }, [stageHome]);

  useEffect(() => {
    setError(null);
    useStore.getState().init().catch((e) => setError(errMsg(e)));
    reloadPlugins();
  }, [attempt]);

  // Turning developer mode off removes the Studio tab from the sidebar; leave the page as well.
  useEffect(() => {
    if (developerMode === false && ['studio', 'plugins'].includes(useStore.getState().page)) {
      useStore.getState().go('instances');
    }
  }, [developerMode]);

  // A live reload may remove the plugin that owned the current page.
  useEffect(() => {
    if (pluginPageId && !getPluginsState().plugins.some((p) => p.pages.some(
      (v) => `plugin:${v.pluginId ?? ''}:${v.id}` === pluginPageId,
    ))) {
      useStore.getState().goPluginPage(null);
    }
  }, [pluginPageId]);

  if (!ready) {
    return <Boot error={error} retry={() => { useStore.setState({}); setAttempt((a) => a + 1); }} />;
  }
  return (
    <div className={`app${navHidden ? ' app--nav-hidden' : ''}`}>
      <TitleBar navOpen={navOpen} onToggleNav={stageHome ? () => setNavOpen((v) => !v) : undefined} />
      <Sidebar />
      <main className={`main${stageHome ? ' main--stage' : ''}`} id="main">
        <ErrorBoundary key={page}>
          <PageView page={page} />
        </ErrorBoundary>
      </main>
      <StatusBar />
      <Toasts />
      {wizardOpen && <CreateWizard />}
      <DeviceCodeModal />
      <BrowserLoginModal />
      <LauncherImportOffer />
      <GameNotices />
      <RepairDialog />
      <NewYearLayer />
      <ChaldiGreeting />
    </div>
  );
}
