// Push-уведомления через Firebase Cloud Messaging.
// Работают только в сборке с файлом настроек Firebase (google-services.json / GoogleService-Info.plist).
import { Capacitor } from '@capacitor/core';
import * as API from './api.js';

const platform = Capacitor.getPlatform();
/* global __PUSH_ANDROID__, __PUSH_IOS__ */
export const builtIn = platform === 'android' ? __PUSH_ANDROID__ : platform === 'ios' ? __PUSH_IOS__ : false;

const TOKEN_KEY = 'repaircrm.pushToken';
const state = { token: localStorage.getItem(TOKEN_KEY) || '', registered: false, permission: '', error: '' };
export const getState = () => state;
export const active = () => state.registered;

let FM = null;
let listenersAdded = false;
async function plugin() {
  if (!FM) FM = (await import('@capacitor-firebase/messaging')).FirebaseMessaging;
  return FM;
}

// Почему push недоступны (пустая строка — доступны)
export function unavailableReason() {
  if (!Capacitor.isNativePlatform()) return 'Push работают только в установленном приложении, не в браузере.';
  if (!builtIn) return platform === 'ios'
    ? 'В эту сборку не добавлен GoogleService-Info.plist из Firebase.'
    : 'В эту сборку не добавлен google-services.json из Firebase.';
  if (!Capacitor.isPluginAvailable('FirebaseMessaging')) return 'Модуль Firebase Messaging не найден в приложении. Переустановите приложение.';
  return '';
}

async function sendToken(token) {
  const r = await API.post('/push/register', { token, platform });
  state.token = token;
  state.registered = true;
  localStorage.setItem(TOKEN_KEY, token);
  state.error = r.configured ? '' : 'Сервер пока не может отправлять push: ' + r.problem;
}

/**
 * Включить push после входа. handlers.onMessage(n) — пришло, пока приложение открыто;
 * handlers.onOpen(data) — нажали на уведомление.
 */
export async function start(handlers = {}) {
  state.error = unavailableReason();
  if (state.error || !API.loggedIn()) return state;
  try {
    const fm = await plugin();
    let perm = await fm.checkPermissions();
    if (perm.receive !== 'granted') perm = await fm.requestPermissions();
    state.permission = perm.receive;
    if (perm.receive !== 'granted') {
      state.error = 'Уведомления запрещены. Разрешите их: Настройки → Приложения → Ремонт CRM → Уведомления.';
      return state;
    }
    if (platform === 'android') {
      await fm.createChannel({ id: 'leads', name: 'Заявки и события CRM', description: 'Новые заявки, расходы на подтверждение', importance: 5, visibility: 1, vibration: true, lights: true });
    }
    if (!listenersAdded) {
      listenersAdded = true;
      await fm.addListener('tokenReceived', (e) => { if (e.token && API.loggedIn()) sendToken(e.token).catch(() => {}); });
      await fm.addListener('notificationReceived', (e) => handlers.onMessage?.(e.notification || {}));
      await fm.addListener('notificationActionPerformed', (e) => handlers.onOpen?.(e.notification?.data || {}));
    }
    const { token } = await fm.getToken();
    if (!token) throw new Error('Firebase не выдал токен устройства');
    await sendToken(token);
  } catch (e) {
    state.registered = false;
    state.error = explain(e);
  }
  return state;
}

// Перед выходом из аккаунта: телефон больше не получает уведомления этого пользователя
export async function stop() {
  const token = state.token;
  state.registered = false;
  if (!token) return;
  try { await API.post('/push/unregister', { token }); } catch {}
}

function explain(e) {
  if (e instanceof API.ApiError) return 'Не удалось зарегистрировать телефон на сервере: ' + e.message;
  const m = String(e?.message || e);
  if (/SERVICE_NOT_AVAILABLE|TIMEOUT|network/i.test(m)) return 'Нет связи с серверами Google. Проверьте интернет; на телефонах без сервисов Google (Huawei, новые Honor) push не работают.';
  if (/MISSING_INSTANCEID_SERVICE|Google Play/i.test(m)) return 'На телефоне нет сервисов Google Play: push через Firebase на нём невозможны.';
  if (/AUTHENTICATION_FAILED|PHONE_REGISTRATION_ERROR/i.test(m)) return 'Google не зарегистрировал телефон. Проверьте дату и время и вход в Google-аккаунт.';
  if (/apns|aps-environment/i.test(m)) return 'iPhone не получил разрешение на push: включите Push Notifications в Xcode (Signing & Capabilities) и загрузите ключ APNs в Firebase.';
  return 'Push не включились: ' + m;
}
