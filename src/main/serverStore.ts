import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { serverConfigSchema, type ServerCreateInput, type ServerUpdateInput } from '../shared/schemas';
import type { ServerConfig } from '../shared/types';
import { AppError } from './errors';
import { resolveInside, slugify } from './paths';
import { readJson, writeJsonAtomic } from './storage';

/** Persistent server definitions, stored in `<dataDir>/servers.json`. */
export class ServerStore {
  private cache: ServerConfig[] | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(private file: string) {}

  /** Directory holding each server's jar/properties/world link. */
  get root(): string {
    return path.join(path.dirname(this.file), 'servers');
  }

  dirFor(id: string): string {
    return resolveInside(this.root, id);
  }

  async list(): Promise<ServerConfig[]> {
    if (this.cache) return this.cache.map((v) => ({ ...v }));
    const raw = await readJson<unknown>(this.file);
    if (raw == null) {
      this.cache = [];
      return [];
    }
    const parsed = serverConfigSchema.array().safeParse(raw);
    if (!parsed.success) {
      throw new AppError('SERVER_STORE_INVALID', 'Файл servers.json повреждён');
    }
    this.cache = parsed.data;
    return this.cache.map((v) => ({ ...v }));
  }

  async get(id: string): Promise<ServerConfig> {
    const found = (await this.list()).find((v) => v.id === id);
    if (!found) throw new AppError('SERVER_NOT_FOUND', 'Сервер не найден');
    return found;
  }

  /** Serializes writes so two quick creates cannot overwrite each other. */
  private mutate<T>(fn: (items: ServerConfig[]) => T | Promise<T>): Promise<T> {
    const run = this.queue.then(async () => fn(await this.list()));
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  async create(input: ServerCreateInput): Promise<ServerConfig> {
    return this.mutate(async (items) => {
      if (items.some((v) => v.port === input.port)) {
        throw new AppError('SERVER_PORT_USED', 'Этот порт уже занят другим сервером');
      }
      const base = slugify(input.name);
      let id = `${base}-${randomBytes(3).toString('hex')}`;
      while (items.some((v) => v.id === id)) id = `${base}-${randomBytes(3).toString('hex')}`;
      const config: ServerConfig = {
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
      await writeJsonAtomic(this.file, items);
      this.cache = items;
      return { ...config };
    });
  }

  /** Applies live edits from the control panel; a changed port is re-checked for conflicts. */
  async update(input: ServerUpdateInput): Promise<ServerConfig> {
    return this.mutate(async (items) => {
      const index = items.findIndex((v) => v.id === input.id);
      if (index < 0) throw new AppError('SERVER_NOT_FOUND', 'Сервер не найден');
      if (input.port !== undefined && items.some((v) => v.id !== input.id && v.port === input.port)) {
        throw new AppError('SERVER_PORT_USED', 'Этот порт уже занят другим сервером');
      }
      const current = items[index]!;
      const next: ServerConfig = {
        ...current,
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.version !== undefined ? { version: input.version || undefined } : {}),
        ...(input.port !== undefined ? { port: input.port } : {}),
        ...(input.cpuLimit !== undefined ? { cpuLimit: input.cpuLimit } : {}),
        ...(input.memoryLimitMb !== undefined ? { memoryLimitMb: input.memoryLimitMb } : {}),
        ...(input.diskLimitGb !== undefined ? { diskLimitGb: input.diskLimitGb } : {}),
      };
      items[index] = next;
      await writeJsonAtomic(this.file, items);
      this.cache = items;
      return { ...next };
    });
  }

  async remove(id: string): Promise<void> {
    await this.mutate(async (items) => {
      const next = items.filter((v) => v.id !== id);
      if (next.length === items.length) throw new AppError('SERVER_NOT_FOUND', 'Сервер не найден');
      await writeJsonAtomic(this.file, next);
      this.cache = next;
      await fs.rm(this.dirFor(id), { recursive: true, force: true });
    });
  }
}
