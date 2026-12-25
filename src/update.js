// Проверка новой версии приложения. Файлы новых версий лежат на сервере CRM (папка data/app),
// сервер отдаёт самую новую версию для платформы: GET /app/latest?platform=android|ios|windows.
import { Capacitor } from '@capacitor/core';
import * as API from './api.js';

export const current = __APP_VERSION__;
const SNOOZE_KEY = 'repaircrm.update.snooze';
const CHECK_EVERY = 6 * 3600e3;   // не чаще раза в 6 часов, если не просили вручную
const SNOOZE_FOR = 24 * 3600e3;   // «Позже» — не напоминать сутки об этой версии

export function platform() {
  if (window.desktop) return 'windows';
  const p = Capacitor.getPlatform();
  return p === 'android' || p === 'ios' ? p : null; // в браузере обновлять нечего
}

// '2.10.0' > '2.9.1'
export function newer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

let state = { checked: 0, info: null, error: '' };
export const getState = () => state;
export const hasUpdate = () => !!(state.info?.available && newer(state.info.version, current));

export async function check(force = false) {
  const p = platform();
  if (!p || !API.loggedIn()) return state;
  if (!force && Date.now() - state.checked < CHECK_EVERY) return state;
  try {
    const info = await API.get('/app/latest?platform=' + p);
    state = { checked: Date.now(), info, error: '' };
  } catch (e) {
    // старый сервер без этой функции — не ошибка, просто проверять негде
    state = { checked: Date.now(), info: null, error: e.status === 404 || e.kind === 'no_api' ? 'old_server' : e.message };
  }
  return state;
}

// показывать ли предложение сейчас (не нажали «Позже» для этой версии в последние сутки)
export function shouldOffer() {
  if (!hasUpdate()) return false;
  try {
    const s = JSON.parse(localStorage.getItem(SNOOZE_KEY) || 'null');
    if (s && s.v === state.info.version && Date.now() - s.at < SNOOZE_FOR) return false;
  } catch {}
  return true;
}
export function snooze() {
  try { localStorage.setItem(SNOOZE_KEY, JSON.stringify({ v: state.info?.version, at: Date.now() })); } catch {}
}

export async function downloadLink() {
  const r = await API.get('/app/download-link?platform=' + platform());
  return r.url;
}

export const sizeText = (n) => (n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1) + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');
