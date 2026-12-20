import { useEffect, useState } from 'react';
import type { AppSettings } from '../shared/types';

/** Custom window background: any picture, with the interface turned translucent over it.
 *  The picture itself lives in IndexedDB (settings.json only keeps its id and the sliders), downscaled on import. */
export type BgSettings = Pick<AppSettings,
  'bgImage' | 'bgOpacity' | 'bgDim' | 'bgBlur' | 'bgPanelBlur' | 'bgFit' | 'bgPosition'
  | 'bgSaturation' | 'bgBrightness' | 'bgHue' | 'bgMotion'>;

export const bgFromSettings = (s: AppSettings): BgSettings => ({
  // The old window background belongs to the old design; in the new design it is disabled
  // and the home screen uses its own picture (homeBg*).
  bgImage: s.homeStyle === 'stage' ? s.bgImage : '',
  bgOpacity: s.bgOpacity, bgDim: s.bgDim, bgBlur: s.bgBlur, bgPanelBlur: s.bgPanelBlur,
  bgFit: s.bgFit ?? 'cover', bgPosition: s.bgPosition ?? 'center',
  bgSaturation: s.bgSaturation ?? 100, bgBrightness: s.bgBrightness ?? 100, bgHue: s.bgHue ?? 0, bgMotion: s.bgMotion ?? false,
});

/** New-design home background: a picture behind the home stage only, with its own sliders. */
export type HomeBgSettings = Pick<AppSettings,
  'homeBgImage' | 'homeBgDim' | 'homeBgBlur' | 'homeBgFit' | 'homeBgPosition'
  | 'homeBgSaturation' | 'homeBgBrightness' | 'homeBgHue' | 'homeBgMotion'>;

export const homeBgFromSettings = (s: AppSettings): HomeBgSettings => ({
  homeBgImage: s.homeBgImage ?? '',
  homeBgDim: s.homeBgDim ?? 35,
  homeBgBlur: s.homeBgBlur ?? 0,
  homeBgFit: s.homeBgFit ?? 'cover',
  homeBgPosition: s.homeBgPosition ?? 'center',
  homeBgSaturation: s.homeBgSaturation ?? 100,
  homeBgBrightness: s.homeBgBrightness ?? 100,
  homeBgHue: s.homeBgHue ?? 0,
  homeBgMotion: s.homeBgMotion ?? false,
});

const DB_NAME = 'chald-ui';
const STORE = 'images';
const CACHE_KEY = 'chald-bg';
const MAX_SIDE = 2560;
const MAX_FILE_BYTES = 40 * 1024 * 1024;
/** opacity set right after a picture is chosen, so the interface turns translucent at once */
export const DEFAULT_PICKED_OPACITY = 65;

const BG_FIT: Record<BgSettings['bgFit'], { size: string; repeat: string }> = {
  cover: { size: 'cover', repeat: 'no-repeat' },
  contain: { size: 'contain', repeat: 'no-repeat' },
  stretch: { size: '100% 100%', repeat: 'no-repeat' },
  tile: { size: 'auto', repeat: 'repeat' },
};
const BG_POSITION: Record<BgSettings['bgPosition'], string> = {
  center: 'center', top: 'center top', bottom: 'center bottom', left: 'left center', right: 'right center',
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
}

function loadImage(file: File): Promise<{ img: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('BG_DECODE')); };
    img.src = url;
  });
}

/** Downscales the picture to at most 2560 px and stores it; returns its new id. Throws BG_TOO_BIG / BG_DECODE. */
export async function storeBackground(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new Error('BG_TOO_BIG');
  const { img, url } = await loadImage(file);
  try {
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('BG_DECODE');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    if (!blob) throw new Error('BG_DECODE');
    const id = `bg${Date.now().toString(36)}`;
    await tx('readwrite', (s) => s.put(blob, id));
    return id;
  } finally { URL.revokeObjectURL(url); }
}

/** Deletes every stored picture except the ids saved in settings (old and new design backgrounds). */
export async function pruneBackgrounds(keep: string | string[]): Promise<void> {
  const keepSet = new Set((Array.isArray(keep) ? keep : [keep]).filter(Boolean));
  try {
    const keys = (await tx('readonly', (s) => s.getAllKeys())) as IDBValidKey[];
    for (const k of keys) if (!keepSet.has(String(k))) await tx('readwrite', (s) => s.delete(k));
  } catch { /* best effort */ }
}

export function cacheBackground(b: BgSettings): void {
  try {
    if (b.bgImage) localStorage.setItem(CACHE_KEY, JSON.stringify(b));
    else localStorage.removeItem(CACHE_KEY);
  } catch { /* cache is optional */ }
}

export function readBgCache(): BgSettings | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as Partial<BgSettings>;
    if (typeof b.bgImage !== 'string' || !b.bgImage) return null;
    return {
      bgImage: b.bgImage,
      bgOpacity: Number(b.bgOpacity ?? 100),
      bgDim: Number(b.bgDim ?? 35),
      bgBlur: Number(b.bgBlur ?? 0),
      bgPanelBlur: Number(b.bgPanelBlur ?? 12),
      bgFit: b.bgFit ?? 'cover',
      bgPosition: b.bgPosition ?? 'center',
      bgSaturation: Number(b.bgSaturation ?? 100),
      bgBrightness: Number(b.bgBrightness ?? 100),
      bgHue: Number(b.bgHue ?? 0),
      bgMotion: b.bgMotion === true,
    };
  } catch { return null; }
}

let layer: HTMLDivElement | null = null;
let imgEl: HTMLDivElement | null = null;
let shownId = '';
let shownUrl: string | null = null;
let ticket = 0;

function ensureLayer(): HTMLDivElement {
  if (layer && layer.isConnected) return layer;
  layer = document.createElement('div');
  layer.id = 'chald-bg';
  layer.className = 'bg-layer';
  layer.setAttribute('aria-hidden', 'true');
  imgEl = document.createElement('div');
  imgEl.className = 'bg-layer__img';
  const dim = document.createElement('div');
  dim.className = 'bg-layer__dim';
  layer.append(imgEl, dim);
  document.body.prepend(layer);
  return layer;
}

/** Shows (or removes) the picture and sets its dim / blur. Safe to call often; the picture is only reloaded when its id changes. */
export async function applyBackground(b: BgSettings): Promise<void> {
  const root = document.documentElement;
  const st = root.style;
  const on = !!b.bgImage;
  root.classList.toggle('has-bg', on);
  st.setProperty('--bg-dim', String(Math.max(0, Math.min(80, b.bgDim)) / 100));
  st.setProperty('--bg-blur', `${Math.max(0, Math.min(40, b.bgBlur))}px`);
  st.setProperty('--panel-blur', on ? `${Math.max(0, Math.min(30, b.bgPanelBlur))}px` : '0px');
  const fit = BG_FIT[b.bgFit ?? 'cover'] ?? BG_FIT.cover;
  st.setProperty('--bg-size', fit.size);
  st.setProperty('--bg-repeat', fit.repeat);
  st.setProperty('--bg-position', BG_POSITION[b.bgPosition ?? 'center'] ?? 'center');
  st.setProperty('--bg-saturate', `${Math.max(0, Math.min(200, b.bgSaturation ?? 100))}%`);
  st.setProperty('--bg-bright', `${Math.max(50, Math.min(150, b.bgBrightness ?? 100))}%`);
  st.setProperty('--bg-hue', `${Math.max(0, Math.min(360, b.bgHue ?? 0))}deg`);
  root.classList.toggle('bg-motion', on && b.bgMotion === true);
  const my = ++ticket;
  if (!on) {
    shownId = '';
    if (imgEl) { imgEl.style.backgroundImage = ''; imgEl.classList.remove('is-ready'); }
    if (shownUrl) { URL.revokeObjectURL(shownUrl); shownUrl = null; }
    return;
  }
  ensureLayer();
  if (b.bgImage === shownId) return;
  try {
    const blob = (await tx('readonly', (s) => s.get(b.bgImage))) as Blob | undefined;
    if (my !== ticket) return;
    if (!blob) { root.classList.remove('has-bg'); return; }
    const url = URL.createObjectURL(blob);
    const old = shownUrl;
    shownUrl = url;
    shownId = b.bgImage;
    imgEl!.style.backgroundImage = `url("${url}")`;
    imgEl!.classList.add('is-ready');
    if (old) setTimeout(() => URL.revokeObjectURL(old), 500);
  } catch { root.classList.remove('has-bg'); }
}


/** Resolves a stored picture id to a temporary object URL for an <img>/CSS background. */
export function useBackgroundUrl(id: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!id) return;
    let dead = false;
    let created: string | null = null;
    void (async () => {
      try {
        const blob = (await tx('readonly', (s) => s.get(id))) as Blob | undefined;
        if (dead || !blob) return;
        created = URL.createObjectURL(blob);
        setUrl(created);
      } catch {
        /* missing / unreadable picture: leave the layer empty */
      }
    })();
    return () => {
      dead = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [id]);
  return url;
}

/** Applies the new-design home background CSS variables; the picture itself is rendered by the home stage. */
export function applyHomeBackground(b: HomeBgSettings): void {
  const root = document.documentElement;
  const st = root.style;
  const on = !!b.homeBgImage;
  root.classList.toggle('has-home-bg', on);
  const fit = BG_FIT[b.homeBgFit ?? 'cover'] ?? BG_FIT.cover;
  st.setProperty('--home-bg-size', fit.size);
  st.setProperty('--home-bg-repeat', fit.repeat);
  st.setProperty('--home-bg-position', BG_POSITION[b.homeBgPosition ?? 'center'] ?? 'center');
  st.setProperty('--home-bg-saturate', `${Math.max(0, Math.min(200, b.homeBgSaturation ?? 100))}%`);
  st.setProperty('--home-bg-bright', `${Math.max(50, Math.min(150, b.homeBgBrightness ?? 100))}%`);
  st.setProperty('--home-bg-hue', `${Math.max(0, Math.min(360, b.homeBgHue ?? 0))}deg`);
  st.setProperty('--home-bg-blur', `${Math.max(0, Math.min(40, b.homeBgBlur ?? 0))}px`);
  st.setProperty('--home-bg-dim', String(Math.max(0, Math.min(80, b.homeBgDim ?? 35)) / 100));
  root.classList.toggle('home-bg-motion', on && b.homeBgMotion === true);
}
