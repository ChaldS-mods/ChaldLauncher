"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pluginInstallZipSchema = exports.studioBuildSchema = exports.modrinthSearchSchema = exports.modrinthVersionsSchema = exports.modrinthIdSchema = exports.fileNameSchema = exports.mojangStoreSchema = exports.mojangLaunchSchema = exports.dnsTestSchema = exports.appSettingsPatchSchema = exports.appSettingsSchema = exports.changeVersionSchema = exports.arrangeInstancesSchema = exports.updateInstanceSchema = exports.createInstanceSchema = exports.instanceSettingsSchema = exports.serverUpdateSchema = exports.serverConfigSchema = exports.serverCreateSchema = exports.serverLimitsSchema = exports.serverCoreSchema = exports.serverIdSchema = exports.instanceIdSchema = exports.elyLoginSchema = exports.offlineNameSchema = exports.presencePageSchema = void 0;
const zod_1 = require("zod");
const dns_1 = require("./dns");
const mojang_1 = require("./mojang");
const presence_1 = require("./presence");
const home_1 = require("./home");
exports.presencePageSchema = zod_1.z.enum(presence_1.PRESENCE_PAGES);
exports.offlineNameSchema = zod_1.z.string().regex(/^[A-Za-z0-9_]{3,16}$/, 'Ник: 3–16 символов, только A-Z, a-z, 0-9 и «_»');
exports.elyLoginSchema = zod_1.z.object({
    username: zod_1.z.string().trim().min(1, 'Введи логин Ely.by').max(64),
    password: zod_1.z.string().min(1, 'Введи пароль Ely.by').max(256),
    /** one-time code for 2FA accounts; Ely expects it appended to the password */
    totp: zod_1.z.string().trim().max(16).optional(),
}).strict();
const memory = zod_1.z.number().int().min(256).max(65536);
const dim = (min, max) => zod_1.z.number().int().min(min).max(max);
exports.instanceIdSchema = zod_1.z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'ID: a-z, 0-9, "-" и "_", до 64 символов');
exports.serverIdSchema = zod_1.z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, 'ID сервера: a-z, 0-9, "-" и "_", до 64 символов');
exports.serverCoreSchema = zod_1.z.enum([
    'vanilla', 'paper', 'folia', 'purpur', 'leaf', 'fabric', 'forge', 'neoforge',
    'quilt', 'mohist', 'magma', 'spigot', 'waterfall', 'velocity',
]);
exports.serverLimitsSchema = {
    cpuLimit: zod_1.z.number().int().min(1).max(100).nullable().default(null),
    memoryLimitMb: zod_1.z.number().int().min(512).max(65536).nullable().default(null),
    diskLimitGb: zod_1.z.number().int().min(1).max(4096).nullable().default(null),
};
exports.serverCreateSchema = zod_1.z.object({
    name: zod_1.z.string().trim().min(1, 'Введи название сервера').max(64),
    instanceId: exports.instanceIdSchema,
    /** Folder name inside the instance's `saves`; validated again on the backend. */
    world: zod_1.z.string().trim().min(1).max(255),
    /** Explicit version for the server jar. Empty/absent = use the source instance's version. */
    version: zod_1.z.string().trim().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия').optional(),
    core: exports.serverCoreSchema,
    port: zod_1.z.number().int().min(1).max(65535),
    /** Use the very same world folder as single-player instead of copying it. */
    sharedWorld: zod_1.z.boolean().default(true),
    ...exports.serverLimitsSchema,
});
exports.serverConfigSchema = exports.serverCreateSchema.extend({
    id: exports.serverIdSchema,
    createdAt: zod_1.z.string(),
});
/** Live edits from the server control panel. Only the fields shown there may change. */
exports.serverUpdateSchema = zod_1.z.object({
    id: exports.serverIdSchema,
    name: zod_1.z.string().trim().min(1).max(64).optional(),
    version: zod_1.z.string().trim().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия').optional(),
    port: zod_1.z.number().int().min(1).max(65535).optional(),
    cpuLimit: exports.serverLimitsSchema.cpuLimit.optional(),
    memoryLimitMb: exports.serverLimitsSchema.memoryLimitMb.optional(),
    diskLimitGb: exports.serverLimitsSchema.diskLimitGb.optional(),
}).strict();
exports.instanceSettingsSchema = zod_1.z
    .object({
    javaPath: zod_1.z.string().max(1024),
    memoryMinMb: memory.nullable(),
    memoryMaxMb: memory.nullable(),
    jvmArgs: zod_1.z.string().max(2000),
    width: dim(320, 7680).nullable(),
    height: dim(240, 4320).nullable(),
    fullscreen: zod_1.z.boolean().nullable(),
})
    .refine((s) => s.memoryMinMb == null || s.memoryMaxMb == null || s.memoryMinMb <= s.memoryMaxMb, {
    message: 'Минимум памяти не может быть больше максимума',
    path: ['memoryMinMb'],
});
exports.createInstanceSchema = zod_1.z.object({
    id: exports.instanceIdSchema.optional(),
    name: zod_1.z.string().trim().min(1, 'Введи название').max(48, 'Не длиннее 48 символов'),
    description: zod_1.z.string().trim().max(120).default(''),
    mcVersion: zod_1.z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия'),
    loader: zod_1.z.object({
        type: zod_1.z.enum(['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']),
        version: zod_1.z.string().max(64).nullable(),
    }),
    kind: zod_1.z.enum(['official', 'modded', 'custom']),
    source: zod_1.z.literal('chaldi').optional(),
    coverColor: zod_1.z.number().int().min(0).max(7).default(0),
    settings: exports.instanceSettingsSchema,
});
exports.updateInstanceSchema = zod_1.z.object({
    name: zod_1.z.string().trim().min(1).max(48).optional(),
    description: zod_1.z.string().trim().max(120).optional(),
    kind: zod_1.z.enum(['official', 'modded', 'custom']).optional(),
    source: zod_1.z.literal('chaldi').optional(),
    coverColor: zod_1.z.number().int().min(0).max(7).optional(),
    settings: exports.instanceSettingsSchema.optional(),
});
/** Full desired state of the instances menu: visual order + which of them are pinned. */
exports.arrangeInstancesSchema = zod_1.z.object({
    ids: zod_1.z.array(exports.instanceIdSchema).max(1000),
    pinnedIds: zod_1.z.array(exports.instanceIdSchema).max(1000),
});
/** Move an existing instance to another Minecraft version and/or another loader. */
exports.changeVersionSchema = zod_1.z.object({
    id: exports.instanceIdSchema,
    mcVersion: zod_1.z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/, 'Некорректная версия'),
    loader: zod_1.z.object({
        type: zod_1.z.enum(['vanilla', 'fabric', 'quilt', 'forge', 'neoforge']),
        version: zod_1.z.string().max(64).nullable(),
    }),
    /** copy saves/ to <instance>/backups before the switch */
    backupSaves: zod_1.z.boolean(),
    /** rename mods/*.jar to *.jar.disabled (mods of another version / loader do not load) */
    disableMods: zod_1.z.boolean(),
}).refine((v) => v.loader.type === 'vanilla' || !!v.loader.version, { message: 'Выбери версию загрузчика', path: ['loader'] });
const hexColor = zod_1.z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Цвет: формат #rrggbb');
const settingsBase = zod_1.z.object({
    instancesDir: zod_1.z.string().max(1024),
    downloadsDir: zod_1.z.string().max(1024),
    downloadThreads: zod_1.z.number().int().min(1).max(32).default(16),
    downloadCache: zod_1.z.boolean().default(true),
    javaPath: zod_1.z.string().max(1024),
    memoryMinMb: memory,
    memoryMaxMb: memory,
    memoryAuto: zod_1.z.boolean(),
    jvmArgs: zod_1.z.string().max(2000),
    width: dim(320, 7680),
    height: dim(240, 4320),
    fullscreen: zod_1.z.boolean(),
    closeBehavior: zod_1.z.enum(['quit', 'minimize-while-playing']),
    dontShowRepairMenu: zod_1.z.boolean().default(false),
    checkUpdates: zod_1.z.boolean(),
    autoDownloadUpdates: zod_1.z.boolean(),
    autoInstallUpdates: zod_1.z.boolean(),
    uiSounds: zod_1.z.boolean(),
    soundVolume: zod_1.z.number().int().min(0).max(100),
    discordRpc: zod_1.z.boolean(),
    discordShowInstance: zod_1.z.boolean(),
    themeBg: hexColor,
    themeAccent: hexColor,
    themeSecondary: hexColor,
    themeHighlight: hexColor,
    uiScale: zod_1.z.number().int().min(80).max(130),
    cornerStyle: zod_1.z.enum(['sharp', 'normal', 'round']),
    density: zod_1.z.enum(['compact', 'normal', 'roomy']),
    panelOpacity: zod_1.z.number().int().min(40).max(100),
    accentStrength: zod_1.z.number().int().min(30).max(100),
    glow: zod_1.z.number().int().min(0).max(100),
    fontScale: zod_1.z.number().int().min(85).max(125),
    borderWidth: zod_1.z.number().int().min(0).max(3),
    elevation: zod_1.z.number().int().min(0).max(100),
    hoverEffect: zod_1.z.enum(['glow', 'lift', 'none']),
    buttonStyle: zod_1.z.enum(['solid', 'outline', 'soft']),
    titlebarStyle: zod_1.z.enum(['gradient', 'solid', 'glass']),
    sidebarStyle: zod_1.z.enum(['gradient', 'solid', 'transparent']),
    navHighlight: zod_1.z.enum(['bar', 'pill', 'underline']),
    scrollbarStyle: zod_1.z.enum(['thin', 'normal', 'hidden']),
    showTagline: zod_1.z.boolean(),
    fontMode: zod_1.z.enum(['pixel', 'clean']),
    animations: zod_1.z.boolean(),
    compactSidebar: zod_1.z.boolean(),
    sidebarWidth: zod_1.z.number().int().min(180).max(320),
    hiddenPages: zod_1.z.array(zod_1.z.enum(['home', 'instances', 'servers', 'versions', 'mods', 'resourcepacks', 'wardrobe', 'friends', 'support', 'ai', 'modrinth', 'curseforge', 'console', 'improvements', 'mojang'])).max(15),
    sidebarSide: zod_1.z.enum(['left', 'right']),
    panelSide: zod_1.z.enum(['right', 'left', 'bottom', 'hidden']),
    panelWidth: zod_1.z.number().int().min(260).max(560),
    showStatusBar: zod_1.z.boolean(),
    bgImage: zod_1.z.string().max(64).regex(/^[\w-]*$/).default(''),
    bgOpacity: zod_1.z.number().int().min(10).max(100).default(100),
    bgDim: zod_1.z.number().int().min(0).max(80).default(35),
    bgBlur: zod_1.z.number().int().min(0).max(40).default(0),
    bgPanelBlur: zod_1.z.number().int().min(0).max(30).default(12),
    bgFit: zod_1.z.enum(['cover', 'contain', 'stretch', 'tile']).default('cover'),
    bgPosition: zod_1.z.enum(['center', 'top', 'bottom', 'left', 'right']).default('center'),
    bgSaturation: zod_1.z.number().int().min(0).max(200).default(100),
    bgBrightness: zod_1.z.number().int().min(50).max(150).default(100),
    bgHue: zod_1.z.number().int().min(0).max(360).default(0),
    bgMotion: zod_1.z.boolean().default(false),
    aiInstructions: zod_1.z.string().max(4000).default(''),
    aiPluginWriting: zod_1.z.boolean().default(false),
    customCss: zod_1.z.string().max(20000),
    customHtml: zod_1.z.string().max(20000),
    updateRepo: zod_1.z.string().regex(/^$|^[\w.-]+\/[\w.-]+$/, 'Формат: владелец/репозиторий'),
    dnsMode: zod_1.z.enum(['system', 'plain', 'doh']),
    dnsServers: zod_1.z.string().max(200).refine((v) => v.trim() === '' || (0, dns_1.parseDnsServers)(v) !== null, 'DNS: до 4 IP-адресов через запятую, например 1.1.1.1, 8.8.8.8'),
    dnsDohUrl: zod_1.z.string().max(256).refine((v) => v.trim() === '' || (0, dns_1.isValidDohUrl)(v.trim()), 'DoH: нужна ссылка вида https://cloudflare-dns.com/dns-query'),
    msClientId: zod_1.z.string().regex(/^$|^[0-9a-fA-F-]{36}$/, 'Client ID — UUID из Azure'),
    accountMode: zod_1.z.enum(['microsoft', 'offline', 'elyby']),
    offlineName: zod_1.z.string().regex(/^$|^[A-Za-z0-9_]{3,16}$/, 'Ник: 3–16 символов, только A-Z, a-z, 0-9 и «_»'),
    lastInstanceId: zod_1.z.string().max(64).nullable(),
    language: zod_1.z.enum(['en', 'ru', 'kk', 'be', 'uk', 'uz', 'ky', 'az', 'tr', 'de', 'es', 'fr']),
    launcherImportSeen: zod_1.z.boolean().default(false),
    friendsServerUrl: zod_1.z.string().max(300).default('https://chaldserver.dynmap.xyz'),
    developerMode: zod_1.z.boolean(),
    homeStyle: zod_1.z.enum(['unified', 'stage']).default('unified'),
    /** custom home-stage doll skin (PNG data URL); empty = account skin or built-in Steve */
    homeSkin: zod_1.z.string().max(120000).regex(/^$|^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, 'Некорректный скин для главной').default(''),
    homeSkinVariant: zod_1.z.enum(['classic', 'slim']).default('classic'),
    homeBgImage: zod_1.z.string().max(64).regex(/^[\w-]*$/).default(''),
    homeBgDim: zod_1.z.number().int().min(0).max(80).default(35),
    homeBgBlur: zod_1.z.number().int().min(0).max(40).default(0),
    homeBgFit: zod_1.z.enum(['cover', 'contain', 'stretch', 'tile']).default('cover'),
    homeBgPosition: zod_1.z.enum(['center', 'top', 'bottom', 'left', 'right']).default('center'),
    homeBgSaturation: zod_1.z.number().int().min(0).max(200).default(100),
    homeBgBrightness: zod_1.z.number().int().min(50).max(150).default(100),
    homeBgHue: zod_1.z.number().int().min(0).max(360).default(0),
    homeBgMotion: zod_1.z.boolean().default(false),
    homeTileSize: zod_1.z.enum(home_1.HOME_TILE_SIZES).default('normal'),
    homeGlow: zod_1.z.number().int().min(0).max(100).default(100),
    homeShowHero: zod_1.z.boolean().default(true),
    homeRailTiles: zod_1.z.array(zod_1.z.enum(home_1.HOME_TILE_IDS)).max(home_1.HOME_TILE_IDS.length).default([...home_1.DEFAULT_HOME_RAIL_TILES]),
    homeBottomTiles: zod_1.z.array(zod_1.z.enum(home_1.HOME_TILE_IDS)).max(home_1.HOME_TILE_IDS.length).default([...home_1.DEFAULT_HOME_BOTTOM_TILES]),
    homeSideOrder: zod_1.z.array(zod_1.z.enum(home_1.HOME_SIDE_IDS)).max(home_1.HOME_SIDE_IDS.length).default([...home_1.DEFAULT_HOME_SIDE_ORDER]),
});
exports.appSettingsSchema = settingsBase.refine((s) => s.memoryMinMb <= s.memoryMaxMb, {
    message: 'Минимум памяти не может быть больше максимума',
    path: ['memoryMinMb'],
});
// Partial patch: unknown keys are rejected, not silently stripped, so a typo cannot look like a successful save.
exports.appSettingsPatchSchema = settingsBase.partial().strict();
exports.dnsTestSchema = zod_1.z.object({
    dnsMode: zod_1.z.enum(['system', 'plain', 'doh']),
    dnsServers: zod_1.z.string().max(200),
    dnsDohUrl: zod_1.z.string().max(256),
});
exports.mojangLaunchSchema = zod_1.z.object({
    game: zod_1.z.enum(mojang_1.MOJANG_GAMES),
    server: zod_1.z.object({ name: zod_1.z.string().max(64), host: zod_1.z.string().max(253), port: zod_1.z.number().int() }).optional(),
});
exports.mojangStoreSchema = zod_1.z.object({ game: zod_1.z.enum(mojang_1.MOJANG_GAMES) });
exports.fileNameSchema = zod_1.z
    .string()
    .min(1)
    .max(255)
    .refine((s) => !/[\\/\0]/.test(s) && s !== '.' && s !== '..', 'Некорректное имя файла');
exports.modrinthIdSchema = zod_1.z.string().regex(/^[A-Za-z0-9]{8}$/, 'Некорректный ID проекта Modrinth');
exports.modrinthVersionsSchema = zod_1.z.object({
    projectId: exports.modrinthIdSchema,
    mcVersion: zod_1.z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/).nullable(),
    loader: zod_1.z.enum(['fabric', 'quilt', 'forge', 'neoforge']).nullable(),
});
exports.modrinthSearchSchema = zod_1.z.object({
    query: zod_1.z.string().trim().max(100),
    type: zod_1.z.enum(['mod', 'modpack', 'resourcepack', 'shader', 'datapack']),
    mcVersion: zod_1.z.string().regex(/^[0-9A-Za-z._+-]{1,40}$/).nullable(),
    loader: zod_1.z.enum(['fabric', 'quilt', 'forge', 'neoforge']).nullable(),
    sort: zod_1.z.enum(['relevance', 'downloads', 'follows', 'newest', 'updated']),
    offset: zod_1.z.number().int().min(0).max(10000),
});
/** Chald Studio build request. Files are written only inside <dataDir>/studio/<id>. */
exports.studioBuildSchema = zod_1.z.object({
    id: zod_1.z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Некорректный ID проекта'),
    name: zod_1.z.string().max(120),
    template: zod_1.z.enum(['fabric', 'forge', 'neoforge', 'quilt', 'bukkit', 'velocity', 'bungee', 'launcher', 'resourcepack', 'blank']),
    files: zod_1.z.record(zod_1.z.string().max(300), zod_1.z.string().max(200000)),
    mode: zod_1.z.enum(['compile', 'package']),
});
/** Installs a .zip launcher plugin: the renderer sends the raw bytes as base64. */
exports.pluginInstallZipSchema = zod_1.z.object({
    fileName: zod_1.z.string().min(1).max(255).regex(/^[^\\/]+\.zip$/i, 'Нужен ZIP-файл'),
    data: zod_1.z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/, 'Некорректные данные ZIP').min(1).max(12 * 1024 * 1024),
});
//# sourceMappingURL=schemas.js.map