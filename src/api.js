// Связь с CRM на сайте (Flask, /api/m1). Понятные причины любых сбоев связи.
export const DEFAULT_SERVER = 'https://pulsremont.ru';
const AUTH_KEY = 'repaircrm.auth';
const CACHE_KEY = 'repaircrm.cache';
const TIMEOUT = 15000;

let auth = { server: DEFAULT_SERVER, token: '', me: null };
try { auth = { ...auth, ...JSON.parse(localStorage.getItem(AUTH_KEY) || '{}') }; } catch {}

const listeners = new Set();
export const onAuthChange = (fn) => listeners.add(fn);
const saveAuth = () => { try { localStorage.setItem(AUTH_KEY, JSON.stringify(auth)); } catch {} listeners.forEach((f) => f()); };

export const getAuth = () => auth;
export const me = () => auth.me;
export const isAdmin = () => !!auth.me?.is_admin;
export const loggedIn = () => !!auth.token;
export const host = () => { try { return new URL(auth.server).host; } catch { return auth.server; } };

export function normalizeServer(raw) {
  let s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return DEFAULT_SERVER;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  s = s.replace(/\/admin.*$/i, '').replace(/\/api\/m1.*$/i, '');
  return s;
}

export class ApiError extends Error {
  constructor(kind, message, status = 0, extra = {}) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    Object.assign(this, extra);
  }
}

async function rawRequest(server, method, path, body, token) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError('offline', 'Нет интернета на телефоне. Включите Wi-Fi или мобильные данные.');
  }
  const h = (() => { try { return new URL(server).host; } catch { return server; } })();
  if (/^http:\/\//i.test(server) && location.protocol === 'https:') {
    throw new ApiError('insecure', `Адрес сервера должен начинаться с https:// (сейчас ${server}). Приложение не может подключаться к сайтам без защищённого соединения.`);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  let res;
  const t0 = performance.now();
  try {
    res = await fetch(server + '/api/m1' + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctrl.signal, cache: 'no-store' });
  } catch (e) {
    if (e.name === 'AbortError') throw new ApiError('timeout', `Сервер ${h} не ответил за ${TIMEOUT / 1000} секунд. Медленный интернет или сервер перегружен — попробуйте ещё раз.`);
    throw new ApiError('network', `Не удаётся связаться с ${h}. Причины: нет интернета, сайт выключен, неверный адрес сервера, либо на сервере не установлено обновление с API приложения.`, 0, { cause: e });
  } finally { clearTimeout(timer); }
  const ms = Math.round(performance.now() - t0);
  const ct = res.headers.get('content-type') || '';
  let data = null;
  if (ct.includes('json')) data = await res.json().catch(() => null);
  if (!data) {
    if (res.status === 404 || res.status === 405 || (res.ok && !ct.includes('json'))) {
      throw new ApiError('no_api', `На сервере ${h} нет API приложения. Установите обновление CRM (файл mobile_api.py) и перезапустите сервис.`, res.status);
    }
    if ([502, 503, 504].includes(res.status)) throw new ApiError('server_down', `Сервер ${h} временно недоступен (код ${res.status}): сайт перезапускается или служба CRM остановлена.`, res.status);
    throw new ApiError('bad_response', `Сервер ответил неожиданно (код ${res.status}). Возможно, адрес указывает не на вашу CRM.`, res.status);
  }
  if (!res.ok) {
    const kind = res.status === 401 ? 'auth' : res.status === 403 ? 'forbidden' : res.status === 429 ? 'rate_limit' : res.status >= 500 ? 'server' : data.error || 'http';
    throw new ApiError(kind, data.message || `Ошибка сервера (код ${res.status}).`, res.status, { reason: data.reason, code: data.error });
  }
  return { data, ms, apiVersion: +(res.headers.get('X-Api-Version') || 0) };
}

export async function request(method, path, body) {
  try {
    const { data } = await rawRequest(auth.server, method, path, body, auth.token);
    return data;
  } catch (e) {
    if (e.kind === 'auth' && auth.token) { auth.token = ''; auth.expired = e.message || 'Сессия закончилась, войдите снова.'; saveAuth(); }
    throw e;
  }
}
export const get = (p) => request('GET', p);
export const post = (p, b = {}) => request('POST', p, b);
export const put = (p, b = {}) => request('PUT', p, b);
export const del = (p) => request('DELETE', p);

export async function ping(server = auth.server) { return rawRequest(normalizeServer(server), 'GET', '/ping'); }

export async function login(server, login, password) {
  server = normalizeServer(server);
  const { data } = await rawRequest(server, 'POST', '/login', { login, password });
  auth = { server, token: data.token, me: data.me, lastLogin: login };
  clearCache();
  saveAuth();
  return data.me;
}
export async function refreshMe() {
  const m = await get('/me');
  auth.me = m; saveAuth();
  return m;
}
export function logout() { auth = { server: auth.server, token: '', me: null, lastLogin: auth.lastLogin }; clearCache(); saveAuth(); }

// ---------------- кэш ответов: экраны открываются мгновенно и без связи
const mem = new Map();
let persisted = {};
try { persisted = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch {}
const PERSIST = /^\/(me|dashboard|orders\?|leads\?|parts|clients\?|stats|expenses)/;
const cacheKey = (p) => (auth.me?.user?.id || 0) + '|' + p;
export function cached(path) {
  const k = cacheKey(path);
  return mem.get(k) || persisted[k] || null;
}
export function putCache(path, data) {
  const k = cacheKey(path);
  const entry = { data, at: Date.now() };
  mem.set(k, entry);
  if (PERSIST.test(path)) {
    persisted[k] = entry;
    const keys = Object.keys(persisted);
    if (keys.length > 40) keys.sort((a, b) => persisted[a].at - persisted[b].at).slice(0, keys.length - 40).forEach((x) => delete persisted[x]);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(persisted)); } catch { persisted = {}; try { localStorage.removeItem(CACHE_KEY); } catch {} }
  }
}
export function invalidate(prefix = '') {
  for (const k of [...mem.keys()]) if (k.split('|')[1].startsWith(prefix)) mem.delete(k);
}
export function clearCache() { mem.clear(); persisted = {}; try { localStorage.removeItem(CACHE_KEY); } catch {} }
