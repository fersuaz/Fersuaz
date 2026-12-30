// Página del botón "Verificar mi correo" que llega en el correo. El enlace lleva un id y una firma (no el código).
import { apiBase } from './api.js';
import './correo-guardia.js';

const q = new URLSearchParams(location.search);
const titulo = document.getElementById('v-titulo');
const texto = document.getElementById('v-texto');
const boton = document.getElementById('v-boton');
const registro = q.get('r') === '1';
// La firma no se queda en la barra ni en el historial.
history.replaceState(null, '', location.pathname);

function mostrar(ok, t, p) {
  titulo.textContent = t; titulo.className = ok ? 'ok' : 'error'; texto.textContent = p;
  if (!registro || !ok) boton.hidden = false;
  boton.focus?.();
}

async function verificar() {
  const f = q.get('f'); const t = q.get('t');
  if (!f || !t) { mostrar(false, 'Este enlace no está completo', 'Abre el botón del correo otra vez o escribe el código en FERSUAZ.NET.'); return; }
  const base = apiBase() || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://localhost:8080' : '');
  try {
    const r = await fetch(`${base}/api/auth/verificar-enlace`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ f, t, r: registro ? '1' : '0' }) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) { mostrar(false, 'No pudimos verificar tu correo', b.error ?? 'El enlace venció o ya se usó. Pide un código nuevo desde FERSUAZ.NET.'); return; }
    if (registro) mostrar(true, 'Tu correo quedó confirmado', 'Vuelve a la pantalla de registro y presiona Continuar. Ya no necesitas escribir el código.');
    else mostrar(true, 'Tu correo quedó verificado', 'Desde ahora te llegarán a este correo los avisos importantes de tu cuenta.');
  } catch {
    mostrar(false, 'No pudimos conectar', 'Revisa tu conexión a internet y abre el botón del correo otra vez.');
  }
}
verificar();
