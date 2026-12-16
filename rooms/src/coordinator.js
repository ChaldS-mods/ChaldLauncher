import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';

import { ROOT, lanAddress, publicAddress } from './config.js';
import { addPortMapping, deletePortMapping, getExternalIp } from './upnp.js';
import { startPinggyTunnel } from './tunnel.js';

const ADMIN_HTML = path.join(ROOT, 'public', 'admin.html');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const now = () => Date.now();
const randomId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function roomCode(existing) {
  for (;;) {
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i += 1) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!existing.has(code)) return code;
  }
}

function json(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, authorization, x-admin-token, x-api-token, x-owner-token',
    'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
    ...extraHeaders,
  });
  res.end(body);
}

function text(res, status, body, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
  });
  res.end(body);
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Слишком большое тело запроса'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

function headerToken(req, url) {
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return String(req.headers['x-admin-token'] || req.headers['x-api-token'] || url.searchParams.get('token') || '').trim();
}

function isLoopback(req) {
  const address = req.socket.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function isPrivateIp(value) {
  const ip = String(value || '').trim();
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return true;
  const [a, b] = ip.split('.').map(Number);
  return a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

function publicNode(node) {
  return {
    id: node.id,
    name: node.name,
    online: node.online,
    lastSeen: node.lastSeen,
    registeredAt: node.registeredAt,
    stats: node.stats,
    rooms: node.rooms.size,
    players: [...node.rooms].reduce((sum, room) => sum + room.players.size, 0),
    capacity: node.capacity,
  };
}

function publicRoom(room, coordinator) {
  const tunnel = room.tunnel;
  const host = tunnel?.host || coordinator.publicHost;
  const port = tunnel?.port || room.publicPort;
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    nodeId: room.nodeId,
    nodeName: coordinator.nodes.get(room.nodeId)?.name || room.nodeId,
    playerLimit: room.playerLimit,
    players: room.players.size,
    pending: room.pending.size,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    ttlMinutes: room.ttlMinutes,
    host,
    lanHost: coordinator.lanHost,
    port,
    address: `${host}:${port}`,
    lanAddress: `${coordinator.lanHost}:${room.publicPort}`,
    addressKind: tunnel ? 'tunnel' : 'public',
    tunnelAddress: tunnel?.address,
    status: room.closed ? 'closed' : 'open',
  };
}

export class Coordinator {
  constructor(config) {
    this.config = config;
    this.nodes = new Map();
    this.rooms = new Map();
    this.roomsByCode = new Map();
    this.usedPorts = new Set();
    this.sseClients = new Set();
    this.startedAt = now();
    this.lanHost = lanAddress();
    this.publicHost = config.publicHost || this.lanHost;
    this.httpServer = null;
    this.relayServer = null;
    this.timers = [];
    this.connectionSeq = 0;
    this.upnp = { enabled: Boolean(config.upnp), relay: 'off', error: '', externalIp: '', cgnat: false };
    this.tunnelEnabled = false;
    this.tunnelError = '';
  }

  async start() {
    if (this.config.detectPublicIp && !this.config.publicHost) {
      void publicAddress().then((ip) => {
        if (ip) {
          this.publicHost = ip;
          console.log(`[rooms] публичный адрес: ${ip}`);
        }
      });
    }

    this.relayServer = net.createServer((socket) => this.handleRelaySocket(socket));
    await new Promise((resolve, reject) => {
      this.relayServer.once('error', reject);
      this.relayServer.listen(this.config.relayPort, this.config.bindHost, () => {
        this.relayServer.removeListener('error', reject);
        resolve();
      });
    });

    this.httpServer = http.createServer((req, res) => {
      this.handleHttp(req, res).catch((error) => {
        if (!res.headersSent) json(res, 500, { error: error?.message || String(error) });
        else res.destroy();
      });
    });
    await new Promise((resolve, reject) => {
      this.httpServer.once('error', reject);
      this.httpServer.listen(this.config.httpPort, this.config.bindHost, () => {
        this.httpServer.removeListener('error', reject);
        resolve();
      });
    });

    this.timers.push(setInterval(() => this.cleanup(), 5_000));
    this.timers.push(setInterval(() => this.broadcastOverview(), 2_000));
    void this.setupNetwork();
    return this;
  }

  async setupNetwork() {
    await this.setupUpnp();
    if (this.config.tunnel === 'off') {
      this.tunnelEnabled = false;
      return;
    }
    const wantTunnel = this.config.tunnel === 'pinggy'
      || (this.config.tunnel === 'auto' && (this.upnp.cgnat || this.upnp.relay === 'failed'));
    this.tunnelEnabled = wantTunnel;
    if (wantTunnel) {
      console.log('[rooms] включён публичный TCP-туннель Pinggy (до 60 минут на комнату)');
    }
  }

  async setupUpnp() {
    if (!this.config.upnp) {
      this.upnp = { enabled: false, relay: 'off', error: '', externalIp: '', cgnat: false };
      return;
    }
    try {
      await addPortMapping({
        port: this.config.relayPort,
        internalPort: this.config.relayPort,
        internalIp: this.lanHost,
        description: 'Chald Rooms relay',
      });
      const externalIp = await getExternalIp().catch(() => '');
      const cgnat = !externalIp || isPrivateIp(externalIp);
      this.upnp = {
        enabled: true,
        relay: 'ok',
        error: '',
        externalIp,
        cgnat,
      };
      if (cgnat) {
        console.warn(`[rooms] роутер за NAT (внешний IP ${externalIp || 'неизвестен'}), прямой доступ из интернета невозможен`);
      } else {
        console.log(`[rooms] UPnP: порт ${this.config.relayPort} проброшен на ${this.lanHost}, внешний IP ${externalIp}`);
      }
    } catch (error) {
      this.upnp = { enabled: true, relay: 'failed', error: error.message, externalIp: '', cgnat: false };
      console.warn(`[rooms] UPnP не сработал: ${error.message}`);
    }
  }

  async mapRoomPort(room) {
    if (!this.config.upnp || this.tunnelEnabled) return;
    try {
      await addPortMapping({
        port: room.publicPort,
        internalPort: room.publicPort,
        internalIp: this.lanHost,
        description: `Chald Rooms ${room.code}`,
      });
      room.upnpMapped = true;
    } catch (error) {
      room.upnpMapped = false;
      console.warn(`[rooms] UPnP для порта ${room.publicPort}: ${error.message}`);
    }
  }

  async startRoomTunnel(room) {
    if (!this.tunnelEnabled) return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const tunnel = await startPinggyTunnel(room.publicPort);
        room.tunnel = tunnel;
        room.upnpMapped = false;
        this.tunnelError = '';
        console.log(`[rooms] туннель комнаты ${room.code}: ${tunnel.address}`);
        tunnel.child.on('exit', () => {
          if (room.tunnel === tunnel) {
            room.tunnel = null;
            if (!room.closed) {
              console.warn(`[rooms] туннель комнаты ${room.code} закрылся — закрываю комнату`);
              this.closeRoom(room, 'туннель закрылся');
            }
            this.broadcastOverview();
          }
        });
        return;
      } catch (error) {
        this.tunnelError = error.message;
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1_500));
      }
    }
    room.tunnel = null;
    console.warn(`[rooms] туннель для комнаты ${room.code} не поднялся: ${this.tunnelError}`);
  }

  async stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    for (const room of [...this.rooms.values()]) this.closeRoom(room, 'coordinator stopped');
    for (const node of this.nodes.values()) {
      try { node.control?.destroy(); } catch { /* ignore */ }
    }
    await new Promise((resolve) => this.httpServer?.close(() => resolve()) ?? resolve());
    await new Promise((resolve) => this.relayServer?.close(() => resolve()) ?? resolve());
  }

  // ---------------------------------------------------------------------------
  // Nodes
  // ---------------------------------------------------------------------------

  registerNode(input) {
    if (!this.config.nodeToken || !safeEqual(input.token || '', this.config.nodeToken)) {
      const error = new Error('Неверный токен узла');
      error.status = 403;
      throw error;
    }
    const id = randomId(8);
    const secret = crypto.randomBytes(24).toString('hex');
    const node = {
      id,
      secret,
      name: String(input.name || os.hostname()).slice(0, 64),
      platform: String(input.platform || '').slice(0, 32),
      version: String(input.version || '').slice(0, 32),
      capacity: {
        maxRooms: clamp(Number(input.maxRooms) || this.config.maxRoomsPerNode, 1, 64),
        maxPlayers: clamp(Number(input.maxPlayers) || 15, 1, 200),
      },
      registeredAt: now(),
      lastSeen: now(),
      online: false,
      control: null,
      rooms: new Set(),
      stats: {
        cpuPercent: 0,
        memoryUsedMb: 0,
        memoryTotalMb: 0,
        memoryPercent: 0,
        uptimeSec: 0,
        players: 0,
        bytesIn: 0,
        bytesOut: 0,
      },
    };
    this.nodes.set(id, node);
    console.log(`[rooms] узел зарегистрирован: ${node.name} (${id})`);
    return {
      nodeId: id,
      secret,
      heartbeatMs: 5_000,
      relay: { host: this.publicHost, port: this.config.relayPort, lanHost: this.lanHost },
    };
  }

  nodeHeartbeat(id, input) {
    const node = this.nodes.get(id);
    if (!node || !safeEqual(input.secret || '', node.secret)) {
      const error = new Error('Узел не найден');
      error.status = 404;
      throw error;
    }
    const stats = input.stats && typeof input.stats === 'object' ? input.stats : {};
    node.stats = {
      cpuPercent: clamp(Number(stats.cpuPercent) || 0, 0, 100),
      memoryUsedMb: Math.max(0, Number(stats.memoryUsedMb) || 0),
      memoryTotalMb: Math.max(0, Number(stats.memoryTotalMb) || 0),
      memoryPercent: clamp(Number(stats.memoryPercent) || 0, 0, 100),
      uptimeSec: Math.max(0, Number(stats.uptimeSec) || 0),
      players: Math.max(0, Number(stats.players) || 0),
      bytesIn: Math.max(0, Number(stats.bytesIn) || 0),
      bytesOut: Math.max(0, Number(stats.bytesOut) || 0),
    };
    node.lastSeen = now();
    return { ok: true };
  }

  handleRelaySocket(socket) {
    socket.setNoDelay(true);
    let buffer = Buffer.alloc(0);
    let consumed = false;
    const timeout = setTimeout(() => {
      if (!consumed) socket.destroy();
    }, 15_000);

    const onData = (chunk) => {
      if (consumed) return;
      buffer = Buffer.concat([buffer, chunk]);
      const newline = buffer.indexOf(10);
      if (newline === -1) {
        if (buffer.length > 64 * 1024) socket.destroy();
        return;
      }
      const line = buffer.subarray(0, newline).toString('utf8').trim();
      const rest = buffer.subarray(newline + 1);
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        socket.destroy();
        return;
      }

      if (message.type === 'hello') {
        consumed = true;
        clearTimeout(timeout);
        socket.removeListener('data', onData);
        if (rest.length) socket.unshift(rest);
        this.attachControl(socket, message);
        return;
      }

      if (message.type === 'attach') {
        consumed = true;
        clearTimeout(timeout);
        socket.removeListener('data', onData);
        if (rest.length) socket.unshift(rest);
        this.attachData(socket, message);
        return;
      }

      socket.destroy();
    };

    socket.on('data', onData);
    socket.on('error', () => socket.destroy());
  }

  attachControl(socket, message) {
    const node = this.nodes.get(String(message.nodeId || ''));
    if (!node || !safeEqual(message.secret || '', node.secret)) {
      socket.end(`${JSON.stringify({ type: 'error', message: 'auth failed' })}\n`);
      return;
    }
    if (node.control && node.control !== socket) {
      try { node.control.destroy(); } catch { /* ignore */ }
    }
    node.control = socket;
    node.online = true;
    node.lastSeen = now();
    socket.setKeepAlive(true, 15_000);
    socket.write(`${JSON.stringify({ type: 'hello.ok', heartbeatMs: 5_000 })}\n`);

    const lines = readline.createInterface({ input: socket, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (!line.trim()) return;
      let payload;
      try {
        payload = JSON.parse(line);
      } catch {
        return;
      }
      this.handleNodeMessage(node, payload);
    });
    const cleanup = () => {
      if (node.control === socket) {
        node.control = null;
        node.online = false;
        node.lastSeen = now();
        this.closeNodeRooms(node, 'узел отключился');
      }
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
    console.log(`[rooms] узел онлайн: ${node.name} (${node.id})`);
  }

  handleNodeMessage(node, message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'pong') {
      node.lastSeen = now();
      return;
    }
    if (message.type === 'conn.error') {
      const pending = [...this.rooms.values()]
        .flatMap((room) => [...room.pending.entries()].map(([id, value]) => ({ room, id, value })))
        .find((entry) => entry.id === message.connId);
      if (pending) {
        clearTimeout(pending.value.timer);
        pending.room.pending.delete(pending.id);
        try { pending.value.socket.destroy(); } catch { /* ignore */ }
      }
      return;
    }
    if (message.type === 'stats') {
      node.lastSeen = now();
      if (message.stats && typeof message.stats === 'object') {
        node.stats = { ...node.stats, ...message.stats };
      }
    }
  }

  sendNode(node, payload) {
    if (!node?.control || node.control.destroyed) return false;
    try {
      node.control.write(`${JSON.stringify(payload)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  closeNodeRooms(node, reason) {
    for (const room of [...node.rooms]) this.closeRoom(room, reason);
  }

  // ---------------------------------------------------------------------------
  // Rooms
  // ---------------------------------------------------------------------------

  pickNode() {
    const online = [...this.nodes.values()].filter((node) => node.online && node.control && node.rooms.size < node.capacity.maxRooms);
    if (!online.length) {
      const error = new Error('Нет доступных узлов. Запусти комнатный сервис (npm run rooms).');
      error.status = 503;
      throw error;
    }
    online.sort((a, b) => {
      const load = (node) => (node.stats.cpuPercent * 1.2)
        + (node.stats.memoryPercent * 0.5)
        + (node.rooms.size * 18)
        + ([...node.rooms].reduce((sum, room) => sum + room.players.size, 0) * 3);
      return load(a) - load(b);
    });
    return online[0];
  }

  async createRoom(input) {
    const localPort = Number(input.localPort);
    if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65_535) {
      const error = new Error('Некорректный локальный порт Minecraft');
      error.status = 400;
      throw error;
    }
    const name = String(input.name || 'Комната').trim().slice(0, 64) || 'Комната';
    const playerLimit = clamp(Number(input.playerLimit) || 15, 1, this.config.maxPlayersPerRoom);
    const requestedTtl = clamp(Number(input.ttlMinutes) || this.config.roomTtlMinutes, 1, 24 * 60);
    const ttlMinutes = this.tunnelEnabled ? Math.min(requestedTtl, 55) : requestedTtl;
    const localHost = String(input.localHost || '127.0.0.1').slice(0, 64);

    const node = this.pickNode();
    const room = {
      id: randomId(9),
      code: roomCode(this.roomsByCode),
      name,
      nodeId: node.id,
      ownerToken: crypto.randomBytes(24).toString('hex'),
      localHost,
      localPort,
      playerLimit,
      ttlMinutes,
      createdAt: now(),
      expiresAt: now() + ttlMinutes * 60_000,
      publicPort: 0,
      listener: null,
      players: new Map(),
      pending: new Map(),
      bytesIn: 0,
      bytesOut: 0,
      closed: false,
      upnpMapped: false,
    };

    const { port, listener } = await this.listenOnFreePort(room);
    room.publicPort = port;
    room.listener = listener;
    this.usedPorts.add(port);
    this.rooms.set(room.id, room);
    this.roomsByCode.set(room.code, room);
    node.rooms.add(room);
    node.lastSeen = now();

    console.log(`[rooms] комната ${room.code} «${room.name}» на ${this.publicHost}:${port} -> ${localHost}:${localPort} (узел ${node.name})`);
    await this.startRoomTunnel(room);
    void this.mapRoomPort(room);
    return {
      ...publicRoom(room, this),
      ownerToken: room.ownerToken,
    };
  }

  async listenOnFreePort(room) {
    const [from, to] = this.config.portRange;
    for (let port = from; port <= to; port += 1) {
      if (this.usedPorts.has(port)) continue;
      const listener = net.createServer((socket) => this.handlePlayer(room, socket));
      try {
        await new Promise((resolve, reject) => {
          listener.once('error', reject);
          listener.listen(port, this.config.bindHost, () => {
            listener.removeListener('error', reject);
            resolve();
          });
        });
        listener.on('error', (error) => console.error(`[rooms] порт ${port}: ${error.message}`));
        listener.on('connection', () => { /* handled by createServer callback */ });
        return { port, listener };
      } catch {
        try { listener.close(); } catch { /* ignore */ }
      }
    }
    const error = new Error(`Нет свободных портов в диапазоне ${from}-${to}`);
    error.status = 503;
    throw error;
  }

  handlePlayer(room, socket) {
    socket.setNoDelay(true);
    if (room.closed || room.expiresAt <= now()) {
      socket.destroy();
      return;
    }
    if (room.players.size + room.pending.size >= room.playerLimit) {
      socket.destroy();
      return;
    }
    const node = this.nodes.get(room.nodeId);
    if (!node?.control || !node.online) {
      socket.destroy();
      return;
    }
    const connId = `${room.id}-${++this.connectionSeq}-${crypto.randomBytes(4).toString('hex')}`;
    const pending = {
      socket,
      room,
      at: now(),
      timer: setTimeout(() => {
        room.pending.delete(connId);
        try { socket.destroy(); } catch { /* ignore */ }
      }, 15_000),
    };
    room.pending.set(connId, pending);
    socket.on('error', () => {
      clearTimeout(pending.timer);
      room.pending.delete(connId);
      socket.destroy();
    });
    socket.on('close', () => {
      if (room.pending.get(connId) === pending) {
        clearTimeout(pending.timer);
        room.pending.delete(connId);
      }
    });
    const sent = this.sendNode(node, {
      type: 'conn.open',
      connId,
      roomId: room.id,
      localHost: room.localHost,
      localPort: room.localPort,
      code: room.code,
    });
    if (!sent) {
      clearTimeout(pending.timer);
      room.pending.delete(connId);
      socket.destroy();
    }
  }

  attachData(socket, message) {
    const node = this.nodes.get(String(message.nodeId || ''));
    if (!node || !safeEqual(message.secret || '', node.secret)) {
      socket.destroy();
      return;
    }
    const connId = String(message.connId || '');
    const pending = [...this.rooms.values()]
      .map((room) => ({ room, entry: room.pending.get(connId) }))
      .find((item) => item.entry);
    if (!pending) {
      socket.destroy();
      return;
    }
    const { room, entry } = pending;
    clearTimeout(entry.timer);
    room.pending.delete(connId);
    const player = entry.socket;
    if (player.destroyed || socket.destroyed) {
      player.destroy();
      socket.destroy();
      return;
    }

    const connection = {
      id: connId,
      player,
      data: socket,
      startedAt: now(),
      bytesIn: 0,
      bytesOut: 0,
    };
    room.players.set(connId, connection);

    const meter = (direction) => new Transform({
      transform(chunk, _encoding, callback) {
        if (direction === 'in') {
          room.bytesIn += chunk.length;
          connection.bytesIn += chunk.length;
        } else {
          room.bytesOut += chunk.length;
          connection.bytesOut += chunk.length;
        }
        callback(null, chunk);
      },
    });

    const cleanup = () => {
      if (room.players.get(connId) !== connection) return;
      room.players.delete(connId);
      try { player.destroy(); } catch { /* ignore */ }
      try { socket.destroy(); } catch { /* ignore */ }
    };
    player.on('error', cleanup);
    player.on('close', cleanup);
    socket.on('error', cleanup);
    socket.on('close', cleanup);

    player.pipe(meter('in')).pipe(socket);
    socket.pipe(meter('out')).pipe(player);
    node.lastSeen = now();
  }

  extendRoom(id, ownerToken, ttlMinutes) {
    const room = this.rooms.get(id);
    if (!room || room.closed) {
      const error = new Error('Комната не найдена');
      error.status = 404;
      throw error;
    }
    if (!safeEqual(ownerToken || '', room.ownerToken)) {
      const error = new Error('Нет доступа к комнате');
      error.status = 403;
      throw error;
    }
    const minutes = clamp(Number(ttlMinutes) || room.ttlMinutes, 1, 24 * 60);
    room.ttlMinutes = minutes;
    room.expiresAt = now() + minutes * 60_000;
    return publicRoom(room, this);
  }

  closeRoom(room, reason = 'closed') {
    if (!room || room.closed) return;
    room.closed = true;
    console.log(`[rooms] комната ${room.code} закрыта (${reason})`);
    try { room.listener?.close(); } catch { /* ignore */ }
    for (const [, pending] of room.pending) {
      clearTimeout(pending.timer);
      try { pending.socket.destroy(); } catch { /* ignore */ }
    }
    room.pending.clear();
    for (const [, connection] of room.players) {
      try { connection.player.destroy(); } catch { /* ignore */ }
      try { connection.data.destroy(); } catch { /* ignore */ }
    }
    room.players.clear();
    this.rooms.delete(room.id);
    this.roomsByCode.delete(room.code);
    this.usedPorts.delete(room.publicPort);
    if (room.upnpMapped) {
      void deletePortMapping({ port: room.publicPort }).catch((error) => {
        console.warn(`[rooms] не удалось убрать UPnP-порт ${room.publicPort}: ${error.message}`);
      });
    }
    if (room.tunnel?.child) {
      try { room.tunnel.child.kill('SIGTERM'); } catch { /* ignore */ }
      room.tunnel = null;
    }
    const node = this.nodes.get(room.nodeId);
    node?.rooms.delete(room);
    this.sendNode(node, { type: 'room.close', roomId: room.id });
  }

  deleteRoom(id, ownerToken) {
    const room = this.rooms.get(id);
    if (!room || room.closed) {
      const error = new Error('Комната не найдена');
      error.status = 404;
      throw error;
    }
    if (!safeEqual(ownerToken || '', room.ownerToken)) {
      const error = new Error('Нет доступа к комнате');
      error.status = 403;
      throw error;
    }
    this.closeRoom(room, 'владелец закрыл');
    return { ok: true };
  }

  cleanup() {
    const time = now();
    for (const room of [...this.rooms.values()]) {
      if (room.expiresAt <= time) this.closeRoom(room, 'истекло время');
    }
    for (const node of this.nodes.values()) {
      if (node.online && time - node.lastSeen > 20_000) {
        node.online = false;
        try { node.control?.destroy(); } catch { /* ignore */ }
        this.closeNodeRooms(node, 'нет heartbeat');
      }
      if (!node.online && time - node.lastSeen > 10 * 60_000 && node.rooms.size === 0) {
        this.nodes.delete(node.id);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Views
  // ---------------------------------------------------------------------------

  overview() {
    const nodes = [...this.nodes.values()].map(publicNode);
    const rooms = [...this.rooms.values()].map((room) => publicRoom(room, this));
    return {
      server: {
        version: '1.0.0',
        uptimeSec: Math.floor((now() - this.startedAt) / 1000),
        httpPort: this.config.httpPort,
        relayPort: this.config.relayPort,
        bindHost: this.config.bindHost,
        portRange: this.config.portRange,
        publicHost: this.publicHost,
        lanHost: this.lanHost,
        publicReachable: this.tunnelEnabled || (!this.upnp.cgnat && (this.upnp.relay === 'ok' || Boolean(this.config.publicHost))),
        roomTtlMinutes: this.config.roomTtlMinutes,
        maxPlayersPerRoom: this.config.maxPlayersPerRoom,
        hostname: os.hostname(),
        upnp: this.upnp,
        tunnel: { enabled: this.tunnelEnabled, mode: this.tunnelEnabled ? 'pinggy' : 'off', error: this.tunnelError },
      },
      nodes,
      rooms,
      totals: {
        nodes: nodes.length,
        onlineNodes: nodes.filter((node) => node.online).length,
        rooms: rooms.length,
        players: rooms.reduce((sum, room) => sum + room.players, 0),
        bytesIn: rooms.reduce((sum, room) => sum + (this.rooms.get(room.id)?.bytesIn || 0), 0),
        bytesOut: rooms.reduce((sum, room) => sum + (this.rooms.get(room.id)?.bytesOut || 0), 0),
      },
    };
  }

  broadcastOverview() {
    if (!this.sseClients.size) return;
    const payload = `event: overview\ndata: ${JSON.stringify(this.overview())}\n\n`;
    for (const res of this.sseClients) {
      try { res.write(payload); } catch { this.sseClients.delete(res); }
    }
  }

  // ---------------------------------------------------------------------------
  // HTTP
  // ---------------------------------------------------------------------------

  async handleHttp(req, res) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const method = req.method || 'GET';

    if (method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'content-type, authorization, x-admin-token, x-api-token, x-owner-token',
        'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      });
      res.end();
      return;
    }

    if (method === 'GET' && (url.pathname === '/' || url.pathname === '/admin')) {
      try {
        const html = fs.readFileSync(ADMIN_HTML, 'utf8');
        text(res, 200, html, 'text/html; charset=utf-8');
      } catch (error) {
        text(res, 500, `Не найден admin.html: ${error.message}`);
      }
      return;
    }

    if (url.pathname === '/api/health' && method === 'GET') {
      const loopback = isLoopback(req);
      json(res, 200, {
        ok: true,
        version: '1.0.0',
        uptimeSec: Math.floor((now() - this.startedAt) / 1000),
        publicHost: this.publicHost,
        lanHost: this.lanHost,
        httpPort: this.config.httpPort,
        relayPort: this.config.relayPort,
        portRange: this.config.portRange,
        maxPlayersPerRoom: this.config.maxPlayersPerRoom,
        roomTtlMinutes: this.config.roomTtlMinutes,
        nodesOnline: [...this.nodes.values()].filter((node) => node.online).length,
        rooms: this.rooms.size,
        upnp: this.upnp,
        tunnel: { enabled: this.tunnelEnabled, mode: this.tunnelEnabled ? 'pinggy' : 'off', error: this.tunnelError },
        adminUrl: loopback ? `/admin?token=${encodeURIComponent(this.config.adminToken)}` : '/admin',
      });
      return;
    }

    if (url.pathname === '/api/rooms' && method === 'GET') {
      json(res, 200, { rooms: [...this.rooms.values()].map((room) => publicRoom(room, this)) });
      return;
    }

    if (url.pathname === '/api/rooms' && method === 'POST') {
      if (this.config.apiToken) {
        const token = String(req.headers['x-api-token'] || url.searchParams.get('apiToken') || '');
        if (!safeEqual(token, this.config.apiToken)) return json(res, 403, { error: 'Неверный API-токен' });
      }
      const body = await readBody(req);
      const room = await this.createRoom(body);
      json(res, 201, room);
      return;
    }

    const byCode = /^\/api\/rooms\/by-code\/([A-Za-z0-9]+)$/.exec(url.pathname);
    if (byCode && method === 'GET') {
      const room = this.roomsByCode.get(byCode[1].toUpperCase());
      if (!room || room.closed) return json(res, 404, { error: 'Комната не найдена' });
      return json(res, 200, publicRoom(room, this));
    }

    const roomRoute = /^\/api\/rooms\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (roomRoute) {
      const id = roomRoute[1];
      if (method === 'GET') {
        const room = this.rooms.get(id);
        if (!room || room.closed) return json(res, 404, { error: 'Комната не найдена' });
        return json(res, 200, publicRoom(room, this));
      }
      if (method === 'DELETE') {
        const body = method === 'DELETE' ? await readBody(req).catch(() => ({})) : {};
        const owner = String(req.headers['x-owner-token'] || url.searchParams.get('ownerToken') || body.ownerToken || '');
        return json(res, 200, this.deleteRoom(id, owner));
      }
    }

    const heartbeat = /^\/api\/rooms\/([A-Za-z0-9_-]+)\/heartbeat$/.exec(url.pathname);
    if (heartbeat && method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, this.extendRoom(heartbeat[1], body.ownerToken, body.ttlMinutes));
    }

    if (url.pathname === '/api/nodes/register' && method === 'POST') {
      const body = await readBody(req);
      return json(res, 201, this.registerNode(body));
    }

    const nodeHeartbeat = /^\/api\/nodes\/([A-Za-z0-9_-]+)\/heartbeat$/.exec(url.pathname);
    if (nodeHeartbeat && method === 'POST') {
      const body = await readBody(req);
      return json(res, 200, this.nodeHeartbeat(nodeHeartbeat[1], body));
    }

    if (url.pathname === '/api/admin/overview' && method === 'GET') {
      if (!safeEqual(headerToken(req, url), this.config.adminToken)) return json(res, 401, { error: 'Нужен токен администратора' });
      return json(res, 200, this.overview());
    }

    if (url.pathname === '/api/admin/events' && method === 'GET') {
      if (!safeEqual(headerToken(req, url), this.config.adminToken)) return json(res, 401, { error: 'Нужен токен администратора' });
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'access-control-allow-origin': '*',
      });
      res.write(`event: overview\ndata: ${JSON.stringify(this.overview())}\n\n`);
      this.sseClients.add(res);
      const timer = setInterval(() => {
        try { res.write(': keepalive\n\n'); } catch { /* ignore */ }
      }, 15_000);
      req.on('close', () => {
        clearInterval(timer);
        this.sseClients.delete(res);
      });
      return;
    }

    json(res, 404, { error: 'Не найдено' });
  }
}
