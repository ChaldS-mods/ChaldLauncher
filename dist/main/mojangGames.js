"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MojangGames = exports.findStoreLauncher = exports.findBedrock = exports.APPX_SCRIPT = void 0;
exports.parseAppx = parseAppx;
exports.launcherExeCandidates = launcherExeCandidates;
exports.linuxBedrockCandidates = linuxBedrockCandidates;
const path = __importStar(require("node:path"));
const mojang_1 = require("../shared/mojang");
const errors_1 = require("./errors");
/** Lists Minecraft-related Store packages with the first application id of each (needed to start a Store app). */
exports.APPX_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$list = @(Get-AppxPackage | Where-Object { $_.Name -match 'Minecraft|4297127D64EC6' } | ForEach-Object {
  $id = (Get-AppxPackageManifest -Package $_.PackageFullName).Package.Applications.Application | Select-Object -First 1 -ExpandProperty Id
  [pscustomobject]@{ Name = $_.Name; Family = $_.PackageFamilyName; AppId = $id }
})
ConvertTo-Json -InputObject $list -Compress
`;
const SAFE_PART = /^[A-Za-z0-9._-]{1,128}$/;
const FLATPAK_APP = 'io.mrarm.mcpelauncher';
const FLATHUB_REPO = 'https://dl.flathub.org/repo/flathub.flatpakrepo';
const BEDROCK_LINUX_INFO = 'https://minecraft-linux.github.io';
function parseAppx(stdout) {
    const text = stdout.trim().replace(/^\uFEFF/, '');
    if (!text)
        return [];
    let raw;
    try {
        raw = JSON.parse(text);
    }
    catch {
        return [];
    }
    const items = Array.isArray(raw) ? raw : [raw];
    const out = [];
    for (const it of items) {
        if (!it || typeof it !== 'object')
            continue;
        const o = it;
        if (typeof o.Name !== 'string' || typeof o.Family !== 'string' || !SAFE_PART.test(o.Family))
            continue;
        out.push({ name: o.Name, family: o.Family, appId: typeof o.AppId === 'string' && SAFE_PART.test(o.AppId) ? o.AppId : null });
    }
    return out;
}
const findBedrock = (pkgs) => pkgs.find((p) => p.name === 'Microsoft.MinecraftUWP');
exports.findBedrock = findBedrock;
const findStoreLauncher = (pkgs) => pkgs.find((p) => /4297127D64EC6|MinecraftLauncher/i.test(p.name));
exports.findStoreLauncher = findStoreLauncher;
/** Standalone (MSI) installs of the official launcher live in Program Files. */
function launcherExeCandidates(env) {
    const roots = [env['ProgramFiles(x86)'], env['ProgramFiles']].filter((x) => !!x);
    return roots.map((r) => path.win32.join(r, 'Minecraft Launcher', 'MinecraftLauncher.exe'));
}
function linuxBedrockCandidates(env) {
    const out = [];
    const pathEnv = env.PATH ?? '';
    for (const dir of pathEnv.split(':')) {
        if (!dir || !path.posix.isAbsolute(dir))
            continue;
        out.push({ probe: path.posix.join(dir, 'mcpelauncher-ui-qt'), cmd: 'mcpelauncher-ui-qt', args: [] });
    }
    out.push({ probe: `/var/lib/flatpak/app/${FLATPAK_APP}`, cmd: 'flatpak', args: ['run', FLATPAK_APP] });
    if (env.HOME)
        out.push({ probe: path.posix.join(env.HOME, `.local/share/flatpak/app/${FLATPAK_APP}`), cmd: 'flatpak', args: ['run', FLATPAK_APP] });
    return out;
}
class MojangGames {
    d;
    installing = false;
    constructor(d) {
        this.d = d;
    }
    async scan() {
        let pkgs = [];
        try {
            pkgs = parseAppx(await this.d.powershell(exports.APPX_SCRIPT));
        }
        catch {
            pkgs = []; // PowerShell missing or blocked: the games are shown as "not found", the page still works
        }
        const bedrock = (0, exports.findBedrock)(pkgs);
        const store = (0, exports.findStoreLauncher)(pkgs);
        let launcher = null;
        for (const file of launcherExeCandidates(this.d.env)) {
            if (await this.d.exists(file).catch(() => false)) {
                launcher = { kind: 'exe', file };
                break;
            }
        }
        if (!launcher && store?.appId)
            launcher = { kind: 'store', aumid: `${store.family}!${store.appId}` };
        return { bedrock, launcher };
    }
    async linuxBedrock() {
        for (const c of linuxBedrockCandidates(this.d.env)) {
            if (await this.d.exists(c.probe).catch(() => false))
                return c;
        }
        return null;
    }
    async status() {
        if (this.d.platform === 'linux') {
            const found = await this.linuxBedrock();
            return {
                supported: true,
                os: 'linux',
                quickServer: false,
                launcherFound: false,
                games: [{ id: 'bedrock', via: 'direct', state: found ? 'ready' : 'missing' }],
            };
        }
        if (this.d.platform !== 'win32') {
            return { supported: false, os: 'other', quickServer: false, launcherFound: false, games: [] };
        }
        const { bedrock, launcher } = await this.scan();
        return {
            supported: true,
            os: 'windows',
            quickServer: true,
            launcherFound: launcher !== null,
            games: [
                { id: 'bedrock', via: 'direct', state: bedrock ? 'ready' : 'missing' },
                { id: 'dungeons', via: 'launcher', state: launcher ? 'ready' : 'missing' },
                { id: 'legends', via: 'launcher', state: launcher ? 'ready' : 'missing' },
            ],
        };
    }
    async launch(game, server) {
        if (this.d.platform === 'linux') {
            if (game !== 'bedrock')
                throw new errors_1.AppError('MOJANG_UNSUPPORTED', 'Эти игры запускаются только в Windows.');
            const found = await this.linuxBedrock();
            if (!found)
                throw new errors_1.AppError('MOJANG_NOT_FOUND', 'Minecraft Bedrock не найден на этом компьютере.');
            this.d.spawnDetached(found.cmd, found.args);
            return;
        }
        this.requireWindows();
        if (game === 'bedrock') {
            const { bedrock } = await this.scan();
            if (!bedrock)
                throw new errors_1.AppError('MOJANG_NOT_FOUND', 'Minecraft Bedrock не найден на этом компьютере. Получи его в Microsoft Store.');
            let uri = (0, mojang_1.bedrockUri)();
            if (server) {
                const s = (0, mojang_1.parseBedrockServer)(server);
                if (!s)
                    throw new errors_1.AppError('MOJANG_BAD_SERVER', 'Некорректный сервер: имя до 32 символов (латиница, цифры, пробел, _ . -), адрес — домен или IPv4, порт 1–65535.');
                uri = (0, mojang_1.bedrockUri)(s);
            }
            await this.d.openUri(uri);
            return;
        }
        // Dungeons and Legends are started from the official Minecraft Launcher
        const { launcher } = await this.scan();
        if (!launcher)
            throw new errors_1.AppError('MOJANG_NOT_FOUND', 'Официальный Minecraft Launcher не найден на этом компьютере. Получи его в Microsoft Store.');
        if (launcher.kind === 'exe')
            this.d.spawnDetached(launcher.file, []);
        else
            this.d.spawnDetached('explorer.exe', [`shell:AppsFolder\\${launcher.aumid}`]);
    }
    async openStore(game) {
        if (this.d.platform === 'linux') {
            if (game !== 'bedrock')
                throw new errors_1.AppError('MOJANG_UNSUPPORTED', 'Эти игры запускаются только в Windows.');
            await this.d.openUri(BEDROCK_LINUX_INFO);
            return;
        }
        this.requireWindows();
        await this.d.openUri((0, mojang_1.storeUri)(game === 'bedrock' ? 'bedrock' : 'launcher'));
    }
    async install(game) {
        if (this.d.platform !== 'linux' || game !== 'bedrock') {
            throw new errors_1.AppError('MOJANG_UNSUPPORTED', 'Эти игры запускаются только в Windows.');
        }
        if (await this.linuxBedrock())
            return;
        if (this.installing)
            throw new errors_1.AppError('MOJANG_BUSY', 'Установка уже выполняется.');
        this.installing = true;
        try {
            try {
                await this.d.run('flatpak', ['--version']);
            }
            catch {
                throw new errors_1.AppError('MOJANG_NO_FLATPAK', 'Flatpak не найден. Установи Flatpak и повтори попытку.');
            }
            try {
                await this.d.run('flatpak', ['remote-add', '--user', '--if-not-exists', 'flathub', FLATHUB_REPO]);
                await this.d.run('flatpak', ['install', '--user', '--noninteractive', '-y', 'flathub', FLATPAK_APP]);
            }
            catch (e) {
                throw new errors_1.AppError('MOJANG_INSTALL_FAILED', e instanceof Error ? e.message : String(e));
            }
            if (!(await this.linuxBedrock())) {
                throw new errors_1.AppError('MOJANG_INSTALL_FAILED', 'Установка завершилась, но игра не найдена.');
            }
        }
        finally {
            this.installing = false;
        }
    }
    requireWindows() {
        if (this.d.platform !== 'win32')
            throw new errors_1.AppError('MOJANG_UNSUPPORTED', 'Эти игры запускаются только в Windows.');
    }
}
exports.MojangGames = MojangGames;
//# sourceMappingURL=mojangGames.js.map