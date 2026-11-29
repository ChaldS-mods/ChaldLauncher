// Кладет собранный лаунчер AppImage и мелкие метаданные в installer/payload/ для Linux-установщика.
// Использование: node scripts/pack-payload-linux.mjs [/путь/к/ChaldLauncher.AppImage]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const launcher = JSON.parse(fs.readFileSync(path.join(root, '..', 'package.json'), 'utf8'));
const productName = launcher.build?.productName ?? launcher.productName;
const appId = launcher.build?.appId;
if (!productName || !appId || !launcher.version) throw new Error('В package.json лаунчера нет version/build.productName/build.appId');

const bundleDir = path.join(root, '..', 'src-tauri', 'target', 'release', 'bundle', 'appimage');
let src = process.argv[2];
if (!src) {
  const candidates = fs.existsSync(bundleDir)
    ? fs.readdirSync(bundleDir).filter((f) => /^ChaldLauncher_.*\.AppImage$/.test(f)).sort()
    : [];
  if (!candidates.length) throw new Error(`Нет AppImage в ${bundleDir}. Сначала: npm run build:tauri`);
  src = path.join(bundleDir, candidates[candidates.length - 1]);
}
src = path.resolve(src);
if (!fs.existsSync(src)) throw new Error(`Нет файла ${src}`);

const payloadDir = path.join(root, 'payload');
fs.mkdirSync(payloadDir, { recursive: true });
const target = path.join(payloadDir, 'ChaldLauncher.AppImage');
fs.copyFileSync(src, target);
fs.chmodSync(target, 0o755);

const iconSrc = path.join(root, '..', 'src-tauri', 'icons', '128x128.png');
if (fs.existsSync(iconSrc)) fs.copyFileSync(iconSrc, path.join(payloadDir, 'icon.png'));

const meta = {
  version: launcher.version,
  productName,
  publisher: launcher.author ?? 'Chald Studio',
  appId,
  exe: 'ChaldLauncher.AppImage',
  size: fs.statSync(target).size,
};
fs.writeFileSync(path.join(payloadDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
console.log(`Готово: ${target} (${(meta.size / 1024 / 1024).toFixed(1)} МБ), версия ${meta.version}`);
