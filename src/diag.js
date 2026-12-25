// Диагностика: перехват ошибок, журнал, понятные причины и самопроверка
const LOG_KEY = 'repaircrm.errors';
const MAX = 50;

let log = [];
try { log = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch { log = []; }

// Перевод технических ошибок в понятные причины
const RULES = [
  [/QuotaExceeded|quota/i, 'Закончилось место для данных приложения. Освободите память телефона или очистите кэш в «Диагностике».'],
  [/localStorage|SecurityError|access is denied/i, 'Хранилище данных недоступно (режим инкогнито или запрет в настройках браузера). Данные не будут сохраняться.'],
  [/JSON|Unexpected token|Unexpected end/i, 'Сервер прислал повреждённый ответ. Попробуйте ещё раз; если повторяется — проверьте сервер.'],
  [/not implemented|UNIMPLEMENTED|plugin is not implemented/i, 'Функция недоступна на этой платформе (нужен нативный плагин). В браузере часть функций не работает.'],
  [/Failed to fetch|NetworkError|Load failed/i, 'Нет подключения к сети или ресурс недоступен.'],
  [/Permission|NotAllowedError|denied/i, 'Нет разрешения. Разрешите доступ приложению в настройках телефона.'],
  [/Share canceled|AbortError|cancel/i, 'Действие отменено пользователем.'],
  [/Cannot read prop|undefined is not an object|is not a function|null/i, 'Внутренняя ошибка приложения: не найдены нужные данные. Возможно, запись была удалена. Вернитесь назад и попробуйте снова.'],
];
export function explain(err) {
  if (err?.name === 'ApiError' && err.message) return err.message;
  const msg = String(err?.message || err || '');
  for (const [re, text] of RULES) if (re.test(msg) || re.test(err?.name || '')) return text;
  return 'Непредвиденная ошибка. Подробности ниже — их можно отправить разработчику.';
}

export function report(err, context = '') {
  const e = {
    date: new Date().toISOString(),
    context,
    name: err?.name || 'Error',
    message: String(err?.message || err),
    stack: String(err?.stack || '').split('\n').slice(0, 6).join('\n'),
    route: location.hash,
    reason: explain(err),
  };
  if (/cancel|AbortError/i.test(e.message)) return e; // отмены не логируем
  log.unshift(e);
  log = log.slice(0, MAX);
  try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch {}
  showBanner(e);
  console.error('[diag]', context, err);
  return e;
}
export const getLog = () => log;
export function clearLog() { log = []; try { localStorage.removeItem(LOG_KEY); } catch {} }

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function showBanner(e) {
  let el = document.getElementById('diag-banner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'diag-banner';
    document.body.appendChild(el);
  }
  el.innerHTML = `<div class="db-title">Что-то пошло не так</div>
    <div class="db-reason">${esc(e.reason)}</div>
    <div class="db-tech">${esc(e.context ? e.context + ': ' : '')}${esc(e.message)}</div>
    <div class="db-actions"><a href="#/diag">Диагностика</a><button type="button" data-dismiss>Скрыть</button></div>`;
  el.classList.add('show');
  el.querySelector('[data-dismiss]').onclick = () => el.classList.remove('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 12000);
}

// Экран, если упал рендер всей страницы
export function errorScreen(err) {
  const e = report(err, 'Отображение экрана');
  return `<div class="crash">
    <div class="crash-ic">!</div>
    <h2>Экран не открылся</h2>
    <p class="crash-reason">${esc(e.reason)}</p>
    <pre class="crash-tech">${esc(e.name)}: ${esc(e.message)}\n${esc(e.stack)}</pre>
    <div class="btn-col">
      <a class="btn filled block" href="#/home">На главную</a>
      <a class="btn tonal block" href="#/diag">Открыть диагностику</a>
    </div></div>`;
}

export function installGlobalHandlers() {
  addEventListener('error', (ev) => report(ev.error || ev.message, 'Ошибка скрипта'));
  addEventListener('unhandledrejection', (ev) => report(ev.reason, 'Ошибка операции'));
}

// Безопасный вызов: ошибка не роняет приложение, а показывает причину
export function guard(fn, context) {
  return async (...args) => {
    try { return await fn(...args); } catch (err) { report(err, context); }
  };
}

// ---------------- Самопроверка
const css = (p, v) => { try { return CSS.supports(p, v); } catch { return false; } };
export async function runChecks({ Capacitor, API, Push, Upd }) {
  const res = [];
  const add = (group, name, ok, detail, fix = '') => res.push({ group, name, ok, detail, fix });
  const native = Capacitor.isNativePlatform();
  const DEV = window.desktop ? 'Компьютер' : 'Телефон';
  const auth = API.getAuth();

  // ---- Связь
  const online = navigator.onLine !== false;
  add('Связь', window.desktop ? 'Интернет на компьютере' : 'Интернет на телефоне', online, online ? 'Есть подключение' : 'Нет сети', 'Включите Wi-Fi или мобильные данные.');
  add('Связь', 'Адрес сервера', /^https:\/\//i.test(auth.server), auth.server,
    'Адрес должен начинаться с https://. Выйдите и введите адрес сайта заново.');
  let pong = null;
  try {
    pong = await API.ping();
    add('Связь', 'Сайт CRM отвечает', true, `«${pong.data.shop_name || API.host()}», ${pong.ms} мс`);
    add('Связь', 'Скорость ответа', pong.ms < 1500, pong.ms + ' мс', 'Сервер отвечает медленно: слабый интернет или сервер перегружен.');
    add('Связь', 'Версия API сервера', pong.data.api >= 1, 'v' + pong.data.api, 'Обновите mobile_api.py на сервере.');
    const srv = pong.data.server_time ? new Date(String(pong.data.server_time).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(pong.data.server_time) ? '' : 'Z')) : null;
    if (srv && !isNaN(srv)) {
      const skew = Math.round(Math.abs(Date.now() - srv) / 60000);
      add('Связь', window.desktop ? 'Время на компьютере' : 'Время на телефоне', skew < 10, skew ? `Расходится с сервером на ${skew} мин` : 'Совпадает с сервером',
        'Включите «Дата и время сети» в настройках телефона — иначе вход может не работать.');
    }
  } catch (e) {
    add('Связь', 'Сайт CRM отвечает', false, e.message, e.kind === 'no_api'
      ? 'Скопируйте mobile_api.py и обновлённый app.py на сервер и перезапустите службу CRM.'
      : e.kind === 'server_down' ? 'Проверьте, запущена ли служба CRM на сервере (systemctl status).' : 'Проверьте интернет и адрес сайта.');
  }

  // ---- Аккаунт
  if (!API.loggedIn()) {
    add('Аккаунт', 'Вход выполнен', false, auth.expired || 'Не выполнен вход', 'Войдите с логином и паролем от /admin.');
  } else if (pong) {
    try {
      const m = await API.get('/me');
      add('Аккаунт', 'Вход выполнен', true, `${m.user.name} (${m.is_admin ? 'администратор' : 'мастер'})`);
      add('Аккаунт', 'Точка', !!(m.is_admin || m.user.location_id), m.user.location_name || (m.is_admin ? 'Все точки' : 'Не назначена'),
        'Администратор должен назначить вам точку в разделе «Пользователи» на сайте.');
    } catch (e) {
      add('Аккаунт', 'Вход выполнен', false, e.message, e.kind === 'auth' ? 'Войдите заново.' : '');
    }
  }

  // ---- Телефон и приложение
  const desk = window.desktop;
  add(DEV, 'Версия приложения', true, __APP_VERSION__);
  if (Upd?.platform() && API.loggedIn()) {
    const u = await Upd.check(true);
    if (u.error === 'old_server') add(DEV, 'Обновления', true, 'Сервер пока не раздаёт обновления (нужно update65)');
    else if (u.error) add(DEV, 'Обновления', false, 'Не удалось проверить: ' + u.error, 'Проверьте связь с сервером.');
    else if (Upd.hasUpdate()) add(DEV, 'Обновления', false, `Доступна версия ${u.info.version}`, 'Ещё → Обновить приложение.');
    else add(DEV, 'Обновления', true, u.info?.available ? 'Установлена последняя версия' : 'Новых версий на сервере нет');
  }
  add(DEV, 'Платформа', true, native ? `Приложение (${Capacitor.getPlatform()})` : desk ? `Windows-приложение (Electron ${desk.versions.electron})` : 'Браузер');
  if (!native && 'Notification' in window) {
    const p = Notification.permission;
    add(DEV, 'Уведомления о заявках', p === 'granted', p === 'granted' ? 'Разрешены' : p === 'denied' ? 'Запрещены' : 'Ещё не разрешены',
      desk ? 'Windows: Параметры → Система → Уведомления → включите для «Ремонт CRM».' : 'Разрешите уведомления для сайта в настройках браузера.');
  }
  let storage = false;
  try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); storage = true; } catch {}
  add(DEV, 'Хранилище', storage, storage ? 'Работает' : 'Недоступно', 'Вход не будет запоминаться. Освободите память телефона.');
  const modern = css('backdrop-filter', 'blur(2px)') || css('-webkit-backdrop-filter', 'blur(2px)');
  add(DEV, 'Системный WebView', modern && css('color', 'oklch(50% 0.1 200)'), modern ? 'Современный' : 'Устаревший',
    'Обновите «Android System WebView» и Chrome в Google Play.');
  if (native) {
    for (const name of ['App', 'Haptics', 'Share', 'Browser', 'LocalNotifications']) {
      const ok = Capacitor.isPluginAvailable(name);
      add(DEV, 'Модуль ' + name, ok, ok ? 'Доступен' : 'Не найден', 'Переустановите приложение.');
    }
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications');
      const p = await LocalNotifications.checkPermissions();
      add(DEV, 'Разрешение на уведомления', p.display === 'granted', p.display === 'granted' ? 'Разрешено' : 'Запрещено',
        'Настройки → Приложения → Ремонт CRM → Уведомления → включить.');
    } catch {}
  }

  // ---- Push-уведомления
  if (Push && API.loggedIn()) {
    const why = Push.unavailableReason();
    add('Push', 'Поддержка в этой сборке', !why, why || 'Firebase подключён',
      native ? 'Соберите приложение с файлом настроек Firebase (см. README).' : '');
    if (!why) {
      const st = Push.getState();
      add('Push', 'Телефон зарегистрирован', st.registered, st.registered ? 'Да' : st.error || 'Ещё нет',
        'Включите «Новые заявки» в «Ещё → Уведомления» и разрешите уведомления.');
    }
    if (pong) {
      try {
        const s = await API.get('/push/status');
        add('Push', 'Отправка с сервера', s.configured, s.configured ? 'Ключ Firebase установлен' : s.problem,
          'Положите ключ сервисного аккаунта Firebase в data/firebase-key.json на сервере и перезапустите службу.');
        if (s.configured && s.last_error) add('Push', 'Последняя отправка', false, s.last_error, 'Проверьте ключ Firebase и доступ сервера к fcm.googleapis.com.');
        if (!why) add('Push', 'Устройств вашего аккаунта', s.devices > 0, String(s.devices), 'Перезапустите приложение, чтобы телефон зарегистрировался.');
      } catch (e) {
        add('Push', 'Отправка с сервера', false, e.status === 404 || e.kind === 'no_api' ? 'На сервере старая версия без push (нужно update63)' : e.message);
      }
    }
  }

  // ---- Журнал
  const recent = log.filter((e) => Date.now() - new Date(e.date) < 864e5).length;
  add('Журнал', 'Ошибки за сутки', recent === 0, recent ? recent + ' шт. (см. ниже)' : 'Нет');
  return res;
}

export function reportText(checks, Capacitor) {
  return [
    'Диагностика Ремонт CRM — ' + new Date().toLocaleString('ru-RU'),
    'Платформа: ' + Capacitor.getPlatform(),
    'UA: ' + navigator.userAgent, '',
    ...checks.map((c) => `${c.ok ? '✓' : '✗'} [${c.group}] ${c.name}: ${c.detail}${!c.ok && c.fix ? ' → ' + c.fix : ''}`), '',
    'Журнал ошибок:',
    ...(log.length ? log.slice(0, 20).map((e) => `${e.date} ${e.route} ${e.context}: ${e.message}\n${e.stack}`) : ['пусто']),
  ].join('\n');
}
