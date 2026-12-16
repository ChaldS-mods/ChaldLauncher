import { spawn } from 'node:child_process';

/**
 * Free public TCP tunnel through pinggy.io (SSH, outbound only).
 * Useful behind CGNAT when a VPS is not available yet. The free tunnel lives for 60 minutes.
 */
export function startPinggyTunnel(localPort, { timeoutMs = 25_000 } = {}) {
  return new Promise((resolve, reject) => {
    const args = [
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'UserKnownHostsFile=/dev/null',
      '-o', 'ExitOnForwardFailure=yes',
      '-o', 'ServerAliveInterval=20',
      '-p', '443',
      '-R0:localhost:' + localPort,
      'tcp@a.pinggy.io',
    ];
    const child = spawn('ssh', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
        reject(error);
      } else {
        resolve(value);
      }
    };
    const onData = (chunk) => {
      output += chunk.toString();
      const match = /tcp:\/\/([^\s/:]+):(\d+)/.exec(output);
      if (match) {
        finish(null, {
          child,
          host: match[1],
          port: Number(match[2]),
          address: `${match[1]}:${match[2]}`,
          startedAt: Date.now(),
        });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (error) => finish(error));
    child.on('exit', (code) => finish(new Error(`ssh завершился с кодом ${code}`)));
    const timer = setTimeout(() => finish(new Error('туннель не ответил вовремя')), timeoutMs);
  });
}
