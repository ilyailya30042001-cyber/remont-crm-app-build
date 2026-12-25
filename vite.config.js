import { defineConfig } from 'vite';
import { existsSync, readFileSync } from 'node:fs';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
// Push включаются только в сборке, где есть файл настроек Firebase (без него Firebase роняет приложение)
export default defineConfig({
  base: './',
  build: { target: ['chrome90', 'safari15'], outDir: 'dist' },
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __PUSH_ANDROID__: JSON.stringify(existsSync('android/app/google-services.json')),
    __PUSH_IOS__: JSON.stringify(existsSync('ios/App/App/GoogleService-Info.plist')),
  },
});
