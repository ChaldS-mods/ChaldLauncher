import { describe, expect, it } from 'vitest';
import {
  FONT_GUARD,
  LOG4J_HARDENING_ARGS,
  isVulnerableLog4j,
  log4jCoreVersion,
  needsFontGuard,
} from '../src/shared/security';
import { securityJvmArgs } from '../src/main/security';
import type { ResolvedLibrary } from '../src/main/versionJson';

const library = (name: string): ResolvedLibrary => ({
  name,
  artifact: { path: 'x.jar', url: 'https://example.test/x.jar' },
  native: false,
  extractExclude: [],
});

describe('launch security', () => {
  it('pins the font guard to a checksummed release', () => {
    expect(FONT_GUARD.url).toMatch(/^https:\/\/github\.com\//);
    expect(FONT_GUARD.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(FONT_GUARD.size).toBeGreaterThan(0);
  });

  it('enables the font guard only where FreeType is used', () => {
    expect(needsFontGuard('1.21.1', 21)).toBe(true);
    expect(needsFontGuard('1.20.5', 21)).toBe(true);
    expect(needsFontGuard('1.20.4', 21)).toBe(false);
    expect(needsFontGuard('1.21.1', 8)).toBe(false);
  });

  it('blocks Log4j versions affected by 4shell', () => {
    expect(log4jCoreVersion('org.apache.logging.log4j:log4j-core:2.8.1')).toBe('2.8.1');
    expect(isVulnerableLog4j('2.8.1')).toBe(true);
    expect(isVulnerableLog4j('2.16.0')).toBe(true);
    expect(isVulnerableLog4j('2.17.1')).toBe(false);
    expect(isVulnerableLog4j('2.22.1')).toBe(false);
    expect(isVulnerableLog4j('something')).toBe(true);
  });

  it('refuses to launch an instance with vulnerable Log4j', async () => {
    await expect(securityJvmArgs({
      runtimeDir: '/tmp/runtime',
      mcVersion: '1.21.1',
      javaMajor: 21,
      libraries: [library('org.apache.logging.log4j:log4j-core:2.8.1')],
    })).rejects.toMatchObject({ code: 'LOG4J_VULNERABLE' });
  });

  it('always adds Log4j hardening arguments', () => {
    for (const arg of LOG4J_HARDENING_ARGS) expect(arg).toMatch(/^-D/);
    expect(LOG4J_HARDENING_ARGS.join(' ')).toContain('log4j2.enableJndiLookup=false');
  });
});
