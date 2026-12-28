// Настройки приложения на этом устройстве (не уходят на сервер)
const KEY = 'repaircrm.settings';
const defaults = {
  theme: null, // material | nothing | ios (null = по телефону)
  scheme: 'auto', // auto | light | dark
  accent: null, // null = по теме
  deviceLoc: null, // точка по умолчанию для новых заказов на этом телефоне
  viewLoc: null, // админ: какую точку показывать (null = все)
  notify: true, // уведомления о новых заявках
  glass: 65, // прозрачность стекла в теме iOS 27: 0 — матовое, 100 — прозрачное
  androidGlass: false, // размытие на Android (раньше из-за него «ездила» нижняя панель) — включается вручную
};
let s;
try { s = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { s = { ...defaults }; }
const listeners = new Set();
export const getSettings = () => s;
export const onSettings = (fn) => listeners.add(fn);
// Сохранить без перерисовки экрана (ползунок прозрачности: меняется на лету)
export function saveSettingsQuiet(patch) {
  s = { ...s, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
}
export function setSettings(patch) {
  s = { ...s, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
  listeners.forEach((f) => f());
}
