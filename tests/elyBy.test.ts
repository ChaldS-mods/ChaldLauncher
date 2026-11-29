import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appSettingsPatchSchema } from '../src/shared/schemas';
import {
  ELY_AUTH_API, ELY_LOGIN_PAGE, ELY_NICK, ELY_SKIN_API, injectorAgent, isElyMode, elySkinPage,
} from '../src/main/elyBy';

describe('Ely.by as a separate account system', () => {
  it('accepts elyby in the shared settings contract', () => {
    expect(appSettingsPatchSchema.parse({ accountMode: 'elyby' }).accountMode).toBe('elyby');
    expect(appSettingsPatchSchema.safeParse({ accountMode: 'nope' }).success).toBe(false);
  });

  it('forces the injector agent with the Ely.by alias', () => {
    expect(injectorAgent('/tmp/authlib-injector.jar')).toBe('-javaagent:/tmp/authlib-injector.jar=ely.by');
    expect(isElyMode('elyby')).toBe(true);
    expect(isElyMode('microsoft')).toBe(false);
    expect(isElyMode(undefined)).toBe(false);
  });

  it('uses only the official Ely.by hosts', () => {
    expect(ELY_AUTH_API).toBe('https://authserver.ely.by');
    expect(ELY_SKIN_API).toBe('https://skinsystem.ely.by');
    expect(elySkinPage()).toContain(ELY_LOGIN_PAGE);
    expect(ELY_NICK.test('ErickSkrauch')).toBe(true);
    expect(ELY_NICK.test('bad-name')).toBe(false);
  });

  it('declares a dedicated login channel separate from Microsoft', () => {
    const source = readFileSync('src/shared/ipc.ts', 'utf8');
    expect(source).toMatch(/'auth:loginEly': Ch<\{ username: string; password: string; totp\?: string \}, AuthState>/);
  });
});
