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
exports.ProcessSampler = void 0;
exports.directorySize = directorySize;
const node_child_process_1 = require("node:child_process");
const fs = __importStar(require("node:fs/promises"));
const os = __importStar(require("node:os"));
const node_util_1 = require("node:util");
const run = (0, node_util_1.promisify)(node_child_process_1.execFile);
const CLK_TCK = 100;
/**
 * Samples the server JVM. On Linux /proc gives an instant delta (no shell invocation);
 * other platforms fall back to `ps`/PowerShell with cumulative CPU time.
 */
class ProcessSampler {
    prev = new Map();
    cores = Math.max(1, os.cpus().length || 1);
    async sample(pid) {
        if (!pid || !Number.isFinite(pid))
            return { cpuPercent: 0, memoryMb: 0 };
        if (process.platform === 'linux') {
            const linux = await this.linuxSample(pid);
            if (linux)
                return linux;
        }
        return this.fallbackSample(pid);
    }
    forget(pid) {
        if (pid !== undefined)
            this.prev.delete(pid);
    }
    async linuxSample(pid) {
        try {
            const [stat, status] = await Promise.all([
                fs.readFile(`/proc/${pid}/stat`, 'utf8'),
                fs.readFile(`/proc/${pid}/status`, 'utf8'),
            ]);
            const after = stat.lastIndexOf(')');
            const fields = stat.slice(after + 2).trim().split(/\s+/);
            const ticks = Number(fields[11]) + Number(fields[12]); // utime + stime
            const now = Date.now();
            const old = this.prev.get(pid);
            this.prev.set(pid, { ticks, at: now });
            const rssKb = Number(/^VmRSS:\s*(\d+)\s*kB/m.exec(status)?.[1] ?? 0);
            if (!old || now <= old.at)
                return { cpuPercent: 0, memoryMb: rssKb / 1024 };
            const cpuSeconds = Math.max(0, (ticks - old.ticks) / CLK_TCK);
            const wallSeconds = (now - old.at) / 1000;
            const cpuPercent = Math.min(100, (cpuSeconds / wallSeconds / this.cores) * 100);
            return { cpuPercent: Number.isFinite(cpuPercent) ? cpuPercent : 0, memoryMb: rssKb / 1024 };
        }
        catch {
            this.prev.delete(pid);
            return null;
        }
    }
    async fallbackSample(pid) {
        try {
            if (process.platform === 'darwin') {
                const { stdout } = await run('ps', ['-p', String(pid), '-o', '%cpu=,rss=']);
                const [cpu, rss] = stdout.trim().split(/\s+/).map(Number);
                return { cpuPercent: Number.isFinite(cpu) ? Math.min(100, cpu / this.cores) : 0, memoryMb: (rss ?? 0) / 1024 };
            }
            if (process.platform === 'win32') {
                const script = `Get-Process -Id ${pid} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.CPU) $($_.WorkingSet64)" }`;
                const { stdout } = await run('powershell', ['-NoProfile', '-Command', script], { timeout: 4000 });
                const [cpu, bytes] = stdout.trim().split(/\s+/).map(Number);
                const old = this.prev.get(pid);
                const now = Date.now();
                this.prev.set(pid, { ticks: cpu ?? 0, at: now });
                let cpuPercent = 0;
                if (old && now > old.at && cpu !== undefined) {
                    cpuPercent = Math.min(100, ((cpu - old.ticks) / ((now - old.at) / 1000) / this.cores) * 100);
                }
                return { cpuPercent: Number.isFinite(cpuPercent) ? cpuPercent : 0, memoryMb: (bytes ?? 0) / (1024 * 1024) };
            }
        }
        catch {
            /* the process may have exited between the tick and the sample */
        }
        return { cpuPercent: 0, memoryMb: 0 };
    }
}
exports.ProcessSampler = ProcessSampler;
/** Size of a server directory. Symlinks (shared worlds) are not followed or counted twice. */
async function directorySize(dir) {
    let total = 0;
    let entries;
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    }
    catch {
        return 0;
    }
    for (const entry of entries) {
        if (entry.isSymbolicLink())
            continue;
        const full = `${dir}/${entry.name}`;
        try {
            if (entry.isDirectory())
                total += await directorySize(full);
            else
                total += (await fs.stat(full)).size;
        }
        catch {
            /* a file may vanish while the server is writing */
        }
    }
    return total;
}
//# sourceMappingURL=serverStats.js.map