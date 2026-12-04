// App instalable (PWA): registra el service worker y maneja el botón "Instalar la app".
// Cualquier botón con data-instalar abre la instalación: en Android y computadora, el aviso del navegador;
// en iPhone y iPad, los pasos de Safari (Apple no permite instalar con un botón).
let aviso = null;
const instalada = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const esCelular = () => /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

if ('serviceWorker' in navigator) {
  addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => { /* sin app instalable; la web sigue igual */ }); });
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); aviso = e; pintar(); });
addEventListener('appinstalled', () => { aviso = null; pintar(); });

function pasos(titulo, items) {
  let d = document.getElementById('pwa-pasos');
  if (!d) {
    d = document.createElement('dialog'); d.id = 'pwa-pasos'; d.className = 'pwa-pasos'; d.setAttribute('aria-labelledby', 'pwa-pasos-t');
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    document.body.append(d);
  }
  d.innerHTML = '';
  const h = document.createElement('h2'); h.id = 'pwa-pasos-t'; h.textContent = titulo;
  const ol = document.createElement('ol'); for (const t of items) { const li = document.createElement('li'); li.textContent = t; ol.append(li); }
  const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'Entendido'; b.addEventListener('click', () => d.close());
  d.append(h, ol, b); d.showModal(); b.focus();
}

export async function instalarApp() {
  if (instalada()) return;
  if (aviso) { aviso.prompt(); await aviso.userChoice.catch(() => null); aviso = null; pintar(); return; }
  if (esIOS()) return pasos('Instala FERSUAZ en tu iPhone', ['Abre esta página en Safari.', 'Toca el botón Compartir (el cuadro con la flecha hacia arriba).', 'Elige "Agregar a pantalla de inicio" y toca Agregar.', 'Abre FERSUAZ desde el ícono nuevo.']);
  if (esCelular()) return pasos('Instala FERSUAZ en tu celular', ['Abre esta página en Chrome.', 'Toca el menú de tres puntos, arriba a la derecha.', 'Elige "Instalar app" o "Agregar a la pantalla principal".', 'Abre FERSUAZ desde el ícono nuevo.']);
  if (/firefox/i.test(navigator.userAgent)) return pasos('Instala FERSUAZ en tu computadora', ['Firefox no instala apps: abre esta página en Google Chrome o Microsoft Edge.', 'Haz clic en el ícono de instalar, a la derecha de la barra de direcciones.', 'Confirma con "Instalar".']);
  if (/safari/i.test(navigator.userAgent) && !/chrome|edg/i.test(navigator.userAgent)) return pasos('Instala FERSUAZ en tu Mac', ['En Safari, abre el menú Archivo.', 'Elige "Agregar al Dock".', 'Abre FERSUAZ desde el Dock.']);
  return pasos('Instala FERSUAZ en tu computadora', ['Usa Google Chrome o Microsoft Edge.', 'Haz clic en el ícono de instalar, a la derecha de la barra de direcciones (una pantalla con una flecha).', 'Si no lo ves: abre el menú de tres puntos y elige "Transmitir, guardar y compartir", luego "Instalar FERSUAZ" (en Edge: "Aplicaciones", luego "Instalar este sitio como aplicación").', 'FERSUAZ queda en el escritorio y en el menú de inicio, y abre en su propia ventana.']);
}

// ---------- Guía "FERSUAZ, en todos tus equipos" ----------
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, ...hijos) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v); } e.append(...hijos.filter((x) => x != null)); return e; };
/** Ilustración: computadora, laptop, tableta y celular con la "F" de FERSUAZ (sin imágenes externas). */
function equipos() {
  const tile = (x, y, t) => `<rect x="${x - t / 2}" y="${y - t / 2}" width="${t}" height="${t}" rx="${t * 0.24}" fill="#fff"/><text x="${x}" y="${y + t * 0.29}" text-anchor="middle" font-family="Poppins, sans-serif" font-weight="600" font-size="${t * 0.78}" fill="#003463">F</text>`;
  const pantalla = (x, y, w, h, r) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="url(#pwa-g)"/>`;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 440 250'); svg.setAttribute('class', 'pwa-equipos'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<defs><linearGradient id="pwa-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#003463"/><stop offset="1" stop-color="#3085AC"/></linearGradient></defs>
    <rect x="118" y="14" width="206" height="140" rx="12" fill="#0F2A44"/>${pantalla(126, 22, 190, 124, 7)}${tile(221, 84, 52)}
    <path d="M204 154h34l6 34h-46z" fill="#C7D6E3"/><rect x="186" y="186" width="70" height="8" rx="4" fill="#C7D6E3"/>
    <rect x="18" y="118" width="150" height="96" rx="9" fill="#0F2A44"/>${pantalla(25, 125, 136, 82, 5)}${tile(93, 166, 34)}
    <path d="M6 214h174l-10 14H16z" fill="#C7D6E3"/>
    <rect x="318" y="96" width="100" height="134" rx="12" fill="#0F2A44"/>${pantalla(325, 103, 86, 120, 7)}${tile(368, 163, 32)}
    <rect x="286" y="150" width="52" height="94" rx="10" fill="#0F2A44"/>${pantalla(290, 158, 44, 78, 6)}${tile(312, 197, 20)}`;
  return svg;
}
const PASOS = {
  computadora: () => (/firefox/i.test(navigator.userAgent)
    ? ['Firefox no instala apps: abre esta página en Google Chrome o Microsoft Edge.', 'Haz clic en el ícono de instalar, a la derecha de la barra de direcciones.', 'Confirma con "Instalar". FERSUAZ queda en el escritorio y en el menú Inicio.']
    : /safari/i.test(navigator.userAgent) && !/chrome|edg/i.test(navigator.userAgent)
      ? ['En Safari, abre el menú Archivo.', 'Elige "Agregar al Dock".', 'Abre FERSUAZ desde el Dock o desde Aplicaciones.']
      : ['Usa Google Chrome o Microsoft Edge (Windows o Mac).', 'Haz clic en el ícono de instalar, a la derecha de la barra de direcciones (una pantalla con una flecha).', 'Si no lo ves: menú de tres puntos → "Instalar FERSUAZ" (en Edge: Aplicaciones → Instalar este sitio).', 'FERSUAZ queda en el escritorio y en el menú Inicio o en Aplicaciones.']),
  celular: () => (esIOS()
    ? ['Abre esta página en Safari.', 'Toca el botón Compartir (el cuadro con la flecha hacia arriba).', 'Elige "Agregar a pantalla de inicio" y toca Agregar.', 'Abre FERSUAZ desde su ícono, como cualquier app.']
    : ['Abre esta página en Chrome.', 'Toca el menú de tres puntos, arriba a la derecha.', 'Elige "Instalar app" o "Agregar a la pantalla principal".', 'Abre FERSUAZ desde su ícono, como cualquier app.']),
  actualizada: () => ['No hay que descargar nada más: la app se actualiza sola cada vez que la abres.', 'Usa tu mismo correo y contraseña de FERSUAZ.', 'Tus avisos, vouchers y rutas son los mismos que en la web.'],
};
export function guiaInstalar() {
  let d = document.getElementById('pwa-guia');
  if (d) { d.showModal(); return; }
  d = el('dialog', { id: 'pwa-guia', class: 'pwa-guia', 'aria-labelledby': 'pwa-guia-t' });
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  const lista = el('ol', { class: 'pwa-guia-pasos' });
  const tabs = [['computadora', 'Computadora'], ['celular', 'Celular'], ['actualizada', 'Siempre actualizada']];
  const grupo = el('div', { class: 'pwa-guia-tabs', role: 'tablist', 'aria-label': 'Dónde instalar' });
  const elegir = (k) => {
    for (const b of grupo.children) { const on = b.dataset.k === k; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
    lista.replaceChildren(...PASOS[k]().map((t) => el('li', {}, t)));
    lista.className = `pwa-guia-pasos${k === 'actualizada' ? ' sin-num' : ''}`;
  };
  for (const [k, t] of tabs) {
    const b = el('button', { type: 'button', role: 'tab', 'data-k': k, 'aria-controls': 'pwa-guia-lista' }, t);
    b.addEventListener('click', () => elegir(k));
    b.addEventListener('keydown', (e) => { if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return; const bs = [...grupo.children]; const i = (bs.indexOf(b) + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length; bs[i].focus(); bs[i].click(); });
    grupo.append(b);
  }
  lista.id = 'pwa-guia-lista'; lista.setAttribute('role', 'tabpanel');
  const principal = el('button', { type: 'button', class: 'btn pwa-guia-btn' });
  const nota = el('p', { class: 'pwa-guia-nota' }, '¿Ya la instalaste? Ábrela desde el escritorio, el menú Inicio o la pantalla de tu celular.');
  const pintarBtn = () => {
    const directo = Boolean(aviso);
    // Con el aviso del navegador se instala con un clic; sin él (iPhone, Firefox…), los pasos de arriba lo explican.
    principal.replaceChildren(el('span', { 'aria-hidden': 'true', class: 'pwa-guia-flecha' }, '↓'), ' Instalar FERSUAZ');
    principal.hidden = !directo;
  };
  principal.addEventListener('click', async () => {
    if (!aviso) return;
    aviso.prompt(); await aviso.userChoice.catch(() => null); aviso = null; pintar(); d.close();
  });
  const cerrar = el('button', { type: 'button', class: 'pwa-guia-cerrar' }, 'Cerrar');
  cerrar.addEventListener('click', () => d.close());
  d.addEventListener('close', () => document.querySelector('[data-guia][aria-expanded]')?.setAttribute('aria-expanded', 'false'));
  d.append(
    el('div', { class: 'pwa-guia-arte' }, equipos()),
    el('div', { class: 'pwa-guia-cuerpo' },
      el('h2', { id: 'pwa-guia-t' }, 'FERSUAZ, en todos tus equipos'),
      el('p', { class: 'pwa-guia-intro' }, 'Instala la app en tu computadora o en tu celular: se abre en su propia ventana, con tus avisos al instante.'),
      grupo, lista, principal, nota, cerrar));
  document.body.append(d);
  elegir(esCelular() ? 'celular' : 'computadora'); pintarBtn();
  addEventListener('beforeinstallprompt', pintarBtn); addEventListener('appinstalled', pintarBtn);
  d.showModal();
  (aviso ? principal : grupo.querySelector('[aria-selected="true"]')).focus();
}

/** Muestra u oculta los botones de instalar: dentro de la app ya instalada no tienen sentido. */
export function pintar() {
  for (const b of document.querySelectorAll('[data-instalar], [data-guia]')) {
    b.hidden = instalada();
    if (!b.dataset.listo) { b.dataset.listo = '1'; b.addEventListener('click', (e) => { e.preventDefault(); guiaInstalar(); }); }
  }
}
export { instalada };
addEventListener('DOMContentLoaded', pintar);
pintar();
