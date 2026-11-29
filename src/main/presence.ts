import type { LoaderType } from '../shared/types';
import type { PresencePage } from '../shared/presence';
import { DiscordRpc, type Activity } from './discord';

export type PresenceLang = 'en' | 'ru' | 'kk' | 'be' | 'uk' | 'uz' | 'ky' | 'az' | 'tr' | 'de' | 'es' | 'fr';

const EN_PAGE_LABELS: Record<PresencePage, string> = {
    home: 'In the main menu',
    instances: 'In the main menu',
    servers: 'Managing local servers',
    versions: 'Browsing Minecraft versions',
    mods: 'Managing mods',
    resourcepacks: 'Managing resource packs',
    wardrobe: 'In the wardrobe',
    friends: 'With friends',
    support: 'Contacting support',
    ai: 'Chatting with Chaldi',
    studio: 'Working in Chald Studio',
    plugins: 'Managing plugins',
    modrinth: 'Browsing mods (CF+MR)',
    console: 'Viewing the console',
    mojang: 'Browsing other Mojang games',
    improvements: 'Tuning performance',
    settings: 'In settings',
};

/** Discord status texts per launcher page, by UI language. */
export const PAGE_LABELS: Record<PresenceLang, Record<PresencePage, string>> = {
  en: EN_PAGE_LABELS,
  uk: {
    home: 'У головному меню',
    instances: 'У головному меню',
    servers: 'Керує локальними серверами',
    versions: 'Обирає версію Minecraft',
    mods: 'Налаштовує моди',
    resourcepacks: 'Налаштовує набори ресурсів',
    wardrobe: 'У гардеробі',
    friends: 'У друзів',
    support: 'Звертається до підтримки',
    ai: 'Спілкується з Чалді',
    studio: 'Працює в Chald Studio',
    plugins: 'Керує плагінами',
    modrinth: 'Шукає моди CF+MR',
    console: 'Переглядає консоль',
    mojang: 'Переглядає інші ігри Mojang',
    improvements: 'Покращує продуктивність',
    settings: 'У налаштуваннях',
  },
  uz: {
    home: 'Bosh menyuda',
    instances: 'Bosh menyuda',
    servers: 'Mahalliy serverlarni boshqarmoqda',
    versions: 'Minecraft versiyasini tanlamoqda',
    mods: 'Modlarni sozlamoqda',
    resourcepacks: 'Resurs paketlarini sozlamoqda',
    wardrobe: 'Garderobda',
    friends: 'Do‘stlar bilan',
    support: 'Yordam bilan bog‘lanmoqda',
    ai: 'Chaldi bilan suhbatlashmoqda',
    studio: 'Chald Studio da ishlamoqda',
    plugins: 'Plaginlarni boshqarmoqda',
    modrinth: 'CF+MR modlarini qidirmoqda',
    console: 'Konsolni ko‘rmoqda',
    mojang: 'Mojangning boshqa o‘yinlarini ko‘rmoqda',
    improvements: 'Unumdorlikni oshirmoqda',
    settings: 'Sozlamalarda',
  },
  ky: {
    home: 'Башкы менюда',
    instances: 'Башкы менюда',
    servers: 'Жергиликтүү серверлерди башкарууда',
    versions: 'Minecraft версиясын тандап жатат',
    mods: 'Моддорду тууралап жатат',
    resourcepacks: 'Ресурс пакеттерди тууралап жатат',
    wardrobe: 'Гардеробто',
    friends: 'Достор менен',
    support: 'Колдоо менен байланышууда',
    ai: 'Чалди менен сүйлөшүп жатат',
    studio: 'Chald Studioдо иштеп жатат',
    plugins: 'Плагиндерди башкарып жатат',
    modrinth: 'CF+MR моддорун издеп жатат',
    console: 'Консольду көрүп жатат',
    mojang: 'Mojangдын башка оюндарын көрүп жатат',
    improvements: 'Өндүрүмдүүлүктү жакшыртууда',
    settings: 'Жөндөөлөрдө',
  },
  az: {
    home: 'Ana menyuda',
    instances: 'Ana menyuda',
    servers: 'Yerli serverləri idarə edir',
    versions: 'Minecraft versiyasını seçir',
    mods: 'Modları tənzimləyir',
    resourcepacks: 'Resurs paketlərini tənzimləyir',
    wardrobe: 'Qarderobda',
    friends: 'Dostları ilə',
    support: 'Dəstəklə əlaqə saxlayır',
    ai: 'Chaldi ilə danışır',
    studio: 'Chald Studio-da işləyir',
    plugins: 'Plaginləri idarə edir',
    modrinth: 'CF+MR modlarını axtarır',
    console: 'Konsola baxır',
    mojang: 'Mojang-ın digər oyunlarına baxır',
    improvements: 'Performansı artırır',
    settings: 'Tənzimləmələrdə',
  },
  tr: {
    home: 'Ana menüde',
    instances: 'Ana menüde',
    servers: 'Yerel sunucuları yönetiyor',
    versions: 'Minecraft sürümünü seçiyor',
    mods: 'Modları düzenliyor',
    resourcepacks: 'Kaynak paketlerini düzenliyor',
    wardrobe: 'Gardırop’ta',
    friends: 'Arkadaşlarıyla',
    support: 'Destek ile iletişimde',
    ai: 'Chaldi ile sohbet ediyor',
    studio: 'Chald Studio’da çalışıyor',
    plugins: 'Eklentileri yönetiyor',
    modrinth: 'CF+MR modlarını arıyor',
    console: 'Konsolu izliyor',
    mojang: 'Diğer Mojang oyunlarına bakıyor',
    improvements: 'Performansı iyileştiriyor',
    settings: 'Ayarlarda',
  },
  de: {
    home: 'Im Hauptmenü',
    instances: 'Im Hauptmenü',
    servers: 'Verwaltet lokale Server',
    versions: 'Wählt eine Minecraft-Version',
    mods: 'Verwaltet Mods',
    resourcepacks: 'Verwaltet Ressourcenpakete',
    wardrobe: 'In der Garderobe',
    friends: 'Bei Freunden',
    support: 'Kontaktiert den Support',
    ai: 'Spricht mit Chaldi',
    studio: 'Arbeitet in Chald Studio',
    plugins: 'Verwaltet Plugins',
    modrinth: 'Sucht Mods (CF+MR)',
    console: 'Sieht sich die Konsole an',
    mojang: 'Sieht sich andere Mojang-Spiele an',
    improvements: 'Optimiert die Leistung',
    settings: 'In den Einstellungen',
  },
  es: {
    home: 'En el menú principal',
    instances: 'En el menú principal',
    servers: 'Gestionando servidores locales',
    versions: 'Elige una versión de Minecraft',
    mods: 'Configurando mods',
    resourcepacks: 'Configurando paquetes de recursos',
    wardrobe: 'En el armario',
    friends: 'Con amigos',
    support: 'Contactando con soporte',
    ai: 'Chateando con Chaldi',
    studio: 'Trabajando en Chald Studio',
    plugins: 'Gestionando plugins',
    modrinth: 'Buscando mods (CF+MR)',
    console: 'Viendo la consola',
    mojang: 'Viendo otros juegos de Mojang',
    improvements: 'Mejorando el rendimiento',
    settings: 'En los ajustes',
  },
  fr: {
    home: 'Dans le menu principal',
    instances: 'Dans le menu principal',
    servers: 'Gère les serveurs locaux',
    versions: 'Choix d’une version de Minecraft',
    mods: 'Gestion des mods',
    resourcepacks: 'Gestion des packs de ressources',
    wardrobe: 'Dans le dressing',
    friends: 'Avec des amis',
    support: 'Contacte l’assistance',
    ai: 'Discussion avec Chaldi',
    studio: 'Travail dans Chald Studio',
    plugins: 'Gestion des plugins',
    modrinth: 'Recherche de mods (CF+MR)',
    console: 'Consultation de la console',
    mojang: 'Consultation d’autres jeux Mojang',
    improvements: 'Améliore les performances',
    settings: 'Dans les paramètres',
  },
  ru: {
    home: 'В главном меню',
    instances: 'В главном меню',
    servers: 'Управляет локальными серверами',
    versions: 'Выбирает версию Minecraft',
    mods: 'Настраивает моды',
    resourcepacks: 'Настраивает ресурспаки',
    wardrobe: 'В гардеробе',
    friends: 'В друзьях',
    support: 'Обращается в поддержку',
    ai: 'Общается с Чалди',
    studio: 'Работает в Chald Studio',
    plugins: 'Управляет плагинами',
    modrinth: 'Ищет моды CF+MR',
    console: 'Смотрит консоль',
    mojang: 'Смотрит другие игры Mojang',
    improvements: 'Улучшает производительность',
    settings: 'В настройках',
  },
  kk: {
    home: 'Негізгі мәзірде',
    instances: 'Негізгі мәзірде',
    servers: 'Жергілікті серверлерді басқаруда',
    versions: 'Minecraft нұсқасын таңдауда',
    mods: 'Модтарды баптауда',
    resourcepacks: 'Ресурс пакеттерін баптауда',
    wardrobe: 'Гардеробта',
    friends: 'Достарда',
    support: 'Қолдаумен байланысуда',
    ai: 'Чалдимен сөйлесуде',
    studio: 'Chald Studio-да жұмыс істеуде',
    plugins: 'Плагіндерді басқаруда',
    modrinth: 'Мод іздеуде CF+MR',
    console: 'Консольді қарауда',
    mojang: 'Mojang-тың басқа ойындарын қарауда',
    improvements: 'Өнімділікті жақсартуда',
    settings: 'Баптауларда',
  },
  be: {
    home: 'У галоўным меню',
    instances: 'У галоўным меню',
    servers: 'Кіруе лакальныя серверы',
    versions: 'Выбірае версію Minecraft',
    mods: 'Наладжвае моды',
    resourcepacks: 'Наладжвае рэсурспакі',
    wardrobe: 'У гардэробе',
    friends: 'У сябрах',
    support: 'Звязваецца з падтрымкай',
    ai: 'Размаўляе з Чалди',
    studio: 'Працуе ў Chald Studio',
    plugins: 'Кіруе плагінамі',
    modrinth: 'Шукае моды CF+MR',
    console: 'Глядзіць кансоль',
    mojang: 'Праглядае іншыя гульні Mojang',
    improvements: 'Паляпшае прадукцыйнасць',
    settings: 'У наладах',
  },
};

const EN_PLAYING = {
  withName: (name: string) => `Playing “${name}”`,
  generic: 'Playing Minecraft',
  download: 'Download launcher',
};

const PLAYING: Record<PresenceLang, { withName: (name: string) => string; generic: string; download: string }> = {
  en: EN_PLAYING,
  uk: { withName: (name) => `Грає в «${name}»`, generic: 'Грає в Minecraft', download: 'Завантажити лаунчер' },
  uz: { withName: (name) => `«${name}» o‘ynamoqda`, generic: 'Minecraft o‘ynamoqda', download: 'Launcherni yuklab olish' },
  ky: { withName: (name) => `«${name}» ойноп жатат`, generic: 'Minecraft ойноп жатат', download: 'Лаунчерди жүктөө' },
  az: { withName: (name) => `«${name}» oynayır`, generic: 'Minecraft oynayır', download: 'Launçeri yüklə' },
  tr: { withName: (name) => `“${name}” oynuyor`, generic: 'Minecraft oynuyor', download: 'Launcher’ı indir' },
  de: { withName: (name) => `Spielt „${name}“`, generic: 'Spielt Minecraft', download: 'Launcher herunterladen' },
  es: { withName: (name) => `Jugando a «${name}»`, generic: 'Jugando a Minecraft', download: 'Descargar launcher' },
  fr: { withName: (name) => `Joue à « ${name} »`, generic: 'Joue à Minecraft', download: 'Télécharger le launcher' },
  ru: {
    withName: (name) => `Играет в «${name}»`,
    generic: 'Играет в Minecraft',
    download: 'Скачать лаунчер',
  },
  kk: {
    withName: (name) => `«${name}» ойнауда`,
    generic: 'Minecraft ойнауда',
    download: 'Лаунчерді жүктеу',
  },
  be: {
    withName: (name) => `Гуляе ў «${name}»`,
    generic: 'Гуляе ў Minecraft',
    download: 'Спампаваць лаўнчар',
  },
};

const LOADER_NAMES: Record<LoaderType, string> = {
  vanilla: 'Vanilla',
  fabric: 'Fabric',
  quilt: 'Quilt',
  forge: 'Forge',
  neoforge: 'NeoForge',
};

/** Name of the image uploaded in the Discord application (Rich Presence → Art Assets). */
export const LOGO_ASSET = 'logo';

export interface PlayingInfo {
  id: string;
  name: string;
  mcVersion: string;
  loader: LoaderType;
  /** ms since epoch */
  since: number;
}

export interface PresenceState {
  page: PresencePage;
  playing: PlayingInfo | null;
  showInstance: boolean;
  appVersion: string;
  /** ms since epoch: when the launcher started */
  startedAt: number;
  downloadUrl: string;
  language: PresenceLang;
}

function langOf(s: PresenceState): PresenceLang {
  return PAGE_LABELS[s.language] ? s.language : 'en';
}

export function buildActivity(s: PresenceState): Activity {
  const lang = langOf(s);
  const assets = { large_image: LOGO_ASSET, large_text: `Chald Launcher ${s.appVersion}` };
  const buttons = [{ label: PLAYING[lang].download, url: s.downloadUrl }];
  const p = s.playing;
  if (p) {
    const loader = p.loader === 'vanilla' ? '' : ` · ${LOADER_NAMES[p.loader]}`;
    return {
      details: s.showInstance ? PLAYING[lang].withName(p.name) : PLAYING[lang].generic,
      state: `Minecraft ${p.mcVersion}${loader}`,
      timestamps: { start: Math.floor(p.since / 1000) },
      assets,
      buttons,
    };
  }
  return {
    details: PAGE_LABELS[lang][s.page],
    state: `Chald Launcher ${s.appVersion}`,
    timestamps: { start: Math.floor(s.startedAt / 1000) },
    assets,
    buttons,
  };
}

export interface RpcLike {
  start(): void;
  stop(): void;
  setActivity(a: Activity | null): void;
}

export interface PresenceOptions {
  appVersion: string;
  /** Discord application ID; empty = the feature is off */
  clientId: string;
  downloadUrl: string;
  pid: number;
  now?: () => number;
  /** for tests */
  makeRpc?: (clientId: string, pid: number) => RpcLike;
}

/** Keeps track of what the user does in the launcher and mirrors it to Discord while the setting is on. */
export class PresenceService {
  private rpc: RpcLike | null = null;
  private enabled = false;
  private showInstance = true;
  private language: PresenceLang = 'ru';
  private page: PresencePage = 'instances';
  private playing: PlayingInfo[] = [];
  private startedAt: number;

  constructor(private o: PresenceOptions) {
    this.startedAt = (o.now ?? Date.now)();
  }

  configure(enabled: boolean, showInstance: boolean, language?: PresenceLang): void {
    this.showInstance = showInstance;
    if (language && PAGE_LABELS[language]) this.language = language;
    const on = enabled && this.o.clientId.length > 0;
    if (on && !this.rpc) {
      this.rpc = (this.o.makeRpc ?? ((id, pid) => new DiscordRpc({ clientId: id, pid, log: (m) => console.log(`[discord] ${m}`) })))(
        this.o.clientId,
        this.o.pid,
      );
      this.rpc.start();
    } else if (!on && this.rpc) {
      this.rpc.stop();
      this.rpc = null;
    }
    this.enabled = on;
    this.push();
  }

  setPage(page: PresencePage): void {
    this.page = page;
    this.push();
  }

  setLanguage(language: PresenceLang): void {
    if (!PAGE_LABELS[language] || this.language === language) return;
    this.language = language;
    this.push();
  }

  gameStarted(info: PlayingInfo): void {
    this.playing = [...this.playing.filter((p) => p.id !== info.id), info];
    this.push();
  }

  gameStopped(id: string): void {
    if (!this.playing.some((p) => p.id === id)) return;
    this.playing = this.playing.filter((p) => p.id !== id);
    this.push();
  }

  dispose(): void {
    this.rpc?.stop();
    this.rpc = null;
    this.enabled = false;
  }

  private push(): void {
    if (!this.enabled || !this.rpc) return;
    this.rpc.setActivity(
      buildActivity({
        page: this.page,
        playing: this.playing[this.playing.length - 1] ?? null,
        showInstance: this.showInstance,
        appVersion: this.o.appVersion,
        startedAt: this.startedAt,
        downloadUrl: this.o.downloadUrl,
        language: this.language,
      }),
    );
  }
}
