// «Жидкое стекло» плавающих элементов (тема iOS 27): размытие, преломление у краёв, насыщенность, дымка, кант.
// glass — 0 (матовое) … 1 (прозрачное). Размытие и насыщенность делает браузер (backdrop-filter),
// преломление — SVG-фильтр feDisplacementMap с картой смещений, посчитанной по форме капсулы.
// Преломление в backdrop-filter умеет только Chromium (Android, Windows); в Safari (iPhone) остаётся размытие.

const EDGE = 18, POWER = 20;          // ширина зоны преломления у края и сила, px
const SCALE = POWER * 4;              // диапазон смещений карты: |смещение| ≤ 2·POWER (длина нормали ≈ 2)
const NS = 'http://www.w3.org/2000/svg';
const ua = navigator.userAgent;
export const canRefract = /Chrome\//.test(ua) && !/iPhone|iPad|iPod/.test(ua);

// Параметры стекла → CSS-переменные на <html>
export function apply(glass) {
  const g = Math.min(1, Math.max(0, glass));
  const r = document.documentElement.style;
  r.setProperty('--lg-blur', (3 + 17 * (1 - g)).toFixed(2) + 'px');
  // дымка 0.72 − 0.47·glass, но не меньше 0.45: иначе подписи вкладок не читаются над пёстрым содержимым
  r.setProperty('--lg-haze', Math.max(0.45, 0.72 - 0.47 * g).toFixed(3));
}

// Расстояние со знаком до капсулы w×h (радиус — половина высоты): < 0 внутри
function sd(x, y, w, h) {
  const r = h / 2;
  const qx = Math.abs(x - w / 2) - w / 2 + r, qy = Math.abs(y - h / 2) - h / 2 + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Карта смещений для feDisplacementMap: R/G = 0.5 + смещение/SCALE.
// Как в шейдере: пиксель берётся из точки c − n·t²·power, n — ненормализованный градиент расстояния.
const maps = new Map();
function mapUrl(w, h) {
  const key = w + 'x' + h;
  if (maps.has(key)) return maps.get(key);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'); const img = ctx.createImageData(w, h); const d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const cx = x + 0.5, cy = y + 0.5;
    const t = Math.min(1, Math.max(0, 1 + sd(cx, cy, w, h) / EDGE));
    let dx = 0, dy = 0;
    if (t > 0) {
      const nx = sd(cx + 1, cy, w, h) - sd(cx - 1, cy, w, h), ny = sd(cx, cy + 1, w, h) - sd(cx, cy - 1, w, h);
      dx = -nx * t * t * POWER; dy = -ny * t * t * POWER;
    }
    const i = (y * w + x) * 4;
    d[i] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + dx / SCALE)));
    d[i + 1] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + dy / SCALE)));
    d[i + 2] = 128; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const url = cv.toDataURL('image/png');
  maps.set(key, url);
  return url;
}

// SVG-фильтр с картой под текущий размер панели (один на приложение)
function filterFor(w, h) {
  let svg = document.getElementById('lg-svg');
  if (!svg) {
    svg = document.createElementNS(NS, 'svg'); svg.id = 'lg-svg'; svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.classList.add('lg-svg');
    svg.innerHTML = `<filter id="lg-refract" x="0" y="0" width="100%" height="100%" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">
      <feImage result="map" x="0" y="0" preserveAspectRatio="none"/>
      <feDisplacementMap in="SourceGraphic" in2="map" scale="${SCALE}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
    document.body.appendChild(svg);
  }
  const im = svg.querySelector('feImage');
  if (im.dataset.size !== w + 'x' + h) {
    im.setAttribute('width', w); im.setAttribute('height', h);
    im.setAttribute('href', mapUrl(w, h)); im.dataset.size = w + 'x' + h;
  }
}

// Кант: градиент из (0,0) в (ширина·0.25, высота) — угол и длина зависят от размера панели
function rim(el, w, h) {
  const dx = w * 0.25, dy = h, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
  const angle = Math.atan2(dx, -dy) * 180 / Math.PI;          // угол CSS: от «вверх» по часовой
  const line = w * ux + h * uy;                               // длина линии градиента CSS для этого угла
  const end = Math.min(100, (len / line) * 100);
  el.style.setProperty('--rim-angle', angle.toFixed(1) + 'deg');
  el.style.setProperty('--rim-mid', (end / 2).toFixed(1) + '%');
  el.style.setProperty('--rim-end', end.toFixed(1) + '%');
}

// Выделение активной вкладки: переезжает с прошлого места
let lastGlow = null;
function glow(bar, animate) {
  const g = bar.querySelector('.tab-glow'); const act = bar.querySelector('.tab.active');
  if (!g) return;
  if (!act) { g.hidden = true; lastGlow = null; return; }
  g.hidden = false;
  const to = { x: act.offsetLeft, w: act.offsetWidth };
  if (animate && lastGlow && (lastGlow.x !== to.x || lastGlow.w !== to.w)) {
    g.classList.add('still'); g.style.transform = `translateX(${lastGlow.x}px)`; g.style.width = lastGlow.w + 'px';
    g.getBoundingClientRect();                                // зафиксировать старое место, затем — плавно на новое
    g.classList.remove('still');
  }
  g.style.transform = `translateX(${to.x}px)`; g.style.width = to.w + 'px';
  lastGlow = to;
}

let ro = null;
// Вызывать после каждой отрисовки экрана
export function mount(animate = true) {
  const bar = document.querySelector('[data-theme=ios] .tabbar-inner');
  if (!bar || getComputedStyle(bar).display === 'none' || bar.offsetHeight > 90) { ro?.disconnect(); return; }   // на ПК — боковое меню
  const fit = (anim) => {
    const w = Math.round(bar.offsetWidth), h = Math.round(bar.offsetHeight);
    if (!w || !h) return;
    rim(bar, w, h);
    if (canRefract && document.documentElement.classList.contains('lg-refract')) filterFor(w, h);
    glow(bar, anim);
  };
  fit(animate);
  ro?.disconnect();
  ro = new ResizeObserver(() => fit(false));
  ro.observe(bar);
}
