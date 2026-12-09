// Acceso unificado: pestañas, inicio de sesión, recuperar acceso y ver contraseña.
// El registro (pestaña "Crear cuenta") lo maneja registro.js.
import { apiBase } from './api.js';
import { activarDesplegables } from './desplegable.js';
import { activarNumeros } from './numeros.js';
import './registro.js';

const tabs = [...document.querySelectorAll('[role="tab"]')];
const titulo = document.getElementById('acceso-titulo');

function showTab(name, { focus = false, push = true } = {}) {
  tabs.forEach((t) => {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    if (on && focus) t.focus();
  });
  titulo.textContent = name === 'entrar' ? 'Iniciar sesión' : 'Crear cuenta';
  document.title = `${titulo.textContent} | FERSUAZ`;
  if (push) {
    const page = name === 'entrar' ? 'entrar.html' : 'registro.html';
    history.replaceState(null, '', page + location.search);
  }
}
document.querySelectorAll('[data-tab]').forEach((el) => el.addEventListener('click', () => showTab(el.dataset.tab, { focus: el.getAttribute('role') !== 'tab' })));
document.querySelector('.pestanas').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const cur = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
  showTab(tabs[(cur + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length].dataset.tab, { focus: true });
});
tabs.forEach((t) => { t.tabIndex = t.getAttribute('aria-selected') === 'true' ? 0 : -1; });

// Ver u ocultar contraseña
document.querySelectorAll('.ojo').forEach((b) => b.addEventListener('click', () => {
  const input = document.getElementById(b.getAttribute('aria-controls'));
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.setAttribute('aria-pressed', String(show));
  b.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
}));

// Recuperar acceso
const login = document.getElementById('entrar');
const rec = document.getElementById('recuperar');
function openRecover(open) {
  login.hidden = open; rec.hidden = !open;
  (open ? rec.querySelector('input') : login.querySelector('input')).focus();
}
document.querySelector('[data-abrir="recuperar"]').addEventListener('click', () => openRecover(true));
document.querySelector('[data-cerrar="recuperar"]').addEventListener('click', () => openRecover(false));
if (location.hash === '#recuperar') { showTab('entrar', { push: false }); openRecover(true); }

const say = (id, kind, text) => { const s = document.getElementById(id); s.dataset.kind = kind; s.textContent = text; };

// Recuperar acceso en dos pasos: 1) el correo recibe un código de 6 números; 2) código + contraseña nueva.
const paso2 = document.getElementById('rec-paso2');
const recBtn = rec.querySelector('button[type="submit"]');
const reenviar = document.getElementById('rec-reenviar');
const baseApi = () => apiBase() || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://localhost:8080' : '');
const postJson = async (ruta, datos) => {
  const r = await fetch(`${baseApi()}${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(datos) });
  return { ok: r.ok, body: await r.json().catch(() => ({})) };
};
async function pedirCodigo() {
  if (!rec.email.value.trim()) return say('status-recuperar', 'error', 'Escribe el correo de tu cuenta.');
  if (!baseApi()) return say('status-recuperar', 'error', 'La recuperación todavía no está conectada al servidor.');
  recBtn.disabled = true;
  try {
    const { ok, body } = await postJson('/api/auth/recuperar', { email: rec.email.value.trim() });
    if (!ok) return say('status-recuperar', 'error', body.error ?? 'No pudimos enviar el código. Intenta de nuevo.');
    paso2.hidden = false; reenviar.hidden = false; rec.email.readOnly = true;
    recBtn.textContent = 'Cambiar mi contraseña';
    document.getElementById('rec-ayuda').textContent = 'Escribe el código que te llegó y tu contraseña nueva. El código vence en 15 minutos.';
    say('status-recuperar', 'ok', body.mensaje);
    rec.codigo.focus();
  } catch { say('status-recuperar', 'error', 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.'); }
  finally { recBtn.disabled = false; }
}
reenviar.addEventListener('click', pedirCodigo);
rec.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (paso2.hidden) return pedirCodigo();
  if (rec.codigo.value.replace(/\D/g, '').length !== 6) return say('status-recuperar', 'error', 'Escribe los 6 números del código.');
  if (rec.nueva.value !== rec.repetir.value) return say('status-recuperar', 'error', 'Las contraseñas nuevas no coinciden.');
  recBtn.disabled = true;
  try {
    const { ok, body } = await postJson('/api/auth/recuperar/confirmar', { email: rec.email.value.trim(), codigo: rec.codigo.value, nueva: rec.nueva.value });
    if (!ok) return say('status-recuperar', 'error', body.fields?.nueva ?? body.error ?? 'No pudimos cambiar tu contraseña.');
    // Listo: vuelve a iniciar sesión con el correo puesto.
    const email = rec.email.value.trim();
    rec.reset(); rec.email.readOnly = false; paso2.hidden = true; reenviar.hidden = true; recBtn.textContent = 'Enviarme un código';
    openRecover(false); login.email.value = email;
    say('status-entrar', 'ok', 'Listo, tu contraseña quedó cambiada. Inicia sesión con la nueva.');
    login.password.focus();
  } catch { say('status-recuperar', 'error', 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.'); }
  finally { recBtn.disabled = false; }
});

// Recordarme: el correo se recuerda en este equipo; la sesión dura lo que dure la pestaña salvo que se marque.
try { const m = localStorage.getItem('fersuaz.email'); if (m) { login.email.value = m; login.recordar.checked = true; } } catch {}

// Después de crear la cuenta: a Iniciar sesión, con el correo escrito y el mensaje del registro.
document.addEventListener('fz:registrado', (e) => {
  const { email, message, activa } = e.detail ?? {};
  showTab('entrar');
  if (email) login.email.value = email;
  say('status-entrar', activa ? 'ok' : 'info', message ?? (activa ? 'Tu cuenta está lista. Inicia sesión.' : 'Solicitud recibida.'));
  (activa ? login.password : login.email).focus();
  window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});

login.addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = login.querySelector('button[type="submit"]');
  if (!login.email.value.trim() || !login.password.value) return say('status-entrar', 'error', 'Escribe tu correo o usuario y tu contraseña.');
  const base = apiBase() || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://localhost:8080' : '');
  if (!base) return say('status-entrar', 'error', 'El inicio de sesión todavía no está conectado al servidor.');
  btn.disabled = true; btn.textContent = 'Entrando…';
  try {
    const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: login.email.value, password: login.password.value }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) return say('status-entrar', 'error', body.error ?? 'No pudimos iniciar tu sesión.');
    const store = login.recordar.checked ? localStorage : sessionStorage;
    try {
      store.setItem('fersuaz.token', body.token);
      if (login.recordar.checked) localStorage.setItem('fersuaz.email', login.email.value.trim()); else localStorage.removeItem('fersuaz.email');
    } catch {}
    say('status-entrar', 'ok', `Hola, ${body.user.fullName}. Abriendo tu panel…`);
    // Volver a la página de la tienda de donde vino (solo páginas propias del sitio).
    const volver = new URLSearchParams(location.search).get('volver') ?? '';
    location.href = /^(tienda|producto)\.html(\?id=[\w-]+)?$/.test(volver) ? volver : 'panel.html';
  } catch { say('status-entrar', 'error', 'No pudimos conectar con el servidor. Revisa tu conexión e intenta de nuevo.'); }
  finally { btn.disabled = false; btn.textContent = 'Continuar'; }
});

activarDesplegables();
activarNumeros();
