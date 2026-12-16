import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { call } from '../api';
import { useI18n } from '../i18n';
import {
  BEHAVIORS, MAX_LETTER_CHARS, MAX_NAME_CHARS, applyServerLetter, daysLabel, daysToNewYear, isSantaDeliveryDue,
  lastSignature, loadLetters, markGreeted, nyTranslate, santaDeliveryAt, seasonYear, sendLetter, useNewYear, useNyT, useNyStore,
  wasGreeted, type Behavior, type NyLetter,
} from '../newYear';
import { useStore } from '../store';
import { Icon } from './Icon';
import { LogoMark } from './Logo';
import { Modal, Switch } from './ui';

/* ---------- снег ---------- */

interface Flake { x: number; y: number; r: number; vy: number; sway: number; phase: number; speed: number }

function SnowCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  const animations = useStore((s) => s.settings?.animations ?? true);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return undefined;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const still = reduced.matches || !animations;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let flakes: Flake[] = [];
    let raf = 0;
    let last = 0;
    let time = 0;

    const make = (spawnAbove: boolean): Flake => {
      const r = 0.8 + Math.random() ** 2 * 2.6;
      return {
        x: Math.random() * w,
        y: spawnAbove ? -r * 2 - Math.random() * 40 : Math.random() * h,
        r,
        vy: 22 + r * 14 + Math.random() * 14,
        sway: 6 + Math.random() * 16,
        phase: Math.random() * Math.PI * 2,
        speed: 0.4 + Math.random() * 0.9,
      };
    };

    const resize = () => {
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Fewer, larger-spaced flakes look the same but cost less to clear and redraw every frame.
      const target = Math.max(40, Math.min(90, Math.round((w * h) / 26000)));
      while (flakes.length < target) flakes.push(make(false));
      if (flakes.length > target) flakes.length = target;
    };

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      for (const f of flakes) {
        const x = f.x + Math.sin(time * f.speed + f.phase) * f.sway;
        ctx.globalAlpha = 0.35 + Math.min(0.55, f.r * 0.2);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      // The snow is decoration: 30 fps instead of 60 halves the painting without looking different.
      if (now - last < 1000 / 30) return;
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      time += dt;
      const wind = Math.sin(time / 5) * 10;
      for (const f of flakes) {
        f.y += f.vy * dt;
        f.x += wind * dt * (0.4 + f.r * 0.3);
        if (f.y - f.r > h) Object.assign(f, make(true));
        if (f.x < -30) f.x = w + 30;
        else if (f.x > w + 30) f.x = -30;
      }
      draw();
    };

    const start = () => {
      if (still || raf || document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVisibility = () => (document.hidden ? stop() : start());

    resize();
    draw();
    start();
    window.addEventListener('resize', resize);
    window.addEventListener('blur', stop);
    window.addEventListener('focus', start);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('blur', stop);
      window.removeEventListener('focus', start);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [animations]);

  return <canvas ref={ref} className="ny-snow" aria-hidden="true" />;
}

/* ---------- гирлянда ---------- */

const BULB_COLORS = ['#ff4d5e', '#ffd166', '#5fe3a1', '#6ec6ff', '#ff8fd1'];
const BULB_COUNT = 56;

function Garland() {
  const animations = useStore((s) => s.settings?.animations ?? true);
  const bulbs = useMemo(
    () => Array.from({ length: BULB_COUNT }, (_, i) => ({
      color: BULB_COLORS[(i * 2) % BULB_COLORS.length]!,
      delay: `${((i * 0.37) % 2.4).toFixed(2)}s`,
    })),
    [],
  );
  return (
    <div className={`ny-garland${animations ? '' : ' is-still'}`} aria-hidden="true">
      {bulbs.map((b, i) => (
        <span key={i} className="ny-bulb" style={{ '--c': b.color, '--d': b.delay } as CSSProperties} />
      ))}
    </div>
  );
}

/** Снег и гирлянда поверх интерфейса; вне сезона не рендерится. */
export function NewYearLayer() {
  const active = useNewYear();
  if (!active) return null;
  return (
    <>
      <Garland />
      <SnowCanvas />
    </>
  );
}

/* ---------- шапка Деда Мороза ---------- */

export function SantaHat({ className = '' }: { className?: string }) {
  return (
    <svg className={`ny-hat ${className}`} viewBox="0 0 48 40" aria-hidden="true">
      <path d="M5 30C6 14 17 4 31 5c4 .3 7 3 7 6.5-3-1-5.5.5-5.5 3.5 0 6 4 11 9.5 15z" fill="#e5384a" />
      <path d="M8 27C10 17 18 9 29 7.5 20 12 14 19 12 27z" fill="#ff6b78" opacity=".5" />
      <rect x="2" y="27.5" width="44" height="9" rx="4.5" fill="#fff" />
      <circle cx="39.5" cy="11" r="5" fill="#fff" />
    </svg>
  );
}

/** Логотип в заголовке окна: в сезон на нём красуется шапка. */
export function BrandMark({ size = 44 }: { size?: number }) {
  const active = useNewYear();
  return (
    <span className="ny-logo">
      <LogoMark size={size} />
      {active && <SantaHat />}
    </span>
  );
}

/* ---------- приветствие Чалди ---------- */

function useDisplayName(): string {
  const auth = useStore((s) => s.auth);
  return auth?.loggedIn && auth.name ? auth.name : '';
}

export function ChaldiGreeting() {
  const active = useNewYear();
  const ready = useStore((s) => s.ready);
  const go = useStore((s) => s.go);
  const nyT = useNyT();
  const name = useDisplayName();
  const [open, setOpen] = useState(false);

  // небольшая пауза, чтобы окно успело прорисоваться и не конкурировало с другими диалогами при запуске
  useEffect(() => {
    if (!active || !ready || wasGreeted()) return undefined;
    const timer = window.setTimeout(() => setOpen(true), 1200);
    return () => window.clearTimeout(timer);
  }, [active, ready]);

  if (!open || !active) return null;

  const close = () => {
    markGreeted();
    setOpen(false);
  };
  const writeLetter = () => {
    close();
    useNyStore.getState().setHomeTab('letter');
    go('home');
  };

  return (
    <Modal
      title={nyT('ny.chaldi.title')}
      onClose={close}
      className="ny-greeting"
      footer={(
        <>
          <button type="button" className="btn" onClick={close}>{nyT('ny.chaldi.later')}</button>
          <button type="button" className="btn btn--primary" onClick={writeLetter}>
            <Icon name="mail" size={16} /> {nyT('ny.chaldi.write')}
          </button>
        </>
      )}
    >
      <div className="ny-chaldi">
        <div className="ny-chaldi__avatar">
          <span className="ny-logo ny-logo--big"><LogoMark size={64} /><SantaHat /></span>
          <strong>{nyT('ny.chaldi.name')}</strong>
        </div>
        <div className="ny-chaldi__bubble">
          <p className="ny-chaldi__hello">{name ? nyT('ny.chaldi.hello', { name }) : nyT('ny.chaldi.helloAnon')}</p>
          <p>{nyT('ny.chaldi.wish')}</p>
          <p>{nyT('ny.chaldi.letter')}</p>
        </div>
      </div>
    </Modal>
  );
}

/* ---------- анимация отправки: конверт, марка, штемпель «Великий Устюг» ---------- */

const SEND_MS = 5600;

function SendAnimation({ name, onDone }: { name: string; onDone: () => void }) {
  const nyT = useNyT();
  const [step, setStep] = useState(0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const timers = [
      window.setTimeout(() => setStep(1), 1700),
      window.setTimeout(() => setStep(2), 2700),
      window.setTimeout(() => setStep(3), 4500),
      window.setTimeout(() => doneRef.current(), SEND_MS),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, []);

  const captions = ['ny.send.pack', 'ny.send.seal', 'ny.send.stamp', 'ny.send.fly'];
  const now = new Date();
  const date = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}`;

  return (
    <section className="pcard pcard--wide ny-send">
      <div className="ny-send__stage" aria-hidden="true">
        <div className="ny-env">
          <div className="ny-env__back" />
          <div className="ny-flap" />
          <div className="ny-paper">
            <b>{nyT('ny.letter.dear')}</b>
            <i /><i /><i /><i />
            <em>{name}</em>
          </div>
          <div className="ny-front" />
          <div className="ny-rim" />
          <div className="ny-stamp">
            <svg viewBox="0 0 30 38" width="100%" height="100%">
              <rect width="30" height="38" fill="#2f9e63" />
              <path d="M15 5l6 8h-3.500l5 7h-4.500l5 7H8l5-7H8.500l5-7H10z" fill="#e9fff2" />
              <rect x="13" y="27" width="4" height="5" fill="#7a4a24" />
              <text x="15" y="36" textAnchor="middle" fontSize="5" fill="#fff" fontWeight="700">{nyT('ny.post.santa')}</text>
            </svg>
          </div>
          <svg className="ny-post" viewBox="0 0 190 92" width="190" height="92">
            <defs>
              <path id="ny-arc-top" d="M16 46a30 30 0 0 1 60 0" />
              <path id="ny-arc-bottom" d="M10 46a36 36 0 0 0 72 0" />
            </defs>
            <g fill="none" stroke="currentColor" strokeWidth="2.200">
              <circle cx="46" cy="46" r="40" />
              <circle cx="46" cy="46" r="23" strokeWidth="1.500" />
              <path d="M94 28q8-6 16 0t16 0t16 0t16 0M94 42q8-6 16 0t16 0t16 0t16 0M94 56q8-6 16 0t16 0t16 0t16 0M94 70q8-6 16 0t16 0t16 0t16 0" strokeWidth="1.800" />
            </g>
            <g fill="currentColor" fontSize="8.500" fontWeight="700" textAnchor="middle" fontFamily="sans-serif">
              <text><textPath href="#ny-arc-top" startOffset="50%">{nyT('ny.post.city')}</textPath></text>
              <text><textPath href="#ny-arc-bottom" startOffset="50%">162390</textPath></text>
              <text x="46" y="44" fontSize="9">{date}</text>
              <text x="46" y="55" fontSize="8">{now.getFullYear()}</text>
            </g>
          </svg>
        </div>
      </div>
      <p className="ny-send__caption" role="status" aria-live="polite">{nyT(captions[step]!)}</p>
      <button type="button" className="btn btn--sm" onClick={() => doneRef.current()}>{nyT('ny.send.skip')}</button>
    </section>
  );
}

/* ---------- вкладка «Письмо Деду Морозу» ---------- */

type Sign = 'launcher' | 'chald' | 'custom';
type Phase = 'write' | 'sending' | 'done';

function formatLetterDate(at: number, tag: string): string {
  try {
    return new Date(at).toLocaleString(tag, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(at).toLocaleString();
  }
}

export function NewYearLetter() {
  const nyT = useNyT();
  const { localeTag } = useI18n();
  const auth = useStore((s) => s.auth);
  const toast = useStore((s) => s.toast);
  const animations = useStore((s) => s.settings?.animations ?? true);
  const launcherName = auth?.loggedIn && auth.name ? auth.name : '';

  const [chaldName, setChaldName] = useState('');
  const [sign, setSign] = useState<Sign>(launcherName ? 'launcher' : 'custom');
  const [custom, setCustom] = useState(() => lastSignature());
  const [behavior, setBehavior] = useState<Behavior | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [letters, setLetters] = useState<NyLetter[]>(() => loadLetters());
  // письмо Деду Морозу одно за сезон: если оно уже отправлено, форма не показывается
  const mine = letters.find((l) => l.year === seasonYear());
  const [phase, setPhase] = useState<Phase>(mine ? 'done' : 'write');

  // «31 декабря» в языке интерфейса: ответ Деда Мороза приходит в этот день.
  const replyDate = useMemo(() => {
    try {
      return new Date(santaDeliveryAt()).toLocaleDateString(localeTag, { day: 'numeric', month: 'long' });
    } catch {
      return '31.12';
    }
  }, [localeTag]);

  // Chald-аккаунт доступен, только если в нём выполнен вход
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (!(await call('friends:hasSession'))) return;
        const me = await call('friends:me');
        if (alive) setChaldName((me.displayName || me.chaldId || '').trim());
      } catch { /* нет сессии или сервер недоступен: остаются другие варианты подписи */ }
    })();
    return () => { alive = false; };
  }, []);

  // Сервер хранит письмо и ответ Деда Мороза. Локальная копия остаётся запасным вариантом,
  // если Chald-аккаунта нет или сервер недоступен.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (!(await call('friends:hasSession'))) return;
        const config = await call('santa:config');
        if (!alive) return;
        if (config?.letter) {
          setLetters(applyServerLetter(config.letter));
          return;
        }
        // Письмо, написанное без Chald-аккаунта, стоит дослать на сервер, чтобы админ его увидел.
        const local = loadLetters().find((l) => l.year === seasonYear());
        if (!local || local.serverId) return;
        try {
          const sent = await call('santa:send', {
            name: local.name,
            behavior: local.behavior ?? 'mixed',
            text: local.text,
          });
          if (alive) setLetters(applyServerLetter(sent.letter));
        } catch { /* сервер уже принял письмо или недоступен */ }
      } catch { /* офлайн: показываем то, что сохранено на этом компьютере */ }
    })();
    return () => { alive = false; };
  }, []);

  // Письмо могло прийти с сервера уже после открытия вкладки (например, отправлено с другого ПК).
  useEffect(() => {
    if (mine && phase === 'write') setPhase('done');
  }, [mine, phase]);

  // ник мог появиться уже после открытия вкладки (вход в аккаунт)
  useEffect(() => {
    if (sign === 'custom' && !custom && launcherName) setSign('launcher');
  }, [launcherName]); // eslint-disable-line react-hooks/exhaustive-deps

  const signedName = sign === 'launcher' ? launcherName : sign === 'chald' ? chaldName : custom.trim();

  const finish = useCallback(() => {
    setPhase((p) => {
      if (p === 'sending') toast('ok', nyT('ny.letter.sent'));
      return p === 'sending' ? 'done' : p;
    });
  }, [toast, nyT]);

  const submit = () => {
    if (mine) return;
    if (!signedName) return setError(nyT('ny.letter.needName'));
    if (!behavior) return setError(nyT('ny.letter.needBehavior'));
    if (!text.trim()) return setError(nyT('ny.letter.needText'));
    setError('');
    const payload = {
      name: signedName.trim().slice(0, MAX_NAME_CHARS),
      behavior,
      text: text.trim().slice(0, MAX_LETTER_CHARS),
    };
    setLetters(sendLetter(signedName, text, behavior));
    setText('');
    setBehavior(null);

    // Дублируем письмо на сервер, чтобы администратор увидел его и успел ответить к 31 декабря.
    void (async () => {
      try {
        if (!(await call('friends:hasSession'))) return;
        const sent = await call('santa:send', payload);
        setLetters(applyServerLetter(sent.letter));
      } catch {
        // Сервер мог уже принять письмо (409) или быть недоступен: подтягиваем актуальную копию.
        try {
          const config = await call('santa:config');
          if (config?.letter) setLetters(applyServerLetter(config.letter));
        } catch { /* остаёмся с локальной копией */ }
      }
    })();

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!animations || reduced) {
      setPhase('done');
      toast('ok', nyT('ny.letter.sent'));
    } else {
      setPhase('sending');
    }
  };

  const options: { id: Sign; label: string; value: string; disabled: boolean }[] = [
    { id: 'launcher', label: nyT('ny.letter.fromLauncher'), value: launcherName || nyT('ny.letter.noName'), disabled: !launcherName },
    ...(chaldName ? [{ id: 'chald' as const, label: nyT('ny.letter.fromChald'), value: chaldName, disabled: false }] : []),
    { id: 'custom', label: nyT('ny.letter.fromCustom'), value: '', disabled: false },
  ];

  return (
    <div className="ny-letter">
      {phase === 'sending' && mine && <SendAnimation name={mine.name} onDone={finish} />}

      {phase === 'done' && mine && (
        <section className="pcard ny-letter__done">
          <div className="ny-letter__stamp"><Icon name="mail" size={34} /></div>
          <h3>{nyT('ny.letter.thanks')}</h3>
          <p className="muted">{nyT('ny.letter.thanksText', { name: mine.name })}</p>
          {mine.reply ? (
            <div className="ny-letter__reply">
              <span className="ny-letter__reply-head">
                <Icon name="mail" size={16} /> {nyT('ny.letter.replyTitle')}
              </span>
              <p className="ny-letter__reply-text">{mine.reply}</p>
              {mine.replySource === 'ai' && <small className="faint">{nyT('ny.letter.replyAi')}</small>}
            </div>
          ) : (
            <p className="ny-letter__wait">
              <Icon name="clock" size={16} />
              {isSantaDeliveryDue() ? nyT('ny.letter.replySoon') : nyT('ny.letter.replyWhen', { date: replyDate })}
            </p>
          )}
          <blockquote className="ny-letter__sent">
            <small className="faint">
              {nyT('ny.letter.from.short', { name: mine.name })} · {formatLetterDate(mine.at, localeTag)}
              {mine.behavior ? ` · ${nyT('ny.letter.behavedAs', { value: nyT(`ny.behavior.${mine.behavior}`) })}` : ''}
            </small>
            <p>{mine.text}</p>
          </blockquote>
        </section>
      )}

      {phase === 'write' && (
        <section className="pcard ny-letter__form">
          <p className="muted">{nyT('ny.letter.lead')}</p>
          <p className="ny-letter__note">
            <Icon name="clock" size={15} /> {nyT('ny.letter.replyNote', { date: replyDate })}
          </p>

          <div className="ny-letter__grid">
            <div className="ny-letter__side">
              <div className="field">
                <span className="field__label" id="ny-sign-label">{nyT('ny.letter.from')}</span>
                <div className="ny-sign" role="radiogroup" aria-labelledby="ny-sign-label">
                  {options.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={sign === o.id}
                      disabled={o.disabled}
                      className={`ny-sign__opt${sign === o.id ? ' is-on' : ''}`}
                      onClick={() => { setSign(o.id); setError(''); }}
                    >
                      <small>{o.label}</small>
                      {o.id !== 'custom' && <strong>{o.value}</strong>}
                    </button>
                  ))}
                </div>
                {sign === 'custom' && (
                  <input
                    className="input"
                    value={custom}
                    maxLength={MAX_NAME_CHARS}
                    placeholder={nyT('ny.letter.customPlaceholder')}
                    aria-label={nyT('ny.letter.fromCustom')}
                    onChange={(e) => { setCustom(e.target.value); setError(''); }}
                  />
                )}
              </div>

              <div className="field">
                <span className="field__label" id="ny-behavior-label">{nyT('ny.letter.behavior')}</span>
                <div className="ny-sign" role="radiogroup" aria-labelledby="ny-behavior-label">
                  {BEHAVIORS.map((b) => (
                    <button
                      key={b}
                      type="button"
                      role="radio"
                      aria-checked={behavior === b}
                      className={`ny-sign__opt${behavior === b ? ' is-on' : ''}`}
                      onClick={() => { setBehavior(b); setError(''); }}
                    >
                      <strong>{nyT(`ny.behavior.${b}`)}</strong>
                      <small>{nyT(`ny.behavior.${b}.hint`)}</small>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <label className="field ny-letter__main">
              <span className="field__label">{nyT('ny.letter.text')}</span>
              <textarea
                className="input ny-letter__text"
                value={text}
                maxLength={MAX_LETTER_CHARS}
                placeholder={nyT('ny.letter.placeholder')}
                onChange={(e) => { setText(e.target.value); setError(''); }}
              />
              <span className="field__hint ny-letter__count">{nyT('ny.letter.counter', { n: text.length, max: MAX_LETTER_CHARS })}</span>
            </label>
          </div>

          {error && <div className="field__error" role="alert">{error}</div>}
          <div className="row row--between row--wrap">
            <span className="faint">{nyT('ny.letter.once')}</span>
            <button type="button" className="btn btn--primary" onClick={submit}>
              <Icon name="send" size={16} /> {nyT('ny.letter.send')}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------- вкладки главной и обратный отсчёт ---------- */

export function NewYearTabs() {
  const nyT = useNyT();
  const tab = useNyStore((s) => s.homeTab);
  const setTab = useNyStore((s) => s.setHomeTab);
  return (
    <div className="tabs ny-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'overview'} className={`tab${tab === 'overview' ? ' is-on' : ''}`} onClick={() => setTab('overview')}>
        <Icon name="home" size={16} /> {nyT('ny.tab.overview')}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'letter'} className={`tab${tab === 'letter' ? ' is-on' : ''}`} onClick={() => setTab('letter')}>
        <Icon name="mail" size={16} /> {nyT('ny.tab.letter')}
      </button>
    </div>
  );
}

export function NewYearCountdown() {
  const { language } = useI18n();
  const days = daysToNewYear();
  const label = days === 0
    ? nyTranslate(language, 'ny.countdown.today')
    : nyTranslate(language, 'ny.countdown', { n: daysLabel(language, days) });
  return <span className="badge ny-countdown">{label}</span>;
}

/** Переключатель в настройках: тему можно отключить совсем. */
export function NewYearSetting() {
  const nyT = useNyT();
  const enabled = useNyStore((s) => s.enabled);
  const setEnabled = useNyStore((s) => s.setEnabled);
  return (
    <div className="field">
      <div className="row row--between">
        <span>{nyT('ny.settings.title')}</span>
        <Switch checked={enabled} label={nyT('ny.settings.title')} onChange={setEnabled} />
      </div>
      <span className="field__hint">{nyT('ny.settings.hint')}</span>
    </div>
  );
}
