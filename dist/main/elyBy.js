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
exports.isElyMode = exports.INJECTOR_VERSION = exports.ELY_NICK = exports.ELY_LOGIN_PAGE = exports.ELY_SKIN_PAGE = exports.ELY_AUTH_API = exports.ELY_SKIN_API = void 0;
exports.injectorAgent = injectorAgent;
exports.ensureInjectorJar = ensureInjectorJar;
exports.elyAuthenticate = elyAuthenticate;
exports.elyRefresh = elyRefresh;
exports.elyValidate = elyValidate;
exports.elySkinPage = elySkinPage;
exports.fetchElySkin = fetchElySkin;
const node_crypto_1 = require("node:crypto");
const path = __importStar(require("node:path"));
const download_1 = require("./download");
const errors_1 = require("./errors");
const net_1 = require("./net");
/** Ely.by skin system (Mojang-compatible texture proxy). */
exports.ELY_SKIN_API = 'https://skinsystem.ely.by';
exports.ELY_AUTH_API = 'https://authserver.ely.by';
exports.ELY_SKIN_PAGE = 'https://ely.by/skins/add';
exports.ELY_LOGIN_PAGE = 'https://ely.by/authorization/login';
exports.ELY_NICK = /^[A-Za-z0-9_]{3,16}$/;
/** Pinned release of authlib-injector, checked by SHA-256 before it is used. */
exports.INJECTOR_VERSION = '1.2.8';
const INJECTOR_URL = `https://github.com/yushijinhun/authlib-injector/releases/download/v${exports.INJECTOR_VERSION}/authlib-injector-${exports.INJECTOR_VERSION}.jar`;
const INJECTOR_SHA256 = '9c7f4343e6c82034958ffb48c14a2cb0c85928be7283103ce17da00c6d5a7b10';
const INJECTOR_SIZE = 349681;
/** Hosts Ely.by may use for texture URLs. The API itself answers with plain http — we always upgrade to https. */
const TEXTURE_HOSTS = new Set(['ely.by', 'skinsystem.ely.by']);
/** authlib-injector takes the alias (or an auth server URL) after `=`. */
function injectorAgent(jarPath) {
    return `-javaagent:${jarPath}=ely.by`;
}
/** Downloads the java agent once into the shared runtime folder; a cached jar must match the hash. */
async function ensureInjectorJar(runtimeDir) {
    const dest = path.join(runtimeDir, 'authlib-injector', `authlib-injector-${exports.INJECTOR_VERSION}.jar`);
    await (0, download_1.downloadFile)({
        url: INJECTOR_URL,
        dest,
        sha256: INJECTOR_SHA256,
        size: INJECTOR_SIZE,
        purpose: 'authlib-injector: агент для Ely.by',
    });
    return dest;
}
const isElyMode = (mode) => mode === 'elyby';
exports.isElyMode = isElyMode;
function hyphenate(uuid) {
    return uuid.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
async function elyPost(pathname, body, purpose, signal) {
    const { res, entry } = await (0, net_1.netRequest)(`${exports.ELY_AUTH_API}${pathname}`, {
        method: 'POST',
        purpose,
        signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
    });
    const text = await res.text();
    entry.bytes = Buffer.byteLength(text);
    let reply;
    try {
        reply = JSON.parse(text);
    }
    catch {
        if (res.status >= 500 || res.status === 429) {
            throw new errors_1.AppError('AUTH_UNAVAILABLE', `Сервер Ely.by временно недоступен (HTTP ${res.status}).`);
        }
        throw new errors_1.AppError('AUTH_ELY_BAD', 'Ely.by вернул некорректный ответ.');
    }
    if (!res.ok || reply.error) {
        if (res.status >= 500 || res.status === 429) {
            throw new errors_1.AppError('AUTH_UNAVAILABLE', `Сервер Ely.by временно недоступен (HTTP ${res.status}).`);
        }
        const detail = reply.errorMessage?.trim();
        throw new errors_1.AppError('AUTH_ELY_BAD', detail || 'Неверный логин или пароль Ely.by.');
    }
    return reply;
}
function sessionFrom(reply, clientToken) {
    if (!reply.accessToken || !reply.selectedProfile?.id || !reply.selectedProfile.name) {
        throw new errors_1.AppError('AUTH_ELY_BAD', 'Ely.by не вернул профиль игрока.');
    }
    // Ely tokens are long lived; one day is a safe refresh interval.
    return {
        accessToken: reply.accessToken,
        clientToken: reply.clientToken || clientToken,
        uuid: hyphenate(reply.selectedProfile.id),
        name: reply.selectedProfile.name,
        expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    };
}
/** Yggdrasil login. For 2FA accounts pass `totp`; Ely expects it appended to the password. */
async function elyAuthenticate(username, password, totp = '', signal) {
    const name = username.trim();
    if (!name)
        throw new errors_1.AppError('AUTH_ELY_REQUIRED', 'Введи логин Ely.by.');
    if (!password)
        throw new errors_1.AppError('AUTH_ELY_REQUIRED', 'Введи пароль Ely.by.');
    const clientToken = (0, node_crypto_1.randomUUID)();
    const reply = await elyPost('/auth/authenticate', {
        username: name,
        password: totp.trim() ? `${password}:${totp.trim()}` : password,
        clientToken,
        requestUser: true,
    }, 'Ely.by: вход', signal);
    return sessionFrom(reply, clientToken);
}
/** Refreshes a saved session. Returns null when Ely considers it invalid. */
async function elyRefresh(accessToken, clientToken, signal) {
    try {
        const reply = await elyPost('/auth/refresh', {
            accessToken, clientToken, requestUser: true,
        }, 'Ely.by: обновление сессии', signal);
        return sessionFrom(reply, clientToken);
    }
    catch (e) {
        if (e instanceof errors_1.AppError && e.code === 'AUTH_ELY_BAD')
            return null;
        throw e;
    }
}
/** Best-effort validation; a network failure is not the same as a rejected token. */
async function elyValidate(accessToken, signal) {
    try {
        const { res, entry } = await (0, net_1.netRequest)(`${exports.ELY_AUTH_API}/auth/validate`, {
            method: 'POST',
            purpose: 'Ely.by: проверка сессии',
            signal,
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ accessToken }),
        });
        entry.bytes = 0;
        return res.ok;
    }
    catch {
        return false;
    }
}
/** Ely skin management needs a website session cookie, so the launcher hands off to the browser. */
function elySkinPage(returnTo = exports.ELY_SKIN_PAGE) {
    return `${exports.ELY_LOGIN_PAGE}?return_to=${encodeURIComponent(returnTo)}`;
}
/** Fetches the current skin of an Ely.by (or proxied Mojang) player by nickname. */
async function fetchElySkin(nickname) {
    const name = nickname.trim();
    if (!exports.ELY_NICK.test(name)) {
        throw new errors_1.AppError('SKIN_NICK', 'Ник Ely.by: 3–16 символов, только A-Z, a-z, 0-9 и «_»');
    }
    const { res, entry } = await (0, net_1.netRequest)(`${exports.ELY_SKIN_API}/textures/${encodeURIComponent(name)}`, {
        purpose: 'Ely.by: текстуры игрока',
    });
    const text = await res.text();
    entry.bytes = Buffer.byteLength(text);
    if (res.status === 204)
        throw new errors_1.AppError('SKIN_NOT_FOUND', `Игрок «${name}» не найден в Ely.by.`);
    if (!res.ok)
        throw new errors_1.AppError('SKIN_HTTP', `Ely.by не ответил (HTTP ${res.status}).`);
    let textures;
    try {
        textures = JSON.parse(text);
    }
    catch {
        throw new errors_1.AppError('SKIN_HTTP', 'Ely.by вернул некорректный ответ.');
    }
    const raw = textures.SKIN?.url;
    if (!raw)
        throw new errors_1.AppError('SKIN_NONE', `У «${name}» нет скина в Ely.by.`);
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw new errors_1.AppError('SKIN_URL', 'Ely.by вернул некорректную ссылку на скин.');
    }
    if (!TEXTURE_HOSTS.has(url.hostname)) {
        throw new errors_1.AppError('SKIN_URL', `Ссылка на скин ведёт на сторонний хост (${url.hostname}): не загружаю.`);
    }
    url.protocol = 'https:';
    url.port = '';
    const { res: pngRes, entry: pngEntry } = await (0, net_1.netRequest)(url.toString(), { purpose: 'Ely.by: скачивание скина' });
    if (!pngRes.ok)
        throw new errors_1.AppError('SKIN_HTTP', `Не удалось загрузить скин Ely.by (HTTP ${pngRes.status}).`);
    const png = Buffer.from(await pngRes.arrayBuffer());
    pngEntry.bytes = png.length;
    return { png, variant: textures.SKIN?.metadata?.model === 'slim' ? 'slim' : undefined };
}
//# sourceMappingURL=elyBy.js.map