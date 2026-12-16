import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SantaAdminLetter, SantaAdminResult, SantaLetter } from '../../shared/types';
import { call, errMsg } from '../api';
import { Icon } from '../components/Icon';
import { Skeleton } from '../components/ui';
import { useI18n } from '../i18n';
import { useNyT } from '../newYear';
import { useStore } from '../store';

type Filter = 'all' | 'pending' | 'answered';

const BEHAVIORS = ['angel', 'good', 'mixed', 'naughty'] as const;

function stamp(ts: number | null | undefined, tag: string, opts?: Intl.DateTimeFormatOptions): string {
  if (!ts) return '—';
  try {
    return new Date(ts * 1000).toLocaleString(tag, opts ?? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

/**
 * Temporary New Year page: the administrator answers the letters as Ded Moroz.
 * Replies are stored on the Chald server and are revealed to players on December 31.
 */
export function SantaAdminPage() {
  const nyT = useNyT();
  const { localeTag } = useI18n();
  const toast = useStore((s) => s.toast);
  const go = useStore((s) => s.go);

  const [data, setData] = useState<SantaAdminResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState<number | 'all' | null>(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const has = await call('friends:hasSession');
      setHasSession(has);
      if (!has) return;
      const config = await call('santa:config');
      if (!config.isAdmin) {
        setForbidden(true);
        return;
      }
      setForbidden(false);
      const result = await call('santa:admin:letters', {});
      setData(result);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const letters = useMemo(() => {
    const list = data?.letters ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((letter) => {
      if (filter === 'pending' && letter.answered) return false;
      if (filter === 'answered' && !letter.answered) return false;
      if (!q) return true;
      return `${letter.name} ${letter.userName ?? ''} ${letter.userMcName ?? ''} ${letter.userChaldId ?? ''} ${letter.text}`
        .toLowerCase()
        .includes(q);
    });
  }, [data, filter, query]);

  const clearDraft = (id: number) => {
    setDrafts((state) => {
      if (!(id in state)) return state;
      const next = { ...state };
      delete next[id];
      return next;
    });
  };

  const save = async (letter: SantaLetter) => {
    const reply = (drafts[letter.id] ?? letter.reply).trim();
    if (!reply) {
      setError(nyT('ny.admin.errorNoReply'));
      return;
    }
    setBusy(letter.id);
    setError(null);
    try {
      await call('santa:admin:reply', { id: letter.id, reply });
      clearDraft(letter.id);
      toast('ok', nyT('ny.admin.saved'));
      await load(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const generate = async (letter: SantaLetter) => {
    setBusy(letter.id);
    setError(null);
    try {
      await call('santa:admin:generate', { id: letter.id });
      clearDraft(letter.id);
      toast('ok', nyT('ny.admin.generatedOne'));
      await load(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const generateMissing = async () => {
    setBusy('all');
    setError(null);
    try {
      const result = await call('santa:admin:generateMissing', {});
      toast('ok', nyT('ny.admin.generated', { n: result.generated }));
      await load(true);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const delivery = data
    ? stamp(data.deliveryAt, localeTag, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
    : '—';

  const behavior = (value: string) => nyT(`ny.behavior.${BEHAVIORS.includes(value as typeof BEHAVIORS[number]) ? value : 'mixed'}`);
  const author = (letter: SantaAdminLetter) => letter.userName || letter.userMcName || letter.userChaldId || '—';

  return (
    <div className="page page--ny-admin">
      <header className="page-head">
        <div>
          <h1>{nyT('ny.admin.title')}</h1>
          <p className="muted">{nyT('ny.admin.subtitle')}</p>
        </div>
        <div className="ny-admin-actions">
          <button className="btn btn--primary" type="button" disabled={!data || busy !== null || (data?.stats.pending ?? 0) === 0} onClick={() => void generateMissing()}>
            <Icon name="bolt" size={16} /> {busy === 'all' ? nyT('ny.admin.loading') : nyT('ny.admin.generateMissing')}
          </button>
          <button className="btn" type="button" disabled={loading || busy !== null} onClick={() => void load()}>
            <Icon name="refresh" size={16} /> {nyT('ny.admin.refresh')}
          </button>
        </div>
      </header>

      {loading ? <Skeleton rows={6} /> : hasSession === false ? (
        <div className="ny-admin-empty">
          <p>{nyT('ny.admin.loginRequired')}</p>
          <button className="btn btn--primary" type="button" onClick={() => go('friends')}>{nyT('ny.admin.goFriends')}</button>
        </div>
      ) : forbidden ? (
        <div className="ny-admin-empty">
          <p>{nyT('ny.admin.noAccess')}</p>
          <button className="btn" type="button" onClick={() => go('home')}>{nyT('ny.admin.back')}</button>
        </div>
      ) : (
        <>
          {data && (
            <>
              <div className="ny-admin-stats">
                <div className="ny-admin-stat"><strong>{data.stats.total}</strong><span>{nyT('ny.admin.total')}</span></div>
                <div className="ny-admin-stat"><strong>{data.stats.answered}</strong><span>{nyT('ny.admin.answered')}</span></div>
                <div className="ny-admin-stat ny-admin-stat--warn"><strong>{data.stats.pending}</strong><span>{nyT('ny.admin.pending')}</span></div>
                <div className="ny-admin-stat"><strong>{data.stats.delivered}</strong><span>{nyT('ny.admin.delivered')}</span></div>
              </div>
              <p className="ny-admin-meta">
                <Icon name="clock" size={15} /> {nyT('ny.admin.delivery', { date: delivery })}
                <span>· {nyT('ny.admin.serverTime', { date: stamp(data.serverTime, localeTag) })}</span>
              </p>
            </>
          )}

          <p className="ny-admin-hint">{nyT('ny.admin.generateMissingHint')}</p>

          <div className="ny-admin-toolbar">
            <div className="tabs ny-admin-tabs" role="tablist">
              {(['all', 'pending', 'answered'] as Filter[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={filter === value}
                  className={`tab${filter === value ? ' is-on' : ''}`}
                  onClick={() => setFilter(value)}
                >
                  {nyT(`ny.admin.filter.${value}`)}
                </button>
              ))}
            </div>
            <label className="ny-admin-search">
              <Icon name="search" size={16} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={nyT('ny.admin.search')} />
            </label>
          </div>

          {error && <div className="field__error" role="alert">{error}</div>}

          {letters.length === 0 ? (
            <div className="ny-admin-empty">{nyT(data && data.letters.length > 0 ? 'ny.admin.noResults' : 'ny.admin.empty')}</div>
          ) : (
            <div className="ny-admin-list">
              {letters.map((letter) => {
                const draft = drafts[letter.id] ?? letter.reply;
                const busyLetter = busy === letter.id;
                return (
                  <article key={letter.id} className="ny-admin-letter">
                    <header className="ny-admin-letter__head">
                      <div className="ny-admin-letter__who">
                        <strong>{letter.name}</strong>
                        <span>{nyT('ny.admin.from', { name: author(letter) })}</span>
                      </div>
                      <div className="ny-admin-letter__chips">
                        <span className="ny-admin-chip">{behavior(letter.behavior)}</span>
                        <span className={`ny-admin-chip${letter.answered ? ' is-ok' : ' is-warn'}`}>
                          {letter.answered ? nyT('ny.admin.answered') : nyT('ny.admin.pending')}
                        </span>
                        <span className={`ny-admin-chip${letter.delivered ? ' is-ok' : ''}`}>
                          {letter.delivered ? nyT('ny.admin.delivered') : nyT('ny.admin.notDelivered')}
                        </span>
                      </div>
                    </header>

                    <p className="ny-admin-letter__meta">
                      {nyT('ny.admin.created', { date: stamp(letter.createdAt, localeTag) })}
                      {letter.deliveredAt ? ` · ${nyT('ny.admin.deliveredAt', { date: stamp(letter.deliveredAt, localeTag) })}` : ''}
                    </p>

                    <blockquote className="ny-admin-letter__text">{letter.text}</blockquote>

                    {letter.answered && letter.reply && (
                      <div className="ny-admin-letter__existing">
                        <span className="ny-admin-letter__label">
                          {nyT('ny.admin.reply')}
                          {letter.replySource === 'admin' || letter.replySource === 'ai'
                            ? ` · ${nyT(`ny.admin.replySource.${letter.replySource}`)}`
                            : ''}
                        </span>
                        <p>{letter.reply}</p>
                      </div>
                    )}

                    <label className="ny-admin-letter__field">
                      <span className="ny-admin-letter__label">{nyT('ny.admin.reply')}</span>
                      <textarea
                        value={draft}
                        maxLength={2000}
                        placeholder={nyT('ny.admin.replyPlaceholder')}
                        onChange={(e) => setDrafts((state) => ({ ...state, [letter.id]: e.target.value }))}
                      />
                      <span className="ny-admin-letter__count">{nyT('ny.admin.counter', { n: draft.length, max: 2000 })}</span>
                    </label>

                    <div className="ny-admin-letter__actions">
                      <button
                        className="btn btn--primary"
                        type="button"
                        disabled={busy !== null || !draft.trim()}
                        onClick={() => void save(letter)}
                      >
                        <Icon name="check" size={16} /> {busyLetter ? nyT('ny.admin.loading') : nyT('ny.admin.save')}
                      </button>
                      <button
                        className="btn"
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void generate(letter)}
                      >
                        <Icon name="bolt" size={16} /> {nyT('ny.admin.generate')}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
