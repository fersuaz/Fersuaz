// Guardia de correos para TODA la plataforma: cualquier <input type="email">.
// - Al salir del campo arregla lo seguro (espacios, mayúsculas, comas, @ doble) y revisa el resto.
// - Si el correo está mal escrito (gmial.com, hotmail.con, sin @) muestra el error y el botón "Usar …".
// - No deja continuar: bloquea el envío del formulario o el botón principal mientras el correo esté mal.
// Campos de búsqueda o de entrada a la cuenta llevan data-correo="buscar": solo sugieren, no bloquean.
// El servidor vuelve a validar con las mismas reglas (correo-forma.js).
import { errorCorreo, limpiarCorreo, sugerirCorreo } from './correo-forma.js';

const ES_CORREO = 'input[type="email"]';
const visible = (el) => Boolean(el.offsetParent || el.getClientRects().length);
const omitido = (el) => el.dataset.correo === 'propio'; // el registro tiene su propia revisión (con el servidor)
const soloSugiere = (el) => el.dataset.correo === 'buscar' || el.readOnly || el.disabled;
// Botones que nunca se bloquean: cancelar, cerrar, quitar, volver, agregar filas, ver.
const NEUTRO = /^\s*(\+|cancelar|cerrar|quitar|volver|atr[aá]s|agregar|añadir|ver\b|mostrar|ocultar|omitir|salir|no\b)/i;

function caja(input) {
  let c = input.__cajaCorreo;
  if (c?.isConnected) return c;
  c = document.createElement('div');
  c.className = 'correo-aviso'; c.id = `${input.id || 'correo'}-revision-${Math.random().toString(36).slice(2, 7)}`;
  c.setAttribute('role', 'alert'); c.hidden = true;
  input.insertAdjacentElement('afterend', c);
  input.setAttribute('aria-describedby', [input.getAttribute('aria-describedby'), c.id].filter(Boolean).join(' '));
  input.__cajaCorreo = c;
  return c;
}

function ponerValor(input, v) {
  if (input.value === v) return;
  input.value = v;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Revisa un campo. Devuelve true si se puede continuar. */
export function revisarCampo(input, { limpiar = true } = {}) {
  if (limpiar && input.value) ponerValor(input, limpiarCorreo(input.value));
  const v = input.value.trim();
  const msg = v ? errorCorreo(v) : null;
  const c = msg || input.__cajaCorreo ? caja(input) : null;
  if (!msg) {
    input.removeAttribute('aria-invalid');
    if (c) { c.hidden = true; c.replaceChildren(); }
    input.__ultimoCorreo = null;
    return true;
  }
  const bloquea = !soloSugiere(input);
  // Mismo valor ya revisado y a la vista: no se redibuja (así el clic en "Usar …" no se pierde).
  if (!c.hidden && input.__ultimoCorreo === v) return !bloquea;
  input.__ultimoCorreo = v;
  input.setAttribute('aria-invalid', 'true');
  const sug = sugerirCorreo(v);
  c.replaceChildren(document.createTextNode(`${msg} `));
  if (sug) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sugerencia'; b.textContent = `Usar ${sug}`;
    b.addEventListener('click', () => { ponerValor(input, sug); revisarCampo(input); input.focus(); });
    c.append(b);
  }
  c.hidden = false;
  return !bloquea;
}

/** Revisa todos los correos visibles dentro de un contenedor; enfoca el primero con error. */
export function correosBien(cont) {
  let primero = null;
  for (const el of cont.querySelectorAll(ES_CORREO)) {
    if (!visible(el) || omitido(el) || soloSugiere(el) || !el.value.trim()) continue;
    if (!revisarCampo(el) && !primero) primero = el;
  }
  if (primero) { primero.focus(); primero.scrollIntoView?.({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); return false; }
  return true;
}

function instalar() {
  if (document.__guardiaCorreo) return;
  document.__guardiaCorreo = true;
  document.addEventListener('focusout', (e) => { if (e.target.matches?.(ES_CORREO) && !omitido(e.target)) revisarCampo(e.target); }, true);
  // Mientras corrige: el aviso se quita en cuanto el correo queda bien (no molesta mientras escribe).
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches?.(ES_CORREO) && !omitido(el) && el.getAttribute('aria-invalid') === 'true' && !errorCorreo(el.value.trim())) revisarCampo(el, { limpiar: false });
  }, true);
  // Formularios (incluye el diálogo general): no se envían con un correo mal escrito.
  document.addEventListener('submit', (e) => {
    const s = e.submitter;
    if (s && (s.formNoValidate || /^(cancelar|cancel)$/i.test(s.value ?? '') || NEUTRO.test(s.textContent ?? ''))) return;
    if (!correosBien(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  // Botones que guardan o envían fuera de un formulario (type="button").
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button, a.btn, a.btn-sec');
    if (!b || b.type === 'submit' && b.form) return;
    if (b.matches('.sugerencia, .btn-enlace, .chip, .chip-sug, [aria-expanded], [role="tab"], [data-sin-guardia]') || NEUTRO.test(b.textContent ?? '')) return;
    const cont = b.closest('form, dialog, fieldset, .tarjeta, [role="dialog"]');
    if (!cont || !cont.querySelector(ES_CORREO)) return;
    if (!correosBien(cont)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
instalar();
