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
exports.securityJvmArgs = securityJvmArgs;
const path = __importStar(require("node:path"));
const security_1 = require("../shared/security");
const download_1 = require("./download");
const errors_1 = require("./errors");
/**
 * JVM arguments added to every launch. A cached agent is reused only when its
 * SHA-256 and size match the pinned release, so a tampered jar can never run.
 */
async function securityJvmArgs(options) {
    const args = [...security_1.LOG4J_HARDENING_ARGS];
    for (const lib of options.libraries) {
        const version = (0, security_1.log4jCoreVersion)(lib.name);
        if (version && (0, security_1.isVulnerableLog4j)(version)) {
            throw new errors_1.AppError('LOG4J_VULNERABLE', `В версии игры используется уязвимая Log4j ${version} (4shell). Запуск заблокирован: выбери версию Minecraft с Log4j 2.17.1 или новее.`);
        }
    }
    if (!(0, security_1.needsFontGuard)(options.mcVersion, options.javaMajor))
        return args;
    options.onProgress?.('Проверка защиты от minecraft2shell…');
    const jar = path.join(options.runtimeDir, 'security', security_1.FONT_GUARD.file);
    await (0, download_1.downloadFile)({
        url: security_1.FONT_GUARD.url,
        dest: jar,
        sha256: security_1.FONT_GUARD.sha256,
        size: security_1.FONT_GUARD.size,
        purpose: `Защита шрифтов: m2sfix ${security_1.FONT_GUARD.version}`,
    }, { signal: options.signal });
    args.push(`-javaagent:${jar}`);
    return args;
}
//# sourceMappingURL=security.js.map