// Ayudas de escritura compartidas: teléfono dominicano con guiones y revisión de correo.
// Solo ayudan; el servidor vuelve a validar todo.
import { errorCorreo, formaCorreo, sugerirCorreo as sugerir } from './correo-forma.js';

/** 8492522828 → 849-252-2828 mientras se escribe. Acepta pegar con +1, espacios o paréntesis. */
export function formatoTelefono(valor) {
  let d = String(valor ?? '').replace(/\D/g, '');
  if (d.startsWith('1')) d = d.slice(1); // código de país +1; los números dominicanos empiezan por 8
  d = d.slice(0, 10);
  return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 10)].filter(Boolean).join('-');
}
export function activarTelefono(input) {
  if (!input || input.dataset.telefonoActivo) return;
  input.dataset.telefonoActivo = '1'; input.dataset.formato = 'telefono';
  input.setAttribute('maxlength', '12'); input.setAttribute('placeholder', '809-555-0000');
  input.addEventListener('input', () => {
    const antes = input.value; const pos = input.selectionStart ?? antes.length;
    const digitosAntes = antes.slice(0, pos).replace(/\D/g, '').length;
    input.value = formatoTelefono(antes);
    let i = 0, n = 0; while (i < input.value.length && n < digitosAntes) { if (/\d/.test(input.value[i])) n++; i++; }
    input.setSelectionRange(i, i);
  });
}

// Reglas de correo compartidas con la API (correo-forma.js).
export { sugerirCorreo } from './correo-forma.js';
export function correoValido(c) { return formaCorreo(c) && !errorCorreo(c); }

/** Revisa el correo al salir del campo y ofrece la corrección con un botón. */
export function activarCorreo(input, salida) {
  if (!input || !salida) return;
  const revisar = () => {
    salida.replaceChildren();
    const v = input.value.trim(); if (!v) return;
    if (!correoValido(v)) { salida.textContent = 'Revisa el correo: debe ser como nombre@dominio.com, sin espacios.'; input.setAttribute('aria-invalid', 'true'); return; }
    input.removeAttribute('aria-invalid');
    const s = sugerir(v);
    if (s) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sugerencia'; b.textContent = `Usar ${s}`;
      b.addEventListener('click', () => { input.value = s; salida.replaceChildren(); input.focus(); });
      salida.append(`¿Quisiste decir ${s}? `, b);
    }
  };
  input.addEventListener('blur', revisar);
  input.addEventListener('input', () => { if (salida.textContent) salida.replaceChildren(); });
}
