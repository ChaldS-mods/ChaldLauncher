import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LocalServerStatus, ServerConfig } from '../../shared/types';
import { call, errMsg } from '../api';
import { Icon } from '../components/Icon';
import { Empty, Field, Modal, Select, Skeleton } from '../components/ui';
import { useI18n } from '../i18n';
import { useStore } from '../store';

const SERVER_KEY = 'chald.rooms.server';
const OWNED_KEY = 'chald.rooms.owned';
const DEFAULT_SERVER = 'http://127.0.0.1:8787';

interface RoomInfo {
  id: string;
  code: string;
  name: string;
  nodeId: string;
  nodeName: string;
  playerLimit: number;
  players: number;
  pending: number;
  createdAt: number;
  expiresAt: number;
  ttlMinutes: number;
  host: string;
  lanHost: string;
  port: number;
  address: string;
  lanAddress: string;
  addressKind?: 'tunnel' | 'public';
  tunnelAddress?: string;
  status: string;
}

interface OwnedRoom extends RoomInfo {
  ownerToken: string;
}

interface RoomsHealth {
  ok: boolean;
  version: string;
  uptimeSec: number;
  publicHost: string;
  lanHost: string;
  httpPort: number;
  relayPort: number;
  portRange: [number, number];
  maxPlayersPerRoom: number;
  roomTtlMinutes: number;
  nodesOnline: number;
  rooms: number;
  upnp?: { enabled: boolean; relay: string; error: string; externalIp?: string; cgnat?: boolean };
  tunnel?: { enabled: boolean; mode: string; error: string };
  adminUrl: string;
}

type StatusMap = Record<string, LocalServerStatus | null | undefined>;

function normalizeBase(value: string): string {
  let base = value.trim();
  if (!base) return DEFAULT_SERVER;
  if (!/^https?:\/\//i.test(base)) base = `http://${base}`;
  return base.replace(/\/+$/, '');
}

function readOwned(): OwnedRoom[] {
  try {
    const raw = localStorage.getItem(OWNED_KEY);
    const value = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value.filter((room) => room && typeof room.id === 'string' && typeof room.ownerToken === 'string') : [];
  } catch {
    return [];
  }
}

function writeOwned(rooms: OwnedRoom[]): void {
  try {
    localStorage.setItem(OWNED_KEY, JSON.stringify(rooms));
  } catch {
    /* ignore */
  }
}

async function roomApi<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${normalizeBase(base)}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as { error?: string }).error || `HTTP ${response.status}`);
  return data as T;
}

function timeLeft(expiresAt: number): string {
  const seconds = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  if (seconds <= 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return h > 0 ? `${h}ч ${m}м` : `${m}м`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function RoomsPage() {
  const { t } = useI18n();
  const toast = useStore((s) => s.toast);
  const auth = useStore((s) => s.auth);

  const [baseUrl, setBaseUrl] = useState(() => normalizeBase(localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER));
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const [health, setHealth] = useState<RoomsHealth | null>(null);
  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [owned, setOwned] = useState<OwnedRoom[]>(() => readOwned());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [servers, setServers] = useState<ServerConfig[] | null>(null);
  const [statuses, setStatuses] = useState<StatusMap>({});
  const [draft, setDraft] = useState<{ serverId: string; name: string; playerLimit: number; ttlMinutes: number } | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joinFound, setJoinFound] = useState<RoomInfo | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [closeId, setCloseId] = useState<string | null>(null);

  const refreshServers = useCallback(async () => {
    try {
      const list = await call('servers:list');
      setServers(list);
      const pairs = await Promise.all(list.map(async (server) => [
        server.id,
        await call('servers:status', { id: server.id }).catch(() => null),
      ] as const));
      setStatuses(Object.fromEntries(pairs));
    } catch (e) {
      setServers([]);
      setError(errMsg(e));
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [nextHealth, nextRooms] = await Promise.all([
        roomApi<RoomsHealth>(baseUrl, '/api/health'),
        roomApi<{ rooms: RoomInfo[] }>(baseUrl, '/api/rooms'),
      ]);
      setHealth(nextHealth);
      setRooms(nextRooms.rooms || []);
      setError(null);
    } catch (e) {
      setHealth(null);
      setRooms([]);
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [baseUrl]);

  useEffect(() => {
    setLoading(true);
    void refresh();
    const timer = setInterval(() => void refresh(), 5_000);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    void refreshServers();
    const timer = setInterval(() => void refreshServers(), 6_000);
    return () => clearInterval(timer);
  }, [refreshServers]);

  // The owner's launcher keeps its rooms alive; without this the coordinator closes them by TTL.
  useEffect(() => {
    const beat = async () => {
      const list = readOwned();
      if (!list.length) return;
      const next: OwnedRoom[] = [];
      let changed = false;
      for (const room of list) {
        try {
          const updated = await roomApi<RoomInfo>(baseUrl, `/api/rooms/${room.id}/heartbeat`, {
            method: 'POST',
            body: JSON.stringify({ ownerToken: room.ownerToken, ttlMinutes: room.ttlMinutes || 240 }),
          });
          next.push({ ...updated, ownerToken: room.ownerToken });
        } catch {
          changed = true;
        }
      }
      if (changed) {
        writeOwned(next);
        setOwned(next);
      } else {
        setOwned(next);
      }
    };
    void beat();
    const timer = setInterval(() => void beat(), 45_000);
    return () => clearInterval(timer);
  }, [baseUrl]);

  // Merge live public data into owned cards (players, expiry, node).
  useEffect(() => {
    if (!rooms.length) return;
    const byId = new Map(rooms.map((room) => [room.id, room]));
    setOwned((prev) => {
      let changed = false;
      const next = prev.map((room) => {
        const live = byId.get(room.id);
        if (!live) return room;
        if (live.players !== room.players || live.expiresAt !== room.expiresAt || live.nodeName !== room.nodeName) {
          changed = true;
          return { ...room, ...live, ownerToken: room.ownerToken };
        }
        return room;
      });
      if (changed) writeOwned(next);
      return next;
    });
  }, [rooms]);

  const applyUrl = () => {
    const next = normalizeBase(draftUrl);
    setDraftUrl(next);
    localStorage.setItem(SERVER_KEY, next);
    setBaseUrl(next);
  };

  const copy = async (text: string, message?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('ok', message || t('rooms.copied'));
    } catch {
      toast('error', t('rooms.copyFailed'));
    }
  };

  const openAdmin = async () => {
    if (!health) return;
    const url = `${normalizeBase(baseUrl)}${health.adminUrl.startsWith('/') ? health.adminUrl : `/${health.adminUrl}`}`;
    try {
      await call('system:openExternal', { url });
    } catch {
      await copy(url, t('rooms.adminCopied'));
    }
  };

  const openCreate = () => {
    const first = servers?.[0];
    if (!first) {
      toast('error', t('rooms.noServers'));
      return;
    }
    setError(null);
    setDraft({
      serverId: first.id,
      name: auth?.name ? `${auth.name} — ${first.name}` : first.name,
      playerLimit: 15,
      ttlMinutes: tunnelOn ? 55 : (health?.roomTtlMinutes ?? 240),
    });
  };

  const waitRunning = async (id: string): Promise<boolean> => {
    for (let i = 0; i < 90; i += 1) {
      const status = await call('servers:status', { id }).catch(() => null);
      if (status?.running) return true;
      await delay(1000);
    }
    return false;
  };

  const createRoom = async () => {
    if (!draft) return;
    const server = servers?.find((item) => item.id === draft.serverId);
    if (!server) return;
    setBusy('create');
    setError(null);
    try {
      const current = statuses[server.id];
      if (!current?.running) {
        await call('servers:host', { id: server.id });
        const running = await waitRunning(server.id);
        if (!running) throw new Error(t('rooms.serverNotStarted'));
        await delay(1200);
      }
      const room = await roomApi<RoomInfo & { ownerToken: string }>(baseUrl, '/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: draft.name.trim() || server.name,
          localHost: '127.0.0.1',
          localPort: server.port,
          playerLimit: draft.playerLimit,
          ttlMinutes: draft.ttlMinutes,
        }),
      });
      const next = [...readOwned().filter((item) => item.id !== room.id), { ...room, ownerToken: room.ownerToken }];
      writeOwned(next);
      setOwned(next);
      setDraft(null);
      await refresh();
      await refreshServers();
      toast('ok', t('rooms.created', { code: room.code, address: room.address }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const closeRoom = async (room: OwnedRoom) => {
    setBusy(room.id);
    try {
      await roomApi(baseUrl, `/api/rooms/${room.id}`, {
        method: 'DELETE',
        headers: { 'x-owner-token': room.ownerToken },
        body: JSON.stringify({ ownerToken: room.ownerToken }),
      });
      const next = readOwned().filter((item) => item.id !== room.id);
      writeOwned(next);
      setOwned(next);
      setCloseId(null);
      await refresh();
      toast('ok', t('rooms.closed'));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const findRoom = async () => {
    const code = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) return;
    setJoinBusy(true);
    setJoinFound(null);
    try {
      const room = await roomApi<RoomInfo>(baseUrl, `/api/rooms/by-code/${encodeURIComponent(code)}`);
      setJoinFound(room);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setJoinBusy(false);
    }
  };

  const ownIds = useMemo(() => new Set(owned.map((room) => room.id)), [owned]);
  const publicRooms = rooms.filter((room) => !ownIds.has(room.id));
  const draftServer = draft ? servers?.find((server) => server.id === draft.serverId) : null;
  const draftRunning = draft ? statuses[draft.serverId]?.running === true : false;
  const tunnelOn = health?.tunnel?.enabled === true;
  const ttlOptions = tunnelOn ? [15, 30, 45, 55] : [60, 120, 240, 480, 720];

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head__title">
          <Icon name="users" size={40} />
          <div>
            <h1>{t('rooms.title')}</h1>
            <p>{t('rooms.subtitle')}</p>
          </div>
        </div>
        <div className="page-head__actions">
          <button className="btn" onClick={() => void refresh()} disabled={loading}>
            <Icon name="refresh" size={17} /> {t('rooms.refresh')}
          </button>
          <button className="btn" onClick={() => { setJoinOpen(true); setJoinFound(null); setJoinCode(''); }}>
            <Icon name="search" size={17} /> {t('rooms.join')}
          </button>
          <button className="btn btn--primary" onClick={openCreate} disabled={!servers?.length}>
            <Icon name="plus" size={17} /> {t('rooms.create')}
          </button>
        </div>
      </header>

      <div className={`rooms-status${health ? ' is-online' : ''}`}>
        <span className={`badge${health ? ' badge--ok' : ' badge--danger'}`}>
          <Icon name={health ? 'check' : 'alert'} size={13} /> {health ? t('rooms.online') : t('rooms.offline')}
        </span>
        {health ? (
          <>
            <span><Icon name="globe" size={14} /> {health.publicHost}:{health.httpPort}</span>
            <span><Icon name="user" size={14} /> {t('rooms.nodesOnline', { count: health.nodesOnline })}</span>
            <span><Icon name="package" size={14} /> {t('rooms.roomsOnline', { count: health.rooms })}</span>
            <button className="btn btn--sm" onClick={() => void openAdmin()}>
              <Icon name="shield" size={15} /> {t('rooms.admin')}
            </button>
          </>
        ) : (
          <>
            <span className="muted">{t('rooms.offlineHint')}</span>
            <code className="rooms-command">npm run rooms</code>
            <button className="btn btn--sm" onClick={() => void refresh()}>{t('rooms.retry')}</button>
          </>
        )}
      </div>

      <div className="rooms-settings">
        <Field label={t('rooms.serverUrl')} hint={t('rooms.serverUrlHint')}>
          <div className="rooms-url">
            <input
              className="input"
              value={draftUrl}
              onChange={(e) => setDraftUrl(e.target.value)}
              onBlur={applyUrl}
              onKeyDown={(e) => { if (e.key === 'Enter') applyUrl(); }}
              spellCheck={false}
            />
            <button className="btn btn--sm" onClick={applyUrl}>{t('rooms.apply')}</button>
          </div>
        </Field>
        {health && (
          <div className="rooms-settings__meta">
            <span>{t('rooms.lan')}: <b>{health.lanHost}</b></span>
            <span>{t('rooms.public')}: <b>{health.publicHost}</b></span>
            <span>{t('rooms.ports')}: <b>{health.portRange[0]}–{health.portRange[1]}</b></span>
            <span>{t('rooms.limit')}: <b>{health.maxPlayersPerRoom}</b></span>
            {health.tunnel?.enabled && <span className="rooms-tunnel"><Icon name="bolt" size={13} /> {t('rooms.tunnel')}</span>}
          </div>
        )}
      </div>

      {health?.tunnel?.enabled && (
        <p className="notice"><Icon name="bolt" size={16} /> {t('rooms.tunnelHint')}</p>
      )}
      {health?.upnp?.cgnat && !health.tunnel?.enabled && (
        <p className="notice"><Icon name="alert" size={16} /> {t('rooms.cgnatHint')}</p>
      )}

      {error && !health && (
        <p className="form-error" role="alert"><Icon name="alert" size={15} /> {error}</p>
      )}

      {loading && !health ? (
        <Skeleton rows={4} />
      ) : (
        <>
          <section className="rooms-section">
            <div className="rooms-section__head">
              <h2>{t('rooms.mine')}</h2>
              <span className="muted">{t('rooms.mineHint')}</span>
            </div>
            {owned.length === 0 ? (
              <Empty
                icon="users"
                title={t('rooms.noOwned')}
                text={t('rooms.noOwnedHint')}
                action={<button className="btn btn--primary" onClick={openCreate} disabled={!servers?.length}><Icon name="plus" size={17} /> {t('rooms.create')}</button>}
              />
            ) : (
              <div className="servers-grid">
                {owned.map((room) => (
                  <article className="server-card rooms-card" key={room.id}>
                    <div className="server-card__head">
                      <Icon name="users" size={26} />
                      <div className="server-card__title">
                        <h2>{room.name}</h2>
                        <p>{t('rooms.code')}: <b className="rooms-code">{room.code}</b></p>
                      </div>
                      <span className="badge badge--ok">{t('rooms.players', { count: room.players, limit: room.playerLimit })}</span>
                    </div>
                    <div className="rooms-address">
                      <code>{room.address}</code>
                      <button className="icon-btn" title={t('rooms.copy')} onClick={() => void copy(room.address)}><Icon name="copy" size={17} /></button>
                    </div>
                    <div className="server-card__meta">
                      <span><Icon name="globe" size={14} /> {t('rooms.lanAddress')}: {room.lanAddress}</span>
                      {room.addressKind === 'tunnel' && <span><Icon name="bolt" size={14} /> {t('rooms.tunnel')}</span>}
                      <span><Icon name="clock" size={14} /> {t('rooms.left', { time: timeLeft(room.expiresAt) })}</span>
                      <span><Icon name="layers" size={14} /> {t('rooms.node')}: {room.nodeName}</span>
                    </div>
                    <div className="server-card__actions">
                      <button className="btn" onClick={() => void copy(room.address, t('rooms.addressCopied'))}>
                        <Icon name="copy" size={16} /> {t('rooms.copyAddress')}
                      </button>
                      <button className="btn" onClick={() => void openAdmin()}>
                        <Icon name="shield" size={16} /> {t('rooms.admin')}
                      </button>
                      <button className="btn btn--danger" disabled={busy === room.id} onClick={() => setCloseId(room.id)}>
                        <Icon name="stop" size={16} /> {t('rooms.close')}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="rooms-section">
            <div className="rooms-section__head">
              <h2>{t('rooms.public')}</h2>
              <span className="muted">{t('rooms.publicHint')}</span>
            </div>
            {publicRooms.length === 0 ? (
              <p className="notice"><Icon name="globe" size={16} /> {t('rooms.noPublic')}</p>
            ) : (
              <div className="servers-grid">
                {publicRooms.map((room) => (
                  <article className="server-card rooms-card" key={room.id}>
                    <div className="server-card__head">
                      <Icon name="globe" size={26} />
                      <div className="server-card__title">
                        <h2>{room.name}</h2>
                        <p>{t('rooms.code')}: <b className="rooms-code">{room.code}</b></p>
                      </div>
                      <span className="badge">{t('rooms.players', { count: room.players, limit: room.playerLimit })}</span>
                    </div>
                    <div className="rooms-address">
                      <code>{room.address}</code>
                      <button className="icon-btn" title={t('rooms.copy')} onClick={() => void copy(room.address)}><Icon name="copy" size={17} /></button>
                    </div>
                    <div className="server-card__meta">
                      <span><Icon name="layers" size={14} /> {t('rooms.node')}: {room.nodeName}</span>
                      {room.addressKind === 'tunnel' && <span><Icon name="bolt" size={14} /> {t('rooms.tunnel')}</span>}
                      <span><Icon name="clock" size={14} /> {t('rooms.left', { time: timeLeft(room.expiresAt) })}</span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="rooms-section">
            <div className="rooms-section__head">
              <h2>{t('rooms.localServers')}</h2>
              <span className="muted">{t('rooms.localServersHint')}</span>
            </div>
            {servers === null ? <Skeleton rows={2} /> : servers.length === 0 ? (
              <p className="notice"><Icon name="alert" size={16} /> {t('rooms.noServers')}</p>
            ) : (
              <div className="servers-grid">
                {servers.map((server) => {
                  const running = statuses[server.id]?.running === true;
                  return (
                    <article className="server-card rooms-card" key={server.id}>
                      <div className="server-card__head">
                        <Icon name="cube" size={26} />
                        <div className="server-card__title">
                          <h2>{server.name}</h2>
                          <p>{t('rooms.port')}: {server.port}</p>
                        </div>
                        <span className={`badge${running ? ' badge--ok' : ''}`}>{running ? t('rooms.serverRunning') : t('rooms.serverStopped')}</span>
                      </div>
                      <div className="server-card__actions">
                        <button className="btn btn--primary" disabled={!health} onClick={() => { setDraft({ serverId: server.id, name: server.name, playerLimit: 15, ttlMinutes: tunnelOn ? 55 : (health?.roomTtlMinutes ?? 240) }); }}>
                          <Icon name="plus" size={16} /> {t('rooms.openRoom')}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {draft && (
        <Modal
          title={t('rooms.create')}
          onClose={() => setDraft(null)}
          footer={
            <>
              <button className="btn" onClick={() => setDraft(null)}>{t('action.cancel')}</button>
              <button className="btn btn--primary" disabled={busy === 'create'} onClick={() => void createRoom()}>
                {busy === 'create' ? t('rooms.creating') : t('rooms.create')}
              </button>
            </>
          }
        >
          <div className="stack">
            <Field label={t('rooms.roomName')}>
              <input className="input" value={draft.name} maxLength={64} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
            <Field label={t('rooms.localServer')} hint={draftRunning ? t('rooms.serverAlreadyRunning') : t('rooms.serverWillStart')}>
              <Select
                className="input"
                value={draft.serverId}
                onChange={(e) => {
                  const next = servers?.find((server) => server.id === e.target.value);
                  setDraft({ ...draft, serverId: e.target.value, name: draft.name || next?.name || '' });
                }}
              >
                {(servers || []).map((server) => <option key={server.id} value={server.id}>{server.name} · :{server.port}</option>)}
              </Select>
            </Field>
            <Field label={t('rooms.playerLimit')} hint={t('rooms.playerLimitHint')}>
              <input
                className="input"
                type="number"
                min={1}
                max={health?.maxPlayersPerRoom ?? 15}
                value={draft.playerLimit}
                onChange={(e) => setDraft({ ...draft, playerLimit: Math.max(1, Math.min(health?.maxPlayersPerRoom ?? 15, Number(e.target.value) || 1)) })}
              />
            </Field>
            <Field label={t('rooms.ttl')} hint={t('rooms.ttlHint')}>
              <Select className="input" value={String(draft.ttlMinutes)} onChange={(e) => setDraft({ ...draft, ttlMinutes: Number(e.target.value) })}>
                {ttlOptions.map((minutes) => (
                  <option key={minutes} value={minutes}>{minutes >= 60 ? `${minutes / 60} ч` : `${minutes} мин`}</option>
                ))}
              </Select>
            </Field>
            {tunnelOn && (
              <p className="notice"><Icon name="bolt" size={16} /> {t('rooms.tunnelHint')}</p>
            )}
            {health?.upnp?.cgnat && !tunnelOn && (
              <p className="notice"><Icon name="alert" size={16} /> {t('rooms.cgnatHint')}</p>
            )}
            {draftServer && (
              <p className="notice">
                <Icon name="pin" size={16} />
                {t('rooms.addressWillBe', { address: `${health?.publicHost || '—'}:${health?.portRange?.[0] ?? '…'}` })}
              </p>
            )}
            {error && <p className="form-error" role="alert">{error}</p>}
          </div>
        </Modal>
      )}

      {joinOpen && (
        <Modal
          title={t('rooms.join')}
          onClose={() => setJoinOpen(false)}
          footer={<button className="btn" onClick={() => setJoinOpen(false)}>{t('action.close')}</button>}
        >
          <div className="stack">
            <Field label={t('rooms.code')} hint={t('rooms.joinHint')}>
              <div className="rooms-url">
                <input
                  className="input rooms-code-input"
                  value={joinCode}
                  maxLength={12}
                  placeholder="ABC123"
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  onKeyDown={(e) => { if (e.key === 'Enter') void findRoom(); }}
                />
                <button className="btn btn--primary" disabled={joinBusy || !joinCode} onClick={() => void findRoom()}>
                  {joinBusy ? '…' : t('rooms.find')}
                </button>
              </div>
            </Field>
            {joinFound && (
              <div className="rooms-join-card">
                <div className="server-card__head">
                  <Icon name="users" size={26} />
                  <div className="server-card__title">
                    <h2>{joinFound.name}</h2>
                    <p>{t('rooms.players', { count: joinFound.players, limit: joinFound.playerLimit })} · {t('rooms.left', { time: timeLeft(joinFound.expiresAt) })}</p>
                  </div>
                </div>
                <div className="rooms-address">
                  <code>{joinFound.address}</code>
                  <button className="icon-btn" title={t('rooms.copy')} onClick={() => void copy(joinFound.address)}><Icon name="copy" size={17} /></button>
                </div>
                <p className="muted">{t('rooms.joinInstruction')}</p>
              </div>
            )}
            {error && !joinFound && <p className="form-error" role="alert">{error}</p>}
          </div>
        </Modal>
      )}

      {closeId && (() => {
        const room = owned.find((item) => item.id === closeId);
        if (!room) return null;
        return (
          <Modal
            title={t('rooms.close')}
            onClose={() => setCloseId(null)}
            footer={
              <>
                <button className="btn" onClick={() => setCloseId(null)}>{t('action.cancel')}</button>
                <button className="btn btn--danger" disabled={busy === room.id} onClick={() => void closeRoom(room)}>{t('rooms.close')}</button>
              </>
            }
          >
            <p>{t('rooms.closeHint', { name: room.name, code: room.code })}</p>
          </Modal>
        );
      })()}
    </div>
  );
}
