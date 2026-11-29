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
exports.ServerStore = void 0;
const node_crypto_1 = require("node:crypto");
const fs = __importStar(require("node:fs/promises"));
const path = __importStar(require("node:path"));
const schemas_1 = require("../shared/schemas");
const errors_1 = require("./errors");
const paths_1 = require("./paths");
const storage_1 = require("./storage");
/** Persistent server definitions, stored in `<dataDir>/servers.json`. */
class ServerStore {
    file;
    cache = null;
    queue = Promise.resolve();
    constructor(file) {
        this.file = file;
    }
    /** Directory holding each server's jar/properties/world link. */
    get root() {
        return path.join(path.dirname(this.file), 'servers');
    }
    dirFor(id) {
        return (0, paths_1.resolveInside)(this.root, id);
    }
    async list() {
        if (this.cache)
            return this.cache.map((v) => ({ ...v }));
        const raw = await (0, storage_1.readJson)(this.file);
        if (raw == null) {
            this.cache = [];
            return [];
        }
        const parsed = schemas_1.serverConfigSchema.array().safeParse(raw);
        if (!parsed.success) {
            throw new errors_1.AppError('SERVER_STORE_INVALID', 'Файл servers.json повреждён');
        }
        this.cache = parsed.data;
        return this.cache.map((v) => ({ ...v }));
    }
    async get(id) {
        const found = (await this.list()).find((v) => v.id === id);
        if (!found)
            throw new errors_1.AppError('SERVER_NOT_FOUND', 'Сервер не найден');
        return found;
    }
    /** Serializes writes so two quick creates cannot overwrite each other. */
    mutate(fn) {
        const run = this.queue.then(async () => fn(await this.list()));
        this.queue = run.then(() => undefined, () => undefined);
        return run;
    }
    async create(input) {
        return this.mutate(async (items) => {
            if (items.some((v) => v.port === input.port)) {
                throw new errors_1.AppError('SERVER_PORT_USED', 'Этот порт уже занят другим сервером');
            }
            const base = (0, paths_1.slugify)(input.name);
            let id = `${base}-${(0, node_crypto_1.randomBytes)(3).toString('hex')}`;
            while (items.some((v) => v.id === id))
                id = `${base}-${(0, node_crypto_1.randomBytes)(3).toString('hex')}`;
            const config = {
                id,
                name: input.name.trim(),
                instanceId: input.instanceId,
                world: input.world.trim(),
                ...(input.version ? { version: input.version.trim() } : {}),
                core: input.core,
                port: input.port,
                sharedWorld: input.sharedWorld,
                cpuLimit: input.cpuLimit,
                memoryLimitMb: input.memoryLimitMb,
                diskLimitGb: input.diskLimitGb,
                createdAt: new Date().toISOString(),
            };
            items.push(config);
            await (0, storage_1.writeJsonAtomic)(this.file, items);
            this.cache = items;
            return { ...config };
        });
    }
    /** Applies live edits from the control panel; a changed port is re-checked for conflicts. */
    async update(input) {
        return this.mutate(async (items) => {
            const index = items.findIndex((v) => v.id === input.id);
            if (index < 0)
                throw new errors_1.AppError('SERVER_NOT_FOUND', 'Сервер не найден');
            if (input.port !== undefined && items.some((v) => v.id !== input.id && v.port === input.port)) {
                throw new errors_1.AppError('SERVER_PORT_USED', 'Этот порт уже занят другим сервером');
            }
            const current = items[index];
            const next = {
                ...current,
                ...(input.name !== undefined ? { name: input.name.trim() } : {}),
                ...(input.version !== undefined ? { version: input.version || undefined } : {}),
                ...(input.port !== undefined ? { port: input.port } : {}),
                ...(input.cpuLimit !== undefined ? { cpuLimit: input.cpuLimit } : {}),
                ...(input.memoryLimitMb !== undefined ? { memoryLimitMb: input.memoryLimitMb } : {}),
                ...(input.diskLimitGb !== undefined ? { diskLimitGb: input.diskLimitGb } : {}),
            };
            items[index] = next;
            await (0, storage_1.writeJsonAtomic)(this.file, items);
            this.cache = items;
            return { ...next };
        });
    }
    async remove(id) {
        await this.mutate(async (items) => {
            const next = items.filter((v) => v.id !== id);
            if (next.length === items.length)
                throw new errors_1.AppError('SERVER_NOT_FOUND', 'Сервер не найден');
            await (0, storage_1.writeJsonAtomic)(this.file, next);
            this.cache = next;
            await fs.rm(this.dirFor(id), { recursive: true, force: true });
        });
    }
}
exports.ServerStore = ServerStore;
//# sourceMappingURL=serverStore.js.map