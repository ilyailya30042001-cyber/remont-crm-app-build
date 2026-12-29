import './styles/fonts.css';
import './styles/base.css';
import './styles/material.css';
import './styles/nothing.css';
import './styles/ios.css';
import './styles/windows.css';
import './styles/desktop.css';
import './styles/online.css';

import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Share } from '@capacitor/share';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Browser } from '@capacitor/browser';
import { LocalNotifications } from '@capacitor/local-notifications';

import * as API from './api.js';
import { getSettings, setSettings, saveSettingsQuiet, onSettings } from './settings.js';
import { icon } from './icons.js';
import * as D from './diag.js';
import * as Push from './push.js';
import * as Upd from './update.js';
import * as Scan from './scan.js';
import * as Panic from './panic.js';
import * as Glass from './glass.js';

D.installGlobalHandlers();

const native = Capacitor.isNativePlatform();
const platform = Capacitor.getPlatform();
const desktop = window.desktop || null;   // приложение для Windows (Electron)
if (desktop) document.documentElement.classList.add('electron');
document.documentElement.classList.add('plat-' + platform);

// ================================================================ утилиты
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isNaN(n) ? 0 : n; };
const tap = (style = ImpactStyle.Light) => { if (native) Haptics.impact({ style }).catch(() => {}); };
const initials = (name) => (name || '?').replace(/[«»"]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const digits = (p) => String(p || '').replace(/\D/g, '');
const telHref = (p) => 'tel:+' + digits(p);
const plural = (n, a, b, c) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
const nf = new Intl.NumberFormat('ru-RU');
const money = (n) => nf.format(Math.round(n || 0)) + ' ' + (API.me()?.currency || '₽');
const fmtPhone = (p) => { const d = digits(p); return d.length === 11 && d[0] === '7' ? `+7 (${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : d ? '+' + d : ''; };
const parseUtc = (s) => (s ? new Date(String(s).replace(' ', 'T') + (String(s).length <= 10 ? '' : 'Z')) : null);
function fmtDate(s) {
  const d = parseUtc(s); if (!d || isNaN(d)) return '';
  const t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === t.toDateString()) return 'Сегодня, ' + hm;
  if (d.toDateString() === y.toDateString()) return 'Вчера, ' + hm;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: d.getFullYear() !== t.getFullYear() ? 'numeric' : undefined }) + ', ' + hm;
}
const fmtDay = (ymd) => (ymd ? new Date(ymd + 'T12:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) : '');
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 6e4); return m < 1 ? 'только что' : m < 60 ? `${m} мин назад` : new Date(ms).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

// ================================================================ статусы заказа (коды сервера)
const ST_COLORS = { accepted: '#3b82f6', diagnostics: '#8b5cf6', waiting_parts: '#f97316', in_repair: '#6366f1', ready: '#16a34a', issued: '#78716c', cancelled: '#dc2626' };
const ST_DEFAULT = [['accepted', 'Принят'], ['diagnostics', 'Диагностика'], ['waiting_parts', 'Ждём запчасть'], ['in_repair', 'В ремонте'], ['ready', 'Готов к выдаче'], ['issued', 'Выдан'], ['cancelled', 'Отменён']];
const statuses = () => (API.me()?.statuses?.length ? API.me().statuses.map((s) => [s.id, s.name]) : ST_DEFAULT).map(([id, name]) => ({ id, name, color: ST_COLORS[id] || '#888' }));
const st = (id) => statuses().find((s) => s.id === id) || { id, name: id, color: '#888' };
const IN_WORK = ['accepted', 'diagnostics', 'waiting_parts', 'in_repair'];
const NEXT = { accepted: 'diagnostics', diagnostics: 'in_repair', waiting_parts: 'in_repair', in_repair: 'ready', ready: 'issued' };
const STEP = { accepted: 0, diagnostics: 1, waiting_parts: 1, in_repair: 2, ready: 3, issued: 4 };
const isOverdue = (o) => IN_WORK.includes(o.status) && o.due_date && o.due_date < todayISO();

// ================================================================ тема
function detectTheme() {
  if (desktop || /Windows NT/.test(navigator.userAgent)) return 'windows';
  if (platform === 'ios' || /iPhone|iPad|iPod/.test(navigator.userAgent)) return 'ios';
  if (/Nothing|A0(59|63|65|69)|A142/.test(navigator.userAgent)) return 'nothing';
  return 'material';
}
const theme = () => getSettings().theme || detectTheme();
const ACCENTS = { teal: 175, blue: 255, violet: 295, green: 145, orange: 50, pink: 350 };
const mq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const s = getSettings();
  const dark = s.scheme === 'dark' || (s.scheme === 'auto' && mq.matches);
  const root = document.documentElement;
  root.dataset.theme = theme();
  root.dataset.scheme = dark ? 'dark' : 'light';
  root.style.setProperty('--hue', ACCENTS[s.accent || (theme() === 'ios' ? 'blue' : 'teal')] ?? 175);
  Glass.apply((s.glass ?? 65) / 100);
  root.classList.toggle('android-glass', platform === 'android' && !!s.androidGlass);
  root.classList.toggle('lg-refract', Glass.canRefract && theme() === 'ios' && (platform !== 'android' || !!s.androidGlass));
  const meta = $('meta[name=theme-color]');
  if (meta) meta.content = getComputedStyle(root).getPropertyValue('--bg').trim() || (dark ? '#000' : '#fff');
  if (desktop) { const cs = getComputedStyle(root); desktop.setTitleBar(cs.getPropertyValue('--bg').trim(), cs.getPropertyValue('--on').trim()); }
  if (native) SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}
mq.addEventListener('change', applyTheme);

// ================================================================ данные с сервера
let navId = 0;
const resState = new Map();
let renderQueued = false;
// Фоновое обновление экрана свежими данными. Если в форме на экране уже что-то вводят — не перерисовываем,
// иначе введённое пропадёт (форма заказа открывается из кэша, а свежие данные приходят через секунду-другую).
const scheduleRender = () => {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; if (!$('main.view form[data-dirty]')) render(false); });
};
document.addEventListener('input', (e) => { const f = e.target.closest?.('main.view form'); if (f) f.dataset.dirty = '1'; }, true);
const withLoc = (path) => {
  const loc = API.isAdmin() ? getSettings().viewLoc : null;
  return loc ? path + (path.includes('?') ? '&' : '?') + 'loc=' + loc : path;
};
// Данные экрана: сразу из кэша, параллельно — свежие с сервера (один раз за переход на экран)
function useRes(path) {
  let s = resState.get(path);
  if (!s) { s = {}; resState.set(path, s); }
  if (s.nav !== navId && !s.loading && API.loggedIn()) {
    s.nav = navId; s.loading = true;
    API.get(path).then((d) => { API.putCache(path, d); s.error = null; })
      .catch((e) => { s.error = e; if (!['offline', 'network', 'timeout', 'auth', 'server_down', 'no_api'].includes(e.kind)) D.report(e, 'Загрузка ' + path.split('?')[0]); })
      .finally(() => { s.loading = false; scheduleRender(); });
  }
  const c = API.cached(path);
  return { data: c?.data, at: c?.at, error: s.error, loading: s.loading };
}
function refresh() { navId++; render(false); }
async function mutate(fn, okText, invalidate = []) {
  try {
    const r = await fn();
    invalidate.forEach((p) => API.invalidate(p));
    if (okText) toast(okText);
    tap(ImpactStyle.Medium);
    refresh();
    return r;
  } catch (e) {
    showError(e);
    throw e;
  }
}
function showError(e) {
  if (e instanceof API.ApiError) {
    if (e.kind === 'auth') return;
    if (e.status === 422 || e.status === 409 || e.status === 403 || e.status === 404 || e.status === 429) { toast(e.message, 4000); return; }
  }
  D.report(e, 'Запрос к серверу');
}

// ================================================================ маршрутизация
const TABS = [
  { id: 'home', title: 'Главная', icon: 'home' },
  { id: 'orders', title: 'Заказы', icon: 'orders' },
  { id: 'leads', title: 'Заявки', icon: 'bell' },
  { id: 'stock', title: 'Склад', icon: 'stock' },
  { id: 'more', title: 'Ещё', icon: 'more' },
];
const ui = { shopTab: 'sales', shopQ: '', shopF: '', saleMonth: todayISO().slice(0, 7), orderFilter: 'active', orderQ: '', clientQ: '', stockQ: '', stockF: '', stockCat: '', leadKind: 'repair', leadF: 'new', month: todayISO().slice(0, 7), expMonth: todayISO().slice(0, 7), newLeads: 0 };
const scrollMem = {};
let lastHash = '';
let navDir = 'none';
const parseRoute = () => (location.hash.replace(/^#\/?/, '') || 'home').split('?')[0].split('/');
const go = (path, replace = false) => { navDir = 'push'; if (replace) location.replace('#/' + path); else location.hash = '#/' + path; };
const back = () => { navDir = 'pop'; history.length > 1 ? history.back() : go('home', true); };

const routes = {
  home: viewHome, orders: viewOrders, leads: viewLeads, stock: viewStock, more: viewMore,
  order: (id, sub) => (id === 'new' ? viewOrderForm(null) : sub === 'edit' ? viewOrderForm(id) : viewOrder(id)),
  clients: viewClients, client: viewClient, expenses: viewExpenses, stats: viewStats, prices: viewPrices, calc: viewCalc, diag: viewDiag, panic: viewPanic,
  shop: viewShop, cabinet: viewCabinet,
};

function render(nav = true) {
  if (nav) navId++;
  const active = document.activeElement;
  const focusId = active?.id && active.tagName === 'INPUT' ? active.id : null;
  const selStart = focusId ? active.selectionStart : null;
  if (!API.loggedIn()) return renderLogin();
  const [name, ...args] = parseRoute();
  const fn = routes[name] || viewHome;
  let v;
  try { v = fn(...args); }
  catch (err) { v = { title: 'Ошибка', html: D.errorScreen(err), tab: TABS.some((t) => t.id === name) ? name : 'home' }; }
  const isRoot = TABS.some((t) => t.id === name);
  const tab = v.tab || name;
  const hash = location.hash;
  const same = hash === lastHash;
  if (!same && lastHash) scrollMem[lastHash] = document.scrollingElement.scrollTop;

  $('#app').innerHTML = `
    <div class="ptr" id="ptr">${icon('refresh', 22)}</div>
    <header class="appbar ${isRoot ? 'root' : 'sub'}">
      <div class="appbar-row">
        ${!isRoot ? `<button class="icon-btn back-btn" data-act="back" aria-label="Назад">${icon('back')}</button>` : '<span class="appbar-spacer"></span>'}
        <div class="appbar-title">${esc(v.title)}</div>
        <div class="appbar-actions">${v.actions || ''}</div>
      </div>
      <div class="large-title"><h1>${v.titleHtml || esc(v.title)}</h1>${v.subtitle ? `<div class="subtitle">${v.subtitle}</div>` : ''}</div>
    </header>
    <main class="view ${same ? '' : 'anim-' + navDir}">${v.html}</main>
    ${v.fab ? `<button class="fab" data-act="${v.fab.act}" ${v.fab.data || ''}>${icon('plus')}<span>${esc(v.fab.label)}</span></button>` : ''}
    <nav class="tabbar" role="tablist"><div class="side-head"><img class="side-logo" src="icon-256.png" alt=""><span><b>${esc(API.me()?.shop?.shop_name || 'Ремонт CRM')}</b><small>${esc(API.me()?.user?.name || '')}</small></span></div>
      <button class="side-new" data-act="open" data-href="order/new">${icon('plus', 20)}<span>Новый заказ</span></button>
      <div class="tabbar-inner"><span class="tab-glow" hidden></span>
      ${TABS.map((t) => `<button class="tab ${t.id === tab ? 'active' : ''}" data-act="tab" data-tab="${t.id}" role="tab" aria-selected="${t.id === tab}">
        <span class="tab-ic">${icon(t.icon)}${t.id === 'leads' && ui.newLeads ? `<b class="tab-badge">${ui.newLeads > 99 ? '99+' : ui.newLeads}</b>` : ''}${t.id === 'more' && Upd.hasUpdate() ? '<i class="tab-dot" title="Доступно обновление"></i>' : ''}</span><span class="tab-label">${t.title}</span></button>`).join('')}
    </div>
      <div class="side-extra">${[['clients', 'clients', 'Клиенты'], ['shop', 'store', 'Магазин'], ['stats', 'chart', 'Статистика'], ['expenses', 'cash', 'Расходы'], ['prices', 'list', 'Прайс'], ['calc', 'calc', 'Калькулятор'], ['panic', 'panic', 'Panic-логи iPhone'], ['cabinet', 'globe', 'Кабинет сайта'], ['diag', 'pulse', 'Диагностика']].map(([r, ic, l]) =>
        `<button class="tab ${name === r ? 'active' : ''}" data-act="open" data-href="${r}"><span class="tab-ic">${icon(ic)}</span><span class="tab-label">${l}</span></button>`).join('')}</div>
    </nav>`;
  document.body.classList.toggle('has-fab', !!v.fab);
  document.body.classList.remove('login-mode');
  if (!same) document.scrollingElement.scrollTop = navDir === 'push' ? 0 : scrollMem[hash] || 0;
  lastHash = hash; navDir = 'none';
  onScroll();
  Glass.mount(!same || nav);
  if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); try { el.setSelectionRange(selStart, selStart); } catch {} } }
  try { const r = v.mount?.(); if (r?.catch) r.catch((e) => D.report(e, 'Подготовка экрана')); } catch (err) { D.report(err, 'Подготовка экрана'); }
}
function onScroll() { $('.appbar')?.classList.toggle('scrolled', document.scrollingElement.scrollTop > 28); }
addEventListener('scroll', onScroll, { passive: true });
addEventListener('hashchange', () => { if (navDir === 'none') navDir = 'pop'; closeSheet(true); render(); });

// потянуть вниз — обновить
(() => {
  let y0 = null, dy = 0;
  addEventListener('touchstart', (e) => { y0 = document.scrollingElement.scrollTop <= 0 && !sheetEl && API.loggedIn() ? e.touches[0].clientY : null; dy = 0; }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    const p = $('#ptr'); if (p) { p.style.transform = `translate(-50%, ${Math.min(dy, 110) - 50}px) rotate(${dy * 2}deg)`; p.style.opacity = Math.min(dy / 80, 1); }
  }, { passive: true });
  addEventListener('touchend', () => {
    const p = $('#ptr');
    if (p) { p.style.transform = ''; p.style.opacity = ''; }
    if (y0 != null && dy > 80) { tap(); refresh(); toast('Обновляю…', 900); }
    y0 = null;
  });
})();

// ================================================================ компоненты
const badge = (id) => { const s = st(id); return `<span class="badge" style="--c:${s.color}"><i></i>${esc(s.name)}</span>`; };
const empty = (ic, text) => `<div class="empty">${icon(ic, 40)}<p>${text}</p></div>`;
const section = (title, body, extra = '') => `<section class="section"><div class="section-h"><h2>${title}</h2>${extra}</div>${body}</section>`;
const row = ({ icon: ic, title, sub, end, act, data = '', cls = '' }) =>
  `<${act ? 'button' : 'div'} class="row ${cls}" ${act ? `data-act="${act}"` : ''} ${data}>
    ${ic ? `<span class="row-ic">${ic}</span>` : ''}
    <span class="row-main"><span class="row-title">${title}</span>${sub ? `<span class="row-sub">${sub}</span>` : ''}</span>
    ${end !== undefined && end !== '' ? `<span class="row-end">${end}</span>` : ''}${act ? `<span class="row-chev">${icon('chevron', 18)}</span>` : ''}
  </${act ? 'button' : 'div'}>`;
const list = (rows) => `<div class="list">${rows.filter(Boolean).join('')}</div>`;
const field = (label, input, hint = '') => `<label class="field"><span class="field-label">${label}</span>${input}${hint ? `<span class="field-hint">${hint}</span>` : ''}</label>`;
const inp = (name, value = '', attrs = '') => `<input class="input" name="${name}" value="${esc(value)}" ${attrs}>`;
const area = (name, value = '', rows = 2, attrs = '') => `<textarea class="input" name="${name}" rows="${rows}" ${attrs}>${esc(value)}</textarea>`;
const chips = (name, options, value) => `<div class="chips" data-chips="${name}">${options.map((o) => {
  const [v, l] = Array.isArray(o) ? o : [o, o];
  return `<button type="button" class="chip ${String(v) === String(value) ? 'on' : ''}" data-act="chip" data-v="${esc(v)}">${esc(l)}</button>`;
}).join('')}<input type="hidden" name="${name}" value="${esc(value ?? '')}"></div>`;
const toggle = (name, label, checked, disabled = false, hint = '') => `<label class="switch-row ${disabled ? 'disabled' : ''}"><span><span class="row-title">${label}</span>${hint ? `<span class="row-sub">${hint}</span>` : ''}</span>
  <input type="checkbox" class="switch" name="${name}" value="1" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}></label>`;
const skeleton = (n = 4) => `<div class="cards">${Array.from({ length: n }, () => '<div class="card skel"><i></i><i></i><i></i></div>').join('')}</div>`;
function stateBlock(r, fn, n = 4) {
  if (r.data) return (r.error ? offlineBanner(r) : '') + fn(r.data);
  if (r.error) return errorBlock(r.error);
  return skeleton(n);
}
function offlineBanner(r) {
  const off = ['offline', 'network', 'timeout', 'server_down'].includes(r.error.kind);
  return `<button class="net-banner" data-act="reload">${icon(off ? 'cloudOff' : 'alert', 18)}<span><b>${off ? 'Нет связи с сервером' : 'Не удалось обновить'}</b> · данные от ${ago(r.at)}<br><small>${esc(r.error.message)}</small></span></button>`;
}
function errorBlock(e) {
  const kindIcon = { offline: 'cloudOff', network: 'cloudOff', timeout: 'clock', no_api: 'server', server_down: 'server', forbidden: 'lock' }[e.kind] || 'alert';
  return `<div class="crash"><div class="crash-ic">${icon(kindIcon, 30)}</div><h2>Не удалось загрузить</h2>
    <p class="crash-reason">${esc(e.message || String(e))}</p>
    <div class="btn-col"><button class="btn filled block" data-act="reload">${icon('refresh', 20)} Повторить</button>
    <button class="btn tonal block" data-act="open" data-href="diag">Диагностика</button></div></div>`;
}
const showLoc = () => (API.me()?.locations?.length || 0) > 1;
// Кусок заметки вокруг найденного: в списке видно, почему заказ нашёлся
function noteHit(note, q) {
  q = (q || '').trim(); note = String(note || '').replace(/\s+/g, ' ');
  const i = q ? note.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return '';
  const a = Math.max(0, i - 40), b = Math.min(note.length, i + q.length + 40);
  return (a ? '…' : '') + esc(note.slice(a, i)) + '<mark>' + esc(note.slice(i, i + q.length)) + '</mark>' + esc(note.slice(i + q.length, b)) + (b < note.length ? '…' : '');
}
function orderCard(o, q = '') {
  const hit = typeof q === 'string' && q ? noteHit(o.master_note, q) : '';
  return `<button class="card order-card" data-act="open" data-href="order/${o.id}">
    <div class="oc-top"><span class="oc-num">№${o.id}</span>${badge(o.status)}</div>
    <div class="oc-device">${esc(o.device)}</div>
    <div class="oc-defect">${esc(o.problem)}</div>
    ${hit ? `<div class="oc-note">${icon('lock', 14)}<span>${hit}</span></div>` : ''}
    <div class="oc-bottom"><span>${esc(o.client_name || '')}</span><span class="oc-sum">${o.price ? money(o.price) : ''}</span></div>
    <div class="oc-meta">${icon('clock', 14)} ${fmtDate(o.created_at)}${showLoc() && o.location_name ? ' · ' + esc(o.location_name) : ''}${isOverdue(o) ? ' · <b class="danger">просрочен</b>' : ''}</div>
  </button>`;
}

// ================================================================ вход
function renderLogin() {
  const a = API.getAuth();
  const reason = sessionStorage.authReason || '';
  document.body.classList.add('login-mode');
  $('#app').innerHTML = `<div class="login">
    <img class="login-logo" src="icon-512.png" alt="">
    <h1>Ремонт CRM</h1>
    <p class="login-sub">Вход в CRM мастерской</p>
    ${reason ? `<div class="diag-fix">${esc(reason)}</div>` : ''}
    <form id="login-form" class="form card form-card" autocomplete="on">
      ${field('Сайт CRM', inp('server', a.server.replace(/^https:\/\//, ''), 'inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" required'))}
      ${field('Логин', inp('login', a.lastLogin || '', 'autocapitalize="off" autocorrect="off" autocomplete="username" placeholder="admin"'))}
      ${field('Пароль', inp('password', '', 'type="password" autocomplete="current-password" required'))}
      <div id="login-err"></div>
      <button class="btn filled block lg" id="login-btn">Войти</button>
      <button type="button" class="btn text block" id="ping-btn">${icon('pulse', 20)} Проверить связь с сайтом</button>
    </form>
    <p class="about">Логин и пароль — те же, что для входа на сайте в /admin.<br>Мастер видит заказы своей точки, администратор — все.</p>
    <button class="link" data-act="open-diag-login">Диагностика</button>
  </div>`;
  const f = $('#login-form'), err = $('#login-err'), btn = $('#login-btn');
  const showErr = (e) => { err.innerHTML = `<div class="diag-fix">${esc(e.message)}</div>`; };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    btn.disabled = true; btn.textContent = 'Вхожу…'; err.innerHTML = '';
    try {
      await API.login(f.server.value, f.login.value.trim(), f.password.value);
      delete sessionStorage.authReason;
      tap(ImpactStyle.Medium);
      startPolling();
      if (getSettings().notify) startPush();
      const pending = sessionStorage.pendingRoute; delete sessionStorage.pendingRoute;
      lastHash = ''; location.hash = '#/' + (pending || 'home'); render();
      setTimeout(autoUpdateCheck, 3000);
    } catch (ex) { showErr(ex); if (!(ex instanceof API.ApiError)) D.report(ex, 'Вход'); }
    finally { btn.disabled = false; btn.textContent = 'Войти'; }
  });
  $('#ping-btn').onclick = async () => {
    err.innerHTML = '<div class="field-hint">Проверяю…</div>';
    try {
      const r = await API.ping(f.server.value);
      err.innerHTML = `<div class="ok-box">${icon('check', 16)} Связь есть: «${esc(r.data.shop_name)}», ответ за ${r.ms} мс, API v${r.data.api}.</div>`;
    } catch (ex) { showErr(ex); }
  };
}
API.onAuthChange(() => {
  if (!API.loggedIn() && API.getAuth().expired) { sessionStorage.authReason = API.getAuth().expired; stopPolling(); render(); }
});

// ================================================================ Главная
function locLabel() {
  const loc = API.isAdmin() && getSettings().viewLoc;
  if (!loc) return '';
  const l = API.me()?.report_locations?.find((x) => x.id === loc);
  return l ? ` · <b>${esc(l.name)}</b>` : '';
}
function viewHome() {
  const r = useRes(withLoc('/dashboard'));
  const m = API.me();
  const hour = new Date().getHours();
  const hello = hour < 6 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер';
  if (r.data) ui.newLeads = r.data.new_leads_total;
  return {
    title: 'Главная',
    titleHtml: esc(m?.shop?.shop_name || 'Мастерская'),
    subtitle: `${hello}, ${esc(m?.user?.name || '')} · ${new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}${locLabel()}`,
    actions: `<button class="icon-btn" data-act="scan" aria-label="Сканировать QR заказа">${icon('scan')}</button>
      <button class="icon-btn" data-act="search-orders" aria-label="Поиск">${icon('search')}</button>`,
    html: stateBlock(r, (d) => `
      <div class="tiles">
        <button class="tile tile-a" data-act="filter-orders" data-f="in_work"><span class="tile-label">В работе</span><span class="tile-num">${d.in_work}</span><span class="tile-sub">${plural(d.in_work, 'заказ', 'заказа', 'заказов')}</span></button>
        <button class="tile tile-b" data-act="filter-orders" data-f="ready"><span class="tile-label">Готовы</span><span class="tile-num">${d.ready_count}</span><span class="tile-sub">к выдаче</span></button>
        <button class="tile tile-c wide" data-act="open" data-href="stats"><span class="tile-label">Выручка после расходов · ${esc((d.month.label || '').toLowerCase())}</span><span class="tile-num">${money(d.month.total_revenue)}</span>
          <span class="tile-sub">прибыль ${money(d.month.total_profit)} · сегодня выдано ${d.today.issued}, принято ${d.today.accepted}</span></button>
      </div>
      <div class="quick">
        <button class="quick-btn" data-act="open" data-href="order/new">${icon('plus')}<span>Заказ</span></button>
        <button class="quick-btn" data-act="tab" data-tab="leads">${icon('bell')}<span>Заявки${d.new_leads_total ? ` <b class="count-dot">${d.new_leads_total}</b>` : ''}</span></button>
        <button class="quick-btn" data-act="new-expense">${icon('cash')}<span>Расход</span></button>
        <button class="quick-btn" data-act="open" data-href="clients">${icon('clients')}<span>Клиенты</span></button>
      </div>
      ${d.new_leads.length ? section(`Новые заявки · ${d.new_leads_total}`, `<div class="cards">${d.new_leads.slice(0, 3).map((l) => { leadsCache.set(l.id, l); return leadCard(l); }).join('')}</div>`, `<button class="link" data-act="tab" data-tab="leads">Все</button>`) : ''}
      ${d.overdue.length || d.low_parts.length || d.expenses_pending ? section('Требует внимания', list([
        ...d.overdue.map((o) => row({ icon: icon('alert'), title: `№${o.id} · ${esc(o.device)}`, sub: `Срок был ${fmtDay(o.due_date)} · ${esc(o.client_name)}`, act: 'open', data: `data-href="order/${o.id}"`, cls: 'warn' })),
        d.expenses_pending ? row({ icon: icon('cash'), title: `Расходы ждут подтверждения: ${d.expenses_pending}`, act: 'open', data: 'data-href="expenses"', cls: 'warn' }) : '',
        ...d.low_parts.slice(0, 5).map((p) => row({ icon: icon('stock'), title: esc(p.name), sub: `Осталось ${p.qty} шт · минимум ${p.min_qty}`, act: 'edit-part', data: `data-id="${p.id}"`, cls: p.qty === 0 ? 'warn' : '' })),
      ])) : ''}
      ${section('Готовы к выдаче', d.ready_orders.length ? `<div class="cards">${d.ready_orders.map(orderCard).join('')}</div>` : empty('check', 'Нет готовых заказов'),
        d.ready_count > d.ready_orders.length ? `<button class="link" data-act="filter-orders" data-f="ready">Все</button>` : '')}`),
  };
}

// ================================================================ Заказы
function viewOrders() {
  const q = ui.orderQ.trim();
  const r = useRes(withLoc(`/orders?status=${ui.orderFilter}${q ? '&q=' + encodeURIComponent(q) : ''}`));
  const filters = [['active', 'Активные'], ['in_work', 'В работе'], ...statuses().map((s) => [s.id, s.name]), ['all', 'Все']];
  return {
    title: 'Заказы',
    subtitle: r.data ? `${r.data.items.length} ${plural(r.data.items.length, 'заказ', 'заказа', 'заказов')}${locLabel()}` : 'Загрузка…',
    fab: { act: 'open', label: 'Новый заказ', data: 'data-href="order/new"' },
    html: `<div class="search">${icon('search', 20)}<input type="search" id="q-orders" placeholder="№, телефон, имя, модель, IMEI, заметка" value="${esc(ui.orderQ)}" enterkeyhint="search"><button class="icon-btn sm search-scan" data-act="scan" aria-label="Сканировать QR заказа">${icon('scan', 20)}</button></div>
      <div class="chips scroll">${filters.map(([v, l]) => `<button class="chip ${v === ui.orderFilter ? 'on' : ''}" data-act="filter-orders" data-f="${v}" data-stay="1">${esc(l)}</button>`).join('')}</div>
      ${stateBlock(r, (d) => `<div class="cards">${d.items.map((o) => orderCard(o, q)).join('') || empty('orders', q ? 'Ничего не найдено' : 'Здесь пока пусто')}</div>`)}`,
    mount() {
      const el = $('#q-orders'); let t;
      el.addEventListener('input', () => {
        clearTimeout(t);
        // ручной сканер штрихкодов на компьютере «печатает» ссылку из QR в поле поиска — сразу открываем заказ
        const id = /\/q\/\d+\./.test(el.value) ? Scan.orderIdFrom(el.value) : null;
        if (id) { el.value = ''; ui.orderQ = ''; go('order/' + id); return; }
        t = setTimeout(() => { ui.orderQ = el.value; render(); }, 350);
      });
      if (sessionStorage.focusSearch) { delete sessionStorage.focusSearch; el.focus(); }
    },
  };
}

// ================================================================ Карточка заказа
function viewOrder(id) {
  const r = useRes('/orders/' + id);
  const o = r.data;
  if (!o) return { title: `Заказ №${id}`, tab: 'orders', html: stateBlock(r, () => '', 3) };
  ui.order = o;
  const s = st(o.status);
  const next = NEXT[o.status];
  const step = o.status === 'cancelled' ? -1 : STEP[o.status] ?? 0;
  const ph = digits(o.client_phone);
  return {
    title: `Заказ №${o.id}`, tab: 'orders',
    subtitle: `${fmtDate(o.created_at)}${o.location_name && showLoc() ? ' · ' + esc(o.location_name) : ''}${o.manager ? ' · ' + esc(o.manager.name || o.manager.login) : ''}`,
    actions: `<button class="icon-btn" data-act="docs" aria-label="Документы">${icon('printer')}</button>
      <button class="icon-btn" data-act="open" data-href="order/${o.id}/edit" aria-label="Изменить">${icon('edit')}</button>`,
    html: (r.error ? offlineBanner(r) : '') + `
    <div class="card status-card" style="--c:${s.color}">
      <div class="sc-head"><div><div class="sc-label">Статус</div><div class="sc-name">${esc(s.name)}</div></div>
        <button class="btn tonal" data-act="status">Изменить</button></div>
      <div class="steps">${[0, 1, 2, 3, 4].map((i) => `<span class="step ${i <= step ? 'done' : ''}"></span>`).join('')}</div>
      ${next ? `<button class="btn filled block" data-act="status" data-s="${next}">${icon('check', 20)} ${next === 'issued' ? 'Выдать клиенту' : esc(st(next).name)}</button>` : ''}
    </div>

    ${section('Клиент', `<div class="card person">
      <button class="person-main" data-act="open" data-href="client/${o.client_id}"><span class="avatar">${initials(o.client_name)}</span>
        <span><span class="row-title">${esc(o.client_name)}${o.client_has_tg ? ` <span class="tg-mark" title="Подключён к Telegram">${icon('send', 14)}</span>` : ''}</span><span class="row-sub">${fmtPhone(o.client_phone)}</span></span></button>
      <div class="person-actions">
        <a class="icon-btn tonal" href="tel:+${ph}" aria-label="Позвонить">${icon('phone')}</a>
        <button class="icon-btn tonal" data-act="notify" aria-label="Сообщение">${icon('message')}</button>
      </div></div>`)}

    ${section('Устройство', list([
      row({ icon: icon('device'), title: esc(o.device), sub: o.imei ? 'IMEI / SN: <span class="mono">' + esc(o.imei) + '</span>' : '' }),
      o.device_password ? row({ icon: icon('key'), title: 'Пароль устройства', end: `<b class="mono">${esc(o.device_password)}</b>` }) : '',
      row({ title: 'Неисправность', sub: esc(o.problem) }),
      o.diagnosis ? row({ title: 'Диагностика', sub: esc(o.diagnosis) }) : '',
      o.appearance ? row({ title: 'Внешний вид', sub: esc(o.appearance) }) : '',
      o.due_date ? row({ title: 'Срок', end: `<span class="${isOverdue(o) ? 'danger' : ''}">${fmtDay(o.due_date)}</span>` }) : '',
      row({ title: 'Гарантия', end: `${o.warranty_days} дн.${o.warranty_until ? ' · до ' + esc(o.warranty_until) : ''}` }),
      o.master_note ? row({ icon: icon('lock'), title: 'Заметка мастера', sub: esc(o.master_note) }) : '',
    ]))}

    ${section('Оплата', `<div class="card money">
      <div class="money-row"><span>Стоимость</span><b>${o.price ? money(o.price) : '<span class="danger">не указана</span>'}</b></div>
      <div class="money-row"><span>Предоплата</span><span>${money(o.prepayment)}</span></div>
      <div class="money-row big ${o.due > 0 ? 'due' : ''}"><span>К оплате</span><b>${money(o.due)}</b></div>
      <button class="btn tonal block" data-act="edit-money">${icon('edit', 20)} Цена и предоплата</button>
    </div>`)}

    ${section('Запчасти со склада', (o.parts.length ? list(o.parts.map((p) => row({
      icon: icon('chip'), title: esc(p.name), sub: `${p.qty} шт × ${money(p.cost)}`,
      end: `<b>${money(p.qty * p.cost)}</b><button class="icon-btn sm" data-act="rm-part" data-id="${p.id}" aria-label="Вернуть на склад">${icon('close', 18)}</button>`,
    }))) : '') + `<button class="btn outlined block mt" data-act="add-part">${icon('chip', 20)} Списать со склада</button>`)}

    ${section('Доп. затраты', (o.expenses.length ? list(o.expenses.map((e) => row({
      icon: icon(e.kind === 'outsource' ? 'user' : 'wrench'), title: esc(e.title), sub: esc(API.me()?.expense_kinds?.[e.kind] || e.kind),
      end: `<b>${money(e.amount)}</b><button class="icon-btn sm" data-act="rm-expense" data-id="${e.id}" aria-label="Удалить">${icon('close', 18)}</button>`,
    }))) : '') + `<button class="btn outlined block mt" data-act="add-expense">${icon('plus', 20)} Запчасть без склада или аутсорс</button>
      <div class="card money mt">
        <div class="money-row muted"><span>Себестоимость</span><span>${money(o.costs.total)}</span></div>
        <div class="money-row"><span>Прибыль заказа</span><b class="${o.profit >= 0 ? 'pos' : 'neg'}">${money(o.profit)}</b></div>
        ${o.manager_salary !== undefined ? `<div class="money-row muted"><span>Менеджеру (${o.manager_pct}%)</span><span>${money(o.manager_salary)}</span></div>` : ''}
      </div>`)}

    ${section('История', `<div class="timeline">${o.events.map((h) => `<div class="tl-item" style="--c:${st(h.status).color}"><i></i><div><div>${esc(st(h.status).name)}${h.comment ? ' — ' + esc(h.comment) : ''}</div><div class="row-sub">${fmtDate(h.created_at)}</div></div></div>`).join('')}</div>`)}

    ${API.isAdmin() ? `<button class="btn text danger block" data-act="del-order">${icon('trash', 20)} Удалить заказ</button>` : ''}`,
  };
}

// ================================================================ Форма заказа
const COMMON_DEFECTS = ['Разбит экран', 'Не заряжается', 'Не включается', 'Быстро садится', 'После воды', 'Нет звука', 'Не работает камера', 'Замена АКБ'];
function viewOrderForm(id) {
  const m = API.me();
  const admin = API.isAdmin();
  let o = null;
  if (id) {
    const r = useRes('/orders/' + id);
    if (!r.data) return { title: 'Изменить заказ', tab: 'orders', html: stateBlock(r, () => '', 2) };
    o = r.data;
  }
  let pre = {};
  try { pre = !o && sessionStorage.orderPrefill ? JSON.parse(sessionStorage.orderPrefill) : {}; } catch {}
  const v = o || { warranty_days: m?.shop?.warranty_days || 30, due_date: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10), ...pre };
  const locs = m?.locations || [];
  const locId = v.location_id || getSettings().deviceLoc || m?.user?.location_id || locs[0]?.id;
  return {
    title: o ? `Изменить №${o.id}` : 'Новый заказ', tab: 'orders',
    subtitle: pre.lead_id ? `Из заявки №${pre.lead_id}` : '',
    actions: `<button class="btn filled sm" form="order-form">Сохранить</button>`,
    html: `<form id="order-form" class="form" autocomplete="off">
      ${o ? '' : section('Клиент', `<div class="card form-card">
        ${field('Телефон', inp('client_phone', v.client_phone ? fmtPhone(v.client_phone) : '', 'type="tel" inputmode="tel" required placeholder="+7 900 000-00-00"'), '<span id="client-hint"></span>')}
        ${field('Имя', inp('client_name', v.client_name, 'placeholder="Для нового клиента"'))}
      </div>`)}
      ${section('Устройство', `<div class="card form-card">
        ${field('Марка и модель', inp('device', v.device, 'required placeholder="Samsung Galaxy A52" list="brands"'))}
        <datalist id="brands">${['Apple iPhone ', 'Samsung Galaxy ', 'Xiaomi Redmi ', 'Xiaomi Poco ', 'Huawei ', 'Honor ', 'Realme ', 'Tecno ', 'Infinix ', 'Google Pixel ', 'Nothing Phone '].map((b) => `<option value="${b}">`).join('')}</datalist>
        ${field('IMEI / серийный номер', inp('imei', v.imei, 'inputmode="numeric"'))}
        ${field('Пароль устройства', inp('device_password', v.device_password, 'maxlength="60" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="PIN, пароль или ключ: 1-4-7-8-9"'), 'Печатается на наклейке с QR-кодом, в квитанцию не попадает')}
        <button type="button" class="btn tonal block" data-act="price-pick">${icon('list', 20)} Подобрать по прайсу</button>
      </div>`)}
      ${section('Неисправность', `<div class="card form-card">
        <div class="chips">${COMMON_DEFECTS.map((x) => `<button type="button" class="chip" data-act="append" data-v="${x}">${x}</button>`).join('')}</div>
        ${field('Со слов клиента', area('problem', v.problem, 3, 'required'))}
        ${field('Внешний вид', inp('appearance', v.appearance, 'placeholder="Царапины, сколы, следы вскрытия"'))}
        ${field('Диагностика', area('diagnosis', v.diagnosis, 2))}
      </div>`)}
      ${section('Условия', `<div class="card form-card">
        <div class="grid2">${field('Стоимость, ₽', inp('price', v.price || '', 'inputmode="decimal"'))}${field('Предоплата, ₽', inp('prepayment', v.prepayment || '', 'inputmode="decimal"'))}</div>
        <div class="grid2">${field('Срок готовности', inp('due_date', v.due_date, 'type="date"'))}${field('Гарантия, дней', inp('warranty_days', v.warranty_days, 'inputmode="numeric"'))}</div>
        ${locs.length > 1 && (!o || admin) ? field('Точка', `<select class="input" name="location_id">${locs.map((l) => `<option value="${l.id}" ${l.id === locId ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>`) : ''}
        ${admin && m.managers?.length ? `<div class="grid2">${field('Менеджер', `<select class="input" name="manager_id"><option value="">— нет —</option>${m.managers.map((u) => `<option value="${u.id}" ${u.id === (o ? o.manager_id : m.user.id) ? 'selected' : ''}>${esc(u.name || u.login)}</option>`).join('')}</select>`)}
          ${field('% от прибыли', inp('manager_pct', o ? o.manager_pct ?? '' : '', 'inputmode="decimal" placeholder="по умолчанию"'))}</div>` : ''}
        ${field('Заметка мастера', area('master_note', v.master_note, 2), 'Клиент её не видит')}
      </div>`)}
      <button class="btn filled block lg">${o ? 'Сохранить изменения' : 'Принять в ремонт'}</button>
    </form>`,
    mount() {
      const f = $('#order-form');
      if (!o) {
        const hint = $('#client-hint'); let t;
        const check = () => {
          clearTimeout(t);
          const d = digits(f.client_phone.value);
          if (d.length < 10) { hint.textContent = ''; return; }
          t = setTimeout(async () => {
            try {
              const { client } = await API.get('/clients/lookup?phone=' + d);
              hint.textContent = client ? `Клиент в базе: ${client.name}` : 'Новый клиент';
              if (client && !f.client_name.value) f.client_name.value = client.name;
            } catch { hint.textContent = ''; }
          }, 350);
        };
        f.client_phone.addEventListener('input', check); check();
      }
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(f));
        ['price', 'prepayment', 'warranty_days'].forEach((k) => { if (k in data) data[k] = num(data[k]); });
        if (!data.location_id && locId) data.location_id = locId;
        if (pre.lead_id && !o) data.lead_id = pre.lead_id;
        const btn = $('button.lg', f); btn.disabled = true;
        try {
          if (o) {
            const res = await API.put('/orders/' + o.id, { ...o, ...data });
            API.putCache('/orders/' + o.id, res); API.invalidate('/orders?');
            toast('Сохранено'); back();
          } else {
            const res = await API.post('/orders', data);
            delete sessionStorage.orderPrefill;
            API.putCache('/orders/' + res.id, res);
            API.invalidate('/orders'); API.invalidate('/dashboard'); API.invalidate('/leads');
            tap(ImpactStyle.Medium);
            toast(`Заказ №${res.id} создан`);
            go('order/' + res.id, true);
          }
        } catch (err) { showError(err); }
        finally { btn.disabled = false; }
      });
    },
  };
}

// ================================================================ Заявки
const LEAD_ST = { new: 'Новая', processed: 'Обработана', cancelled: 'Отклонена', reserved: 'Резерв', sold: 'Продана' };
const LEAD_COLORS = { new: '#3b82f6', processed: '#16a34a', cancelled: '#78716c', reserved: '#f59e0b', sold: '#16a34a' };
const leadsCache = new Map();
function leadCard(l) {
  const shop = l.kind === 'shop';
  return `<div class="card lead-card">
    <div class="oc-top"><span class="oc-num">${shop ? 'Покупка' : 'Заявка'} №${l.id}</span><span class="badge" style="--c:${LEAD_COLORS[l.status] || '#888'}"><i></i>${LEAD_ST[l.status] || esc(l.status)}</span></div>
    <div class="oc-device">${esc(l.name)}</div>
    <a class="lead-phone" href="tel:+${digits(l.phone)}">${icon('phone', 16)} ${fmtPhone(l.phone)}</a>
    ${l.device ? `<div class="oc-defect"><b>${esc(l.device)}</b></div>` : ''}${l.problem ? `<div class="oc-defect">${esc(l.problem)}</div>` : ''}
    <div class="oc-meta">${icon('clock', 14)} ${fmtDate(l.created_at)} · ${l.source === 'telegram' ? 'Telegram' : l.source === 'site' ? 'сайт' : esc(l.source)}${l.location_name && showLoc() ? ' · ' + esc(l.location_name) : ''}</div>
    ${!shop ? `<div class="btn-row">
      ${l.status === 'new' ? `<button class="btn filled sm" data-act="lead-order" data-id="${l.id}">${icon('plus', 18)} Заказ</button>
        <button class="btn tonal sm" data-act="lead-status" data-id="${l.id}" data-s="processed">Обработана</button>
        <button class="btn outlined sm" data-act="lead-status" data-id="${l.id}" data-s="cancelled">Отклонить</button>`
      : l.order_id ? `<button class="btn tonal sm" data-act="open" data-href="order/${l.order_id}">Заказ №${l.order_id}</button>` : `<button class="btn tonal sm" data-act="lead-status" data-id="${l.id}" data-s="new">Вернуть в новые</button>`}
    </div>` : `<div class="btn-row">
      ${l.status === 'new' ? `<button class="btn filled sm" data-act="shop-sell" data-id="${l.id}">${icon('cash', 18)} Продать</button>
        <button class="btn tonal sm" data-act="shop-lead" data-a="reserve" data-id="${l.id}">Резерв</button>
        <button class="btn outlined sm" data-act="shop-lead" data-a="cancel" data-id="${l.id}">Отклонить</button>`
      : l.status === 'reserved' ? `<button class="btn filled sm" data-act="shop-sell" data-id="${l.id}">${icon('cash', 18)} Продать</button>
        <button class="btn outlined sm" data-act="shop-lead" data-a="cancel" data-id="${l.id}">Снять резерв</button>`
      : l.status === 'cancelled' ? `<button class="btn tonal sm" data-act="shop-lead" data-a="reopen" data-id="${l.id}">Вернуть в новые</button>` : ''}
    </div>`}
  </div>`;
}
function viewLeads() {
  const flts = ui.leadKind === 'shop' ? [['new', 'Новые'], ['reserved', 'Резерв'], ['sold', 'Проданы'], ['cancelled', 'Отклонены'], ['all', 'Все']] : [['new', 'Новые'], ['processed', 'Обработаны'], ['cancelled', 'Отклонены'], ['all', 'Все']];
  if (!flts.some(([v]) => v === ui.leadF)) ui.leadF = 'new';
  const r = useRes(withLoc(`/leads?k=${ui.leadKind}&f=${ui.leadF}`));
  if (r.data) { r.data.items.forEach((l) => leadsCache.set(l.id, l)); ui.newLeads = r.data.counts.repair || 0; }
  const c = r.data?.counts || {};
  return {
    title: 'Заявки',
    subtitle: 'С сайта и из Telegram-бота' + locLabel(),
    html: `<div class="segmented">
        <button class="${ui.leadKind === 'repair' ? 'on' : ''}" data-act="lead-kind" data-v="repair">Ремонт${c.repair ? ` <b>${c.repair}</b>` : ''}</button>
        <button class="${ui.leadKind === 'shop' ? 'on' : ''}" data-act="lead-kind" data-v="shop">Магазин${c.shop ? ` <b>${c.shop}</b>` : ''}</button></div>
      <div class="chips scroll">${flts.map(([v, l]) => `<button class="chip ${v === ui.leadF ? 'on' : ''}" data-act="lead-filter" data-v="${v}">${l}</button>`).join('')}</div>
      ${ui.leadKind === 'shop' ? `<button class="link" data-act="open" data-href="shop">Продажи и товары магазина →</button>` : ''}
      ${stateBlock(r, (d) => `<div class="cards">${d.items.map(leadCard).join('') || empty('bell', 'Заявок нет')}</div>`)}`,
  };
}

// ================================================================ Клиенты
function viewClients() {
  const q = ui.clientQ.trim();
  const r = useRes('/clients?q=' + encodeURIComponent(q));
  return {
    title: 'Клиенты', tab: 'more',
    fab: { act: 'new-client', label: 'Клиент' },
    html: `<div class="search">${icon('search', 20)}<input type="search" id="q-clients" placeholder="Имя или телефон" value="${esc(ui.clientQ)}"></div>
      ${stateBlock(r, (d) => d.items.length ? list(d.items.map((c) => row({
        icon: `<span class="avatar">${initials(c.name)}</span>`, title: esc(c.name) + (c.has_tg ? ` <span class="tg-mark">${icon('send', 13)}</span>` : ''),
        sub: fmtPhone(c.phone), end: c.orders_count ? `<span class="count">${c.orders_count}</span>` : '', act: 'open', data: `data-href="client/${c.id}"`,
      }))) : empty('clients', q ? 'Никого не нашли' : 'Клиентов пока нет'))}`,
    mount() { const el = $('#q-clients'); let t; el.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { ui.clientQ = el.value; render(); }, 350); }); },
  };
}
function viewClient(id) {
  const r = useRes('/clients/' + id);
  const c = r.data;
  if (!c) return { title: 'Клиент', tab: 'more', html: stateBlock(r, () => '', 2) };
  ui.client = c;
  const ph = digits(c.phone);
  return {
    title: c.name, tab: 'more', subtitle: fmtPhone(c.phone) + (c.has_tg ? ' · Telegram подключён' : ''),
    actions: `<button class="icon-btn" data-act="edit-client" aria-label="Изменить">${icon('edit')}</button>`,
    html: (r.error ? offlineBanner(r) : '') + `<div class="btn-row contact">
        <a class="btn tonal" href="tel:+${ph}">${icon('phone', 20)} Позвонить</a>
        <a class="btn tonal" href="sms:+${ph}">${icon('message', 20)} SMS</a>
        <a class="btn tonal" href="https://wa.me/${ph}">${icon('message', 20)} WhatsApp</a>
      </div>
      <div class="tiles">
        <div class="tile"><span class="tile-label">Заказов</span><span class="tile-num">${c.orders.length}</span></div>
        <div class="tile"><span class="tile-label">Оплачено (выдано)</span><span class="tile-num">${money(c.spent)}</span></div>
      </div>
      ${c.note ? `<div class="hint-box mt">${esc(c.note)}</div>` : ''}
      ${section('Заказы', c.orders.length ? `<div class="cards">${c.orders.map((o) => orderCard({ ...o, client_name: c.name })).join('')}</div>` : empty('orders', 'Заказов нет'),
        `<button class="link" data-act="order-for-client">+ Новый</button>`)}
      ${API.isAdmin() ? `<button class="btn text danger block" data-act="del-client">${icon('trash', 20)} Удалить клиента и его заказы</button>` : ''}`,
  };
}

// ================================================================ Склад
const stockPath = () => `/parts?q=${encodeURIComponent(ui.stockQ.trim())}&s=${ui.stockF}&c=${ui.stockCat}`;
let partCats = [];
function viewStock() {
  const r = useRes(stockPath());
  if (r.data?.categories) partCats = r.data.categories;
  return {
    title: 'Склад',
    subtitle: r.data ? `${r.data.items.length} позиций · на ${money(r.data.total_value)}` : 'Запчасти',
    fab: { act: 'new-part', label: 'Запчасть' },
    html: `<div class="search">${icon('search', 20)}<input type="search" id="q-stock" placeholder="Название, артикул, заметка" value="${esc(ui.stockQ)}"></div>
      <div class="chips scroll">${[['', 'Все'], ['low', 'Заканчиваются'], ['zero', 'Нет в наличии'], ['have', 'В наличии']].map(([v, l]) => `<button class="chip ${v === ui.stockF ? 'on' : ''}" data-act="stock-f" data-v="${v}">${l}</button>`).join('')}</div>
      ${partCats.length ? `<div class="chips scroll">${[['', 'Все разделы'], ...partCats.map((c) => [String(c.id), c.name]), ['none', 'Без раздела']].map(([v, l]) => `<button class="chip ${v === ui.stockCat ? 'on' : ''}" data-act="stock-cat" data-v="${v}">${esc(l)}</button>`).join('')}</div>` : ''}
      ${stateBlock(r, (d) => d.items.length ? list(d.items.map((p) => row({
        icon: `<span class="qty ${p.qty === 0 ? 'zero' : p.min_qty && p.qty <= p.min_qty ? 'low' : ''}">${p.qty}</span>`,
        title: esc(p.name), sub: [p.sku, p.note].filter(Boolean).map(esc).join(' · '),
        end: `<b>${money(p.cost)}</b>`, act: 'edit-part', data: `data-id="${p.id}"`,
      }))) : empty('stock', 'Нет запчастей'))}`,
    mount() { const el = $('#q-stock'); let t; el.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { ui.stockQ = el.value; render(); }, 350); }); },
  };
}

// ================================================================ Расходы
const monthLabel = (ym) => { const s = new Date(ym + '-15').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', ''); return s[0].toUpperCase() + s.slice(1); };
const shiftMonth = (ym, d) => { const [y, m] = ym.split('-').map(Number); const t = new Date(y, m - 1 + d, 15); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; };
const monthNav = (key, ym) => `<div class="month-nav"><button class="icon-btn" data-act="month" data-k="${key}" data-d="-1" aria-label="Предыдущий месяц">${icon('back')}</button><b>${monthLabel(ym)}</b>
  <button class="icon-btn flip" data-act="month" data-k="${key}" data-d="1" aria-label="Следующий месяц" ${ym >= todayISO().slice(0, 7) ? 'disabled' : ''}>${icon('back')}</button></div>`;
const EXP_ST = { pending: ['Ждёт подтверждения', '#f59e0b'], approved: ['Подтверждён', '#16a34a'], rejected: ['Отклонён', '#dc2626'] };
function viewExpenses() {
  const r = useRes(withLoc('/expenses?month=' + ui.expMonth));
  return {
    title: 'Расходы', tab: 'more', subtitle: 'Аренда, расходники, хозяйственные траты' + locLabel(),
    fab: { act: 'new-expense', label: 'Расход' },
    html: monthNav('expMonth', ui.expMonth) + stateBlock(r, (d) => `
      <div class="tiles"><div class="tile"><span class="tile-label">Подтверждено</span><span class="tile-num sm">${money(d.summary.approved)}</span><span class="tile-sub">${d.summary.approved_n} док.</span></div>
        <div class="tile"><span class="tile-label">Ждут подтверждения</span><span class="tile-num sm">${d.summary.pending_n}</span><span class="tile-sub">на ${money(d.summary.pending_sum)}</span></div></div>
      ${d.items.length ? section('Документы', list(d.items.map((x) => row({
        icon: icon('cash'), title: esc(x.title), sub: `${fmtDate(x.spent_at).replace(/,.*/, '')} · ${esc(x.created_by_name)}${x.loc_name && showLoc() ? ' · ' + esc(x.loc_name) : ''}${x.note ? '<br>' + esc(x.note) : ''}<br><span class="badge" style="--c:${EXP_ST[x.status]?.[1] || '#888'}"><i></i>${EXP_ST[x.status]?.[0] || esc(x.status)}</span>${x.reject_reason ? ' ' + esc(x.reject_reason) : ''}`,
        end: `<b>${money(x.amount)}</b>`, act: API.isAdmin() && x.status === 'pending' ? 'decide-expense' : '', data: `data-id="${x.id}"`,
      })))) : empty('cash', 'Расходов за этот месяц нет')}`),
  };
}

// ================================================================ Статистика
function viewStats() {
  const r = useRes(withLoc('/stats?month=' + ui.month));
  return {
    title: 'Статистика', tab: 'more', subtitle: 'Выручка считается по дате выдачи' + locLabel(),
    html: monthNav('month', ui.month) + stateBlock(r, (d) => {
      const c = d.current;
      const max = Math.max(1, ...d.history.map((h) => h.revenue));
      return `<div class="tiles">
        <div class="tile tile-a wide"><span class="tile-label">Итого прибыль</span><span class="tile-num">${money(c.total_profit)}</span><span class="tile-sub">выручка после расходов ${money(c.total_revenue)}</span></div>
        <div class="tile"><span class="tile-label">Ремонты: выручка</span><span class="tile-num sm">${money(c.revenue)}</span><span class="tile-sub">выдано ${c.issued}, принято ${c.accepted}</span></div>
        <div class="tile"><span class="tile-label">Ремонты: прибыль</span><span class="tile-num sm">${money(c.profit)}</span><span class="tile-sub">ср. чек ${money(c.avg_check)}</span></div>
      </div>
      ${d.mine ? section('Мой заработок', `<div class="card money"><div class="money-row big"><span>Процент от прибыли</span><b class="pos">${money(d.mine.salary)}</b></div><div class="money-row muted"><span>Заказов</span><span>${d.mine.n}</span></div></div>`) : ''}
      ${section('Затраты', list([
        row({ title: 'Запчасти со склада', end: money(c.parts_cost) }), row({ title: 'Запчасти без склада', end: money(c.extra_parts) }),
        row({ title: 'Аутсорс', end: money(c.outsource) }), row({ title: 'Расходы точки', end: money(c.expenses) + (c.expenses_pending ? ` <small class="muted">+${c.expenses_pending} ждут</small>` : '') }),
      ]))}
      ${c.shop?.sales ? section('Магазин', list([row({ title: 'Продаж', end: c.shop.sales }), row({ title: 'Выручка', end: money(c.shop.revenue) }), row({ title: 'Прибыль', end: money(c.shop.profit) })])) : ''}
      ${section('Заявки', list([row({ title: 'Всего', end: c.leads }), row({ title: 'С сайта', end: c.leads_site }), row({ title: 'Из Telegram', end: c.leads_tg })]))}
      ${section('За полгода, выручка ремонтов', `<div class="card bars">${d.history.map((h) => `<div class="bar"><span class="bar-v">${h.revenue ? Math.round(h.revenue / 1000) + 'к' : ''}</span><i style="height:${Math.max(3, (h.revenue / max) * 100)}%"></i><span class="bar-l">${esc(h.label.slice(0, 3))}</span></div>`).join('')}</div>`)}
      ${d.by_loc?.length ? section('По точкам', list(d.by_loc.map((l) => row({ title: esc(l.name) + (l.excluded ? ' <small class="muted">не в общем</small>' : ''), sub: `выдано ${l.issued} · выручка ${money(l.revenue)}`, end: `<b>${money(l.total_profit)}</b>` })))) : ''}
      ${c.managers?.length ? section('Зарплата менеджеров', list(c.managers.map((x) => row({ icon: `<span class="avatar">${initials(x.name)}</span>`, title: esc(x.name), sub: `${x.n} заказов · прибыль ${money(x.profit)}`, end: `<b>${money(x.salary)}</b>` })))) : ''}
      ${c.outsourcers?.length ? section('Аутсорс', list(c.outsourcers.map((x) => row({ title: esc(x.who), sub: `${x.n} работ`, end: money(x.total) })))) : ''}
      ${section('Заказы по статусам (всего)', list(statuses().filter((s) => d.by_status[s.id]).map((s) => row({ title: badge(s.id), end: d.by_status[s.id] }))))}`;
    }),
  };
}

// ================================================================ Прайс
function viewPrices() {
  const r = useRes('/prices');
  return {
    title: 'Прайс', tab: 'more', subtitle: 'Цены с сайта',
    actions: `<button class="icon-btn" data-act="open" data-href="calc" aria-label="Калькулятор">${icon('calc')}</button>`,
    html: stateBlock(r, (d) => (d.catalog.length ? d.catalog.map((b) => section(esc(b.name), b.models.map((m) => `<details class="card price-model"><summary><b>${esc(m.name)}</b><span class="muted">${m.items.length}</span></summary>
      ${list(m.items.map((i) => row({ title: esc(i.name), end: `<b>${money(i.price)}</b>` })))}</details>`).join(''))).join('') : '')
      + (d.services.length ? section('Услуги', list(d.services.map((s) => row({ title: esc(s.name), sub: esc(s.description), end: s.price_from ? `<b>${s.price_exact ? '' : 'от '}${money(s.price_from)}</b>` : '' })))) : '')
      || empty('list', 'Прайс на сайте пуст')),
  };
}

// ================================================================ Магазин
const shopProductsPath = () => `/shop/products?q=${encodeURIComponent(ui.shopQ.trim())}&s=${ui.shopF}`;
function viewShop() {
  const tabs = `<div class="segmented"><button class="${ui.shopTab === 'sales' ? 'on' : ''}" data-act="shop-tab" data-v="sales">Продажи</button>
    <button class="${ui.shopTab === 'goods' ? 'on' : ''}" data-act="shop-tab" data-v="goods">Товары</button></div>`;
  if (ui.shopTab === 'goods') {
    const r = useRes(shopProductsPath());
    return {
      title: 'Магазин', tab: 'more', subtitle: r.data ? `${r.data.items.length} товаров${r.data.enabled ? '' : ' · витрина выключена'}` : 'Товары витрины',
      actions: `<button class="icon-btn" data-act="cab" data-p="/admin/shop/product/new" aria-label="Новый товар">${icon('plus')}</button>`,
      html: tabs + `<div class="search">${icon('search', 20)}<input type="search" id="q-shop" placeholder="Название или описание" value="${esc(ui.shopQ)}"></div>
        <div class="chips scroll">${[['', 'Все'], ['have', 'В наличии'], ['zero', 'Нет в наличии'], ['hidden', 'Скрытые']].map(([v, l]) => `<button class="chip ${v === ui.shopF ? 'on' : ''}" data-act="shop-f" data-v="${v}">${l}</button>`).join('')}</div>
        ${stateBlock(r, (d) => d.items.length ? list(d.items.map((p) => row({
          icon: `<span class="qty ${p.stock === 0 ? 'zero' : p.stock === 1 ? 'low' : ''}">${p.stock}</span>`,
          title: esc(p.title) + (p.active ? '' : ' <small class="muted">скрыт</small>'), sub: esc(p.category || ''),
          end: `<b>${money(p.price)}</b>`, act: 'product-edit', data: `data-id="${p.id}"`,
        }))) : empty('store', 'Товаров нет'))}`,
      mount() { const el = $('#q-shop'); let t; el.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { ui.shopQ = el.value; render(); }, 350); }); },
    };
  }
  const r = useRes(withLoc('/shop/sales?month=' + ui.saleMonth));
  return {
    title: 'Магазин', tab: 'more', subtitle: 'Продажи товаров и чеки' + locLabel(),
    fab: { act: 'new-sale', label: 'Продажа' },
    html: tabs + monthNav('saleMonth', ui.saleMonth) + stateBlock(r, (d) => `
      <div class="tiles"><div class="tile tile-a"><span class="tile-label">Выручка</span><span class="tile-num sm">${money(d.stats.revenue)}</span><span class="tile-sub">${d.stats.sales} продаж · ${d.stats.qty} шт</span></div>
        <div class="tile"><span class="tile-label">Прибыль</span><span class="tile-num sm">${money(d.stats.profit)}</span><span class="tile-sub">закупка ${money(d.stats.purchase)}</span></div></div>
      ${d.items.length ? section('Продажи', list(d.items.map((x) => row({
        icon: icon('cash'), title: esc(x.title) + (x.qty > 1 ? ` × ${x.qty}` : ''),
        sub: `${fmtDate(x.sold_at)}${x.buyer ? ' · ' + esc(x.buyer) : ''}${x.location_name && showLoc() ? ' · ' + esc(x.location_name) : ''}${x.note ? '<br>' + esc(x.note) : ''}`,
        end: `<b>${money(x.price * x.qty)}</b><button class="icon-btn sm" data-act="sale-print" data-id="${x.id}" aria-label="Чек">${icon('printer', 18)}</button>${API.isAdmin() ? `<button class="icon-btn sm" data-act="sale-del" data-id="${x.id}" aria-label="Отменить">${icon('close', 18)}</button>` : ''}`,
      })))) : empty('store', 'Продаж за этот месяц нет')}`),
  };
}
async function saleSheet(preset) {
  let goods = [];
  try { goods = (await API.get('/shop/products?s=have')).items; } catch (e) { showError(e); return; }
  const opts = goods.map((p) => `<option value="${p.id}" ${preset?.id === p.id ? 'selected' : ''}>${esc(p.title)} · ${p.stock} шт · ${money(p.price)}</option>`).join('');
  formSheet('Продажа', `
    ${field('Товар', `<select class="input" name="product_id"><option value="">— другой товар (вписать) —</option>${opts}</select>`)}
    <div id="sale-title" ${preset ? 'hidden' : ''}>${field('Название', inp('title', '', 'placeholder="Если товара нет в списке"'))}</div>
    <div class="grid2">${field('Цена, ₽', inp('price', preset?.price ?? '', 'inputmode="decimal"'))}${field('Количество', inp('qty', 1, 'inputmode="numeric"'))}</div>
    <div class="grid2">${field('Покупатель', inp('buyer', ''))}${field('Гарантия, дней', inp('warranty_days', preset?.warranty_days ?? '', 'inputmode="numeric"'))}</div>
    ${field('Заметка', inp('note', ''))}
    <button class="btn filled block">${icon('check', 20)} Продать и открыть чек</button>`, async (v) => {
    const data = { ...v, product_id: num(v.product_id) || null, qty: num(v.qty) || 1, location_id: getSettings().deviceLoc };
    ['price', 'warranty_days'].forEach((k) => { if (v[k] === '') delete data[k]; else data[k] = num(v[k]); });
    const r = await mutate(() => API.post('/shop/sales', data), 'Продажа записана', ['/shop', '/stats', '/dashboard']);
    if (r?.receipt_url) openUrl(r.receipt_url);
  });
  const sel = $('[name=product_id]', sheetEl);
  sel.addEventListener('change', () => {
    const p = goods.find((x) => x.id === +sel.value);
    $('#sale-title', sheetEl).hidden = !!p;
    if (p) { $('[name=price]', sheetEl).value = p.price; $('[name=warranty_days]', sheetEl).value = p.warranty_days || ''; }
  });
}

// ================================================================ Кабинет сайта (всё остальное, что есть на сайте)
const CABINET = [
  ['Работа', [['home', 'Главная кабинета', '/admin/', 1], ['orders', 'Заказы (таблица, отчёт за день)', '/admin/orders', 1], ['bell', 'Заявки', '/admin/leads', 1],
    ['clients', 'Клиенты и выгрузка', '/admin/clients', 1], ['device', 'Устройство по IMEI', '/admin/device', 1]]],
  ['Склад и магазин', [['stock', 'Склад и разделы', '/admin/parts', 1], ['store', 'Товары и разделы магазина', '/admin/shop', 0], ['cash', 'Продажи магазина', '/admin/shop/sales', 1],
    ['download', 'Софт (файлы)', '/admin/software', 0]]],
  ['Прайс', [['list', 'Услуги и цены', '/admin/services', 1], ['chip', 'Каталог: бренды, модели, ремонты', '/admin/services/catalog', 1], ['chart', 'Калькулятор ремонта', '/admin/services/calc', 1]]],
  ['Сайт', [['globe', 'Конструктор сайта', '/admin/site', 0], ['palette', 'Оформление и логотип', '/admin/theme', 0], ['edit', 'Новости', '/admin/news', 0], ['send', 'Рассылка постов в Telegram', '/admin/posts', 0]]],
  ['Помощник', [['message', 'ИИ-помощник', '/admin/assistant', 1]]],
  ['Управление', [['user', 'Пользователи', '/admin/users', 0], ['store', 'Точки', '/admin/locations', 0], ['settings', 'Настройки, бот, прокси', '/admin/settings', 0], ['lock', 'Мой аккаунт и пароль', '/admin/account', 1]]],
];
function viewCabinet() {
  const admin = API.isAdmin();
  return {
    title: 'Кабинет сайта', tab: 'more', subtitle: 'Открывается уже с входом — пароль вводить не нужно',
    html: CABINET.map(([g, items]) => {
      const rows = items.filter((x) => admin || x[3]).map(([ic, t, p]) => row({ icon: icon(ic), title: t, sub: esc(API.host() + p), act: 'cab', data: `data-p="${p}"` }));
      return rows.length ? section(g, list(rows)) : '';
    }).join('') + `<p class="about">Основная работа — в приложении. Здесь — все остальные разделы сайта: конструктор, новости, товары с фото, пользователи, настройки бота.</p>`,
  };
}
async function openCabinet(path) {
  toast('Открываю кабинет…', 1200);
  try { const r = await API.get('/web-link?next=' + encodeURIComponent(path || '/admin/')); await openUrl(r.url); }
  catch (e) {
    if (e.status === 404) openUrl(API.getAuth().server + (path || '/admin/'));   // старый сервер без входа по ссылке
    else showError(e);
  }
}

// ================================================================ Ещё
const THEMES = [{ id: 'material', name: 'Android 17', sub: 'Material 3 Expressive' }, { id: 'nothing', name: 'Nothing OS', sub: 'Glyph · dot matrix' }, { id: 'ios', name: 'iOS 27', sub: 'Liquid Glass' }, { id: 'windows', name: 'Windows 11', sub: 'Fluent' }];
function updateRow() {
  const st = Upd.getState();
  const sub = Upd.hasUpdate() ? `Доступна версия ${st.info.version} — нажмите, чтобы скачать`
    : st.error === 'old_server' ? `Версия ${Upd.current} · сервер пока не умеет раздавать обновления`
    : st.error ? `Версия ${Upd.current} · не удалось проверить`
    : st.checked ? `Версия ${Upd.current} · последняя` : `Версия ${Upd.current} · нажмите, чтобы проверить`;
  return row({ icon: icon('download'), title: Upd.hasUpdate() ? 'Обновить приложение' : 'Проверить обновления', sub, act: 'update-check', cls: Upd.hasUpdate() ? 'accent' : '' });
}
function viewMore() {
  const m = API.me();
  const s = getSettings();
  const cur = theme();
  const locs = m?.locations || [];
  return {
    title: 'Ещё',
    html: `<div class="card person">
        <span class="person-main"><span class="avatar">${initials(m?.user?.name)}</span><span><span class="row-title">${esc(m?.user?.name)}</span>
        <span class="row-sub">${m?.is_admin ? 'Администратор' : 'Мастер точки'}${m?.user?.location_name ? ' · ' + esc(m.user.location_name) : ''} · ${esc(API.host())}</span></span></span></div>
      <div class="mt">${list([
        row({ icon: icon('clients'), title: 'Клиенты', act: 'open', data: 'data-href="clients"' }),
        row({ icon: icon('chart'), title: 'Статистика', sub: 'Выручка, прибыль, заработок', act: 'open', data: 'data-href="stats"' }),
        row({ icon: icon('cash'), title: 'Расходы', sub: m?.is_admin ? 'Документы и подтверждение' : 'Документы расходов точки', act: 'open', data: 'data-href="expenses"' }),
        row({ icon: icon('store'), title: 'Магазин', sub: 'Продажи, товары, чеки', act: 'open', data: 'data-href="shop"' }),
        row({ icon: icon('list'), title: 'Прайс', sub: 'Цены ремонта с сайта', act: 'open', data: 'data-href="prices"' }),
        row({ icon: icon('calc'), title: 'Калькулятор', sub: 'Стоимость ремонта: работы и запчасти', act: 'open', data: 'data-href="calc"' }),
        row({ icon: icon('panic'), title: 'Panic-логи iPhone', sub: 'Расшифровка перезагрузок и ошибок', act: 'open', data: 'data-href="panic"' }),
        row({ icon: icon('globe'), title: 'Кабинет сайта', sub: 'Все разделы сайта без повторного входа', act: 'open', data: 'data-href="cabinet"' }),
        row({ icon: icon('pulse'), title: 'Диагностика', sub: D.getLog().length ? `Ошибок в журнале: ${D.getLog().length}` : 'Проверка связи, телефона и сервера', act: 'open', data: 'data-href="diag"', cls: D.getLog().length ? 'warn' : '' }),
      ])}</div>
      ${locs.length > 1 ? section('Точки', `<div class="card form-card">
        ${field('Точка для новых заказов и расходов с этого телефона', chips('deviceLoc', [['', 'По умолчанию'], ...locs.map((l) => [String(l.id), l.name])], s.deviceLoc ? String(s.deviceLoc) : ''))}
        ${m.is_admin ? field('Показывать данные', chips('viewLoc', [['', 'Все точки'], ...(m.report_locations || locs).map((l) => [String(l.id), l.name])], s.viewLoc ? String(s.viewLoc) : '')) : ''}
      </div>`) : ''}
      ${section('Уведомления', `<div class="card form-card">${toggle('notify', 'Новые заявки и расходы', s.notify, false, Push.builtIn ? 'Push-уведомления: приходят, даже когда приложение закрыто' : desktop ? 'Уведомления Windows: приходят, пока программа работает, в том числе свёрнутая в трей' : 'Проверка каждые 45 секунд, пока приложение открыто')}
        ${s.notify && Push.getState().error ? `<span class="diag-fix">${esc(Push.getState().error)}</span>` : ''}
        ${Push.builtIn ? `<button type="button" class="btn tonal block mt" data-act="push-test">${icon('bell', 20)} Прислать проверочное уведомление</button>` : ''}</div>`)}
      ${section('Оформление', `<div class="theme-picker">${THEMES.map((t) => `
        <button class="theme-opt ${cur === t.id ? 'on' : ''}" data-act="set-theme" data-v="${t.id}"><span class="tp-prev tp-${t.id}"><i></i><i></i><i></i><b></b></span>
          <span class="tp-name">${t.name}</span><span class="tp-sub">${t.sub}</span></button>`).join('')}</div>
        <div class="card form-card">
          ${field('Тема', chips('scheme', [['auto', 'Как в системе'], ['light', 'Светлая'], ['dark', 'Тёмная']], s.scheme))}
          ${cur === 'ios' ? field('Прозрачность стекла', `<div class="glass-range"><input type="range" id="glass-range" min="0" max="100" step="1" value="${s.glass ?? 65}" aria-label="Прозрачность стекла"><b id="glass-val">${s.glass ?? 65}</b></div>`,
            'Нижняя панель и плавающие кнопки: 0 — матовое стекло, 100 — прозрачное') : ''}
          ${cur === 'ios' && platform === 'android' ? toggle('androidGlass', 'Размытие на Android', !!s.androidGlass, false, 'Проверка: если нижняя панель начнёт дёргаться или уезжать при прокрутке — выключите') : ''}
          ${cur !== 'nothing' ? field('Акцентный цвет', `<div class="swatches">${Object.entries(ACCENTS).map(([k, h]) => `<button class="swatch ${(s.accent || (cur === 'ios' ? 'blue' : 'teal')) === k ? 'on' : ''}" style="--h:${h}" data-act="set-accent" data-v="${k}" aria-label="${k}"></button>`).join('')}</div>`) : ''}
          ${s.theme ? `<button class="link" data-act="set-theme" data-v="">Выбирать автоматически по телефону</button>` : '<span class="field-hint">Выбрано автоматически по вашему телефону</span>'}
        </div>`)}
      ${Upd.platform() ? section('Приложение', list([updateRow()])) : ''}
      ${section('Аккаунт', list([
        row({ icon: icon('logout'), title: 'Выйти', act: 'logout' }),
        row({ icon: icon('lock'), title: 'Выйти на всех устройствах', sub: 'И на сайте, и во всех приложениях', act: 'logout-all', cls: 'danger' }),
      ]))}
      <p class="about">Ремонт CRM · версия ${__APP_VERSION__}<br>Данные хранятся на сервере ${esc(API.host())}</p>`,
    mount() {
      $$('[data-chips="scheme"] .chip').forEach((b) => b.addEventListener('click', () => setSettings({ scheme: b.dataset.v })));
      $$('[data-chips="deviceLoc"] .chip').forEach((b) => b.addEventListener('click', () => setSettings({ deviceLoc: +b.dataset.v || null })));
      $$('[data-chips="viewLoc"] .chip').forEach((b) => b.addEventListener('click', () => { setSettings({ viewLoc: +b.dataset.v || null }); toast('Показываю: ' + b.textContent); }));
      const gr = $('#glass-range');
      if (gr) {
        gr.addEventListener('input', () => { $('#glass-val').textContent = gr.value; Glass.apply(gr.value / 100); });
        gr.addEventListener('change', () => saveSettingsQuiet({ glass: +gr.value }));
      }
      $('[name=androidGlass]')?.addEventListener('change', (e) => setSettings({ androidGlass: e.target.checked }));
      $('[name=notify]')?.addEventListener('change', (e) => { setSettings({ notify: e.target.checked }); if (e.target.checked) startPush(); else Push.stop(); });
    },
  };
}

// ================================================================ Диагностика
let lastChecks = [];
function viewDiag() {
  const log = D.getLog();
  return {
    title: 'Диагностика', tab: 'more', subtitle: 'Связь с сервером, телефон и приложение',
    actions: `<button class="icon-btn" data-act="diag-share" aria-label="Отправить отчёт">${icon('share')}</button>`,
    html: `<div id="diag-res"><div class="empty">${icon('pulse', 40)}<p>Проверяю связь и настройки…</p></div></div>
      ${section('Журнал ошибок', log.length ? list(log.map((e) => `<details class="row log-row"><summary>
          <span class="row-ic">${icon('alert')}</span><span class="row-main"><span class="row-title">${esc(e.reason)}</span>
          <span class="row-sub">${new Date(e.date).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · ${esc(e.context || '')}</span></span></summary>
          <pre class="crash-tech">${esc(e.name)}: ${esc(e.message)}\nЭкран: ${esc(e.route)}\n${esc(e.stack)}</pre></details>`))
        + `<button class="btn text block" data-act="diag-clear">Очистить журнал</button>` : empty('check', 'Ошибок не было'))}
      <div class="btn-col">
        <button class="btn tonal block" data-act="diag-cache">${icon('refresh', 20)} Очистить кэш и загрузить заново</button>
        ${Push.builtIn ? `<button class="btn tonal block" data-act="push-test">${icon('bell', 20)} Проверить push-уведомление</button>` : ''}
        <button class="btn tonal block" data-act="diag-test">${icon('alert', 20)} Проверить показ ошибок</button>
      </div>`,
    async mount() {
      lastChecks = await D.runChecks({ Capacitor, API, Push, Upd });
      const bad = lastChecks.filter((c) => !c.ok);
      const groups = [...new Set(lastChecks.map((c) => c.group))];
      const box = $('#diag-res'); if (!box) return;
      box.innerHTML = `<div class="card diag-summary ${bad.length ? 'bad' : 'good'}">
          <div class="ds-ic">${icon(bad.length ? 'alert' : 'check', 28)}</div>
          <div><div class="row-title">${bad.length ? `Найдено проблем: ${bad.length}` : 'Всё работает нормально'}</div>
          <div class="row-sub">${bad.length ? 'Причины и что делать — ниже' : `${lastChecks.length} проверок пройдено`}</div></div></div>`
        + groups.map((g) => section(g, list(lastChecks.filter((c) => c.group === g).map((c) => `<div class="row diag-row ${c.ok ? '' : 'warn'}">
            <span class="row-ic diag-dot ${c.ok ? 'ok' : 'bad'}">${icon(c.ok ? 'check' : 'alert', 18)}</span>
            <span class="row-main"><span class="row-title">${esc(c.name)}</span><span class="row-sub">${esc(c.detail)}</span>
            ${!c.ok && c.fix ? `<span class="diag-fix">${esc(c.fix)}</span>` : ''}</span></div>`)))).join('');
    },
  };
}

// ================================================================ шторки
let sheetEl = null;
function openSheet(title, html, mount) {
  closeSheet(true);
  sheetEl = document.createElement('div');
  sheetEl.className = 'sheet-wrap';
  sheetEl.innerHTML = `<div class="scrim" data-act="close-sheet"></div>
    <div class="sheet" role="dialog" aria-modal="true"><div class="grabber"></div>
      <div class="sheet-head"><h3>${title}</h3><button class="icon-btn sm" data-act="close-sheet" aria-label="Закрыть">${icon('close', 20)}</button></div>
      <div class="sheet-body">${html}</div></div>`;
  document.body.appendChild(sheetEl);
  requestAnimationFrame(() => sheetEl?.classList.add('open'));
  enableDrag(sheetEl);
  try { mount?.(sheetEl); } catch (e) { D.report(e, 'Открытие окна'); }
  return sheetEl;
}
function closeSheet(instant) {
  if (!sheetEl) return false;
  const el = sheetEl; sheetEl = null;
  if (instant) { el.remove(); return true; }
  el.classList.remove('open');
  setTimeout(() => el.remove(), 280);
  return true;
}
function enableDrag(wrap) {
  const sheet = $('.sheet', wrap);
  let y0 = null, dy = 0;
  const start = (e) => { y0 = e.touches[0].clientY; sheet.style.transition = 'none'; };
  const move = (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); sheet.style.transform = `translateY(${dy}px)`; };
  const end = () => { sheet.style.transition = ''; sheet.style.transform = ''; if (dy > 90) closeSheet(); y0 = null; dy = 0; };
  [$('.grabber', wrap), $('.sheet-head', wrap)].forEach((el) => { el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchmove', move, { passive: true }); el.addEventListener('touchend', end); });
}
function confirmSheet(text, okLabel, onOk, danger = true) {
  openSheet(esc(text), `<div class="btn-col"><button class="btn ${danger ? 'danger-filled' : 'filled'} block" data-ok>${okLabel}</button>
    <button class="btn tonal block" data-act="close-sheet">Отмена</button></div>`, (el) => {
    $('[data-ok]', el).onclick = () => { closeSheet(); Promise.resolve().then(onOk).catch((e) => { if (!(e instanceof API.ApiError)) D.report(e, 'Подтверждение'); }); };
  });
}
function formSheet(title, html, onSubmit) {
  openSheet(esc(title), `<form class="form sheet-form">${html}</form>`, (el) => {
    const f = $('form', el);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('button.filled', f); if (btn) btn.disabled = true;
      try { if ((await onSubmit(Object.fromEntries(new FormData(f)), f)) !== false) closeSheet(); }
      catch (err) { if (!(err instanceof API.ApiError)) D.report(err, 'Форма «' + title + '»'); }
      finally { if (btn) btn.disabled = false; }
    });
    setTimeout(() => $('input:not([type=hidden]):not([type=checkbox]),textarea', f)?.focus(), 300);
  });
}
let toastT;
function toast(text, ms = 2200) {
  let el = $('#toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.appendChild(el); }
  el.textContent = text; el.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), ms);
}
// Ссылки сервера (печать, вход в кабинет) ведём на тот адрес, с которым приложение уже работает:
// сервер за прокси может вернуть свой внутренний адрес (127.0.0.1), и страница не откроется
function serverLink(url) {
  try {
    const u = new URL(url), srv = new URL(API.getAuth().server);
    if (u.pathname.startsWith('/api/m1/') && u.origin !== srv.origin) return srv.origin + u.pathname + u.search;
  } catch {}
  return url;
}
async function openUrl(url) {
  url = serverLink(url);
  try {
    if (native) await Browser.open({ url });
    else if (window.desktop?.openPrint && /\/api\/m1\/print\//.test(url)) await window.desktop.openPrint(url);   // Windows: печать в окне приложения
    else if (!window.open(url, '_blank') && !window.desktop) location.href = url;
  } catch (e) { D.report(e, 'Открытие ссылки'); toast('Не удалось открыть: ' + (e?.message || e), 4000); }
}
async function shareText(title, text) {
  try {
    if (native) await Share.share({ title, text, dialogTitle: title });
    else if (navigator.share) await navigator.share({ title, text });
    else { await navigator.clipboard.writeText(text); toast('Скопировано в буфер обмена'); }
  } catch {}
}

// ================================================================ формы-шторки
function partForm(p) {
  const opts = [['', '— без раздела —'], ...partCats.flatMap((c) => [[c.id, c.name], ...c.children.map((x) => [x.id, `${c.name} › ${x.name}`])])];
  formSheet(p ? 'Запчасть' : 'Новая запчасть', `
    ${field('Название', inp('name', p?.name, 'required'))}
    <div class="stepper-row"><span class="field-label">Остаток, шт</span><div class="stepper">
      <button type="button" class="icon-btn tonal" data-step="-1">−</button><input class="input" name="qty" value="${p?.qty ?? 1}" inputmode="numeric"><button type="button" class="icon-btn tonal" data-step="1">+</button></div></div>
    <div class="grid2">${field('Закупка, ₽', inp('cost', p?.cost ?? '', 'inputmode="decimal"'))}${field('Мин. остаток', inp('min_qty', p?.min_qty ?? 0, 'inputmode="numeric"'))}</div>
    <div class="grid2">${field('Артикул', inp('sku', p?.sku))}${field('Раздел', `<select class="input" name="category_id">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(p?.category_id ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}</div>
    ${field('Заметка', inp('note', p?.note, 'placeholder="Совместимость, поставщик"'))}
    <button class="btn filled block">Сохранить</button>
    ${p && API.isAdmin() ? `<button type="button" class="btn text danger block" data-del>Удалить</button>` : ''}`,
  async (v) => {
    const data = { ...v, qty: num(v.qty), cost: num(v.cost), min_qty: num(v.min_qty), category_id: num(v.category_id) || null };
    await mutate(() => (p ? API.put('/parts/' + p.id, data) : API.post('/parts', data)), 'Сохранено', ['/parts', '/dashboard']);
  });
  $$('[data-step]', sheetEl).forEach((b) => (b.onclick = () => { const i = $('[name=qty]', sheetEl); i.value = Math.max(0, num(i.value) + num(b.dataset.step)); tap(); }));
  const d = $('[data-del]', sheetEl);
  if (d) d.onclick = () => confirmSheet(`Удалить «${p.name}»?`, 'Удалить', () => mutate(() => API.del('/parts/' + p.id), 'Удалено', ['/parts']));
}
function clientForm(c) {
  formSheet(c ? 'Клиент' : 'Новый клиент', `
    ${field('Имя', inp('name', c?.name, 'required'))}
    ${field('Телефон', inp('phone', c ? fmtPhone(c.phone) : '', 'type="tel" inputmode="tel" required'))}
    ${field('Заметка', area('note', c?.note, 2))}
    <button class="btn filled block">Сохранить</button>`, async (v) => {
    const res = await mutate(() => (c ? API.put('/clients/' + c.id, v) : API.post('/clients', v)), c ? 'Сохранено' : 'Клиент добавлен', ['/clients']);
    if (c) API.putCache('/clients/' + c.id, res);
    else if (res?.id) { if (res.existed) toast('Такой клиент уже есть'); go('client/' + res.id); }
  });
}
function statusSheet(target) {
  const o = ui.order;
  const pick = (s) => {
    const tg = o.client_has_tg;
    formSheet(st(s).name, `
      <div class="status-preview" style="--c:${st(s).color}"><i></i><span>Заказ №${o.id}: ${esc(st(o.status).name)} → <b>${esc(st(s).name)}</b></span></div>
      ${field('Комментарий', area('comment', '', 2, 'placeholder="Необязательно. Клиент увидит его в уведомлении"'))}
      ${toggle('notify', 'Уведомить клиента в Telegram', tg, !tg, tg ? 'Клиент подключён к боту' : 'Клиент не подключён к Telegram-боту — после смены статуса можно отправить SMS или WhatsApp')}
      ${s === 'issued' && !o.price ? '<div class="diag-fix">Стоимость не указана — заказ не попадёт в выручку. Сначала укажите цену.</div>' : ''}
      ${s === 'issued' && o.due > 0 ? `<div class="diag-fix">Получите оплату: ${money(o.due)}.</div>` : ''}
      <button class="btn filled block">${s === 'issued' ? 'Выдать' : 'Сохранить'}</button>`, async (v) => {
      let res;
      try { res = await API.post(`/orders/${o.id}/status`, { status: s, comment: v.comment, notify: !!v.notify }); }
      catch (e) { showError(e); throw e; }
      API.putCache('/orders/' + o.id, res.order); API.invalidate('/orders?'); API.invalidate('/dashboard');
      tap(ImpactStyle.Medium);
      toast(res.notified ? 'Статус изменён, клиент уведомлён в Telegram' : res.changed ? 'Статус: ' + st(s).name : 'Статус не изменился', 2600);
      if (res.warning) setTimeout(() => toast(res.warning, 4000), 2700);
      render(false);
      if (!res.notified && res.changed && ['ready', 'waiting_parts'].includes(s)) setTimeout(() => actions.notify(), 450);
    });
  };
  if (target) return pick(target);
  openSheet('Статус заказа', `<div class="status-list">${statuses().map((s) => `<button class="status-opt ${s.id === o.status ? 'on' : ''}" style="--c:${s.color}" data-pick="${s.id}"><i></i>${esc(s.name)}${s.id === o.status ? icon('check', 20) : ''}</button>`).join('')}</div>`,
    (el) => $$('[data-pick]', el).forEach((b) => (b.onclick = () => pick(b.dataset.pick))));
}
// выбор ремонта из прайса: бренд → модель → вид ремонта (или услуга). onPick(device, name, price)
const PRICES = '/prices?all=1';
async function pricePick(onPick = priceToOrder) {
  let data;
  try { data = API.cached(PRICES)?.data || (await API.get(PRICES)); API.putCache(PRICES, data); } catch (e) { showError(e); return; }
  if (!data.catalog.length && !data.services.length) { toast('Прайс на сайте пуст'); return; }
  const apply = (device, name, price) => { onPick(device, name, price); closeSheet(); toast(`Добавлено: ${name}${price ? ' · ' + money(price) : ''}`); };
  const showModel = (b, m) => openSheet(esc(`${b.name} ${m.name}`), list(m.items.map((i) => row({ title: esc(i.name), end: `<b>${money(i.price)}</b>`, act: 'noop', data: `data-item="${i.id}"` }))), (el) =>
    $$('[data-item]', el).forEach((x) => (x.onclick = () => { const i = m.items.find((z) => z.id === +x.dataset.item); apply(`${b.name} ${m.name}`.replace(/ Все модели$/, ''), i.name, i.price); })));
  const showBrand = (b) => openSheet(esc(b.name), list(b.models.map((m) => row({ title: esc(m.name), sub: `${m.items.length} видов ремонта`, act: 'noop', data: `data-model="${m.id}"` }))), (el) =>
    $$('[data-model]', el).forEach((x) => (x.onclick = () => showModel(b, b.models.find((z) => z.id === +x.dataset.model)))));
  openSheet('Прайс', (data.catalog.length ? list(data.catalog.map((b) => row({ title: esc(b.name), sub: `${b.models.length} моделей`, act: 'noop', data: `data-brand="${b.id}"` }))) : '')
    + (data.services.length ? section('Услуги', list(data.services.map((s) => row({ title: esc(s.name), end: s.price_from ? `${s.price_exact ? '' : 'от '}${money(s.price_from)}` : '', act: 'noop', data: `data-svc="${s.id}"` })))) : ''), (el) => {
    $$('[data-brand]', el).forEach((x) => (x.onclick = () => showBrand(data.catalog.find((b) => b.id === +x.dataset.brand))));
    $$('[data-svc]', el).forEach((x) => (x.onclick = () => { const s = data.services.find((z) => z.id === +x.dataset.svc); apply('', s.name, s.price_from); }));
  });
}

function priceToOrder(device, name, price) {
  const f = $('#order-form'); if (!f) return;
  if (device && !f.device.value.trim()) f.device.value = device;
  f.problem.value = f.problem.value.trim() ? f.problem.value.trim() + ', ' + name.toLowerCase() : name;
  if (price) f.price.value = num(f.price.value) + price;
}

// ================================================================ Калькулятор цен
// Как на сайте (Услуги и цены → Калькулятор): работы + запчасти = итог. Ничего не сохраняет на сервере,
// расчёт хранится на этом устройстве, пока его не сбросят. Из расчёта можно оформить заказ или отправить клиенту.
const CALC_KEY = 'repaircrm.calc';
const calcEmpty = () => ({ device: '', works: [{ name: '', price: '' }], parts: [{ name: '', price: '' }] });
let calc = (() => { try { return { ...calcEmpty(), ...JSON.parse(localStorage.getItem(CALC_KEY)) }; } catch { return calcEmpty(); } })();
const calcSave = () => { try { localStorage.setItem(CALC_KEY, JSON.stringify(calc)); } catch {} };
const calcSum = (rows) => rows.reduce((a, r) => a + Math.max(num(r.price), 0), 0);
const calcFilled = (rows) => rows.filter((r) => r.name.trim() || num(r.price) > 0);
function calcAdd(kind, name = '', price = '') {
  const rows = calc[kind];
  const last = rows[rows.length - 1];
  if (last && !last.name.trim() && !num(last.price)) rows.pop(); // пустую строку заменяем, чтобы не оставлять «дыр»
  rows.push({ name, price: price ? String(price) : '' });
  calcSave();
}
function calcText() {
  const line = (r) => `• ${r.name.trim() || 'Без названия'} — ${money(num(r.price))}`;
  const w = calcFilled(calc.works), p = calcFilled(calc.parts);
  const shop = API.me()?.shop?.name || '';
  return [`Предварительный расчёт${shop ? ' · ' + shop : ''}`, calc.device.trim() ? `Устройство: ${calc.device.trim()}` : '',
    w.length ? '\nРаботы:\n' + w.map(line).join('\n') : '', p.length ? '\nЗапчасти:\n' + p.map(line).join('\n') : '',
    `\nИтого: ${money(calcSum(calc.works) + calcSum(calc.parts))}`].filter(Boolean).join('\n');
}
function viewCalc() {
  const rowsHtml = (kind, ph) => calc[kind].map((r, i) => `<div class="calc-row" data-kind="${kind}" data-i="${i}">
      <input class="input calc-name" placeholder="${ph}" maxlength="100" value="${esc(r.name)}" aria-label="${ph}">
      <input class="input calc-price" type="text" inputmode="decimal" placeholder="0" value="${esc(r.price)}" aria-label="Сумма">
      <button type="button" class="icon-btn sm" data-act="calc-del" data-kind="${kind}" data-i="${i}" aria-label="Убрать строку">${icon('close', 18)}</button></div>`).join('');
  const total = (id, label, v, cls = '') => `<div class="calc-total ${cls}"><span>${label}</span><b id="${id}">${money(v)}</b></div>`;
  return {
    title: 'Калькулятор', tab: 'more', subtitle: 'Стоимость ремонта: работы и запчасти',
    actions: `<button class="icon-btn" data-act="calc-reset" aria-label="Очистить расчёт">${icon('trash')}</button>`,
    html: `<div class="card form-card">${field('Устройство', `<input class="input" id="calc-device" placeholder="Например, iPhone 13" maxlength="100" value="${esc(calc.device)}">`)}</div>
      ${section('Работы', `<div class="card form-card calc-box">${rowsHtml('works', 'Название работы')}
        <div class="calc-btns"><button type="button" class="btn tonal" data-act="calc-price">${icon('list', 20)} Из прайса</button>
        <button type="button" class="btn text" data-act="calc-add" data-kind="works">${icon('plus', 20)} Работа</button></div></div>`)}
      ${section('Запчасти', `<div class="card form-card calc-box">${rowsHtml('parts', 'Запчасть (необязательно)')}
        <div class="calc-btns"><button type="button" class="btn tonal" data-act="calc-stock">${icon('stock', 20)} Со склада</button>
        <button type="button" class="btn text" data-act="calc-add" data-kind="parts">${icon('plus', 20)} Запчасть</button></div></div>`)}
      <div class="card calc-sum">${total('calc-w', 'Работы', calcSum(calc.works))}${total('calc-p', 'Запчасти', calcSum(calc.parts))}${total('calc-t', 'Итого', calcSum(calc.works) + calcSum(calc.parts), 'big')}</div>
      <div class="calc-actions"><button type="button" class="btn filled block" data-act="calc-order">${icon('plus', 20)} Оформить заказ</button>
        <button type="button" class="btn tonal block" data-act="calc-share">${icon('send', 20)} Отправить клиенту</button></div>
      <p class="about">Расчёт хранится только на этом устройстве и никуда не отправляется</p>`,
    mount() {
      const upd = () => {
        const w = calcSum(calc.works), p = calcSum(calc.parts);
        $('#calc-w').textContent = money(w); $('#calc-p').textContent = money(p); $('#calc-t').textContent = money(w + p);
        calcSave();
      };
      $('#calc-device').addEventListener('input', (e) => { calc.device = e.target.value; calcSave(); });
      $$('.calc-row').forEach((el) => {
        const r = calc[el.dataset.kind][+el.dataset.i];
        $('.calc-name', el).addEventListener('input', (e) => { r.name = e.target.value; calcSave(); });
        $('.calc-price', el).addEventListener('input', (e) => { r.price = e.target.value.replace(/[^\d.,\s]/g, ''); if (r.price !== e.target.value) e.target.value = r.price; upd(); });
      });
    },
  };
}
// ================================================================ расшифровка panic-логов iPhone
const panicSt = { text: '', res: null };
const PANIC_KIND = { hw: 'Железо', sw: 'Программа', mixed: 'Железо или программа' };
function panicSteps(steps) { return `<ol class="panic-steps">${steps.map((c) => `<li>${esc(c)}</li>`).join('')}</ol>`; }
function panicResultHtml(a) {
  if (!a) return '';
  if (!a.ok && !a.rules.length) return `<div class="card panic-card">${empty('panic', 'Это не похоже на panic-лог. Нужен файл panic-full-….ips или его текст целиком')}</div>`;
  const head = [a.model || a.product, a.os, a.date ? fmtPanicDate(a.date) : ''].filter(Boolean).map(esc).join(' · ');
  const sens = a.sensorsInfo.map((x) => x.unknown
    ? `<div class="card panic-card"><div class="panic-h"><span class="panic-code">${esc(x.code)}</span><b>Датчика нет в базе</b></div>
        <p class="panic-p">Обычно это датчик на одном из шлейфов. Нажмите «Обновить» — возможно, расшифровка уже появилась.</p></div>`
    : `<div class="card panic-card"><div class="panic-h"><span class="panic-code">${esc(x.code)}</span><b>${esc(x.name)}</b></div>
        <p class="panic-p"><span class="muted">Где:</span> ${esc(x.where)}</p>${x.parts ? `<p class="panic-p"><span class="muted">Скорее всего менять:</span> ${esc(x.parts)}</p>` : ''}${panicSteps(x.check)}</div>`).join('');
  const rules = a.rules.map((r) => `<div class="card panic-card"><div class="panic-h"><b>${esc(r.title)}</b><span class="panic-kind k-${esc(r.kind)}">${PANIC_KIND[r.kind] || ''}</span></div>
      <p class="panic-p">${esc(r.cause)}</p>${r.parts ? `<p class="panic-p"><span class="muted">Скорее всего менять:</span> ${esc(r.parts)}</p>` : ''}${panicSteps(r.check)}</div>`).join('');
  const none = !sens && !rules ? `<div class="card panic-card">${empty('panic', 'Расшифровки для этой ошибки пока нет. Нажмите «Обновить» — база пополняется')}</div>` : '';
  return section('Результат', `<div class="card panic-card panic-sum">${head ? `<span class="row-title">${head}</span>` : ''}
      ${a.first ? `<code class="panic-first">${esc(a.first.slice(0, 400))}</code>` : ''}</div>${sens}${rules}${none}
    <div class="calc-actions"><button type="button" class="btn tonal block" data-act="panic-share">${icon('send', 20)} Отправить расшифровку</button></div>
    <p class="about">Расшифровка — подсказка, с чего начать проверку, а не окончательный диагноз</p>`);
}
function fmtPanicDate(s) { const d = new Date(String(s).replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2')); return isNaN(d) ? String(s).slice(0, 16) : d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
function panicRun(text) {
  panicSt.text = text; panicSt.res = text.trim() ? Panic.analyze(text) : null;
  const out = $('#panic-out'); if (out) out.innerHTML = panicResultHtml(panicSt.res);
  const ta = $('#panic-text'); if (ta && ta.value !== text) ta.value = text;
  if (panicSt.res) setTimeout(() => $('#panic-out .section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
}
async function panicFile(file) {
  if (!file) return;
  if (file.size > 8e6) return toast('Файл слишком большой — нужен panic-full-….ips');
  try { panicRun(await file.text()); } catch (e) { showError(e); }
}
function panicDbLine() { const i = Panic.info(); return `База № ${i.version} от ${fmtDay(i.updated)} · ${i.rules} ${plural(i.rules, 'ошибка', 'ошибки', 'ошибок')}, ${i.sensors} ${plural(i.sensors, 'датчик', 'датчика', 'датчиков')}`; }
function viewPanic() {
  return {
    title: 'Panic-логи iPhone',
    actions: `<button class="icon-btn" data-act="panic-update" aria-label="Обновить базу расшифровок">${icon('refresh')}</button>`,
    html: `<div class="card form-card">
        <textarea class="input panic-text" id="panic-text" rows="6" spellcheck="false" placeholder="Вставьте сюда текст panic-лога или откройте файл panic-full-….ips">${esc(panicSt.text)}</textarea>
        <input type="file" id="panic-file" hidden>
        <div class="calc-btns"><button type="button" class="btn tonal" data-act="panic-open">${icon('download', 20)} Открыть файл</button>
          <button type="button" class="btn text" data-act="panic-paste">Вставить</button>
          ${panicSt.text ? `<button type="button" class="btn text" data-act="panic-clear">Очистить</button>` : ''}</div>
        <button type="button" class="btn filled block mt" data-act="panic-go">${icon('search', 20)} Расшифровать</button>
      </div>
      <div id="panic-out">${panicResultHtml(panicSt.res)}</div>
      ${section('Где взять лог', `<div class="card panic-card"><ol class="panic-steps">
        <li>На iPhone: Настройки → Конфиденциальность и безопасность → Аналитика и улучшения → Данные аналитики</li>
        <li>Открыть самый свежий файл <b>panic-full-…</b> (если его нет — <b>panic-base-…</b>)</li>
        <li>Нажать «Поделиться» и отправить себе или скопировать текст и вставить сюда</li></ol></div>`)}
      <div class="card panic-db"><span class="row-sub" id="panic-db-line">${panicDbLine()}</span>
        <button type="button" class="btn tonal" data-act="panic-update">${icon('refresh', 20)} Обновить</button></div>`,
    mount() {
      const ta = $('#panic-text');
      ta.addEventListener('input', (e) => { panicSt.text = e.target.value; });
      $('#panic-file').addEventListener('change', (e) => { panicFile(e.target.files[0]); e.target.value = ''; });
      // Windows: файл можно перетащить прямо в поле
      ta.addEventListener('dragover', (e) => { e.preventDefault(); ta.classList.add('drop'); });
      ta.addEventListener('dragleave', () => ta.classList.remove('drop'));
      ta.addEventListener('drop', (e) => { e.preventDefault(); ta.classList.remove('drop'); if (e.dataTransfer.files[0]) panicFile(e.dataTransfer.files[0]); else panicRun(e.dataTransfer.getData('text')); });
    },
  };
}
async function stockPick(onPick) {
  let items = [];
  const bind = (el) => $$('[data-part]', el).forEach((x) => (x.onclick = () => { const p = items.find((z) => z.id === +x.dataset.part); onPick(p.name, p.cost); closeSheet(); toast('Добавлено: ' + p.name); }));
  const load = async (q, el) => {
    try { items = (await API.get(`/parts?q=${encodeURIComponent(q)}&s=have`)).items; } catch (e) { showError(e); return; }
    $('#stock-pick-list', el).innerHTML = items.length ? list(items.slice(0, 60).map((p) => row({ title: esc(p.name), sub: `${p.qty} шт${p.sku ? ' · ' + esc(p.sku) : ''}`, end: `<b>${money(p.cost)}</b>`, act: 'noop', data: `data-part="${p.id}"` })))
      : empty('stock', q ? 'Ничего не найдено' : 'На складе нет запчастей');
    bind(el);
  };
  openSheet('Запчасть со склада', `<div class="search">${icon('search', 20)}<input type="search" id="q-stock-pick" placeholder="Название или артикул"></div><div id="stock-pick-list">${empty('stock', 'Загрузка…')}</div>
    <p class="field-hint">Подставляется закупочная цена — при необходимости поправьте сумму</p>`, (el) => {
    load('', el);
    let t; $('#q-stock-pick', el).addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => load(e.target.value.trim(), el), 350); });
  });
}

// ================================================================ обновление приложения
function offerUpdate() {
  const st = Upd.getState(); const i = st.info; if (!i) return;
  const p = Upd.platform();
  const how = p === 'android' ? 'Начнётся загрузка. Когда она закончится, нажмите на файл и выберите «Установить». Если телефон спросит — разрешите установку из этого источника. Вход и настройки сохранятся.'
    : p === 'windows' ? (/portable/.test(i.file) ? 'Скачается новая версия программы. Закройте эту (значок в трее → Выход) и запускайте новый файл вместо старого.' : 'Скачается установщик. Запустите его — программа обновится, вход и настройки сохранятся.')
    : 'Скачайте файл и установите его через Sideloadly с компьютера, как обычно. Можно отправить ссылку себе на компьютер — она действует 30 минут.';
  openSheet(`Доступна версия ${esc(i.version)}`, `<p class="update-cur">У вас ${esc(Upd.current)} · размер ${Upd.sizeText(i.size)}</p>
    ${i.notes ? `<div class="card update-notes">${esc(i.notes)}</div>` : ''}
    <p class="field-hint">${how}</p>
    <div class="btn-col"><button class="btn filled block" data-upd="get">${icon('download', 20)} Скачать</button>
      ${p === 'ios' ? `<button class="btn tonal block" data-upd="share">${icon('send', 20)} Отправить ссылку</button>` : ''}
      <button class="btn text block" data-upd="later">Позже</button></div>`, (el) => {
    const link = async (btn) => { btn.disabled = true; try { return await Upd.downloadLink(); } catch (e) { showError(e); return null; } finally { btn.disabled = false; } };
    $('[data-upd=get]', el).onclick = async (e) => { const url = await link(e.currentTarget); if (!url) return; closeSheet(); openUrl(url); };
    const sh = $('[data-upd=share]', el);
    if (sh) sh.onclick = async (e) => { const url = await link(e.currentTarget); if (url) shareText(`Ремонт CRM ${i.version}`, `Ремонт CRM ${i.version} для iPhone (ссылка на 30 минут):\n${url}`); };
    $('[data-upd=later]', el).onclick = () => { Upd.snooze(); closeSheet(); };
  });
}
async function autoUpdateCheck() {
  if (!Upd.platform() || !API.loggedIn()) return;
  const had = Upd.hasUpdate();
  await Upd.check();
  if (Upd.hasUpdate() !== had) render(false);
  if (Upd.shouldOffer() && !sheetEl) offerUpdate();
}
setTimeout(autoUpdateCheck, 4000);
setInterval(autoUpdateCheck, 3600e3);

// ================================================================ действия
const actions = {
  back,
  reload() { API.invalidate(''); refresh(); },
  tab(el) {
    const t = el.dataset.tab;
    if (parseRoute()[0] === t) { window.scrollTo({ top: 0, behavior: 'smooth' }); refresh(); return; }
    tap(); navDir = 'none'; location.hash = '#/' + t;
  },
  open(el) { go(el.dataset.href); },
  'open-diag-login'() { lastHash = ''; renderDiagStandalone(); },
  async scan() {
    closeSheet(true);
    const text = await Scan.scan({ icon });
    if (text == null) return;
    const id = Scan.orderIdFrom(text);
    if (!id) { toast('Это не QR-код заказа «Ремонт CRM»', 3000); return; }
    tap(ImpactStyle.Medium);
    go('order/' + id);
  },
  'search-orders'() { sessionStorage.focusSearch = 1; go('orders'); },
  'filter-orders'(el) { ui.orderFilter = el.dataset.f; if (el.dataset.stay) render(); else go('orders'); },
  'stock-f'(el) { ui.stockF = el.dataset.v; render(); },
  'stock-cat'(el) { ui.stockCat = el.dataset.v; render(); },
  'lead-kind'(el) { ui.leadKind = el.dataset.v; ui.leadF = 'new'; render(); },
  'lead-filter'(el) { ui.leadF = el.dataset.v; render(); },
  month(el) { const k = el.dataset.k; ui[k] = shiftMonth(ui[k], num(el.dataset.d)); render(); },
  chip(el) {
    const box = el.closest('.chips');
    $$('.chip', box).forEach((c) => c.classList.toggle('on', c === el));
    const h = $('input[type=hidden]', box); if (h) h.value = el.dataset.v;
  },
  append(el) {
    const ta = el.closest('form').problem;
    ta.value = ta.value.trim() ? ta.value.trim().replace(/[.,]?$/, ', ') + el.dataset.v.toLowerCase() : el.dataset.v;
  },
  'close-sheet'() { closeSheet(); },
  noop() {},
  status(el) { statusSheet(el.dataset.s); },
  notify() {
    const o = ui.order; if (!o) return;
    const shop = API.me()?.shop || {};
    const first = (o.client_name || '').split(' ')[0];
    const text = ({
      ready: `Здравствуйте, ${first}! Ваше устройство ${o.device} (заказ №${o.id}) готово.${o.due > 0 ? ' К оплате ' + money(o.due) + '.' : ''}${shop.address ? ' Адрес: ' + shop.address + '.' : ''}${shop.hours ? ' ' + shop.hours + '.' : ''} ${shop.shop_name || ''}`,
      waiting_parts: `Здравствуйте, ${first}! По заказу №${o.id} (${o.device}) ждём запчасть, сообщим, как только она придёт. ${shop.shop_name || ''}`,
      diagnostics: `Здравствуйте! Заказ №${o.id} (${o.device}) на диагностике. Перезвоним, когда будет известна стоимость. ${shop.shop_name || ''}`,
    }[o.status] || `Здравствуйте! Заказ №${o.id} (${o.device}): ${st(o.status).name.toLowerCase()}. ${shop.shop_name || ''}`).trim();
    const ph = digits(o.client_phone);
    const sep = platform === 'ios' || /iPhone/.test(navigator.userAgent) ? '&' : '?';
    openSheet('Сообщить клиенту', `<div class="msg-preview">${esc(text)}</div>
      <div class="btn-col">
        <a class="btn filled block" href="sms:+${ph}${sep}body=${encodeURIComponent(text)}">${icon('message', 20)} SMS</a>
        <a class="btn tonal block" href="https://wa.me/${ph}?text=${encodeURIComponent(text)}">WhatsApp</a>
        <button class="btn tonal block" data-share>${icon('share', 20)} Другое приложение</button>
      </div>`, (el) => { $('[data-share]', el).onclick = () => shareText('Сообщение клиенту', text); });
  },
  docs() {
    const o = ui.order;
    openSheet('Документы', list([
      row({ icon: icon('printer'), title: 'Квитанция о приёме', sub: 'Два экземпляра на странице', act: 'print', data: 'data-k="accept"' }),
      o.status === 'issued' ? row({ icon: icon('printer'), title: 'Акт выдачи с гарантией', act: 'print', data: 'data-k="issue"' }) : '',
      row({ icon: icon('qr'), title: 'Наклейка с QR-кодом', sub: 'На устройство: сканер в приложении сразу откроет заказ', act: 'print', data: 'data-k="label"' }),
    ]) + '<p class="about">Откроется страница для печати или сохранения в PDF. На квитанции и акте тоже есть QR-код заказа.</p>');
  },
  async print(el) {
    closeSheet();
    try { const r = await API.get(`/orders/${ui.order.id}/print-link?kind=${el.dataset.k}`); await openUrl(r.url); }
    catch (e) { showError(e); }
  },
  'edit-money'() {
    const o = ui.order;
    formSheet('Цена и предоплата', `<div class="grid2">${field('Стоимость, ₽', inp('price', o.price || '', 'inputmode="decimal"'))}${field('Предоплата, ₽', inp('prepayment', o.prepayment || '', 'inputmode="decimal"'))}</div>
      <button class="btn filled block">Сохранить</button>`, async (v) => {
      const res = await mutate(() => API.put('/orders/' + o.id, { ...o, price: num(v.price), prepayment: num(v.prepayment) }), 'Сохранено', ['/orders?']);
      API.putCache('/orders/' + o.id, res); render(false);
    });
  },
  'add-part'() {
    openSheet('Списать со склада', `<div class="search">${icon('search', 20)}<input type="search" id="q-part" placeholder="Поиск по складу"></div><div id="part-list">${skeleton(3)}</div>`, async (el) => {
      let items = [];
      const draw = () => {
        const q = $('#q-part', el).value.toLowerCase();
        const f = items.filter((p) => !q || `${p.name} ${p.sku} ${p.note}`.toLowerCase().includes(q));
        $('#part-list', el).innerHTML = f.length ? list(f.map((p) => row({
          icon: `<span class="qty ${p.min_qty && p.qty <= p.min_qty ? 'low' : ''}">${p.qty}</span>`, title: esc(p.name), sub: esc(p.sku || ''), end: `<b>${money(p.cost)}</b>`, act: 'pick-part', data: `data-id="${p.id}" data-name="${esc(p.name)}" data-max="${p.qty}"`,
        }))) : empty('stock', 'Нет подходящих запчастей в наличии');
      };
      $('#q-part', el).addEventListener('input', draw);
      try { items = (await API.get('/parts?s=have')).items; draw(); } catch (e) { $('#part-list', el).innerHTML = errorBlock(e); }
    });
  },
  'pick-part'(el) {
    const max = num(el.dataset.max), id = el.dataset.id;
    formSheet(el.dataset.name, `<div class="stepper-row"><span class="field-label">Количество (есть ${max})</span><div class="stepper">
      <button type="button" class="icon-btn tonal" data-step="-1">−</button><input class="input" name="qty" value="1" inputmode="numeric"><button type="button" class="icon-btn tonal" data-step="1">+</button></div></div>
      <button class="btn filled block">Списать в заказ</button>`, async (v) => {
      const res = await mutate(() => API.post(`/orders/${ui.order.id}/parts`, { part_id: +id, qty: num(v.qty) || 1 }), 'Списано со склада', ['/parts']);
      API.putCache('/orders/' + ui.order.id, res); render(false);
    });
    $$('[data-step]', sheetEl).forEach((b) => (b.onclick = () => { const i = $('[name=qty]', sheetEl); i.value = Math.min(max, Math.max(1, num(i.value) + num(b.dataset.step))); }));
  },
  'rm-part'(el) {
    confirmSheet('Вернуть запчасть на склад?', 'Вернуть', async () => {
      const res = await mutate(() => API.del(`/orders/${ui.order.id}/parts/${el.dataset.id}`), 'Возвращено на склад', ['/parts']);
      API.putCache('/orders/' + ui.order.id, res); render(false);
    }, false);
  },
  'add-expense'() {
    const m = API.me();
    formSheet('Доп. затрата', `
      ${field('Тип', chips('kind', Object.entries(m.expense_kinds || { part: 'Запчасть (без склада)', outsource: 'Аутсорс' }), 'part'))}
      <div id="who-box" hidden>${field('Исполнитель', chips('who', m.outsourcers || [], ''))}</div>
      ${field('Сумма, ₽', inp('amount', '', 'inputmode="decimal" required'))}
      ${field('Комментарий', inp('note', '', 'placeholder="Например: дисплей, пайка разъёма"'))}
      <button class="btn filled block">Добавить</button>`, async (v) => {
      const res = await mutate(() => API.post(`/orders/${ui.order.id}/expenses`, { ...v, amount: num(v.amount) }), 'Затрата добавлена');
      API.putCache('/orders/' + ui.order.id, res); render(false);
    });
    $$('[data-chips="kind"] .chip', sheetEl).forEach((b) => b.addEventListener('click', () => { $('#who-box', sheetEl).hidden = b.dataset.v !== 'outsource'; }));
  },
  'rm-expense'(el) {
    confirmSheet('Удалить затрату?', 'Удалить', async () => {
      const res = await mutate(() => API.del(`/orders/${ui.order.id}/expenses/${el.dataset.id}`), 'Удалено');
      API.putCache('/orders/' + ui.order.id, res); render(false);
    });
  },
  'del-order'() {
    const o = ui.order;
    confirmSheet(`Удалить заказ №${o.id} полностью? Отменить нельзя.`, 'Удалить', async () => {
      await mutate(() => API.del('/orders/' + o.id), 'Заказ удалён', ['/orders', '/dashboard', '/clients']); back();
    });
  },
  'price-pick'() { return pricePick(); },
  async 'update-check'() {
    if (!Upd.hasUpdate()) {
      toast('Проверяю…', 900);
      const st = await Upd.check(true);
      render(false);
      if (st.error === 'old_server') { toast('На сервере старая версия CRM — проверка обновлений появится после update65', 4000); return; }
      if (st.error) { toast('Не удалось проверить: ' + st.error, 4000); return; }
      if (!Upd.hasUpdate()) {
        toast(st.info?.available ? `У вас последняя версия ${Upd.current}` : `У вас версия ${Upd.current}. Новых версий на сервере нет`, 3000);
        if (API.isAdmin() && st.info && !st.info.available && st.info.folder) setTimeout(() => toast('Файлы новых версий кладутся на сервер в ' + st.info.folder, 5000), 3100);
        return;
      }
    }
    offerUpdate();
  },
  'calc-add'(el) { calcAdd(el.dataset.kind); render(false); setTimeout(() => { const r = $$(`.calc-row[data-kind="${el.dataset.kind}"] .calc-name`); r[r.length - 1]?.focus(); }, 30); },
  'calc-del'(el) { const rows = calc[el.dataset.kind]; rows.splice(+el.dataset.i, 1); if (!rows.length) rows.push({ name: '', price: '' }); calcSave(); render(false); },
  'calc-price'() { return pricePick((device, name, price) => { if (device && !calc.device.trim()) calc.device = device; calcAdd('works', name, price); render(false); }); },
  'calc-stock'() { return stockPick((name, price) => { calcAdd('parts', name, price); render(false); }); },
  'panic-go'() { const t = $('#panic-text')?.value || ''; if (!t.trim()) return toast('Вставьте текст лога или откройте файл'); panicRun(t); },
  'panic-open'() { $('#panic-file')?.click(); },
  async 'panic-paste'() {
    try { const t = await navigator.clipboard.readText(); if (!t.trim()) return toast('Буфер обмена пуст'); panicRun(t); }
    catch { $('#panic-text')?.focus(); toast('Вставьте текст в поле вручную (долгое нажатие → Вставить)', 3000); }
  },
  'panic-clear'() { panicSt.text = ''; panicSt.res = null; render(false); },
  'panic-share'() { if (panicSt.res) shareText('Расшифровка panic-лога', Panic.report(panicSt.res)); },
  async 'panic-update'(el) {
    if (el) el.disabled = true;
    try {
      const was = Panic.info();
      const fresh = await Panic.update(API.get);
      const now = Panic.info();
      toast(fresh ? `База обновлена: № ${now.version}, расшифровок ${now.rules} (было ${was.rules})` : 'Новых расшифровок нет — у вас последняя база', 3000);
      const line = $('#panic-db-line'); if (line) line.textContent = panicDbLine();
      if (fresh && panicSt.text.trim()) panicRun(panicSt.text);
    } catch (e) { showError(e); } finally { if (el) el.disabled = false; }
  },
  'calc-reset'() { confirmSheet('Очистить расчёт?', 'Очистить', () => { calc = calcEmpty(); calcSave(); render(false); }); },
  'calc-share'() {
    if (!calcFilled(calc.works).length && !calcFilled(calc.parts).length) { toast('Добавьте хотя бы одну работу'); return; }
    shareText('Расчёт стоимости ремонта', calcText());
  },
  'calc-order'() {
    const w = calcFilled(calc.works);
    const total = calcSum(calc.works) + calcSum(calc.parts);
    if (!w.length && !total) { toast('Добавьте хотя бы одну работу'); return; }
    sessionStorage.orderPrefill = JSON.stringify({ device: calc.device.trim(), problem: w.map((r) => r.name.trim()).filter(Boolean).join(', '), price: total || '' });
    go('order/new');
  },
  'lead-order'(el) {
    const l = leadsCache.get(+el.dataset.id); if (!l) return;
    sessionStorage.orderPrefill = JSON.stringify({ lead_id: l.id, client_name: l.name, client_phone: l.phone, device: l.device, problem: l.problem, location_id: l.location_id });
    go('order/new');
  },
  'lead-status'(el) {
    const s = el.dataset.s;
    const run = () => mutate(() => API.post(`/leads/${el.dataset.id}/status`, { status: s }), { processed: 'Заявка обработана', cancelled: 'Заявка отклонена', new: 'Возвращена в новые' }[s], ['/leads', '/dashboard']);
    if (s === 'cancelled') confirmSheet('Отклонить заявку?', 'Отклонить', run); else return run();
  },
  'new-client'() { clientForm(null); },
  'edit-client'() { clientForm(ui.client); },
  'del-client'() {
    const c = ui.client;
    confirmSheet(`Удалить ${c.name} вместе со всеми заказами и заявками? Отменить нельзя.`, 'Удалить', async () => { await mutate(() => API.del('/clients/' + c.id), 'Клиент удалён', ['/clients', '/orders', '/dashboard']); back(); });
  },
  'order-for-client'() { const c = ui.client; sessionStorage.orderPrefill = JSON.stringify({ client_name: c.name, client_phone: c.phone }); go('order/new'); },
  'new-part'() { partForm(null); },
  async 'edit-part'(el) {
    const id = +el.dataset.id;
    let p = API.cached(stockPath())?.data?.items?.find((x) => x.id === id);
    if (!p) { try { const d = await API.get('/parts'); partCats = d.categories; p = d.items.find((x) => x.id === id); } catch (e) { showError(e); return; } }
    if (p) partForm(p); else toast('Запчасть не найдена');
  },
  'new-expense'() {
    formSheet('Новый расход', `
      ${field('На что', inp('title', '', 'required placeholder="Аренда, интернет, расходники"'))}
      <div class="grid2">${field('Сумма, ₽', inp('amount', '', 'inputmode="decimal" required'))}${field('Дата', inp('spent_at', todayISO(), `type="date" max="${todayISO()}"`))}</div>
      ${field('Комментарий', inp('note', ''))}
      ${API.isAdmin() ? '' : '<p class="field-hint">Расход попадёт в отчёты после подтверждения администратором.</p>'}
      <button class="btn filled block">Сохранить</button>`, async (v) => {
      await mutate(() => API.post('/expenses', { ...v, amount: num(v.amount), location_id: getSettings().deviceLoc }), API.isAdmin() ? 'Расход записан' : 'Отправлено на подтверждение', ['/expenses', '/stats', '/dashboard']);
    });
  },
  'decide-expense'(el) {
    openSheet('Расход', `<div class="btn-col"><button class="btn filled block" data-ok="approved">${icon('check', 20)} Подтвердить</button>
      <input class="input" id="rej-reason" placeholder="Причина отказа (необязательно)"><button class="btn danger-filled block" data-ok="rejected">Отклонить</button></div>`, (sh) =>
      $$('[data-ok]', sh).forEach((b) => (b.onclick = () => { const reason = $('#rej-reason', sh).value; closeSheet(); mutate(() => API.post(`/expenses/${el.dataset.id}/decide`, { status: b.dataset.ok, reason }), b.dataset.ok === 'approved' ? 'Подтверждено' : 'Отклонено', ['/expenses', '/stats', '/dashboard']).catch(() => {}); })));
  },
  'set-theme'(el) { setSettings({ theme: el.dataset.v || null }); tap(); },
  'set-accent'(el) { setSettings({ accent: el.dataset.v }); },
  'open-web'() { openCabinet('/admin/'); },
  'cab'(el) { openCabinet(el.dataset.p); },
  'shop-tab'(el) { ui.shopTab = el.dataset.v; render(); },
  'shop-f'(el) { ui.shopF = el.dataset.v; render(); },
  async 'shop-lead'(el) {
    const a = el.dataset.a;
    const run = () => mutate(() => API.post(`/leads/${el.dataset.id}/shop/${a}`), { reserve: 'Товар зарезервирован', cancel: 'Готово', reopen: 'Заявка снова новая' }[a], ['/leads', '/shop', '/dashboard']);
    if (a === 'cancel') confirmSheet('Отклонить заявку? Резерв будет снят, товар вернётся на склад.', 'Отклонить', run); else return run();
  },
  'shop-sell'(el) {
    const l = leadsCache.get(+el.dataset.id);
    formSheet(`Продать: ${(l?.device || 'товар').replace(/^Покупка: /, '')}`, `
      <div class="status-preview" style="--c:#16a34a"><i></i><span>Покупатель: <b>${esc(l?.name || '')}</b> · ${fmtPhone(l?.phone)}</span></div>
      ${field('Цена продажи, ₽', inp('price', '', 'inputmode="decimal" placeholder="Как на витрине"'), 'Оставьте пустым — возьмётся цена с витрины')}
      <button class="btn filled block">${icon('check', 20)} Продать и открыть чек</button>`, async (v) => {
      const r = await mutate(() => API.post(`/leads/${el.dataset.id}/shop/sell`, v.price ? { price: num(v.price), location_id: getSettings().deviceLoc } : { location_id: getSettings().deviceLoc }), 'Продано', ['/leads', '/shop', '/dashboard', '/stats']);
      if (r?.receipt_url) openUrl(r.receipt_url);
    });
  },
  'new-sale'() { saleSheet(); },
  async 'sale-print'(el) { try { const r = await API.get(`/shop/sales/${el.dataset.id}/print-link`); openUrl(r.url); } catch (e) { showError(e); } },
  'sale-del'(el) { confirmSheet('Отменить продажу? Товар вернётся на склад.', 'Отменить продажу', () => mutate(() => API.del('/shop/sales/' + el.dataset.id), 'Продажа отменена', ['/shop', '/stats'])); },
  'product-edit'(el) {
    const p = API.cached(shopProductsPath())?.data?.items?.find((x) => x.id === +el.dataset.id);
    if (!p) return;
    if (!API.isAdmin()) { saleSheet(p); return; }
    formSheet(p.title, `
      <div class="grid2">${field('Цена, ₽', inp('price', p.price, 'inputmode="decimal"'))}${field('Закупка, ₽', inp('cost', p.cost, 'inputmode="decimal"'))}</div>
      <div class="stepper-row"><span class="field-label">Остаток, шт</span><div class="stepper">
        <button type="button" class="icon-btn tonal" data-step="-1">−</button><input class="input" name="stock" value="${p.stock}" inputmode="numeric"><button type="button" class="icon-btn tonal" data-step="1">+</button></div></div>
      ${toggle('active', 'Показывать на сайте', !!p.active)}
      <button class="btn filled block">Сохранить</button>
      <button type="button" class="btn tonal block" data-sell>${icon('cash', 20)} Продать</button>
      <button type="button" class="btn text block" data-full>Фото, описание, раздел — в кабинете сайта</button>`, async (v) => {
      await mutate(() => API.put('/shop/products/' + p.id, { price: num(v.price), cost: num(v.cost), stock: num(v.stock), active: !!v.active }), 'Сохранено', ['/shop']);
    });
    $$('[data-step]', sheetEl).forEach((b) => (b.onclick = () => { const i = $('[name=stock]', sheetEl); i.value = Math.max(0, num(i.value) + num(b.dataset.step)); }));
    $('[data-sell]', sheetEl).onclick = () => saleSheet(p);
    $('[data-full]', sheetEl).onclick = () => { closeSheet(); openCabinet('/admin/shop/product/' + p.id); };
  },
  logout() { confirmSheet('Выйти из аккаунта на этом телефоне?', 'Выйти', async () => { await Push.stop(); API.logout(); stopPolling(); render(); }, false); },
  'logout-all'() {
    confirmSheet('Выйти на всех устройствах? Вход закроется и на сайте, и в приложениях.', 'Выйти везде', async () => {
      await Push.stop();
      try { await API.post('/logout-all'); } catch (e) { if (e.kind !== 'auth') { showError(e); return; } }
      API.logout(); stopPolling(); render();
    });
  },
  async 'push-test'() {
    toast('Отправляю…', 1200);
    const st = Push.getState();
    if (!st.registered) await startPush();
    if (!Push.getState().registered) { toast(Push.getState().error || 'Push не включились', 5000); render(false); return; }
    try { await API.post('/push/test'); toast('Отправлено. Уведомление придёт через несколько секунд', 3500); }
    catch (e) { toast(e.message, 6000); }
  },
  'diag-share'() { shareText('Диагностика Ремонт CRM', D.reportText(lastChecks, Capacitor)); },
  'diag-clear'() { D.clearLog(); render(); },
  'diag-cache'() { API.clearCache(); resState.clear(); toast('Кэш очищен'); refresh(); },
  'diag-test'() { D.report(new Error('Тестовая ошибка — так выглядит сообщение о сбое'), 'Проверка'); render(false); },
  'diag-back'() { render(); },
};
// Диагностика доступна и до входа (например, если сайт недоступен)
async function renderDiagStandalone() {
  document.body.classList.add('login-mode');
  $('#app').innerHTML = `<div class="login"><h1>Диагностика</h1><div id="diag-res" class="mt"><div class="empty">${icon('pulse', 40)}<p>Проверяю…</p></div></div>
    <button class="btn tonal block mt" data-act="diag-share">${icon('share', 20)} Отправить отчёт</button>
    <button class="btn filled block mt" data-act="diag-back">Назад ко входу</button></div>`;
  lastChecks = await D.runChecks({ Capacitor, API, Push, Upd });
  const box = $('#diag-res'); if (!box) return;
  box.innerHTML = list(lastChecks.map((c) => `<div class="row diag-row ${c.ok ? '' : 'warn'}"><span class="row-ic diag-dot ${c.ok ? 'ok' : 'bad'}">${icon(c.ok ? 'check' : 'alert', 18)}</span>
    <span class="row-main"><span class="row-title">${esc(c.group)}: ${esc(c.name)}</span><span class="row-sub">${esc(c.detail)}</span>${!c.ok && c.fix ? `<span class="diag-fix">${esc(c.fix)}</span>` : ''}</span></div>`));
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = actions[el.dataset.act];
  if (!fn) return;
  e.preventDefault();
  try {
    const r = fn(el, e);
    if (r?.catch) r.catch((err) => { if (!(err instanceof API.ApiError)) D.report(err, 'Действие «' + el.dataset.act + '»'); });
  } catch (err) { D.report(err, 'Действие «' + el.dataset.act + '»'); }
});

// ================================================================ push (Firebase)
async function startPush() {
  if (!Push.builtIn) { askNotifyPermission(); return; }
  await Push.start({
    onMessage(n) {
      tap(ImpactStyle.Heavy);
      toast(`${n.title || ''}${n.body ? ': ' + n.body : ''}`, 4500);
      API.invalidate('/leads'); API.invalidate('/dashboard'); API.invalidate('/expenses');
      pollLeads();
      const r = parseRoute()[0];
      if (['home', 'leads', 'expenses'].includes(r) && !sheetEl) refresh();
    },
    onOpen(data) { API.invalidate('/leads'); API.invalidate('/dashboard'); go(data.route || 'leads'); },
  });
  if (parseRoute()[0] === 'more' && !sheetEl) render(false);
}

// ================================================================ уведомления о новых заявках
let pollT = null, lastLead = null, notifAsked = false;
async function askNotifyPermission() {
  if (!native) { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); return; }
  if (notifAsked) return;
  notifAsked = true;
  try { const p = await LocalNotifications.checkPermissions(); if (p.display !== 'granted') await LocalNotifications.requestPermissions(); } catch {}
}
async function pollLeads() {
  if (!API.loggedIn()) return;
  try {
    const r = await API.get('/counts' + (lastLead != null ? '?since=' + lastLead : ''));
    const changed = r.new_leads !== ui.newLeads;
    ui.newLeads = r.new_leads;
    if (lastLead != null && r.items.length && getSettings().notify) {
      tap(ImpactStyle.Heavy);
      toast(`${r.items[0].title}: ${r.items[0].body.split('\n')[0]}`, 4000);
      if (!native && 'Notification' in window && Notification.permission === 'granted' && (document.hidden || !document.hasFocus())) {
        r.items.forEach((it) => {
          const n = new Notification(it.title, { body: it.body, tag: 'lead' + it.id, icon: 'icon-512.png' });
          n.onclick = () => { desktop?.show(); window.focus(); go('leads'); n.close(); };
        });
      }
      desktop?.attention(r.new_leads);
      if (native && !Push.active()) LocalNotifications.schedule({ notifications: r.items.map((it) => ({ id: it.id, title: it.title, body: it.body, extra: { route: 'leads' } })) }).catch(() => {});
      API.invalidate('/leads'); API.invalidate('/dashboard');
      const n = parseRoute()[0];
      if (n === 'leads' || n === 'home') refresh(); else render(false);
    } else if (changed && !sheetEl) render(false);
    lastLead = r.max_id;
  } catch { /* связь пропала — проверим позже */ }
}
function startPolling() {
  stopPolling();
  if (!API.loggedIn()) return;
  lastLead = null;
  pollLeads();
  pollT = setInterval(pollLeads, 45000);
}
function stopPolling() { clearInterval(pollT); pollT = null; }

// ================================================================ старт
onSettings(() => { applyTheme(); if (API.loggedIn()) { API.invalidate(''); refresh(); } });
if (native) {
  App.addListener('backButton', () => {
    if (closeSheet()) return;
    const n = parseRoute()[0];
    if (TABS.some((t) => t.id === n)) { if (n !== 'home') { navDir = 'none'; location.hash = '#/home'; } else App.minimizeApp(); }
    else back();
  });
  const openLink = (url) => {
    const id = Scan.orderIdFrom(url);
    if (!id) return;
    if (API.loggedIn()) { closeSheet(true); go('order/' + id); } else { sessionStorage.pendingRoute = 'order/' + id; toast('Войдите, и заказ откроется', 3000); }
  };
  App.addListener('appUrlOpen', (e) => openLink(e.url));
  App.getLaunchUrl().then((r) => { if (r?.url) setTimeout(() => openLink(r.url), 300); }).catch(() => {});
  App.addListener('resume', () => { if (API.loggedIn()) { refresh(); pollLeads(); autoUpdateCheck(); } });
  LocalNotifications.addListener('localNotificationActionPerformed', (a) => { if (a.notification?.extra?.route) go(a.notification.extra.route); }).catch(() => {});
}
desktop?.onNavigate((route) => { closeSheet(true); go(route); });
// Горячие клавиши (компьютер): Ctrl+N — новый заказ, Ctrl+F — поиск, F5 — обновить, Esc — закрыть окно, Alt+← — назад
addEventListener('keydown', (e) => {
  if (!API.loggedIn()) return;
  const k = e.key.toLowerCase();
  if (e.key === 'Escape' && sheetEl) { closeSheet(); return; }
  if ((e.ctrlKey || e.metaKey) && (k === 'n' || k === 'т')) { e.preventDefault(); closeSheet(true); go('order/new'); }
  else if ((e.ctrlKey || e.metaKey) && (k === 'f' || k === 'а')) {
    e.preventDefault();
    const box = $('.view input[type=search]');
    if (box) box.focus(); else actions['search-orders']();
  }
  else if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && (k === 'r' || k === 'к'))) { e.preventDefault(); API.invalidate(''); refresh(); toast('Обновляю…', 900); }
  else if (e.altKey && e.key === 'ArrowLeft' && !TABS.some((t) => t.id === parseRoute()[0])) { e.preventDefault(); back(); }
});
if (desktop) {
  const bar = document.createElement('div');
  bar.id = 'titlebar';
  bar.innerHTML = `<img src="icon-256.png" alt=""><b>Ремонт CRM</b>`;
  document.body.prepend(bar);
}
applyTheme();
if (!location.hash) location.replace('#/home');
render();
if (API.loggedIn()) {
  startPolling();
  API.refreshMe().then(() => render(false)).catch(() => {});
  if (getSettings().notify) startPush();
}
window.__booted = true;
