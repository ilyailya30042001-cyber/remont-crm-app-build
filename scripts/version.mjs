// Единая версия для всех приложений (Android, iPhone, Windows) и экрана «Ещё».
// node scripts/version.mjs            — показать текущую версию
// node scripts/version.mjs 2.3.0      — задать версию
// node scripts/version.mjs patch|minor|major — увеличить
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const rd = (f) => readFileSync(root + f, 'utf8');
const wr = (f, s) => writeFileSync(root + f, s);

const pkg = JSON.parse(rd('package.json'));
const arg = process.argv[2];
if (!arg) { console.log(pkg.version); process.exit(0); }

let [ma, mi, pa] = pkg.version.split('.').map(Number);
let v;
if (arg === 'major') v = `${ma + 1}.0.0`;
else if (arg === 'minor') v = `${ma}.${mi + 1}.0`;
else if (arg === 'patch') v = `${ma}.${mi}.${pa + 1}`;
else if (/^\d+\.\d+\.\d+$/.test(arg)) v = arg;
else { console.error('Версия должна быть вида 2.3.0 или patch / minor / major'); process.exit(1); }

[ma, mi, pa] = v.split('.').map(Number);
const code = ma * 10000 + mi * 100 + pa; // номер сборки: 2.3.1 → 20301 (растёт с каждой версией)

const setJson = (f) => { const j = JSON.parse(rd(f)); j.version = v; wr(f, JSON.stringify(j, null, 2) + '\n'); };
setJson('package.json');
setJson('desktop/package.json');
for (const f of ['package-lock.json', 'desktop/package-lock.json']) {
  try { const j = JSON.parse(rd(f)); j.version = v; if (j.packages?.['']) j.packages[''].version = v; wr(f, JSON.stringify(j, null, 2) + '\n'); } catch {}
}
wr('android/app/build.gradle', rd('android/app/build.gradle')
  .replace(/versionCode \d+/, `versionCode ${code}`)
  .replace(/versionName "[^"]*"/, `versionName "${v}"`));
wr('ios/App/App.xcodeproj/project.pbxproj', rd('ios/App/App.xcodeproj/project.pbxproj')
  .replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${v};`)
  .replace(/CURRENT_PROJECT_VERSION = [^;]+;/g, `CURRENT_PROJECT_VERSION = ${code};`));

console.log(`Версия ${v} (сборка ${code}) записана в Android, iPhone, Windows и приложение.`);
console.log('Не забудьте добавить строку в CHANGELOG.md.');
