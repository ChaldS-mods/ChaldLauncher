import { useCallback, useEffect, useState } from 'react';
import { create } from 'zustand';
import type { SantaConfig } from '../shared/types';
import { call } from './api';
import { useI18n } from './i18n';
import { DEFAULT_LOCALE, type Locale } from './i18n/types';

/**
 * Новогодняя тема.
 *
 * Работает сама: с 1 декабря по 1 января (включительно) на <html> появляется класс `ny`,
 * идёт снег, горит гирлянда, а на главной открывается вкладка «Письмо Деду Морозу».
 * Вне сезона ничего из этого не рендерится и не грузится.
 *
 * Тест вне сезона — в консоли разработчика (Ctrl+Shift+I):
 *   localStorage.setItem('chald.newyear.force', '1'); location.reload()
 * и обратно:
 *   localStorage.removeItem('chald.newyear.force'); location.reload()
 */

/** Сезон: 1 декабря … 1 января включительно. Месяцы в JS с нуля. */
export const NY_FIRST_MONTH = 11;
export const NY_LAST_MONTH = 0;
export const NY_LAST_DAY = 1;

const KEY_OFF = 'chald.newyear.off';
const KEY_FORCE = 'chald.newyear.force';
const KEY_GREETED = 'chald.newyear.greeted';
const KEY_LETTERS = 'chald.newyear.letters.v1';
const KEY_LAST_NAME = 'chald.newyear.signature';

export const MAX_LETTER_CHARS = 1200;
export const MAX_NAME_CHARS = 32;
const MAX_LETTERS = 20;

export function isNewYearSeason(now: Date = new Date()): boolean {
  const month = now.getMonth();
  return month === NY_FIRST_MONTH || (month === NY_LAST_MONTH && now.getDate() <= NY_LAST_DAY);
}

/** Год, в котором сезон начался: для 1 января это прошлый год. */
export function seasonYear(now: Date = new Date()): number {
  return now.getMonth() === NY_LAST_MONTH ? now.getFullYear() - 1 : now.getFullYear();
}

/** Сколько полных суток осталось до 1 января (0 — уже наступил). */
export function daysToNewYear(now: Date = new Date()): number {
  if (now.getMonth() === NY_LAST_MONTH) return 0;
  const target = new Date(seasonYear(now) + 1, 0, 1);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((target.getTime() - startOfToday.getTime()) / 86_400_000));
}

/** Ответ Деда Мороза приходит 31 декабря (по местному времени). */
export const SANTA_DELIVERY_MONTH = 11;
export const SANTA_DELIVERY_DAY = 31;

export function santaDeliveryAt(now: Date = new Date()): number {
  return new Date(seasonYear(now), SANTA_DELIVERY_MONTH, SANTA_DELIVERY_DAY, 0, 0, 0, 0).getTime();
}

export function isSantaDeliveryDue(now: Date = new Date()): boolean {
  return now.getTime() >= santaDeliveryAt(now);
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* хранилище недоступно — тема просто не запомнит выбор */ }
}

const userEnabled = (): boolean => read(KEY_OFF) !== '1';
const computeActive = (): boolean => userEnabled() && (read(KEY_FORCE) === '1' || isNewYearSeason());

interface NyState {
  /** тема включена сейчас: сезон + пользователь её не выключал */
  active: boolean;
  /** пользователь не отключал новогоднюю тему в настройках */
  enabled: boolean;
  /** вкладка главной страницы */
  homeTab: 'overview' | 'letter';
  setHomeTab(tab: 'overview' | 'letter'): void;
  setEnabled(on: boolean): void;
  refresh(): void;
}

export const useNyStore = create<NyState>((set, get) => ({
  active: computeActive(),
  enabled: userEnabled(),
  homeTab: 'overview',
  setHomeTab: (homeTab) => set({ homeTab }),
  setEnabled: (on) => {
    write(KEY_OFF, on ? null : '1');
    set({ enabled: on, active: computeActive() });
    if (!on) set({ homeTab: 'overview' });
  },
  refresh: () => {
    const active = computeActive();
    if (active !== get().active) set({ active, ...(active ? {} : { homeTab: 'overview' as const }) });
  },
}));

export const useNewYear = (): boolean => useNyStore((s) => s.active);

/** Вешает класс на <html> и следит за календарём: ночью 1 декабря тема включится сама, после 1 января выключится. */
export function startNewYearWatcher(): void {
  const apply = (active: boolean) => document.documentElement.classList.toggle('ny', active);
  apply(useNyStore.getState().active);
  useNyStore.subscribe((s) => apply(s.active));
  const tick = () => useNyStore.getState().refresh();
  window.setInterval(tick, 60_000);
  window.addEventListener('focus', tick);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}

/* ---------- приветствие Чалди: один раз за сезон ---------- */

export const wasGreeted = (): boolean => read(KEY_GREETED) === String(seasonYear());
export const markGreeted = (): void => write(KEY_GREETED, String(seasonYear()));

/* ---------- письма Деду Морозу ---------- */

export type Behavior = 'angel' | 'good' | 'mixed' | 'naughty';
export const BEHAVIORS: Behavior[] = ['angel', 'good', 'mixed', 'naughty'];

export interface NyLetter {
  id: string;
  /** как человек оценил своё поведение в этом году */
  behavior?: Behavior;
  /** как подписано письмо */
  name: string;
  text: string;
  at: number;
  year: number;
  /** id письма на сервере Chald (если письмо удалось отправить) */
  serverId?: number;
  /** ответ Деда Мороза, когда он уже доставлен */
  reply?: string;
  replySource?: 'admin' | 'ai';
  /** момент доставки ответа (ms) */
  deliveredAt?: number;
}

export function loadLetters(): NyLetter[] {
  try {
    const parsed: unknown = JSON.parse(read(KEY_LETTERS) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is NyLetter => !!v && typeof v === 'object'
        && typeof (v as NyLetter).id === 'string' && typeof (v as NyLetter).text === 'string'
        && typeof (v as NyLetter).name === 'string' && typeof (v as NyLetter).at === 'number')
      .map((v) => ({
        ...v,
        year: typeof v.year === 'number' ? v.year : new Date(v.at).getFullYear(),
        behavior: BEHAVIORS.includes(v.behavior as Behavior) ? v.behavior : undefined,
      }))
      .sort((a, b) => b.at - a.at)
      .slice(0, MAX_LETTERS);
  } catch {
    return [];
  }
}

/**
 * «Отправляет» письмо. Сейчас оно сохраняется только на этом компьютере: у сервера Chald нет
 * приёма писем. Когда эндпоинт появится, достаточно заменить тело этой функции на вызов API.
 */
export function sendLetter(name: string, text: string, behavior: Behavior): NyLetter[] {
  const letter: NyLetter = {
    behavior,
    id: Math.random().toString(36).slice(2, 10),
    name: name.trim().slice(0, MAX_NAME_CHARS),
    text: text.trim().slice(0, MAX_LETTER_CHARS),
    at: Date.now(),
    year: seasonYear(),
  };
  const next = [letter, ...loadLetters()].slice(0, MAX_LETTERS);
  write(KEY_LETTERS, JSON.stringify(next));
  write(KEY_LAST_NAME, letter.name);
  return next;
}

export const lastSignature = (): string => read(KEY_LAST_NAME) ?? '';

/**
 * Merges the server copy of a letter into the local cache. The server is the source of truth for
 * the reply and delivery status, while localStorage keeps the letter visible if the server is down.
 */
export function applyServerLetter(server: import('../shared/types').SantaLetter): NyLetter[] {
  const behavior = BEHAVIORS.includes(server.behavior as Behavior) ? server.behavior as Behavior : undefined;
  const letter: NyLetter = {
    id: `srv-${server.id}`,
    behavior,
    name: server.name.trim().slice(0, MAX_NAME_CHARS),
    text: server.text.trim().slice(0, MAX_LETTER_CHARS),
    at: Math.round(server.createdAt * 1000) || Date.now(),
    year: server.year,
    serverId: server.id,
    reply: server.reply?.trim() || undefined,
    replySource: server.replySource === 'admin' || server.replySource === 'ai' ? server.replySource : undefined,
    deliveredAt: server.deliveredAt ? Math.round(server.deliveredAt * 1000) : undefined,
  };
  const next = [letter, ...loadLetters().filter((l) => l.year !== letter.year)].slice(0, MAX_LETTERS);
  write(KEY_LETTERS, JSON.stringify(next));
  write(KEY_LAST_NAME, letter.name);
  return next;
}

/* ---------- новогодние хуки ---------- */

/** Переводчик новогодних строк, привязанный к языку интерфейса. */
export function useNyT() {
  const { language } = useI18n();
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => nyTranslate(language, key, vars),
    [language],
  );
}

export interface SantaAccess {
  /** текущий пользователь — администратор Chald */
  admin: boolean;
  /** администратор или агент поддержки */
  staff: boolean;
  checked: boolean;
}

/**
 * Whether the temporary "Letters to Santa" admin tab should be shown. Only admins (or support
 * staff) see it, and only while the New Year season is on. The server is asked once per mount.
 */
export function useSantaAccess(): SantaAccess {
  const active = useNewYear();
  const [access, setAccess] = useState<SantaAccess>({ admin: false, staff: false, checked: false });

  useEffect(() => {
    if (!active) {
      setAccess({ admin: false, staff: false, checked: false });
      return undefined;
    }
    let alive = true;
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        if (!(await call('friends:hasSession'))) {
          if (alive) setAccess({ admin: false, staff: false, checked: true });
          return;
        }
        const config: SantaConfig = await call('santa:config');
        if (alive) setAccess({ admin: !!config.isAdmin, staff: !!config.isStaff, checked: true });
      } catch {
        // A temporary network failure must not hide the tab from a known admin.
        if (alive) setAccess((prev) => ({ ...prev, checked: true }));
      } finally {
        running = false;
      }
    };
    void check();
    // Signing in to Chald (or out of it) should show/hide the tab without restarting the launcher.
    const timer = window.setInterval(() => { if (!document.hidden) void check(); }, 60_000);
    const onFocus = () => void check();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [active]);

  return access;
}

/* ---------- тексты (ru/en; остальные языки показывают английский) ---------- */

type Dict = Record<string, string>;

const RU: Dict = {
  'ny.tab.overview': 'Главная',
  'ny.tab.letter': 'Письмо Деду Морозу',
  'ny.countdown': 'До Нового года: {n}',
  'ny.countdown.today': 'С Новым годом!',
  'ny.days.one': '{n} день',
  'ny.days.few': '{n} дня',
  'ny.days.many': '{n} дней',

  'ny.chaldi.title': 'Чалди поздравляет!',
  'ny.chaldi.name': 'Чалди',
  'ny.chaldi.hello': 'Привет, {name}! С наступающим Новым годом!',
  'ny.chaldi.helloAnon': 'Привет! С наступающим Новым годом!',
  'ny.chaldi.wish': 'Пусть в новом году игра не вылетает, моды дружат между собой, а каждая сборка запускается с первого раза. Лаунчер уже нарядился: идёт снег и горит гирлянда.',
  'ny.chaldi.letter': 'А ещё можно написать письмо Деду Морозу: вкладка «Письмо Деду Морозу» на главной странице. Расскажи, чего хочешь в новом году!',
  'ny.chaldi.write': 'Написать письмо',
  'ny.chaldi.later': 'Позже',

  'ny.letter.title': 'Письмо Деду Морозу',
  'ny.letter.lead': 'Выбери, как подписать письмо, и напиши, о чём мечтаешь в новом году.',
  'ny.letter.from': 'Как подписать письмо',
  'ny.letter.fromLauncher': 'Ник в лаунчере',
  'ny.letter.fromChald': 'Chald-аккаунт',
  'ny.letter.fromCustom': 'Своё имя',
  'ny.letter.customPlaceholder': 'Как тебя называть?',
  'ny.letter.noName': 'Ник не задан',
  'ny.letter.text': 'Текст письма',
  'ny.letter.placeholder': 'Дорогой Дедушка Мороз! В этом году я хочу…',
  'ny.letter.counter': '{n} / {max}',
  'ny.letter.send': 'Отправить письмо',
  'ny.letter.needName': 'Выбери подпись или впиши своё имя.',
  'ny.letter.needText': 'Напиши хотя бы пару слов.',
  'ny.letter.sent': 'Письмо отправлено! Дед Мороз получит его до Нового года.',
  'ny.letter.thanks': 'Письмо в пути',
  'ny.letter.thanksText': 'Спасибо, {name}! Письмо уже в Великом Устюге, в резиденции Деда Мороза.',
  'ny.letter.another': 'Написать ещё одно',
  'ny.letter.history': 'Отправленные письма',
  'ny.letter.localNote': 'Письма хранятся на этом компьютере.',
  'ny.letter.once': 'Деду Морозу можно написать одно письмо за зиму, так что подумай как следует.',
  'ny.letter.from.short': 'от {name}',
  'ny.letter.behavior': 'Как ты вёл себя в этом году?',
  'ny.behavior.angel': 'Как ангел',
  'ny.behavior.angel.hint': 'Ни одной шалости',
  'ny.behavior.good': 'Хорошо',
  'ny.behavior.good.hint': 'Почти без шалостей',
  'ny.behavior.mixed': 'По-разному',
  'ny.behavior.mixed.hint': 'Всякое бывало',
  'ny.behavior.naughty': 'Шалости были',
  'ny.behavior.naughty.hint': 'Но я исправлюсь',
  'ny.letter.needBehavior': 'Расскажи Деду Морозу, как ты себя вёл.',
  'ny.letter.behavedAs': 'Вёл себя: {value}',
  'ny.letter.replyNote': 'Ответ Деда Мороза придёт {date}.',
  'ny.letter.replyWhen': 'Ответ придёт {date}.',
  'ny.letter.replySoon': 'Дед Мороз уже готовит ответ — он появится совсем скоро.',
  'ny.letter.replyTitle': 'Ответ от Деда Мороза',
  'ny.letter.replyAi': 'Ответ сгенерирован Чалди.',
  'ny.reply.angel': 'Дед Мороз доволен: ты точно в списке самых хороших игроков.',
  'ny.reply.good': 'Дед Мороз кивнул: хороший год, подарок будет.',
  'ny.reply.mixed': 'Дед Мороз улыбнулся: всякое бывает, главное, что ты написал.',
  'ny.reply.naughty': 'Дед Мороз ценит честность. Подарок будет, но он приглядит за тобой.',
  'ny.send.pack': 'Складываем письмо в конверт…',
  'ny.send.seal': 'Запечатываем конверт…',
  'ny.send.stamp': 'Клеим марку и ставим штемпель: Великий Устюг',
  'ny.send.fly': 'Письмо летит к Деду Морозу…',
  'ny.send.skip': 'Пропустить',
  'ny.post.city': 'ВЕЛИКИЙ УСТЮГ',
  'ny.post.santa': 'ДЕД МОРОЗ',
  'ny.letter.dear': 'Дорогой Дедушка Мороз!',

  'ny.admin.nav': 'Письма Деду Морозу',
  'ny.admin.title': 'Письма Деду Морозу',
  'ny.admin.subtitle': 'Временная новогодняя вкладка: отвечай игрокам от имени Деда Мороза.',
  'ny.admin.delivery': 'Ответы откроются {date}',
  'ny.admin.serverTime': 'Время сервера: {date}',
  'ny.admin.total': 'Писем',
  'ny.admin.answered': 'С ответом',
  'ny.admin.pending': 'Без ответа',
  'ny.admin.delivered': 'Доставлено',
  'ny.admin.refresh': 'Обновить',
  'ny.admin.generateMissing': 'Сгенерировать ответы ИИ',
  'ny.admin.generateMissingHint': 'ИИ напишет ответы за все письма без ответа. Если не успеть до 31 декабря, сервер сделает это сам.',
  'ny.admin.generated': 'Сгенерировано ответов: {n}',
  'ny.admin.empty': 'Писем пока нет.',
  'ny.admin.loading': 'Загружаем письма…',
  'ny.admin.loginRequired': 'Войди в Chald-аккаунт, чтобы видеть письма.',
  'ny.admin.noAccess': 'Эта вкладка доступна только администраторам.',
  'ny.admin.goFriends': 'Войти в Chald',
  'ny.admin.filter.all': 'Все',
  'ny.admin.filter.pending': 'Без ответа',
  'ny.admin.filter.answered': 'С ответом',
  'ny.admin.search': 'Поиск по имени или тексту',
  'ny.admin.noResults': 'Ничего не найдено.',
  'ny.admin.from': 'От: {name}',
  'ny.admin.behavior': 'Поведение: {value}',
  'ny.admin.created': 'Отправлено: {date}',
  'ny.admin.deliveredAt': 'Доставлено: {date}',
  'ny.admin.notDelivered': 'Ещё не доставлено',
  'ny.admin.replyPlaceholder': 'Ответ от Деда Мороза…',
  'ny.admin.save': 'Сохранить ответ',
  'ny.admin.saved': 'Ответ сохранён',
  'ny.admin.generate': 'Сгенерировать ИИ',
  'ny.admin.generatedOne': 'Ответ сгенерирован',
  'ny.admin.replySource.admin': 'Ответ администратора',
  'ny.admin.replySource.ai': 'Ответ ИИ',
  'ny.admin.counter': '{n} / {max}',
  'ny.admin.reply': 'Ответ',
  'ny.admin.noReply': 'Ответа пока нет',
  'ny.admin.author': 'Автор',
  'ny.admin.letter': 'Письмо',
  'ny.admin.errorNoReply': 'Напиши ответ перед сохранением.',
  'ny.admin.back': 'На главную',

  'ny.settings.title': 'Новогодняя тема',
  'ny.settings.hint': 'Снег, гирлянда и письмо Деду Морозу включаются сами с 1 декабря по 1 января.',
};

const EN: Dict = {
  'ny.tab.overview': 'Home',
  'ny.tab.letter': 'Letter to Santa',
  'ny.countdown': 'Until New Year: {n}',
  'ny.countdown.today': 'Happy New Year!',
  'ny.days.one': '{n} day',
  'ny.days.few': '{n} days',
  'ny.days.many': '{n} days',

  'ny.chaldi.title': 'Chaldi says hello!',
  'ny.chaldi.name': 'Chaldi',
  'ny.chaldi.hello': 'Hi, {name}! Happy almost-New-Year!',
  'ny.chaldi.helloAnon': 'Hi! Happy almost-New-Year!',
  'ny.chaldi.wish': 'May the game never crash next year, may your mods get along, and may every build start on the first try. The launcher has dressed up already: it is snowing and the lights are on.',
  'ny.chaldi.letter': 'You can also write a letter to Santa: open the “Letter to Santa” tab on the home page and tell him what you wish for.',
  'ny.chaldi.write': 'Write a letter',
  'ny.chaldi.later': 'Later',

  'ny.letter.title': 'Letter to Santa',
  'ny.letter.lead': 'Choose how to sign the letter and write what you dream of next year.',
  'ny.letter.from': 'Sign the letter as',
  'ny.letter.fromLauncher': 'Launcher nickname',
  'ny.letter.fromChald': 'Chald account',
  'ny.letter.fromCustom': 'Another name',
  'ny.letter.customPlaceholder': 'What should Santa call you?',
  'ny.letter.noName': 'No nickname set',
  'ny.letter.text': 'Your letter',
  'ny.letter.placeholder': 'Dear Santa, this year I would like…',
  'ny.letter.counter': '{n} / {max}',
  'ny.letter.send': 'Send the letter',
  'ny.letter.needName': 'Pick a signature or type your name.',
  'ny.letter.needText': 'Write at least a few words.',
  'ny.letter.sent': 'Letter sent! Santa will get it before New Year.',
  'ny.letter.thanks': 'Your letter is on its way',
  'ny.letter.thanksText': 'Thank you, {name}! Your letter has reached Santa’s residence in Veliky Ustyug.',
  'ny.letter.another': 'Write another one',
  'ny.letter.history': 'Sent letters',
  'ny.letter.localNote': 'Letters are stored on this computer.',
  'ny.letter.once': 'You can send Santa one letter per winter, so take your time.',
  'ny.letter.from.short': 'from {name}',
  'ny.letter.behavior': 'How did you behave this year?',
  'ny.behavior.angel': 'Like an angel',
  'ny.behavior.angel.hint': 'Not a single prank',
  'ny.behavior.good': 'Well',
  'ny.behavior.good.hint': 'Almost no pranks',
  'ny.behavior.mixed': 'Both ways',
  'ny.behavior.mixed.hint': 'Anything happened',
  'ny.behavior.naughty': 'A bit naughty',
  'ny.behavior.naughty.hint': 'But I will improve',
  'ny.letter.needBehavior': 'Tell Santa how you behaved.',
  'ny.letter.behavedAs': 'Behaviour: {value}',
  'ny.letter.replyNote': 'Santa’s reply will arrive on {date}.',
  'ny.letter.replyWhen': 'The reply will arrive on {date}.',
  'ny.letter.replySoon': 'Santa is writing the reply — it will appear very soon.',
  'ny.letter.replyTitle': 'Reply from Santa',
  'ny.letter.replyAi': 'The reply was generated by Chaldi.',
  'ny.reply.angel': 'Santa is pleased: you are surely on the very nice list.',
  'ny.reply.good': 'Santa nodded: a good year, a gift is coming.',
  'ny.reply.mixed': 'Santa smiled: anything happens, what matters is that you wrote.',
  'ny.reply.naughty': 'Santa values honesty. A gift is coming, but he will keep an eye on you.',
  'ny.send.pack': 'Folding the letter into an envelope…',
  'ny.send.seal': 'Sealing the envelope…',
  'ny.send.stamp': 'Sticking the stamp and postmark: Veliky Ustyug',
  'ny.send.fly': 'The letter is flying to Santa…',
  'ny.send.skip': 'Skip',
  'ny.post.city': 'VELIKY USTYUG',
  'ny.post.santa': 'SANTA',
  'ny.letter.dear': 'Dear Santa!',

  'ny.admin.nav': 'Letters to Santa',
  'ny.admin.title': 'Letters to Santa',
  'ny.admin.subtitle': 'A temporary New Year tab: answer players as Santa.',
  'ny.admin.delivery': 'Replies are revealed on {date}',
  'ny.admin.serverTime': 'Server time: {date}',
  'ny.admin.total': 'Letters',
  'ny.admin.answered': 'Answered',
  'ny.admin.pending': 'Pending',
  'ny.admin.delivered': 'Delivered',
  'ny.admin.refresh': 'Refresh',
  'ny.admin.generateMissing': 'Generate AI replies',
  'ny.admin.generateMissingHint': 'The AI will write replies for every unanswered letter. If you miss December 31, the server does it automatically.',
  'ny.admin.generated': 'Generated replies: {n}',
  'ny.admin.empty': 'No letters yet.',
  'ny.admin.loading': 'Loading letters…',
  'ny.admin.loginRequired': 'Sign in to your Chald account to see the letters.',
  'ny.admin.noAccess': 'This tab is available to administrators only.',
  'ny.admin.goFriends': 'Sign in to Chald',
  'ny.admin.filter.all': 'All',
  'ny.admin.filter.pending': 'Pending',
  'ny.admin.filter.answered': 'Answered',
  'ny.admin.search': 'Search by name or text',
  'ny.admin.noResults': 'Nothing found.',
  'ny.admin.from': 'From: {name}',
  'ny.admin.behavior': 'Behaviour: {value}',
  'ny.admin.created': 'Sent: {date}',
  'ny.admin.deliveredAt': 'Delivered: {date}',
  'ny.admin.notDelivered': 'Not delivered yet',
  'ny.admin.replyPlaceholder': 'Reply from Santa…',
  'ny.admin.save': 'Save reply',
  'ny.admin.saved': 'Reply saved',
  'ny.admin.generate': 'Generate with AI',
  'ny.admin.generatedOne': 'Reply generated',
  'ny.admin.replySource.admin': 'Written by an admin',
  'ny.admin.replySource.ai': 'Generated by AI',
  'ny.admin.counter': '{n} / {max}',
  'ny.admin.reply': 'Reply',
  'ny.admin.noReply': 'No reply yet',
  'ny.admin.author': 'Author',
  'ny.admin.letter': 'Letter',
  'ny.admin.errorNoReply': 'Write a reply before saving.',
  'ny.admin.back': 'Back to home',

  'ny.settings.title': 'New Year theme',
  'ny.settings.hint': 'Snow, lights and the letter to Santa turn on by themselves from December 1 to January 1.',
};

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] === undefined ? `{${k}}` : String(vars[k])));
}

export function nyTranslate(locale: Locale | string | undefined, key: string, vars?: Record<string, string | number>): string {
  const lang = (locale ?? DEFAULT_LOCALE) as string;
  // русский интерфейс получает русский текст, остальные языки — английский
  const dict = lang === 'ru' ? RU : EN;
  return interpolate(dict[key] ?? EN[key] ?? key, vars);
}

/** «1 день», «2 дня», «5 дней» (и английское «1 day / 2 days»). */
export function daysLabel(locale: string | undefined, n: number): string {
  if (locale !== 'ru') {
    return nyTranslate(locale, n === 1 ? 'ny.days.one' : 'ny.days.few', { n });
  }
  const mod10 = n % 10;
  const mod100 = n % 100;
  const form = mod10 === 1 && mod100 !== 11 ? 'one' : mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20) ? 'few' : 'many';
  return nyTranslate(locale, `ny.days.${form}`, { n });
}
