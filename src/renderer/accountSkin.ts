import { useEffect, useState } from 'react';
import type { SkinVariant } from '../shared/skin';
import { call } from './api';
import { readHeroCache, updateHeroSkinCache } from './heroSkinCache';
import { useStore } from './store';

export interface AccountSkin {
  dataUrl: string;
  variant: SkinVariant;
}

interface AccountSkinState {
  skin: AccountSkin | null;
  loaded: boolean;
}

function normalizeSkin(value: { dataUrl?: unknown; variant?: unknown } | null | undefined): AccountSkin | null {
  return value && typeof value.dataUrl === 'string' && value.dataUrl
    ? { dataUrl: value.dataUrl, variant: value.variant === 'slim' ? 'slim' : 'classic' }
    : null;
}

function cachedState(account: string): AccountSkinState {
  const cached = readHeroCache(account);
  return cached ? { skin: cached.skin, loaded: true } : { skin: null, loaded: false };
}

/**
 * The skin currently worn on the Microsoft account, cached per account in localStorage.
 * The cached doll is shown immediately; a network request then refreshes it in the
 * background. `loaded` is false only when there is nothing to show yet, so callers
 * never flash Steve before the real account skin arrives.
 */
export function useAccountSkin(): AccountSkinState {
  const auth = useStore((s) => s.auth);
  const account = auth?.mode === 'microsoft' && auth.loggedIn ? (auth.uuid ?? auth.name ?? '') : '';
  const [state, setState] = useState<AccountSkinState>(() => (account ? cachedState(account) : { skin: null, loaded: false }));

  useEffect(() => {
    let dead = false;
    if (!account) {
      setState({ skin: null, loaded: auth !== null });
      return;
    }
    setState(cachedState(account));
    void (async () => {
      try {
        const cur = await call('wardrobe:current');
        if (dead) return;
        const skin = normalizeSkin(cur);
        updateHeroSkinCache(account, skin);
        setState({ skin, loaded: true });
      } catch {
        // keep the cached doll: it is the last skin that was really worn
        if (!dead) setState((cur) => ({ skin: cur.skin, loaded: true }));
      }
    })();

    const onSkin = (e: Event) => {
      const detail = (e as CustomEvent<Partial<AccountSkin>>).detail;
      const skin = normalizeSkin(detail);
      if (skin) {
        updateHeroSkinCache(account, skin);
        setState({ skin, loaded: true });
      }
    };
    window.addEventListener('chald:hero-skin', onSkin);
    return () => {
      dead = true;
      window.removeEventListener('chald:hero-skin', onSkin);
    };
  }, [account, auth]);

  return state;
}
