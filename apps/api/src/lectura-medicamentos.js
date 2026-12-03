// Lectura de los medicamentos FERSUAZ en el reporte de una farmacia (PDF con texto, o lo que lea la IA).
// No inventa: solo propone líneas donde encuentra el nombre de un medicamento del catálogo y sus números;
// la revisión las ve, las corrige si hace falta y confirma.
const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9.,/]+/g, ' ').trim();
const palabras = (t) => norm(t).split(' ').filter(Boolean);
/** Números sueltos de una fila ("4.00", "1,000.00", "156"), sin los que van pegados a unidades (750mg, x100). */
export const numerosDe = (texto) => String(texto).split(/\s+/).map((t) => t.replace(/^RD\$/i, '')).filter((t) => /^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+(\.\d+)?$/.test(t)).map((t) => Number(t.replace(/,/g, '')));

/** El medicamento del catálogo que aparece en el texto (todas las palabras de su nombre; si hay varias presentaciones, la que coincide). */
export function medicamentoEnTexto(texto, catalogo) {
  const ws = new Set(palabras(texto)); const pegado = norm(texto).replace(/\s+/g, '');
  const candidatos = catalogo.filter((m) => { const n = palabras(m.nombre).filter((w) => w.length > 1); return n.length && n.every((w) => ws.has(w) || (w.length >= 5 && pegado.includes(w))); });
  if (candidatos.length <= 1) return candidatos[0] ?? null;
  const cifras = new Set((norm(texto).match(/\d+(\.\d+)?/g) ?? []));
  const puntaje = (m) => (String(m.presentacion ?? '').match(/\d+(\.\d+)?/g) ?? []).filter((d) => cifras.has(d)).length * 10 + palabras(m.nombre).length;
  return [...candidatos].sort((a, b) => puntaje(b) - puntaje(a))[0];
}

/**
 * Líneas de medicamentos en filas de texto (cada fila = las celdas de un renglón del PDF).
 * Toma la cantidad (primer número), el importe (último) y el precio (el del medio, o importe ÷ cantidad).
 * Si el renglón del medicamento no trae números, los busca en el renglón siguiente (formato de factura).
 */
export function medicamentosEnFilas(filas, catalogo) {
  const textos = filas.map((f) => (Array.isArray(f) ? f : f.celdas ?? []).join(' '));
  const out = [];
  for (let i = 0; i < textos.length; i++) {
    const m = medicamentoEnTexto(textos[i], catalogo);
    if (!m) continue;
    let nums = numerosDe(textos[i]);
    if (nums.length < 2 && textos[i + 1] && !medicamentoEnTexto(textos[i + 1], catalogo)) nums = numerosDe(textos[i + 1]);
    if (!nums.length) continue;
    const cantidad = Math.round(nums[0]);
    if (!(cantidad > 0 && cantidad <= 100000)) continue;
    const importe = nums.length > 1 ? nums.at(-1) : null;
    let precio = nums.length >= 3 ? nums[1] : importe != null ? importe / cantidad : null;
    if (importe != null && precio != null && Math.abs(precio * cantidad - importe) > Math.max(1, importe * 0.02)) precio = importe / cantidad;
    out.push({ medicamentoId: m.id, medicamento: m.nombre, texto: textos[i].slice(0, 160), cantidad, precio: precio != null ? Math.round(precio * 100) / 100 : null, importe: importe != null ? Math.round(importe * 100) / 100 : null });
  }
  return out;
}

/** Junta líneas repetidas del mismo medicamento y precio (un reporte puede listarlo en varias páginas). */
export function juntarLineas(lineas) {
  const m = new Map();
  for (const l of lineas) { const k = `${l.medicamentoId}|${l.precio ?? ''}`; const x = m.get(k); if (x) { x.cantidad += l.cantidad; x.importe = x.importe != null && l.importe != null ? Math.round((x.importe + l.importe) * 100) / 100 : null; } else m.set(k, { ...l }); }
  return [...m.values()];
}
