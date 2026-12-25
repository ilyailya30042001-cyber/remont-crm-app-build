// Расшифровка panic-логов iPhone (panic-full-*.ips).
// База расшифровок встроена в приложение; по кнопке «Обновить» приходит свежая с сервера CRM
// и хранится на устройстве, пока не выйдет новая версия приложения с базой новее.
import builtIn from '../server/panic_db.json';

const KEY = 'repaircrm.panicdb';
let db = (() => {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.version > builtIn.version && Array.isArray(s.rules)) return s; } catch {}
  return builtIn;
})();
// Скомпилированные шаблоны: неправильный шаблон из базы не должен ломать расшифровку остальных
let compiled = compile(db);
function compile(d) {
  return d.rules.map((r) => ({ ...r, rx: r.re.map((p) => { try { return new RegExp(p, 'i'); } catch { return null; } }).filter(Boolean) }));
}

export const info = () => ({ version: db.version, updated: db.updated, rules: db.rules.length, sensors: Object.keys(db.sensors).length });

// Свежая база с сервера: true — обновилась, false — уже последняя
export async function update(get) {
  const r = await get('/panic-db?have=' + db.version);
  if (r.same || !(r.version > db.version) || !Array.isArray(r.rules)) return false;
  db = r; compiled = compile(r);
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch {}
  return true;
}

// ---------------------------------------------------------------- разбор файла
const unq = (s) => { try { return JSON.parse('"' + s + '"'); } catch { return s.replace(/\\n/g, '\n').replace(/\\"/g, '"'); } };
const field = (text, name) => { const m = text.match(new RegExp('"' + name + '"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"')); return m ? unq(m[1]) : ''; };

export function parse(text) {
  text = String(text || '').replace(/^\uFEFF/, '').trim();
  let head = {}, body = {};
  const nl = text.indexOf('\n');
  if (text.startsWith('{') && nl > 0) {
    try { head = JSON.parse(text.slice(0, nl)); } catch {}
    try { body = JSON.parse(text.slice(nl + 1)); } catch {}
  } else if (text.startsWith('{')) { try { body = JSON.parse(text); } catch {} }
  let panic = typeof body.panicString === 'string' ? body.panicString : field(text, 'panicString');
  if (!panic) panic = text;   // вставили только текст паники
  const product = body.product || field(text, 'product') || (text.match(/\biPhone\d+,\d+\b/) || [])[0] || '';
  const os = head.os_version || body.build || field(text, 'os_version') || field(text, 'build') || (text.match(/iPhone OS [\d.]+(?: \(\w+\))?/) || [])[0] || '';
  const date = head.timestamp || body.date || field(text, 'timestamp') || field(text, 'date') || '';
  // Главная часть — до служебного хвоста: там список драйверов, по нему искать нельзя (совпадёт всё подряд)
  const cut = panic.search(/\n\s*(?:Debugger message|Memory ID|OS release type|OS version:|Kernel version|Panicked task|Kernel slide|loaded kexts|Kernel Extensions in backtrace)/i);
  const main = (cut > 0 ? panic.slice(0, cut) : panic.slice(0, 2500)).trim();
  const first = main.split('\n')[0].replace(/^panic\(cpu \d+ caller 0x[0-9a-f]+\):\s*/i, '').trim();
  const sm = main.match(/Missing sensor\(s\):\s*([^\n]*)/i);
  const sensors = sm ? sm[1].split(/[\s,;]+/).map((s) => s.trim()).filter((s) => /^[A-Za-z][\w]{1,7}$/.test(s)) : [];
  const proc = (main.match(/no successful checkins from (\S+)/i) || [])[1] || '';
  return { ok: /panic|watchdog|Missing sensor/i.test(panic), product, model: db.models[product] || '', os: String(os).replace(/^iPhone OS /, 'iOS '), date, first, main, sensors, proc, bugType: head.bug_type || '' };
}

export function analyze(text) {
  const p = parse(text);
  const sensors = [...new Set(p.sensors)].map((code) => ({ code, ...(db.sensors[code.toLowerCase()] || { unknown: true }) }));
  const found = compiled.filter((r) => r.rx.some((x) => x.test(p.main))).sort((a, b) => b.prio - a.prio);
  // Общая «служба зависла» не нужна, если нашлась точная расшифровка службы
  const hits = found.some((r) => r.id.startsWith('wd-') && r.id !== 'wd-generic') ? found.filter((r) => r.id !== 'wd-generic') : found;
  return { ...p, sensorsInfo: sensors, rules: hits.map(({ rx, re, ...r }) => r) };
}

// Текстовый отчёт: для отправки коллеге или в заметку заказа
export function report(a) {
  const L = [`Расшифровка panic-лога${a.model || a.product ? ' · ' + (a.model || a.product) : ''}${a.os ? ' · ' + a.os : ''}`];
  if (a.date) L.push('Дата: ' + a.date);
  if (a.first) L.push('Ошибка: ' + a.first.slice(0, 300));
  for (const s of a.sensorsInfo) L.push(s.unknown ? `\nДатчик ${s.code}: нет в базе` : `\nДатчик ${s.code} — ${s.name}\nГде: ${s.where}\n${s.check.map((c, i) => `${i + 1}. ${c}`).join('\n')}`);
  for (const r of a.rules) L.push(`\n${r.title}\n${r.cause}\n${r.check.map((c, i) => `${i + 1}. ${c}`).join('\n')}`);
  if (!a.rules.length && !a.sensorsInfo.length) L.push('\nРасшифровка не найдена');
  return L.join('\n');
}
