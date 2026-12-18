import type { SkinVariant } from '../shared/skin';

export interface CachedHeroSkin {
  dataUrl: string;
  variant: SkinVariant;
}

export interface CachedHero {
  /** `null` means the account was checked and has no skin of its own. */
  skin: CachedHeroSkin | null;
  cape: string | null;
}

/**
 * The hero cache is per account: switching accounts must never show the previous
 * account's doll. v5 also ignores the old global v4 entry, which could contain the
 * Steve fallback saved by a buggy build.
 */
const PREFIX = 'chald.home.hero.v5';

export function heroCacheKey(account: string | null | undefined): string | null {
  const id = account?.trim();
  return id ? `${PREFIX}.${encodeURIComponent(id)}` : null;
}

function isSkin(value: unknown): value is CachedHeroSkin {
  if (!value || typeof value !== 'object') return false;
  const skin = value as Partial<CachedHeroSkin>;
  return (
    typeof skin.dataUrl === 'string' &&
    skin.dataUrl.startsWith('data:image/') &&
    skin.dataUrl.length <= 1_000_000 &&
    (skin.variant === 'classic' || skin.variant === 'slim')
  );
}

/** Returns `null` when there is no usable cache, so callers can wait for the real skin instead of flashing Steve. */
export function readHeroCache(account: string | null | undefined): CachedHero | null {
  const key = heroCacheKey(account);
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { skin?: unknown; cape?: unknown };
    const skin = saved.skin;
    if (skin !== null && !isSkin(skin)) return null;
    return {
      skin: skin === null ? null : skin,
      cape: typeof saved.cape === 'string' && saved.cape.startsWith('data:image/') ? saved.cape : null,
    };
  } catch {
    // private mode / corrupted cache: behave as if nothing was cached
    return null;
  }
}

export function writeHeroCache(account: string | null | undefined, hero: CachedHero): void {
  const key = heroCacheKey(account);
  if (!key) return;
  try {
    const payload: CachedHero = {
      skin: hero.skin ? { dataUrl: hero.skin.dataUrl, variant: hero.skin.variant } : null,
      cape: hero.cape,
    };
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // storage full or disabled: the in-memory doll still works
  }
}

/** Updates only the doll, keeping the cached cape (used by screens that do not load capes). */
export function updateHeroSkinCache(account: string | null | undefined, skin: CachedHeroSkin | null): void {
  const previous = readHeroCache(account);
  writeHeroCache(account, { skin, cape: previous?.cape ?? null });
}

export function clearHeroCache(account: string | null | undefined): void {
  const key = heroCacheKey(account);
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch {
    // storage unavailable
  }
}
