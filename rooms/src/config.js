import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const DATA_DIR = process.env.ROOMS_DATA_DIR || path.join(ROOT, 'data');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

const DEFAULTS = {
  /** HTTP API + browser admin panel */
  httpPort: 8787,
  /** single TCP port for node control channels and relayed player traffic */
  relayPort: 8788,
  bindHost: '0.0.0.0',
  /** ports handed out to rooms (inclusive range) */
  portRange: [30000, 30100],
  /** empty = detect automatically (public IP, then LAN IP) */
  publicHost: '',
  /** how long a room lives without the owner's heartbeat, minutes */
  roomTtlMinutes: 240,
  /** hard cap for one room; the launcher asks for 15 */
  maxPlayersPerRoom: 15,
  maxRoomsPerNode: 8,
  /** generated on first start; admin panel and room API */
  adminToken: '',
  nodeToken: '',
  /** empty = anyone on the network may create a room */
  apiToken: '',
  /** resolve the public IP through api.ipify.org at startup */
  detectPublicIp: true,
  /** ask the router to forward the relay and room ports (UPnP IGD) */
  upnp: true,
  /** auto = use a public tunnel only behind CGNAT; off | pinggy */
  tunnel: 'auto',
};

function token(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function loadConfig() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    saved = {};
  }
  const config = { ...DEFAULTS, ...saved };
  let dirty = false;
  if (!config.adminToken) {
    config.adminToken = token();
    dirty = true;
  }
  if (!config.nodeToken) {
    config.nodeToken = token();
    dirty = true;
  }
  // Older config files may miss fields added later.
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (config[key] === undefined) {
      config[key] = value;
      dirty = true;
    }
  }
  if (dirty) saveConfig(config);
  return config;
}

export function saveConfig(config) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${CONFIG_PATH}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, CONFIG_PATH);
}

export function lanAddress() {
  const interfaces = os.networkInterfaces();
  const candidates = [];
  for (const [name, list] of Object.entries(interfaces)) {
    for (const entry of list || []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      // Prefer a normal private/home network, never the tailscale/docker/veth helper networks.
      const skip = /^(tailscale|docker|br-|veth|virbr|zt|ham)/i.test(name);
      const privateNet = /^10\./.test(entry.address)
        || /^192\.168\./.test(entry.address)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(entry.address);
      candidates.push({ address: entry.address, name, score: (privateNet ? 10 : 0) + (skip ? -20 : 0) });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address || '127.0.0.1';
}

export async function publicAddress(timeoutMs = 3500) {
  try {
    const response = await fetch('https://api.ipify.org?format=json', {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return '';
    const data = await response.json();
    const value = typeof data?.ip === 'string' ? data.ip.trim() : '';
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(value) ? value : '';
  } catch {
    return '';
  }
}
