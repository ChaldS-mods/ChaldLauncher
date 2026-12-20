import type { DnsMode } from './dns';
import type { SkinVariant } from './skin';
import type { HomeSideId, HomeTileId, HomeTileSize } from './home';

export type LoaderType = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';
export type InstanceKind = 'official' | 'modded' | 'custom';
export type AccountMode = 'microsoft' | 'offline' | 'elyby';
export type InstanceState = 'ready' | 'not-installed' | 'installing' | 'broken';

export const LOADERS: { id: LoaderType; label: string; implemented: boolean }[] = [
  { id: 'vanilla', label: 'Vanilla', implemented: true },
  { id: 'fabric', label: 'Fabric', implemented: true },
  { id: 'quilt', label: 'Quilt', implemented: true },
  { id: 'forge', label: 'Forge', implemented: true },
  { id: 'neoforge', label: 'NeoForge', implemented: true },
];

/** null = take the value from global settings */
export interface InstanceSettings {
  javaPath: string;
  memoryMinMb: number | null;
  memoryMaxMb: number | null;
  jvmArgs: string;
  width: number | null;
  height: number | null;
  fullscreen: boolean | null;
}

export interface InstanceMeta {
  schemaVersion: 1;
  id: string;
  name: string;
  description: string;
  mcVersion: string;
  loader: { type: LoaderType; version: string | null };
  kind: InstanceKind;
  /** version id used for launch (vanilla id or the loader's profile id); null until installed */
  versionId: string | null;
  installed: boolean;
  createdAt: string;
  lastPlayedAt: string | null;
  coverColor: number;
  coverFile: string | null;
  settings: InstanceSettings;
  /** set when the instance was created/filled by Chaldi from an AI mod plan */
  source?: 'chaldi';
  /** set when the instance was imported from another launcher: «<launcher>:<source folder>» */
  importedFrom?: string;
  /** total time the game has run from this instance, in seconds */
  playTimeSec?: number;
  /** pinned instances stay at the top of the instances menu */
  pinned?: boolean;
  /** manual position in the instances menu (lower = earlier); absent = sort by last played */
  sortOrder?: number;
}

export interface InstanceView extends InstanceMeta {
  state: InstanceState;
  stateReason: string | null;
  path: string;
  gameDir: string;
  modCount: number;
  packCount: number;
  coverDataUrl: string | null;
  running: boolean;
}

export interface AppSettings {
  instancesDir: string;
  downloadsDir: string;
  /** Number of files downloaded in parallel (1–32). Applies to versions, mods and modpacks. */
  downloadThreads: number;
  /** Reuse already downloaded files from the shared content cache. */
  downloadCache: boolean;
  javaPath: string;
  memoryMinMb: number;
  memoryMaxMb: number;
  /** true: the launcher picks the heap itself (computer's RAM + instance's mods), memoryMinMb/MaxMb are used only when it is off */
  memoryAuto: boolean;
  jvmArgs: string;
  width: number;
  height: number;
  fullscreen: boolean;
  closeBehavior: 'quit' | 'minimize-while-playing';
  /** Never open the automatic "repair build" menu after a game exit or crash. */
  dontShowRepairMenu: boolean;
  checkUpdates: boolean;
  /** download a found update in the background */
  autoDownloadUpdates: boolean;
  /** install a downloaded update by itself when the launcher is closed (no click needed) */
  autoInstallUpdates: boolean;
  /** empty: the launcher's own repository (DEFAULT_UPDATE_REPO) */
  updateRepo: string;
  /** short sounds when buttons are pressed */
  uiSounds: boolean;
  /** 0..100 */
  soundVolume: number;
  /** show what the user does in the launcher as a Discord status (Rich Presence) */
  discordRpc: boolean;
  /** put the name of the running instance in the Discord status */
  discordShowInstance: boolean;
  /** interface colors, #rrggbb (see shared/theme.ts) */
  themeBg: string;
  themeAccent: string;
  themeSecondary: string;
  themeHighlight: string;
  /** interface scale in percent, 80..130 */
  uiScale: number;
  /** corner style of cards and buttons */
  cornerStyle: 'sharp' | 'normal' | 'round';
  /** spacing density: compact saves space, roomy gives more air */
  density: 'compact' | 'normal' | 'roomy';
  /** panel opacity in percent, 40..100 (works with or without a background picture) */
  panelOpacity: number;
  /** how bright/saturated the accent is, 30..100 (100 = as chosen) */
  accentStrength: number;
  /** strength of the glow around active elements, 0..100 */
  glow: number;
  /** independent text size in percent, 85..125 */
  fontScale: number;
  /** border line width in px, 0..3 */
  borderWidth: number;
  /** card/modal shadow depth, 0..100 */
  elevation: number;
  /** how controls react to the pointer */
  hoverEffect: 'glow' | 'lift' | 'none';
  /** look of the main call-to-action buttons */
  buttonStyle: 'solid' | 'outline' | 'soft';
  /** title bar surface */
  titlebarStyle: 'gradient' | 'solid' | 'glass';
  /** sidebar surface */
  sidebarStyle: 'gradient' | 'solid' | 'transparent';
  /** active page marker in the sidebar */
  navHighlight: 'bar' | 'pill' | 'underline';
  /** scrollbar thickness */
  scrollbarStyle: 'thin' | 'normal' | 'hidden';
  /** show the small tagline under the launcher wordmark */
  showTagline: boolean;
  /** pixel font (ChaldPixel) or a plain readable one (Rubik) */
  fontMode: 'pixel' | 'clean';
  /** transitions and hover animations */
  animations: boolean;
  /** icons-only sidebar */
  compactSidebar: boolean;
  /** width of the full sidebar in px, 180..320 (ignored while compactSidebar is on) */
  sidebarWidth: number;
  /** sidebar pages the user switched off («settings» can never be hidden) */
  hiddenPages: string[];
  sidebarSide: 'left' | 'right';
  /** where the instance / skin panel sits on pages with a side panel */
  panelSide: 'right' | 'left' | 'bottom' | 'hidden';
  /** width of that panel in px */
  panelWidth: number;
  showStatusBar: boolean;
  /** id of the custom background picture (stored in the renderer, IndexedDB); '' = none */
  bgImage: string;
  /** interface opacity over the picture, 10..100 % (100 = solid panels) */
  bgOpacity: number;
  /** darkening of the picture, 0..80 % */
  bgDim: number;
  /** blur of the picture itself, 0..40 px */
  bgBlur: number;
  /** frosted-glass blur behind panels, 0..30 px */
  bgPanelBlur: number;
  /** how the picture fills the window */
  bgFit: 'cover' | 'contain' | 'stretch' | 'tile';
  /** where the picture is anchored */
  bgPosition: 'center' | 'top' | 'bottom' | 'left' | 'right';
  /** picture color saturation, 0..200 % */
  bgSaturation: number;
  /** picture brightness, 50..150 % */
  bgBrightness: number;
  /** picture hue rotation, 0..360 degrees */
  bgHue: number;
  /** slow drift of the background picture */
  bgMotion: boolean;
  /** the user's own instructions for Chaldi, applied as launcher settings context; '' = none */
  aiInstructions: string;
  /** allow Chaldi to create launcher plugins with the create_launcher_plugin tool */
  aiPluginWriting: boolean;
  /** user stylesheet, applied on top of the launcher's own */
  customCss: string;
  /** user HTML block at the top of the home page (sanitised before it is shown) */
  customHtml: string;
  /** DNS of the launcher's own requests: system | plain servers | DNS-over-HTTPS */
  dnsMode: DnsMode;
  /** plain DNS servers, «1.1.1.1, 8.8.8.8» */
  dnsServers: string;
  /** DoH endpoint, https://… */
  dnsDohUrl: string;
  msClientId: string;
  accountMode: AccountMode;
  offlineName: string;
  /** Run the game with authlib-injector pointed at Ely.by (skins/session servers). */
  lastInstanceId: string | null;
  /** UI language: see Locale in renderer/i18n/types.ts (12 supported locales) */
  language: 'en' | 'ru' | 'kk' | 'be' | 'uk' | 'uz' | 'ky' | 'az' | 'tr' | 'de' | 'es' | 'fr';
  /** the first-run offer to import instances from other launchers was shown (or dismissed) */
  launcherImportSeen: boolean;
  /** Chald Friends server base URL (fixed to https://chaldserver.dynmap.xyz) */
  friendsServerUrl: string;
  /** developer mode: shows the separate Chald Studio tab (mods, plugins, resource packs) */
  developerMode: boolean;
  /** home screen: the unified «everything in one tab» hub or the previous stage with the character */
  homeStyle: 'unified' | 'stage';
  /** custom home-stage doll skin as a PNG data URL; empty = account skin or built-in Steve */
  homeSkin: string;
  /** model of the custom home-stage doll: classic (4-pixel arms) or slim (3-pixel arms) */
  homeSkinVariant: 'classic' | 'slim';
  /** new-design home background picture id (renderer IndexedDB); '' = none */
  homeBgImage: string;
  /** darkening of the new-design home picture, 0..80 % */
  homeBgDim: number;
  /** blur of the new-design home picture, 0..40 px */
  homeBgBlur: number;
  /** how the new-design home picture fills the home screen */
  homeBgFit: 'cover' | 'contain' | 'stretch' | 'tile';
  /** where the new-design home picture is anchored */
  homeBgPosition: 'center' | 'top' | 'bottom' | 'left' | 'right';
  /** new-design home picture saturation, 0..200 % */
  homeBgSaturation: number;
  /** new-design home picture brightness, 50..150 % */
  homeBgBrightness: number;
  /** new-design home picture hue rotation, 0..360 degrees */
  homeBgHue: number;
  /** slow drift of the new-design home picture */
  homeBgMotion: boolean;
  /** tile size on the new-design home screen */
  homeTileSize: HomeTileSize;
  /** glow intensity of the new-design home screen, 0..100 */
  homeGlow: number;
  /** show the character on the new-design home screen */
  homeShowHero: boolean;
  /** shortcut tiles in the left rail of the new-design home, in order */
  homeRailTiles: HomeTileId[];
  /** shortcut tiles in the bottom row of the new-design home, in order */
  homeBottomTiles: HomeTileId[];
  /** order of the right-column cards on the new-design home */
  homeSideOrder: HomeSideId[];
}


export interface AppInfo {
  version: string;
  platform: string;
  arch: string;
  dataDir: string;
  instancesDir: string;
  sharedDir: string;
  encryptionAvailable: boolean;
}

export interface McVersionEntry {
  id: string;
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha';
  releaseTime: string;
}

export interface LoaderVersionEntry {
  version: string;
  stable: boolean;
  /** the loader's own "recommended" build (Forge) */
  recommended?: boolean;
}

export interface ContentEntry {
  /** file or directory name on disk (including .disabled suffix) */
  file: string;
  name: string;
  version: string | null;
  size: number;
  enabled: boolean;
  isDir: boolean;
  iconDataUrl: string | null;
  warning: string | null;
}

export type OpKind = 'install' | 'java' | 'launch' | 'server' | 'modpack' | 'update' | 'export';
export interface OpProgress {
  opId: string;
  kind: OpKind;
  instanceId: string | null;
  label: string;
  /** 0..1, or null when the size of the work is unknown */
  fraction: number | null;
  status: 'running' | 'done' | 'error' | 'cancelled';
  message: string | null;
}

/** One file that is being downloaded right now (the «Подробнее» panel). */
export interface OpFileEntry {
  id: number;
  /** file name on disk */
  name: string;
  /** what the file is for: «Библиотека …», «Ресурсы игры», «Мод сборки» … */
  purpose: string;
  /** bytes received */
  done: number;
  /** expected size, null when the server did not say */
  total: number | null;
  /** finished file kept in the list for a few seconds (including cache hits) */
  complete?: boolean;
  /** the file is being hashed/validated, not downloaded */
  checking?: boolean;
}

/** Per-file progress of an operation; sent next to op:progress while files are downloading. */
export interface OpFiles {
  opId: string;
  kind: OpKind;
  instanceId: string | null;
  /** `download` while fetching files, `check` while validating them */
  phase?: 'download' | 'check';
  checkDone?: number;
  checkTotal?: number;
  checkLeft?: number;
  /** files processed at the same time in the current stage */
  threads?: number;
  filesDone: number;
  filesTotal: number;
  /** files still to download (includes files not started yet) */
  filesLeft: number;
  bytesDone: number;
  /** 0 when the sizes are unknown */
  bytesTotal: number;
  /** average bytes per second over the whole operation */
  speed: number;
  /** overall estimate, null until enough data has been collected */
  etaSeconds: number | null;
  /** time since the operation started, seconds */
  elapsedSeconds?: number;
  active: OpFileEntry[];
}

export interface GameStatusEvent {
  instanceId: string;
  /** persistent local server id; absent for the legacy ad-hoc `server:host` flow */
  serverId?: string;
  status: 'running' | 'exited' | 'crashed';
  exitCode: number | null;
  /** The game window was closed by the user; still a clean exit, used to suppress crash repair UI. */
  reason?: 'manual';
}

/** Something the player should be told about a launch (shown as a toast). */
export interface GameNoticeEvent {
  instanceId: string;
  /** the licence servers were unreachable: the game starts offline under the same name and UUID */
  kind: 'offline-fallback';
  name: string;
}

export interface GameLogEvent {
  instanceId: string;
  /** persistent local server id; absent for the legacy ad-hoc `server:host` flow */
  serverId?: string;
  line: string;
}

/** Server cores (jars) the launcher can prepare for a Minecraft version. */
export type ServerCoreId =
  | 'vanilla'
  | 'paper'
  | 'folia'
  | 'purpur'
  | 'leaf'
  | 'fabric'
  | 'forge'
  | 'neoforge'
  | 'quilt'
  | 'mohist'
  | 'magma'
  | 'spigot'
  | 'waterfall'
  | 'velocity';

/** Cores offered in the server creation dialog. Modded cores also reuse the instance's mods. */
export const SERVER_CORES: { id: ServerCoreId; label: string; modded: boolean }[] = [
  { id: 'vanilla', label: 'Vanilla', modded: false },
  { id: 'paper', label: 'Paper', modded: false },
  { id: 'folia', label: 'Folia', modded: false },
  { id: 'purpur', label: 'Purpur', modded: false },
  { id: 'leaf', label: 'Leaf', modded: false },
  { id: 'spigot', label: 'Spigot (BuildTools)', modded: false },
  { id: 'fabric', label: 'Fabric', modded: true },
  { id: 'forge', label: 'Forge', modded: true },
  { id: 'neoforge', label: 'NeoForge', modded: true },
  { id: 'quilt', label: 'Quilt', modded: true },
  { id: 'mohist', label: 'Mohist', modded: true },
  { id: 'magma', label: 'Magma', modded: true },
  { id: 'waterfall', label: 'Waterfall (proxy)', modded: false },
  { id: 'velocity', label: 'Velocity (proxy)', modded: false },
];

export const isModdedServerCore = (core: ServerCoreId | undefined): boolean =>
  SERVER_CORES.some((c) => c.id === core && c.modded);

/** Persistent definition of a local server created from an instance's world. */
export interface ServerConfig {
  id: string;
  name: string;
  instanceId: string;
  /** folder in the instance's `.minecraft/saves` */
  world: string;
  /** Minecraft version the server jar is prepared for; absent in old configs means the instance's version */
  version?: string;
  core: ServerCoreId;
  port: number;
  /** the server uses the very same world folder as the single-player game */
  sharedWorld: boolean;
  /** percent of the machine's total CPU budget (null = no cap) */
  cpuLimit: number | null;
  /** Java heap cap in MiB (null = follow the launcher's global memory setting) */
  memoryLimitMb: number | null;
  /** maximum size of the server directory in GiB; the server is stopped when exceeded (null = no cap) */
  diskLimitGb: number | null;
  createdAt: string;
}

/** Live resource usage sampled while a server is running. */
export interface ServerStats {
  serverId: string;
  /** percent of ALL CPU cores combined (100 = one full core's worth is NOT implied) */
  cpuPercent: number;
  memoryMb: number;
  diskBytes: number;
  uptimeSec: number;
  cpuLimit: number | null;
  memoryLimitMb: number | null;
  diskLimitBytes: number | null;
  /** true when the launcher stopped the server because a limit was exceeded */
  limitStopped?: boolean;
}

/** Runtime information about a prepared/started server. Older ad-hoc hosts have no server id. */
export interface LocalServerInfo {
  instanceId: string;
  /** name of the folder in `saves` the server world comes from */
  world: string;
  /** Minecraft version the jar was prepared for */
  version: string;
  port: number;
  /** prepared server directory */
  path: string;
  /** prepared server jar */
  jar?: string;
  /** persistent server id; absent for the legacy ad-hoc `server:host` flow */
  serverId?: string;
  name?: string;
  core?: ServerCoreId;
  sharedWorld?: boolean;
  createdAt?: string;
}

export interface LocalServerStatus extends LocalServerInfo {
  running: boolean;
  exitCode: number | null;
}

export interface AuthState {
  mode: AccountMode;
  /** microsoft: signed in; offline: a valid nickname is set */
  loggedIn: boolean;
  name: string | null;
  uuid: string | null;
  configured: boolean;
  encryptionAvailable: boolean;
}

export interface DeviceCodeInfo {
  userCode: string;
  verificationUri: string;
  expiresInSec: number;
}

export interface DnsTestResult {
  ok: boolean;
  host: string;
  addresses: string[];
  ms: number;
  error: string | null;
}

export interface NetEntry {
  id: number;
  time: string;
  method: string;
  host: string;
  path: string;
  status: number | null;
  bytes: number | null;
  purpose: string;
  error: string | null;
}

export interface JavaInstall {
  path: string;
  major: number;
  source: 'system' | 'launcher';
}

export interface UpdateInfo {
  configured: boolean;
  current: string;
  latest: string | null;
  url: string | null;
  hasUpdate: boolean;
  /** file of the new version (Windows installer .exe, Linux .AppImage); null: nothing to download for this platform */
  assetName: string | null;
  /** the installer is downloaded and verified, ready to run */
  downloaded: boolean;
  downloading: boolean;
}

export type ModrinthType = 'mod' | 'modpack' | 'resourcepack' | 'shader' | 'datapack';
export type ModrinthSort = 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated';

export interface ModrinthSearchInput {
  query: string;
  type: ModrinthType;
  /** only projects that have a version for this Minecraft version */
  mcVersion: string | null;
  /** only projects for this loader (quilt also accepts Fabric projects) */
  loader: Exclude<LoaderType, 'vanilla'> | null;
  sort: ModrinthSort;
  offset: number;
}

export interface ModrinthHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  follows: number;
  categories: string[];
  type: ModrinthType;
  iconDataUrl: string | null;
}

export interface ModrinthProjectInfo {
  id: string;
  slug: string;
  title: string;
  description: string;
  /** long description, Markdown */
  body: string;
  type: ModrinthType;
  downloads: number;
  follows: number;
  categories: string[];
  loaders: string[];
  gameVersions: string[];
  license: string | null;
  updated: string | null;
  iconDataUrl: string | null;
}

export interface ModrinthVersionInfo {
  id: string;
  name: string;
  versionNumber: string;
  type: 'release' | 'beta' | 'alpha';
  gameVersions: string[];
  loaders: string[];
  /** ISO date */
  published: string;
  downloads: number;
  /** Markdown */
  changelog: string;
  fileName: string;
  size: number;
  /** number of required dependencies that will be installed together with it */
  requiredDeps: number;
}

export interface ModrinthVersionsInput {
  projectId: string;
  mcVersion: string | null;
  loader: Exclude<LoaderType, 'vanilla'> | null;
}

export interface ModrinthSearchResult {
  hits: ModrinthHit[];
  total: number;
  offset: number;
}

export type CurseForgeClass = 'mod' | 'modpack' | 'resourcepack' | 'shader' | 'datapack';
export type CurseForgeSort = 'featured' | 'popularity' | 'lastUpdated' | 'name' | 'totalDownloads';

export interface CurseForgeHit {
  id: number;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  type: CurseForgeClass;
  iconDataUrl: string | null;
  websiteUrl: string | null;
}

export interface CurseForgeProjectInfo {
  id: number;
  slug: string;
  title: string;
  description: string;
  bodyHtml: string;
  author: string;
  downloads: number;
  type: CurseForgeClass;
  iconDataUrl: string | null;
  websiteUrl: string | null;
  updated: string | null;
  gameVersions: string[];
  loaders: string[];
}

export interface CurseForgeFileInfo {
  id: number;
  fileName: string;
  displayName: string;
  size: number;
  downloads: number;
  published: string;
  releaseType: 'release' | 'beta' | 'alpha';
  gameVersions: string[];
  downloadUrl: string | null;
  sha1: string | null;
}

export interface CurseForgeSearchResult {
  hits: CurseForgeHit[];
  total: number;
  offset: number;
}

export interface SkinEntry {
  id: string;
  name: string;
  variant: SkinVariant;
  addedAt: string;
  /** PNG of the skin; skins are tiny (a few KB) */
  dataUrl: string;
}

/** The skin currently worn by the Microsoft account. */
export interface AccountSkin {
  variant: SkinVariant;
  dataUrl: string;
}

export interface SkinImportResult {
  added: SkinEntry[];
  /** one line per file that was not added (wrong size, not a PNG, already in the wardrobe, ...) */
  problems: string[];
}

/** Official cape owned by the Microsoft account (from /minecraft/profile). */
export interface AccountCape {
  id: string;
  /** Human-readable name from Mojang (e.g. "Minecon2012", "Migrator") */
  alias: string;
  /** https texture URL */
  url: string;
  state: 'ACTIVE' | 'INACTIVE';
  /** PNG preview as data URL; empty string until the texture finishes loading in the background */
  dataUrl: string;
}

export interface CapeListResult {
  capes: AccountCape[];
  /** id of the currently active cape, or null if none */
  activeId: string | null;
}

/** Public profile on the Chald Friends server */
export interface ChaldUser {
  id: number;
  chaldId: string;
  mcUuid: string;
  mcName: string;
  displayName: string;
  bio: string;
  online: boolean;
  /** launcher | game | idle | offline */
  presence: string;
  /** e.g. instance name when playing */
  activity: string;
  lastSeen: number;
  createdAt: number;
  /** true when the friends server has a stored PNG head for this user */
  hasAvatar?: boolean;
  token?: string;
  requestId?: number;
}

/**
 * Microsoft (online-mode) UUIDs are random v4; offline-mode names get a v3 UUID from
 * `OfflinePlayer:<name>`. Used to decide whether mc-heads / skin services will return a real skin.
 */
export function isLicensedUuid(uuid: string | undefined | null): boolean {
  if (!uuid) return false;
  const u = uuid.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(u)) return false;
  return u[12] === '4';
}

/** Prefer the real skin for licensed accounts (UUID), otherwise fall back to the name / Steve. */
export function mcHeadUrl(name: string | undefined | null, uuid?: string | null, size = 64): string {
  if (uuid && isLicensedUuid(uuid)) {
    return `https://mc-heads.net/avatar/${uuid.replace(/-/g, '')}/${size}`;
  }
  const n = (name || 'MHF_Steve').trim() || 'MHF_Steve';
  return `https://mc-heads.net/avatar/${encodeURIComponent(n)}/${size}`;
}

export interface ChaldFriendsList {
  friends: ChaldUser[];
  incoming: ChaldUser[];
  outgoing: ChaldUser[];
}

export interface ChaldSessionResult {
  user: ChaldUser;
  created: boolean;
}

export interface ChaldMessage {
  id: number;
  fromUserId: number;
  /** DM peer; 0 / omitted in group messages */
  toUserId: number;
  /** set when the message belongs to a group chat */
  groupId?: number | null;
  body: string;
  createdAt: number;
  mine: boolean;
  readAt: number | null;
  /** text | image | share (older servers omit it) */
  kind?: string;
  /** JSON string or object, used by `share` messages */
  meta?: string | Record<string, unknown> | null;
  /** display name of the sender (group threads) */
  fromName?: string;
  /** mc name / uuid of the sender for avatars in group threads */
  fromMcName?: string;
  fromMcUuid?: string;
}

export interface ChaldConversation {
  user: {
    id: number;
    chaldId: string;
    mcName: string;
    mcUuid?: string;
    displayName: string;
    online: boolean;
    presence: string;
    activity: string;
  };
  lastMessage: ChaldMessage | null;
  unread: number;
}

/** Group chat on the Chald Friends server */
export interface ChaldGroup {
  id: number;
  name: string;
  ownerId: number;
  /** member user ids (including owner) */
  memberIds: number[];
  members?: ChaldUser[];
  lastMessage?: ChaldMessage | null;
  unread?: number;
  createdAt: number;
}

/** Technical support ticket on the Chald Friends server (/support website and launcher). */
export interface SupportAgent {
  id: number;
  displayName: string;
  chaldId?: string;
  login?: string;
  mcName?: string;
  supportAgent: boolean;
  isAdmin?: boolean;
  assignedTickets?: number;
  online?: boolean;
}

export interface SupportTicket {
  id: number;
  /** Human-friendly ticket number, e.g. TK-0001 (derived from the server-side id). */
  number?: string;
  userId: number;
  userName: string;
  subject: string;
  /** low | normal | high | urgent */
  priority: string;
  /** open | assigned | answered | closed */
  status: string;
  assignedAgentId: number;
  assignedAgentName: string;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  lastMessage: string;
  unread: number;
}

export interface SupportMessage {
  id: number;
  ticketId: number;
  senderId: number;
  senderName: string;
  /** user | agent | admin | system */
  role: string;
  body: string;
  createdAt: number;
  readAt: number | null;
  mine: boolean;
}

export interface SupportTicketDetail {
  ticket: SupportTicket;
  messages: SupportMessage[];
  supportAgent: boolean;
  agents?: SupportAgent[];
}

export interface SupportTicketsResult {
  tickets: SupportTicket[];
  supportAgent: boolean;
  stats?: Record<string, number>;
}

export interface SupportConfig {
  ok: boolean;
  supportAgent: boolean;
  agents: SupportAgent[];
  me: ChaldUser;
}

export type SantaBehavior = 'angel' | 'good' | 'mixed' | 'naughty';

/** A letter to Ded Moroz. The reply stays empty until the server delivers it (December 31). */
export interface SantaLetter {
  id: number;
  userId: number;
  name: string;
  behavior: SantaBehavior;
  text: string;
  year: number;
  createdAt: number;
  delivered: boolean;
  deliveredAt: number | null;
  answered: boolean;
  reply: string;
  replySource: string;
  replyAt: number | null;
  mine: boolean;
}

export interface SantaConfig {
  ok: boolean;
  seasonYear: number;
  /** letters are accepted (December 1 … January 1) */
  active: boolean;
  /** unix seconds when replies are revealed */
  deliveryAt: number;
  serverTime: number;
  isAdmin: boolean;
  isStaff: boolean;
  letter: SantaLetter | null;
}

/** A letter as the administrator sees it: the sender's Chald profile is attached. */
export interface SantaAdminLetter extends SantaLetter {
  userName?: string;
  userMcName?: string;
  userChaldId?: string;
}

export interface SantaAdminStats {
  total: number;
  answered: number;
  pending: number;
  delivered: number;
}

export interface SantaAdminResult {
  letters: SantaAdminLetter[];
  stats: SantaAdminStats;
  /** unix seconds when replies are revealed */
  deliveryAt: number;
  serverTime: number;
}

export interface ChaldPackSummary {
  name: string;
  description: string;
  mcVersion: string;
  loader: { type: LoaderType; version: string | null };
  /** files that will be downloaded from Modrinth */
  downloads: number;
  /** files taken from the archive itself */
  overrideFiles: number;
  overrideBytes: number;
}

export interface ChaldPackExportResult {
  downloads: number;
  /** of `downloads`: files that were not installed through the launcher but recognised on Modrinth by hash */
  identified: number;
  bundledFiles: number;
  bundledBytes: number;
  /** files that had to be packed instead of listed, with the reason */
  notices: string[];
}

export interface ModUpdateInfo {
  versionId: string;
  versionNumber: string;
  name: string;
  type: 'release' | 'beta' | 'alpha';
  published: string;
  fileName: string;
  size: number;
  changelog: string;
  requiredDeps: number;
}

export interface InstalledMod {
  file: string;
  name: string;
  version: string | null;
  enabled: boolean;
  size: number;
  /** Modrinth project, recognised by the file hash; null = not on Modrinth (or not checked) */
  projectId: string | null;
  slug: string | null;
  iconDataUrl: string | null;
  source: 'modrinth' | 'unknown';
  update: ModUpdateInfo | null;
}

export interface InstalledModsReport {
  mods: InstalledMod[];
  checkedAt: string;
  /** set when Modrinth could not be reached: the local list is still complete */
  error: string | null;
}

export type StorageTarget = 'cache' | 'updates' | 'logs';

/** Sizes in bytes. */
export interface StorageUsage {
  total: number;
  cache: number;
  updates: number;
  logs: number;
  instances: number;
  shared: number;
  other: number;
  dir: string;
}
