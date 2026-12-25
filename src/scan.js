// Сканер QR-кода заказа камерой (квитанция, акт выдачи, наклейка на устройстве).
// Работает внутри приложения на всех платформах: камера через getUserMedia, распознавание —
// встроенный BarcodeDetector (Android), иначе библиотека jsQR (iPhone, Windows).
import jsQR from 'jsqr';

// Номер заказа из текста QR: ссылка https://сайт/q/123.подпись, ссылка remontcrm://order/123
// или ручной ввод «123», «№123», «#123».
export function orderIdFrom(text) {
  const s = String(text || '').trim();
  let m = s.match(/\/q\/(\d{1,9})\.[A-Za-z0-9_-]{4,}/) || s.match(/^remontcrm:\/\/order\/(\d{1,9})\b/i)
    || s.match(/^(?:№|#|N|n)?\s*(\d{1,9})$/);
  return m ? Number(m[1]) : null;
}

const ERR = {
  NotAllowedError: 'Нет доступа к камере. Разрешите камеру для «Ремонт CRM» в настройках телефона (Приложения → Ремонт CRM → Разрешения).',
  SecurityError: 'Нет доступа к камере. Разрешите камеру для «Ремонт CRM» в настройках.',
  NotFoundError: 'Камера не найдена. Введите номер заказа вручную.',
  OverconstrainedError: 'Камера не найдена. Введите номер заказа вручную.',
  NotReadableError: 'Камера занята другим приложением. Закройте его и попробуйте снова.',
};

let detector = null;
async function makeDetector() {
  try {
    if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats()).includes('qr_code')) {
      return new window.BarcodeDetector({ formats: ['qr_code'] });
    }
  } catch { /* нет — значит jsQR */ }
  return null;
}

/**
 * Открывает камеру поверх приложения. Возвращает текст QR-кода, строку ручного ввода или null (закрыли).
 * icon(name) — значки приложения, чтобы окно выглядело как остальные.
 */
export function scan({ icon, title = 'Наведите камеру на QR-код заказа' } = {}) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'scan';
    el.innerHTML = `
      <video playsinline muted autoplay></video>
      <div class="scan-frame" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <div class="scan-top">
        <button class="icon-btn scan-btn" data-x aria-label="Закрыть">${icon('close')}</button>
        <span class="scan-title">${title}</span>
        <button class="icon-btn scan-btn" data-torch aria-label="Фонарик" hidden>${icon('torch')}</button>
      </div>
      <div class="scan-bottom">
        <div class="scan-msg" role="status"></div>
        <form class="scan-manual">
          <input name="n" inputmode="numeric" enterkeyhint="go" placeholder="или номер заказа" autocomplete="off" maxlength="12">
          <button class="btn filled sm">Открыть</button>
        </form>
      </div>`;
    document.body.appendChild(el);
    requestAnimationFrame(() => el.classList.add('open'));
    const video = el.querySelector('video');
    const msg = el.querySelector('.scan-msg');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let stream = null, timer = null, done = false, torchOn = false;

    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      removeEventListener('keydown', onKey, true);
      el.classList.remove('open');
      setTimeout(() => el.remove(), 200);
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };
    addEventListener('keydown', onKey, true);
    el.querySelector('[data-x]').onclick = () => finish(null);
    el.querySelector('.scan-manual').onsubmit = (e) => {
      e.preventDefault();
      const v = e.target.n.value.trim();
      if (v) finish(v);
    };

    const tick = async () => {
      if (done) return;
      try {
        if (video.readyState >= 2 && video.videoWidth) {
          let text = null;
          if (detector) {
            const codes = await detector.detect(video);
            text = codes[0]?.rawValue || null;
          } else {
            // уменьшаем кадр: распознаётся так же, а телефон не греется
            const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
            const w = canvas.width = Math.round(video.videoWidth * k);
            const h = canvas.height = Math.round(video.videoHeight * k);
            ctx.drawImage(video, 0, 0, w, h);
            const img = ctx.getImageData(0, 0, w, h);
            text = jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' })?.data || null;
          }
          if (text) { el.classList.add('found'); setTimeout(() => finish(text), 120); return; }
        }
      } catch { /* кадр не прочитался — пробуем следующий */ }
      timer = setTimeout(tick, detector ? 150 : 110);
    };

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        msg.textContent = 'Камера недоступна на этом устройстве. Введите номер заказа вручную.';
        return;
      }
      try {
        detector = detector || await makeDetector();
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (done) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() || {};
        if (caps.torch) {
          const b = el.querySelector('[data-torch]');
          b.hidden = false;
          b.onclick = async () => {
            torchOn = !torchOn;
            try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); b.classList.toggle('on', torchOn); } catch { /* не поддерживается */ }
          };
        }
        tick();
      } catch (e) {
        msg.textContent = ERR[e?.name] || `Камера не запустилась: ${e?.message || e}. Введите номер заказа вручную.`;
        el.classList.add('no-camera');
      }
    })();
  });
}
