import { z } from 'zod';
import { isValidDohUrl, parseDnsServers } from './dns';
import { MOJANG_GAMES } from './mojang';
import { PRESENCE_PAGES } from './presence';
import { DEFAULT_HOME_BOTTOM_TILES, DEFAULT_HOME_RAIL_TILES, DEFAULT_HOME_SIDE_ORDER, HOME_SIDE_IDS, HOME_TILE_IDS, HOME_TILE_SIZES } from './home';

export const presencePageSchema = z.enum(PRESENCE_PAGES);

export const offlineNameSchema = z.string().regex(/^[A-Za-z0-9_]{3,16}$/, 'Ник: 3–16 символов, только A-Z, a-z, 0-9 и «_»');

export const elyLoginSchema = z.object({
  username: z.string().trim().min(1, 'Введи логин Ely.by').max(64),
  password: z.string().min(1, 'Введи пароль Ely.by').max(256),
  /** one-time code for 2FA accounts; Ely expects it appended to the password */
  totp: z.string().trim().max(16).optional(),
}).strict();

const memory = z.number().int().min(256).max(65536);
const dim = (min: number, max: number) => z.number().int().min(min).max(max);

export const instanceIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'ID: a-z, 0-9, "-" и "_", до 64 символов');

export const serverIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'ID сервера: a-z, 0-9, "-" и "_", до 64 символов');

export const serverCoreSchema = z.enum([
  'vanilla', 'paper', 'folia', 'purpur', 'leaf', 'fabric', 'forge', 'neoforge',
  'quilt', 'mohist', 'magma', 'spigot', 'waterfall', 'velocity',
]);

export const serverLimitsSchema = {
  cpuLimit: z.number().int().min(1).max(100).nullable().default(null),
  memoryLimitMb: z.number().int().min(512).max(65536).nullable().default(null),
  diskLimitGb: z.number().int().min(1).max(4096).nullable().default(null),
};

export const serverCreateSchema = z.object({
  name: z.string().trim().min(1, 'Введи название сервера').max(64),
  instanceId: instanceIdSchema,
  /** Folder name inside the instance's `saves`; validated again on the backend. */
  world: z.string().trim().min(1).max(255),
  /** Explicit version for the server jar. Empty/absent = use the source instance's version. */
  version: z.string().trim().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия').optional(),
  core: serverCoreSchema,
  port: z.number().int().min(1).max(65535),
  /** Use the very same world folder as single-player instead of copying it. */
  sharedWorld: z.boolean().default(true),
  ...serverLimitsSchema,
});

export type ServerCreateInput = z.infer<typeof serverCreateSchema>;

export const serverConfigSchema = serverCreateSchema.extend({
  id: serverIdSchema,
  createdAt: z.string(),
});

export type ServerConfigInput = z.infer<typeof serverConfigSchema>;

/** Live edits from the server control panel. Only the fields shown there may change. */
export const serverUpdateSchema = z.object({
  id: serverIdSchema,
  name: z.string().trim().min(1).max(64).optional(),
  version: z.string().trim().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия').optional(),
  port: z.number().int().min(1).max(65535).optional(),
  cpuLimit: serverLimitsSchema.cpuLimit.optional(),
  memoryLimitMb: serverLimitsSchema.memoryLimitMb.optional(),
  diskLimitGb: serverLimitsSchema.diskLimitGb.optional(),
}).strict();

export type ServerUpdateInput = z.infer<typeof serverUpdateSchema>;

export const instanceSettingsSchema = z
  .object({
    javaPath: z.string().max(1024),
    memoryMinMb: memory.nullable(),
    memoryMaxMb: memory.nullable(),
    jvmArgs: z.string().max(2000),
    width: dim(320, 7680).nullable(),
    height: dim(240, 4320).nullable(),
    fullscreen: z.boolean().nullable(),
  })
  .refine((s) => s.memoryMinMb == null || s.memoryMaxMb == null || s.memoryMinMb <= s.memoryMaxMb, {
    message: 'Минимум памяти не может быть больше максимума',
    path: ['memoryMinMb'],
  });

export const createInstanceSchema = z.object({
  id: instanceIdSchema.optional(),
  name: z.string().trim().min(1, 'Введи название').max(48, 'Не длиннее 48 символов'),
  description: z.string().trim().max(120).default(''),
  mcVersion: z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия'),
  loader: z.object({
    type: z.enum(['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']),
    version: z.string().max(64).nullable(),
  }),
  kind: z.enum(['official', 'modded', 'custom']),
  source: z.literal('chaldi').optional(),
  coverColor: z.number().int().min(0).max(7).default(0),
  settings: instanceSettingsSchema,
});
export type CreateInstanceInput = z.infer<typeof createInstanceSchema>;

export const updateInstanceSchema = z.object({
  name: z.string().trim().min(1).max(48).optional(),
  description: z.string().trim().max(120).optional(),
  kind: z.enum(['official', 'modded', 'custom']).optional(),
  source: z.literal('chaldi').optional(),
  coverColor: z.number().int().min(0).max(7).optional(),
  settings: instanceSettingsSchema.optional(),
});
export type UpdateInstanceInput = z.infer<typeof updateInstanceSchema>;

/** Full desired state of the instances menu: visual order + which of them are pinned. */
export const arrangeInstancesSchema = z.object({
  ids: z.array(instanceIdSchema).max(1000),
  pinnedIds: z.array(instanceIdSchema).max(1000),
});
export type ArrangeInstancesInput = z.infer<typeof arrangeInstancesSchema>;

/** Move an existing instance to another Minecraft version and/or another loader. */
export const changeVersionSchema = z.object({
  id: instanceIdSchema,
  mcVersion: z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия'),
  loader: z.object({
    type: z.enum(['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']),
    version: z.string().max(64).nullable(),
  }),
  /** copy saves/ to <instance>/backups before the switch */
  backupSaves: z.boolean(),
  /** rename mods/*.jar to *.jar.disabled (mods of another version / loader do not load) */
  disableMods: z.boolean(),
}).refine((v) => v.loader.type === 'vanilla' || !!v.loader.version, { message: 'Выбери версию загрузчика', path: ['loader'] });
export type ChangeVersionInput = z.infer<typeof changeVersionSchema>;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Цвет: формат #rrggbb');

const settingsBase = z.object({
  instancesDir: z.string().max(1024),
  downloadsDir: z.string().max(1024),
  downloadThreads: z.number().int().min(1).max(32).default(16),
  downloadCache: z.boolean().default(true),
  javaPath: z.string().max(1024),
  memoryMinMb: memory,
  memoryMaxMb: memory,
  memoryAuto: z.boolean(),
  jvmArgs: z.string().max(2000),
  width: dim(320, 7680),
  height: dim(240, 4320),
  fullscreen: z.boolean(),
  closeBehavior: z.enum(['quit', 'minimize-while-playing']),
  dontShowRepairMenu: z.boolean().default(false),
  checkUpdates: z.boolean(),
  autoDownloadUpdates: z.boolean(),
  autoInstallUpdates: z.boolean(),
  uiSounds: z.boolean(),
  soundVolume: z.number().int().min(0).max(100),
  discordRpc: z.boolean(),
  discordShowInstance: z.boolean(),
  themeBg: hexColor,
  themeAccent: hexColor,
  themeSecondary: hexColor,
  themeHighlight: hexColor,
  uiScale: z.number().int().min(80).max(130),
  cornerStyle: z.enum(['sharp', 'normal', 'round']),
  density: z.enum(['compact', 'normal', 'roomy']),
  panelOpacity: z.number().int().min(40).max(100),
  accentStrength: z.number().int().min(30).max(100),
  glow: z.number().int().min(0).max(100),
  fontScale: z.number().int().min(85).max(125),
  borderWidth: z.number().int().min(0).max(3),
  elevation: z.number().int().min(0).max(100),
  hoverEffect: z.enum(['glow', 'lift', 'none']),
  buttonStyle: z.enum(['solid', 'outline', 'soft']),
  titlebarStyle: z.enum(['gradient', 'solid', 'glass']),
  sidebarStyle: z.enum(['gradient', 'solid', 'transparent']),
  navHighlight: z.enum(['bar', 'pill', 'underline']),
  scrollbarStyle: z.enum(['thin', 'normal', 'hidden']),
  showTagline: z.boolean(),
  fontMode: z.enum(['pixel', 'clean']),
  animations: z.boolean(),
  compactSidebar: z.boolean(),
  sidebarWidth: z.number().int().min(180).max(320),
  hiddenPages: z.array(z.enum(['home', 'instances', 'servers', 'versions', 'mods', 'resourcepacks', 'wardrobe', 'friends', 'support', 'ai', 'modrinth', 'curseforge', 'console', 'improvements', 'mojang'])).max(15),
  sidebarSide: z.enum(['left', 'right']),
  panelSide: z.enum(['right', 'left', 'bottom', 'hidden']),
  panelWidth: z.number().int().min(260).max(560),
  showStatusBar: z.boolean(),
  bgImage: z.string().max(64).regex(/^[\w-]*$/).default(''),
  bgOpacity: z.number().int().min(10).max(100).default(100),
  bgDim: z.number().int().min(0).max(80).default(35),
  bgBlur: z.number().int().min(0).max(40).default(0),
  bgPanelBlur: z.number().int().min(0).max(30).default(12),
  bgFit: z.enum(['cover', 'contain', 'stretch', 'tile']).default('cover'),
  bgPosition: z.enum(['center', 'top', 'bottom', 'left', 'right']).default('center'),
  bgSaturation: z.number().int().min(0).max(200).default(100),
  bgBrightness: z.number().int().min(50).max(150).default(100),
  bgHue: z.number().int().min(0).max(360).default(0),
  bgMotion: z.boolean().default(false),
  aiInstructions: z.string().max(4000).default(''),
  aiPluginWriting: z.boolean().default(false),
  customCss: z.string().max(20000),
  customHtml: z.string().max(20000),
  updateRepo: z.string().regex(/^$|^[\w.-]+\/[\w.-]+$/, 'Формат: владелец/репозиторий'),
  dnsMode: z.enum(['system', 'plain', 'doh']),
  dnsServers: z.string().max(200).refine((v) => v.trim() === '' || parseDnsServers(v) !== null, 'DNS: до 4 IP-адресов через запятую, например 1.1.1.1, 8.8.8.8'),
  dnsDohUrl: z.string().max(256).refine((v) => v.trim() === '' || isValidDohUrl(v.trim()), 'DoH: нужна ссылка вида https://cloudflare-dns.com/dns-query'),
  msClientId: z.string().regex(/^$|^[0-9a-fA-F-]{36}$/, 'Client ID — UUID из Azure'),
  accountMode: z.enum(['microsoft', 'offline', 'elyby']),
  offlineName: z.string().regex(/^$|^[A-Za-z0-9_]{3,16}$/, 'Ник: 3–16 символов, только A-Z, a-z, 0-9 и «_»'),
  lastInstanceId: z.string().max(64).nullable(),
  language: z.enum(['en', 'ru', 'kk', 'be', 'uk', 'uz', 'ky', 'az', 'tr', 'de', 'es', 'fr']),
  launcherImportSeen: z.boolean().default(false),
  friendsServerUrl: z.string().max(300).default('https://chaldserver.dynmap.xyz'),
  developerMode: z.boolean(),
  homeStyle: z.enum(['unified', 'stage']).default('unified'),
  /** custom home-stage doll skin (PNG data URL); empty = account skin or built-in Steve */
  homeSkin: z.string().max(120000).regex(/^$|^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, 'Некорректный скин для главной').default(''),
  homeSkinVariant: z.enum(['classic', 'slim']).default('classic'),
  homeBgImage: z.string().max(64).regex(/^[\w-]*$/).default(''),
  homeBgDim: z.number().int().min(0).max(80).default(35),
  homeBgBlur: z.number().int().min(0).max(40).default(0),
  homeBgFit: z.enum(['cover', 'contain', 'stretch', 'tile']).default('cover'),
  homeBgPosition: z.enum(['center', 'top', 'bottom', 'left', 'right']).default('center'),
  homeBgSaturation: z.number().int().min(0).max(200).default(100),
  homeBgBrightness: z.number().int().min(50).max(150).default(100),
  homeBgHue: z.number().int().min(0).max(360).default(0),
  homeBgMotion: z.boolean().default(false),
  homeTileSize: z.enum(HOME_TILE_SIZES).default('normal'),
  homeGlow: z.number().int().min(0).max(100).default(100),
  homeShowHero: z.boolean().default(true),
  homeRailTiles: z.array(z.enum(HOME_TILE_IDS)).max(HOME_TILE_IDS.length).default([...DEFAULT_HOME_RAIL_TILES]),
  homeBottomTiles: z.array(z.enum(HOME_TILE_IDS)).max(HOME_TILE_IDS.length).default([...DEFAULT_HOME_BOTTOM_TILES]),
  homeSideOrder: z.array(z.enum(HOME_SIDE_IDS)).max(HOME_SIDE_IDS.length).default([...DEFAULT_HOME_SIDE_ORDER]),
});

export const appSettingsSchema = settingsBase.refine((s) => s.memoryMinMb <= s.memoryMaxMb, {
  message: 'Минимум памяти не может быть больше максимума',
  path: ['memoryMinMb'],
});
// Partial patch: unknown keys are rejected, not silently stripped, so a typo cannot look like a successful save.
export const appSettingsPatchSchema = settingsBase.partial().strict();

export const dnsTestSchema = z.object({
  dnsMode: z.enum(['system', 'plain', 'doh']),
  dnsServers: z.string().max(200),
  dnsDohUrl: z.string().max(256),
});

export const mojangLaunchSchema = z.object({
  game: z.enum(MOJANG_GAMES),
  server: z.object({ name: z.string().max(64), host: z.string().max(253), port: z.number().int() }).optional(),
});
export const mojangStoreSchema = z.object({ game: z.enum(MOJANG_GAMES) });

export const fileNameSchema = z
  .string()
  .min(1)
  .max(255)
  .refine((s) => !/[\\/\0]/.test(s) && s !== '.' && s !== '..', 'Некорректное имя файла');

export const modrinthIdSchema = z.string().regex(/^[A-Za-z0-9]{8}$/, 'Некорректный ID проекта Modrinth');
export const modrinthVersionsSchema = z.object({
  projectId: modrinthIdSchema,
  mcVersion: z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/).nullable(),
  loader: z.enum(['fabric', 'quilt', 'forge', 'neoforge']).nullable(),
});
export const modrinthSearchSchema = z.object({
  query: z.string().trim().max(100),
  type: z.enum(['mod', 'modpack', 'resourcepack', 'shader', 'datapack']),
  mcVersion: z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/).nullable(),
  loader: z.enum(['fabric', 'quilt', 'forge', 'neoforge']).nullable(),
  sort: z.enum(['relevance', 'downloads', 'follows', 'newest', 'updated']),
  offset: z.number().int().min(0).max(10000),
});

/** Chald Studio build request. Files are written only inside <dataDir>/studio/<id>. */
export const studioBuildSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Некорректный ID проекта'),
  name: z.string().max(120),
  template: z.enum(['fabric', 'forge', 'neoforge', 'quilt', 'bukkit', 'velocity', 'bungee', 'launcher', 'resourcepack', 'blank']),
  files: z.record(z.string().max(300), z.string().max(200000)),
  mode: z.enum(['compile', 'package']),
});

/** Installs a .zip launcher plugin: the renderer sends the raw bytes as base64. */
export const pluginInstallZipSchema = z.object({
  fileName: z.string().min(1).max(255).regex(/^[^\\/]+\.zip$/i, 'Нужен ZIP-файл'),
  data: z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Некорректные данные ZIP').min(1).max(12 * 1024 * 1024),
});
