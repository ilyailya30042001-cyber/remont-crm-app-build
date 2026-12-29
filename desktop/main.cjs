// Ремонт CRM для Windows (Electron). Интерфейс — тот же, что в мобильном приложении (папка app/ = собранный dist/).
const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, net, protocol, shell, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ORIGIN = 'app://crm';
const APP_DIR = path.join(__dirname, 'app');
const ICON = path.join(__dirname, 'icon.png');
const HIDDEN = process.argv.includes('--hidden');   // автозапуск с Windows: сразу в трей

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('ru.remont.crm');   // нужно для уведомлений Windows

let win = null;
let tray = null;
let quitting = false;

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 380, minHeight: 560,
    show: false,
    title: 'Ремонт CRM',
    icon: ICON,
    backgroundColor: '#f3f3f3',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#1a1a1a', height: 40 },
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  win.loadURL(ORIGIN + '/index.html');
  win.once('ready-to-show', () => { if (!HIDDEN) win.show(); });

  // Ссылки наружу (сайт, квитанции, WhatsApp, tel:) — в браузер / системные приложения
  const external = (url) => {
    if (/^(https?|tel|sms|mailto):/i.test(url)) shell.openExternal(url).catch((e) => dialog.showErrorBox('Ремонт CRM', `Не удалось открыть ссылку в браузере:\n${url}\n\n${e.message}`));
  };
  win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGIN)) { e.preventDefault(); external(url); }
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    dialog.showErrorBox('Ремонт CRM', `Окно приложения аварийно закрылось (${d.reason}). Оно будет перезапущено.`);
    win.reload();
  });

  // Закрытие окна — в трей: уведомления о заявках продолжают приходить
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!app.__trayHintShown && tray) {
      app.__trayHintShown = true;
      tray.displayBalloon?.({ title: 'Ремонт CRM работает в фоне', content: 'Уведомления о новых заявках будут приходить. Выйти — правой кнопкой по значку.', iconType: 'info' });
    }
  });
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Ремонт CRM');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Открыть', click: showWindow },
    { label: 'Новый заказ', click: () => { showWindow(); win.webContents.send('navigate', 'order/new'); } },
    { label: 'Заявки', click: () => { showWindow(); win.webContents.send('navigate', 'leads'); } },
    { type: 'separator' },
    { label: 'Запускать вместе с Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (i) => { app.setLoginItemSettings({ openAtLogin: i.checked, args: ['--hidden'] }); } },
    { type: 'separator' },
    { label: 'Выход', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu());
  tray.on('click', showWindow);
  tray.on('right-click', () => tray.setContextMenu(menu()));
}

// Квитанции, акты, наклейки и чеки — в отдельном окне приложения, без внешнего браузера.
// На странице есть кнопка «Печать» (window.print), а Ctrl+P печатает сразу.
function openPrint(url) {
  if (!/^https?:\/\/[^/]+\/api\/m1\/print\//i.test(url)) throw new Error('Это не ссылка на печать');
  const pw = new BrowserWindow({
    width: 900, height: 900, parent: win, title: 'Печать — Ремонт CRM', icon: ICON, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, spellcheck: false },
  });
  Menu.setApplicationMenu(null);
  const origin = new URL(url).origin;
  pw.webContents.setWindowOpenHandler(({ url: u }) => { if (/^https?:/i.test(u)) shell.openExternal(u).catch(() => {}); return { action: 'deny' }; });
  pw.webContents.on('will-navigate', (e, u) => { if (!u.startsWith(origin)) { e.preventDefault(); if (/^https?:/i.test(u)) shell.openExternal(u).catch(() => {}); } });
  pw.webContents.on('before-input-event', (e, i) => {
    if (i.type === 'keyDown' && (i.control || i.meta) && i.key.toLowerCase() === 'p') { e.preventDefault(); pw.webContents.print(); }
    if (i.type === 'keyDown' && i.key === 'Escape') pw.close();
  });
  pw.webContents.on('did-fail-load', (_e, code, desc, u, isMain) => {
    if (!isMain) return;
    dialog.showErrorBox('Ремонт CRM', `Страница печати не открылась (${desc}, ${code}).\n${u}\n\nПроверьте интернет и адрес сервера.`);
    pw.close();
  });
  return pw.loadURL(url);
}
ipcMain.handle('open-print', (_e, url) => openPrint(url));

// --- связь с интерфейсом
ipcMain.on('titlebar', (_e, { color, symbol }) => {
  try { win?.setTitleBarOverlay({ color: color || '#00000000', symbolColor: symbol || '#1a1a1a', height: 40 }); } catch {}
  if (color) win?.setBackgroundColor(color);
});
ipcMain.on('show', showWindow);
ipcMain.on('attention', (_e, count) => {
  if (win && !win.isFocused()) win.flashFrame(true);
  tray?.setToolTip(count ? `Ремонт CRM — новых заявок: ${count}` : 'Ремонт CRM');
});

app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => {});

app.whenReady().then(() => {
  // Файлы интерфейса отдаются по адресу app://crm/… (сервер CRM разрешает этот адрес)
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
    const file = path.normalize(path.join(APP_DIR, rel));
    if (!file.startsWith(APP_DIR)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  Menu.setApplicationMenu(null);
  createWindow();
  buildTray();
});
