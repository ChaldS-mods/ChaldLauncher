import os from 'node:os';

import { loadConfig } from './config.js';
import { Coordinator } from './coordinator.js';
import { NodeAgent } from './node-agent.js';

const config = loadConfig();
const coordinator = new Coordinator(config);

let node = null;
let stopping = false;

async function main() {
  await coordinator.start();

  const localNode = process.env.ROOMS_LOCAL_NODE !== '0';
  if (localNode) {
    node = new NodeAgent({
      serverUrl: `http://127.0.0.1:${config.httpPort}`,
      relayHost: '127.0.0.1',
      token: config.nodeToken,
      name: process.env.ROOMS_NODE_NAME || os.hostname(),
      maxRooms: config.maxRoomsPerNode,
      maxPlayers: config.maxPlayersPerRoom,
    });
    await node.start();
  }

  const adminUrl = `http://127.0.0.1:${config.httpPort}/admin?token=${encodeURIComponent(config.adminToken)}`;
  console.log('');
  console.log('  Chald Rooms — сервис временных комнат');
  console.log(`  API:        http://127.0.0.1:${config.httpPort}`);
  console.log(`  LAN:        http://${coordinator.lanHost}:${config.httpPort}`);
  console.log(`  Публичный:  ${coordinator.publicHost} (порты ${config.portRange[0]}-${config.portRange[1]})`);
  console.log(`  Админка:    ${adminUrl}`);
  console.log(`  Конфиг:     rooms/data/config.json`);
  console.log('');
  console.log('  Для игры по интернету поставь координатор на VPS с публичным IP:');
  console.log('  на игровом ПК запусти только node-agent (он сам подключится наружу).');
  console.log('');
}

main().catch((error) => {
  console.error(`[rooms] не удалось запустить: ${error.stack || error.message}`);
  process.exitCode = 1;
});

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`\n[rooms] остановка (${signal})…`);
  try { await node?.stop(); } catch { /* ignore */ }
  try { await coordinator.stop(); } catch { /* ignore */ }
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
