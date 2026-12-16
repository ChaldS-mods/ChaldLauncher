import type {
  AccountSkin, AccountCape, CapeListResult, AppInfo, ChaldPackExportResult, ChaldPackSummary, AppSettings, AuthState, ContentEntry, GameLogEvent, GameNoticeEvent, GameStatusEvent, InstanceView, JavaInstall,
  LoaderType, LoaderVersionEntry, LocalServerStatus, McVersionEntry, ModrinthProjectInfo, ModrinthSearchInput, ModrinthSearchResult, ModrinthType, ModrinthVersionInfo, ModrinthVersionsInput, DnsTestResult, NetEntry, OpFiles, OpProgress, ServerConfig, ServerStats, SkinEntry, SkinImportResult, UpdateInfo, DeviceCodeInfo,
} from './types';
import type { LauncherSource } from './launchers';
import type { ArchiveApplyResult, ContentAddResult } from './archive';
import type { DnsMode } from './dns';
import type { MojangGameId, MojangStatus, BedrockServer } from './mojang';
import type { SkinVariant } from './skin';
import type { PresencePage } from './presence';
import type { ArrangeInstancesInput, ChangeVersionInput, CreateInstanceInput, UpdateInstanceInput } from './schemas';
import type { ServerSyncResult } from './serverSync';
import type { AiChatRequest, AiChatResponse, AiLimit, AiModPlanProgress, AiModPlanRequest, AiModPlanResponse, AiProgressEvent } from './ai';
import type { StudioBuildRequest, StudioBuildResult } from './studio';

type Ch<Req, Res> = { req: Req; res: Res };

/** Result of the fast, local-only audit of installed jar manifests. */
export interface ModAuditEntry {
  modId?: string;
  requiredBy?: string;
  conflictsWith?: string;
  installedVersion?: string;
  versionRange?: string;
  file?: string;
  otherFile?: string;
  version?: string;
  installed?: { version: string; file: string }[];
}
export interface ModAudit {
  ok: boolean;
  installedModIds: string[];
  missing: ModAuditEntry[];
  conflicts: ModAuditEntry[];
  duplicates: ModAuditEntry[];
  versionMismatches: ModAuditEntry[];
}

/** Result of the bounded local repair: conflicting jars are disabled, up to 8 missing mods fetched. */
export interface ModpackRepairResult {
  ok: boolean;
  disabled: string[];
  installedDependencies: unknown[];
  failedDependencies: unknown[];
  audit: ModAudit;
}

export interface IpcContract {
  'app:info': Ch<void, AppInfo>;
  /** Disk space taken by the launcher, and cleanup of what is safe to remove. */
  /** Launcher crash reports (opt-in). */
  'crash:send': Ch<{ message: string; stack: string }, { ok: boolean }>;
  'crash:flush': Ch<void, { ok: boolean }>;
  'storage:usage': Ch<void, import('./types').StorageUsage>;
  'storage:clean': Ch<{ target: import('./types').StorageTarget }, { freed: number }>;
  'window:control': Ch<'minimize' | 'maximize' | 'close', void>;
  'settings:get': Ch<void, AppSettings>;
  'settings:set': Ch<Partial<AppSettings>, AppSettings>;
  'dialog:pickDirectory': Ch<{ title: string }, string | null>;
  /** the page the user is on now (for the Discord status) */
  'presence:page': Ch<PresencePage, void>;

  /** Chald Studio: write the project to disk and compile/package it with the local JDK. */
  'studio:build': Ch<StudioBuildRequest, StudioBuildResult>;
  /** Reads an uploaded .zip plugin and returns its safe text files. */
  'plugin:installZip': Ch<
    { fileName: string; data: string },
    { files: Record<string, string>; warnings: string[] }
  >;

  'instances:list': Ch<void, InstanceView[]>;
  'instances:create': Ch<CreateInstanceInput, InstanceView>;
  'instances:update': Ch<{ id: string; patch: UpdateInstanceInput }, InstanceView>;
  'instances:duplicate': Ch<{ id: string; name: string }, InstanceView>;
  'instances:remove': Ch<{ id: string; confirm: true }, void>;
  'instances:openFolder': Ch<{ id: string }, void>;
  'instances:setCover': Ch<{ id: string }, InstanceView | null>;
  'instances:install': Ch<{ id: string }, void>;
  'instances:cancelInstall': Ch<{ id: string }, void>;
  /** moves the instance to another Minecraft version / loader; progress comes as op:progress (opId install:<id>) */
  'instances:changeVersion': Ch<ChangeVersionInput, void>;
  /** Best-effort: re-download missing tracked mod/resource files (Modrinth/CurseForge) */
  'instances:repairContent': Ch<{ id: string }, void>;
  'instances:select': Ch<{ id: string | null }, void>;
  /** Persists the manual order and the pinned set of the instances menu; returns the newly sorted list. */
  'instances:arrange': Ch<ArrangeInstancesInput, InstanceView[]>;

  'versions:minecraft': Ch<{ refresh: boolean }, McVersionEntry[]>;
  'versions:loaders': Ch<{ loader: LoaderType; mcVersion: string }, LoaderVersionEntry[]>;

  'content:list': Ch<{ id: string; kind: 'mods' | 'resourcepacks' }, ContentEntry[]>;
  'content:toggle': Ch<{ id: string; kind: 'mods' | 'resourcepacks'; file: string }, void>;
  'content:remove': Ch<{ id: string; kind: 'mods' | 'resourcepacks'; file: string; confirm: true }, void>;
  'content:import': Ch<{ id: string; kind: 'mods' | 'resourcepacks' }, number>;
  /**
   * Adds mods: .jar files and .zip archives (picked in a dialog when `paths` is null, or dropped on the page).
   * An archive with only mods goes straight to mods/; one with other folders is returned in `pending` for the user to decide.
   */
  'content:add': Ch<{ id: string; paths: string[] | null }, ContentAddResult>;
  /** the user's decision about one pending archive: only its mods, or everything into its own folders */
  'content:applyArchive': Ch<{ id: string; token: string; mode: 'mods' | 'all' }, ArchiveApplyResult>;
  'content:openFolder': Ch<{ id: string; kind: 'mods' | 'resourcepacks' }, void>;

  'instances:worlds': Ch<{ id: string }, string[]>;

  'modrinth:search': Ch<ModrinthSearchInput, ModrinthSearchResult>;
  'modrinth:project': Ch<{ projectId: string }, ModrinthProjectInfo>;
  'modrinth:versions': Ch<ModrinthVersionsInput, ModrinthVersionInfo[]>;
  'modrinth:openPage': Ch<{ type: ModrinthType; slug: string }, void>;
  /** versionId = a specific version; omitted/null = newest compatible */
  'modrinth:install': Ch<{ id: string; projectId: string; kind: 'mod' | 'resourcepack' | 'shader' | 'datapack'; versionId?: string | null; worldName?: string | null }, string[]>;
  /** Whole server-built plan in one call: metadata and all files are resolved/downloaded in parallel. */
  'modrinth:installPlan': Ch<
    { id: string; items: Array<{ projectId: string; versionId?: string | null }> },
    Array<{ projectId: string; files: string[]; alreadyInstalled: boolean; code?: string | null; error?: string | null }>
  >;
  /** ids of Modrinth projects already installed in the instance */
  'modrinth:installed': Ch<{ id: string; kind: 'mod' | 'resourcepack' | 'shader' | 'datapack' }, string[]>;
  'modrinth:installPack': Ch<{ projectId: string; versionId?: string | null }, void>;
  'modrinth:cancelPack': Ch<{ projectId: string }, void>;

  'curseforge:search': Ch<
    {
      query: string;
      classType: 'mod' | 'modpack' | 'resourcepack' | 'shader' | 'datapack';
      mcVersion: string | null;
      loader: 'fabric' | 'quilt' | 'forge' | 'neoforge' | null;
      sort: 'featured' | 'popularity' | 'lastUpdated' | 'name' | 'totalDownloads';
      offset: number;
    },
    import('./types').CurseForgeSearchResult
  >;
  'curseforge:project': Ch<{ modId: number }, import('./types').CurseForgeProjectInfo>;
  'curseforge:files': Ch<{ modId: number; mcVersion: string | null; loader: 'fabric' | 'quilt' | 'forge' | 'neoforge' | null }, import('./types').CurseForgeFileInfo[]>;
  'curseforge:install': Ch<{ id: string; modId: number; kind: 'mod' | 'resourcepack' | 'shader' | 'datapack'; fileId?: number | null; worldName?: string | null }, string>;
  /** Downloads a CurseForge modpack as a new instance (background, progress via op:progress). */
  'curseforge:installPack': Ch<{ modId: number; fileId?: number | null }, void>;
  'curseforge:installed': Ch<{ id: string; kind: 'mod' | 'resourcepack' | 'shader' | 'datapack' }, number[]>;
  'curseforge:openPage': Ch<{ slug: string }, void>;

  /** opens a file dialog, validates the chosen .chaldlauncher file; null = dialog cancelled. Nothing is written. */
  'chaldpack:inspect': Ch<void, { token: string; summary: ChaldPackSummary } | null>;
  /** creates the instance from an inspected file; progress comes as op:progress (opId modpack:chald:<token>) */
  'chaldpack:import': Ch<{ token: string }, void>;
  /** save dialog + export; null = dialog cancelled */
  'chaldpack:export': Ch<{ id: string; includeWorlds: boolean }, (ChaldPackExportResult & { file: string }) | null>;

  /** opens a file dialog, validates the chosen local .mrpack; null = dialog cancelled. Nothing is written. */
  'mrpack:inspect': Ch<void, { token: string; summary: ChaldPackSummary } | null>;
  /** creates the instance from an inspected .mrpack; progress comes as op:progress (opId modpack:mrpack:<token>) */
  'mrpack:import': Ch<{ token: string }, void>;

  /** other launchers found on this PC (all supported ones are listed; `found` tells which are installed) */
  'launchers:detect': Ch<void, LauncherSource[]>;
  /** folder dialog + recognising what is in the folder; null = dialog cancelled */
  'launchers:pickFolder': Ch<void, LauncherSource | null>;
  /** copies the chosen instances; progress comes as op:progress (opId modpack:import-<batch>) */
  'launchers:import': Ch<{ tokens: string[] }, { batch: string }>;
  'launchers:cancel': Ch<{ batch: string }, void>;

  'wardrobe:list': Ch<void, SkinEntry[]>;
  'wardrobe:import': Ch<void, SkinImportResult>;
  /** Downloads a skin by Ely.by nickname into the wardrobe. */
  'wardrobe:importElyBy': Ch<{ nickname: string }, SkinImportResult>;
  'wardrobe:update': Ch<{ id: string; patch: { name?: string; variant?: SkinVariant } }, SkinEntry>;
  'wardrobe:remove': Ch<{ id: string; confirm: true }, void>;
  /** Microsoft account only: the skin that is on the account now (null = none) */
  'wardrobe:current': Ch<void, AccountSkin | null>;
  'wardrobe:saveCurrent': Ch<{ name: string }, SkinImportResult>;
  'wardrobe:apply': Ch<{ id: string }, AccountSkin>;
  'wardrobe:reset': Ch<void, void>;
  /** Official account capes (Microsoft login only) */
  'wardrobe:listCapes': Ch<void, CapeListResult>;
  'wardrobe:equipCape': Ch<{ id: string }, CapeListResult>;
  'wardrobe:unequipCape': Ch<void, CapeListResult>;

  /** Chald Friends (local social server) */
  'friends:session': Ch<{ chaldId?: string | null }, import('./types').ChaldSessionResult>;
  /** a custom login (the Chald ID defaults to it); the nickname is used only when no login is supplied */
  'friends:register': Ch<{ login?: string; chaldId?: string; password: string }, import('./types').ChaldSessionResult>;
  'friends:login': Ch<{ login: string; password: string }, import('./types').ChaldSessionResult>;
  'friends:logout': Ch<void, boolean>;
  /** true once after an old Chald account (made before login = nickname) was reset: the user must register again */
  'friends:legacyReset': Ch<void, boolean>;
  'friends:me': Ch<void, import('./types').ChaldUser>;
  'friends:profile': Ch<void, Record<string, unknown>>;
  'friends:claimDaily': Ch<void, Record<string, unknown>>;
  'friends:rewards': Ch<void, Record<string, unknown>>;
  'friends:updateMe': Ch<{ displayName?: string; bio?: string; chaldId?: string }, import('./types').ChaldUser>;
  'friends:search': Ch<{ q: string }, import('./types').ChaldUser[]>;
  'friends:list': Ch<void, import('./types').ChaldFriendsList>;
  'friends:request': Ch<{ toChaldId?: string; toMcName?: string; toUserId?: number }, unknown>;
  'friends:accept': Ch<{ requestId: number }, unknown>;
  'friends:reject': Ch<{ requestId: number }, unknown>;
  'friends:remove': Ch<{ userId: number }, unknown>;
  'friends:hasSession': Ch<void, boolean>;
  /** Chaldi: the launcher only executes tools; the signed-in friends server owns the model and quota. */
  'ai:chat': Ch<AiChatRequest, AiChatResponse>;
  /** Server-owned mod planner: searches, versions and dependencies are resolved on the server. */
  'ai:modPlan': Ch<AiModPlanRequest, AiModPlanResponse>;
  /** Builds an editable Chaldi selection card from mods already installed in an instance. */
  'ai:planFromInstance': Ch<
    { id: string },
    {
      ok: boolean;
      id: string;
      message: string;
      mcVersion: string;
      loader: string;
      summary: string;
      instanceName: string;
      items: import('./ai').AiModPlanItem[];
    }
  >;
  /** «Стоп»: abort the current agent turn or server mod-plan stream. */
  'ai:cancel': Ch<void, { ok: boolean }>;
  'ai:status': Ch<void, AiLimit>;
  /** Chaldi undo: snapshots of everything the agent changed, newest first. */
  'ai:undo': Ch<void, { ok: boolean; undone?: string; detail?: string | null; note: string }>;
  'ai:undoLog': Ch<void, { ok: boolean; entries: { id: string; label: string; at: number; kind: string }[]; note: string }>;
  /** Upload PNG head (data URL) for licensed skins — stored on the friends server */
  'friends:uploadAvatar': Ch<{ dataUrl: string }, boolean>;
  /** Resolve avatar: server PNG as data URL when hasAvatar, else null */
  'friends:avatarData': Ch<{ userId: number }, string | null>;
  'friends:inbox': Ch<void, { conversations: import('./types').ChaldConversation[] }>;
  'friends:thread': Ch<{ peerId: number; afterId?: number }, { messages: import('./types').ChaldMessage[]; peer: import('./types').ChaldUser | null }>;
  'friends:send': Ch<{ toUserId: number; body: string; kind?: 'text' | 'image' | 'share'; meta?: string | Record<string, unknown> }, { message: import('./types').ChaldMessage }>;
  'friends:invite': Ch<{ toUserId: number; instanceName: string; address?: string; note?: string }, unknown>;
  'friends:invites': Ch<void, { incoming: unknown[]; outgoing: unknown[] }>;
  'friends:inviteAccept': Ch<{ inviteId: number }, unknown>;
  'friends:inviteDecline': Ch<{ inviteId: number }, unknown>;
  'friends:callSignal': Ch<{ toUserId: number; kind: string; payload: string; groupId?: number | null }, unknown>;
  'friends:callPoll': Ch<void, { signals: { id: number; fromUserId: number; kind: string; payload: string; createdAt: number; groupId?: number | null }[] }>;
  /** Group chats */
  'friends:groups': Ch<void, import('./types').ChaldGroup[]>;
  'friends:groupCreate': Ch<{ name: string; memberIds?: number[] }, import('./types').ChaldGroup>;
  'friends:groupGet': Ch<{ groupId: number }, import('./types').ChaldGroup>;
  'friends:groupAddMember': Ch<{ groupId: number; userId: number }, import('./types').ChaldGroup>;
  'friends:groupRemoveMember': Ch<{ groupId: number; userId: number }, unknown>;
  'friends:groupUpdate': Ch<{ groupId: number; name: string }, import('./types').ChaldGroup>;
  'friends:groupDelete': Ch<{ groupId: number }, unknown>;
  'friends:groupThread': Ch<{ groupId: number; afterId?: number }, { messages: import('./types').ChaldMessage[]; group: import('./types').ChaldGroup | null }>;
  'friends:groupSend': Ch<{ groupId: number; body: string; kind?: 'text' | 'image' | 'share'; meta?: string | Record<string, unknown> }, { message: import('./types').ChaldMessage }>;

  /** Technical support (the same Chald server as friends; /support website uses these too). */
  'support:config': Ch<void, import('./types').SupportConfig>;
  'support:tickets': Ch<void, import('./types').SupportTicketsResult>;
  'support:create': Ch<{ subject: string; message: string; priority?: 'low' | 'normal' | 'high' | 'urgent' }, { ok: boolean; ticket: import('./types').SupportTicket }>;
  'support:ticket': Ch<{ ticketId: number; afterId?: number }, import('./types').SupportTicketDetail>;
  'support:reply': Ch<{ ticketId: number; body: string }, { ok: boolean; message: import('./types').SupportMessage }>;
  'support:close': Ch<{ ticketId: number }, { ok: boolean }>;
  /** Agents only: assign a ticket to any support agent. */
  'support:assign': Ch<{ ticketId: number; agentUserId: number }, { ok: boolean }>;

  /** Letters to Ded Moroz (the same Chald server; one letter per player per winter). */
  'santa:config': Ch<void, import('./types').SantaConfig>;
  'santa:send': Ch<{ name: string; behavior: import('./types').SantaBehavior; text: string }, { ok: boolean; letter: import('./types').SantaLetter }>;
  /** Admin console: every letter for the current winter, with the sender's Chald profile. */
  'santa:admin:letters': Ch<Record<string, never>, import('./types').SantaAdminResult>;
  'santa:admin:reply': Ch<{ id: number; reply: string }, { ok: boolean }>;
  'santa:admin:generate': Ch<{ id: number }, { ok: boolean }>;
  'santa:admin:generateMissing': Ch<Record<string, never>, { generated: number }>;

  'overlay:show': Ch<void, boolean>;
  'overlay:startCall': Ch<{ userId: number; name?: string; mcName?: string; groupId?: number | null; memberIds?: number[] }, boolean>;
  'overlay:toggle': Ch<void, boolean>;
  /** the overlay renderer reports the call phase: the HUD stays on screen while a call is going */
  'overlay:callState': Ch<{ phase: 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active' }, boolean>;


  'java:detect': Ch<void, JavaInstall[]>;

  /** Open an https URL in the OS browser (anchors can be blocked inside the webview). */
  'system:openExternal': Ch<{ url: string }, void>;
  'system:memory': Ch<void, { totalMb: number; freeMb: number }>;

  'auth:state': Ch<void, AuthState>;
  'auth:login': Ch<{ method: 'browser' | 'code' }, AuthState>;
  /** Ely.by uses its Yggdrasil login, so credentials stay in the main process. */
  'auth:loginEly': Ch<{ username: string; password: string; totp?: string }, AuthState>;
  'auth:cancel': Ch<void, void>;
  'auth:logout': Ch<void, AuthState>;
  'auth:setOffline': Ch<{ name: string }, AuthState>;

  'game:launch': Ch<{ id: string }, void>;
  'game:stop': Ch<{ id: string }, void>;
  'game:logs': Ch<{ id: string }, string[]>;
  /** crash-reports + logs/latest.log, read after the process exits */
  'game:crashLogs': Ch<{ id: string }, string[]>;
  /** local jar-manifest audit: missing deps, incompatible pairs, duplicate versions */
  'game:auditMods': Ch<{ id: string }, ModAudit>;
  /** bounded local repair of an already installed modpack (no AI, no server) */
  'modpack:repairInstalled': Ch<{ id: string }, ModpackRepairResult>;

  /** Legacy ad-hoc host: downloads a vanilla jar, copies a saves/<world> and starts it (online-mode=false). */
  'server:host': Ch<{ id: string; world: string; port?: number }, LocalServerStatus>;
  'server:stop': Ch<{ id: string }, void>;
  'server:status': Ch<{ id: string }, LocalServerStatus | null>;
  'server:logs': Ch<{ id: string }, string[]>;

  /** Persistent servers. A server points at one instance world and one server core. */
  'servers:list': Ch<void, ServerConfig[]>;
  'servers:create': Ch<import('./schemas').ServerCreateInput, ServerConfig>;
  'servers:update': Ch<import('./schemas').ServerUpdateInput, ServerConfig>;
  'servers:remove': Ch<{ id: string }, void>;
  'servers:host': Ch<{ id: string }, LocalServerStatus>;
  'servers:stop': Ch<{ id: string }, void>;
  'servers:status': Ch<{ id: string }, LocalServerStatus | null>;
  'servers:logs': Ch<{ id: string }, string[]>;
  'servers:stats': Ch<{ id: string }, ServerStats | null>;
  /** Send a line to the server's stdin (the in-game console). */
  'servers:command': Ch<{ id: string; command: string }, void>;
  /** Reveal the server folder in the system file manager. */
  'servers:openFolder': Ch<{ id: string }, void>;
  /** Editable text configs from the server folder (server.properties, config/*, …). */
  'servers:configFiles': Ch<{ id: string }, Array<{ name: string; content: string }>>;
  'servers:readConfig': Ch<{ id: string; file: string }, string>;
  'servers:writeConfig': Ch<{ id: string; file: string; content: string }, void>;
  /** Applies one of the shared presets to server.properties. */
  'servers:applyPreset': Ch<{ id: string; preset: string }, string[]>;
  /** Brings changes from the source instance; `force` also overwrites locally edited files. */
  'servers:sync': Ch<{ id: string; force?: boolean }, ServerSyncResult>;

  /** tries a DNS configuration (also an unsaved one) on a real host */
  'net:testDns': Ch<{ dnsMode: DnsMode; dnsServers: string; dnsDohUrl: string }, DnsTestResult>;
  /** other Mojang games found on this PC (Windows only) */
  'mojang:status': Ch<void, MojangStatus>;
  'mojang:launch': Ch<{ game: MojangGameId; server?: BedrockServer }, void>;
  /** opens the game's (or the official launcher's) Microsoft Store page */
  'mojang:store': Ch<{ game: MojangGameId }, void>;
  /** FPS boost: edits the instance's options.txt, the game is not started (refused while it runs) */
  'improve:fpsStatus': Ch<{ id: string }, { applied: boolean; keys: string[] }>;
  'improve:fpsApply': Ch<{ id: string }, { changed: number; keys: string[]; created: boolean }>;
  /** puts back what the boost changed (settings the player changed since then stay as they are) */
  'improve:fpsRevert': Ch<{ id: string }, { restored: number }>;
  'net:log': Ch<void, NetEntry[]>;
  'net:clear': Ch<void, void>;
  'net:allowedHosts': Ch<void, string[]>;

  'update:check': Ch<void, UpdateInfo>;
  /** starts the download of the found update in the background (progress: op:progress, opId update:<version>) */
  'update:download': Ch<void, void>;
  /** runs the downloaded installer and closes the launcher */
  'update:install': Ch<void, void>;
}

export interface IpcEvents {
  'op:progress': OpProgress;
  /** per-file download progress for the op with the same opId */
  'op:files': OpFiles;
  'game:status': GameStatusEvent;
  'game:log': GameLogEvent;
  'game:notice': GameNoticeEvent;
  /** local server hosting (same shapes as the game events, separate channel) */
  'server:status': GameStatusEvent;
  'server:log': GameLogEvent;
  /** Live CPU/RAM/disk usage of a persistent server, emitted about once per second. */
  'server:stats': ServerStats;
  'auth:deviceCode': DeviceCodeInfo;
  'auth:changed': AuthState;
  /** Progressive cape preview: emitted as each official cape texture finishes downloading. */
  'wardrobe:capePreview': { id: string; dataUrl: string };
  /** Live Chaldi agent step: thinking / tool start / tool result / text. */
  'ai:progress': AiProgressEvent;
  /** Live items of a server-built mod plan, streamed before the plan is installable. */
  'ai:modPlanProgress': AiModPlanProgress;
  /** Chaldi generated a launcher plugin: the renderer adds it to Chald Studio. */
  'ai:plugin': import('./ai').AiPluginCreatedEvent;
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };
