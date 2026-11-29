import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface ProcSample {
  /** Percent of the machine's total CPU capacity (100 = all cores fully busy). */
  cpuPercent: number;
  memoryMb: number;
}

const CLK_TCK = 100;

/**
 * Samples the server JVM. On Linux /proc gives an instant delta (no shell invocation);
 * other platforms fall back to `ps`/PowerShell with cumulative CPU time.
 */
export class ProcessSampler {
  private prev = new Map<number, { ticks: number; at: number }>();
  private readonly cores = Math.max(1, os.cpus().length || 1);

  async sample(pid: number | undefined): Promise<ProcSample> {
    if (!pid || !Number.isFinite(pid)) return { cpuPercent: 0, memoryMb: 0 };
    if (process.platform === 'linux') {
      const linux = await this.linuxSample(pid);
      if (linux) return linux;
    }
    return this.fallbackSample(pid);
  }

  forget(pid: number | undefined): void {
    if (pid !== undefined) this.prev.delete(pid);
  }

  private async linuxSample(pid: number): Promise<ProcSample | null> {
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
      if (!old || now <= old.at) return { cpuPercent: 0, memoryMb: rssKb / 1024 };
      const cpuSeconds = Math.max(0, (ticks - old.ticks) / CLK_TCK);
      const wallSeconds = (now - old.at) / 1000;
      const cpuPercent = Math.min(100, (cpuSeconds / wallSeconds / this.cores) * 100);
      return { cpuPercent: Number.isFinite(cpuPercent) ? cpuPercent : 0, memoryMb: rssKb / 1024 };
    } catch {
      this.prev.delete(pid);
      return null;
    }
  }

  private async fallbackSample(pid: number): Promise<ProcSample> {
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
    } catch {
      /* the process may have exited between the tick and the sample */
    }
    return { cpuPercent: 0, memoryMb: 0 };
  }
}

/** Size of a server directory. Symlinks (shared worlds) are not followed or counted twice. */
export async function directorySize(dir: string): Promise<number> {
  let total = 0;
  let entries: import('node:fs').Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = `${dir}/${entry.name}`;
    try {
      if (entry.isDirectory()) total += await directorySize(full);
      else total += (await fs.stat(full)).size;
    } catch {
      /* a file may vanish while the server is writing */
    }
  }
  return total;
}
