import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupportTicket, SupportTicketDetail } from '../../shared/types';
import { call, errMsg } from '../api';
import { Icon } from '../components/Icon';
import { Markdown } from '../components/Markdown';
import { ConfirmModal, Select, Skeleton } from '../components/ui';
import { useI18n } from '../i18n';
import { useStore } from '../store';
import { SantaLetter } from './SantaLetter';

type View = 'list' | 'new' | 'chat';
type Priority = 'low' | 'normal' | 'high' | 'urgent';

function time(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts * 1000).toLocaleString();
  } catch {
    return '—';
  }
}

function shortTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts * 1000).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

function ticketNo(t: { id: number; number?: string }): string {
  return t.number || `TK-${String(t.id).padStart(4, '0')}`;
}

function priorityLabel(p: string, t: (key: string) => string): string {
  return t(`support.priority.${p || 'normal'}`);
}

const SUPPORT_CSS = `
.page--support { max-width: 1180px; }
.sup-layout { display:block; }
.sup-card { border:1px solid var(--border); border-radius:var(--r-md); background:var(--panel); padding:var(--s-4); min-width:0; }
/* The launcher theme is dark: never leave native white form controls here. */
.page--support input, .page--support textarea, .page--support select {
  background:var(--bg-deep); border:1px solid var(--border); border-radius:var(--r-sm);
  color:var(--text); padding:9px 11px; outline:none; font:inherit;
}
.page--support input::placeholder, .page--support textarea::placeholder { color:var(--text-faint); }
.page--support input:focus, .page--support textarea:focus, .page--support select:focus { border-color:var(--accent); box-shadow:0 0 0 3px rgba(var(--cyan-rgb),.25); }
.sup-head { display:flex; justify-content:space-between; align-items:center; gap:var(--s-3); flex-wrap:wrap; margin-bottom:var(--s-3); }
.sup-head h2 { margin:0; font-size:1.05rem; }
.sup-list { display:flex; flex-direction:column; gap:8px; min-width:0; }
.sup-ticket {
  display:grid; grid-template-columns:minmax(0,1fr) auto; gap:var(--s-3); align-items:center;
  width:100%; min-width:0; padding:12px 14px; border-radius:var(--r-md); border:1px solid var(--border);
  background:var(--panel-2); color:var(--text); text-align:left; font:inherit; cursor:pointer;
  transition:border-color .15s,background .15s;
}
.sup-ticket:hover { border-color:var(--accent); background:var(--panel-hover); }
.sup-ticket__title { font-weight:650; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.sup-number {
  display:inline-flex; align-items:center; padding:2px 8px; margin-right:8px; border-radius:6px;
  font-family:var(--font-mono); font-size:.85rem; letter-spacing:.04em;
  color:var(--accent); border:1px solid var(--border-strong); background:rgba(var(--accent-rgb),.12);
}
.sup-ticket__preview { color:var(--text-dim); font-size:.85rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; margin-top:3px; }
.sup-chip { display:inline-flex; padding:3px 9px; border-radius:999px; font-size:.76rem; border:1px solid var(--border); color:var(--text-dim); white-space:nowrap; }
.sup-chip.open { color:var(--warn); border-color:color-mix(in srgb,var(--warn) 45%,transparent); }
.sup-chip.assigned { color:var(--accent); border-color:var(--border-strong); }
.sup-chip.answered { color:var(--ok); border-color:color-mix(in srgb,var(--ok) 45%,transparent); }
.sup-chip.closed { opacity:.7; }
.sup-chip.priority-low { color:var(--text-faint); }
.sup-chip.priority-normal { color:var(--cyan); border-color:color-mix(in srgb,var(--cyan) 40%,transparent); }
.sup-chip.priority-high { color:var(--warn); border-color:color-mix(in srgb,var(--warn) 45%,transparent); }
.sup-chip.priority-urgent { color:var(--danger); border-color:color-mix(in srgb,var(--danger) 55%,transparent); background:rgba(255,92,108,.1); }
.sup-form { display:flex; flex-direction:column; gap:var(--s-3); max-width:680px; }
.sup-form label { display:flex; flex-direction:column; gap:6px; font-size:.86rem; color:var(--text-dim); }
.sup-form textarea { min-height:150px; resize:vertical; }
.sup-actions { display:flex; gap:var(--s-2); flex-wrap:wrap; }
.sup-msgs { display:flex; flex-direction:column; gap:10px; max-height:52vh; overflow-y:auto; padding:4px 2px; min-width:0; }
.sup-msg { max-width:min(760px,94%); align-self:flex-start; padding:10px 12px; border:1px solid var(--border); border-radius:var(--r-md); background:var(--panel-2); min-width:0; }
.sup-msg.mine { align-self:flex-end; border-color:var(--border-strong); background:var(--panel-hover); }
.sup-msg.staff { border-color:color-mix(in srgb,var(--ok) 45%,transparent); }
.sup-msg__meta { display:flex; gap:var(--s-2); flex-wrap:wrap; font-size:.76rem; color:var(--text-dim); margin-bottom:5px; }
.sup-msg__body { word-break:break-word; }
.sup-msg__body .md p { margin:0 0 6px; }
.sup-msg__body .md p:last-child { margin-bottom:0; }
.sup-msg__body .md a { color:var(--accent); text-decoration:underline; }
.sup-msg__body .md ul, .sup-msg__body .md ol { margin:4px 0; padding-left:20px; }
.sup-msg__body .md li { margin:2px 0; }
.sup-msg__body .md blockquote { margin:4px 0; padding-left:10px; border-left:2px solid var(--accent); color:var(--text-dim); }
.sup-msg__body .md code { font-family:var(--font-mono); font-size:.9em; padding:1px 4px; border-radius:4px; background:var(--bg-deep); }
.sup-msg__body .md pre { margin:6px 0; padding:8px 10px; overflow-x:auto; border:1px solid var(--border); border-radius:var(--r-sm); background:var(--bg-deep); }
.sup-msg__body .md pre code { padding:0; background:none; }
.sup-msg__body .md-table { overflow-x:auto; }
.sup-msg__body .md-table table { border-collapse:collapse; margin:6px 0; font-size:.9em; }
.sup-msg__body .md-table th, .sup-msg__body .md-table td { padding:4px 8px; border:1px solid var(--border); }
.sup-compose { display:flex; gap:var(--s-2); align-items:flex-end; margin-top:var(--s-3); }
.sup-compose textarea { flex:1; min-width:0; resize:vertical; min-height:60px; }
.sup-hint { margin:5px 0 0; font-size:.76rem; color:var(--text-faint); }
.sup-empty { padding:var(--s-5); text-align:center; color:var(--text-dim); border:1px dashed var(--border); border-radius:var(--r-md); }
.sup-error { color:var(--danger); font-size:.86rem; margin:var(--s-2) 0; }
.sup-link { background:none; border:0; padding:0; color:var(--accent); text-decoration:underline; cursor:pointer; font:inherit; }
`;

export function SupportPage() {
  const { t } = useI18n();
  const go = useStore((s) => s.go);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [view, setView] = useState<View>('list');
  const [detail, setDetail] = useState<SupportTicketDetail | null>(null);
  const [subject, setSubject] = useState('');
  const [priority, setPriority] = useState<Priority>('normal');
  const [message, setMessage] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const activeId = useRef<number | null>(null);

  const loadTickets = useCallback(async () => {
    try {
      const r = await call('support:tickets');
      setTickets(r.tickets ?? []);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  const load = useCallback(async () => {
    setReady(false);
    setError(null);
    try {
      const has = await call('friends:hasSession');
      setHasSession(has);
      if (!has) return;
      const list = await call('support:tickets');
      setTickets(list.tickets ?? []);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openTicket = useCallback(async (ticketId: number, quiet = false) => {
    activeId.current = ticketId;
    if (!quiet) {
      setView('chat');
      setDetail(null);
      setError(null);
    }
    try {
      const d = await call('support:ticket', { ticketId });
      if (activeId.current === ticketId) setDetail(d);
    } catch (e) {
      setError(errMsg(e));
    }
  }, []);

  // Poll the open ticket so agent replies appear without reloading the page.
  useEffect(() => {
    if (!hasSession || view !== 'chat') return;
    const id = activeId.current;
    if (!id) return;
    const timer = setInterval(() => { void openTicket(id, true); void loadTickets(); }, 5000);
    return () => clearInterval(timer);
  }, [hasSession, view, openTicket, loadTickets]);

  const create = async () => {
    if (busy) return;
    if (subject.trim().length < 3 || !message.trim()) {
      setError(t('support.fillAll'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await call('support:create', { subject: subject.trim(), message: message.trim(), priority });
      setSubject('');
      setPriority('normal');
      setMessage('');
      await loadTickets();
      await openTicket(r.ticket.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const id = activeId.current;
    if (busy || !id || !reply.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await call('support:reply', { ticketId: id, body: reply.trim() });
      setReply('');
      await openTicket(id, true);
      await loadTickets();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    const id = activeId.current;
    if (!id) return;
    setBusy(true);
    try {
      await call('support:close', { ticketId: id });
      setConfirmClose(false);
      setView('list');
      await loadTickets();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page page--support">
      <style>{SUPPORT_CSS}</style>
      <header className="page-head">
        <div>
          <h1>{t('support.title')}</h1>
          <p className="muted">{t('support.subtitle')}</p>
        </div>
        <div className="sup-actions">
          <button className="btn btn--primary" type="button" disabled={!ready || !hasSession} onClick={() => { setView('new'); setError(null); }}>
            <Icon name="plus" size={16} /> {t('support.newTicket')}
          </button>
          <button className="btn" type="button" onClick={() => void load()} disabled={!ready}>
            <Icon name="refresh" size={16} /> {t('action.refresh')}
          </button>
          {!hasSession && ready && (
            <button className="btn btn--primary" type="button" onClick={() => go('friends')}>
              <Icon name="user" size={16} /> {t('support.goFriends')}
            </button>
          )}
        </div>
      </header>

      {!ready ? <Skeleton rows={6} /> : !hasSession ? (
        <div className="sup-card">
          <p>{t('support.loginRequired')}</p>
          <button className="btn btn--primary" type="button" onClick={() => go('friends')}>{t('support.goFriends')}</button>
        </div>
      ) : (
        <div className="sup-layout">
          <SantaLetter />
          <section className="sup-card">
            {view === 'list' && (
              <>
                <div className="sup-head">
                  <h2>{t('support.myTickets')}</h2>
                  <button className="btn btn--primary" type="button" onClick={() => { setView('new'); setError(null); }}>
                    <Icon name="plus" size={16} /> {t('support.newTicket')}
                  </button>
                </div>
                {tickets.length === 0 ? (
                  <div className="sup-empty">{t('support.empty')}</div>
                ) : (
                  <div className="sup-list">
                    {tickets.map((ticket) => (
                      <button key={ticket.id} className="sup-ticket" type="button" onClick={() => void openTicket(ticket.id)}>
                        <div style={{ minWidth: 0 }}>
                          <div className="sup-ticket__title"><span className="sup-number">{ticketNo(ticket)}</span>{ticket.subject}</div>
                          <div className="sup-ticket__preview">{ticket.lastMessage || ticket.userName}</div>
                        </div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          <span className={`sup-chip priority-${ticket.priority || 'normal'}`}>{priorityLabel(ticket.priority, t)}</span>
                          {ticket.unread > 0 && <span className="sup-chip open">{ticket.unread}</span>}
                          <span className={`sup-chip ${ticket.status}`}>{t(`support.status.${ticket.status}`)}</span>
                          <span className="small">{shortTime(ticket.updatedAt)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {view === 'new' && (
              <div className="sup-form">
                <div className="sup-head"><h2>{t('support.newTicket')}</h2></div>
                <label>
                  {t('support.subject')}
                  <input value={subject} maxLength={120} onChange={(e) => setSubject(e.target.value)} placeholder={t('support.subjectHint')} />
                </label>
                <label>
                  {t('support.priority')}
                  <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                    <option value="low">{t('support.priority.low')}</option>
                    <option value="normal">{t('support.priority.normal')}</option>
                    <option value="high">{t('support.priority.high')}</option>
                    <option value="urgent">{t('support.priority.urgent')}</option>
                  </Select>
                </label>
                <label>
                  {t('support.message')}
                  <textarea
                    value={message}
                    maxLength={4000}
                    onChange={(e) => setMessage(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void create(); } }}
                    placeholder={t('support.messageHint')}
                  />
                  <p className="sup-hint">{t('support.markdownHint')}</p>
                </label>
                {error && <p className="sup-error" role="alert">{error}</p>}
                <div className="sup-actions">
                  <button className="btn btn--primary" type="button" disabled={busy} onClick={() => void create()}>{t('support.send')}</button>
                  <button className="btn" type="button" onClick={() => { setView('list'); setError(null); }}>{t('action.cancel')}</button>
                </div>
              </div>
            )}

            {view === 'chat' && (
              <>
                <div className="sup-head">
                  <div style={{ minWidth: 0 }}>
                    <h2>{detail ? <><span className="sup-number">{ticketNo(detail.ticket)}</span>{detail.ticket.subject}</> : t('support.loading')}</h2>
                    {detail && (
                      <div className="small">
                        {t('support.created')}: {time(detail.ticket.createdAt)} · {t('support.agent')}: {detail.ticket.assignedAgentName || t('support.noAgent')}
                      </div>
                    )}
                  </div>
                  <div className="sup-actions">
                    {detail && <span className={`sup-chip priority-${detail.ticket.priority || 'normal'}`}>{priorityLabel(detail.ticket.priority, t)}</span>}
                    {detail && <span className={`sup-chip ${detail.ticket.status}`}>{t(`support.status.${detail.ticket.status}`)}</span>}
                    <button className="btn btn--danger" type="button" disabled={!detail || detail.ticket.status === 'closed' || busy} onClick={() => setConfirmClose(true)}>
                      {t('support.closeTicket')}
                    </button>
                    <button className="btn" type="button" onClick={() => { activeId.current = null; setView('list'); setDetail(null); setError(null); }}>
                      {t('support.back')}
                    </button>
                  </div>
                </div>
                {!detail ? <Skeleton rows={4} /> : (
                  <>
                    <div className="sup-msgs">
                      {detail.messages.length === 0 ? <div className="sup-empty">{t('support.noMessages')}</div> : detail.messages.map((m) => (
                        <div key={m.id} className={`sup-msg${m.mine ? ' mine' : ''}${m.role !== 'user' ? ' staff' : ''}`}>
                          <div className="sup-msg__meta">
                            <strong>{m.mine ? t('support.you') : (m.senderName || t('support.agent'))}</strong>
                            <span>{time(m.createdAt)}</span>
                          </div>
                          <div className="sup-msg__body"><Markdown text={m.body} /></div>
                        </div>
                      ))}
                    </div>
                    {error && <p className="sup-error" role="alert">{error}</p>}
                    <div className="sup-compose">
                      <textarea
                        value={reply}
                        maxLength={4000}
                        onChange={(e) => setReply(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
                        placeholder={t('support.replyPlaceholder')}
                      />
                      <button className="btn btn--primary" type="button" disabled={busy || !reply.trim()} onClick={() => void send()}>
                        <Icon name="send" size={16} /> {t('support.send')}
                      </button>
                    </div>
                    <p className="sup-hint">{t('support.markdownHint')}</p>
                  </>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {confirmClose && (
        <ConfirmModal
          title={t('support.closeTicket')}
          confirmLabel={t('support.closeTicket')}
          danger
          busy={busy}
          onConfirm={() => void close()}
          onClose={() => setConfirmClose(false)}
        >
          {t('support.closeHint')}
        </ConfirmModal>
      )}
    </div>
  );
}
