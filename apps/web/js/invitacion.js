// Invitación al personal de FERSUAZ: la persona elige su contraseña y su cuenta queda activa.
import { apiBase } from './api.js';
import './correo-guardia.js';

const q = new URLSearchParams(location.search);
const i = q.get('i'); const t = q.get('t');
history.replaceState(null, '', location.pathname); // el enlace no se queda en la barra ni en el historial
const base = apiBase() || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://localhost:8080' : '');
const titulo = document.getElementById('v-titulo'); const texto = document.getElementById('v-texto');
const form = document.getElementById('inv-form'); const boton = document.getElementById('v-boton');
const c1 = document.getElementById('inv-clave'); const c2 = document.getElementById('inv-clave2'); const err = document.getElementById('inv-err');

function fin(ok, t1, p) { titulo.textContent = t1; titulo.className = ok ? 'ok' : 'error'; texto.textContent = p; form.hidden = true; boton.hidden = false; boton.focus(); }

async function ver() {
  if (!i || !t) { fin(false, 'Este enlace no está completo', 'Abre el botón del correo otra vez o pide una invitación nueva a la gerencia.'); return; }
  try {
    const r = await fetch(`${base}/api/invitacion?i=${encodeURIComponent(i)}&t=${encodeURIComponent(t)}`, { credentials: 'omit' });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) { fin(false, 'La invitación ya no sirve', b.error ?? 'Venció, ya se usó o fue anulada. Pide una nueva a la gerencia.'); return; }
    titulo.textContent = `Hola, ${b.nombre.split(' ')[0]}`;
    texto.textContent = `Te invitaron a FERSUAZ.NET como ${b.rolNombre}. Elige tu contraseña para entrar con ${b.email}.`;
    form.hidden = false; c1.focus();
  } catch { fin(false, 'No pudimos conectar', 'Revisa tu conexión a internet y abre el enlace otra vez.'); }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault(); err.textContent = ''; c1.removeAttribute('aria-invalid'); c2.removeAttribute('aria-invalid');
  if (c1.value !== c2.value) { err.textContent = 'Las dos contraseñas no son iguales.'; c2.setAttribute('aria-invalid', 'true'); c2.focus(); return; }
  const b0 = form.querySelector('button'); b0.disabled = true;
  try {
    const r = await fetch(`${base}/api/invitacion/aceptar`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', body: JSON.stringify({ i, t, password: c1.value }) });
    const b = await r.json().catch(() => ({}));
    if (r.status === 422) { err.textContent = b.fields?.password ?? b.error; c1.setAttribute('aria-invalid', 'true'); c1.focus(); return; }
    if (!r.ok) { fin(false, 'No pudimos crear tu cuenta', b.error ?? 'Intenta de nuevo o pide una invitación nueva.'); return; }
    fin(true, 'Tu cuenta está lista', 'Ya puedes entrar a FERSUAZ.NET con tu correo y la contraseña que elegiste.');
  } catch { err.textContent = 'No pudimos conectar. Revisa tu conexión e intenta de nuevo.'; }
  finally { b0.disabled = false; }
});
ver();
