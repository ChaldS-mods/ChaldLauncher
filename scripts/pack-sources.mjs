// Архив с исходниками лаунчера: без node_modules, build-каталогов, бинарников и готовых установщиков.
// usage: npm run sources
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const folder = `ChaldLauncher-${version}`;
const out = path.join(root, `${folder}-sources.zip`);

const skipDirs = new Set([
  '.git', 'node_modules', 'dist', 'target', 'release', 'payload', 'payload-src', '__pycache__', 'gen',
]);
const skipPaths = new Set(['rooms/data', 'rooms/.run']);
const skipFiles = /\.(o|a|so|dylib|dll|exe|msi|AppImage|appimage|chpk|zip|tar|gz|blockmap|pyc|log|mp4|webm|mov|part)$/i;

function keep(abs) {
  const rel = path.relative(root, abs).split(path.sep).join('/');
  if (!rel) return true;
  if ([...skipPaths].some((p) => rel === p || rel.startsWith(`${p}/`))) return false;
  const parts = rel.split('/');
  if (parts.slice(0, -1).some((p) => skipDirs.has(p)) || (fs.existsSync(abs) && fs.statSync(abs).isDirectory() && skipDirs.has(parts.at(-1)))) {
    return false;
  }
  return !skipFiles.test(rel);
}

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'chald-sources-'));
const stagedRoot = path.join(stage, folder);
try {
  fs.mkdirSync(stagedRoot, { recursive: true });
  for (const name of fs.readdirSync(root)) {
    if (!keep(path.join(root, name))) continue;
    fs.cpSync(path.join(root, name), path.join(stagedRoot, name), { recursive: true, filter: keep });
  }
  fs.rmSync(out, { force: true }); // чтобы в архиве не остались удалённые файлы
  const zip = spawnSync('zip', ['-q', '-r', '-9', out, folder], { cwd: stage, stdio: 'inherit' });
  if (zip.status !== 0) throw new Error(`zip завершился с кодом ${zip.status}`);
  console.log(`Готово: ${out} (${(fs.statSync(out).size / 1024 / 1024).toFixed(2)} МБ)`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
