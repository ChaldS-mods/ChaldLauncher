/**
 * Launch-time protections against the two known Minecraft client RCE classes:
 *  - Log4Shell / "4shell": JNDI lookups in Log4j messages (server-supplied text).
 *  - minecraft2shell: FreeType hinting bytecode in fonts from server resource packs.
 *
 * The font guard is the MIT-licensed m2sfix Java agent. It is pinned by SHA-256
 * and installed into the shared runtime folder, exactly like authlib-injector.
 */
export interface SecurityAgentSpec {
  version: string;
  file: string;
  url: string;
  sha256: string;
  size: number;
}

export const FONT_GUARD: SecurityAgentSpec = {
  version: '2.3.0',
  file: 'm2sfix-agent-2.3.0.jar',
  url: 'https://github.com/sunrisemc-tw/minecraft2shell-fix/releases/download/v2.3.0/m2sfix-agent-2.3.0.jar',
  sha256: 'c073f82a460559151f720f635266077248807eb6939a0eee4aa10d5081405bbe',
  size: 184623,
};

/** These JVM options stay effective on patched Log4j too and cost nothing. */
export const LOG4J_HARDENING_ARGS: readonly string[] = [
  '-Dlog4j2.formatMsgNoLookups=true',
  '-Dlog4j2.enableJndiLookup=false',
  '-Dlog4j2.enableJndiJms=false',
  '-Dlog4j2.enableJndiJdbc=false',
  '-Dlog4j2.enableJndiContextSelector=false',
  '-Dcom.sun.jndi.ldap.object.trustURLCodebase=false',
  '-Dcom.sun.jndi.rmi.object.trustURLCodebase=false',
  '-Dcom.sun.jndi.cosnaming.object.trustURLCodebase=false',
];

function parseVersion(value: string): number[] | null {
  const parts = value.split(/[.\-_]/).filter((p) => /^\d+$/.test(p)).map(Number);
  return parts.length ? parts : null;
}

function atLeast(value: string, target: number[]): boolean {
  const parts = parseVersion(value);
  if (!parts) return false;
  for (let i = 0; i < target.length; i += 1) {
    const a = parts[i] ?? 0;
    if (a !== target[i]!) return a > target[i]!;
  }
  return true;
}

/** FreeType exists from 1.20.5 onwards; older clients need no font guard. */
export function needsFontGuard(mcVersion: string, javaMajor: number): boolean {
  if (javaMajor < 21) return false;
  return atLeast(mcVersion, [1, 20, 5]);
}

/**
 * Log4Shell was fixed in 2.15.0, but 2.15/2.16 had follow-up RCEs; 2.17.1 is the
 * first version we consider safe. Unknown versions fail closed.
 */
export function isVulnerableLog4j(version: string): boolean {
  return !atLeast(version, [2, 17, 1]);
}

/** `org.apache.logging.log4j:log4j-core:2.8.1` -> `2.8.1`. */
export function log4jCoreVersion(libraryName: string): string | null {
  return /^org\.apache\.logging\.log4j:log4j-core:(.+)$/.exec(libraryName)?.[1] ?? null;
}
