import { useCallback, useEffect, useState } from 'react';
import type { SantaBehavior, SantaConfig } from '../../shared/types';
import { call, errMsg } from '../api';
import { Icon } from '../components/Icon';
import { Select } from '../components/ui';
import { useI18n } from '../i18n';

const BEHAVIORS: SantaBehavior[] = ['angel', 'good', 'mixed', 'naughty'];

function dateLabel(ts: number): string {
  try {
    return new Date(ts * 1000).toLocaleDateString([], { day: 'numeric', month: 'long' });
  } catch {
    return '';
  }
}

/**
 * "Letter to Ded Moroz" card for the Support page (same Chald server, same session).
 * Shown while letters are accepted, or when this year's letter already exists.
 * An older server without /santa/* simply hides the card.
 */
export function SantaLetter() {
  const { t } = useI18n();
  const [cfg, setCfg] = useState<SantaConfig | null>(null);
  const [name, setName] = useState('');
  const [behavior, setBehavior] = useState<SantaBehavior>('good');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setCfg(await call('santa:config'));
    } catch {
      setCfg(null);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const send = async () => {
    if (busy) return;
    if (!name.trim() || !text.trim()) {
      setError(t('santa.fillAll'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await call('santa:send', { name: name.trim(), behavior, text: text.trim() });
      setText('');
      await load();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (!cfg || (!cfg.active && !cfg.letter)) return null;
  const letter = cfg.letter;
  const date = dateLabel(cfg.deliveryAt);

  return (
    <section className="sup-card" style={{ marginBottom: 'var(--s-4)' }}>
      <div className="sup-head">
        <h2><Icon name="heart" size={16} /> {t('santa.title')}</h2>
      </div>

      {letter ? (
        <div className="sup-form">
          <p className="small" style={{ margin: 0 }}>{letter.name} · {t(`santa.behavior.${letter.behavior}`)}</p>
          <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{letter.text}</p>
          {letter.delivered && letter.reply ? (
            <>
              <h2 style={{ marginTop: 'var(--s-3)' }}>{t('santa.reply')}</h2>
              <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{letter.reply}</p>
            </>
          ) : (
            <p className="sup-hint">{t('santa.waiting', { date })}</p>
          )}
        </div>
      ) : (
        <div className="sup-form">
          <p className="sup-hint" style={{ margin: 0 }}>{t('santa.subtitle', { date })}</p>
          <label>
            {t('santa.name')}
            <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder={t('santa.nameHint')} />
          </label>
          <label>
            {t('santa.behavior')}
            <Select value={behavior} onChange={(e) => setBehavior(e.target.value as SantaBehavior)}>
              {BEHAVIORS.map((b) => <option key={b} value={b}>{t(`santa.behavior.${b}`)}</option>)}
            </Select>
          </label>
          <label>
            {t('santa.text')}
            <textarea value={text} maxLength={1200} rows={5} onChange={(e) => setText(e.target.value)} placeholder={t('santa.textHint')} />
          </label>
          {error && <p className="sup-error" role="alert">{error}</p>}
          <div className="sup-actions">
            <button className="btn btn--primary" type="button" disabled={busy} onClick={() => void send()}>
              <Icon name="send" size={16} /> {t('santa.send')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
