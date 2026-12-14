// Pie de página público y del panel: íconos de redes sociales (solo las que tienen enlace) y documentos legales
// vigentes (términos y privacidad). Los enlaces se configuran en el panel: Marketing › Redes y documentos.
import { apiBase } from './api.js';

export const ICONOS = {
  youtube: '<path d="M21.6 7.2a2.7 2.7 0 0 0-1.9-1.9C18 4.8 12 4.8 12 4.8s-6 0-7.7.5a2.7 2.7 0 0 0-1.9 1.9C2 8.9 2 12 2 12s0 3.1.4 4.8a2.7 2.7 0 0 0 1.9 1.9c1.7.5 7.7.5 7.7.5s6 0 7.7-.5a2.7 2.7 0 0 0 1.9-1.9c.4-1.7.4-4.8.4-4.8s0-3.1-.4-4.8ZM10 15.1V8.9l5.2 3.1L10 15.1Z" fill="currentColor"/>',
  instagram: '<rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.4" cy="6.6" r="1.3" fill="currentColor"/>',
  facebook: '<path d="M13.5 21v-7.6h2.6l.4-3h-3V8.5c0-.9.3-1.5 1.5-1.5h1.6V4.3c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.8v3h2.6V21h3.1Z" fill="currentColor"/>',
  whatsapp: '<path d="M12 2.5a9.4 9.4 0 0 0-8.1 14.2L2.5 21.5l4.9-1.3A9.4 9.4 0 1 0 12 2.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8.6 7.6c.2-.4.4-.4.7-.4h.5c.2 0 .4 0 .5.4l.7 1.7c.1.2 0 .4-.1.6l-.5.6c-.1.1-.2.3 0 .5.5.9 1.7 2.1 2.7 2.6.2.1.4.1.5 0l.6-.7c.2-.2.4-.2.6-.1l1.6.8c.2.1.4.2.4.4 0 .3-.1 1-.6 1.4-.5.5-1.3.7-2 .6-1.1-.2-2.6-.8-3.9-2.1-1.4-1.4-2.1-2.9-2.3-3.9-.1-.8.2-1.5.5-1.8Z" fill="currentColor"/>',
};
export const NOMBRES = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', whatsapp: 'WhatsApp' };
export const svgRed = (r, t = 22) => `<svg viewBox="0 0 24 24" width="${t}" height="${t}" aria-hidden="true" focusable="false">${ICONOS[r]}</svg>`;

async function json(ruta) {
  try { const r = await fetch(`${apiBase()}${ruta}`, { credentials: 'omit' }); return r.ok ? r.json() : null; } catch { return null; }
}

export async function pintarRedes(raiz = document) {
  const cajas = [...raiz.querySelectorAll('[data-redes]')]; if (!cajas.length) return;
  const d = await json('/api/publico/redes'); const redes = d?.redes ?? {};
  const con = Object.keys(ICONOS).filter((r) => redes[r]);
  for (const caja of cajas) {
    caja.innerHTML = con.map((r) => `<li><a href="${redes[r].replace(/"/g, '%22')}" target="_blank" rel="noopener noreferrer" aria-label="FERSUAZ en ${NOMBRES[r]} (se abre en otra pestaña)">${svgRed(r)}</a></li>`).join('');
    caja.hidden = !con.length;
  }
}

export async function pintarLegal(raiz = document) {
  const cajas = [...raiz.querySelectorAll('[data-legal]')]; if (!cajas.length) return;
  const d = await json('/api/publico/legal'); const docs = d?.documentos ?? {};
  for (const caja of cajas) {
    const t = caja.dataset.legal; const x = docs[t];
    if (!x?.version) continue;
    const fecha = new Date(`${x.actualizado}T12:00:00`).toLocaleDateString('es-DO', { day: 'numeric', month: 'long', year: 'numeric' });
    caja.innerHTML = `<a class="legal-doc" href="${apiBase()}/api/publico/legal/${t}" target="_blank" rel="noopener">Leer el documento vigente (PDF)</a><span class="legal-ver">Versión ${x.version}, actualizada el ${fecha}.</span>`;
    caja.hidden = false;
    document.querySelectorAll('.legal-pendiente').forEach((p) => { p.hidden = true; });
  }
}

if (!document.querySelector('script[data-panel]')) { pintarRedes(); pintarLegal(); }
