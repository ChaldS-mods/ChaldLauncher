import { describe, expect, it } from 'vitest';
import { en } from '../src/renderer/i18n/en';
import { ru } from '../src/renderer/i18n/ru';
import { kk } from '../src/renderer/i18n/kk';
import { be } from '../src/renderer/i18n/be';
import { uk } from '../src/renderer/i18n/uk';
import { uz } from '../src/renderer/i18n/uz';
import { ky } from '../src/renderer/i18n/ky';
import { az } from '../src/renderer/i18n/az';
import { tr } from '../src/renderer/i18n/tr';
import { de } from '../src/renderer/i18n/de';
import { es } from '../src/renderer/i18n/es';
import { fr } from '../src/renderer/i18n/fr';
import { LOCALES } from '../src/renderer/i18n/types';

const catalogs = { en, ru, kk, be, uk, uz, ky, az, tr, de, es, fr };
const keys = Object.keys(en);

describe('i18n catalogs', () => {
  it('exposes exactly 12 locales', () => {
    expect(LOCALES).toHaveLength(12);
    expect(Object.keys(catalogs).sort()).toEqual(LOCALES.map((l) => l.id).sort());
  });

  it('every locale covers every English key', () => {
    for (const [lang, catalog] of Object.entries(catalogs)) {
      expect(keys.filter((k) => !(k in catalog)), `${lang} is missing keys`).toEqual([]);
    }
  });

  it('new locales are translated, not an English fallback in disguise', () => {
    for (const lang of ['uk', 'uz', 'ky', 'az', 'tr', 'de', 'es', 'fr']) {
      const same = keys.filter((k) => catalogs[lang][k] === en[k]).length;
      expect(same / keys.length, `${lang}: ${same}/${keys.length} strings still English`).toBeLessThan(0.25);
    }
  });
});
