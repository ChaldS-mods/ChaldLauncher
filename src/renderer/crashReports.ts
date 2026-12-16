import { call } from './api';

const KEY = 'chald.crashReports';
const seen = new Set<string>();

export function crashReportsEnabled(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function setCrashReports(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage is unavailable */ }
  if (on) void call('crash:flush').catch(() => undefined);
}

/** At most 5 different errors per session; a failed send is dropped silently. */
export function reportCrash(error: unknown): void {
  if (!crashReportsEnabled()) return;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (seen.size >= 5 || seen.has(message)) return;
  seen.add(message);
  const stack = error instanceof Error ? error.stack ?? '' : '';
  void call('crash:send', { message, stack }).catch(() => undefined);
}

export function installCrashReports(): void {
  window.addEventListener('error', (e) => reportCrash(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportCrash(e.reason));
  if (crashReportsEnabled()) void call('crash:flush').catch(() => undefined);
}
