import net from 'node:net';
import os from 'node:os';
import readline from 'node:readline';
import { Transform } from 'node:stream';

const VERSION = '1.0.0';

function mb(bytes) {
  return Math.round((Number(bytes) || 0) / (1024 * 1024) * 10) / 10;
}

/**
 * A relay node: it only makes outbound connections to the coordinator, so it works
 * behind NAT without port forwarding. For every player it dials the local Minecraft
 * server and attaches a new data connection to the coordinator.
 */
export class NodeAgent {
  constructor(options = {}) {
    this.serverUrl = String(options.serverUrl || 'http://127.0.0.1:8787').replace(/\/+$/, '');
    this.token = String(options.token || '');
    this.name = String(options.name || os.hostname()).slice(0, 64);
    this.localHost = String(options.localHost || '127.0.0.1');
    const serverHost = (() => {
      try { return new URL(this.serverUrl).hostname; } catch { return ''; }
    })();
    this.relayHost = String(options.relayHost || (serverHost === '127.0.0.1' || serverHost === 'localhost' ? serverHost : ''));
    this.maxRooms = Number(options.maxRooms) || 8;
    this.maxPlayers = Number(options.maxPlayers) || 15;
    this.nodeId = null;
    this.secret = null;
    this.relay = null;
    this.control = null;
    this.connections = new Map();
    this.bytesIn = 0;
    this.bytesOut = 0;
    this.stopped = false;
    this.reconnectDelay = 1_000;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.lastCpu = null;
    this.cpuPercent = 0;
    this.startedAt = Date.now();
  }

  async start() {
    this.stopped = false;
    await this.register();
    this.connectControl();
    this.heartbeatTimer = setInterval(() => {
      this.heartbeat().catch((error) => console.warn(`[node] heartbeat: ${error.message}`));
    }, 5_000);
    return this;
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.heartbeatTimer);
    clearTimeout(this.reconnectTimer);
    try { this.control?.destroy(); } catch { /* ignore */ }
    for (const connection of this.connections.values()) {
      try { connection.local.destroy(); } catch { /* ignore */ }
      try { connection.relay.destroy(); } catch { /* ignore */ }
    }
    this.connections.clear();
  }

  async register() {
    const response = await fetch(`${this.serverUrl}/api/nodes/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: this.token,
        name: this.name,
        platform: `${os.platform()} ${os.release()}`,
        version: VERSION,
        maxRooms: this.maxRooms,
        maxPlayers: this.maxPlayers,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    this.nodeId = data.nodeId;
    this.secret = data.secret;
    this.relay = data.relay;
    console.log(`[node] зарегистрирован как ${this.name} (${this.nodeId}), relay ${this.relay.host}:${this.relay.port}`);
  }

  connectControl() {
    if (this.stopped) return;
    if (!this.relay) {
      this.scheduleReconnect();
      return;
    }
    const socket = net.connect({ host: this.relayHost || this.relay.host, port: this.relay.port });
    this.control = socket;
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 15_000);
    socket.on('connect', () => {
      this.reconnectDelay = 1_000;
      socket.write(`${JSON.stringify({ type: 'hello', nodeId: this.nodeId, secret: this.secret })}\n`);
      console.log('[node] control-канал установлен');
    });
    const lines = readline.createInterface({ input: socket, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (!line.trim()) return;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      this.handleControlMessage(message);
    });
    const lost = () => {
      if (this.control === socket) this.control = null;
      if (!this.stopped) this.scheduleReconnect();
    };
    socket.on('close', lost);
    socket.on('error', lost);
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.7, 20_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.heartbeat().catch(() => undefined);
      this.connectControl();
    }, delay);
  }

  handleControlMessage(message) {
    if (message.type === 'conn.open') {
      this.openTunnel(message).catch((error) => {
        this.send({ type: 'conn.error', connId: message.connId, message: error.message });
      });
      return;
    }
    if (message.type === 'ping') {
      this.send({ type: 'pong' });
    }
  }

  send(payload) {
    if (!this.control || this.control.destroyed) return false;
    try {
      this.control.write(`${JSON.stringify(payload)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  async openTunnel(message) {
    if (this.connections.size >= this.maxPlayers) throw new Error('узел перегружен');
    const connId = String(message.connId || '');
    const localPort = Number(message.localPort);
    if (!connId || !Number.isInteger(localPort)) throw new Error('некорректная команда');

    const local = net.connect({ host: message.localHost || this.localHost, port: localPort });
    local.setNoDelay(true);
    const relay = net.connect({ host: this.relayHost || this.relay.host, port: this.relay.port });
    relay.setNoDelay(true);

    const connection = { id: connId, local, relay, startedAt: Date.now(), bytesIn: 0, bytesOut: 0 };
    this.connections.set(connId, connection);

    const cleanup = () => {
      if (this.connections.get(connId) !== connection) return;
      this.connections.delete(connId);
      try { local.destroy(); } catch { /* ignore */ }
      try { relay.destroy(); } catch { /* ignore */ }
    };

    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('локальный сервер не ответил')), 10_000);
        local.once('connect', () => {
          clearTimeout(timer);
          resolve();
        });
        local.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('relay не ответил')), 10_000);
        relay.once('connect', () => {
          clearTimeout(timer);
          relay.write(`${JSON.stringify({ type: 'attach', nodeId: this.nodeId, secret: this.secret, connId })}\n`);
          resolve();
        });
        relay.once('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });
    } catch (error) {
      cleanup();
      throw error;
    }

    const agent = this;
    const meter = (direction) => new Transform({
      transform(chunk, _encoding, callback) {
        if (direction === 'in') {
          connection.bytesIn += chunk.length;
          agent.bytesIn += chunk.length;
        } else {
          connection.bytesOut += chunk.length;
          agent.bytesOut += chunk.length;
        }
        callback(null, chunk);
      },
    });

    local.on('error', cleanup);
    relay.on('error', cleanup);
    local.on('close', cleanup);
    relay.on('close', cleanup);
    local.pipe(meter('in')).pipe(relay);
    relay.pipe(meter('out')).pipe(local);
    console.log(`[node] туннель ${connId.slice(0, 12)}… -> ${message.localHost || this.localHost}:${localPort}`);
  }

  sampleCpu() {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      idle += cpu.times.idle;
      for (const value of Object.values(cpu.times)) total += value;
    }
    if (this.lastCpu) {
      const idleDelta = idle - this.lastCpu.idle;
      const totalDelta = total - this.lastCpu.total;
      this.cpuPercent = totalDelta > 0 ? Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100)) : 0;
    }
    this.lastCpu = { idle, total };
    return this.cpuPercent;
  }

  async heartbeat() {
    if (!this.nodeId || !this.secret) {
      await this.register();
    }
    const total = os.totalmem();
    const used = total - os.freemem();
    const stats = {
      cpuPercent: Math.round(this.sampleCpu() * 10) / 10,
      memoryUsedMb: mb(used),
      memoryTotalMb: mb(total),
      memoryPercent: Math.round((used / total) * 1000) / 10,
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      players: this.connections.size,
      bytesIn: this.bytesIn,
      bytesOut: this.bytesOut,
      loadAvg: os.loadavg(),
    };
    const response = await fetch(`${this.serverUrl}/api/nodes/${this.nodeId}/heartbeat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: this.secret, stats }),
    });
    if (response.status === 404) {
      console.warn('[node] координатор потерял узел, регистрируюсь заново');
      this.nodeId = null;
      this.secret = null;
      await this.register();
      this.connectControl();
    } else if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${response.status}`);
    }
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (!item.startsWith('--')) continue;
    const key = item.slice(2);
    const value = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
    args[key] = value;
  }
  return args;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  const agent = new NodeAgent({
    serverUrl: args.server || process.env.ROOMS_SERVER || 'http://127.0.0.1:8787',
    token: args.token || process.env.ROOMS_NODE_TOKEN || '',
    name: args.name || process.env.ROOMS_NODE_NAME || os.hostname(),
    localHost: args['local-host'] || '127.0.0.1',
    maxRooms: args['max-rooms'] || 8,
    maxPlayers: args['max-players'] || 15,
  });
  agent.start().catch((error) => {
    console.error(`[node] не удалось запуститься: ${error.message}`);
    process.exitCode = 1;
  });
  const shutdown = () => {
    agent.stop().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
