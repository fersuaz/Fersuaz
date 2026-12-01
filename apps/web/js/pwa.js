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

/** Muestra u oculta los botones de instalar: dentro de la app ya instalada no tienen sentido. */
export function pintar() {
  for (const el of document.querySelectorAll('[data-instalar]')) {
    el.hidden = instalada();
    if (!el.dataset.listo) { el.dataset.listo = '1'; el.addEventListener('click', (e) => { e.preventDefault(); instalarApp(); }); }
  }
}
export { instalada };
addEventListener('DOMContentLoaded', pintar);
pintar();
