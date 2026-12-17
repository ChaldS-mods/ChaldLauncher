import { useEffect, useState } from 'react';
import type { SkinVariant } from '../shared/skin';
import { call } from './api';
import { useStore } from './store';

export interface AccountSkin {
  dataUrl: string;
  variant: SkinVariant;
}

/**
 * The skin currently worn on the Microsoft account.
 * `loaded` is false while the first request is in flight, so callers can avoid
 * flashing the Steve fallback before the real account skin arrives.
 */
export function useAccountSkin(): { skin: AccountSkin | null; loaded: boolean } {
  const auth = useStore((s) => s.auth);
  const online = auth?.mode === 'microsoft' && auth.loggedIn;
  const [state, setState] = useState<{ skin: AccountSkin | null; loaded: boolean }>(() => ({
    skin: null,
    loaded: !online,
  }));

  useEffect(() => {
    let dead = false;
    if (!online) {
      setState({ skin: null, loaded: true });
      return;
    }
    setState((cur) => ({ skin: cur.skin, loaded: false }));
    void (async () => {
      try {
        const cur = await call('wardrobe:current');
        if (dead) return;
        setState({
          skin: cur?.dataUrl
            ? { dataUrl: cur.dataUrl, variant: cur.variant === 'slim' ? 'slim' : 'classic' }
            : null,
          loaded: true,
        });
      } catch {
        if (!dead) setState((cur) => ({ skin: cur.skin, loaded: true }));
      }
    })();

    const onSkin = (e: Event) => {
      const detail = (e as CustomEvent<Partial<AccountSkin>>).detail;
      if (detail && typeof detail.dataUrl === 'string' && detail.dataUrl) {
        setState({
          skin: { dataUrl: detail.dataUrl, variant: detail.variant === 'slim' ? 'slim' : 'classic' },
          loaded: true,
        });
      }
    };
    window.addEventListener('chald:hero-skin', onSkin);
    return () => {
      dead = true;
      window.removeEventListener('chald:hero-skin', onSkin);
    };
  }, [online, auth?.uuid]);

  return state;
}
