// Держит версию установщика равной версии лаунчера: electron-builder берёт из installer/package.json
// и имя артефакта (${version}), и метаданные AppImage/exe — в том числе то, что видит VirusTotal.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const launcherPkg = path.join(root, '..', 'package.json');
const installerPkg = path.join(root, 'package.json');

const versionOf = (file) => {
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+/.test(pkg.version)) {
    throw new Error(`Некорректная версия в ${file}`);
  }
  return pkg.version;
};

const wanted = versionOf(launcherPkg);
const current = versionOf(installerPkg);
if (wanted === current) {
  console.log(`Версия установщика уже ${wanted}`);
} else {
  const text = fs.readFileSync(installerPkg, 'utf8');
  const patched = text.replace(/("version"\s*:\s*)"[^"]+"/, `$1"${wanted}"`);
  if (patched === text) throw new Error(`Не нашел поле version в ${installerPkg}`);
  fs.writeFileSync(installerPkg, patched);
  console.log(`Версия установщика: ${current} -> ${wanted} (синхронизировано с лаунчером)`);
}
