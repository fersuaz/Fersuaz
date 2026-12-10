// Panel de trabajo FERSUAZ. Muestra a cada rol solo lo suyo; el servidor vuelve a comprobar cada permiso.
import { apiBase } from './api.js';
import { activarDesplegables } from './desplegable.js';
import { activarNumeros } from './numeros.js';
import { verImagen, verGaleria } from './visor.js';
import { descargarXlsx, imprimirPdf, imprimirDocumento, escaparHtml } from './exportar.js';
import { instalarApp, instalada } from './pwa.js';

// ---------------------------------------------------------------- utilidades
const $ = (s, r = document) => r.querySelector(s);
const fmtRD = new Intl.NumberFormat('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtN = new Intl.NumberFormat('es-DO');
const RD = (n) => `RD$ ${fmtRD.format(Number(n) || 0)}`;
const hoy = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const mesActual = () => hoy().slice(0, 7);
const fecha = (s) => (s ? new Date(`${String(s).slice(0, 10)}T12:00:00`).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ROLES = { administrador: 'Administrador', gerencia: 'Gerencia', supervisor: 'Supervisor', representante: 'Representante', finanzas: 'Finanzas', dependiente: 'Dependiente de farmacia', medico: 'Médico' };
const ESTADOS = { pendiente: 'Pendiente', aprobado: 'Aprobado', rechazado: 'Rechazado', aprobada: 'Aprobada', rechazada: 'Rechazada', anulado: 'Anulado', alerta: 'Alerta', ok: 'Cubierto', sin_inventario: 'Sin inventario', validada: 'Validada', validado: 'Validado', recibido: 'Recibido', confirmado: 'Confirmado', despachado: 'Despachado', entregado: 'Entregado', cancelado: 'Cancelado' };

/** Crea elementos sin innerHTML: todo texto entra como textContent. */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const chip = (estado) => h('span', { class: `chip ${estado}` }, ESTADOS[estado] ?? estado);
/** URL de una foto de Google de un lugar (la sirve la API; la clave de Google no llega al navegador). */
const urlFoto = (f, w = 400) => `${API}/api/lugares/foto?n=${encodeURIComponent(f.nombre)}&w=${w}`;
/** Celda con miniatura de la foto del lugar (clic: todas sus fotos en el visor, con su atribución). */
function conFoto(x, contenido) {
  const fs = x.fotos?.items ?? [];
  if (!fs.length) return h('div', { class: 'lugar-celda' }, h('span', { class: 'lugar-mini vacia', 'aria-hidden': 'true' }), h('div', {}, contenido));
  const abrir = () => verGaleria(fs.map((f) => ({ url: urlFoto(f, 1200), nombre: x.nombre, detalle: `Foto de Google Maps${f.autores?.length ? `: ${f.autores.map((a) => a.nombre).filter(Boolean).join(', ')}` : ''}` })), 0);
  return h('div', { class: 'lugar-celda' },
    h('button', { type: 'button', class: 'lugar-mini', onclick: abrir, 'aria-label': `Ver ${fs.length} foto(s) de ${x.nombre}` },
      h('img', { src: urlFoto(fs[0], 200), alt: '', loading: 'lazy', decoding: 'async', onerror: (e) => { e.target.closest('.lugar-mini').classList.add('vacia'); e.target.remove(); } }),
      fs.length > 1 ? h('span', { class: 'lugar-mini-n' }, String(fs.length)) : null),
    h('div', {}, contenido));
}
/** Botón para traer de Google las fotos de los lugares registrados que aún no las tienen (por tandas). */
function botonFotos(tipo) {
  if (!['administrador', 'gerencia', 'supervisor'].includes(yo.role)) return null;
  const b = h('button', { class: 'btn-sec btn-peq', type: 'button' }, 'Traer fotos de Google');
  const st = h('span', { class: 'hint', 'aria-live': 'polite' });
  b.addEventListener('click', async () => {
    b.disabled = true; let total = 0; let con = 0;
    try {
      for (;;) {
        const r = (await api('POST', '/api/lugares/fotos/traer', { tipo, limite: 40 })).item;
        total += r.consultados; con += r.conFotos;
        st.textContent = r.faltan ? `Revisados ${fmtN.format(total)}; faltan ${fmtN.format(r.faltan)}…` : `Listo: ${fmtN.format(total)} revisado(s), ${fmtN.format(con)} con fotos.`;
        if (!r.faltan || !r.consultados) break;
      }
      if (total) router(); else st.textContent = 'Todos los lugares de Google ya tienen sus fotos revisadas.';
    } catch (e) { st.textContent = e.message; }
    finally { b.disabled = false; }
  });
  return h('div', { class: 'acciones acciones-fotos' }, b, st);
}

// ---------------------------------------------------------------- sesión y API
const API = apiBase() || (['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://localhost:8080' : '');
function token() { try { return sessionStorage.getItem('fersuaz.token') || localStorage.getItem('fersuaz.token'); } catch { return null; } }
function salir() { try { sessionStorage.removeItem('fersuaz.token'); localStorage.removeItem('fersuaz.token'); } catch {} location.href = 'entrar.html'; }

class ApiError extends Error { constructor(status, body) { super(body?.error || 'Error inesperado.'); this.status = status; this.fields = body?.fields; } }
// ---------------------------------------------------------------- avisos de confirmación
// Después de cada acción que guarda, aprueba, cancela o rechaza algo, aparece un aviso que dice qué se hizo.
let accionPendiente = null;
let avisosEnPausa = false; // carga masiva: un solo aviso al final, no uno por fila
const SIN_AVISO = /\/(leer|propuesta|estimar|login|cambiar-clave|leer-todas|ruta|verificar|verificar-correo)(\?|$)|\/notificaciones\/|\/verificar-correo\/|\/por-asignar\//;
const HECHO = { aprobar: 'aprobado', rechazar: 'rechazado', eliminar: 'eliminado', anular: 'anulado', guardar: 'guardado', enviar: 'enviado', cancelar: 'cancelado', cerrar: 'cerrado', quitar: 'quitado', confirmar: 'confirmado' };
function textoAccion(etiqueta) {
  // "Sí, rechazar" → "Listo: rechazado."; "Guardar cambios" → "Listo: guardado (cambios)."
  const t = String(etiqueta ?? '').replace(/\s+/g, ' ').replace(/…$/, '').replace(/^sí,\s*/i, '').trim();
  if (!t) return 'Listo. Los cambios se guardaron.';
  const [v, ...resto] = t.split(' ');
  const p = HECHO[v.toLowerCase()];
  return p ? `Listo: ${p}${resto.length ? ` (${resto.join(' ')})` : ''}.` : `Listo. Se completó: ${t}.`;
}
function aviso(texto, tipo = 'ok') {
  let zona = document.getElementById('avisos');
  if (!zona) { zona = h('div', { id: 'avisos', class: 'avisos', role: 'status', 'aria-live': 'polite' }); document.body.append(zona); }
  const caja = h('div', { class: `aviso-flotante ${tipo}` },
    h('span', { class: 'aviso-icono', 'aria-hidden': 'true' }, tipo === 'ok' ? '✓' : tipo === 'error' ? '!' : 'i'), h('span', {}, texto),
    h('button', { type: 'button', class: 'aviso-cerrar', 'aria-label': 'Cerrar aviso', onclick: () => caja.remove() }, '×'));
  zona.append(caja);
  setTimeout(() => caja.remove(), tipo === 'error' ? 9000 : 5000);
}
async function api(method, path, body) {
  if (!API) throw new ApiError(0, { error: 'El panel todavía no está conectado al servidor.' });
  let r;
  try {
    r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}` }, body: body && JSON.stringify(body) });
  } catch { throw new ApiError(0, { error: 'No pudimos conectar con el servidor. Revisa tu conexión.' }); }
  if (r.status === 401) { salir(); throw new ApiError(401, { error: 'Tu sesión terminó.' }); }
  const data = await r.json().catch(() => ({}));
  // La administración activó la verificación del correo mientras la persona estaba dentro: se le muestra la pantalla del código.
  if (r.status === 403 && data.verificarCorreo && typeof yo !== 'undefined' && yo && !yo.verificarCorreo) { location.reload(); }
  if (!r.ok) { accionPendiente = null; throw new ApiError(r.status, data); }
  if (method !== 'GET') { if (!SIN_AVISO.test(path) && !avisosEnPausa) aviso(textoAccion(accionPendiente)); accionPendiente = null; }
  return data;
}

// ---------------------------------------------------------------- formularios
/** Zona para arrastrar y soltar archivos (o hacer clic). Envuelve un input de archivo; el resto del código lo usa igual. */
function zonaArchivo(input) {
  input.classList.add('sr-only');
  const varios = input.multiple;
  const nombre = h('span', { class: 'za-nombre', 'aria-live': 'polite' }, varios ? 'Ningún archivo elegido' : 'Ningún archivo elegido');
  const zona = h('label', { class: 'za', for: input.id },
    h('span', { class: 'za-icono', 'aria-hidden': 'true' }, '⇪'),
    h('span', { class: 'za-texto' }, h('strong', {}, varios ? 'Arrastra aquí los archivos' : 'Arrastra aquí el archivo'), h('span', {}, ' o haz clic para elegirlo')),
    nombre, input);
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const pintar = () => {
    const fs = [...(input.files ?? [])];
    nombre.textContent = !fs.length ? 'Ningún archivo elegido' : fs.length === 1 ? `${fs[0].name} (${kb(fs[0].size)})` : `${fs.length} archivos elegidos`;
    zona.classList.toggle('con-archivo', fs.length > 0);
  };
  input.addEventListener('change', pintar);
  ['dragenter', 'dragover'].forEach((t) => zona.addEventListener(t, (e) => { e.preventDefault(); zona.classList.add('activa'); }));
  ['dragleave', 'dragend'].forEach((t) => zona.addEventListener(t, () => zona.classList.remove('activa')));
  zona.addEventListener('drop', (e) => {
    e.preventDefault(); zona.classList.remove('activa');
    const fs = [...e.dataTransfer.files]; if (!fs.length) return;
    const dt = new DataTransfer(); (varios ? fs : fs.slice(0, 1)).forEach((f) => dt.items.add(f));
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return zona;
}
function campo(name, label, attrs = {}, hint) {
  const id = `f-${name.replace(/\W/g, '-')}-${Math.random().toString(36).slice(2, 7)}`;
  if (attrs.type === 'file') {
    const input = h('input', { id, name, ...attrs, 'aria-describedby': `${id}-e` });
    return h('div', { class: 'field' }, h('span', { class: 'za-etq' }, label, hint ? h('span', { class: 'hint' }, ` ${hint}`) : null), zonaArchivo(input), h('p', { class: 'error', id: `${id}-e`, dataset: { for: name } }));
  }
  const input = attrs.options
    ? h('select', { id, name, required: attrs.required }, h('option', { value: '' }, attrs.placeholder ?? 'Elige una opción'), ...attrs.options.map((o) => h('option', { value: o.value, selected: o.value === attrs.value }, o.label)))
    : h('input', { id, name, type: 'text', ...attrs, 'aria-describedby': `${id}-e` });
  return h('div', { class: 'field' }, h('label', { for: id }, label, hint ? h('span', { class: 'hint' }, ` ${hint}`) : null), input, h('p', { class: 'error', id: `${id}-e`, dataset: { for: name } }));
}
function mostrarErrores(form, err) {
  form.querySelectorAll('.error:not(.aviso)').forEach((e) => { e.textContent = ''; });
  form.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
  const f = err?.fields ?? {};
  let primero = null;
  for (const [k, msg] of Object.entries(f)) {
    const p = form.querySelector(`.error[data-for="${CSS.escape(k)}"]`);
    if (p) { p.textContent = msg; const inp = p.parentElement.querySelector('input,select'); inp?.setAttribute('aria-invalid', 'true'); primero ??= inp; }
  }
  primero?.focus();
}
function estado(el, kind, msg) { el.className = `aviso ${kind}`; el.textContent = msg; el.hidden = !msg; }
async function enviar(form, boton, fn) {
  const st = form.querySelector('.aviso') ?? form.appendChild(h('div', { class: 'aviso', role: 'status', hidden: true }));
  const txt = boton.textContent; boton.disabled = true; boton.textContent = 'Guardando…'; accionPendiente = txt;
  try { mostrarErrores(form); st.hidden = true; st.textContent = ''; const r = await fn(); return r; }
  catch (e) { mostrarErrores(form, e); estado(st, 'error', e.message); return null; }
  finally { boton.disabled = false; boton.textContent = txt; }
}
function confirmar(titulo, cuerpo, { okTexto = 'Confirmar', pedirMotivo = false, etiquetaMotivo = 'Motivo', sugerencias = null, corregir = null, casilla = null, campos = null } = {}) {
  const d = $('#dialogo');
  $('#dialogo-titulo').textContent = titulo;
  const c = $('#dialogo-cuerpo'); c.replaceChildren(h('p', {}, cuerpo));
  let motivo; let caja;
  if (pedirMotivo) {
    motivo = h('textarea', { id: 'motivo', rows: 3 });
    c.append(h('label', { for: 'motivo', class: 'hint' }, etiquetaMotivo));
    // Respuestas rápidas: un clic llena el motivo (y marca si el usuario puede corregirlo).
    if (sugerencias?.length) {
      const chips = sugerencias.map((x) => h('button', { type: 'button', class: 'chip-sug', 'aria-pressed': 'false', onclick: (e) => {
        motivo.value = x.texto; chips.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
        if (corr && x.corregible != null) corr.checked = x.corregible;
        motivo.focus();
      } }, x.texto));
      c.append(h('div', { class: 'sugerencias', role: 'group', 'aria-label': 'Respuestas rápidas' }, ...chips));
    }
    c.append(motivo);
  }
  // Rechazo que el usuario puede corregir: la respuesta es { motivo, corregible }.
  let corr = null;
  if (corregir) { corr = h('input', { type: 'checkbox', checked: Boolean(corregir.marcada) }); c.append(h('label', { class: 'check', style: 'margin-top:.75rem' }, corr, h('span', {}, corregir.texto))); }
  // Una casilla opcional: la respuesta es { casilla: true | false } en vez de true.
  if (casilla) { caja = h('input', { type: 'checkbox', checked: casilla.marcada !== false }); c.append(h('label', { class: 'check', style: 'margin-top:.75rem' }, caja, h('span', {}, casilla.texto))); }
  // Campos opcionales: la respuesta es { nombre: valor } con lo que se escribió.
  const entradas = (campos ?? []).map((x) => { const el = x.opciones ? h('select', { id: `dlg-${x.name}`, name: x.name }, ...x.opciones.map(([v, l]) => h('option', { value: v, selected: String(x.value ?? '') === v }, l)))
    : h('input', { id: `dlg-${x.name}`, name: x.name, type: x.type ?? 'text', value: x.value ?? '', autocomplete: 'off', ...(x.inputmode ? { inputmode: x.inputmode } : {}) }); c.append(h('div', { class: 'field' }, h('label', { for: `dlg-${x.name}` }, x.label), el)); return el; });
  $('#dialogo-ok').textContent = okTexto;
  d.showModal();
  const soloVer = ['Cerrar', 'Listo', 'Entendido'].includes(okTexto);
  return new Promise((res) => d.addEventListener('close', () => {
    const ok = d.returnValue === 'ok';
    // Confirmado: la próxima acción guardada se anuncia con este nombre. Cancelado: se avisa que no se hizo nada.
    if (ok && !soloVer) accionPendiente = okTexto;
    if (!ok && !soloVer) aviso('Cancelado. No se hizo ningún cambio.', 'info');
    res(!ok ? null : corr ? { motivo: motivo?.value ?? '', corregible: corr.checked } : motivo ? motivo.value : caja ? { casilla: caja.checked } : entradas.length ? Object.fromEntries(entradas.map((x) => [x.name, x.value])) : true);
  }, { once: true }));
}
const sinTilde = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Texto buscable de una fila: sus valores (hasta dos niveles) y las celdas que son texto. */
function textoFila(f, cols) {
  const partes = [];
  const juntar = (v, n) => { if (v == null) return; if (typeof v === 'string' || typeof v === 'number') partes.push(v); else if (n < 2 && typeof v === 'object') for (const x of Object.values(v)) juntar(x, n + 1); };
  juntar(f, 0);
  for (const c of cols) { try { const v = c.v(f); if (typeof v === 'string' || typeof v === 'number') partes.push(v); else if (v instanceof Node) partes.push(v.textContent); } catch { /* celda con acciones */ } }
  return sinTilde(partes.join(' '));
}
/**
 * Tabla. Con más de 25 filas agrega un buscador (sin importar tildes) y paginación de 25.
 * La búsqueda revisa todas las filas, no solo la página visible.
 */
/** Texto de una celda para exportar (sin botones). */
function textoCelda(v) {
  if (v == null || v === false) return '';
  if (Array.isArray(v)) return v.map(textoCelda).filter(Boolean).join(', ');
  if (v instanceof Element) return /\b(btn|btn-sec|btn-enlace|enlace)\b/.test(v.className) && v.tagName !== 'SPAN' ? '' : v.textContent.replace(/\s+/g, ' ').trim();
  if (v instanceof Node) return v.textContent.trim();
  return String(v);
}
/** Botones de exportar (Excel y PDF) para una tabla; exporta las filas que se están viendo. */
function barraExportar(cols, filasVisibles, { nombre, titulo }) {
  const usar = cols.filter((c) => typeof c.t === 'string' && c.t);
  const datos = () => { const fs = filasVisibles(); return [usar.map((c) => c.t), fs.map((f) => usar.map((c) => { try { return textoCelda(c.v(f)); } catch { return ''; } }))]; };
  const archivo = `${nombre}-${hoy()}`;
  return h('div', { class: 'exportar' },
    h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => { const [e, f] = datos(); descargarXlsx(archivo, titulo, e, f); aviso(`Exportado a Excel: ${fmtN.format(f.length)} registro(s).`); } }, 'Exportar a Excel'),
    h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => { const [e, f] = datos(); imprimirPdf(titulo, e, f); aviso('Elige "Guardar como PDF" en la ventana de impresión.', 'info'); } }, 'Exportar a PDF'));
}
// Columnas que se filtran solas por su título (con 2 a 30 valores distintos). `filtro: false` lo apaga; `filtro: true` lo fuerza;
// `f(fila)` da el valor del filtro cuando la celda trae más que texto.
const COL_FILTRO = /^(estado|provincia|municipio|posici[oó]n|rol|tipo|zona|especialidad|medicamento|banco|m[eé]todo|origen|fuente|categor[ií]a|nivel|forma|modalidad|aporte|cargado por|representante|promotora|dependiente|farmacia|m[eé]dico)$/i;
/**
 * Tabla de reporte: con más de `porPagina` filas (10 por defecto) o con filtros, muestra buscador, filtros por columna,
 * paginación y el conteo; la exportación usa lo filtrado.
 */
function tabla(cols, filas, vacio, { porPagina = 10, exportar = null, buscar = null } = {}) {
  if (!filas.length) return h('div', { class: 'tarjeta vacio' }, h('strong', {}, vacio[0]), vacio[1]);
  // Una celda solo con botones o enlaces de acción se muestra como grupo alineado y espaciado.
  const esAccion = (x) => x instanceof Element && /\b(btn|btn-sec|btn-enlace)\b/.test(x.className);
  const celda = (v) => {
    const xs = (Array.isArray(v) ? v : [v]).flat().filter((x) => x != null && x !== '' && x !== false);
    return xs.length && xs.every(esAccion) ? h('span', { class: 'celda acciones-celda' }, xs) : h('span', { class: 'celda' }, v);
  };
  const fila = (f) => h('tr', {}, cols.map((c) => { const v = c.v(f); const cel = celda(v); return h('td', { 'data-label': c.etiqueta ?? (typeof c.t === 'string' ? c.t : ''), class: [c.num ? 'num' : null, c.clase ?? null, cel.classList.contains('acciones-celda') ? 'td-acciones' : null].filter(Boolean).join(' ') || null }, cel); }));
  const cabeza = h('thead', {}, h('tr', {}, cols.map((c) => h('th', { scope: 'col', class: c.num ? 'num' : null }, c.t))));
  // Filtros por columna: valores distintos (2 a 30) y cortos.
  const filtros = filas.length < 4 ? [] : cols.map((c, k) => {
    if (c.filtro === false || c.num || !(c.filtro === true || (typeof c.t === 'string' && COL_FILTRO.test(c.t.trim())))) return null;
    const val = (f) => String(c.f ? c.f(f) ?? '' : textoCelda(c.v(f))).replace(/\s+/g, ' ').trim();
    const vals = filas.map(val);
    const distintos = [...new Set(vals.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
    if (distintos.length < 2 || distintos.length > 30 || distintos.some((x) => x.length > 60)) return null;
    return { k, t: c.t, vals, distintos };
  }).filter(Boolean);
  if (filas.length <= porPagina && !filtros.length) {
    const t = h('div', { class: 'tabla-envoltura' }, h('table', { class: 'tabla' }, cabeza, h('tbody', {}, filas.map(fila))));
    return exportar ? h('div', { class: 'tabla-larga' }, h('div', { class: 'tabla-barra' }, h('span', { class: 'tabla-estado' }, `${fmtN.format(filas.length)} registro(s)`), barraExportar(cols, () => filas, exportar)), t) : t;
  }
  let indice = null; let lista = filas; let pagina = 1;
  const cuerpo = h('tbody');
  const estadoTxt = h('p', { class: 'tabla-estado', 'aria-live': 'polite' });
  const pager = h('nav', { class: 'paginas', 'aria-label': 'Páginas de la tabla' });
  const uid = Math.random().toString(36).slice(2, 8);
  const nombresTexto = cols.filter((c) => !c.num && typeof c.t === 'string' && c.t.trim()).map((c) => c.t.toLowerCase()).slice(0, 3);
  const buscador = h('input', { id: `buscar-${uid}`, type: 'search', class: 'tabla-buscar', placeholder: buscar ?? (nombresTexto.length ? `Buscar por ${nombresTexto.join(', ')}…` : 'Buscar…'), autocomplete: 'off', enterkeyhint: 'search' });
  const selects = filtros.map((fl, n) => {
    const id = `filtro-${uid}-${n}`;
    const sel = h('select', { id, class: 'tabla-filtro' }, h('option', { value: '' }, `${fl.t}: cualquiera`), ...fl.distintos.map((x) => h('option', { value: x }, x)));
    sel.addEventListener('change', aplicar);
    return { fl, sel, el: h('span', { class: 'tabla-filtro-campo' }, h('label', { for: id, class: 'sr-only' }, `Filtrar por ${String(fl.t).toLowerCase()}`), sel) };
  });
  const limpiar = h('button', { type: 'button', class: 'btn-enlace tabla-limpiar', hidden: true, onclick: () => { buscador.value = ''; selects.forEach((x) => { x.sel.value = ''; }); aplicar(); buscador.focus(); } }, 'Quitar filtros');
  const caja = h('div', { class: 'tabla-envoltura' }, h('table', { class: 'tabla' }, cabeza, cuerpo));
  const boton = (texto, n, extra = {}) => h('button', { type: 'button', class: `pag${n === pagina ? ' actual' : ''}`, disabled: n < 1 || n > total() || undefined, 'aria-current': n === pagina ? 'page' : null, onclick: () => ir(n), ...extra }, texto);
  const total = () => Math.max(1, Math.ceil(lista.length / porPagina));
  function pintar() {
    const ini = (pagina - 1) * porPagina;
    const vis = lista.slice(ini, ini + porPagina);
    cuerpo.replaceChildren(...(vis.length ? vis.map(fila) : [h('tr', {}, h('td', { colspan: cols.length, class: 'tabla-sin' }, 'Ningún resultado con esa búsqueda o esos filtros.'))]));
    estadoTxt.textContent = lista.length ? `Mostrando ${fmtN.format(ini + 1)} a ${fmtN.format(ini + vis.length)} de ${fmtN.format(lista.length)}${lista.length !== filas.length ? ` (de ${fmtN.format(filas.length)} en total)` : ''}` : `0 de ${fmtN.format(filas.length)}`;
    const t = total(); const nums = new Set([1, t, pagina - 1, pagina, pagina + 1].filter((n) => n >= 1 && n <= t));
    const ordenados = [...nums].sort((a, b) => a - b); const botones = [];
    ordenados.forEach((n, i) => { if (i && n - ordenados[i - 1] > 1) botones.push(h('span', { class: 'pag-puntos', 'aria-hidden': 'true' }, '…')); botones.push(boton(fmtN.format(n), n, { 'aria-label': `Página ${n}` })); });
    pager.replaceChildren(boton('Anterior', pagina - 1), ...botones, boton('Siguiente', pagina + 1));
    pager.hidden = t <= 1;
  }
  function ir(n) { pagina = Math.min(Math.max(1, n), total()); pintar(); caja.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  function aplicar() {
    const q = sinTilde(buscador.value).trim().split(/\s+/).filter(Boolean);
    if (q.length && !indice) indice = filas.map((f) => textoFila(f, cols));
    const activos = selects.filter((x) => x.sel.value);
    lista = filas.filter((_, i) => q.every((w) => indice[i].includes(w)) && activos.every((x) => x.fl.vals[i] === x.sel.value));
    limpiar.hidden = !q.length && !activos.length;
    pagina = 1; pintar();
  }
  let espera;
  buscador.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(aplicar, 150); });
  pintar();
  return h('div', { class: 'tabla-larga' },
    h('div', { class: 'tabla-barra' }, h('label', { for: buscador.id, class: 'sr-only' }, 'Buscar en la tabla'), buscador, ...selects.map((x) => x.el), limpiar, estadoTxt, exportar ? barraExportar(cols, () => lista, exportar) : null), caja, pager);
}
const vista = (titulo, sub, ...contenido) => [h('h1', {}, titulo), sub ? h('p', { class: 'vista-sub' }, sub) : null, ...contenido];
/** Marca bloques como una sección; `vistaS` las muestra con un control segmentado (una a la vez). */
const S = (id, label, ...nodos) => ({ __sec: id, label, nodos: nodos.flat().filter(Boolean) });
function vistaS(ruta, orden, titulo, sub, ...contenido) {
  const fijos = []; const grupos = new Map();
  for (const b of contenido.flat()) {
    if (!b) continue;
    if (b.__sec) { const g = grupos.get(b.__sec) ?? { label: b.label, nodos: [] }; g.nodos.push(...b.nodos); grupos.set(b.__sec, g); } else fijos.push(b);
  }
  const ids = [...orden.filter((id) => grupos.get(id)?.nodos.length), ...[...grupos.keys()].filter((id) => !orden.includes(id) && grupos.get(id).nodos.length)];
  if (!ids.length) return vista(titulo, sub, ...fijos);
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const actual = ids.includes(q.sec) ? q.sec : ids[0];
  const seg = ids.length > 1 ? segmentos(titulo, ids.map((id) => [id, grupos.get(id).label]), actual, (id) => irA(ruta, { ...q, sec: id })) : null;
  return vista(titulo, sub, ...fijos, seg, ...grupos.get(actual).nodos);
}

// ---------------------------------------------------------------- catálogos compartidos
let cache = {};
async function medicamentos() { return (cache.meds ??= (await api('GET', '/api/catalogo/medicamentos')).items); }

/** Caja o unidades sueltas (tabletas, cápsulas…): solo para medicamentos con unidades por caja, no jarabes. */
const precioUnidadMed = (m) => (Number(m?.precio) > 0 && Number(m?.unidadesPorCaja) > 0 ? Math.round((Number(m.precio) / Number(m.unidadesPorCaja)) * 100) / 100 : null);
// Precio sugerido en vouchers: el precio en farmacia (costo + margen) que calcula el servidor; si no viene, el costo.
const precioSegunForma = (m, forma) => (forma === 'unidad' ? m?.precioFarmaciaUnidad ?? precioUnidadMed(m) : m?.precioFarmacia ?? m?.precio ?? null);
/**
 * Selector "Caja / Unidades" de una línea. `ajustar(m)` lo muestra solo si el medicamento tiene unidades por caja.
 * Con `prec` propone el precio según la forma, sin pisar un precio escrito a mano.
 */
function formaLinea({ prec = null, alCambiar = () => {}, valor = 'caja' } = {}) {
  const sel = h('select', { 'aria-label': 'Por caja o por unidades', 'data-f': '1' }, h('option', { value: 'caja' }, 'Caja'), h('option', { value: 'unidad' }, 'Unidades'));
  sel.value = valor === 'unidad' ? 'unidad' : 'caja';
  const nota = h('small', { class: 'forma-nota' });
  const el = h('label', { class: 'forma-med', hidden: true }, h('span', {}, 'Se indica por'), sel, nota);
  let med = null;
  const sugerir = () => {
    if (!prec || !med) return;
    const s = precioSegunForma(med, sel.value);
    if (!prec.value || prec.dataset.sugerido === prec.value) { prec.value = s ?? ''; prec.dataset.sugerido = s ?? ''; }
  };
  const ajustar = (m, { proponer = true } = {}) => {
    med = m ?? null; const ok = Number(m?.unidadesPorCaja) > 0;
    el.hidden = !ok; if (!ok) sel.value = 'caja';
    // Al elegir el producto se pone cómo se indica por defecto (p. ej. Acetafer en unidades); se puede cambiar.
    else if (proponer) sel.value = m.formaDefecto === 'unidad' ? 'unidad' : 'caja';
    nota.textContent = ok ? `Caja de ${fmtN.format(m.unidadesPorCaja)}${precioSegunForma(m, 'unidad') ? `, ${RD(precioSegunForma(m, 'unidad'))} c/u en farmacia` : ''}` : '';
    if (proponer) sugerir();
  };
  sel.addEventListener('change', () => { sugerir(); alCambiar(sel.value); });
  return { el, sel, ajustar, valor: () => sel.value };
}

function lineasEditor({ conMonto }) {
  const cont = h('div', { class: 'lineas' });
  const total = h('span', { class: 'total', 'aria-live': 'polite' });
  let n = 0; let meds = [];
  const recalcular = () => { if (conMonto) total.textContent = `Total ${RD([...cont.querySelectorAll('[name$=".monto"]')].reduce((s, i) => s + (Number(i.value) || 0), 0))}`; };
  function agregar() {
    const i = n++;
    const forma = formaLinea();
    const fila = h('div', { class: `linea${conMonto ? '' : ' sin-monto'}` },
      campo(`items.${i}.medicamentoId`, 'Medicamento', { options: meds.map((m) => ({ value: m.id, label: m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre })), placeholder: 'Elige el medicamento' }),
      conMonto ? campo(`items.${i}.cantidad`, 'Cantidad', { type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric' }) : campo(`items.${i}.unidades`, 'Cantidad indicada', { type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric' }),
      forma.el,
      conMonto ? campo(`items.${i}.monto`, 'Monto RD$', { type: 'number', min: 0.01, step: 0.01, inputmode: 'decimal', oninput: recalcular }) : null,
      h('button', { type: 'button', class: 'quitar', 'aria-label': 'Quitar medicamento', onclick: () => { if (cont.children.length > 1) { fila.remove(); recalcular(); } } }, 'Quitar'));
    fila.querySelector('select').addEventListener('change', (e) => forma.ajustar(meds.find((m) => m.id === e.target.value)));
    cont.append(fila); recalcular();
  }
  return {
    async init() { meds = await medicamentos(); agregar(); },
    el: cont, total,
    boton: h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: agregar }, 'Agregar medicamento'),
    valores: () => [...cont.children].map((f) => {
      const g = (s) => f.querySelector(`[name$=".${s}"]`)?.value;
      const forma = f.querySelector('[data-f]')?.value ?? 'caja';
      return conMonto ? { medicamentoId: g('medicamentoId'), forma, cantidad: Number(g('cantidad')), monto: Number(g('monto')) } : { medicamentoId: g('medicamentoId'), forma, unidades: Number(g('unidades')) };
    }),
    hayMeds: () => meds.length > 0,
  };
}

// ---------------------------------------------------------------- vistas: dependiente
const V = {};
/** Editor de un voucher: medicamentos del catálogo, cantidad y precio por unidad; suma el total y la comisión estimada. */
function editorVoucher(meds, pct) {
  const cont = h('div', { class: 'vlineas' });
  const totalEl = h('strong', { class: 'vtotal-monto' }, RD(0));
  const comEl = h('strong', { class: 'vtotal-monto' }, '');
  const comNota = h('small', {});
  let porcentaje = pct; let n = 0;
  const etiqueta = (m) => (m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre);
  function recalcular() {
    let total = 0;
    for (const f of cont.children) {
      const c = Number(f.querySelector('[name$=".cantidad"]').value) || 0; const p = Number(f.querySelector('[name$=".precio"]').value) || 0;
      const sub = c * p; total += sub; f.querySelector('.vsub').textContent = RD(sub);
    }
    totalEl.textContent = RD(total);
    if (porcentaje == null) { comEl.textContent = 'Sin configurar'; comNota.textContent = 'La gerencia aún no ha fijado el porcentaje de comisión.'; }
    else { comEl.textContent = RD(Math.round(total * porcentaje) / 100); comNota.textContent = `${fmtN.format(porcentaje)} % del total. Se confirma cuando el voucher se aprueba.`; }
  }
  function agregar() {
    const i = n++;
    const sel = campo(`items.${i}.medicamentoId`, 'Medicamento', { options: meds.map((m) => ({ value: m.id, label: etiqueta(m) })), placeholder: 'Elige el medicamento' });
    const cant = campo(`items.${i}.cantidad`, 'Cantidad', { type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric' });
    const prec = campo(`items.${i}.precio`, 'Precio por unidad RD$', { type: 'number', min: 0.01, step: 0.01, inputmode: 'decimal' });
    const fila = h('div', { class: 'vlinea' }, sel, cant, prec,
      h('div', { class: 'vsub-caja' }, h('span', { class: 'hint' }, 'Subtotal'), h('span', { class: 'vsub' }, RD(0))),
      h('button', { type: 'button', class: 'quitar', 'aria-label': 'Quitar medicamento', onclick: () => { if (cont.children.length > 1) { fila.remove(); recalcular(); } } }, 'Quitar'));
    // Al elegir el medicamento se propone su precio en farmacia (costo + margen); se puede cambiar por el precio real de la venta.
    sel.querySelector('select').addEventListener('change', (e) => { const m = meds.find((x) => x.id === e.target.value); const inp = prec.querySelector('input'); const sug = precioSegunForma(m, 'caja'); if (sug && !inp.value) inp.value = sug; recalcular(); });
    fila.addEventListener('input', recalcular);
    cont.append(fila); recalcular();
    if (i > 0) sel.querySelector('select').focus();
  }
  agregar();
  return {
    el: cont,
    resumen: h('div', { class: 'vtotales', 'aria-live': 'polite' }, h('div', {}, h('span', {}, 'Total del voucher'), totalEl), h('div', { class: 'vcom' }, h('span', {}, 'Comisión estimada'), comEl, comNota)),
    boton: h('button', { type: 'button', class: 'btn-sec', onclick: () => agregar() }, 'Agregar otro medicamento'),
    porcentaje: (p) => { porcentaje = p; recalcular(); },
    valores: () => [...cont.children].map((f) => ({ medicamentoId: f.querySelector('select').value, cantidad: Number(f.querySelector('[name$=".cantidad"]').value), precio: f.querySelector('[name$=".precio"]').value })),
    reiniciar: () => { cont.replaceChildren(); n = 0; agregar(); },
  };
}
// ---------------------------------------------------------------- carga masiva por fotos (vouchers y recetas)
// Se arrastran o eligen todas las fotos a la vez (sin límite). Cada foto es una fila: la foto primero y a su lado
// los medicamentos de esa foto. Una foto puede tener varios medicamentos ("Agregar medicamento"); la cantidad
// solo cambia si hay varias unidades del mismo. Se envían una por una y cada fila muestra si entró o por qué no.
async function huellaArchivo(file) {
  try { const d = await crypto.subtle.digest('SHA-256', await file.arrayBuffer()); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''); } catch { return null; }
}
/** Huella de parecido (dHash 32×32 = 1,024 bits): la misma imagen aunque se haya reenviado o comprimido; vouchers distintos del mismo formato no se confunden. */
async function dhashArchivo(file) {
  if (!/^image\//.test(file.type)) return null;
  try {
    const bmp = await createImageBitmap(file);
    const W = 33; const H = 32;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, W, H);
    const d = x.getImageData(0, 0, W, H).data; const g = (i) => d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    let bits = '';
    for (let y = 0; y < H; y++) for (let k = 0; k < W - 1; k++) bits += g(y * W + k + 1) - g(y * W + k) > 2 ? '1' : '0'; // margen de 2: el ruido de la compresión no cambia bits
    return bits.match(/.{4}/g).map((b) => parseInt(b, 2).toString(16)).join('');
  } catch { return null; }
}
const bitsDistintos = (a, b) => { if (a.length !== b.length) return Infinity; let n = 0; for (let i = 0; i < a.length; i++) { let v = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (v) { n += v & 1; v >>= 1; } } return n; };
/** Fotos grandes de celular → JPEG de 1,800 px máximo (rápido de subir y se lee igual de bien). */
async function prepararFoto(file) {
  if (file.type === 'application/pdf') return { tipo: 'application/pdf', nombre: file.name, base64: await archivoB64(file) };
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
    return { tipo: 'image/jpeg', nombre: file.name.replace(/\.[^.]+$/, '') + '.jpg', base64: await archivoB64(blob) };
  } catch { return { tipo: file.type, nombre: file.name, base64: await archivoB64(file) }; }
}
/**
 * cfg: { meds, conPrecio, etiquetaCant, porcentaje?, extras?(fila) → { nodos, valores(), valido() }, enviar(fila) → Promise, nombre: 'voucher' | 'receta', arriba? }
 */
// Médico de una foto (voucher o receta): se elige de la lista; si no está, se escribe nombre, apellido y
// especialidad, y queda registrado para todos. La próxima vez solo se elige.
const NUEVO_MED = '__nuevo';
function selectorMedico(catalogo, { requerido = false, ubicacion = () => ({}), preferir = null, yo: textoYo = null, vacio = null } = {}) {
  const etiq = (m) => `${m.nombre}${m.especialidad ? `, ${m.especialidad}` : ''}${m.municipio ? ` (${m.municipio})` : ''}`;
  const ordenados = () => {
    const p = preferir?.() ?? {};
    const peso = (m) => (p.municipio && m.municipio === p.municipio ? 0 : p.provincia && m.provincia === p.provincia ? 1 : 2);
    return catalogo.items.slice().sort((a, b) => peso(a) - peso(b) || a.nombre.localeCompare(b.nombre, 'es'));
  };
  const sel = h('select', { 'aria-label': 'Médico que prescribió', 'data-medicos': '1' });
  const llenar = () => {
    const v = sel.value;
    sel.replaceChildren(h('option', { value: '' }, textoYo ?? vacio ?? (requerido ? 'Elige el médico' : 'Elige el médico (opcional)')), h('option', { value: NUEVO_MED }, '+ No está en la lista: agregar médico'), ...ordenados().map((m) => h('option', { value: m.id }, etiq(m))));
    sel.value = v;
  };
  llenar();
  sel.addEventListener('medicos-cambio', llenar);
  const nom = h('input', { autocomplete: 'off', placeholder: 'Nombre', 'aria-label': 'Nombre del médico' });
  const ape = h('input', { autocomplete: 'off', placeholder: 'Apellido', 'aria-label': 'Apellido del médico' });
  const esp = h('select', { 'aria-label': 'Especialidad del médico' }, h('option', { value: '' }, 'Elige la especialidad'), ...(catalogo.especialidades ?? []).map((x) => h('option', { value: x }, x)));
  const caja = h('div', { class: 'med-nuevo', hidden: true },
    h('label', {}, h('span', {}, 'Nombre'), nom), h('label', {}, h('span', {}, 'Apellido'), ape), h('label', {}, h('span', {}, 'Especialidad'), esp),
    h('small', { class: 'hint' }, 'Se guarda en la lista de médicos: la próxima vez solo lo eliges.'));
  sel.addEventListener('change', () => { caja.hidden = sel.value !== NUEVO_MED; if (!caja.hidden) nom.focus(); });
  const nodos = [h('label', { class: 'med-elegir' }, h('span', {}, 'Médico'), sel), caja];
  return {
    nodos,
    valido() {
      if (sel.value === NUEVO_MED) {
        if (nom.value.trim().length < 2) return 'Escribe el nombre del médico.';
        if (ape.value.trim().length < 2) return 'Escribe el apellido del médico.';
        if (!esp.value) return 'Elige la especialidad del médico.';
        return null;
      }
      return requerido && !sel.value ? 'Elige el médico que prescribió.' : null;
    },
    /** Id del médico; si es nuevo, lo registra (una sola vez aunque se repita en varias fotos). */
    async valor() {
      if (sel.value !== NUEVO_MED) return sel.value || null;
      const clave = `${nom.value} ${ape.value}`.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
      catalogo.pendientes ??= new Map();
      if (!catalogo.pendientes.has(clave)) {
        catalogo.pendientes.set(clave, api('POST', '/api/catalogo/medicos', { nombre: nom.value.trim(), apellido: ape.value.trim(), especialidad: esp.value, ...ubicacion() }).then((r) => {
          if (!catalogo.items.some((m) => m.id === r.item.id)) catalogo.items.push(r.item);
          document.querySelectorAll('select[data-medicos]').forEach((s) => s.dispatchEvent(new Event('medicos-cambio')));
          return r.item.id;
        }).catch((e) => { catalogo.pendientes.delete(clave); throw e; }));
      }
      const id = await catalogo.pendientes.get(clave);
      sel.value = id; caja.hidden = true;
      return id;
    },
  };
}

function cargaMasiva(cfg) {
  const filas = []; let n = 0;
  const etiqueta = (m) => (m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre);
  const lista = h('div', { class: 'cm-lista', 'aria-live': 'polite' });
  const input = h('input', { type: 'file', id: 'cm-fotos', multiple: true, accept: 'image/*,application/pdf', class: 'sr-only' });
  const zona = h('label', { class: 'cm-zona', for: 'cm-fotos', tabindex: 0 },
    h('strong', {}, `Arrastra aquí las fotos de ${cfg.nombre === 'receta' ? 'las recetas' : 'los vouchers'}`),
    h('span', {}, 'o haz clic para elegirlas. Puedes subir todas las que quieras; cada foto será una fila.'), input);
  zona.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  ['dragenter', 'dragover'].forEach((t) => zona.addEventListener(t, (e) => { e.preventDefault(); zona.classList.add('activa'); }));
  ['dragleave', 'drop'].forEach((t) => zona.addEventListener(t, () => zona.classList.remove('activa')));
  zona.addEventListener('drop', (e) => { e.preventDefault(); agregarArchivos([...e.dataTransfer.files]); });
  input.addEventListener('change', () => { agregarArchivos([...input.files]); input.value = ''; });
  // Fecha común: lo primero es decir de qué día son los vouchers; se pone a todos y la carga de fotos se abre después.
  // Si uno es de otro día, se cambia en ese voucher y ya no lo toca la fecha común.
  let pasoFecha = null; let fechaComun = null;
  if (cfg.fechaComun) {
    fechaComun = h('input', { type: 'date', id: 'cm-fecha-comun', max: hoy(), required: true });
    const nota = h('p', { class: 'hint', id: 'cm-fecha-nota' }, 'Se pone a todos los vouchers. Si alguno es de otro día, cámbialo en ese voucher.');
    fechaComun.setAttribute('aria-describedby', 'cm-fecha-nota');
    const listo = () => !!fechaComun.value && fechaComun.value <= hoy();
    const aplicar = () => {
      zona.hidden = !listo(); pasoFecha.classList.toggle('hecho', listo());
      if (listo()) for (const f of filas) if (f.fecha && !f.fechaPropia && f.estado !== 'ok') f.fecha.value = fechaComun.value;
    };
    fechaComun.addEventListener('change', aplicar); fechaComun.addEventListener('input', aplicar);
    pasoFecha = h('div', { class: 'cm-paso-fecha' },
      h('label', { for: 'cm-fecha-comun' }, h('span', { class: 'cm-paso-num', 'aria-hidden': 'true' }, '1'), `¿De qué fecha son los vouchers que vas a cargar?`),
      fechaComun, nota);
    zona.hidden = true;
  }
  const avisoDup = h('p', { class: 'hint', 'aria-live': 'polite' });
  const totalEl = h('strong', {}); const comEl = h('strong', {}); const cuenta = h('span', {});
  const enviarBtn = h('button', { class: 'btn', type: 'button' });
  const barra = h('div', { class: 'cm-barra', hidden: true }, h('div', { class: 'cm-cifras' }, cuenta, cfg.conPrecio ? h('span', {}, 'Total ', totalEl) : null, cfg.conPrecio && cfg.porcentaje ? h('span', {}, 'Comisión estimada ', comEl) : null), enviarBtn);

  function recalcular() {
    const vivas = filas.filter((f) => f.estado !== 'ok');
    let total = 0;
    for (const f of vivas) {
      let t = 0;
      for (const l of f.lineas) { const sub = (Number(l.cant.value) || 0) * (Number(l.prec?.value) || 0); t += sub; if (l.sub) l.sub.textContent = RD(sub); }
      f.totalEl && (f.totalEl.textContent = RD(t)); total += t;
    }
    totalEl.textContent = RD(total);
    const pct = typeof cfg.porcentaje === 'function' ? cfg.porcentaje() : cfg.porcentaje;
    comEl.textContent = pct == null ? 'sin configurar' : RD(Math.round(total * pct) / 100);
    cuenta.textContent = `${fmtN.format(vivas.length)} ${cfg.nombre === 'receta' ? 'receta(s)' : 'voucher(s)'}`;
    enviarBtn.textContent = `Enviar ${fmtN.format(vivas.length)} a revisión`;
    if (cfg.nombre === 'receta') enviarBtn.textContent = `Guardar ${fmtN.format(vivas.length)} receta(s)`;
    enviarBtn.disabled = !vivas.length; barra.hidden = !filas.length;
  }
  function lineaNueva(f, foco) {
    const sel = h('select', { 'aria-label': 'Medicamento' }, h('option', { value: '' }, 'Elige el medicamento'), ...cfg.meds.map((m) => h('option', { value: m.id }, etiqueta(m))));
    const cant = h('input', { type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric', 'aria-label': cfg.etiquetaCant });
    const prec = cfg.conPrecio ? h('input', { type: 'number', min: 0.01, step: 0.01, inputmode: 'decimal', 'aria-label': 'Precio por unidad RD$', placeholder: '0.00' }) : null;
    const sub = cfg.conPrecio ? h('span', { class: 'cm-sub' }, RD(0)) : null;
    const forma = formaLinea({ prec, alCambiar: () => recalcular() });
    const l = { sel, cant, prec, sub, forma };
    const quitar = h('button', { type: 'button', class: 'btn-enlace cm-quitar', 'aria-label': 'Quitar este medicamento', onclick: () => { if (f.lineas.length === 1) { sel.value = ''; cant.value = 1; if (prec) prec.value = ''; } else { f.lineas.splice(f.lineas.indexOf(l), 1); fila.remove(); } recalcular(); } }, 'Quitar');
    const fila = h('div', { class: `cm-linea${cfg.conPrecio ? '' : ' sin-precio'}` }, h('label', {}, h('span', {}, 'Medicamento'), sel), h('label', {}, h('span', {}, cfg.etiquetaCant), cant),
      forma.el, prec ? h('label', {}, h('span', {}, 'Precio RD$ c/u'), prec) : null, sub ? h('div', { class: 'cm-subcaja' }, h('span', {}, 'Subtotal'), sub) : null, quitar);
    sel.addEventListener('change', () => { const m = cfg.meds.find((x) => x.id === sel.value); forma.ajustar(m); recalcular(); });
    fila.addEventListener('input', recalcular);
    f.lineas.push(l); f.cajaLineas.append(fila);
    if (foco) sel.focus();
  }
  function quitarFila(f) { URL.revokeObjectURL(f.url); filas.splice(filas.indexOf(f), 1); f.el.remove(); numerar(); recalcular(); }
  function numerar() { filas.forEach((f, i) => { f.num.textContent = `${cfg.nombre === 'receta' ? 'Receta' : 'Voucher'} ${i + 1}`; }); }
  // Al elegir las fotos se rechazan de inmediato las repetidas: dentro de esta carga y contra todo lo ya cargado en el sistema.
  const rechazos = h('ul', { class: 'cm-rechazos', 'aria-live': 'polite' });
  async function agregarArchivos(archivos) {
    const validos = archivos.filter((a) => /^image\//.test(a.type) || a.type === 'application/pdf');
    let grandes = 0; const nuevos = []; const rechazadas = [];
    avisoDup.textContent = `Revisando ${fmtN.format(validos.length)} foto(s)…`;
    for (const file of validos) {
      if (file.size > 25 * 1024 * 1024) { grandes++; continue; }
      const [huella, dhash] = await Promise.all([huellaArchivo(file), dhashArchivo(file)]);
      const enLista = [...filas, ...nuevos].find((x) => (huella && x.huella === huella) || (dhash && x.dhash && bitsDistintos(dhash, x.dhash) <= 24));
      if (enLista) { rechazadas.push({ nombre: file.name, texto: `Es la misma foto que ${enLista.file.name}, ya está en esta lista.` }); continue; }
      nuevos.push({ file, huella, dhash });
    }
    if (nuevos.length) {
      try {
        const { repetidas } = await api('POST', '/api/fotos/verificar', { tipo: cfg.nombre, fotos: nuevos.map((x) => ({ huella: x.huella, dhash: x.dhash })) });
        for (const r of repetidas.sort((a, b) => b.indice - a.indice)) { rechazadas.push({ nombre: nuevos[r.indice].file.name, texto: r.texto }); nuevos.splice(r.indice, 1); }
      } catch { /* si no se puede verificar ahora, el servidor la rechaza al enviar */ }
    }
    for (const { file, huella, dhash } of nuevos) {
      const f = { id: ++n, file, huella, dhash, url: URL.createObjectURL(file), lineas: [], estado: 'pendiente' };
      f.num = h('strong', {});
      f.msg = h('p', { class: 'cm-msg', role: 'status' });
      f.cajaLineas = h('div', { class: 'cm-lineas' });
      f.fecha = cfg.nombre === 'voucher' || cfg.fechaReceta ? h('input', { type: 'date', value: hoy(), max: hoy(), min: cfg.fechaMin ?? null, 'aria-label': `Fecha ${cfg.nombre === 'voucher' ? 'del voucher' : 'de la receta'}` }) : null;
      if (f.fecha && fechaComun?.value) { f.fecha.value = fechaComun.value; f.fecha.addEventListener('input', () => { f.fechaPropia = f.fecha.value !== fechaComun.value; }); }
      f.totalEl = cfg.conPrecio ? h('strong', {}, RD(0)) : null;
      f.extras = cfg.extras ? cfg.extras(f) : null;
      const vista = file.type === 'application/pdf' ? h('span', { class: 'cm-pdf' }, 'PDF') : h('img', { src: f.url, alt: `Foto ${file.name}`, loading: 'lazy' });
      // En grande: la foto con sus datos al lado para elegir medicamentos y médico, y pasar a la siguiente con las flechas.
      const ver = h('button', { type: 'button', class: 'cm-foto', 'aria-label': 'Ver la foto en grande y completar sus datos', onclick: () => {
        const vis = filas.filter((x) => x.estado !== 'ok');
        verGaleria(vis.map((x) => ({ url: x.url, tipo: x.file.type, nombre: `${x.num.textContent}: ${x.file.name}`,
          detalle: () => { if (cfg.sinMeds) return 'FERSUAZ revisa la receta y registra los medicamentos'; const ms = x.lineas.filter((l) => l.sel.value).map((l) => `${l.sel.selectedOptions[0].textContent} ×${l.cant.value}`); return ms.length ? ms.join(', ') : 'Falta elegir el medicamento'; },
          panel: { nodo: () => x.datos, devolver: () => x.el.append(x.datos) } })), vis.indexOf(f), { onClose: () => f.el.scrollIntoView({ block: 'nearest' }) });
      } }, vista);
      f.datos = h('div', { class: 'cm-datos' },
          h('div', { class: 'cm-cabeza' }, h('div', {}, f.num, h('small', {}, file.name)), f.fecha ? h('label', { class: 'cm-fecha' }, h('span', {}, 'Fecha'), f.fecha) : null,
            h('button', { type: 'button', class: 'btn-sec btn-peq btn-peligro', onclick: () => quitarFila(f) }, cfg.nombre === 'receta' ? 'Quitar receta' : 'Quitar voucher')),
          f.extras?.nodos ?? null,
          // sinMeds: solo la foto (el médico); la revisión de FERSUAZ pone los medicamentos.
          cfg.sinMeds ? null : f.cajaLineas,
          cfg.sinMeds ? null : h('div', { class: 'cm-pie' }, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => lineaNueva(f, true) }, 'Agregar medicamento'), f.totalEl ? h('span', {}, 'Total de este voucher ', f.totalEl) : null),
          f.msg);
      f.el = h('article', { class: 'cm-fila' }, ver, f.datos);
      if (!cfg.sinMeds) lineaNueva(f, false);
      filas.push(f); lista.append(f.el);
    }
    numerar(); recalcular();
    const partes = [];
    if (nuevos.length) partes.push(`${fmtN.format(nuevos.length)} foto(s) agregada(s)`);
    if (rechazadas.length) partes.push(`${fmtN.format(rechazadas.length)} rechazada(s) por repetida(s)`);
    if (grandes) partes.push(`${grandes} archivo(s) pasan de 25 MB`);
    if (validos.length < archivos.length) partes.push(`${archivos.length - validos.length} archivo(s) no son fotos ni PDF`);
    avisoDup.textContent = partes.length ? `${partes.join('; ')}.` : '';
    rechazos.replaceChildren(...rechazadas.map((r) => h('li', {}, h('strong', {}, r.nombre), `: ${r.texto} No se agregó.`)));
    if (rechazadas.length) aviso(`${fmtN.format(rechazadas.length)} foto(s) rechazada(s) por repetida(s). No se agregaron.`, 'error');
  }
  function validar(f) {
    const errs = [];
    const lineas = f.lineas.filter((l) => l.sel.value);
    if (!lineas.length && !cfg.medsOpcional) errs.push('Elige al menos un medicamento de FERSUAZ.');
    const ids = lineas.map((l) => l.sel.value);
    if (new Set(ids).size !== ids.length) errs.push('Un medicamento está repetido: sube su cantidad en vez de repetirlo.');
    for (const l of lineas) {
      if (!(Number.isInteger(Number(l.cant.value)) && Number(l.cant.value) >= 1)) errs.push(`${cfg.etiquetaCant}: número entero desde 1.`);
      if (l.prec && !(Number(l.prec.value) > 0)) errs.push('Escribe el precio por unidad.');
    }
    if (f.fecha && (!f.fecha.value || f.fecha.value > hoy())) errs.push('Revisa la fecha.');
    const ex = f.extras?.valido?.(); if (ex) errs.push(ex);
    return [...new Set(errs)];
  }
  enviarBtn.addEventListener('click', async () => {
    const pend = filas.filter((f) => f.estado !== 'ok');
    let conError = 0;
    for (const f of pend) { const e = validar(f); f.el.classList.toggle('con-error', !!e.length); f.msg.textContent = e.join(' '); if (e.length) conError++; }
    if (conError) { aviso(`${conError} fila(s) necesitan datos. Están marcadas en rojo.`, 'error'); pend.find((f) => f.el.classList.contains('con-error'))?.el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }); return; }
    if (cfg.antes && !(await cfg.antes(pend.length))) return;
    enviarBtn.disabled = true;
    let ok = 0; let mal = 0; let i = 0;
    const trabajar = async () => {
      while (i < pend.length) {
        const f = pend[i++];
        f.estado = 'enviando'; f.el.classList.add('enviando'); f.msg.textContent = 'Enviando…';
        enviarBtn.textContent = `Enviando ${ok + mal + 1} de ${pend.length}…`;
        try {
          const items = f.lineas.filter((l) => l.sel.value).map((l) => ({ medicamentoId: l.sel.value, forma: l.forma.valor(), ...(cfg.conPrecio ? { cantidad: Number(l.cant.value), precio: l.prec.value } : { unidades: Number(l.cant.value) }) }));
          const foto = await prepararFoto(f.file);
          await cfg.enviar({ items, foto, huella: f.huella, dhash: f.dhash, fecha: f.fecha?.value, extras: f.extras?.valores?.() ?? {} });
          f.estado = 'ok'; ok++;
          f.el.classList.remove('enviando', 'con-error'); f.el.classList.add('enviada'); f.msg.textContent = cfg.nombre === 'receta' ? 'Guardada.' : 'Enviado a revisión.';
          f.el.querySelectorAll('select, input, button:not(.cm-foto)').forEach((x) => { x.disabled = true; });
        } catch (err) {
          f.estado = 'error'; mal++;
          f.el.classList.remove('enviando'); f.el.classList.add('con-error');
          f.msg.textContent = err.fields ? Object.values(err.fields).join(' ') + (err.message && !Object.values(err.fields).includes(err.message) ? ` ${err.message}` : '') : err.message;
        }
      }
    };
    avisosEnPausa = true;
    try { await Promise.all([trabajar(), trabajar(), trabajar()]); } finally { avisosEnPausa = false; } // tres a la vez
    recalcular();
    aviso(mal ? `Listo: ${ok} enviado(s). ${mal} con error: revisa las filas en rojo.` : `Listo: ${ok} ${cfg.nombre === 'receta' ? 'receta(s) guardada(s)' : 'voucher(s) enviado(s) a revisión'}.`, mal ? 'error' : 'ok');
    if (ok && cfg.despues) cfg.despues({ ok, mal });
    // Las que entraron se quitan de la lista después de un momento; quedan solo las que hay que corregir.
    setTimeout(() => { for (const f of filas.filter((x) => x.estado === 'ok')) { URL.revokeObjectURL(f.url); f.el.remove(); } filas.splice(0, filas.length, ...filas.filter((x) => x.estado !== 'ok')); if (!filas.length) { avisoDup.textContent = ''; rechazos.replaceChildren(); } numerar(); recalcular(); }, 2500);
  });
  const notaOpc = cfg.medsOpcional ? h('p', { class: 'hint cm-opcional' }, cfg.notaOpcional ? cfg.notaOpcional : cfg.extras ? 'Medicamentos, médico y establecimiento son opcionales: puedes enviar solo la foto. Si los pones, la revisión es más rápida.' : 'Los medicamentos son opcionales: puedes enviar solo la foto y agregarlos después en Mis vouchers. Si los pones, la revisión es más rápida.') : null;
  return { el: h('div', { class: 'cm' }, cfg.arriba ?? null, pasoFecha, notaOpc, zona, avisoDup, rechazos, lista, barra), recalcular };
}

// ---------------------------------------------------------------- reportes de ventas de farmacia
// La farmacia (su dependiente) sube el reporte de un período con el monto total. La revisión lo aprueba (con el
// monto del reporte o uno corregido, con motivo) o lo rechaza. FERSUAZ paga el monto aprobado a la farmacia.
const periodoTxt = (r) => (r.desde === r.hasta ? fecha(r.desde) : `${fecha(r.desde)} al ${fecha(r.hasta)}`);
const montoRD = (v) => { const t = String(v ?? '').replace(/RD\$|\s|,/gi, ''); return /^\d+(\.\d{1,2})?$/.test(t) && Number(t) > 0 ? Number(t) : null; };
const chipReporte = (r) => (r.estado === 'pendiente' ? h('span', { class: 'chip pendiente' }, 'Por revisar')
  : r.estado === 'rechazado' ? h('span', { class: 'chip rechazado' }, 'Rechazado')
  : h('span', { class: 'chip aprobado' }, r.ajustado ? 'Aprobado con ajuste' : 'Aprobado'));
const pagoReporte = (r) => (r.estado !== 'aprobado' ? '—' : r.pagado ? `Pagado el ${fecha(r.pagadoAt)}${r.pagoReferencia ? ` (${r.pagoReferencia})` : ''}` : 'Pendiente de pago');
const verPaginas = (r) => (r.paginas.length ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => { const ps = r.paginas.filter((p) => p.clave); verAdjunto(ps[0].clave, ps.map((p, i) => ({ clave: p.clave, nombre: `Página ${i + 1} de ${ps.length}`, detalle: `${r.farmacia}: ${periodoTxt(r)}` }))); } }, `Ver ${r.paginas.length === 1 ? 'la página' : `${r.paginas.length} páginas`}`) : null);

/** Cuenta de banco de la farmacia: la registra la farmacia o finanzas, gerencia y administración. */
async function editarBancoFarmacia(farmaciaId, nombre) {
  const q = farmaciaId ? `?farmaciaId=${encodeURIComponent(farmaciaId)}` : '';
  const actual = await api('GET', `/api/farmacia/banco${q}`);
  const c = actual.cuenta;
  const sel = (id, opts, v, etq) => { const s = h('select', { id }, h('option', { value: '' }, etq), ...Object.entries(opts).map(([value, label]) => h('option', { value }, label))); s.value = v ?? ''; return s; };
  const banco = sel('bf-banco', actual.bancos, c?.banco, 'Elige el banco'); const tipo = sel('bf-tipo', actual.tipos, c?.tipo, 'Ahorro o corriente');
  const numero = h('input', { id: 'bf-numero', inputmode: 'numeric', autocomplete: 'off', value: c?.completo ? c.numero : '', placeholder: c && !c.completo ? c.numero : 'Solo dígitos' });
  const titular = h('input', { id: 'bf-titular', value: c?.titular ?? actual.titularSugerido ?? nombre ?? '' });
  const ident = h('input', { id: 'bf-rnc', inputmode: 'numeric', autocomplete: 'off', value: c?.completo ? c.identificacion ?? '' : '', placeholder: '1-01-12345-6' });
  const correo = h('input', { id: 'bf-correo', type: 'email', value: c?.correo || '' });
  const err = h('div', { role: 'alert' });
  const f = (id, etq, el, ayuda) => h('div', { class: 'field' }, h('label', { for: id }, etq, ayuda ? h('span', { class: 'hint' }, ` ${ayuda}`) : null), el);
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Cuenta de banco de ${actual.farmacia.nombre}`;
  $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, 'Aquí FERSUAZ le transfiere a la farmacia el monto aprobado de sus reportes. El número completo solo lo ven la farmacia, finanzas, la gerencia y la administración.'),
    h('div', { class: 'ap-fechas' }, f('bf-banco', 'Banco', banco), f('bf-tipo', 'Tipo de cuenta', tipo)), f('bf-numero', 'Número de cuenta', numero),
    h('div', { class: 'ap-fechas' }, f('bf-titular', 'Titular', titular), f('bf-rnc', 'RNC o cédula del titular', ident)), f('bf-correo', 'Correo para el aviso de pago', correo, '(opcional)'), err);
  $('#dialogo-ok').textContent = c ? 'Guardar cambios' : 'Guardar cuenta';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    err.replaceChildren();
    try { await api('POST', `/api/farmacia/banco${q}`, { banco: banco.value, tipo: tipo.value, numero: numero.value || (c?.completo ? c.numero : ''), titular: titular.value, correo: correo.value, identificacion: ident.value || (c?.completo ? c.identificacion ?? '' : '') }); return true; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); }
  }
}

/** La farmacia: cargar un reporte nuevo y ver los suyos. */
async function reporteFarmacia(seg) {
  const titulo = 'Cargar vouchers';
  const sub = 'Sube los vouchers uno por uno, o el reporte de ventas de la farmacia con todos los medicamentos FERSUAZ de un período.';
  let items; let banco;
  try { [items, banco] = await Promise.all([api('GET', '/api/reportes-farmacia').then((x) => x.items), api('GET', '/api/farmacia/banco').catch(() => null)]); }
  catch (e) { return vista(titulo, sub, seg, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no puedes cargar reportes'), e.message)); }
  const ini = `${hoy().slice(0, 8)}01`;
  const desde = h('input', { type: 'date', id: 'rf-desde', value: ini, max: hoy(), required: true });
  const hasta = h('input', { type: 'date', id: 'rf-hasta', value: hoy(), max: hoy(), required: true });
  const monto = h('input', { id: 'rf-monto', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00', class: 'rf-monto-in' });
  const nota = h('textarea', { id: 'rf-nota', rows: 2, maxlength: 500 });
  const paginas = []; const miniaturas = h('div', { class: 'rf-paginas', 'aria-live': 'polite' });
  const msgPag = h('p', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', { type: 'file', id: 'rf-fotos', multiple: true, accept: 'image/*,application/pdf', class: 'sr-only' });
  const agregar = h('label', { class: 'rf-agregar', for: 'rf-fotos', tabindex: 0 }, h('strong', {}, '+ Agregar página'), h('span', {}, 'Foto o PDF'), input);
  agregar.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  const resumen = h('span', {}); const enviarB = h('button', { class: 'btn rf-enviar', type: 'button' }, 'Enviar a revisión');
  const err = h('div', { role: 'alert' });
  const pintarPaginas = () => {
    miniaturas.replaceChildren(...paginas.map((p, i) => h('figure', { class: 'rf-pagina' },
      p.file.type === 'application/pdf' ? h('span', { class: 'cm-pdf' }, 'PDF') : h('img', { src: p.url, alt: `Página ${i + 1}` }),
      h('figcaption', {}, `Página ${i + 1}`),
      h('button', { type: 'button', class: 'btn-enlace', 'aria-label': `Quitar la página ${i + 1}`, onclick: () => { URL.revokeObjectURL(p.url); paginas.splice(i, 1); pintarPaginas(); recalc(); } }, 'Quitar'))), agregar);
  };
  const recalc = () => {
    const m = montoRD(monto.value);
    resumen.replaceChildren(`Reporte ${desde.value && hasta.value ? periodoTxt({ desde: desde.value, hasta: hasta.value }) : 'sin período'} · ${fmtN.format(paginas.length)} página(s) · `, h('strong', {}, m ? RD(m) : 'falta el monto'));
  };
  input.addEventListener('change', async () => {
    const nuevos = [...input.files].filter((f) => /^image\//.test(f.type) || f.type === 'application/pdf'); input.value = '';
    let repetidas = 0;
    for (const file of nuevos) {
      if (paginas.length >= 10) { msgPag.textContent = 'Un reporte lleva como máximo 10 páginas.'; break; }
      if (file.size > 25 * 1024 * 1024) { msgPag.textContent = `${file.name} pasa de 25 MB.`; continue; }
      const [huella, dhash] = await Promise.all([huellaArchivo(file), dhashArchivo(file)]);
      if (paginas.some((p) => (huella && p.huella === huella) || (dhash && p.dhash && bitsDistintos(dhash, p.dhash) <= 24))) { repetidas++; continue; }
      paginas.push({ file, huella, dhash, url: URL.createObjectURL(file) });
    }
    msgPag.textContent = repetidas ? `${repetidas} foto(s) ya estaban en este reporte; no se agregaron.` : '';
    pintarPaginas(); recalc();
  });
  [desde, hasta, monto].forEach((x) => x.addEventListener('input', recalc));
  enviarB.addEventListener('click', async () => {
    err.replaceChildren();
    const m = montoRD(monto.value); const fallas = [];
    if (!desde.value || !hasta.value) fallas.push('Elige desde y hasta.'); else if (hasta.value < desde.value) fallas.push('La fecha final no puede ser antes de la inicial.');
    if (!paginas.length) fallas.push('Sube al menos una página del reporte.');
    if (!m) fallas.push('Escribe el monto total del reporte.');
    if (fallas.length) { err.append(h('div', { class: 'aviso error' }, fallas.join(' '))); return; }
    enviarB.disabled = true; enviarB.textContent = 'Enviando…';
    try {
      const fotos = [];
      for (const p of paginas) fotos.push({ foto: await prepararFoto(p.file), huella: p.huella, dhash: p.dhash });
      accionPendiente = 'enviar reporte';
      await api('POST', '/api/reportes-farmacia', { desde: desde.value, hasta: hasta.value, monto: String(m), nota: nota.value, paginas: fotos });
      irA('voucher', { modo: 'reporte', sec: 'mis' });
    } catch (e) { err.append(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); enviarB.disabled = false; enviarB.textContent = 'Enviar a revisión'; }
  });
  pintarPaginas(); recalc();
  const paso = (n, t, ...nodos) => h('section', { class: 'tarjeta rf-paso' }, h('h2', {}, h('span', { class: 'cm-paso-num', 'aria-hidden': 'true' }, String(n)), t), ...nodos);
  const c = banco?.cuenta;
  const cuentaT = h('section', { class: 'tarjeta rf-lado' }, h('h2', {}, 'Cuenta de la farmacia'),
    c ? h('p', {}, h('strong', {}, c.bancoNombre), h('br'), `${c.tipoNombre}, ${c.numero}`, h('br'), h('span', { class: 'hint' }, c.titular)) : h('p', { class: 'rf-falta' }, 'Falta registrarla'),
    h('button', { class: 'btn-sec', type: 'button', onclick: async () => { if (await editarBancoFarmacia(null, banco?.farmacia?.nombre)) router(); } }, c ? 'Cambiar cuenta' : 'Agregar cuenta'));
  const form = h('div', { class: 'rf-cuerpo' },
    h('div', { class: 'rf-principal' },
      paso(1, '¿Qué período cubre el reporte?', h('div', { class: 'rf-fechas' }, h('div', { class: 'field' }, h('label', { for: 'rf-desde' }, 'Desde'), desde), h('div', { class: 'field' }, h('label', { for: 'rf-hasta' }, 'Hasta'), hasta))),
      paso(2, 'Sube el reporte', miniaturas, h('p', { class: 'hint' }, 'Fotos o PDF. Si el reporte tiene varias páginas, súbelas todas aquí. Una foto ya cargada antes se rechaza.'), msgPag),
      paso(3, 'Monto total del reporte', h('div', { class: 'field rf-monto' }, h('label', { for: 'rf-monto' }, 'Monto RD$'), monto), h('p', { class: 'hint' }, 'El total que aparece en el reporte, solo de medicamentos FERSUAZ.'),
        h('div', { class: 'field' }, h('label', { for: 'rf-nota' }, 'Nota para quien revisa', h('span', { class: 'hint' }, ' (opcional)')), nota)),
      err, h('div', { class: 'rf-barra' }, resumen, enviarB)),
    h('aside', { class: 'rf-aside' },
      h('section', { class: 'tarjeta rf-lado' }, h('h2', {}, 'Cómo se paga'), h('p', {}, 'FERSUAZ paga el monto aprobado a ', h('strong', {}, banco?.farmacia?.nombre ?? 'tu farmacia'), '. La farmacia reparte ese pago entre sus empleados y dependientes.'), h('p', { class: 'hint' }, 'No suma a tu comisión de vouchers. Al cargar un reporte quedas como encargada de la farmacia, y sigues pudiendo cargar tus vouchers.')),
      cuentaT));
  const mis = tabla([
    { t: 'Período', v: (r) => [periodoTxt(r), h('small', { style: 'display:block;color:var(--texto-2)' }, `Cargado el ${fecha(r.createdAt)} por ${r.cargadoPorNombre}`)] },
    { t: 'Monto del reporte', num: true, v: (r) => RD(r.montoDeclarado) },
    { t: 'Monto aprobado', num: true, v: (r) => (r.estado === 'aprobado' ? [RD(r.montoAprobado), r.ajustado && r.motivo ? h('small', { style: 'display:block;color:var(--texto-2)' }, `Ajustado: ${r.motivo}`) : null] : '—') },
    { t: 'Estado', v: (r) => [chipReporte(r), r.estado === 'rechazado' && r.motivo ? h('small', { style: 'display:block;color:var(--texto-2)' }, r.motivo) : null] },
    { t: 'Pago a la farmacia', v: (r) => pagoReporte(r) },
    { t: '', v: (r) => verPaginas(r) },
  ], items, ['Tu farmacia todavía no ha cargado reportes', 'Usa "Nuevo reporte" para subir el primero.']);
  return vistaS('voucher', ['cargar', 'mis'], titulo, sub, seg, S('cargar', 'Nuevo reporte', form), S('mis', `Mis reportes (${fmtN.format(items.length)})`, mis));
}

/** Revisión y pago de los reportes de farmacia. */
const puedeRevisarReportes = () => ['administrador', 'gerencia', 'supervisor', 'finanzas'].includes(yo.role);
async function pagarReporte(r) {
  let datos = await api('GET', `/api/reportes-farmacia/${r.id}/pago`);
  if (!datos.cuenta) {
    if (!(await confirmar('La farmacia no tiene cuenta', `${r.farmacia} todavía no registró su cuenta de banco. Regístrala para poder pagarle.`, { okTexto: 'Registrar la cuenta' }))) return false;
    if (!(await editarBancoFarmacia(r.farmaciaId, r.farmacia))) return false;
    datos = await api('GET', `/api/reportes-farmacia/${r.id}/pago`);
    if (!datos.cuenta) return false;
  }
  const c = datos.cuenta; const ref = h('input', { id: 'rf-ref', autocomplete: 'off', placeholder: 'Número de la transferencia' });
  const err = h('div', { role: 'alert' });
  const fila = (t, v, copiar) => h('div', { class: 'pg-fila' }, h('dt', {}, t), h('dd', {}, v, copiar ? botonCopiar(copiar, t.toLowerCase()) : null));
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Pagar a ${datos.farmacia.nombre}`;
  $('#dialogo-cuerpo').replaceChildren(
    h('p', { class: 'pg-monto' }, h('span', {}, 'Monto a transferir'), h('strong', {}, RD(datos.reporte.monto)), botonCopiar(Number(datos.reporte.monto).toFixed(2), 'el monto')),
    h('p', { class: 'hint' }, `Reporte del ${periodoTxt(datos.reporte)}.`),
    h('dl', { class: 'rf-cuenta' }, fila('Banco', c.bancoNombre), fila('Tipo', c.tipoNombre), fila('Número de cuenta', c.numero, c.numero), fila('Titular', c.titular), c.identificacion ? fila('RNC o cédula', c.identificacion, c.identificacion) : null),
    h('div', { class: 'field' }, h('label', { for: 'rf-ref' }, 'Referencia de la transferencia', h('span', { class: 'hint' }, ' (opcional)')), ref),
    h('p', { class: 'hint' }, 'Al registrar el pago, la farmacia recibe el aviso. Un pago registrado no se puede borrar.'), err);
  $('#dialogo-ok').textContent = 'Ya pagué';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    err.replaceChildren();
    try { accionPendiente = 'registrar pago'; await api('POST', `/api/reportes-farmacia/${r.id}/pagar`, { referencia: ref.value }); return true; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.message)); }
  }
}
/**
 * Panel de revisión de un reporte de farmacia, para ir AL LADO de sus páginas en el visor (como los vouchers):
 * medicamentos que movió (los lee del PDF si tiene texto), suma contra el monto del reporte, monto aprobado y motivo.
 */
function panelReporte(r, meds = [], { alDecidir = () => {} } = {}) {
  const monto = h('input', { inputmode: 'decimal', value: Number(r.montoDeclarado).toLocaleString('en-US', { minimumFractionDigits: 2 }), disabled: true, 'aria-label': `Monto aprobado de ${r.farmacia}` });
  const motivo = h('textarea', { rows: 2, maxlength: 500, 'aria-label': 'Motivo o nota' });
  const err = h('div', { role: 'alert' }); const estado = h('p', { class: 'hint rev-estado', 'aria-live': 'polite' });
  const bEditar = h('button', { class: 'btn-sec btn-peq', type: 'button' }, 'Editar monto');
  const suma = h('strong', {}); const dif = h('span', {});
  let total = 0;
  const bUsar = h('button', { class: 'btn-sec btn-peq', type: 'button' }, 'Usar la suma como monto aprobado');
  const sincronizarUsar = () => { bUsar.disabled = !total || Math.abs(total - (montoRD(monto.value) ?? 0)) < 0.01; };
  const comparar = (t) => {
    total = Math.round((t || 0) * 100) / 100; suma.textContent = RD(total);
    const d = Math.round((total - Number(r.montoDeclarado)) * 100) / 100;
    dif.className = `rf-dif ${!total ? '' : Math.abs(d) < 0.01 ? 'igual' : 'distinto'}`;
    dif.textContent = !total ? 'Agrega los medicamentos del reporte.' : Math.abs(d) < 0.01 ? '✓ Igual al monto del reporte.' : `${d > 0 ? 'Supera' : 'Es menor que'} el monto del reporte por ${RD(Math.abs(d))}.`;
    sincronizarUsar();
  };
  const caja = h('div', {});
  let lm = null;
  const poner = (items) => { lm = lineasMeds({ meds, conPrecio: true, items, alCambiar: (t) => comparar(t) }); caja.replaceChildren(lm.el); };
  poner(r.items ?? []);
  const itemsValidos = () => lm.valores().filter((i) => i.medicamentoId);
  bEditar.addEventListener('click', () => {
    monto.disabled = !monto.disabled;
    if (monto.disabled) { monto.value = Number(r.montoDeclarado).toLocaleString('en-US', { minimumFractionDigits: 2 }); bEditar.textContent = 'Editar monto'; } else { monto.focus(); monto.select(); bEditar.textContent = 'Volver al monto de la farmacia'; }
    sincronizarUsar();
  });
  bUsar.addEventListener('click', () => { monto.disabled = false; bEditar.textContent = 'Volver al monto de la farmacia'; monto.value = total.toLocaleString('en-US', { minimumFractionDigits: 2 }); sincronizarUsar(); });
  monto.addEventListener('input', sincronizarUsar);
  const mostrarError = (e) => { err.replaceChildren(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); };
  const bGuardar = h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { err.replaceChildren(); try { await api('POST', `/api/reportes-farmacia/${r.id}/medicamentos`, { items: itemsValidos() }); estado.textContent = 'Medicamentos guardados.'; } catch (e) { mostrarError(e); } } }, 'Guardar medicamentos');
  // Lectura del reporte: si es un PDF con texto, el sistema propone los medicamentos FERSUAZ que encuentra.
  const bLeer = h('button', { class: 'btn-sec btn-peq', type: 'button' }, 'Leer el reporte otra vez');
  const leer = async () => {
    estado.textContent = 'Leyendo el reporte…'; bLeer.disabled = true;
    try {
      const x = await api('GET', `/api/reportes-farmacia/${r.id}/leer`);
      if (x.items.length) { poner(x.items); estado.textContent = `Leí ${x.items.length} medicamento(s) FERSUAZ del reporte${x.conIA ? ' con la lectura inteligente' : ''}. Revísalos con la página y confirma.`; }
      else estado.textContent = x.conTexto ? 'El PDF tiene texto, pero no encontré medicamentos FERSUAZ. Agrégalos a mano.' : x.ia ? 'No pude leer las páginas. Agrega los medicamentos a mano.' : 'Las páginas son fotos o PDF escaneado: agrega los medicamentos a mano. (Solo los PDF con texto se leen solos.)';
    } catch (e) { estado.textContent = e.message; } finally { bLeer.disabled = false; }
  };
  bLeer.addEventListener('click', leer);
  const hayPdf = (r.paginas ?? []).some((p) => p.tipo === 'application/pdf');
  if (!(r.items ?? []).length && hayPdf) setTimeout(leer, 0);
  /** Aprobar o rechazar; devuelve el texto del resultado (para el visor) o null si faltó algo. */
  const decidir = async (aprobar) => {
    err.replaceChildren();
    const m = montoRD(monto.value); const cambia = aprobar && m !== Number(r.montoDeclarado);
    if (aprobar && !m) { mostrarError({ message: 'Escribe el monto aprobado.' }); return null; }
    if ((!aprobar || cambia) && motivo.value.trim().length < 3) { mostrarError({ message: aprobar ? 'Explica por qué cambia el monto: la farmacia lo verá.' : 'Escribe el motivo del rechazo.' }); motivo.focus(); return null; }
    if (!(await confirmar(aprobar ? 'Aprobar reporte' : 'Rechazar reporte', aprobar ? `${r.farmacia}, ${periodoTxt(r)}: se aprueba por ${RD(m)}${cambia ? ` (la farmacia puso ${RD(r.montoDeclarado)})` : ''}${itemsValidos().length ? `, con ${itemsValidos().length} medicamento(s)` : ', sin medicamentos'}, y queda pendiente de pago a la farmacia.` : `Se rechaza el reporte de ${r.farmacia}. La farmacia verá el motivo.`, { okTexto: aprobar ? 'Aprobar' : 'Rechazar' }))) return null;
    try {
      accionPendiente = aprobar ? 'aprobar reporte' : 'rechazar reporte';
      await api('POST', `/api/reportes-farmacia/${r.id}/${aprobar ? 'aprobar' : 'rechazar'}`, aprobar ? { monto: String(m), motivo: motivo.value, items: itemsValidos() } : { motivo: motivo.value });
      alDecidir(); return aprobar ? `Aprobado por ${RD(m)}` : 'Rechazado';
    } catch (e) { mostrarError(e); return null; } finally { accionPendiente = null; }
  };
  const panel = h('div', { class: 'rev-panel rf-meds' },
    h('h2', {}, 'Datos para aprobar'), h('p', { class: 'hint' }, `${r.farmacia}. ${periodoTxt(r)}. La farmacia puso ${RD(r.montoDeclarado)}.`),
    ...(r.avisos ?? []).map((a) => h('div', { class: 'aviso rf-aviso', role: 'note' }, a.texto)),
    h('h3', {}, 'Medicamentos que movió la farmacia'),
    h('p', { class: 'hint' }, 'Compáralos con la página. Así suman a los rankings y al inventario de la farmacia cuando apruebes.'),
    caja, h('div', { class: 'acciones', style: 'margin:.5rem 0' }, h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => lm.agregar() }, 'Agregar medicamento'), bGuardar, hayPdf ? bLeer : null), estado,
    h('p', { class: 'rf-comparar' }, 'Suma de los medicamentos: ', suma, '. Monto del reporte: ', h('strong', {}, RD(r.montoDeclarado)), '. ', dif), h('div', { class: 'acciones', style: 'margin:0' }, bUsar),
    h('div', { class: 'rf-decidir' }, h('label', { class: 'field rf-monto' }, h('span', {}, 'Monto aprobado RD$'), monto), bEditar),
    h('label', { class: 'field' }, h('span', {}, 'Motivo o nota', h('span', { class: 'hint' }, ' (obligatorio si cambias el monto o lo rechazas)')), motivo), err);
  comparar(total);
  return { panel, decidir };
}
/** Abre las páginas del reporte con el panel de revisión al lado; aprobar o rechazar sin cerrar. */
function revisarEnPaginas(r, meds) {
  let cambios = false;
  const pr = panelReporte(r, meds, { alDecidir: () => { cambios = true; } });
  const ps = r.paginas.filter((p) => p.clave);
  verAdjunto(ps[0].clave, ps.map((p, i) => ({ clave: p.clave, nombre: `Página ${i + 1} de ${ps.length}`, detalle: `${r.farmacia}: ${periodoTxt(r)}`, panel: { nodo: () => pr.panel, devolver: () => {} },
    acciones: [{ texto: 'Aprobar', clase: 'ok', accion: () => pr.decidir(true) }, { texto: 'Rechazar', clase: 'no', accion: () => pr.decidir(false) }] })), { onClose: () => { if (cambios) router(); } });
}
function tarjetaRevisarReporte(r, meds = []) {
  const dato = (t, v) => h('div', {}, h('dt', {}, t), h('dd', {}, v));
  const conPaginas = r.paginas.some((p) => p.clave);
  const pdf = r.paginas.some((p) => p.tipo === 'application/pdf');
  return h('article', { class: 'tarjeta rf-revisar' },
    h('header', { class: 'rf-rev-cab' }, h('div', {}, h('h2', {}, r.farmacia), h('p', { class: 'hint' }, [r.municipio, r.provincia].filter(Boolean).join(', ')))),
    h('dl', { class: 'rf-datos' }, dato('Período', periodoTxt(r)), dato('Cargado por', `${r.cargadoPorNombre}, ${fecha(r.createdAt)}`), dato('Monto que puso la farmacia', RD(r.montoDeclarado)),
      dato('Medicamentos', (r.items ?? []).length ? `${r.items.length} agregado(s), ${RD(r.itemsTotal ?? 0)}` : pdf ? 'Se leen del PDF al abrirlo' : 'Por agregar'), r.nota ? dato('Nota de la farmacia', r.nota) : null),
    ...r.avisos.map((a) => h('div', { class: 'aviso rf-aviso', role: 'note' }, a.texto)),
    conPaginas ? h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'button', onclick: () => revisarEnPaginas(r, meds) }, `Revisar en ${r.paginas.length === 1 ? 'la página' : `las ${r.paginas.length} páginas`}`))
      : (() => { const pr = panelReporte(r, meds, { alDecidir: () => router() }); return [pr.panel, h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'button', onclick: () => pr.decidir(true) }, 'Aprobar'), h('button', { class: 'btn-sec btn-peligro', type: 'button', onclick: () => pr.decidir(false) }, 'Rechazar'))]; })());
}
V.reportesFarmacia = async () => {
  if (!puedeRevisarReportes()) return vista('Reportes de farmacia', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Esta sección es de la revisión'), 'La revisan supervisión, finanzas, gerencia y administración.'));
  const [items, meds] = await Promise.all([api('GET', '/api/reportes-farmacia').then((x) => x.items), medicamentos()]);
  const pend = items.filter((r) => r.estado === 'pendiente'); const porPagar = items.filter((r) => r.estado === 'aprobado' && !r.pagado);
  const pagan = ['finanzas', 'administrador'].includes(yo.role);
  const tablaPagar = tabla([
    { t: 'Farmacia', v: (r) => [r.farmacia, h('small', { style: 'display:block;color:var(--texto-2)' }, [r.municipio, r.provincia].filter(Boolean).join(', '))] },
    { t: 'Período', v: (r) => periodoTxt(r) }, { t: 'Aprobado', num: true, v: (r) => [RD(r.montoAprobado), r.ajustado ? h('small', { style: 'display:block;color:var(--texto-2)' }, `La farmacia puso ${RD(r.montoDeclarado)}`) : null] },
    { t: 'Aprobado el', v: (r) => fecha(r.decididoAt) },
    { t: '', v: (r) => h('span', { class: 'acciones-fila' }, verPaginas(r), pagan ? h('button', { class: 'btn btn-peq', type: 'button', onclick: async () => { if (await pagarReporte(r)) router(); } }, 'Pagar') : null) },
  ], porPagar, ['No hay reportes por pagar', 'Los reportes aprobados aparecen aquí hasta que se registra su pago.'], { exportar: { nombre: 'reportes-por-pagar', titulo: 'Reportes por pagar' } });
  const todos = tabla([
    { t: 'Farmacia', v: (r) => r.farmacia }, { t: 'Período', v: (r) => periodoTxt(r) },
    { t: 'Monto del reporte', num: true, v: (r) => RD(r.montoDeclarado) }, { t: 'Monto aprobado', num: true, v: (r) => (r.montoAprobado != null ? RD(r.montoAprobado) : '—') },
    { t: 'Medicamentos', v: (r) => ((r.items ?? []).length ? [`${r.items.length} medicamento(s)`, h('small', { style: 'display:block;color:var(--texto-2)' }, r.items.map((i) => `${i.medicamento}: ${cantLinea(i)}`).join('; '))] : h('span', { style: 'color:var(--texto-2)' }, 'Sin detalle')) },
    { t: 'Estado', v: (r) => [chipReporte(r), r.motivo ? h('small', { style: 'display:block;color:var(--texto-2)' }, r.motivo) : null] }, { t: 'Pago', v: (r) => pagoReporte(r) }, { t: '', v: (r) => verPaginas(r) },
  ], items, ['Todavía no hay reportes', 'Aparecen cuando una farmacia carga su primer reporte.'], { exportar: { nombre: 'reportes-farmacia', titulo: 'Reportes de farmacia' } });
  return vistaS('reportesFarmacia', ['revisar', 'pagar', 'todos'], 'Reportes de farmacia', 'Cada farmacia sube su reporte de ventas de un período. Apruébalo con el monto del reporte o corrígelo con un motivo, o recházalo. FERSUAZ le paga el monto aprobado a la farmacia.',
    S('revisar', `Por revisar (${fmtN.format(pend.length)})`, pend.length ? h('div', { class: 'rf-lista' }, pend.map((r) => tarjetaRevisarReporte(r, meds))) : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay reportes por revisar'), 'Cuando una farmacia cargue uno, aparece aquí.')),
    S('pagar', `Por pagar (${fmtN.format(porPagar.length)})`, tablaPagar),
    S('todos', `Todos (${fmtN.format(items.length)})`, todos));
};

/**
 * Al terminar de enviar vouchers, la dependiente ve dónde le depositarán la comisión de cada voucher aprobado,
 * o que le falta agregar su cuenta de banco para poder cobrar.
 */
async function avisoComisionCuenta(enviados) {
  const cuenta = await api('GET', '/api/banco/mia').then((x) => x.cuenta).catch(() => undefined);
  if (cuenta === undefined) return; // si no se pudo consultar, basta con el aviso de "Listo"
  const n = `${fmtN.format(enviados)} voucher${enviados === 1 ? '' : 's'} enviado${enviados === 1 ? '' : 's'} a revisión`;
  const ultimos = (num) => { const t = String(num ?? '').replace(/\s/g, ''); return t.length > 4 ? `•••• ${t.slice(-4)}` : t; };
  if (cuenta) {
    const { d, espera } = dialogoPR('¡Listo! Tus vouchers van en camino 🧾', h('div', { class: 'vc-aviso' },
      h('p', { class: 'vc-aviso-ok' }, n, '.'),
      h('p', {}, 'Cuando tu mes esté aprobado y completo, lo que te corresponde se deposita en esta cuenta:'),
      h('div', { class: 'vc-cuenta' },
        h('span', { class: 'vc-cuenta-banco' }, cuenta.bancoNombre),
        h('strong', { class: 'vc-cuenta-num' }, ultimos(cuenta.numero)),
        h('span', { class: 'hint' }, `Cuenta de ${String(cuenta.tipoNombre ?? '').toLowerCase()}${cuenta.titular ? ` a nombre de ${cuenta.titular}` : ''}`)),
      h('p', { class: 'hint' }, '¿Cambió tu cuenta? Actualízala antes de que se aprueben tus vouchers.')), { ok: 'Entendido', cancelar: 'Cambiar mi cuenta' });
    d.querySelector('.pr-dlg-pie button[value="ok"]')?.focus();
    if (!(await espera)) irA('banco');
    return;
  }
  const { d, espera } = dialogoPR('Agrega tu cuenta de banco para cobrar', h('div', { class: 'vc-aviso' },
    h('p', { class: 'vc-aviso-ok' }, n, '.'),
    h('div', { class: 'vc-falta', role: 'alert' }, h('strong', {}, 'Todavía no tienes una cuenta de banco registrada.'),
      ' Tus comisiones se depositan cuando se aprueba cada voucher; sin cuenta no te podemos pagar.'),
    h('p', {}, 'Agrégala ahora: solo toma un minuto.')), { ok: 'Agregar mi cuenta', cancelar: 'Más tarde' });
  d.querySelector('.pr-dlg-pie button[value="ok"]')?.focus();
  if (await espera) irA('banco');
}

V.voucher = async () => {
  // La dependiente elige: vouchers uno por uno, o el reporte de ventas de su farmacia.
  const segCarga = yo.role === 'dependiente' ? segmentos('Qué vas a cargar', [['vouchers', 'Vouchers'], ['reporte', 'Cargar reporte']], param('modo') === 'reporte' ? 'reporte' : 'vouchers', (id) => irA('voucher', id === 'reporte' ? { modo: 'reporte' } : {})) : null;
  if (segCarga && param('modo') === 'reporte') return reporteFarmacia(segCarga);
  const carga = yo.role === 'representante';
  const [meds, deps, pct0, cat] = await Promise.all([medicamentos(), carga ? api('GET', '/api/vouchers/dependientes').then((x) => x.items) : null, null, api('GET', '/api/catalogo/medicos').catch(() => ({ items: [], especialidades: [] }))]);
  const catMed = { items: cat.items.filter((m) => m.estado !== 'inactivo' && m.estado !== 'rechazado'), especialidades: cat.especialidades ?? [] };
  if (!meds.length) return vista('Cargar vouchers', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no hay medicamentos en el catálogo'), 'La gerencia debe agregarlos antes de cargar vouchers.'));
  if (carga && !deps.length) return vista('Cargar vouchers', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay dependientes en farmacias de tu zona'), 'Aparecen aquí cuando una dependiente se registra con una farmacia de tus provincias.'));
  let pct = pct0 ?? null;
  const selDep = carga ? campo('dependienteId', 'Dependiente (farmacia) de estos vouchers', { options: deps.map((d) => ({ value: d.id, label: `${d.nombre} (${d.farmacia}, ${d.municipio})` })), placeholder: 'Elige la dependiente' }) : null;
  // Solo las dependientes de farmacias de su zona, agrupadas por municipio para encontrarlas rápido.
  if (selDep) {
    const sel = selDep.querySelector('select'); const grupos = new Map();
    for (const d of deps) { const k = `${d.municipio}, ${d.provincia}`; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(d); }
    sel.replaceChildren(h('option', { value: '' }, 'Elige la dependiente'), ...[...grupos].sort(([a], [b]) => a.localeCompare(b, 'es')).map(([k, ds]) => h('optgroup', { label: k }, ds.map((d) => h('option', { value: d.id }, `${d.nombre} (${d.farmacia})`)))));
    selDep.querySelector('label').append(h('span', { class: 'hint' }, ` ${fmtN.format(deps.length)} de tu zona`));
  }
  let cm;
  selDep?.querySelector('select').addEventListener('change', async (e) => { pct = null; if (e.target.value) { try { pct = (await api('GET', `/api/vouchers/porcentaje?dependienteId=${e.target.value}`)).item.porcentaje; } catch { /* sin porcentaje */ } } cm.recalcular(); });
  cm = cargaMasiva({
    // Las promotoras registran medicamento, médico, centro y especialidad, sin precio ni margen.
    nombre: 'voucher', fechaComun: true, meds, conPrecio: !(yo.role === 'representante' && yo.position === 'Promotora'), etiquetaCant: 'Cantidad', porcentaje: carga ? () => pct : undefined, medsOpcional: true,
    // A la dependiente no se le piden datos del médico ni del paciente: solo el medicamento y el monto.
    extras: yo.role === 'dependiente' ? null : () => {
      const depElegida = () => deps?.find((d) => d.id === selDep?.querySelector('select').value) ?? (yo.farmacia ?? {});
      const med = selectorMedico(catMed, { ubicacion: () => (selDep ? { dependienteId: selDep.querySelector('select').value } : {}), preferir: depElegida });
      const est = selectorEstablecimiento({ preferir: depElegida });
      enlazarMedicoEst(med, est, catMed);
      return { nodos: h('div', { class: 'cm-extras cm-extras-med' }, ...med.nodos, ...est.nodos), valores: () => ({ medico: med, establecimientoId: est.valor() }), valido: () => med.valido() };
    },
    arriba: selDep ? h('div', { class: 'form-fila' }, selDep) : null,
    despues: yo.role === 'dependiente' ? ({ ok }) => avisoComisionCuenta(ok) : null,
    antes: async (n) => { if (selDep && !selDep.querySelector('select').value) { aviso('Elige la dependiente de la farmacia.', 'error'); selDep.querySelector('select').focus(); return false; } return true; },
    enviar: async ({ items, foto, huella, dhash, fecha: f, extras }) => api('POST', '/api/vouchers', { ...(selDep ? { dependienteId: selDep.querySelector('select').value } : {}), fecha: f, items, foto, fotoHuella: huella, fotoDhash: dhash, // La dependiente no elige médico ni lugar: su farmacia va por defecto en el servidor.
      ...(extras?.medico ? { medicoId: (await extras.medico.valor()) || undefined, establecimientoId: extras.establecimientoId || undefined } : {}) }),
  });
  return vista('Cargar vouchers', `${carga ? 'Carga los vouchers a nombre de la dependiente de la farmacia: la comisión es de ella y queda constancia de que los cargaste tú. ' : ''}Primero elige la fecha de los vouchers; después sube todas las fotos de una vez. En cada foto elige los medicamentos de FERSUAZ que tiene; si un voucher tiene varios, usa "Agregar medicamento". La cantidad solo cambia si hay varias unidades del mismo medicamento. Quedan en revisión hasta que la supervisión o finanzas los aprueben.`, segCarga, cm.el);
};
// Filtros de una lista ya cargada: se aplican en el momento y la tabla vuelve a la página 1.
// campos: [{ id, etiqueta, tipo: 'buscar' | 'opciones' | 'desde' | 'hasta' | 'minimo', opciones, valor(fila) }]
const estadoFiltros = {};
function listaFiltrada(clave, filas, campos, pintarTabla, resumen) {
  const st = (estadoFiltros[clave] ??= {});
  const sinTildes = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const caja = h('div', { class: 'lf-tabla' });
  const cuenta = h('p', { class: 'lf-cuenta', 'aria-live': 'polite' });
  const ctrls = campos.map((c) => {
    let el;
    if (c.tipo === 'opciones') {
      // Varias a la vez: se guarda la lista elegida.
      const ms = multiSel({ id: `lf-${clave}-${c.id}`, etiqueta: c.etiqueta, opciones: c.opciones.map((o) => ({ value: o.value ?? o, label: o.label ?? o })), valores: Array.isArray(st[c.id]) ? st[c.id] : [], plural: c.plural ?? 'elegidos', conAplicar: false,
        alCambiar: (vals) => { st[c.id] = vals.length ? vals : ''; aplicar(); } });
      ms.classList.add('lf-campo');
      return { c, el: null, nodo: ms };
    }
    if (c.tipo === 'desde' || c.tipo === 'hasta') el = h('input', { type: 'date' });
    else if (c.tipo === 'minimo') el = h('input', { inputmode: 'decimal', placeholder: '0.00' });
    else el = h('input', { type: 'search', placeholder: c.placeholder ?? 'Buscar', autocomplete: 'off' });
    el.value = st[c.id] ?? '';
    el.addEventListener(c.tipo === 'buscar' || c.tipo === 'minimo' ? 'input' : 'change', () => { st[c.id] = el.value; aplicar(); });
    return { c, el, nodo: h('label', { class: `lf-campo lf-${c.tipo}` }, h('span', {}, c.etiqueta), el) };
  });
  const limpiar = h('button', { type: 'button', class: 'btn-enlace' }, 'Limpiar filtros');
  limpiar.addEventListener('click', () => { for (const k of Object.keys(st)) delete st[k]; router(); });
  function pasa(f) {
    for (const { c } of ctrls) {
      const v = st[c.id]; if (!v) continue;
      const x = c.valor(f);
      if (c.tipo === 'buscar') { if (!sinTildes(x).includes(sinTildes(v.trim()))) return false; }
      else if (c.tipo === 'opciones') { const vs = Array.isArray(v) ? v : [v]; const xs = Array.isArray(x) ? x : [String(x ?? '')]; if (!vs.some((y) => xs.includes(y))) return false; }
      else if (c.tipo === 'desde') { if (String(x) < v) return false; }
      else if (c.tipo === 'hasta') { if (String(x) > v) return false; }
      else if (c.tipo === 'minimo') { const n = Number(String(v).replace(/,/g, '')); if (Number.isFinite(n) && Number(x) < n) return false; }
    }
    return true;
  }
  let aplicar = function () {
    const vis = filas.filter(pasa);
    const activos = ctrls.filter(({ c }) => st[c.id]).length;
    cuenta.textContent = `${activos ? `${fmtN.format(vis.length)} de ${fmtN.format(filas.length)}` : fmtN.format(filas.length)}${resumen ? ` · ${resumen(vis)}` : ''}`;
    limpiar.hidden = !activos;
    caja.replaceChildren(pintarTabla(vis, activos));
  };
  aplicar();
  // En el celular los filtros extra se pliegan bajo "Más filtros" para no ocupar toda la pantalla.
  const principales = ctrls.filter(({ c }) => c.tipo === 'buscar');
  const extra = ctrls.filter(({ c }) => c.tipo !== 'buscar');
  const resumenMas = h('summary', {}, 'Más filtros');
  const mas = h('details', { class: 'lf-mas' }, resumenMas, h('div', { class: 'lf-mas-campos' }, ...extra.map((x) => x.nodo)));
  const ancho = matchMedia('(min-width: 768px)');
  const ajustar = () => { const n = extra.filter(({ c }) => st[c.id]).length; resumenMas.textContent = n ? `Más filtros (${n} activo${n > 1 ? 's' : ''})` : 'Más filtros'; if (ancho.matches) mas.open = true; };
  ancho.addEventListener?.('change', ajustar);
  const aplicarAntes = aplicar;
  aplicar = () => { aplicarAntes(); ajustar(); };
  ajustar();
  return h('div', { class: 'lf' }, filas.length ? h('div', { class: 'lf-barra' }, ...principales.map((x) => x.nodo), extra.length ? mas : null, h('div', { class: 'lf-pie' }, cuenta, limpiar)) : null, caja);
}

/**
 * Líneas de medicamentos editables (corregir un voucher, completar en la revisión): medicamento, caja o unidades,
 * cantidad y, si `conPrecio`, precio c/u. `valores()` da las líneas listas para la API.
 */
function lineasMeds({ meds, conPrecio, items = [], alCambiar = () => {} }) {
  const activos = meds.filter((m) => m.activo !== false);
  const lineas = h('div', { class: 'cv-lineas' });
  const totalEl = h('strong', {});
  const num = (v) => Number(String(v).replace(/,/g, '')) || 0;
  const recalc = () => { let t = 0; lineas.querySelectorAll('.cv-linea').forEach((l) => { t += num(l.querySelector('[data-c]').value) * num(l.querySelector('[data-p]')?.value); }); totalEl.textContent = RD(t); alCambiar(t); };
  const linea = (it = {}) => {
    const sel = h('select', { 'aria-label': 'Medicamento', 'data-m': '1' }, h('option', { value: '' }, 'Elige el medicamento'), ...activos.map((m) => h('option', { value: m.id }, `${m.nombre}${m.presentacion ? `, ${m.presentacion}` : ''}`)));
    sel.value = it.medicamentoId ?? '';
    const cant = h('input', { inputmode: 'numeric', value: (conPrecio ? it.cantidad : it.unidades ?? it.cantidad) ?? 1, 'aria-label': conPrecio ? 'Cantidad' : 'Cantidad indicada', 'data-c': '1' });
    const precio = conPrecio ? h('input', { inputmode: 'decimal', value: it.precio ?? (it.monto && it.cantidad ? (it.monto / it.cantidad).toFixed(2) : ''), 'aria-label': 'Precio RD$ c/u', 'data-p': '1' }) : null;
    const forma = formaLinea({ prec: precio, valor: it.forma, alCambiar: recalc });
    forma.ajustar(activos.find((x) => x.id === sel.value), { proponer: false });
    // Otro medicamento: se propone su precio del catálogo (se puede cambiar).
    sel.addEventListener('change', () => { const m = activos.find((x) => x.id === sel.value); if (precio && m) { precio.value = ''; delete precio.dataset.sugerido; } forma.ajustar(m); recalc(); });
    const el = h('div', { class: `cv-linea${conPrecio ? '' : ' sin-precio'}` },
      h('label', {}, h('span', {}, 'Medicamento'), sel), forma.el, h('label', {}, h('span', {}, conPrecio ? 'Cantidad' : 'Cantidad indicada'), cant), precio ? h('label', {}, h('span', {}, 'Precio RD$ c/u'), precio) : null,
      h('button', { type: 'button', class: 'btn-enlace', onclick: () => { if (lineas.children.length > 1) { el.remove(); recalc(); } } }, 'Quitar'));
    el.addEventListener('input', recalc);
    lineas.append(el);
  };
  (items.length ? items : [{}]).forEach(linea); recalc();
  return {
    el: lineas, totalEl, agregar: () => linea(),
    valores: () => [...lineas.querySelectorAll('.cv-linea')].map((l) => ({ medicamentoId: l.querySelector('[data-m]').value, forma: l.querySelector('[data-f]').value,
      ...(conPrecio ? { cantidad: Number(l.querySelector('[data-c]').value), precio: num(l.querySelector('[data-p]').value) } : { unidades: Number(l.querySelector('[data-c]').value) }) })),
  };
}
/** Texto de una línea: "Tableta, 2 cajas" o "Tableta, 10 unidades". */
const cantLinea = (i) => { const n = Number(i.unidades ?? i.cantidad) || 0; return i.forma === 'unidad' ? `${fmtN.format(n)} unidad${n === 1 ? '' : 'es'}` : `${fmtN.format(n)} caja${n === 1 ? '' : 's'}`; };
const medsTexto = (items) => (items?.length ? items.map((i) => `${i.medicamento}: ${cantLinea(i)}`).join('; ') : 'Sin medicamentos');
/** Establecimientos visibles (los de la zona de quien entra; todos para la gestión). Se cargan una sola vez. */
const establecimientos = () => (cache.ests ??= api('GET', '/api/territorio/establecimientos').then((x) => x.items).catch(() => { cache.ests = null; return []; }));
/**
 * Lista de establecimientos para elegir dónde se prescribió (primero los del municipio y la provincia que se
 * prefieren). `requerido` solo cambia el texto: la API decide qué es obligatorio.
 */
const puedeAgregarEst = () => ['administrador', 'gerencia', 'supervisor', 'representante'].includes(yo.role);
function selectorEstablecimiento({ preferir = () => ({}), valor = null, requerido = false, etiqueta = 'Establecimiento' } = {}) {
  const sel = h('select', { 'aria-label': etiqueta, 'data-est': '1' }, h('option', { value: '' }, 'Cargando establecimientos…'));
  let lista = [];
  const llenar = () => {
    const v = sel.value || valor || '';
    const p = preferir() ?? {};
    const peso = (x) => (p.municipio && x.municipio === p.municipio ? 0 : p.provincia && x.provincia === p.provincia ? 1 : 2);
    const xs = lista.slice().sort((a, b) => peso(a) - peso(b) || a.nombre.localeCompare(b.nombre, 'es'));
    // "Agregar" va arriba (como con los médicos): al final de una lista larga nadie lo encontraba.
    sel.replaceChildren(h('option', { value: '' }, requerido ? 'Elige el establecimiento' : 'Elige el establecimiento (opcional)'),
      ...(puedeAgregarEst() ? [h('option', { value: NUEVO_EST }, '+ No está en la lista: agregar establecimiento')] : []),
      ...xs.map((x) => h('option', { value: x.id }, `${x.nombre} (${x.municipio})`)));
    sel.value = v === NUEVO_EST ? '' : v;
  };
  establecimientos().then((xs) => { lista = xs; llenar(); });
  sel.addEventListener('focus', () => { if (lista.length) llenar(); });
  let anterior = '';
  sel.addEventListener('pointerdown', () => { anterior = sel.value; });
  sel.addEventListener('change', async () => {
    if (sel.value !== NUEVO_EST) { anterior = sel.value; return; }
    sel.value = anterior;
    const nuevo = await agregarEstablecimiento(preferir() ?? {});
    if (!nuevo) return;
    lista = [...lista, nuevo]; valor = nuevo.id; llenar(); sel.value = nuevo.id; anterior = nuevo.id;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const btnAgregar = puedeAgregarEst() ? h('button', { type: 'button', class: 'btn-enlace est-agregar' }, '+ Agregar establecimiento') : null;
  btnAgregar?.addEventListener('click', () => { sel.value = NUEVO_EST; sel.dispatchEvent(new Event('change')); });
  return { nodos: [h('label', { class: 'est-elegir' }, h('span', {}, etiqueta), sel), btnAgregar].filter(Boolean), sel, valor: () => sel.value || null, poner: (id) => { valor = id; if (lista.some((x) => x.id === id)) sel.value = id; } };
}
const NUEVO_EST = '__nuevo__';
/**
 * Agregar un establecimiento (farmacia, clínica, consultorio…) que no está en la lista, sin salir de lo que se está
 * haciendo. La gestión lo crea validado; un representante, pendiente de validar (dentro de su zona). Queda en la lista.
 */
async function agregarEstablecimiento(pref = {}) {
  const div = await division().catch(() => null);
  if (!div) { aviso('No se pudo cargar la lista de provincias. Intenta de nuevo.', 'error'); return null; }
  const tipos = Object.entries(div.tipos ?? {});
  const nombre = h('input', { id: 'ae-nombre', autocomplete: 'off', maxlength: 160, placeholder: 'Ej.: Farmacia Los Ángeles' });
  const tipo = h('select', { id: 'ae-tipo' }, ...tipos.map(([v, t]) => h('option', { value: v, selected: v === 'farmacia' }, t)));
  const prov = h('select', { id: 'ae-prov' }, h('option', { value: '' }, 'Elige la provincia'), ...div.provincias.map((p) => h('option', { value: p, selected: p === pref.provincia }, p)));
  const mun = h('select', { id: 'ae-mun' });
  const llenarMun = () => mun.replaceChildren(h('option', { value: '' }, 'Elige el municipio'), ...(div.municipios[prov.value] ?? []).map((m) => h('option', { value: m, selected: m === pref.municipio }, m)));
  prov.addEventListener('change', llenarMun); llenarMun();
  const sector = h('input', { id: 'ae-sector', autocomplete: 'off', maxlength: 80 });
  const dir = h('input', { id: 'ae-dir', autocomplete: 'off', maxlength: 200 });
  const err = h('p', { class: 'error', role: 'alert' });
  const campo2 = (id, t, el) => h('div', { class: 'field' }, h('label', { for: id }, t), el);
  const dlg = dialogoPR('Agregar establecimiento', [h('p', { class: 'hint' }, `Si la farmacia o el centro no aparece en la lista, agrégalo aquí. Queda guardado para la próxima vez${['administrador', 'gerencia', 'supervisor'].includes(yo.role) ? '' : ' y la gerencia lo valida'}.`),
    campo2('ae-nombre', 'Nombre', nombre), campo2('ae-tipo', 'Tipo', tipo), h('div', { class: 'form-fila' }, campo2('ae-prov', 'Provincia', prov), campo2('ae-mun', 'Municipio', mun)),
    h('div', { class: 'form-fila' }, campo2('ae-sector', 'Sector (opcional)', sector), campo2('ae-dir', 'Dirección (opcional)', dir)), err], { ok: 'Agregar y elegir' });
  setTimeout(() => nombre.focus(), 0);
  return new Promise((res) => {
    let hecho = null;
    dlg.d.querySelector('form').addEventListener('submit', async (e) => {
      if (e.submitter?.value !== 'ok') return;
      e.preventDefault(); err.textContent = '';
      if (nombre.value.trim().length < 2) { err.textContent = 'Escribe el nombre.'; nombre.focus(); return; }
      if (!prov.value || !mun.value) { err.textContent = 'Elige la provincia y el municipio.'; return; }
      try {
        const { item } = await api('POST', '/api/territorio/establecimientos', { nombre: nombre.value, tipo: tipo.value, provincia: prov.value, municipio: mun.value, sector: sector.value, direccion: dir.value });
        cache.ests = null; hecho = item; dlg.d.close('ok');
      } catch (x) { err.textContent = x.fields ? Object.values(x.fields).join(' ') : x.message; }
    });
    dlg.espera.then(() => res(hecho));
  });
}
/** Al elegir un médico que trabaja en un establecimiento conocido, se propone ese establecimiento si no hay otro. */
function enlazarMedicoEst(med, est, catMed) {
  med.nodos[0].querySelector('select')?.addEventListener('change', (e) => {
    const m = catMed.items.find((x) => x.id === e.target.value);
    const id = m?.establecimientoId ?? m?.lugares?.[0]?.establecimientoId;
    if (id && !est.valor()) est.poner(id);
  });
}
/**
 * Agrega un buscador a un <select> largo: escribe parte del nombre y la lista se reduce a lo que coincide.
 * Devuelve el bloque (buscador + select) para ponerlo en el formulario.
 */
function conBuscador(sel, etiqueta = 'Buscar en la lista') {
  const todas = [...sel.options];
  const input = h('input', { type: 'search', class: 'sel-buscar', placeholder: 'Escribe para buscar…', 'aria-label': etiqueta, autocomplete: 'off' });
  const estado = h('small', { class: 'hint', 'aria-live': 'polite' });
  input.addEventListener('input', () => {
    const q = sinTilde(input.value).trim().split(/\s+/).filter(Boolean);
    const actual = sel.value;
    const ok = todas.filter((o) => !o.value || o.value === actual || q.every((w) => sinTilde(o.textContent).includes(w)));
    sel.replaceChildren(...ok); sel.value = actual;
    const n = ok.filter((o) => o.value).length;
    estado.textContent = q.length ? (n ? `${n} coincidencia(s)` : 'Ninguna coincide') : '';
    if (q.length && n === 1 && !actual) sel.value = ok.find((o) => o.value).value;
  });
  if (sel.disabled) input.disabled = true;
  return h('div', { class: 'sel-con-buscar' }, input, sel, estado);
}
async function catalogoMedicos() {
  const cat = await (cache.catMed ??= api('GET', '/api/catalogo/medicos').catch(() => { cache.catMed = null; return { items: [], especialidades: [] }; }));
  return { items: cat.items.filter((m) => m.estado !== 'inactivo' && m.estado !== 'rechazado'), especialidades: cat.especialidades ?? [] };
}
/**
 * Lo que la revisión completa o corrige antes de aprobar: medicamentos, médico y establecimiento.
 * tipo: 'vouchers' | 'recetas'. `guardar()` manda solo lo que cambió y devuelve el registro actualizado.
 */
function editorRevision({ tipo, x, meds, catMed }) {
  const conPrecio = tipo === 'vouchers' && !x.sinPrecio; // vouchers de promotora: sin precio
  const ed = lineasMeds({ meds: meds.filter((m) => m.activo !== false), conPrecio, items: x.items ?? [] });
  const med = selectorMedico(catMed, { vacio: 'Elige el médico', ubicacion: () => ({ provincia: x.provincia, municipio: x.municipio }), preferir: () => ({ provincia: x.provincia, municipio: x.municipio }) });
  if (x.medicoId) med.nodos[0].querySelector('select').value = x.medicoId;
  const est = selectorEstablecimiento({ preferir: () => ({ provincia: x.provincia, municipio: x.municipio }), valor: x.establecimientoId, requerido: true });
  enlazarMedicoEst(med, est, catMed);
  const err = h('div', { role: 'alert' });
  let cambiado = false;
  const el = h('div', { class: 'rev-editor' },
    h('div', { class: 'rev-datos' }, ...med.nodos, ...est.nodos),
    h('h3', { class: 'rev-sub' }, 'Medicamentos'), ed.el,
    h('div', { class: 'acciones rev-pie' }, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => { ed.agregar(); cambiado = true; } }, 'Agregar medicamento'), conPrecio ? h('span', {}, 'Total ', ed.totalEl) : null),
    err);
  el.addEventListener('input', () => { cambiado = true; });
  el.addEventListener('change', () => { cambiado = true; });
  // Lo que falta para aprobar, según lo que hay en pantalla
  const falta = () => {
    const vals = ed.valores().filter((l) => l.medicamentoId);
    return [!vals.length && 'los medicamentos', !med.nodos[0].querySelector('select').value && 'el médico', !est.valor() && 'el establecimiento'].filter(Boolean);
  };
  async function guardar() {
    err.replaceChildren();
    const lineas = ed.valores();
    const conMed = lineas.filter((l) => l.medicamentoId);
    if (conMed.length && conMed.length !== lineas.length) { err.append(h('div', { class: 'aviso error' }, 'Elige el medicamento en cada fila o quita las filas vacías.')); return null; }
    const v = med.valido(); if (v) { err.append(h('div', { class: 'aviso error' }, v)); return null; }
    try {
      const body = { medicoId: await med.valor(), establecimientoId: est.valor(), ...(conMed.length ? { items: conMed } : {}) };
      avisosEnPausa = true;
      const out = (await api('POST', `/api/${tipo}/${x.id}/completar`, body)).item;
      avisosEnPausa = false; cambiado = false;
      return out;
    } catch (e) { avisosEnPausa = false; err.append(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); return null; }
  }
  return { el, guardar, falta, cambiado: () => cambiado };
}
const textoFalta = (f) => (f.length > 1 ? `${f.slice(0, -1).join(', ')} y ${f.at(-1)}` : f[0]);
/** Lo que le falta a un registro para poder aprobarse (medicamentos, médico, establecimiento). */
const faltaDe = (x) => [!(x.items?.length) && 'medicamentos', !x.medicoId && 'médico', !x.establecimientoId && 'establecimiento'].filter(Boolean);
/** Cuadro para corregir o completar los datos de un voucher o receta pendiente, con su foto. Devuelve true si se guardó. */
async function corregirRevision({ tipo, x, foto = null }) {
  const [meds, catMed] = await Promise.all([medicamentos(), catalogoMedicos()]);
  const ed = editorRevision({ tipo, x, meds, catMed });
  // La foto se ve dentro del mismo cuadro para copiar lo que dice sin cerrarlo.
  const fotoEl = foto ? h('div', { class: 'completar-foto' }, h('span', { class: 'hint' }, 'Cargando la foto…')) : null;
  if (foto) cargarAdjunto(foto).then((f) => fotoEl.replaceChildren(h('a', { href: f.url, target: '_blank', rel: 'noopener' }, h('img', { src: f.url, alt: 'Foto cargada' })))).catch(() => fotoEl.replaceChildren(h('span', { class: 'hint' }, 'No se pudo cargar la foto.')));
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Corregir ${tipo === 'vouchers' ? 'el voucher' : 'la receta'} del ${fecha(x.fecha)}`;
  $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, 'Compara con la foto y corrige lo que haga falta. Para aprobar hacen falta los medicamentos, el médico y el establecimiento.'), ...[fotoEl, ed.el].filter(Boolean));
  $('#dialogo-ok').textContent = 'Guardar cambios';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    if (await ed.guardar()) { aviso('Listo: datos corregidos.', 'ok'); return true; }
  }
}
/**
 * Panel de revisión junto a la foto en el visor: corregir datos sin cerrar la foto. Antes de aprobar se guardan
 * los cambios pendientes; si falta algo, se dice qué.
 */
function panelRevision({ tipo, x, meds, catMed, alGuardar }) {
  let ed = null; let caja = null;
  const estado = h('p', { class: 'hint rev-estado', 'aria-live': 'polite' });
  const crear = () => {
    ed = editorRevision({ tipo, x, meds, catMed });
    const b = h('button', { type: 'button', class: 'btn btn-peq' }, 'Guardar cambios');
    b.addEventListener('click', async () => { b.disabled = true; const out = await ed.guardar(); b.disabled = false; if (out) { Object.assign(x, out); estado.textContent = 'Cambios guardados. Ya puedes aprobar.'; alGuardar?.(x); } });
    caja = h('div', { class: 'rev-panel' }, h('h2', {}, 'Datos para aprobar'), h('p', { class: 'hint' }, 'Si cargó otro medicamento de FERSUAZ, cámbialo aquí en vez de rechazar.'), ed.el, h('div', { class: 'acciones' }, b), estado);
    return caja;
  };
  return {
    panel: { nodo: () => caja ?? crear(), devolver: () => {} },
    /** Antes de aprobar: guarda lo que cambió y verifica que no falte nada. */
    async listo() {
      if (!ed) return faltaDe(x).length ? (alert(`Antes de aprobar, pon ${textoFalta(faltaDe(x).map((f) => ({ medicamentos: 'los medicamentos', médico: 'el médico', establecimiento: 'el establecimiento' }[f])))}.`), false) : true;
      const f = ed.falta();
      if (f.length) { estado.textContent = `Antes de aprobar, pon ${textoFalta(f)}.`; return false; }
      if (ed.cambiado() || faltaDe(x).length) { const out = await ed.guardar(); if (!out) return false; Object.assign(x, out); alGuardar?.(x); }
      return true;
    },
  };
}
/** Corregir un voucher rechazado: la foto a la izquierda y fecha, medicamentos y médico a la derecha. */
async function corregirVoucher(v) {
  const [meds, cat] = await Promise.all([medicamentos(), api('GET', '/api/catalogo/medicos').catch(() => ({ items: [], especialidades: [] }))]);
  const catMed = { items: cat.items.filter((m) => m.estado !== 'inactivo' && m.estado !== 'rechazado'), especialidades: cat.especialidades ?? [] };
  const activos = meds.filter((m) => m.activo !== false);
  const fechaIn = h('input', { type: 'date', value: v.fecha, max: hoy(), id: 'cv-fecha' });
  const ed = lineasMeds({ meds: activos, conPrecio: !v.sinPrecio, items: v.items });
  const lineas = ed.el; const totalEl = ed.totalEl;
  const med = selectorMedico(catMed, {});
  if (v.medicoId) { const s = med.nodos[0].querySelector('select'); s.value = v.medicoId; }
  const err = h('div', { role: 'alert' });
  const enviarC = h('button', { class: 'btn', type: 'button', onclick: async () => {
    err.replaceChildren();
    const items = ed.valores();
    if (items.some((i) => !i.medicamentoId)) { err.append(h('div', { class: 'aviso error' }, 'Elige el medicamento en cada fila.')); return; }
    const malMed = med.valido(); if (malMed) { err.append(h('div', { class: 'aviso error' }, malMed)); return; }
    enviarC.disabled = true;
    try {
      await api('POST', `/api/vouchers/${v.id}/corregir`, { fecha: fechaIn.value, items, medicoId: await med.valor() });
      aviso('Listo: el voucher corregido se envió otra vez a revisión.', 'ok'); irA('misVouchers');
    } catch (e) { err.append(h('div', { class: 'aviso error' }, e.message)); enviarC.disabled = false; }
  } }, 'Enviar corregido a revisión');
  const foto = v.foto ? h('button', { type: 'button', class: 'cv-foto', 'aria-label': 'Ver la foto en grande', onclick: () => verAdjunto(v.foto.clave) }, h('span', {}, 'Ver la foto en grande')) : h('p', { class: 'hint' }, 'Este voucher no tiene foto.');
  if (v.foto) cargarAdjunto(v.foto.clave).then((x) => foto.prepend(h('img', { src: x.url, alt: 'Foto del voucher' }))).catch(() => {});
  return vista('Corregir voucher', `Rechazado: ${v.motivo ?? ''} Corrige lo que haga falta y envíalo otra vez. Tienes hasta el ${fecha(finDeMes())}; si no, se elimina.`,
    h('div', { class: 'cv' }, foto,
      h('div', { class: 'tarjeta cv-form' },
        h('label', { for: 'cv-fecha' }, h('span', {}, 'Fecha del voucher')), fechaIn, ...med.nodos,
        h('h3', {}, 'Medicamentos'), lineas,
        h('div', { class: 'acciones', style: 'justify-content:space-between' }, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => ed.agregar() }, 'Agregar medicamento'), h('span', {}, 'Total ', totalEl)),
        err, h('div', { class: 'acciones' }, enviarC, h('button', { type: 'button', class: 'btn-sec', onclick: () => irA('misVouchers') }, 'Cancelar')))));
}
const finDeMes = () => { const [y, m] = hoy().split('-').map(Number); return `${y}-${String(m).padStart(2, '0')}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };

/** La dependiente agrega a su voucher pendiente los medicamentos y el monto (sin médico ni paciente). */
async function agregarMedsVoucher(v) {
  const meds = (await medicamentos()).filter((m) => m.activo !== false);
  const lineas = h('div', { class: 'vm-lineas' });
  const total = h('p', { class: 'vm-total', 'aria-live': 'polite' });
  const recalcular = () => { const t = [...lineas.children].reduce((n, l) => n + (Number(l.querySelector('.vm-cant').value) || 0) * (Number(l.querySelector('.vm-prec').value) || 0), 0); total.textContent = `Total: ${RD(t)}`; };
  const linea = () => {
    const n = lineas.children.length + 1;
    const sel = h('select', { class: 'vm-med', 'aria-label': `Medicamento ${n}` }, h('option', { value: '' }, 'Elige el medicamento'), ...meds.map((m) => h('option', { value: m.id }, m.nombre)));
    const cant = h('input', { class: 'vm-cant', type: 'number', min: 1, step: 1, value: 1, inputmode: 'numeric', 'aria-label': `Cantidad ${n}` });
    const prec = h('input', { class: 'vm-prec', type: 'number', min: 0, step: '0.01', inputmode: 'decimal', 'aria-label': `Precio RD$ por unidad ${n}` });
    sel.addEventListener('change', () => { const m = meds.find((x) => x.id === sel.value); if (m && m.precio != null) prec.value = m.precio; recalcular(); });
    for (const i of [cant, prec]) i.addEventListener('input', recalcular);
    const quitar = h('button', { type: 'button', class: 'btn-enlace' }, 'Quitar');
    const fila = h('div', { class: 'vm-linea' }, h('label', {}, h('span', {}, 'Medicamento'), sel), h('label', {}, h('span', {}, 'Cantidad'), cant), h('label', {}, h('span', {}, 'Precio RD$ c/u'), prec), quitar);
    quitar.addEventListener('click', () => { if (lineas.children.length > 1) { fila.remove(); recalcular(); } });
    lineas.append(fila); sel.focus();
  };
  const otro = h('button', { type: 'button', class: 'btn-sec btn-peq' }, 'Agregar otro medicamento');
  otro.addEventListener('click', linea);
  const { d, espera } = dialogoPR('Agregar medicamentos al voucher', h('div', {},
    h('p', { class: 'hint' }, `Voucher del ${fecha(v.fecha)}. Elige cada medicamento; puedes cambiar el monto si el precio fue otro.`), lineas, otro, total), { ok: 'Guardar', ancho: true });
  linea(); recalcular();
  d.querySelector('form').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    const items = [...lineas.children].map((l) => ({ medicamentoId: l.querySelector('.vm-med').value, cantidad: Number(l.querySelector('.vm-cant').value), precio: l.querySelector('.vm-prec').value })).filter((x) => x.medicamentoId);
    if (!items.length) { aviso('Elige al menos un medicamento.', 'error'); return; }
    try { await api('POST', `/api/vouchers/${v.id}/completar`, { items }); d.close('ok'); } catch (err) { aviso(err.message, 'error'); }
  });
  if (await espera) router();
}

V.misVouchers = async () => {
  const { items: todos } = await api('GET', '/api/vouchers');
  const soloFaltan = param('faltan') === '1' && yo.role === 'dependiente';
  const sinMeds = (v) => v.estado === 'pendiente' && !(v.items ?? []).length;
  const items = soloFaltan ? todos.filter(sinMeds) : todos;
  const aCorregir = param('corregir') && items.find((v) => v.id === param('corregir') && v.estado === 'rechazado' && v.corregible);
  if (aCorregir) return corregirVoucher(aCorregir);
  const pintar = async () => router();
  const vendedor = yo.role === 'representante';
  const ESTADOS_V = { pendiente: 'En revisión', aprobado: 'Aprobado', rechazado: 'Declinado', anulado: 'Anulado' };
  const unicos = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const filas = items.slice().reverse();
  const campos = [
    { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Medicamento, médico, farmacia…', valor: (v) => [v.items.map((i) => i.medicamento).join(' '), v.medico, v.farmacia, v.dependiente, v.referencia].join(' ') },
    { id: 'estado', etiqueta: 'Estado', tipo: 'opciones', opciones: Object.entries(ESTADOS_V).filter(([k]) => items.some((v) => v.estado === k)).map(([value, label]) => ({ value, label })), valor: (v) => v.estado },
    { id: 'desde', etiqueta: 'Desde', tipo: 'desde', valor: (v) => v.fecha },
    { id: 'hasta', etiqueta: 'Hasta', tipo: 'hasta', valor: (v) => v.fecha },
    { id: 'med', etiqueta: 'Medicamento', tipo: 'opciones', opciones: unicos(items.flatMap((v) => v.items.map((i) => i.medicamento))), valor: (v) => v.items.map((i) => i.medicamento) },
    ...(yo.role === 'dependiente' ? [] : [{ id: 'medico', etiqueta: 'Médico', tipo: 'opciones', opciones: [...unicos(items.map((v) => v.medico)), ...(items.some((v) => !v.medico) ? [{ value: '—', label: 'Sin médico' }] : [])], valor: (v) => v.medico ?? '—' }]),
    vendedor
      ? { id: 'dep', etiqueta: 'Farmacia', tipo: 'opciones', opciones: unicos(items.map((v) => v.farmacia)), valor: (v) => v.farmacia }
      : { id: 'por', etiqueta: 'Cargado por', tipo: 'opciones', opciones: unicos(items.map((v) => v.cargadoPor ?? 'Tú')), valor: (v) => v.cargadoPor ?? 'Tú' },
    { id: 'min', etiqueta: 'Total desde RD$', tipo: 'minimo', valor: (v) => v.total },
  ];
  let vistos = filas;
  const detV = (v) => `${fecha(v.fecha)} · ${medsTexto(v.items)} · ${RD(v.total)}${v.medico ? ` · ${v.medico}` : ''}`;
  const galeriaV = (v) => verAdjunto(v.foto.clave, vistos.filter((x) => x.foto).map((x) => ({ clave: x.foto.clave, nombre: `Voucher del ${fecha(x.fecha)}`, detalle: `${detV(x)} · ${ESTADOS_V[x.estado] ?? x.estado}` })));
  const cols = [
    { t: 'Foto', v: (v) => (v.foto ? h('button', { class: 'btn-sec btn-peq btn-suave', onclick: () => galeriaV(v) }, 'Ver foto') : v.referencia ?? '') }, { t: 'Fecha', v: (v) => fecha(v.fecha) },
    ...(vendedor ? [{ t: 'Dependiente', v: (v) => [v.dependiente, v.farmacia ? h('small', { style: 'display:block;color:var(--texto-2)' }, v.farmacia) : null] }] : [{ t: 'Cargado por', v: (v) => v.cargadoPor ?? 'Tú' }]),
    { t: 'Medicamentos', v: (v) => (v.items.length ? medsTexto(v.items) : yo.role === 'dependiente' && sinMeds(v) ? h('button', { class: 'btn btn-peq', type: 'button', onclick: () => agregarMedsVoucher(v) }, 'Agregar medicamentos') : h('span', { class: 'hint' }, 'Sin medicamentos: la revisión los agrega')) },
    ...(yo.role === 'dependiente' ? [] : [{ t: 'Médico', v: (v) => v.medico ?? h('span', { style: 'color:var(--texto-2)' }, 'Sin médico') }]),
    { t: 'Total', num: true, v: (v) => RD(v.total) }, { t: 'Estado', v: (v) => [yo.role === 'dependiente' ? h('span', { class: `chip ${v.estado}` }, ESTADOS_V[v.estado] ?? v.estado) : chip(v.estado), v.motivo ? h('small', { style: 'display:block;color:var(--texto-2)' }, v.motivo) : null, v.estado === 'rechazado' && v.corregible ? h('small', { style: 'display:block;color:#C0462C;font-weight:600' }, `Corrígelo antes del ${fecha(finDeMes())}`) : null, v.nota ? h('small', { style: 'display:block;color:var(--texto-2)' }, `Nota: ${v.nota}`) : null] },
    { t: '', v: (v) => v.estado === 'rechazado' && v.corregible ? h('button', { class: 'btn btn-peq', onclick: () => irA('misVouchers', { corregir: v.id }) }, 'Corregir') : v.estado === 'pendiente' ? h('button', { class: 'btn-sec btn-peq', onclick: async () => { if (await confirmar('Anular voucher', `¿Anular el voucher del ${fecha(v.fecha)} por ${RD(v.total)}? No contará para la comisión.`, { okTexto: 'Anular voucher' })) { await api('POST', `/api/vouchers/${v.id}/anular`).catch((e) => alert(e.message)); pintar(); } } }, 'Anular') : '' },
  ];
  const resumen = (vs) => { const vivos = vs.filter((v) => v.estado !== 'anulado' && v.estado !== 'rechazado'); return `Total ${RD(vivos.reduce((n, v) => n + v.total, 0))} (sin anulados ni rechazados)`; };
  const porCorregir = items.filter((v) => v.estado === 'rechazado' && v.corregible);
  const avisoCorregir = porCorregir.length ? h('div', { class: 'aviso alerta' }, h('strong', {}, `Tienes ${fmtN.format(porCorregir.length)} voucher(s) para corregir. `), `Revisa el motivo, pulsa "Corregir" y envíalos otra vez antes del ${fecha(finDeMes())}. Si no se corrigen, se eliminan al cerrar el mes.`) : null;
  const avisoFaltan = soloFaltan ? h('p', {}, h('a', { class: 'btn-enlace', href: '#misVouchers' }, 'Ver todos mis vouchers')) : null;
  // Dependiente: en qué paso va el mes y la suma de sus vouchers aprobados (sin comisión).
  let cabDep = null;
  if (yo.role === 'dependiente' && !soloFaltan) {
    const prog = await api('GET', '/api/mi-progreso').catch(() => null); const m = prog?.meses?.[0];
    if (m) cabDep = [barraEstados(nombreMesLargo(m.mes), PASOS_DEP, m.estado, notaMesDep(m)),
      h('section', { class: 'tarjeta mm-total' }, h('p', {}, `Vouchers aprobados de ${nombreMesLargo(m.mes)}`), h('strong', {}, RD(m.totalAprobado)), h('p', {}, `${fmtN.format(m.aprobados)} aprobado(s) · ${fmtN.format(m.enRevision)} en revisión · ${fmtN.format(m.declinados)} declinado(s)`))];
  }
  return vista(soloFaltan ? 'Vouchers sin medicamentos' : vendedor ? 'Vouchers cargados' : 'Mis vouchers', soloFaltan ? 'Agrega el medicamento y el monto de cada uno: así se revisan más rápido.' : 'Puedes anular un voucher mientras siga en revisión.', ...(cabDep ?? []), avisoFaltan, avisoCorregir,
    listaFiltrada('misVouchers', filas, campos, (vs, activos) => (vistos = vs, tabla(cols, vs, activos ? ['Ningún voucher con estos filtros', 'Cambia o limpia los filtros.'] : ['Aún no has cargado vouchers', 'Cuando cargues uno, aparecerá aquí con su estado.'], { porPagina: 15 })), resumen));
};
function resumenComision(r) {
  if (!r.configurado) return h('div', { class: 'aviso' }, r.mensaje);
  return h('div', {},
    h('p', { class: 'vista-sub' }, `Período ${r.tipo === 'quincenal' ? 'quincenal' : 'mensual'}: ${fecha(r.periodo.desde)} al ${fecha(r.periodo.hasta)}. Porcentaje ${fmtN.format(r.porcentaje)} %${r.origen === 'dependiente' ? ' (propio)' : ''}.`),
    h('dl', { class: 'rejilla' },
      h('div', { class: 'cifra destacada' }, h('dt', {}, r.cierre ? 'Comisión cerrada' : 'Comisión hasta hoy'), h('dd', {}, RD(r.cierre ? r.cierre.comision : r.comision))),
      h('div', { class: 'cifra' }, h('dt', {}, 'Ventas aprobadas'), h('dd', {}, RD(r.ventasAprobadas))),
      h('div', { class: 'cifra' }, h('dt', {}, 'Vouchers aprobados'), h('dd', {}, fmtN.format(r.vouchers.aprobados))),
      h('div', { class: 'cifra' }, h('dt', {}, 'Pendientes de revisión'), h('dd', {}, fmtN.format(r.vouchers.pendientes)))),
    Object.keys(r.porMedicamento).length ? h('div', { class: 'tarjeta', style: 'margin-top:1rem' }, h('h2', {}, 'Ventas por medicamento'),
      tabla([{ t: 'Medicamento', v: ([m]) => m }, { t: 'Ventas', num: true, v: ([, v]) => RD(v) }], Object.entries(r.porMedicamento), ['', ''])) : null);
}
// ---------------------------------------------------------------- tienda: pedidos de farmacias
const PAGO_N = { transferencia: 'Transferencia', credito: 'Crédito', contra_entrega: 'Pago al entregar' };
const fotoUrl = (u) => (u.startsWith('/api/') ? API + u : u);
V.pedidos = async () => {
  const estado = param('estado') || ''; const id = param('id');
  const { items } = await api('GET', '/api/pedidos');
  const esDep = yo.role === 'dependiente';
  const mueve = ES_GER() || (yo.role === 'representante' && ['Vendedor', 'PVC'].includes(yo.position));
  const SIG = { recibido: ['confirmado', 'Confirmar'], confirmado: ['despachado', 'Marcar despachado'], despachado: ['entregado', 'Marcar entregado'] };
  const err = (e) => alert(e.fields ? Object.values(e.fields).join(' ') : e.message);
  const mover = async (p, est, texto) => {
    const cancelar = est === 'cancelado';
    const cuerpo = est === 'entregado' ? `Las ${fmtN.format(p.unidades)} unidades de ${p.numero} quedarán como venta a ${p.farmacia?.nombre ?? 'la farmacia'} y su inventario sube. Esto no se puede deshacer.`
      : cancelar ? `${p.numero} quedará cancelado. Escribe el motivo: ${esDep ? 'la gerencia' : 'la farmacia'} lo verá.` : `${p.numero} de ${p.farmacia?.nombre ?? 'la farmacia'} pasará a "${ESTADOS[est]}". La farmacia recibe el aviso.`;
    const r = await confirmar(`${texto}: ${p.numero}`, cuerpo, { okTexto: texto, pedirMotivo: cancelar });
    if (r == null || r === false) return;
    try { await api('POST', `/api/pedidos/${p.id}/estado`, { estado: est, ...(cancelar ? { nota: r } : {}) }); router(); } catch (e) { err(e); }
  };
  const subirComp = (p) => {
    const inp = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf', style: 'display:none' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return;
      if (f.size > 5 * 1024 * 1024) return alert('El comprobante no puede pasar de 5 MB.');
      accionPendiente = 'subir comprobante';
      try { await api('POST', `/api/pedidos/${p.id}/comprobante`, { comprobante: { tipo: f.type, nombre: f.name, base64: await archivoB64(f) } }); router(); } catch (e) { err(e); }
    });
    document.body.append(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
  };
  const acciones = (p, detalle) => {
    const b = [];
    if (!detalle) b.push(h('a', { class: 'btn-sec btn-peq', href: `#pedidos?id=${p.id}` }, 'Ver'));
    if (mueve && SIG[p.estado]) b.push(h('button', { class: 'btn btn-peq', type: 'button', onclick: () => mover(p, ...SIG[p.estado]) }, SIG[p.estado][1]));
    if ((mueve && ['recibido', 'confirmado'].includes(p.estado)) || (esDep && p.estado === 'recibido')) b.push(h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', onclick: () => mover(p, 'cancelado', 'Cancelar pedido') }, 'Cancelar'));
    if (esDep && p.pago === 'transferencia' && !['entregado', 'cancelado'].includes(p.estado)) b.push(h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => subirComp(p) }, p.comprobante ? 'Cambiar comprobante' : 'Subir comprobante'));
    return h('div', { class: 'acciones-fila' }, b);
  };
  const productos = (p) => p.items.map((l) => `${l.nombre} ×${fmtN.format(l.cantidad)}`).join(', ');
  const irTienda = esDep ? h('a', { class: 'btn', href: 'tienda.html' }, 'Ir a la tienda') : null;
  if (id) {
    const p = items.find((x) => x.id === id);
    if (!p) return vista('Pedido', null, h('div', { class: 'aviso' }, 'Ese pedido no existe o no lo puedes ver.'), h('a', { class: 'btn-sec', href: '#pedidos' }, 'Volver a pedidos'));
    return vista(`Pedido ${p.numero}`, `${p.farmacia?.nombre ?? ''}${p.farmacia ? `, ${p.farmacia.municipio} (${p.farmacia.provincia})` : ''}. Hecho el ${fecha(String(p.createdAt).slice(0, 10))}.`,
      h('div', { class: 'acciones' }, h('a', { class: 'btn-sec', href: '#pedidos' }, 'Volver a pedidos')),
      h('dl', { class: 'rejilla' }, h('div', { class: 'cifra destacada' }, h('dt', {}, 'Total'), h('dd', {}, RD(p.total))), h('div', { class: 'cifra' }, h('dt', {}, 'Unidades'), h('dd', {}, fmtN.format(p.unidades))),
        h('div', { class: 'cifra' }, h('dt', {}, 'Pago'), h('dd', {}, PAGO_N[p.pago])), h('div', { class: 'cifra' }, h('dt', {}, 'Estado'), h('dd', {}, chip(p.estado)))),
      h('div', { class: 'tarjeta', style: 'margin-top:1rem' }, h('h2', {}, 'Productos'),
        tabla([{ t: 'Producto', v: (l) => [l.nombre, l.presentacion ? h('small', { style: 'display:block;color:var(--texto-2)' }, l.presentacion) : null] }, { t: 'Precio', num: true, v: (l) => RD(l.precio) }, { t: 'Cantidad', num: true, v: (l) => fmtN.format(l.cantidad) }, { t: 'Subtotal', num: true, v: (l) => RD(l.subtotal) }], p.items, ['', ''])),
      p.nota ? h('p', { class: 'hint', style: 'margin-top:1rem' }, `Nota de la farmacia: ${p.nota}`) : null,
      p.pago === 'transferencia' ? h('p', { class: 'hint' }, p.comprobante ? ['Comprobante de la transferencia: ', (ES_GER() || esDep || ['supervisor', 'finanzas'].includes(yo.role)) ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => verAdjunto(p.comprobante.clave) }, 'Ver comprobante') : 'cargado'] : 'Aún no hay comprobante de la transferencia.') : null,
      acciones(p, true),
      h('div', { class: 'tarjeta', style: 'margin-top:1.25rem' }, h('h2', {}, 'Historial'), h('ol', { class: 'historial' }, (p.historial ?? []).map((x) => h('li', {}, chip(x.estado), ` ${new Date(x.fecha).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo', dateStyle: 'medium', timeStyle: 'short' })}`, x.nota ? h('small', { style: 'display:block;color:var(--texto-2)' }, x.nota) : null)))));
  }
  const vis = items.filter((p) => !estado || p.estado === estado);
  const cuenta = (e) => items.filter((p) => p.estado === e).length;
  const seg = segmentos('Estado del pedido', [['', `Todos (${fmtN.format(items.length)})`], ...['recibido', 'confirmado', 'despachado', 'entregado', 'cancelado'].map((e) => [e, `${ESTADOS[e]} (${fmtN.format(cuenta(e))})`])], estado, (e) => irA('pedidos', e ? { estado: e } : {}));
  return vista(esDep ? 'Mis pedidos' : 'Pedidos de farmacias', esDep ? 'Los pedidos que haces en la tienda. Te avisamos cada vez que cambian de estado.' : 'Pedidos que las farmacias hacen en la tienda. Confírmalos, despáchalos y márcalos entregados: al entregarlos quedan como venta y suben el inventario de la farmacia.',
    irTienda ? h('div', { class: 'acciones acciones-arriba' }, irTienda) : null, seg,
    tabla([{ t: 'Pedido', v: (p) => [p.numero, h('small', { style: 'display:block;color:var(--texto-2)' }, fecha(String(p.createdAt).slice(0, 10)))] },
      ...(esDep ? [] : [{ t: 'Farmacia', v: (p) => [p.farmacia?.nombre ?? '', h('small', { style: 'display:block;color:var(--texto-2)' }, p.farmacia ? `${p.farmacia.municipio}, ${p.farmacia.provincia}` : '')] }]),
      { t: 'Productos', v: productos }, { t: 'Total', num: true, v: (p) => RD(p.total) }, { t: 'Pago', v: (p) => PAGO_N[p.pago] }, { t: 'Estado', v: (p) => chip(p.estado) }, { t: '', v: (p) => acciones(p) }],
    vis, esDep ? ['Aún no has hecho pedidos', 'Entra a la tienda, agrega productos y envía tu pedido.'] : ['No hay pedidos en este estado', 'Cuando una farmacia pida en la tienda, aparecerá aquí.'], { exportar: esDep ? null : { nombre: 'pedidos', titulo: 'Pedidos de farmacias' } }));
};

// ---------------------------------------------------------------- tienda: productos publicados (gestión)
V.tienda = async () => {
  if (!ES_GER()) return vista('Productos en tienda', null, h('div', { class: 'aviso' }, 'Solo la administración o la gerencia publican en la tienda.'));
  const { items, fotosSitio } = await api('GET', '/api/tienda/admin');
  const id = param('id');
  if (!id) {
    const pub = items.filter((m) => m.publicado).length;
    return vista('Productos en tienda', `Elige qué medicamentos del catálogo se ven en la tienda pública, con sus fotos y su ficha. ${fmtN.format(pub)} de ${fmtN.format(items.length)} publicados.`,
      h('div', { class: 'acciones' }, h('a', { class: 'btn-sec', href: 'tienda.html', target: '_blank', rel: 'noopener' }, 'Ver la tienda')),
      tabla([{ t: 'Foto', v: (m) => m.fotos[0] ? h('img', { class: 'mini-foto', src: fotoUrl(m.fotos[0].url), alt: '', width: 48, height: 48, loading: 'lazy' }) : h('span', { class: 'mini-foto vacia', 'aria-hidden': 'true' }) },
        { t: 'Medicamento', v: (m) => [m.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, m.presentacion ?? '')] },
        { t: 'Precio', num: true, v: (m) => (m.precio != null ? RD(m.precio) : h('span', { style: 'color:var(--alerta)' }, 'Sin precio')) },
        { t: 'Fotos', num: true, v: (m) => fmtN.format(m.fotos.length) },
        { t: 'En tienda', v: (m) => h('span', { class: `chip ${m.publicado ? 'validado' : 'pendiente'}` }, m.publicado ? 'Publicado' : 'No publicado') },
        { t: '', v: (m) => h('a', { class: 'btn-sec btn-peq', href: `#tienda?id=${m.id}` }, 'Editar ficha') }],
      items, ['El catálogo no tiene medicamentos', 'Agrégalos en Catálogo → Medicamentos.']));
  }
  const m = items.find((x) => x.id === id);
  if (!m) return vista('Productos en tienda', null, h('div', { class: 'aviso' }, 'Ese medicamento no existe.'));
  const err = (e) => alert(e.fields ? Object.values(e.fields).join(' ') : e.message);
  const guardar = async (cuerpo, texto) => { accionPendiente = texto; try { await api('POST', `/api/tienda/admin/${id}`, cuerpo); router(); } catch (e) { err(e); } };
  const fotos = h('div', { class: 'fotos-admin' }, m.fotos.length ? m.fotos.map((f, i) => h('figure', {}, h('img', { src: fotoUrl(f.url), alt: f.nombre, loading: 'lazy' }),
    h('figcaption', {}, i === 0 ? h('strong', {}, 'Principal') : h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => guardar({ orden: [f.id] }, 'poner como principal') }, 'Hacer principal'),
      h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', onclick: async () => { if (await confirmar('Quitar foto', `La foto "${f.nombre}" deja de verse en la tienda.`, { okTexto: 'Quitar foto' })) guardar({ quitar: f.id }, 'quitar foto'); } }, 'Quitar'))))
    : h('p', { class: 'hint' }, 'Aún no tiene fotos. Agrega al menos una para poder publicarlo.'));
  const subir = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', id: 'foto-nueva', multiple: true });
  subir.addEventListener('change', async () => {
    for (const f of subir.files) {
      if (f.size > 5 * 1024 * 1024) { alert(`${f.name} pasa de 5 MB.`); continue; }
      accionPendiente = 'subir foto';
      try { await api('POST', `/api/tienda/admin/${id}/foto`, { foto: { tipo: f.type, nombre: f.name, base64: await archivoB64(f) } }); } catch (e) { err(e); break; }
    }
    router();
  });
  const delSitio = new Set(m.fotos.filter((f) => f.delSitio).map((f) => f.url));
  const sitio = h('fieldset', { class: 'fotos-sitio' }, h('legend', {}, 'Fotos que ya están en el sitio'), fotosSitio.map((f) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'sitio', value: f.url, checked: delSitio.has(f.url) }), h('img', { src: f.url, alt: '', width: 56, height: 56 }), h('span', {}, f.nombre))));
  const filaFicha = (x = {}) => { const fila = h('div', { class: 'fila-ficha' }, h('input', { name: 'dato', value: x.dato ?? '', placeholder: 'Dato (ej. Principio activo)', 'aria-label': 'Dato' }), h('input', { name: 'valor', value: x.valor ?? '', placeholder: 'Valor', 'aria-label': 'Valor' }), h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => fila.remove() }, 'Quitar')); return fila; };
  const ficha = h('div', { class: 'ficha-filas' }, (m.ficha.length ? m.ficha : [{}]).map(filaFicha));
  const desc = h('textarea', { id: 'descripcion', rows: 6, maxlength: 4000 }); desc.value = m.descripcion ?? '';
  const pub = h('input', { type: 'checkbox', id: 'publicado', checked: m.publicado });
  const btn = h('button', { class: 'btn', type: 'submit' }, 'Guardar ficha');
  const f = h('form', { class: 'tarjeta', novalidate: true },
    h('h2', {}, 'Fotos'), fotos, h('div', { class: 'field' }, h('span', { class: 'za-etq' }, 'Agregar fotos (JPG, PNG o WEBP, máximo 5 MB cada una)'), zonaArchivo(subir)), sitio,
    h('h2', { style: 'margin-top:1.5rem' }, 'Ficha'), h('p', { class: 'hint' }, 'Datos cortos que se muestran como lista: principio activo, presentación, registro sanitario.'), ficha,
    h('div', { class: 'acciones' }, h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => ficha.append(filaFicha()) }, 'Agregar dato')),
    h('div', { class: 'field' }, h('label', { for: 'descripcion' }, 'Descripción'), desc),
    h('p', { class: 'hint' }, m.precio != null ? `Precio en la tienda: ${RD(m.precio)}. Se cambia en Catálogo → Medicamentos.` : 'Este medicamento no tiene precio: ponle precio en Catálogo → Medicamentos antes de publicarlo.'),
    h('label', { class: 'check' }, pub, h('span', {}, 'Publicado en la tienda')),
    h('div', { class: 'acciones' }, btn));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const filas = [...ficha.querySelectorAll('.fila-ficha')].map((x) => ({ dato: x.querySelector('[name=dato]').value, valor: x.querySelector('[name=valor]').value }));
    const r = await enviar(f, btn, () => api('POST', `/api/tienda/admin/${id}`, { descripcion: desc.value, ficha: filas, fotosSitio: [...f.querySelectorAll('[name=sitio]:checked')].map((x) => x.value), publicado: pub.checked }));
    if (r) router();
  });
  return vista(m.nombre, `${m.presentacion ?? ''} · ficha en la tienda`.replace(/^ · /, 'Ficha en la tienda'), h('div', { class: 'acciones' }, h('a', { class: 'btn-sec', href: '#tienda' }, 'Volver'), m.publicado ? h('a', { class: 'btn-sec', href: `producto.html?id=${m.id}`, target: '_blank', rel: 'noopener' }, 'Ver en la tienda') : null), f);
};

// ---------------------------------------------------------------- tareas sugeridas
const TIPO_TAREA = {
  recetado_sin_venta: 'Recetado sin venta', farmacia_sin_venta: 'Farmacia sin compras', medico_sin_recetas: 'Médico sin recetas', meta_atrasada: 'Meta atrasada',
  equipo_atrasado: 'Equipo atrasado', equipo_incompleto: 'Equipo incompleto', producto_estrella: 'Producto estrella', vouchers_pendientes: 'Vouchers por revisar',
  farmacias_pendientes: 'Farmacias por revisar', dependientes_sin_farmacia: 'Dependientes sin farmacia', sin_zona: 'Sin zona', pedidos_sin_confirmar: 'Pedidos sin confirmar',
};
V.tareas = async () => {
  const mes = mesDe();
  const r = await api('GET', `/api/tareas?mes=${mes}`);
  const ETQ = { alta: 'Alta', media: 'Media', baja: 'Baja' };
  const tipoDe = (t) => TIPO_TAREA[t.tipo] ?? 'Otra';
  // Quién: el nombre antes del paréntesis ("Ana Pérez (vendedor)" → "Ana Pérez"); varias personas se separan con " y ".
  const quienes = (t) => String(t.quien ?? '').split(/\s+y\s+/).map((x) => x.replace(/\s*\(.*$/, '').trim()).filter(Boolean);
  const cuenta = (p) => r.tareas.filter((t) => t.prioridad === p).length;
  const tarjeta = (t) => h('li', { class: `tarea prioridad-${t.prioridad}` },
    h('div', { class: 'tarea-cabeza' }, h('span', { class: `chip ${t.prioridad === 'alta' ? 'alerta' : t.prioridad === 'media' ? 'pendiente' : 'ok'}` }, `Prioridad ${ETQ[t.prioridad].toLowerCase()}`),
      h('span', { class: 'chip' }, tipoDe(t)), t.impacto > 0 ? h('small', {}, `En juego: ${RD(t.impacto)}`) : null),
    h('h3', {}, t.titulo), h('p', {}, t.porque), h('p', { class: 'tarea-quien' }, h('strong', {}, 'Quién: '), t.quien),
    t.enlace ? h('a', { class: 'btn-sec btn-peq', href: t.enlace }, 'Ver los datos') : null);
  const resumen = r.tareas.length ? h('ul', { class: 'bi-cartas' },
    cartaBI({ titulo: 'Tareas del mes', valor: fmtN.format(r.tareas.length), destacada: true }),
    cartaBI({ titulo: 'Prioridad alta', valor: fmtN.format(cuenta('alta')) }),
    cartaBI({ titulo: 'Prioridad media', valor: fmtN.format(cuenta('media')) }),
    cartaBI({ titulo: 'En juego', valor: RD(r.tareas.reduce((n, t) => n + (t.impacto > 0 ? t.impacto : 0), 0)) })) : null;
  const lista = r.tareas.length ? h('div', { class: 'tareas-lista' }, listaFiltrable(r.tareas, tarjeta, {
    clase: 'tareas', porPagina: 10, buscar: 'Buscar por tarea, farmacia, médico, municipio o persona…',
    texto: (t) => [t.titulo, t.porque, t.quien, tipoDe(t)].join(' '),
    filtros: [['Prioridad', (t) => ETQ[t.prioridad]], ['Tipo', tipoDe], ['Quién', quienes, true]],
  }))
    : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay tareas sugeridas este mes'), 'Cuando haya recetas sin venta, farmacias que dejaron de comprar o metas atrasadas, aparecerán aquí.');
  return vista('Tareas sugeridas', `Lo que conviene hacer para vender más, según lo que muestran las recetas, los vouchers, las ventas y las metas de ${nombreMesLargo(mes)}. Ordenadas por prioridad y por lo que hay en juego.`, filtroMes(mes, 'tareas'), resumen, lista);
};

// ---------------------------------------------------------------- movimiento por territorio
/** Ranking que se puede ordenar por volumen de ventas o por unidades: cambia en el momento, sin recargar. */
const ordenRanking = {};
function rankingOrdenable(clave, lista, opciones, pintar) {
  const caja = h('div', {});
  const botones = opciones.map((o) => h('button', { type: 'button', role: 'radio', class: 'orden-op', onclick: () => elegir(o.id) }, o.etiqueta));
  const barra = h('div', { class: 'orden-barra' }, h('span', { class: 'orden-tit', id: `orden-${clave}` }, 'Ordenar por'), h('div', { class: 'orden-seg', role: 'radiogroup', 'aria-labelledby': `orden-${clave}` }, ...botones));
  function elegir(id) {
    ordenRanking[clave] = id;
    const o = opciones.find((x) => x.id === id);
    botones.forEach((b, i) => { const si = opciones[i].id === id; b.setAttribute('aria-checked', String(si)); b.tabIndex = si ? 0 : -1; });
    const orden = lista.slice().sort((a, b) => (Number(o.valor(b)) || 0) - (Number(o.valor(a)) || 0));
    caja.replaceChildren(pintar(orden, o));
  }
  barra.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const i = opciones.findIndex((x) => x.id === ordenRanking[clave]);
    const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + opciones.length) % opciones.length;
    elegir(opciones[j].id); botones[j].focus();
  });
  elegir(ordenRanking[clave] ?? opciones[0].id);
  return h('div', {}, lista.length > 1 ? barra : null, caja);
}

// ---------------------------------------------------------------- aportes a médicos (anual, mensual y rango)
const APORTE_TIPOS = [['anual', 'Anual'], ['mensual', 'Mensual'], ['rango', 'Rango']];
const APORTE_NOMBRE = { anual: 'Aporte anual', mensual: 'Aporte mensual', rango: 'Aporte rango' };
const APORTE_ESTADOS = {
  pendiente_aceptacion: ['Pendiente de aceptación', 'pendiente'], aceptado: ['Aceptado', 'pendiente'], pendiente_inicio: ['Pendiente de inicio', 'pendiente'],
  en_evaluacion: ['En evaluación', 'pendiente'], activo: ['Activo', 'ok'], pendiente_cumplimiento: ['Pendiente de cumplimiento', 'pendiente'],
  pendiente_pago: ['Pendiente de pago', 'alerta'], pagado: ['Pagado', 'ok'], cerrado: ['Cerrado', 'anulado'], suspendido: ['Suspendido', 'rechazado'],
};
/** "110 recetas, rango 100–200" para el aporte por rango. */
const textoRango = (r) => `${fmtN.format(r?.recetas ?? 0)} receta(s)${r?.rango ? `, rango ${fmtN.format(r.rango.min)}${r.rango.max == null ? ' o más' : `–${fmtN.format(r.rango.max)}`}` : r?.siguiente ? `, faltan ${fmtN.format(r.siguiente.faltan)} para el primer rango` : ''}`;
const chipAporte = (e) => { const [t, c] = APORTE_ESTADOS[e] ?? [e, 'pendiente']; return h('span', { class: `chip ${c}` }, t); };
const mesAnterior = () => { const [y, m] = mesActual().split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const puedeGestionAportes = () => ['administrador', 'gerencia'].includes(yo.role);
const puedePagarAportes = () => ['administrador', 'gerencia', 'finanzas'].includes(yo.role);

/** Progreso del ciclo anual: un cuadro por mes (logrado, fallido o por venir). */
function cicloVisual(c) {
  if (!c) return null;
  const meses = c.meses ?? [];
  const cajas = Array.from({ length: c.meta }, (_, i) => {
    const m = meses[i];
    return h('span', { class: `ciclo-mes${m ? (m.logrado ? ' logrado' : ' fallido') : ''}`, title: m ? `${m.mes}: ${m.logrado ? 'logrado' : 'sin apoyo en una categoría con monto'}` : 'Por venir' });
  });
  return h('div', { class: 'ciclo-visual' }, h('div', { class: 'ciclo-cajas', role: 'img', 'aria-label': `Ciclo ${c.ciclo}: ${c.logrados} logrado(s), ${c.fallidos} sin logro, faltan ${c.faltan} de ${c.meta}` }, cajas),
    h('small', { class: 'hint' }, `Ciclo ${c.ciclo}: ${fmtN.format(c.logrados)} logrado(s) de ${fmtN.format(c.meta)}${c.faltan ? `, faltan ${fmtN.format(c.faltan)} mes(es)` : ', completo'}`));
}

/** Crear o editar la participación de un médico en una modalidad. */
async function editarParticipacion(tipo, p = null, medicoId = null) {
  const [cat, meds, cfg] = await Promise.all([catalogoMedicos(), medicamentos(), api('GET', `/api/aportes/config/${tipo}`)]);
  const cats = cfg.vigente?.config.categorias ?? [];
  if (tipo !== 'rango' && !cats.length) { aviso(`Primero configura el ${APORTE_NOMBRE[tipo].toLowerCase()} (pestaña Configuración).`, 'error'); return false; }
  const selMed = h('select', { id: 'ap-medico', disabled: Boolean(p) }, h('option', { value: '' }, 'Elige el médico'), ...cat.items.map((m) => h('option', { value: m.id }, `${m.nombre}${m.especialidad ? `, ${m.especialidad}` : ''}${m.municipio ? ` (${m.municipio})` : ''}`)));
  selMed.value = p?.medicoId ?? medicoId ?? '';
  const fecha = (id, etq, v, ayuda) => h('div', { class: 'field' }, h('label', { for: id }, etq, h('span', { class: 'hint' }, ` ${ayuda}`)), h('input', { id, type: 'date', value: v ?? '' }));
  const lineas = h('div', { class: 'ap-meds' });
  const activos = meds.filter((m) => m.activo !== false);
  const linea = (x = {}) => {
    const sm = h('select', { 'aria-label': 'Medicamento', 'data-m': '1' }, h('option', { value: '' }, 'Elige el medicamento'), ...activos.map((m) => h('option', { value: m.id }, m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre)));
    sm.value = x.medicamentoId ?? '';
    const sc = h('select', { 'aria-label': 'Categoría', 'data-c': '1' }, ...cats.map((c) => h('option', { value: c.id }, `${c.id}${c.etiqueta && c.etiqueta !== c.id ? `, ${c.etiqueta}` : ''}`)));
    sc.value = x.categoria ?? cats[0]?.id ?? '';
    const mm = h('input', { inputmode: 'numeric', 'aria-label': 'Meses mínimos (vacío = los de la categoría)', placeholder: 'De la categoría', value: x.mesesMinimos ?? '', 'data-mm': '1' });
    const el = h('div', { class: 'ap-med' }, h('label', {}, h('span', {}, 'Medicamento'), sm), h('label', {}, h('span', {}, 'Categoría'), sc), h('label', {}, h('span', {}, 'Meses mínimos'), mm),
      h('button', { type: 'button', class: 'btn-enlace', onclick: () => el.remove() }, 'Quitar'));
    lineas.append(el);
  };
  (p?.medicamentos?.length ? p.medicamentos : [{}]).forEach(linea);
  const err = h('div', { role: 'alert' });
  const monto = h('input', { id: 'ap-monto', inputmode: 'decimal', value: p?.montoMensual ?? '' });
  const meta = h('input', { id: 'ap-meta', inputmode: 'numeric', value: p?.metaMeses ?? '', placeholder: String(cfg.vigente?.config.metaMeses ?? 12) });
  const diaPago = h('input', { id: 'ap-dia-pago', type: 'number', min: 1, max: 28, inputmode: 'numeric', value: p?.diaPago ?? '', placeholder: '4.ª semana (22 al 28)' });
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = p ? `Editar ${APORTE_NOMBRE[tipo].toLowerCase()}: ${p.medico}` : `Agregar médico al ${APORTE_NOMBRE[tipo].toLowerCase()}`;
  $('#dialogo-cuerpo').replaceChildren(...[
    h('div', { class: 'field' }, h('label', { for: 'ap-medico' }, 'Médico'), conBuscador(selMed, 'Buscar el médico por nombre')),
    h('div', { class: 'ap-fechas' }, fecha('ap-acept', 'Aceptación', p?.fechaAceptacion, 'acepta las condiciones'), fecha('ap-inicio', 'Inicio', p?.fechaInicio, 'primer mes que participa'), fecha('ap-activ', 'Activación', p?.fechaActivacion, 'se pone sola al primer aporte')),
    tipo === 'mensual' ? h('div', { class: 'field' }, h('label', { for: 'ap-monto' }, 'Monto mensual RD$'), monto, h('p', { class: 'hint' }, 'Proyección anual = monto × 12 (informativa).')) : null,
    tipo !== 'anual' ? h('div', { class: 'field' }, h('label', { for: 'ap-dia-pago' }, 'Día de pago de este médico', h('span', { class: 'hint' }, ' (opcional)')), diaPago, h('p', { class: 'hint' }, 'Vacío: como todos, la 4.ª semana del mes siguiente (lo de noviembre se paga del 22 al 28 de diciembre). Pon un día del 1 al 28 solo si este médico cobra en otra fecha.')) : null,
    tipo === 'anual' ? h('div', { class: 'field' }, h('label', { for: 'ap-meta' }, 'Meta de meses del ciclo', h('span', { class: 'hint' }, ' (vacío = la de la configuración)')), meta) : null,
    tipo !== 'rango' ? [h('h3', { class: 'rev-sub' }, 'Medicamentos FERSUAZ que participan'), lineas, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => linea() }, 'Agregar medicamento')] : h('p', { class: 'hint' }, 'El aporte rango cuenta las recetas aprobadas del médico con los medicamentos elegibles de la configuración.'),
    h('p', { class: 'hint' }, 'Los meses ya cerrados no cambian: guardaron lo que usaron.'), err].flat().filter(Boolean));
  $('#dialogo-ok').textContent = p ? 'Guardar cambios' : 'Agregar';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    const body = { id: p?.id, tipo, medicoId: selMed.value, fechaAceptacion: $('#ap-acept').value || null, fechaInicio: $('#ap-inicio').value || null, fechaActivacion: $('#ap-activ').value || null,
      ...(tipo === 'mensual' ? { montoMensual: monto.value.replace(/,/g, '') } : {}), ...(tipo === 'anual' ? { metaMeses: meta.value || null } : { diaPago: diaPago.value || null }),
      medicamentos: [...lineas.querySelectorAll('.ap-med')].map((l) => ({ medicamentoId: l.querySelector('[data-m]').value, categoria: l.querySelector('[data-c]').value, mesesMinimos: l.querySelector('[data-mm]').value || null })).filter((x) => x.medicamentoId) };
    err.replaceChildren();
    try { await api('POST', '/api/aportes/participaciones', body); return true; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); }
  }
}

/** Formulario de configuración: cada guardado crea una versión nueva; lo cerrado conserva la suya. */
function formConfigAporte(tipo, cfg, meds, recargar) {
  const c = cfg.vigente?.config ?? {};
  const form = h('form', { class: 'tarjeta ap-config', novalidate: true });
  const num = (name, label, value, ayuda, attrs = {}) => campo(name, label, { inputmode: 'decimal', value: value ?? '', ...attrs }, ayuda);
  const cats = h('div', { class: 'ap-cats' });
  const filaCat = (x = {}) => {
    const i = cats.children.length; if (i >= 7) { aviso('Máximo 7 categorías (C1 a C7).', 'info'); return; }
    const modo = h('select', { 'data-k': 'modo', 'aria-label': 'Modo' }, h('option', { value: 'fijo' }, 'Monto fijo'), h('option', { value: 'rangos' }, 'Por rangos'));
    modo.value = x.modo ?? 'fijo';
    const inp = (k, ph, v, etq) => h('label', {}, h('span', {}, etq), h('input', { 'data-k': k, inputmode: 'decimal', placeholder: ph, value: v ?? '' }));
    const rangos = inp('rangos', '2 a 7', x.rangos ?? '', 'Rangos');
    const el = h('div', { class: 'ap-cat' },
      h('strong', { class: 'ap-cat-id' }, `C${i + 1}`),
      h('label', {}, h('span', {}, 'Nombre'), h('input', { 'data-k': 'etiqueta', value: x.etiqueta && x.etiqueta !== x.id ? x.etiqueta : '', placeholder: `C${i + 1}` })),
      tipo === 'anual' ? [h('label', {}, h('span', {}, 'Modo'), modo), inp('monto', 'RD$', x.monto, 'Monto RD$'), rangos] : h('label', { class: 'check' }, h('input', { type: 'checkbox', 'data-k': 'elegible', checked: x.elegible !== false }), h('span', {}, 'Elegible')),
      inp('unidadesRequeridas', 'Opcional', x.unidadesRequeridas, 'Cajas requeridas al mes'), inp('pctMinimo', '0', x.pctMinimo || '', '% mínimo'), inp('mesesMinimos', '1', x.mesesMinimos, 'Meses mínimos'),
      h('button', { type: 'button', class: 'btn-enlace', onclick: () => { el.remove(); [...cats.children].forEach((n, j) => { n.querySelector('.ap-cat-id').textContent = `C${j + 1}`; }); } }, 'Quitar'));
    const ver = () => { rangos.hidden = modo.value !== 'rangos'; };
    modo.addEventListener('change', ver); ver();
    cats.append(el);
  };
  (c.categorias?.length ? c.categorias : tipo === 'rango' ? [] : [{}, {}, {}, {}]).forEach(filaCat);
  // Tabla de rangos (aporte por rango): de N a M recetas válidas en el mes = monto fijo.
  const tablaEl = h('div', { class: 'ap-tabla' });
  const filaRango = (x = {}) => {
    const inp = (k, ph, v, etq) => h('label', {}, h('span', {}, etq), h('input', { 'data-k': k, inputmode: 'numeric', placeholder: ph, value: v ?? '' }));
    const el = h('div', { class: 'ap-rango-fila' }, inp('min', 'Ej. 100', x.min, 'Desde (recetas)'), inp('max', 'Vacío = o más', x.max, 'Hasta (recetas)'), inp('monto', 'RD$', x.monto, 'Aporte del mes RD$'),
      h('button', { type: 'button', class: 'btn-enlace', onclick: () => el.remove() }, 'Quitar'));
    tablaEl.append(el);
  };
  if (tipo === 'rango') (c.tabla?.length ? c.tabla : [{}]).forEach(filaRango);
  let elegidosRango = [...(c.medicamentos ?? [])];
  const ms = tipo === 'rango' ? multiSel({ id: 'ap-meds', etiqueta: 'Medicamentos elegibles', opciones: meds.filter((m) => m.activo !== false).map((m) => ({ value: m.id, label: m.nombre })), valores: elegidosRango, todas: 'Todos los medicamentos', plural: 'elegidos', conAplicar: false, alCambiar: (v) => { elegidosRango = v; } }) : null;
  form.append(...[
    h('h2', {}, `${APORTE_NOMBRE[tipo]}: configuración`, cfg.vigente ? h('span', { class: 'chip ok', style: 'margin-left:.5rem' }, `Versión ${cfg.vigente.version}`) : h('span', { class: 'chip pendiente', style: 'margin-left:.5rem' }, 'Sin configurar')),
    h('div', { class: 'form-fila' }, ...[
      tipo === 'anual' ? num('metaMeses', 'Meta de meses del ciclo', c.metaMeses ?? 12, '(se paga al completarla)') : null,
      num('isrPct', 'Retención ISR %', c.isrPct ?? 15, '(15 % por defecto; 0 = no se retiene)'),
    ].filter(Boolean)),
    tipo !== 'anual' ? h('p', { class: 'hint' }, 'Día de pago: la 4.ª semana del mes siguiente (del 22 al 28), igual para todos. Solo se paga si el aporte está activo' + (tipo === 'rango' ? ' y cumplió la meta de recetas.' : '.')) : null,
    tipo !== 'rango' ? [h('h3', { class: 'rev-sub' }, 'Categorías (C1 a C7)'), h('p', { class: 'hint' }, tipo === 'anual'
      ? 'El monto es una vez por medicamento en el ciclo, y se paga al completar la meta si el medicamento llegó a sus meses mínimos (si no, pasa al ciclo siguiente). Monto fijo: todo el monto. Por rangos: de 2 a 7 tramos según el % de prescripción (cajas recetadas entre las cajas requeridas al mes; sin cajas requeridas, cualquier receta cuenta 100 %). Una categoría con monto 0 cuenta como apoyo, no como logro.'
      : 'El médico recibe su monto mensual si al menos un medicamento de una categoría elegible tuvo actividad y ya cumple sus meses mínimos; si no, se difiere hasta cumplirlos.'), cats,
    h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => filaCat() }, 'Agregar categoría')]
      : [h('h3', { class: 'rev-sub' }, 'Tabla de rangos de recetas'), h('p', { class: 'hint' }, 'Se cuentan las recetas aprobadas del médico en el mes que tengan algún medicamento elegible. Según cuántas sean, cae en un rango y cobra su monto fijo. Ejemplo: de 100 a 200 recetas = RD$ 5,000. Menos del primer rango: no cobra. El último rango puede quedar sin tope ("o más").'),
        tablaEl, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => filaRango() }, 'Agregar rango'), ms],
    campo('nota', 'Nota del cambio', {}, '(opcional, queda en el historial)'),
    h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'submit' }, cfg.vigente ? `Guardar como versión ${cfg.vigente.version + 1}` : 'Guardar configuración')),
    h('div', { class: 'aviso', role: 'status', hidden: true }),
  ].flat().filter(Boolean));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    // Nombres por fila para que los errores de la tabla de rangos se marquen en su campo.
    [...tablaEl.querySelectorAll('.ap-rango-fila')].forEach((el, i) => ['min', 'max', 'monto'].forEach((k) => { el.querySelector(`[data-k=${k}]`).name = `tabla.${i}.${k}`; }));
    const val = (n) => form.querySelector(`[name="${n}"]`)?.value?.replace(/,/g, '') ?? '';
    const categorias = [...cats.querySelectorAll('.ap-cat')].map((el) => {
      const g = (k) => el.querySelector(`[data-k="${k}"]`);
      return { etiqueta: g('etiqueta').value, modo: g('modo')?.value, monto: g('monto')?.value.replace(/,/g, ''), rangos: g('modo')?.value === 'rangos' ? g('rangos').value : null,
        elegible: g('elegible') ? g('elegible').checked : true, unidadesRequeridas: g('unidadesRequeridas').value, pctMinimo: g('pctMinimo').value, mesesMinimos: g('mesesMinimos').value };
    });
    enviar(form, form.querySelector('button[type=submit]'), async () => {
      await api('POST', `/api/aportes/config/${tipo}`, { metaMeses: val('metaMeses'), tabla: [...tablaEl.querySelectorAll('.ap-rango-fila')].map((el) => ({ min: el.querySelector('[data-k=min]').value.replace(/,/g, ''), max: el.querySelector('[data-k=max]').value.replace(/,/g, ''), monto: el.querySelector('[data-k=monto]').value.replace(/,/g, '') })), isrPct: val('isrPct'), nota: val('nota'), categorias, medicamentos: elegidosRango });
      recargar();
    });
  });
  const hist = cfg.historial.length ? tabla([
    { t: 'Versión', v: (x) => `v${x.version}` }, { t: 'Desde', v: (x) => fecha(x.createdAt) },
    { t: 'Resumen', v: (x) => (tipo === 'rango' ? (x.config.tabla ? x.config.tabla.map((r) => `${fmtN.format(r.min)}${r.max == null ? '+' : `–${fmtN.format(r.max)}`}: ${RD(r.monto)}`).join('; ') : `${RD(x.config.valorPorReceta)} por receta`) : `${x.config.categorias.length} categoría(s)${tipo === 'anual' ? `, meta ${x.config.metaMeses} meses` : ''}`) },
    { t: 'Nota', v: (x) => x.nota ?? '' },
  ], cfg.historial, ['', '']) : null;
  return [puedeGestionAportes() ? form : h('div', { class: 'aviso' }, 'Solo la administración o la gerencia cambian la configuración.'), hist ? [h('h3', { class: 'rev-sub', style: 'margin-top:1.5rem' }, 'Historial de versiones'), h('p', { class: 'hint' }, 'Cada mes cerrado guarda la versión que usó. Cambiar la configuración no reescribe lo cerrado.'), hist] : null].flat().filter(Boolean);
}

/** Recorta la copia del portal anterior antes de subirla: solo perfiles con sus aportes y los pagos. Nada de usuarios ni claves. */
function recortarPortalAnterior(estado) {
  const med = (m) => (m && typeof m === 'object' ? { nombre: m.nombre ?? m.name, categoria: m.categoria ?? m.category, estado: m.estado, esCompetencia: m.esCompetencia, prescriptionPct: m.prescriptionPct ?? m.porcentajePrescripciones, generatedAmount: m.generatedAmount, payableAmount: m.payableAmount, deferredBalance: m.deferredBalance, monthsQualified: m.monthsQualified, minMonths: m.minMonths ?? m.mesesMinimos } : null);
  const reg = (r) => (r && typeof r === 'object' ? { medicamentos: Array.isArray(r.medicamentos) ? r.medicamentos.map(med).filter(Boolean) : [], generatedTotal: r.generatedTotal, payableTotal: r.payableTotal, deferredTotal: r.deferredTotal, aporteBruto: r.aporteBruto, montoPagar: r.montoPagar, pagar: r.pagar, montoMensual: r.montoMensual, closeUp: r.closeUp, recetas: r.recetas, estado: r.estado, goalStatus: r.goalStatus } : null);
  const snap = (s) => (s && typeof s === 'object' ? { tipoAporte: s.tipoAporte, fechaAceptacion: s.fechaAceptacion, fechaInicio: s.fechaInicio, fechaActivacion: s.fechaActivacion, mesesCumplimientoMeta: s.mesesCumplimientoMeta, montoMensual: s.montoMensual, estado: s.estado,
    medicamentos: Array.isArray(s.medicamentos) ? s.medicamentos.map(med).filter(Boolean) : [], monthlyRecords: Object.fromEntries(Object.entries(s.monthlyRecords && typeof s.monthlyRecords === 'object' ? s.monthlyRecords : {}).filter(([k]) => /^\d{4}-\d{2}$/.test(k)).map(([k, r]) => [k, reg(r)])) } : null);
  return {
    doctorProfiles: (estado.doctorProfiles ?? []).filter((p) => p && typeof p === 'object').map((p) => ({ nombre: p.nombre, especialidad: p.especialidad, centro: p.centro, zona: p.zona, ...snap(p), tipoAporte: p.tipoAporte,
      aportesPorTipo: p.aportesPorTipo && typeof p.aportesPorTipo === 'object' ? Object.fromEntries(Object.entries(p.aportesPorTipo).map(([t, s]) => [t, snap(s)])) : undefined })),
    maPayments: (estado.maPayments ?? []).filter((x) => x && typeof x === 'object').map((x) => ({ id: x.id, doctorName: x.doctorName, type: x.type, period: x.period, amount: x.amount, processedAt: x.processedAt })),
    settings: { fz51ContributionCategories: estado.settings?.fz51ContributionCategories ?? null, fz60CategoryMinMonths: estado.settings?.fz60CategoryMinMonths ?? null },
    recipeRanges: (Array.isArray(estado.recipeRanges) ? estado.recipeRanges : []).map((r) => ({ min: r?.min, max: r?.max, amount: r?.amount })),
    base: Object.fromEntries(['economicos', 'tabla'].map((k) => [k, (estado.base?.[k] ?? []).filter((r) => r && typeof r === 'object').map((r) => ({ nombre: r.nombre, tipoAporte: r.tipoAporte, especialidad: r.especialidad, centro: r.centro, zona: r.zona, estado: r.estado,
      fechaAceptacion: r.fechaAceptacion, fechaInicio: r.fechaInicio, fechaActivacion: r.fechaActivacion, montoPagar: r.montoPagar, medicamentos: (r.medicamentos ?? []).map(med).filter(Boolean) }))])),
  };
}

/**
 * Del archivo de código del portal anterior (fz_core_runtime.js) toma solo las listas base de médicos de mensual
 * (ECONOMIC_PROFILES) y de rango (TABLE_PROFILES). Lo demás del archivo no se usa ni se sube.
 */
function listasBasePortalAnterior(texto) {
  const lista = (nombre) => {
    const i = texto.indexOf(`const ${nombre}=`); if (i < 0) return [];
    let j = i + nombre.length + 7; const ini = j; let d = 0;
    for (; j < texto.length; j++) { const c = texto[j]; if (c === '[' || c === '{') d++; else if (c === ']' || c === '}') { d--; if (!d) break; } }
    try { const x = JSON.parse(texto.slice(ini, j + 1)); return Array.isArray(x) ? x : []; } catch { return []; }
  };
  return { economicos: lista('ECONOMIC_PROFILES'), tabla: lista('TABLE_PROFILES') };
}

/**
 * Corte "empezar desde cero" de los aportes mensual y por rango. Primero muestra qué deja de figurar como
 * pendiente; al aplicar, los meses de antes quedan saldados en el historial (no se borra nada).
 */
function seccionCorteAportes(recargar) {
  const res = h('div', { 'aria-live': 'polite' });
  const mesIn = h('input', { type: 'month', id: 'corte-mes', value: mesActual(), max: mesActual() });
  const chk = (id, txt) => h('label', { for: id }, h('input', { type: 'checkbox', id, checked: true }), ` ${txt}`);
  const tipos = () => ['mensual', 'rango'].filter((t) => document.getElementById(`corte-${t}`)?.checked);
  const ver = h('button', { class: 'btn btn-sec', type: 'button' }, 'Ver qué cambia');
  ver.addEventListener('click', async () => {
    res.replaceChildren(h('p', { class: 'hint' }, 'Calculando…')); ver.disabled = true;
    try {
      const r = (await api('POST', '/api/aportes/corte/estimar', { mes: mesIn.value, tipos: tipos() })).item;
      const motivo = h('textarea', { id: 'corte-motivo', rows: 2, maxlength: 300, placeholder: 'Ejemplo: a estos médicos ya no se les debe; se empieza de cero.' });
      const aplicar = h('button', { class: 'btn', type: 'button' }, 'Empezar desde cero');
      aplicar.addEventListener('click', async () => {
        if (motivo.value.trim().length < 5) { motivo.focus(); aviso('Escribe el motivo del corte.', 'error'); return; }
        if (!(await confirmar('Empezar desde cero', `${fmtN.format(r.medicos)} médico(s) de ${r.tipos.map((t) => APORTE_NOMBRE[t].toLowerCase()).join(' y ')}. Lo de antes de ${nombreMesLargo(r.mes)} queda saldado: deja de figurar ${RD(r.totalQuita)} como pendiente o por pagar. Los meses y pagos no se borran; quedan en el historial.`))) return;
        aplicar.disabled = true;
        try { await api('POST', '/api/aportes/corte', { mes: r.mes, tipos: r.tipos, motivo: motivo.value, aplicar: true }); recargar(); }
        catch (e) { aplicar.disabled = false; aviso(e.message, 'error'); }
      });
      res.replaceChildren(
        h('p', {}, `${fmtN.format(r.medicos)} médico(s); ${fmtN.format(r.conSaldo)} con saldo que deja de figurar. Total: ${RD(r.totalQuita)}.`),
        tabla([
          { t: 'Médico', v: (x) => x.medico }, { t: 'Modalidad', v: (x) => APORTE_NOMBRE[x.tipo] },
          { t: 'Figura hoy', num: true, filtro: false, v: (x) => RD(x.antes) }, { t: 'Después del corte', num: true, filtro: false, v: (x) => RD(x.despues) },
          { t: 'Corte anterior', v: (x) => (x.corteActual ? nombreMesLargo(x.corteActual) : '') },
        ], r.filas, ['No hay médicos en esas modalidades', 'Agrega médicos o elige otra modalidad.'], { porPagina: 15, buscar: true }),
        h('div', { class: 'field' }, h('label', { for: 'corte-motivo' }, 'Motivo (queda en el historial)'), motivo),
        h('div', { class: 'acciones' }, aplicar));
    } catch (e) { res.replaceChildren(h('div', { class: 'aviso error', role: 'alert' }, e.message)); } finally { ver.disabled = false; }
  });
  return h('div', {},
    h('p', { class: 'hint' }, 'Para los médicos de aporte mensual y por rango a los que ya no se les debe. Desde el mes que elijas el sistema cuenta de cero; lo de antes queda saldado en el historial. Lo anual no cambia.'),
    h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'corte-mes' }, 'Empezar desde'), mesIn),
      h('fieldset', { class: 'field corte-tipos' }, h('legend', {}, 'Modalidades'), h('div', { class: 'corte-opciones' }, chk('corte-mensual', 'Mensual'), chk('corte-rango', 'Por rango')))),
    h('div', { class: 'acciones' }, ver), res);
}

/** Importar el historial de aportes del portal anterior: archivo → vista previa → decisión → importar. */
function seccionImportarAportes() {
  const caja = h('div', { class: 'ap-importar' });
  const res = h('div', { 'aria-live': 'polite' });
  const inp = h('input', { type: 'file', id: 'ap-archivo', accept: '.json,application/json,text/plain' });
  const inpBase = h('input', { type: 'file', id: 'ap-base', accept: '.js,text/javascript,application/javascript,text/plain' });
  let fuente = null; const mapeo = {}; let base = { economicos: [], tabla: [] };
  const previsualizar = async () => {
    let v;
    // Solo es la vista previa: nada se guarda, así que no sale el aviso de "cambios guardados".
    avisosEnPausa = true;
    try { v = await api('POST', '/api/aportes/importar', { fuente, mapeo }); } catch (e) { res.replaceChildren(h('div', { class: 'aviso error', role: 'alert' }, e.message)); return; } finally { avisosEnPausa = false; }
    await pintar(v);
  };
  const revisar = async () => {
    res.replaceChildren(h('p', { class: 'cargando' }, 'Leyendo el archivo…'));
    const f = inp.files?.[0];
    const hayBase = base.economicos.length + base.tabla.length > 0;
    if (!f && !hayBase) { res.replaceChildren(); return; }
    let estado;
    // Solo con las listas base también hay vista previa: trae los médicos de mensual y rango que faltan.
    if (!f) estado = { doctorProfiles: [], maPayments: [] };
    else try { const j = JSON.parse(await f.text()); estado = j?.state ?? j; } catch { res.replaceChildren(h('div', { class: 'aviso error', role: 'alert' }, 'El archivo no es un JSON válido. Guarda la página del paso 2 tal como aparece (Ctrl+S) y súbela otra vez.')); return; }
    if (!Array.isArray(estado?.doctorProfiles)) { res.replaceChildren(h('div', { class: 'aviso error', role: 'alert' }, 'Ese archivo no trae los perfiles de médicos. Revisa que sea la página del paso 2 y que entraste como administrador.')); return; }
    fuente = recortarPortalAnterior({ ...estado, base });
    await previsualizar();
  };
  inp.addEventListener('change', revisar);
  const notaBase = h('p', { class: 'hint', role: 'status' });
  inpBase.addEventListener('change', async () => {
    const f = inpBase.files?.[0]; if (!f) return;
    base = listasBasePortalAnterior(await f.text());
    notaBase.textContent = base.economicos.length || base.tabla.length ? `Listas base: ${fmtN.format(base.economicos.length)} médico(s) de mensual y ${fmtN.format(base.tabla.length)} de rango.` : 'Ese archivo no trae las listas base. Revisa que sea fz_core_runtime.js del portal anterior.';
    await revisar();
  });
  const lista = (titulo, xs, abierto = false) => (xs.length ? h('details', { class: 'ap-det', ...(abierto ? { open: true } : {}) }, h('summary', {}, `${titulo} (${fmtN.format(xs.length)})`), h('ul', {}, ...xs.slice(0, 400).map((x) => h('li', {}, x))), xs.length > 400 ? h('p', { class: 'hint' }, `Y ${fmtN.format(xs.length - 400)} más.`) : null) : null);
  // Un médico, una línea: sus avisos juntos, en vez de una línea por cada medicamento.
  const avisosAgrupados = (xs) => {
    if (!xs?.length) return null;
    const grupos = new Map(); const sueltos = [];
    for (const a of xs) {
      const m = /^(.+?)(?: \((anual|mensual|rango)\))?: (.+)$/.exec(a);
      if (!m || m[1].startsWith('Pago')) { sueltos.push(a); continue; }
      const k = m[1].trim(); if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(`${m[2] ? `${m[2][0].toUpperCase()}${m[2].slice(1)}: ` : ''}${m[3]}`);
    }
    const items = [...[...grupos].map(([n, notas]) => h('li', {}, h('strong', {}, n), notas.length === 1 ? `: ${notas[0]}` : h('ul', {}, ...notas.map((x) => h('li', {}, x))))), ...sueltos.map((x) => h('li', {}, x))];
    return h('details', { class: 'ap-det' }, h('summary', {}, `Avisos (${fmtN.format(grupos.size + sueltos.length)} médico(s) o pago(s))`), h('ul', {}, ...items));
  };
  let usarCfg = null;
  const nombreCat = (m) => (m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre);
  const COMO = { exacto: 'mismo nombre', repetido: 'el más completo de los repetidos', parecido: 'nombre parecido', manual: 'elegido por ti' };
  const seccionMedicamentos = (v, catalogo) => {
    const sel = (x, actual) => {
      const s = h('select', { 'aria-label': `Medicamento del catálogo para ${x.viejo ?? x.nombre}` }, h('option', { value: '' }, 'No está en el catálogo'),
        ...(x.opciones?.length ? [h('optgroup', { label: 'Los más parecidos' }, ...x.opciones.map((o) => h('option', { value: o.id }, o.nombre)))] : []),
        h('optgroup', { label: 'Todo el catálogo' }, ...catalogo.map((m) => h('option', { value: m.id }, nombreCat(m)))));
      s.value = actual ?? ''; s.addEventListener('change', () => { mapeo[x.clave] = s.value; aplicar.hidden = false; }); return s;
    };
    const aplicar = h('button', { class: 'btn-sec', type: 'button', hidden: true, onclick: () => previsualizar() }, 'Aplicar cambios y revisar otra vez');
    const sin = v.medicamentosSinEmparejar;
    return h('section', { class: 'tarjeta ap-meds-imp' },
      h('h3', { class: 'rev-sub' }, 'Medicamentos del portal anterior'),
      h('p', { class: 'hint' }, `Se toma el producto de tu catálogo, que está más completo. ${fmtN.format(v.emparejados.length)} emparejado(s)${sin.length ? `, ${fmtN.format(sin.length)} por elegir` : ''}. Revisa y corrige lo que haga falta.`),
      sin.length ? h('div', { class: 'aviso' }, h('strong', {}, `Elige el producto del catálogo para estos ${fmtN.format(sin.length)}: `), 'si no eliges ninguno, su historial entra con el nombre viejo y no queda asignado al médico.') : null,
      sin.length ? h('ul', { class: 'ap-emp' }, sin.map((x) => h('li', {}, h('span', { class: 'ap-emp-viejo' }, x.nombre), sel(x)))) : null,
      v.emparejados.length ? h('details', { class: 'ap-det' }, h('summary', {}, `Emparejados (${fmtN.format(v.emparejados.length)})`),
        h('ul', { class: 'ap-emp' }, v.emparejados.map((x) => h('li', {}, h('span', { class: 'ap-emp-viejo' }, x.viejo, h('small', { class: 'hint', style: 'display:block' }, COMO[x.como] ?? '')), sel(x, x.medicamentoId))))) : null,
      h('div', { class: 'acciones' }, aplicar));
  };
  let usarCfgR = null;
  const seccionConfigRango = (v) => {
    usarCfgR = null;
    if (v.hayConfigRango || !v.configRango) return null;
    usarCfgR = h('input', { type: 'checkbox', id: 'ap-usar-cfg-r', checked: true });
    return h('section', { class: 'tarjeta' }, h('h3', { class: 'rev-sub' }, 'Tabla de rangos del portal anterior (aporte por rango)'),
      h('ul', { class: 'ap-cfg-vieja' }, v.configRango.tabla.map((r) => h('li', {}, h('strong', {}, `${fmtN.format(r.min)}${r.max == null ? ' o más' : ` a ${fmtN.format(r.max)}`} recetas`), `: ${RD(r.monto)} al mes`))),
      h('p', { class: 'hint' }, `ISR ${fmtN.format(v.configRango.isrPct)} %. Se paga la 4.ª semana del mes siguiente (del 22 al 28), si cumplió la meta de recetas.`),
      h('label', { class: 'check' }, usarCfgR, h('span', {}, 'Guardarla como versión 1 de la configuración del aporte por rango')));
  };
  const seccionConfig = (v) => {
    usarCfg = null;
    if (v.hayConfigAnual) return h('p', { class: 'hint' }, 'El aporte anual ya tiene configuración en el portal nuevo; se mantiene la tuya.');
    if (!v.configAnual) return h('div', { class: 'aviso' }, 'El archivo no trae la configuración del aporte anual. Ponla en la pestaña Configuración antes de cerrar meses nuevos.');
    usarCfg = h('input', { type: 'checkbox', id: 'ap-usar-cfg', checked: true });
    const c = v.configAnual;
    return h('section', { class: 'tarjeta' }, h('h3', { class: 'rev-sub' }, 'Configuración del aporte anual del portal anterior'),
      h('ul', { class: 'ap-cfg-vieja' }, c.categorias.map((x) => h('li', {}, h('strong', {}, x.etiqueta), ` ${x.monto ? RD(x.monto) : 'RD$ 0 (apoyo, no suma)'} ${x.modo === 'rangos' ? `por ${x.rangos} rangos` : 'fijo'}, ${fmtN.format(x.mesesMinimos)} mes(es) mínimo(s)`))),
      h('p', { class: 'hint' }, `Meta del ciclo: ${fmtN.format(c.metaMeses)} meses. El % de prescripción de cada mes se calcula solo al cerrar el mes: cajas recetadas entre las cajas requeridas de su categoría (si no pones cajas requeridas, cualquier receta cuenta como 100 %). En los meses importados se guarda el % que traía el portal anterior.`),
      h('label', { class: 'check' }, usarCfg, h('span', {}, 'Guardarla como versión 1 de la configuración anual (luego la puedes ajustar)')));
  };
  const pintar = async (v) => {
    const r = v.resumen; const catalogo = (await medicamentos()).filter((m) => m.activo !== false);
    const radios = v.sinPago.cantidad ? h('fieldset', { class: 'ap-decision' },
      h('legend', {}, `Lo pagable del historial sin pago registrado: ${fmtN.format(v.sinPago.cantidad)} mes(es) o ciclo(s), ${RD(v.sinPago.monto)}`),
      h('p', { class: 'hint' }, 'El portal anterior no tiene el pago de estos períodos. Tú sabes si se pagaron por fuera.'),
      ...[['pagado', 'Ya se pagaron', 'Se registran como pagados en el portal anterior, sin comprobante. No aparecerán por pagar.'], ['pendiente', 'Siguen por pagar o lo decido después', 'Quedan en "Listo para pagar". Cuando tengas los pagos, vuelve a importar el mismo archivo eligiendo "Ya se pagaron" o regístralos uno a uno.']].map(([val, t, d]) =>
        h('label', { class: 'ap-opcion' }, h('input', { type: 'radio', name: 'ap-sinpago', value: val }), h('span', {}, h('strong', {}, t), h('small', { class: 'hint', style: 'display:block' }, d))))) : null;
    const err = h('div', { role: 'alert' });
    const boton = h('button', { class: 'btn', type: 'button' }, 'Importar historial');
    boton.addEventListener('click', async () => {
      const sinPago = v.sinPago.cantidad ? document.querySelector('[name=ap-sinpago]:checked')?.value : 'pendiente';
      err.replaceChildren(); if (!sinPago) { err.append(h('div', { class: 'aviso error' }, 'Elige si lo pagable sin pago ya se pagó o sigue por pagar.')); return; }
      if (!(await confirmar('Importar historial del portal anterior', `Se agregan ${fmtN.format(r.medicos)} médico(s) (${fmtN.format(r.nuevos)} nuevos), ${fmtN.format(r.meses)} mes(es) cerrados y ${fmtN.format(r.pagos)} pago(s). Lo que ya existe no se duplica ni se cambia. Los meses importados quedan como históricos y no se recalculan.`, { okTexto: 'Importar' }))) return;
      boton.disabled = true; boton.textContent = 'Importando…';
      try {
        const a = (await api('POST', '/api/aportes/importar', { fuente, mapeo, aplicar: true, sinPago, usarConfigAnual: Boolean(usarCfg?.checked), usarConfigRango: Boolean(usarCfgR?.checked) })).aplicado;
        res.replaceChildren(h('div', { class: 'aviso ok', role: 'status' }, `Listo.${a.configAnual ? ' Configuración anual del portal anterior guardada como versión 1.' : ''}${a.configRango ? ' Tabla de rangos guardada como versión 1 del aporte por rango.' : ''} ${fmtN.format(a.medicosCreados)} médico(s) nuevo(s), ${fmtN.format(a.participacionesCreadas)} participación(es), ${fmtN.format(a.meses)} mes(es) y ${fmtN.format(a.pagos)} pago(s) importados${a.marcadosPagados ? ` (${fmtN.format(a.marcadosPagados)} marcados como pagados en el portal anterior)` : ''}.${a.mesesYaEstaban ? ` ${fmtN.format(a.mesesYaEstaban)} mes(es) ya estaban y no se tocaron.` : ''}${a.mesesAntesDeInicio ? ` ${fmtN.format(a.mesesAntesDeInicio)} mes(es) no se importaron porque son anteriores al inicio que ya tenía el médico en el portal nuevo; si debe empezar antes, corrige su fecha de inicio y vuelve a importar.` : ''}`),
          h('p', {}, h('a', { href: '#aportes?tipo=anual&sec=medicos' }, 'Ver los aportes importados')));
      } catch (e) { boton.disabled = false; boton.textContent = 'Importar historial'; err.append(h('div', { class: 'aviso error' }, e.message)); }
    });
    res.replaceChildren(...[
      h('dl', { class: 'rejilla kpi-cifras ap-cifras' },
        kpi('Médicos', fmtN.format(r.medicos), `${fmtN.format(r.nuevos)} nuevo(s), ${fmtN.format(r.existentes)} ya en el portal`),
        kpi('Aportes', fmtN.format(r.aportes.anual + r.aportes.mensual + r.aportes.rango), `Anual ${fmtN.format(r.aportes.anual)}, mensual ${fmtN.format(r.aportes.mensual)}, rango ${fmtN.format(r.aportes.rango)}`),
        kpi('Meses cerrados', fmtN.format(r.meses), `${RD(r.generado)} generado`),
        kpi('Pagos registrados', fmtN.format(r.pagos), RD(r.pagado))),
      seccionMedicamentos(v, catalogo),
      seccionConfig(v),
      seccionConfigRango(v),
      lista('Médicos que se crean', v.nuevos),
      (v.unidos ?? []).length ? h('details', { class: 'ap-det', open: true }, h('summary', {}, `Médicos repetidos que se unen en uno (${fmtN.format(v.unidos.length)})`),
        h('p', { class: 'hint' }, 'Mismo médico escrito de otra forma (otro orden, con título o sin un apellido). Se importa una sola vez, en el nombre de la derecha. Si alguno no es la misma persona, avísanos antes de importar.'),
        h('ul', {}, ...v.unidos.map((u) => h('li', {}, `${u.nombre} → ${u.con}`, h('small', { class: 'hint' }, ` (${u.donde})`))))) : null,
      avisosAgrupados(v.avisos),
      radios, err, h('div', { class: 'acciones' }, boton),
    ].filter(Boolean));
  };
  caja.append(
    h('ol', { class: 'ap-pasos' },
      h('li', {}, 'Entra a ', h('a', { href: 'https://kpi.fersuaz.net', target: '_blank', rel: 'noopener' }, 'kpi.fersuaz.net'), ' como administrador.'),
      h('li', {}, 'En esa misma pestaña abre ', h('a', { href: 'https://kpi.fersuaz.net/api.php?action=state_get', target: '_blank', rel: 'noopener' }, 'kpi.fersuaz.net/api.php?action=state_get'), ' y guarda la página en tu computadora (Ctrl+S o Archivo, Guardar como).'),
      h('li', {}, 'Para los médicos de mensual y de rango que el portal anterior guarda aparte: abre ', h('a', { href: 'https://kpi.fersuaz.net/assets/fz_core_runtime.js', target: '_blank', rel: 'noopener' }, 'kpi.fersuaz.net/assets/fz_core_runtime.js'), ' y guárdalo también (Ctrl+S). Sin este archivo, faltan médicos de mensual.'),
      h('li', {}, 'Elige los archivos aquí. Primero verás qué se va a importar; nada se guarda hasta que confirmes.')),
    h('p', { class: 'hint' }, 'Del archivo solo salen de tu computadora los médicos, sus aportes y los pagos. Usuarios y claves del portal anterior se quedan fuera. El portal anterior no se modifica.'),
    h('div', { class: 'field' }, h('label', { for: 'ap-archivo' }, 'Archivo del portal anterior (.json)'), inp),
    h('div', { class: 'field' }, h('label', { for: 'ap-base' }, 'Listas base del portal anterior (fz_core_runtime.js)', h('span', { class: 'hint' }, ' (recomendado)')), inpBase, notaBase), res);
  return caja;
}

/**
 * Médicos que se registraron en el portal y no están en ningún aporte: se unen con su ficha del Excel (si ya
 * existía, para no duplicar) o se asignan a un aporte.
 */
function seccionPorAsignar(items, recargar, quitados = []) {
  const gestiona = puedeGestionAportes();
  const sub = (x) => (x ? h('small', { class: 'hint', style: 'display:block' }, x) : null);
  const NOM = { anual: 'Anual', mensual: 'Mensual', rango: 'Por rango' };
  const unir = async (m, ex) => {
    if (!(await confirmar(`Unir a ${m.nombre}`, `Su cuenta del portal queda en la ficha "${ex.nombre}"${ex.aportes.length ? ` (${ex.aportes.map((t) => NOM[t].toLowerCase()).join(', ')})` : ''}, con su historial de aportes, recetas y cuenta de banco. La ficha que creó al registrarse queda inactiva; no se borra y queda en la auditoría.`, { okTexto: 'Unir' }))) return;
    try { await api('POST', `/api/aportes/por-asignar/${m.id}/vincular`, { existenteId: ex.id }); cache.catMed = null; aviso(`Listo. ${m.nombre} quedó unido a su ficha.`, 'ok'); recargar(); } catch (e) { aviso(e.fields ? Object.values(e.fields).join(' ') : e.message, 'error'); }
  };
  const noEs = async (m, x) => {
    try {
      const r = await api('POST', `/api/aportes/por-asignar/${m.id}/no-es-el-mismo`, { otroId: x.id });
      aviso(r.enlazado ? `Listo. ${x.nombre} ya no se sugiere, y ${m.nombre} entró al ${APORTE_NOMBRE[r.enlazado.tipo].toLowerCase()} que eligió.` : `Listo. ${x.nombre} ya no se sugiere para ${m.nombre}.`, 'ok'); recargar();
    } catch (e) { aviso(e.message, 'error'); }
  };
  const quitar = async (m) => {
    const motivo = await confirmar(`Quitar a ${m.nombre} de Por asignar`, 'Sale de esta lista. No se borra su cuenta ni su ficha, y se puede devolver desde "Quitados".', { okTexto: 'Quitar', pedirMotivo: true, etiquetaMotivo: '¿Por qué se quita? (por ejemplo: registro de prueba)' });
    if (motivo == null) return;
    try { await api('POST', `/api/aportes/por-asignar/${m.id}/quitar`, { motivo: typeof motivo === 'string' ? motivo : '' }); aviso(`Listo. ${m.nombre} salió de Por asignar.`, 'ok'); recargar(); } catch (e) { aviso(e.fields ? Object.values(e.fields).join(' ') : e.message, 'error'); }
  };
  const crearFicha = async (m) => {
    try { await api('POST', `/api/aportes/por-asignar/cuenta/${m.usuarioId}/ficha`); cache.catMed = null; aviso(`Listo. ${m.nombre} ya tiene su ficha: ahora puedes unirla o asignarle el aporte.`, 'ok'); recargar(); } catch (e) { aviso(e.message, 'error'); }
  };
  const asignar = async (m) => {
    const t = m.elegido ?? 'anual';
    if (await editarParticipacion(t, null, m.id)) { aviso(`Listo. ${m.nombre} quedó en el ${APORTE_NOMBRE[t].toLowerCase()}.`, 'ok'); irA('aportes', { tipo: t }); }
  };
  return [
    h('p', { class: 'hint' }, 'Médicos que crearon su cuenta en el portal y todavía no están en ningún aporte. Si ya estaba en los aportes (por ejemplo, del Excel), únelo con su ficha para no duplicarlo. Si es nuevo, asígnale el aporte.'),
    tabla([
      { t: 'Médico registrado', v: (m) => [m.nombre, sub([m.especialidad, m.lugar].filter(Boolean).join(' · ')), m.lugares.length ? sub(m.lugares.join(', ')) : null, m.cuentaPorAprobar ? h('span', { class: 'chip pendiente' }, 'Cuenta por aprobar') : null] },
      { t: 'Aporte que eligió', v: (m) => [m.elegido ? h('span', { class: 'chip' }, NOM[m.elegido]) : 'Sin elegir', m.solicitud ? sub(`Pidió cambiar a ${NOM[m.solicitud.tipo].toLowerCase()}`) : null] },
      { t: '¿Ya estaba registrado?', v: (m) => (m.parecidos.length ? h('ul', { class: 'pa-parecidos' }, ...m.parecidos.map((x) => h('li', {},
        h('div', {}, h('strong', {}, x.nombre), sub([x.especialidad, x.lugar, x.aportes.length ? `Aporte ${x.aportes.map((t) => NOM[t].toLowerCase()).join(', ')}` : 'Sin aporte', x.conCuenta ? 'Ya tiene cuenta' : null].filter(Boolean).join(' · '))),
        gestiona && !m.sinFicha ? h('span', { class: 'acciones', style: 'margin:.35rem 0 0;gap:.4rem' },
          !x.conCuenta ? h('button', { class: 'btn-sec btn-peq', type: 'button', 'aria-label': `Unir a ${m.nombre} con la ficha ${x.nombre}`, onclick: () => unir(m, x) }, 'Es el mismo') : null,
          h('button', { class: 'btn-sec btn-peq', type: 'button', 'aria-label': `${x.nombre} no es ${m.nombre}`, onclick: () => noEs(m, x) }, 'No es el mismo')) : null))) : h('span', { class: 'hint' }, 'No encontramos una ficha parecida.')) },
      { t: '', clase: 'td-acciones', v: (m) => (!gestiona ? null : m.sinFicha
        ? h('span', { class: 'acciones', style: 'margin:0;justify-content:flex-end;flex-wrap:wrap' }, h('span', { class: 'chip pendiente' }, 'Cuenta sin ficha'), h('button', { class: 'btn btn-peq', type: 'button', onclick: () => crearFicha(m) }, 'Crear su ficha'))
        : h('span', { class: 'acciones', style: 'margin:0;justify-content:flex-end;flex-wrap:wrap' },
          h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { const ex = await elegirFichaExistente(m); if (ex) await unir(m, ex); } }, 'Unir con otra ficha…'),
          h('button', { class: 'btn btn-peq', type: 'button', onclick: () => asignar(m) }, m.elegido ? `Asignar ${NOM[m.elegido].toLowerCase()}` : 'Asignar aporte'),
          h('button', { class: 'btn-enlace', type: 'button', style: 'color:var(--alerta)', onclick: () => quitar(m) }, 'Quitar de esta lista'))) },
    ], items, ['No hay médicos por asignar', 'Todos los médicos registrados en el portal ya están en un aporte.'], { exportar: { nombre: 'medicos-por-asignar', titulo: 'Médicos por asignar' } }),
    quitados.length ? h('details', { class: 'tarjeta', style: 'margin-top:1rem' }, h('summary', { style: 'cursor:pointer;font-weight:600;color:var(--marino)' }, `Quitados de esta lista (${fmtN.format(quitados.length)})`),
      h('ul', { style: 'list-style:none;padding:0;margin:.75rem 0 0;display:grid;gap:.5rem' }, ...quitados.map((q) => h('li', { style: 'display:flex;justify-content:space-between;gap:1rem;align-items:center;flex-wrap:wrap' },
        h('span', {}, h('strong', {}, q.nombre), sub([q.motivo, q.fecha ? fecha(q.fecha) : null].filter(Boolean).join(' · '))),
        gestiona ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { try { await api('POST', `/api/aportes/por-asignar/${q.id}/devolver`); aviso(`${q.nombre} volvió a Por asignar.`, 'ok'); recargar(); } catch (e) { aviso(e.message, 'error'); } } }, 'Devolver') : null)))) : null,
  ];
}
/** Busca a mano la ficha existente (por ejemplo, la importada del Excel) con la que se une un médico registrado. */
async function elegirFichaExistente(m) {
  const [cat, lista] = await Promise.all([catalogoMedicos(), api('GET', '/api/aportes').catch(() => ({ items: [] }))]);
  const conAporte = new Map();
  for (const p of lista.items ?? []) if (p.estadoManual !== 'cerrado') conAporte.set(p.medicoId, [...(conAporte.get(p.medicoId) ?? []), APORTE_NOMBRE[p.tipo].toLowerCase()]);
  const fichas = cat.items.filter((x) => x.id !== m.id && !x.usuarioId);
  // Búsqueda sin tildes y en cualquier orden: "taveras juan" encuentra "Juan José Taveras Sosa".
  const sinT = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const util = (v) => v && v !== 'Por confirmar';
  const valores = (k, base = fichas) => [...new Set(base.map((x) => x[k]).filter(util))].sort((a, b) => a.localeCompare(b, 'es'));
  const opc = (el, xs, todos) => { const v = el.value; el.replaceChildren(h('option', { value: '' }, todos), ...xs.map((x) => h('option', { value: x, selected: x === v }, x))); };
  const q = h('input', { id: 'pa-q', type: 'search', autocomplete: 'off', placeholder: 'Nombre o apellido', value: String(m.nombre ?? '').split(' ').filter((w) => w.length > 2).slice(-2).join(' ') });
  const prov = h('select', { id: 'pa-prov' }); const mun = h('select', { id: 'pa-mun' }); const esp = h('select', { id: 'pa-esp' });
  opc(prov, valores('provincia'), 'Todas las provincias'); opc(mun, valores('municipio'), 'Todos los municipios'); opc(esp, valores('especialidad'), 'Todas las especialidades');
  const res = h('div', { role: 'radiogroup', 'aria-label': 'Fichas encontradas', style: 'display:grid;gap:.4rem;max-height:46vh;overflow:auto;padding:.15rem' });
  const cuenta = h('p', { class: 'hint', 'aria-live': 'polite', style: 'margin:0' });
  let elegido = null;
  const pintar = () => {
    const ts = sinT(q.value).split(/\s+/).filter(Boolean);
    opc(mun, valores('municipio', prov.value ? fichas.filter((x) => x.provincia === prov.value) : fichas), 'Todos los municipios');
    const xs = fichas.filter((x) => (!prov.value || x.provincia === prov.value) && (!mun.value || x.municipio === mun.value) && (!esp.value || x.especialidad === esp.value) && ts.every((t) => sinT(x.nombre).includes(t)))
      .sort((a, b) => (conAporte.has(b.id) - conAporte.has(a.id)) || a.nombre.localeCompare(b.nombre, 'es'));
    cuenta.textContent = xs.length ? `${fmtN.format(xs.length)} ficha(s)${xs.length > 60 ? '. Se muestran las primeras 60: escribe más para afinar.' : '.'}` : 'No hay fichas con esos filtros.';
    if (elegido && !xs.some((x) => x.id === elegido)) elegido = null;
    res.replaceChildren(...xs.slice(0, 60).map((x) => h('label', { class: 'opcion-tarjeta', style: 'margin:0' },
      h('input', { type: 'radio', name: 'pa-ficha', value: x.id, checked: x.id === elegido, onchange: () => { elegido = x.id; } }),
      h('span', {}, h('strong', {}, x.nombre), h('small', {}, [util(x.especialidad) ? x.especialidad : null, [x.municipio, x.provincia].filter(util).join(', ') || null, x.centro, conAporte.has(x.id) ? `Aporte ${conAporte.get(x.id).join(', ')}` : 'Sin aporte'].filter(Boolean).join(' · '))))));
  };
  for (const el of [prov, mun, esp]) el.addEventListener('change', pintar);
  q.addEventListener('input', pintar);
  const err = h('div', { role: 'alert' });
  const f = (id, et, el) => h('div', { class: 'field', style: 'margin:0' }, h('label', { for: id }, et), el);
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `¿Con qué ficha se une ${m.nombre}?`;
  $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, 'Busca la ficha que ya estaba cargada (por ejemplo, la del Excel). Al unirla, el médico sigue entrando con su mismo usuario, correo y contraseña. Solo salen fichas sin cuenta en el portal; las que ya tienen aporte salen primero.'),
    f('pa-q', 'Nombre o apellido', q), h('div', { class: 'form-fila' }, f('pa-prov', 'Provincia', prov), f('pa-mun', 'Municipio', mun), f('pa-esp', 'Especialidad', esp)), cuenta, res, err);
  pintar();
  $('#dialogo-ok').textContent = 'Unir con esta ficha';
  for (;;) {
    d.showModal(); q.focus();
    const ok = await new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'ok'), { once: true }));
    if (!ok) return null;
    if (!elegido) { err.replaceChildren(h('div', { class: 'aviso error' }, 'Elige la ficha en la lista.')); continue; }
    const x = fichas.find((o) => o.id === elegido);
    return { id: x.id, nombre: x.nombre, aportes: (lista.items ?? []).filter((p) => p.medicoId === x.id && p.estadoManual !== 'cerrado').map((p) => p.tipo) };
  }
}
V.aportes = async () => {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const tipo = APORTE_TIPOS.some(([t]) => t === q.tipo) ? q.tipo : 'anual';
  const mes = q.mes || mesAnterior();
  const [lista, cfg, meds, pend] = await Promise.all([api('GET', `/api/aportes?tipo=${tipo}`), api('GET', `/api/aportes/config/${tipo}`), medicamentos(), api('GET', '/api/aportes/por-asignar').catch(() => ({ items: [] }))]);
  const recargar = () => router();
  const ps = lista.items;
  const porAsignar = pend.items ?? [];
  // Desde el aviso "Completa el aporte del médico": abre el formulario con el médico ya elegido (una sola vez).
  if (q.agregar && puedeGestionAportes()) {
    const ya = ps.find((p) => p.medicoId === q.agregar);
    history.replaceState(null, '', `#aportes?tipo=${tipo}`);
    if (!ya) setTimeout(async () => { if (await editarParticipacion(tipo, null, q.agregar)) recargar(); }, 0);
    else setTimeout(() => aviso(`${ya.medico} ya tiene el ${APORTE_NOMBRE[tipo].toLowerCase()}.`), 0);
  }
  const suma = (k) => ps.reduce((s, p) => s + (p.totales[k] || 0), 0);
  const listos = ps.flatMap((p) => p.porPagar.filter((x) => x.listo).map((x) => ({ p, x })));
  const cifras = h('dl', { class: 'rejilla kpi-cifras ap-cifras' },
    kpi('Médicos', fmtN.format(ps.length), `${fmtN.format(ps.filter((p) => p.estadoManual).length)} suspendido(s) o cerrado(s)`),
    kpi('Listo para pagar', RD(listos.reduce((s, { x }) => s + x.monto, 0)), `${fmtN.format(listos.length)} período(s)`, { destacada: true }),
    kpi('Pendiente o diferido', RD(suma('pendiente')), `De ${RD(suma('generado'))} generado`),
    kpi('Pagado', RD(suma('pagado')), 'Total histórico'));
  const sub = (x) => (x ? h('small', { class: 'hint', style: 'display:block' }, x) : null);
  const tablaMedicos = tabla([
    { t: 'Médico', v: (p) => [h('a', { href: `#aporte?id=${p.id}` }, p.medico), sub(p.especialidad)] },
    { t: 'Estado', v: (p) => chipAporte(p.estado) },
    { t: tipo === 'anual' ? 'Ciclo' : tipo === 'mensual' ? 'Monto mensual' : 'Último mes', v: (p) => (tipo === 'anual' ? (p.cicloActual ? cicloVisual(p.cicloActual) : 'Sin meses cerrados')
      : tipo === 'mensual' ? [RD(p.montoMensual), sub(`Proyección anual ${RD(p.proyeccionAnual)}`)] : p.ultimoMes ?? 'Sin meses cerrados') },
    { t: 'Generado', num: true, v: (p) => RD(p.totales.generado) },
    { t: 'Pendiente', num: true, v: (p) => (p.totales.pendiente ? RD(p.totales.pendiente) : '') },
    { t: 'Por pagar', num: true, v: (p) => [p.totales.porPagar ? RD(p.totales.porPagar) : '', ...p.porPagar.filter((x) => !x.listo).slice(0, 1).map((x) => sub(`4.ª semana: desde el ${fecha(x.desde)}`))] },
    { t: '', clase: 'td-acciones', v: (p) => h('span', { class: 'acciones', style: 'margin:0;justify-content:flex-end' },
      ...(puedePagarAportes() ? p.porPagar.filter((x) => x.listo).slice(0, 1).map((x) => h('button', { class: 'btn btn-peq', type: 'button', 'aria-label': `Pagar ${x.titulo} a ${p.medico}`, onclick: async () => { if (await pagarAporte(p, x)) recargar(); } }, p.porPagar.filter((y) => y.listo).length > 1 ? `Pagar ${x.titulo}` : 'Pagar')) : []),
      h('a', { class: 'btn-sec btn-peq', href: `#aporte?id=${p.id}`, 'aria-label': `Ver el aporte de ${p.medico}` }, puedeGestionAportes() ? 'Ver o editar' : 'Ver')) },
  ], ps, [`Ningún médico en el ${APORTE_NOMBRE[tipo].toLowerCase()}`, cfg.vigente ? 'Agrega el primero con "Agregar médico".' : 'Empieza por la pestaña Configuración.'], { exportar: { nombre: `aportes-${tipo}`, titulo: APORTE_NOMBRE[tipo] } });
  // Cerrar mes: vista previa y cierre
  const cierre = h('div', { class: 'ap-cierre' });
  const mesIn = h('input', { type: 'month', id: 'ap-mes', value: mes, max: mesAnterior() });
  mesIn.addEventListener('change', () => irA('aportes', { ...q, tipo, mes: mesIn.value, sec: 'cerrar' }));
  if (cfg.vigente) {
    try {
      const v = await api('POST', `/api/aportes/${tipo}/previsualizar`, { mes });
      const faltanAntes = v.items.reduce((s, x) => s + x.pendientesAntes, 0);
      const abiertos = v.items.filter((x) => !x.cerrado);
      cierre.append(...[
        h('p', { class: 'hint' }, `Configuración versión ${v.config.version}. Se calcula con las recetas aprobadas de cada médico en ${nombreMesLargo(mes)}.${faltanAntes ? ` También se cierran ${fmtN.format(faltanAntes)} mes(es) anteriores que faltaban, en orden.` : ''}`),
        tabla([
          { t: 'Médico', v: (x) => x.medico }, { t: 'Estado', v: (x) => (x.cerrado ? h('span', { class: 'chip ok' }, 'Cerrado') : h('span', { class: 'chip pendiente' }, 'Por cerrar')) },
          { t: tipo === 'rango' ? 'Recetas válidas' : 'Logro', v: (x) => (tipo === 'rango' ? textoRango(x.resultado) : x.logrado ? 'Logrado' : 'Sin logro') },
          ...(tipo === 'anual' ? [{ t: '% de prescripción', v: (x) => (x.resultado.meds ?? []).filter((m) => m.pct > 0).map((m) => `${m.categoria}: ${fmtN.format(m.pct)} %`).join(', ') || 'Sin actividad' }, { t: 'Ciclo', v: (x) => (x.ciclo ? `Ciclo ${x.ciclo}` : '') }]
            : [{ t: 'Generado', num: true, v: (x) => RD(x.generado) }, { t: 'Pagable', num: true, v: (x) => RD(x.pagable) }]),
          ...(tipo === 'mensual' ? [{ t: 'Diferido', num: true, v: (x) => (x.diferido ? RD(x.diferido) : '') }] : []),
        ], v.items, ['Nadie para evaluar en ese mes', 'Revisa que los médicos tengan fecha de aceptación e inicio.']),
        puedeGestionAportes() && v.puedeCerrar && abiertos.length ? h('div', { class: 'field' }, h('label', { for: 'ap-mensaje' }, 'Mensaje del departamento comercial para los médicos', h('span', { class: 'hint' }, ' (opcional; va en el aviso del mes junto con sus sugerencias)')), h('textarea', { id: 'ap-mensaje', rows: 3, maxlength: 800 })) : null,
        puedeGestionAportes() && v.puedeCerrar && abiertos.length ? h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
          const mensaje = document.getElementById('ap-mensaje')?.value ?? '';
          if (!(await confirmar(`Cerrar ${nombreMesLargo(mes)}: ${APORTE_NOMBRE[tipo].toLowerCase()}`, `Se guardan los montos de ${fmtN.format(abiertos.length)} médico(s) con la versión ${v.config.version} de la configuración. Un mes cerrado no se vuelve a calcular. Cada médico con cuenta en el portal recibe su resultado y sugerencias en la campana y por correo.`, { okTexto: 'Cerrar mes' }))) return;
          try { const r = (await api('POST', `/api/aportes/${tipo}/cerrar`, { mes, mensaje })).item; aviso(`Listo: ${fmtN.format(r.mesesCerrados)} mes(es) cerrado(s); ${fmtN.format(r.avisados ?? 0)} médico(s) avisado(s).`, 'ok'); recargar(); } catch (e) { aviso(e.message, 'error'); }
        } }, `Cerrar ${nombreMesLargo(mes)}`)) : null,
      ].filter(Boolean));
    } catch (e) { cierre.append(h('div', { class: 'aviso error' }, e.message)); }
  } else cierre.append(h('div', { class: 'aviso' }, 'Primero configura esta modalidad.'));
  return vistaS('aportes', ['medicos', 'asignar', 'cerrar', 'config', 'corte', 'importar'], 'Aportes a médicos', 'Tres modalidades independientes: anual (por metas y categorías), mensual (monto fijo) y rango (monto según cuántas recetas tuvo en el mes). Todo se calcula en el servidor con las recetas aprobadas; los meses cerrados y los pagos quedan en el historial.',
    h('div', { class: 'kpi-ver', style: 'margin-top:0' }, h('span', { class: 'kpi-etq' }, 'Modalidad'), segmentos('Modalidad de aporte', APORTE_TIPOS, tipo, (t) => irA('aportes', { tipo: t, sec: q.sec || 'medicos' }))),
    cifras,
    S('medicos', 'Médicos',
      porAsignar.length ? h('div', { class: 'aviso' }, `${fmtN.format(porAsignar.length)} médico(s) registrado(s) en el portal todavía no están en ningún aporte. `, h('a', { href: `#aportes?tipo=${tipo}&sec=asignar` }, 'Ver por asignar')) : null,
      puedeGestionAportes() ? h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'button', onclick: async () => { if (await editarParticipacion(tipo)) recargar(); } }, 'Agregar médico')) : null, tablaMedicos),
    S('asignar', `Por asignar (${fmtN.format(porAsignar.length)})`, seccionPorAsignar(porAsignar, recargar, pend.quitados ?? [])),
    S('cerrar', 'Cerrar mes', h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'ap-mes' }, 'Mes'), mesIn)), cierre),
    S('config', 'Configuración', ...formConfigAporte(tipo, cfg, meds, recargar)),
    ['administrador', 'gerencia'].includes(yo.role) ? S('corte', 'Empezar desde cero', seccionCorteAportes(recargar)) : null,
    yo.role === 'administrador' ? S('importar', 'Importar historial', seccionImportarAportes()) : null);
};

/** Detalle de un médico en una modalidad: fechas, ciclos, meses cerrados, por pagar y pagos. */
/** Copiar al portapapeles con aviso visible; si el navegador no deja, selecciona el texto para copiarlo a mano. */
function botonCopiar(valor, etiqueta) {
  const b = h('button', { type: 'button', class: 'btn-sec btn-peq ap-copiar', 'aria-label': `Copiar ${etiqueta}` }, 'Copiar');
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(String(valor)); b.textContent = 'Copiado'; setTimeout(() => { b.textContent = 'Copiar'; }, 1800); }
    catch { aviso(`Copia a mano: ${valor}`, 'info'); }
  });
  return b;
}
const opcionesBanco = () => (cache.bancosMed ??= api('GET', '/api/aportes/bancos'));
const cuentaMedico = (medicoId) => api('GET', `/api/aportes/medicos/${medicoId}/banco`).catch(() => ({ cuenta: null }));

/** Registrar o cambiar la cuenta de banco del médico (finanzas, gerencia, administración o el propio médico). */
async function editarBancoMedico(medicoId, nombre) {
  const [{ bancos, tipos }, actual] = await Promise.all([opcionesBanco(), cuentaMedico(medicoId)]);
  const c = actual.cuenta;
  const sel = (id, opts, v, etq) => { const s = h('select', { id }, h('option', { value: '' }, etq), ...opts.map((o) => h('option', { value: o.value }, o.label))); s.value = v ?? ''; return s; };
  const banco = sel('bm-banco', bancos, c?.banco, 'Elige el banco'); const tipo = sel('bm-tipo', tipos, c?.tipo, 'Ahorro o corriente');
  const numero = h('input', { id: 'bm-numero', inputmode: 'numeric', autocomplete: 'off', value: c?.completo ? c.numero : '', placeholder: c && !c.completo ? c.numero : 'Solo dígitos' });
  const titular = h('input', { id: 'bm-titular', value: c?.titular ?? actual.titularSugerido ?? nombre ?? '' });
  const correo = h('input', { id: 'bm-correo', type: 'email', value: c?.correo || actual.correoSugerido || '' });
  const ced = h('input', { id: 'bm-ced', inputmode: 'numeric', autocomplete: 'off', value: c?.completo ? c.identificacion ?? '' : '', placeholder: c?.identificacion && !c.completo ? c.identificacion : '001-1234567-8' });
  const err = h('div', { role: 'alert' });
  const f = (id, etq, el, ayuda) => h('div', { class: 'field' }, h('label', { for: id }, etq, ayuda ? h('span', { class: 'hint' }, ` ${ayuda}`) : null), el);
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Cuenta de banco de ${nombre}`;
  $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, 'Es la cuenta donde se le transfieren sus aportes. El número completo solo lo ven el médico, finanzas, la gerencia y la administración.'),
    h('div', { class: 'ap-fechas' }, f('bm-banco', 'Banco', banco), f('bm-tipo', 'Tipo de cuenta', tipo)), f('bm-numero', 'Número de cuenta', numero), h('div', { class: 'ap-fechas' }, f('bm-titular', 'Titular', titular), f('bm-ced', 'Cédula del titular', ced, '(o pasaporte)')),
    f('bm-correo', 'Correo para el aviso de pago', correo, '(opcional; si el médico no tiene cuenta en el portal, el aviso le llega aquí)'), err);
  $('#dialogo-ok').textContent = c ? 'Guardar cambios' : 'Guardar cuenta';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    err.replaceChildren();
    try { await api('POST', `/api/aportes/medicos/${medicoId}/banco`, { banco: banco.value, tipo: tipo.value, numero: numero.value || (c?.completo ? c.numero : ''), titular: titular.value, correo: correo.value, identificacion: ced.value || (c?.completo ? c.identificacion ?? '' : '') }); return true; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); }
  }
}

/** Tarjeta de la cuenta de banco en el perfil del médico. */
function tarjetaBanco(p, cuenta, { editable }) {
  const c = cuenta?.cuenta;
  return h('section', { class: 'tarjeta pm-banco', 'aria-labelledby': 'pm-banco-t' },
    h('div', { class: 'pm-tarjeta-cab' }, h('h2', { id: 'pm-banco-t' }, 'Cuenta de banco'), editable ? h('button', { class: 'btn-enlace', type: 'button', onclick: async () => { if (await editarBancoMedico(p.medicoId, p.medico)) router(); } }, c ? 'Cambiar' : 'Agregar') : null),
    c ? h('dl', { class: 'pm-banco-datos' },
      h('div', {}, h('dt', {}, 'Banco'), h('dd', {}, c.bancoNombre)), h('div', {}, h('dt', {}, 'Tipo'), h('dd', {}, c.tipoNombre)),
      h('div', {}, h('dt', {}, 'Número'), h('dd', { class: 'pm-numero' }, c.numero, c.completo ? botonCopiar(c.numero, 'el número de cuenta') : null)),
      h('div', {}, h('dt', {}, 'Titular'), h('dd', {}, c.titular)),
      h('div', {}, h('dt', {}, 'Cédula'), h('dd', { class: 'pm-numero' }, c.identificacion ?? 'Pendiente', c.identificacion && c.completo ? botonCopiar(c.identificacion, 'la cédula') : null)),
      h('div', {}, h('dt', {}, 'Estado'), h('dd', {}, h('span', { class: `chip ${c.estadoDatos === 'completos' ? 'ok' : 'pendiente'}` }, c.estadoDatos === 'completos' ? 'Datos completos' : 'Datos incompletos'))))
      : h('p', { class: 'hint' }, editable ? 'Todavía no tiene cuenta registrada. Agrégala para poder transferirle.' : 'Todavía no tiene cuenta registrada.'));
}

/**
 * Pagar un mes o un ciclo: monto a transferir (neto), cuenta del médico con botones para copiar, referencia y
 * "Ya pagué". El servidor recalcula el monto; al registrar, el médico recibe el aviso en su campana y por correo.
 */
async function pagarAporte(p, x) {
  const cuenta = (await cuentaMedico(p.medicoId)).cuenta;
  const isr = Math.round(x.monto * (Number(x.isrPct) || 0)) / 100; const neto = Math.round((x.monto - isr) * 100) / 100;
  const ref = h('input', { id: 'pg-ref', autocomplete: 'off', placeholder: 'Número de transferencia o cheque' });
  const err = h('div', { role: 'alert' });
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Pagar a ${p.medico}`;
  $('#dialogo-cuerpo').replaceChildren(
    h('p', { class: 'hint' }, `${APORTE_NOMBRE[p.tipo]}: ${x.titulo}`),
    h('div', { class: 'pg-monto' }, h('span', {}, 'Monto a transferir'), h('strong', {}, RD(neto)), botonCopiar(neto.toFixed(2), 'el monto')),
    h('dl', { class: 'pg-desglose' }, h('div', {}, h('dt', {}, 'Monto del período'), h('dd', {}, RD(x.monto))), h('div', {}, h('dt', {}, x.isrPct ? `ISR ${fmtN.format(x.isrPct)} %` : 'ISR'), h('dd', {}, x.isrPct ? `− ${RD(isr)}` : 'No se retiene'))),
    cuenta ? h('div', { class: 'pg-cuenta' }, h('div', {}, h('span', { class: 'hint' }, `${cuenta.bancoNombre}, cuenta de ${cuenta.tipoNombre.toLowerCase()}`), h('strong', { class: 'pm-numero' }, cuenta.numero), h('span', { class: 'hint' }, `${cuenta.titular}${cuenta.identificacion ? `, cédula ${cuenta.identificacion}` : ''}`)),
      cuenta.completo ? botonCopiar(cuenta.numero, 'el número de cuenta') : null)
      : h('div', { class: 'aviso' }, 'El médico no tiene cuenta de banco registrada. Puedes pagar por otra vía (cheque, efectivo) y anotarlo en la referencia, o agregar la cuenta en su perfil.'),
    h('div', { class: 'field' }, h('label', { for: 'pg-ref' }, 'Referencia del pago', h('span', { class: 'hint' }, ' (opcional)')), ref),
    h('p', { class: 'hint' }, 'Haz la transferencia en tu banco y luego confirma aquí. El médico recibe el aviso en su campana y por correo. Un período pagado no se puede pagar otra vez.'), err);
  $('#dialogo-ok').textContent = 'Ya pagué';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    err.replaceChildren();
    try { await api('POST', `/api/aportes/participaciones/${p.id}/pagar`, { clave: x.clave, referencia: ref.value }); return true; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.message)); }
  }
}

const iniciales = (n) => String(n ?? '').replace(/^(dra?|lic)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');

/** Cambiar al médico a otra modalidad: la actual se cierra con su historial; la nueva empieza en la fecha elegida. */
async function cambiarModalidadAporte(p) {
  const otras = APORTE_TIPOS.filter(([tp]) => tp !== p.tipo);
  const [a, m] = mesActual().split('-').map(Number); const sig = new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10);
  const sel = h('select', { id: 'cm-tipo' }, ...otras.map(([v, l]) => h('option', { value: v }, l)));
  const ini = h('input', { id: 'cm-ini', type: 'date', value: sig });
  const monto = h('input', { id: 'cm-monto', inputmode: 'decimal', value: p.montoMensual ?? '' });
  const meta = h('input', { id: 'cm-meta', inputmode: 'numeric', placeholder: 'La de la configuración' });
  const motivo = h('textarea', { id: 'cm-motivo', rows: 3 }, p.solicitudCambio?.motivo ? `A solicitud del médico: ${p.solicitudCambio.motivo}` : p.solicitudCambio ? 'A solicitud del médico.' : '');
  if (p.solicitudCambio && otras.some(([v]) => v === p.solicitudCambio.tipo)) sel.value = p.solicitudCambio.tipo;
  const err = h('div', { role: 'alert' });
  const fMonto = h('div', { class: 'field' }, h('label', { for: 'cm-monto' }, 'Monto mensual RD$'), monto);
  const fMeta = h('div', { class: 'field' }, h('label', { for: 'cm-meta' }, 'Meta de meses del ciclo', h('span', { class: 'hint' }, ' (opcional)')), meta);
  const ver = () => { fMonto.hidden = sel.value !== 'mensual'; fMeta.hidden = sel.value !== 'anual'; };
  sel.addEventListener('change', ver); ver();
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Cambiar de modalidad: ${p.medico}`;
  $('#dialogo-cuerpo').replaceChildren(
    h('p', { class: 'hint' }, `Ahora está en el ${APORTE_NOMBRE[p.tipo].toLowerCase()}. Esa modalidad se cierra y conserva su historial; lo que ya esté listo para pagar se puede pagar. Si ya estuvo antes en la modalidad nueva, se reabre con su historial.`),
    h('div', { class: 'ap-fechas' }, h('div', { class: 'field' }, h('label', { for: 'cm-tipo' }, 'Pasa al'), sel), h('div', { class: 'field' }, h('label', { for: 'cm-ini' }, 'Desde'), ini)),
    fMonto, fMeta, h('div', { class: 'field' }, h('label', { for: 'cm-motivo' }, 'Motivo del cambio'), motivo),
    h('p', { class: 'hint' }, 'Los medicamentos pasan con su categoría si existe en la modalidad nueva. Revísalos después en Editar.'), err);
  $('#dialogo-ok').textContent = 'Cambiar modalidad';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return null;
    err.replaceChildren();
    try { return (await api('POST', `/api/aportes/participaciones/${p.id}/modalidad`, { tipo: sel.value, fechaInicio: ini.value, montoMensual: monto.value.replace(/,/g, ''), metaMeses: meta.value || null, motivo: motivo.value })).item; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); }
  }
}

/** Perfil del médico en una modalidad: encabezado, cifras, por pagar, ciclo, meses, pagos, cuenta y sugerencias. */
async function detalleAporte(id, { soloLectura = false } = {}) {
  const p = (await api('GET', `/api/aportes/participaciones/${id}`)).item;
  const verBanco = !soloLectura ? ['administrador', 'gerencia', 'finanzas', 'supervisor'].includes(yo.role) : yo.role === 'medico';
  const cuenta = verBanco ? await cuentaMedico(p.medicoId) : null;
  const recargar = () => router();
  const sub = (x) => (x ? h('small', { class: 'hint', style: 'display:block' }, x) : null);
  const ruta = soloLectura ? 'miAporte' : 'aporte';
  const real = (x) => (x && x !== 'Por confirmar' ? x : null);
  const lugar = [real(p.medicoCentro), [real(p.medicoMunicipio), real(p.medicoProvincia)].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
  // Encabezado
  const hero = h('header', { class: 'pm-hero' },
    h('div', { class: 'pm-avatar', 'aria-hidden': 'true' }, iniciales(p.medico) || 'M'),
    h('div', { class: 'pm-id' }, h('h1', {}, p.medico), h('p', {}, [real(p.especialidad), lugar].filter(Boolean).join(' · ') || 'Médico del programa'),
      h('div', { class: 'pm-chips' }, chipAporte(p.estado), p.medicoConCuenta ? h('span', { class: 'chip ok' }, 'Con cuenta en el portal') : (!soloLectura ? h('span', { class: 'chip pendiente' }, 'Sin cuenta en el portal') : null))),
    soloLectura && yo.role === 'medico' && p.estadoManual !== 'cerrado' ? h('div', { class: 'pm-acciones' }, h('a', { class: 'btn btn-peq', href: '#receta' }, 'Cargar recetas'), h('a', { class: 'btn-sec btn-peq', href: '#misRecetas' }, 'Mis recetas')) : null,
    !soloLectura && puedeGestionAportes() ? h('div', { class: 'pm-acciones' },
      h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { if (await editarParticipacion(p.tipo, p)) recargar(); } }, 'Editar'),
      p.estadoManual !== 'cerrado' ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { const n = await cambiarModalidadAporte(p); if (n) { location.hash = `#aporte?id=${n.id}`; } } }, 'Cambiar de modalidad') : null,
      p.medicoConCuenta ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => {
        const texto = await confirmar(`Mensaje a ${p.medico}`, 'Le llega en su campana y por correo, como mensaje del departamento comercial.', { okTexto: 'Enviar', pedirMotivo: true, etiquetaMotivo: 'Mensaje o sugerencia', sugerencias: (p.sugerencias ?? []).slice(0, 3).map((x) => ({ texto: x })) });
        if (!texto) return;
        try { await api('POST', `/api/aportes/participaciones/${p.id}/mensaje`, { texto }); } catch (e) { aviso(e.fields ? Object.values(e.fields).join(' ') : e.message, 'error'); }
      } }, 'Enviar mensaje') : null,
      p.estadoManual ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { if (await confirmar('Reanudar aporte', `${p.medico} vuelve a evaluarse y puede cobrar.`, { okTexto: 'Reanudar' })) { await api('POST', `/api/aportes/participaciones/${p.id}/estado`, { estado: null }); recargar(); } } }, 'Reanudar')
        : h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', onclick: async () => { const m = await confirmar('Suspender aporte', `Mientras esté suspendido, ${p.medico} no se evalúa ni se le paga. Nada se borra.`, { okTexto: 'Suspender', pedirMotivo: true, etiquetaMotivo: 'Justificación administrativa' }); if (m) { try { await api('POST', `/api/aportes/participaciones/${p.id}/estado`, { estado: 'suspendido', motivo: m }); recargar(); } catch (e) { aviso(e.message, 'error'); } } } }, 'Suspender')) : null);
  // Pestañas por modalidad (si participa en más de una)
  const pestanas = (p.otras ?? []).length > 1 ? h('nav', { class: 'pm-tabs', 'aria-label': 'Modalidades de aporte' }, p.otras.map((o) => h('a', { href: `#${ruta}?id=${o.id}`, class: o.id === p.id ? 'activa' : '', 'aria-current': o.id === p.id ? 'page' : null }, o.cerrada ? `${APORTE_NOMBRE[o.tipo]} (anterior)` : APORTE_NOMBRE[o.tipo]))) : null;
  const listos = p.porPagar.filter((x) => x.listo);
  const cifras = h('dl', { class: 'rejilla kpi-cifras ap-cifras' },
    kpi('Listo para pagar', RD(listos.reduce((s, x) => s + x.monto, 0)), listos.length ? `${fmtN.format(listos.length)} período(s)` : 'Nada listo todavía', { destacada: true }),
    kpi(p.tipo === 'mensual' ? 'Proyección anual' : 'Generado', RD(p.tipo === 'mensual' ? p.proyeccionAnual : p.totales.generado), p.tipo === 'mensual' ? `${RD(p.montoMensual)} al mes` : `${fmtN.format(p.totales.mesesCerrados)} mes(es) cerrado(s)`),
    kpi(p.tipo === 'anual' ? 'En espera del ciclo' : 'Pendiente o diferido', RD(p.totales.pendiente), p.tipo === 'anual' ? (p.ciclos?.at(-1) && !p.ciclos.at(-1).completo ? 'Se paga al cumplir los meses mínimos de cada medicamento' : 'Espera cumplir condiciones') : 'Espera cumplir condiciones'),
    kpi('Pagado', RD(p.totales.pagado), `${fmtN.format(p.pagos.length)} pago(s)`));
  // Por pagar como tarjetas
  const porPagar = p.porPagar.length ? h('div', { class: 'pm-pagos' }, p.porPagar.map((x) => h('article', { class: `pm-pago${x.listo ? ' listo' : ''}` },
    h('div', {}, h('span', { class: 'pm-pago-tit' }, x.titulo), h('strong', {}, RD(x.monto)), h('span', { class: 'hint' }, x.listo ? (x.isrPct ? `ISR ${fmtN.format(x.isrPct)} %: neto ${RD(x.monto - Math.round(x.monto * x.isrPct) / 100)}` : x.atrasado ? `Atrasado: tocaba del ${fecha(x.desde)} al ${fecha(x.hasta)}` : `Listo para pagar (4.ª semana: hasta el ${fecha(x.hasta)})`) : `Se paga la 4.ª semana: del ${fecha(x.desde)} al ${fecha(x.hasta)}`)),
    !soloLectura && puedePagarAportes() && x.listo && p.estadoManual !== 'suspendido' ? h('button', { class: 'btn', type: 'button', onclick: async () => { if (await pagarAporte(p, x)) recargar(); } }, 'Pagar') : null)))
    : h('p', { class: 'hint pm-vacio' }, 'Nada por pagar todavía.');
  const nombreMed2 = (mid) => { for (const x of p.periodos) for (const m of x.resultado.meds ?? []) if (m.medicamentoId === mid && m.medicamento) return m.medicamento; return (p.medicamentos ?? []).find((m) => m.medicamentoId === mid)?.medicamento ?? 'Medicamento'; };
  // Ciclo en curso (anual): tarjeta ancha con el avance, los 12 meses con su nombre y lo que vale cada medicamento.
  const enCurso = p.ciclos?.length && !p.ciclos.at(-1).completo ? p.ciclos.at(-1) : null;
  const mesCorto = (m) => `${MESES_CORTOS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
  const sumarMes = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  // Cada ciclo (en curso o completo) en la misma tarjeta ancha: meses en cuadros (rojo = sin apoyo con monto),
  // detalle por mes al tocarlo, cifras y medicamentos.
  const tarjetaCiclo = (c) => {
    const recibido = Object.values(c.arrastreRecibido ?? {}).reduce((s, x) => s + x.monto, 0);
    const pct = Math.round((c.logrados / Math.max(1, c.meta)) * 100);
    const espera = Object.values(c.pendienteElegibilidad ?? {}).reduce((s, x) => s + x.monto, 0);
    const pagoEn = (p.mapa ?? []).find((x) => x.estado === 'en_curso');
    // Cada mes cerrado se puede tocar: muestra sus medicamentos con apoyo, su categoría y su % de prescripción.
    // Rojo: el mes no apoyó en una categoría con monto (no cuenta), aunque haya apoyo en una categoría sin monto.
    const detalleMes = h('div', { class: 'cd-mes-detalle', 'aria-live': 'polite' });
    const botonesMes = [];
    const verMes = (m, b) => {
      botonesMes.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      const meds = m.meds ?? [];
      const linea = (x) => h('li', { class: x.monto > 0 ? 'con-monto' : 'sin-monto' },
        h('strong', {}, x.medicamento ?? nombreMed2(x.medicamentoId)),
        h('span', { class: 'chip' }, `${x.categoria ?? 'Sin categoría'}${x.categoriaNombre && x.categoriaNombre !== x.categoria ? `, ${x.categoriaNombre}` : ''}`),
        h('span', {}, `${fmtN.format(x.pct)} % de prescripción`),
        h('span', { class: 'cd-md-monto' }, x.monto > 0 ? `Vale ${RD(x.monto)} en el ciclo` : x.motivo === 'bajo_minimo' ? 'Apoya, pero no llega al % mínimo de su categoría' : 'Apoya, pero su categoría no tiene monto de aporte'));
      detalleMes.replaceChildren(...[h('h3', {}, `${nombreMesLargo(m.mes)}: `, m.fuera ? 'en otra modalidad' : m.logrado ? 'mes logrado' : 'no cuenta como mes de apoyo'),
        m.fuera ? null : meds.length ? h('ul', { class: 'cd-md-lista' }, meds.map(linea))
          : h('p', { class: 'hint' }, 'Sin prescripciones de los medicamentos del aporte este mes.'),
        !m.fuera && !m.logrado && meds.length ? h('p', { class: 'hint' }, 'Solo cuentan los meses con apoyo en una categoría que tiene monto de aporte (y que llega a su % mínimo).') : null].filter(Boolean));
    };
    const meses = Array.from({ length: c.meta }, (_, i) => { const m = c.meses?.[i]; const mes = m?.mes ?? sumarMes(c.desde, i);
      const estado = m ? (m.logrado ? 'logrado' : 'sin apoyo con monto') : 'por venir';
      const marca = h('span', { class: 'cd-mes-marca', 'aria-hidden': 'true' }, m ? (m.logrado ? '✓' : '✕') : '');
      const b = m ? h('button', { type: 'button', class: 'cd-mes-btn', 'aria-pressed': 'false', 'aria-label': `${nombreMesLargo(mes)}: ${estado}. Ver detalle`, onclick: () => verMes(m, b) }, marca, h('span', { class: 'cd-mes-nom' }, mesCorto(mes))) : null;
      if (b) botonesMes.push(b);
      return h('li', { class: `cd-mes${m ? (m.logrado ? ' logrado' : ' fallido') : ''}`, title: `${nombreMesLargo(mes)}: ${estado}` },
        b ?? [marca, h('span', { class: 'cd-mes-nom' }, mesCorto(mes))]); });
    const ultimoMes = c.meses?.length ? c.meses[c.meses.length - 1] : null;
    if (ultimoMes) verMes(ultimoMes, botonesMes.at(-1));
    return h('section', { class: `tarjeta cd${c.completo ? ' cd-completo' : ''}`, 'aria-labelledby': `cd-t-${c.ciclo}` },
      h('header', { class: 'cd-cab' },
        // Anual: se paga cada medicamento al cumplir sus meses mínimos (según su categoría en Close Up), no la 4.ª semana.
        h('div', {}, h('h2', { id: `cd-t-${c.ciclo}` }, c.completo ? `Ciclo ${c.ciclo} · completo` : `Ciclo ${c.ciclo} en curso`), h('p', { class: 'hint' }, `${nombreMesLargo(c.desde)} a ${nombreMesLargo(c.hasta)} · cada medicamento se paga al cumplir sus meses mínimos de apoyo`)),
        h('div', { class: 'cd-avance' }, h('strong', {}, `${fmtN.format(c.logrados)}`, h('small', {}, ` de ${fmtN.format(c.meta)}`)), h('span', {}, 'meses logrados'))),
      h('div', { class: 'cd-barra', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(c.meta), 'aria-valuenow': String(c.logrados), 'aria-label': `Avance del ciclo: ${c.logrados} de ${c.meta} meses` }, h('span', { style: `--w:${pct}%` })),
      h('ol', { class: 'cd-meses', style: `--n:${c.meta}`, 'aria-label': 'Meses del ciclo' }, meses),
      h('p', { class: 'cd-leyenda hint' }, h('span', { class: 'cd-ley-i' }, h('span', { class: 'cd-ley logrado' }), 'Mes logrado'), h('span', { class: 'cd-ley-i' }, h('span', { class: 'cd-ley fallido' }), 'Sin apoyo en una categoría con monto (no cuenta)'), h('span', { class: 'cd-ley-i' }, h('span', { class: 'cd-ley' }), 'Por venir'), h('span', {}, 'Toca un mes para ver su detalle.')),
      detalleMes,
      h('dl', { class: 'cd-cifras' }, ...(c.completo ? [
        h('div', {}, h('dt', {}, 'Generado en el ciclo'), h('dd', {}, RD(c.generado))),
        h('div', {}, h('dt', {}, 'A pagar'), h('dd', {}, RD(c.pagable))),
        h('div', {}, h('dt', {}, 'Pasa al ciclo siguiente'), h('dd', {}, RD(Object.values(c.pendienteElegibilidad ?? {}).reduce((s, x) => s + x.monto, 0)))),
        h('div', {}, h('dt', {}, 'Recibido del ciclo anterior'), h('dd', {}, RD(recibido)))] : [
        h('div', {}, h('dt', {}, recibido ? 'En el ciclo (con lo recibido)' : 'Generado en el ciclo'), h('dd', {}, RD(c.generado))),
        h('div', {}, h('dt', {}, 'A pagar si se cerrara hoy'), h('dd', {}, RD(c.pagable))),
        h('div', {}, h('dt', {}, 'Sin cumplir todavía'), h('dd', {}, RD(Math.max(espera, c.generado - c.pagable)))),
        h('div', {}, h('dt', {}, 'Faltan'), h('dd', {}, `${fmtN.format(c.faltan)} mes(es)`))])),
      recibido && !c.completo ? h('p', { class: 'hint' }, `Incluye ${RD(recibido)} que pasaron del ciclo anterior: se pagan cuando cada medicamento cumpla sus meses mínimos.`) : null,
      c.detalle?.length ? h('ul', { class: 'ap-ciclo-meds cd-meds' }, c.detalle.filter((dd) => dd.monto > 0 || dd.meses > 0).map((dd) => h('li', {},
        h('div', { class: 'pm-med-cab' }, h('strong', {}, nombreMed2(dd.medicamentoId)), h('span', { class: dd.cumple ? 'chip ok' : 'chip pendiente' }, dd.cumple ? 'Cumple' : c.completo ? 'Pasa al siguiente' : 'Aún no cumple')),
        h('div', { class: 'av-pista', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(dd.minimos), 'aria-valuenow': String(Math.min(dd.meses, dd.minimos)), 'aria-label': `${nombreMed2(dd.medicamentoId)}: ${dd.meses} de ${dd.minimos} meses con receta` },
          h('span', { class: `av-fill ${dd.cumple ? 'bien' : 'atencion'}`, style: `--w:${Math.min(100, Math.round((dd.meses / Math.max(1, dd.minimos)) * 100))}%` })),
        h('span', { class: 'hint' }, `${fmtN.format(dd.meses)} de ${fmtN.format(dd.minimos)} mes(es) con receta · ${fmtN.format(dd.pctPromedio)} % de prescripción · vale ${RD(dd.monto)}`)))) : null);

  };
  const cicloActual = enCurso ? tarjetaCiclo(enCurso) : null;
  const anteriores = (p.ciclos ?? []).filter((c) => c !== enCurso);
  const ciclos = anteriores.length ? h('div', { class: 'cd-lista' }, ...[...anteriores].reverse().map(tarjetaCiclo)) : null;
  const nombreMed = new Map([...p.periodos.flatMap((x) => (x.resultado.meds ?? []).map((m) => [m.medicamentoId, m.medicamento])), ...(p.medicamentos ?? []).map((m) => [m.medicamentoId, m.medicamento])].filter(([, n]) => n));
  const periodos = tabla([
    { t: 'Mes', v: (x) => [nombreMesLargo(x.mes), x.ciclo ? sub(`Ciclo ${x.ciclo}`) : null, x.saldadoCorte ? sub('Saldado al empezar desde cero') : null] },
    { t: p.tipo === 'rango' ? 'Recetas válidas' : 'Medicamentos', v: (x) => (x.resultado.fueraDeModalidad ? 'En otra modalidad' : p.tipo === 'rango' ? textoRango(x.resultado)
      : (x.resultado.meds ?? []).filter((m) => m.cajas > 0 || m.pct > 0).map((m) => `${nombreMed.get(m.medicamentoId) ?? m.medicamento ?? 'Medicamento'} ${m.categoria ?? ''}: ${m.cajas != null ? `${fmtN.format(m.cajas)} caja(s), ` : ''}${fmtN.format(m.pct ?? 0)} % de prescripción${p.tipo === 'anual' && m.monto ? `, vale ${RD(m.monto)} en el ciclo` : ''}`).join('; ') || 'Sin actividad') },
    { t: 'Logro', v: (x) => (x.logrado ? h('span', { class: 'chip ok' }, 'Logrado') : h('span', { class: 'chip pendiente' }, 'Sin logro')) },
    ...(p.tipo !== 'anual' ? [{ t: 'Generado', num: true, v: (x) => RD(x.generado) }, { t: 'Pagable', num: true, v: (x) => RD(x.pagable) }] : []),
    ...(p.tipo === 'mensual' ? [{ t: 'Diferido', num: true, v: (x) => (x.diferido ? RD(x.diferido) : '') }] : []),
    { t: 'Configuración', v: (x) => (x.fuente === 'historico' ? 'Portal anterior' : x.configVersion ? `v${x.configVersion}` : '') },
  ], [...p.periodos].reverse(), ['Sin meses cerrados', 'Aparecen cuando la administración cierra cada mes.'], { exportar: { nombre: `aporte-${p.tipo}-${p.medico}`, titulo: `${APORTE_NOMBRE[p.tipo]}: ${p.medico}` } });
  const pagos = tabla([
    { t: 'Fecha', v: (x) => fecha(x.createdAt) }, { t: 'Período', v: (x) => x.detalle?.titulo ?? x.clave },
    { t: 'Monto', num: true, v: (x) => RD(x.monto) }, { t: 'ISR', num: true, v: (x) => (x.isr ? RD(x.isr) : '') }, { t: 'Neto', num: true, v: (x) => RD(x.neto) },
    { t: 'Referencia', v: (x) => x.referencia ?? '' },
  ], [...p.pagos].reverse(), ['Sin pagos todavía', 'Aparecen aquí cuando se registra cada transferencia.']);
  const fechas = h('section', { class: 'tarjeta pm-fechas', 'aria-labelledby': 'pm-fechas-t' }, h('h2', { id: 'pm-fechas-t' }, 'Fechas del aporte'),
    h('ol', { class: 'pm-linea' },
      [['Aceptación', p.fechaAceptacion, 'Aceptó las condiciones'], ['Inicio', p.fechaInicio, 'Primer mes que participa'], ['Activación', p.fechaActivacion, 'Primer mes con aporte']].map(([t, f, ayuda]) =>
        h('li', { class: f ? 'hecho' : '' }, h('strong', {}, t), h('span', {}, f ? fecha(f) : 'Pendiente'), h('small', { class: 'hint' }, ayuda)))),
    p.motivo ? h('p', { class: 'hint' }, `Nota: ${p.motivo}`) : null);
  const sug = p.sugerencias?.length ? h('section', { class: 'tarjeta ap-sug', 'aria-labelledby': 'ap-sug-t' }, h('h2', { id: 'ap-sug-t' }, soloLectura ? 'Sugerencias para ti' : 'Sugerencias del departamento comercial'),
    h('ul', {}, p.sugerencias.map((x) => h('li', {}, x))), !soloLectura ? h('p', { class: 'hint' }, p.medicoConCuenta ? 'El médico las recibe en su campana y por correo al cerrar cada mes.' : 'Este médico no tiene cuenta en el portal: no recibe avisos en la campana.') : null) : null;
  const seccion = (t, ...hijos) => h('section', { class: 'pm-seccion' }, h('h2', { class: 'ap-h2' }, t), ...hijos);
  return [h('p', { class: 'pm-volver' }, h('a', { href: soloLectura ? '#inicio' : `#aportes?tipo=${p.tipo}` }, `← ${soloLectura ? 'Inicio' : `Aportes: ${APORTE_NOMBRE[p.tipo].toLowerCase()}`}`)),
    hero,
    // Solicitud del médico (desde su perfil) para cambiar de modalidad: la gerencia decide con "Cambiar de modalidad".
    !soloLectura && p.solicitudCambio && p.estadoManual !== 'cerrado' ? h('div', { class: 'aviso' }, `${p.medico} pidió pasar al ${APORTE_NOMBRE[p.solicitudCambio.tipo].toLowerCase()}${p.solicitudCambio.fecha ? ` el ${fecha(p.solicitudCambio.fecha)}` : ''}${p.solicitudCambio.motivo ? `. Motivo: ${p.solicitudCambio.motivo}` : ''}. `,
      puedeGestionAportes() ? h('button', { class: 'btn-enlace', type: 'button', onclick: async () => { const n = await cambiarModalidadAporte(p); if (n) location.hash = `#aporte?id=${n.id}`; } }, 'Atender con "Cambiar de modalidad"') : null) : null,
    pestanas, cifras,
    h('div', { class: 'pm-grid' },
      h('div', { class: 'pm-main' },
        cicloActual,
        p.porPagar.length ? seccion('Por pagar', porPagar) : null,
        mapaDePagos([p], { titulo: soloLectura ? 'Calendario de tus pagos' : 'Calendario de pagos', conModalidad: false,
          texto: p.tipo === 'anual' ? 'Cada medicamento se paga cuando cumple sus meses mínimos de apoyo, según su categoría en Close Up (que se actualiza el 18 de cada mes).' : 'Cada mes se paga la 4.ª semana del mes siguiente, si está activo y cumple la meta.' }),
        ciclos ? seccion(enCurso ? 'Ciclos anteriores' : 'Ciclos', ciclos) : null, seccion('Meses cerrados', periodos), seccion('Pagos', pagos)),
      h('aside', { class: 'pm-lado' }, verBanco ? tarjetaBanco(p, cuenta, { editable: soloLectura || ['administrador', 'gerencia', 'finanzas'].includes(yo.role) }) : null, sug, fechas))].filter(Boolean);
}
V.aporte = () => detalleAporte(param('id'));
V.misAportes = async () => {
  if (yo.role === 'medico') { location.hash = '#inicio'; return []; }
  const { items } = await api('GET', '/api/aportes/mios');
  if (!items.length) return vista('Mis aportes', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no participas en un aporte'), 'Cuando FERSUAZ te asigne uno, aquí verás tus metas, meses y pagos.'));
  return vista('Mis aportes', 'Tus metas, tus meses evaluados y tus pagos. Los montos se calculan con tus recetas aprobadas.', h('div', { class: 'ap-mios' }, ...items.map((p) => h('article', { class: 'tarjeta ap-mio' },
    h('h2', {}, APORTE_NOMBRE[p.tipo], ' ', chipAporte(p.estado)),
    p.tipo === 'anual' ? cicloVisual(p.cicloActual) : p.tipo === 'mensual' ? h('p', {}, `${RD(p.montoMensual)} al mes, proyección anual ${RD(p.proyeccionAnual)} (informativa).`) : null,
    h('dl', { class: 'ap-liq' }, h('div', {}, h('dt', {}, 'Generado'), h('dd', {}, RD(p.totales.generado))), h('div', {}, h('dt', {}, 'Pagado'), h('dd', {}, RD(p.totales.pagado))), p.totales.porPagar ? h('div', {}, h('dt', {}, 'Por pagar'), h('dd', {}, RD(p.totales.porPagar))) : null),
    h('a', { class: 'btn-sec btn-peq', href: `#miAporte?id=${p.id}` }, 'Ver detalle')))));
};
V.miAporte = () => detalleAporte(param('id'), { soloLectura: true });
/** La pestaña de una modalidad: la participación vigente de ese tipo (o la última, si ya se cerró). */
const miAporteDe = (tipo) => async () => {
  const xs = (yo.aportes ?? []).filter((x) => x.tipo === tipo);
  const p = xs.find((x) => x.estado !== 'cerrado') ?? xs[0];
  if (!p) return vista(MENU_APORTE_TXT[tipo], null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No tienes este aporte'), 'Cuando la administración te asigne uno, aparece aquí.'));
  return detalleAporte(p.id, { soloLectura: true });
};
V.miAnual = miAporteDe('anual'); V.miMensual = miAporteDe('mensual'); V.miRango = miAporteDe('rango');
// El médico ve su avance sin montos en "Mi apoyo" (prototipo aprobado el 9 dic. 2026).
for (const k of ['miAnual', 'miMensual', 'miRango', 'miAporte']) { const orig = V[k]; V[k] = () => (yo.role === 'medico' ? V.miApoyo() : orig()); }

// ---------------------------------------------------------------- avance sin montos: dependiente y médico
const ESTADO_MES_TXT = { pendiente: 'Pendiente', en_revision: 'En revisión', aprobado: 'Aprobado', completado: 'Completado' };
const PASOS_DEP = ['pendiente', 'en_revision', 'aprobado', 'completado'];
const chipMes = (e) => h('span', { class: `chip cm-chip-${e}` }, ESTADO_MES_TXT[e] ?? e);
/** Barra de pasos del mes. pasos: claves en orden; actual: la del mes. */
function barraEstados(titulo, pasos, actual, nota) {
  const i = Math.max(0, pasos.indexOf(actual));
  return h('section', { class: 'tarjeta be' },
    h('div', { class: 'be-cab' }, h('h2', {}, titulo), h('span', { class: 'hint' }, `Paso ${i + 1} de ${pasos.length}`)),
    h('ol', { class: 'be-pasos', style: `--n:${pasos.length};--p:${pasos.length > 1 ? i / (pasos.length - 1) : 0}` },
      ...pasos.map((k, j) => h('li', { class: j < i ? 'hecho' : j === i ? 'actual' : '', 'aria-current': j === i ? 'step' : null }, h('span', { class: 'be-punto', 'aria-hidden': 'true' }), h('span', { class: 'be-txt' }, ESTADO_MES_TXT[k])))),
    nota ? h('p', { class: 'hint', style: 'margin:0' }, nota) : null);
}
function notaMesDep(m) {
  if (m.estado === 'pendiente') return 'Todavía no has cargado vouchers este mes.';
  if (m.estado === 'en_revision') return `Ya revisamos ${fmtN.format(m.cargados - m.enRevision)} de tus ${fmtN.format(m.cargados)} vouchers. Te avisamos cuando estén todos.`;
  if (m.estado === 'aprobado') return 'Todos tus vouchers del mes están revisados. Te avisaremos cuando el mes esté completo.';
  return 'Mes aprobado y completo. Gracias por acompañarnos un mes más.';
}
V.misMeses = async () => {
  if (yo.role !== 'dependiente') { location.hash = '#inicio'; return []; }
  const r = await api('GET', '/api/mi-progreso');
  const [act, ...antes] = r.meses;
  const fila = (m) => h('article', { class: 'tarjeta mm-mes' },
    h('div', { class: 'mm-cab' }, h('h3', {}, nombreMesLargo(m.mes)), chipMes(m.estado)),
    h('div', { class: 'mm-mini', 'aria-hidden': 'true' }, ...PASOS_DEP.map((k, j) => h('span', { class: j <= PASOS_DEP.indexOf(m.estado) ? 'hecho' : '' }))),
    h('p', { class: 'hint', style: 'margin:0' }, m.cargados ? `${fmtN.format(m.cargados)} voucher(s) · ${RD(m.totalAprobado)} aprobados${m.declinados ? ` · ${fmtN.format(m.declinados)} declinado(s)` : ''}` : 'No cargaste vouchers este mes.'));
  const top = antes.find((m) => m.medicamentos.length) ?? act;
  return vista('Mis meses', 'Cada mes pasa por estos pasos. Cuando se completa, te avisamos.',
    barraEstados(nombreMesLargo(act.mes), PASOS_DEP, act.estado, notaMesDep(act)),
    h('section', { class: 'tarjeta mm-total' }, h('p', {}, `Vouchers aprobados de ${nombreMesLargo(act.mes)}`), h('strong', {}, RD(act.totalAprobado)),
      h('p', {}, `${fmtN.format(act.aprobados)} aprobado(s) · ${fmtN.format(act.enRevision)} en revisión · ${fmtN.format(act.declinados)} declinado(s)`)),
    antes.length ? h('div', { class: 'mm-lista' }, ...antes.map(fila)) : null,
    top?.medicamentos.length ? h('section', { class: 'tarjeta' }, h('h2', {}, 'Lo que más se vendió contigo'),
      tabla([{ t: 'Medicamento', v: (x) => x.nombre }, { t: 'Unidades', num: true, v: (x) => fmtN.format(x.unidades) }], top.medicamentos, ['', '']),
      h('p', { class: 'hint' }, `${nombreMesLargo(top.mes)}, vouchers aprobados.`)) : null,
    h('div', { class: 'acciones' }, h('a', { class: 'btn', href: '#voucher' }, 'Cargar un voucher'), h('a', { class: 'btn-sec', href: '#misVouchers' }, 'Ver mis vouchers')));
};
const MES_MED = { completado: ['Completado', 'mm-c-ok'], no_cumplido: ['No cumplido', 'mm-c-no'], aprobado: ['Aprobado', 'mm-c-apr'], en_curso: ['En curso', 'mm-c-curso'], sin_cerrar: ['En revisión', 'mm-c-apr'], fuera: ['', 'mm-c-fuera'], futuro: ['', 'mm-c-fuera'] };
V.miApoyo = async () => {
  if (yo.role !== 'medico') { location.hash = '#inicio'; return []; }
  const r = await api('GET', '/api/mi-progreso');
  if (!r.ficha) return vista('Mi apoyo', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Tu ficha de médico no está lista'), 'Pide a la gerencia que revise tu cuenta.'));
  const a = r.mesActual;
  const nota = a.estado === 'pendiente' ? 'Todavía no hay recetas tuyas este mes.' : a.estado === 'en_revision' ? `Tienes ${fmtN.format(a.enRevision)} receta(s) en revisión. Te avisamos cuando estén aprobadas.` : a.estado === 'aprobado' ? 'Tus recetas del mes están revisadas. Te avisaremos cuando el mes esté completo.' : 'Mes aprobado y completo. Gracias por acompañarnos un mes más.';
  const ultimo = [...r.meses].reverse().find((m) => m.estado === 'completado');
  const MES_C = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const modalidad = r.aportes.length ? r.aportes.map((x) => APORTE_NOMBRE[x.tipo]).join(', ') : null;
  return vista('Mi apoyo con FERSUAZ', 'Tus meses cumplidos y los medicamentos con los que nos acompañas.',
    ultimo ? h('div', { class: 'tarjeta ma-aviso' }, h('span', { class: 'ma-ok', 'aria-hidden': 'true' }), h('div', {}, h('strong', {}, `${nombreMesLargo(ultimo.mes)}: completado`), h('p', {}, 'Mes aprobado y completo. Gracias por acompañarnos un mes más.'))) : null,
    barraEstados(nombreMesLargo(a.mes), PASOS_DEP, a.estado, nota),
    h('section', { class: 'tarjeta' },
      h('div', { class: 'be-cab' }, h('h2', {}, `Meses completados ${r.meses[0].mes.slice(0, 4)}`), h('strong', { class: 'ma-cuenta' }, `${fmtN.format(r.completados)} de ${fmtN.format(r.evaluados)}`)),
      h('ol', { class: 'ma-meses', 'aria-label': 'Meses del año' }, ...r.meses.map((m, i) => h('li', { class: MES_MED[m.estado][1], title: MES_MED[m.estado][0] || null },
        h('span', { class: 'ma-celda', 'aria-label': `${nombreMesLargo(m.mes)}: ${MES_MED[m.estado][0] || 'sin evaluar'}` }), h('span', { class: 'ma-mes' }, MES_C[i])))),
      h('ul', { class: 'leyenda ma-leyenda' }, h('li', {}, h('span', { class: 'sw mm-c-ok' }), 'Completado'), h('li', {}, h('span', { class: 'sw mm-c-apr' }), 'Aprobado o en revisión'), h('li', {}, h('span', { class: 'sw mm-c-no' }), 'No cumplido'), h('li', {}, h('span', { class: 'sw mm-c-curso' }), 'En curso')),
      modalidad ? h('p', { class: 'hint' }, `Tu aporte: ${modalidad.toLowerCase()}.`) : null),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Medicamentos que nos apoyas'),
      r.medicamentos.length ? [tabla([{ t: 'Medicamento', v: (x) => x.nombre }, { t: 'Recetas aprobadas', num: true, v: (x) => fmtN.format(x.recetas) }], r.medicamentos, ['', '']), h('p', { class: 'hint' }, `${nombreMesLargo(r.medicamentosMes)}.`)]
        : h('p', { class: 'hint' }, 'Cuando tengas recetas aprobadas, aquí verás los medicamentos con los que nos apoyas.')),
    h('div', { class: 'acciones' }, h('a', { class: 'btn', href: '#receta' }, 'Cargar recetas'), h('a', { class: 'btn-sec', href: '#misRecetas' }, 'Ver mis recetas')));
};

// KPI por lugar, médico y quién cargó: qué medicamentos, cuántos y de dónde salen (solo aprobados).
V.kpis = async () => {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const desde = q.desde || mesActual(); const hasta = q.hasta && q.hasta >= desde ? q.hasta : desde;
  const FILTROS = [['provincia', 'provincia', 'Provincia'], ['municipio', 'municipio', 'Municipio'], ['establecimientoId', 'establecimiento', 'Establecimiento'], ['medicoId', 'medico', 'Médico'],
    ['cargadoPorId', 'cargadoPor', 'Quién cargó'], ['farmaciaId', 'farmacia', 'Farmacia'], ['medicamentoId', 'medicamento', 'Medicamento']];
  const DIM = [['provincia', 'Provincias'], ['municipio', 'Municipios'], ['establecimiento', 'Establecimientos'], ['medico', 'Médicos'], ['cargadoPor', 'Quién cargó'], ['farmacia', 'Farmacias'], ['medicamento', 'Medicamentos']];
  const ver = DIM.some(([d]) => d === q.ver) ? q.ver : 'provincia';
  const fuente = ['recetas', 'vouchers'].includes(q.fuente) ? q.fuente : 'todos';
  const qs = new URLSearchParams({ desde, hasta, fuente, ...Object.fromEntries(FILTROS.filter(([k]) => q[k]).map(([k]) => [k, q[k]])) });
  const r = await api('GET', `/api/reportes/kpis?${qs}`);
  const ir = (cambios) => { const n = { ...q, desde, hasta, fuente, ...cambios }; for (const k of Object.keys(n)) if (n[k] == null || n[k] === '') delete n[k]; irA('kpis', n); };
  // Período y fuente
  const mDesde = h('input', { type: 'month', id: 'kpi-desde', value: desde, max: mesActual() });
  const mHasta = h('input', { type: 'month', id: 'kpi-hasta', value: hasta, max: mesActual() });
  mDesde.addEventListener('change', () => { if (mDesde.value) ir({ desde: mDesde.value, hasta: mHasta.value < mDesde.value ? mDesde.value : mHasta.value }); });
  mHasta.addEventListener('change', () => { if (mHasta.value) ir({ hasta: mHasta.value < desde ? desde : mHasta.value }); });
  const periodo = h('div', { class: 'kpi-periodo' },
    h('div', { class: 'field' }, h('label', { for: 'kpi-desde' }, 'Desde'), mDesde), h('div', { class: 'field' }, h('label', { for: 'kpi-hasta' }, 'Hasta'), mHasta),
    h('div', { class: 'kpi-fuente' }, h('span', { class: 'kpi-etq' }, 'Contar'), segmentos('Qué contar', [['todos', 'Recetas y vouchers'], ['recetas', 'Solo recetas'], ['vouchers', 'Solo vouchers']], fuente, (x) => ir({ fuente: x }))));
  // Filtros encadenados: elegir uno no borra los demás; "Quitar filtros" los limpia.
  const filtros = FILTROS.map(([k, dim, etq]) => {
    const ops = r.opciones[dim] ?? [];
    const sel = h('select', { id: `kpi-${k}`, 'data-sin-buscador': ops.length > 12 ? null : '1' }, h('option', { value: '' }, 'Todos'), ...ops.map((o) => h('option', { value: o.id }, o.detalle && dim !== 'municipio' ? `${o.nombre} (${o.detalle})` : o.nombre)));
    if (q[k] && !ops.some((o) => o.id === q[k])) sel.append(h('option', { value: q[k] }, 'Elegido (sin datos en el período)'));
    sel.value = q[k] ?? '';
    sel.addEventListener('change', () => ir({ [k]: sel.value || null, ...(k === 'provincia' ? { municipio: null } : {}) }));
    return h('div', { class: 'field' }, h('label', { for: `kpi-${k}` }, etq), sel);
  });
  const hayFiltro = FILTROS.some(([k]) => q[k]);
  const caja = h('div', { class: 'tarjeta kpi-filtros' }, periodo, h('div', { class: 'kpi-rejilla-filtros' }, ...filtros),
    hayFiltro ? h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => ir(Object.fromEntries(FILTROS.map(([k]) => [k, null]))) }, 'Quitar filtros')) : null);
  // Cifras
  const t = r.totales;
  const cifras = h('dl', { class: 'rejilla kpi-cifras' },
    kpi('Recetas aprobadas', fmtN.format(t.recetas), `${fmtN.format(t.cajasRecetadas)} caja(s) recetada(s)`),
    kpi('Volumen recetado', RD(t.volumenRecetado), 'A precio del catálogo', { destacada: true }),
    kpi('Vouchers aprobados', fmtN.format(t.vouchers), `${fmtN.format(t.cajasVendidas)} caja(s) vendida(s)`),
    kpi('Vendido en farmacias', RD(t.montoVendido), 'Según los vouchers'),
    kpi('Médicos que prescriben', fmtN.format(t.medicos), `En ${fmtN.format(t.establecimientos)} establecimiento(s)`));
  // Tabla por dimensión, con barra proporcional al total y "Ver detalle" que filtra y baja un nivel
  const SIG = { provincia: 'municipio', municipio: 'establecimiento', establecimiento: 'medico', medico: 'medicamento', cargadoPor: 'medicamento', farmacia: 'medicamento', medicamento: 'provincia' };
  const filtroDe = Object.fromEntries(FILTROS.map(([k, dim]) => [dim, k]));
  const filas = r.grupos[ver] ?? [];
  const max = Math.max(1, ...filas.map((x) => x.total));
  const sub = (x) => (x ? h('small', { class: 'hint', style: 'display:block' }, x) : null);
  const nombreDim = DIM.find(([d]) => d === ver)[1];
  const cols = [
    { t: nombreDim.replace(/s$/, ''), v: (x) => [x.nombre, sub(x.detalle)] },
    ...(fuente !== 'vouchers' ? [{ t: 'Recetas', num: true, v: (x) => [fmtN.format(x.recetas), sub(`${fmtN.format(x.cajasRecetadas)} caja(s)`)] }, { t: 'Volumen recetado', num: true, v: (x) => RD(x.volumenRecetado) }] : []),
    ...(fuente !== 'recetas' ? [{ t: 'Vouchers', num: true, v: (x) => [fmtN.format(x.vouchers), sub(`${fmtN.format(x.cajasVendidas)} caja(s)`)] }, { t: 'Vendido', num: true, v: (x) => RD(x.montoVendido) }] : []),
    { t: 'Total', num: true, v: (x) => h('span', { class: 'kpi-total' }, h('span', {}, RD(x.total)), h('span', { class: 'kpi-barra', 'aria-hidden': 'true' }, h('span', { style: `--w:${Math.max(2, Math.round((x.total / max) * 100))}%` }))) },
    ...(ver !== 'medicamento' ? [{ t: 'Más movido', v: (x) => x.masMovido ?? '' }] : []),
    { t: '', v: (x) => (q[filtroDe[ver]] === x.id ? h('small', { class: 'hint' }, 'Filtrado') : h('button', { type: 'button', class: 'btn-enlace', onclick: () => ir({ [filtroDe[ver]]: x.id, ver: SIG[ver] }) }, 'Ver detalle')) },
  ];
  const nombreFiltros = FILTROS.filter(([k]) => q[k]).map(([k, dim, etq]) => `${etq}: ${(r.opciones[dim] ?? []).find((o) => o.id === q[k])?.nombre ?? q[k]}`);
  const periodoTxt = desde === hasta ? nombreMesLargo(desde) : `${nombreMesLargo(desde)} a ${nombreMesLargo(hasta)}`;
  return vista('KPI por lugar y médico', 'Qué medicamentos, cuántos y de dónde salen: por provincia, municipio, establecimiento, médico, quién cargó y farmacia. Solo cuentan las recetas y los vouchers aprobados, que ya tienen el medicamento, el médico y el establecimiento revisados.',
    caja, cifras,
    h('div', { class: 'kpi-ver' }, h('span', { class: 'kpi-etq' }, 'Ver por'), segmentos('Ver por', DIM, ver, (x) => ir({ ver: x }))),
    nombreFiltros.length ? h('p', { class: 'hint' }, `${periodoTxt}. ${nombreFiltros.join(' · ')}`) : h('p', { class: 'hint' }, `${periodoTxt}. Todo el país.`),
    tabla(cols, filas, ['Sin datos aprobados en este período', 'Aparecen cuando se aprueban recetas o vouchers. Prueba con otro período o quita filtros.'],
      { exportar: { nombre: `kpi-${ver}-${desde}${hasta !== desde ? `-${hasta}` : ''}`, titulo: `KPI por ${nombreDim.toLowerCase()} (${periodoTxt})${nombreFiltros.length ? `. ${nombreFiltros.join(', ')}` : ''}` } }));
};
V.territorio = async () => {
  const mes = mesDe(); const prov = param('provincia') || '';
  const [r, div] = await Promise.all([api('GET', `/api/reportes/territorio?mes=${mes}${prov ? `&provincia=${encodeURIComponent(prov)}` : ''}`), division()]);
  const fp = campo('fprov', 'Provincia', { options: div.provincias.map((p) => ({ value: p, label: p })), value: prov, placeholder: 'Todo el país' });
  fp.querySelector('select').addEventListener('change', (e) => irA('territorio', { mes, ...(e.target.value ? { provincia: e.target.value } : {}) }));
  const t = r.totales;
  const cifras = h('dl', { class: 'rejilla' },
    h('div', { class: 'cifra destacada' }, h('dt', {}, 'Volumen recetado'), h('dd', {}, RD(t.volumenRecetado))),
    h('div', { class: 'cifra' }, h('dt', {}, 'Unidades recetadas'), h('dd', {}, fmtN.format(t.recetadas)), h('small', {}, `${fmtN.format(t.recetas)} receta(s)`)),
    h('div', { class: 'cifra' }, h('dt', {}, 'Vendido en farmacias (vouchers)'), h('dd', {}, RD(t.montoVoucher)), h('small', {}, `${fmtN.format(t.vendidasVoucher)} unidades, ${fmtN.format(t.vouchers)} voucher(s)`)),
    h('div', { class: 'cifra' }, h('dt', {}, 'Vendido por el laboratorio'), h('dd', {}, RD(t.montoLaboratorio)), h('small', {}, `${fmtN.format(t.vendidasLaboratorio)} unidades`)));
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  const bloques = [h('div', { class: 'form-fila' }, filtroMes(mes, 'territorio', () => (prov ? `provincia=${encodeURIComponent(prov)}` : '')), fp), cifras];
  if (r.sinUbicacion) bloques.push(h('div', { class: 'aviso' }, `${fmtN.format(r.sinUbicacion)} voucher(s) no se pudieron ubicar: su dependiente no está ligada a una farmacia del catálogo.`));
  bloques.push(S('provincias', 'Por provincia', tabla([
    { t: 'Provincia', v: (x) => [x.provincia, sub(`${fmtN.format(x.municipios)} municipio(s)`)] },
    { t: 'Recetado', num: true, v: (x) => [RD(x.volumenRecetado), sub(`${fmtN.format(x.recetadas)} u.`)] },
    { t: 'Vouchers', num: true, v: (x) => [RD(x.montoVoucher), sub(`${fmtN.format(x.vendidasVoucher)} u.`)] },
    { t: 'Laboratorio', num: true, v: (x) => [RD(x.montoLaboratorio), sub(`${fmtN.format(x.vendidasLaboratorio)} u.`)] },
    { t: 'Alertas', num: true, v: (x) => (x.alertas ? h('span', { class: 'chip alerta' }, fmtN.format(x.alertas)) : '0') },
    { t: '', v: (x) => (prov ? '' : h('a', { class: 'btn-sec btn-peq', href: `#territorio?mes=${mes}&provincia=${encodeURIComponent(x.provincia)}&sec=detalle` }, 'Ver municipios')) },
  ], r.porProvincia, ['Sin movimiento este mes', 'Aparece cuando hay recetas, vouchers o ventas cargadas.'], { exportar: { nombre: `movimiento-provincias-${mes}`, titulo: `Movimiento por provincia ${mes}` } })));
  bloques.push(S('detalle', 'Por municipio y medicamento', h('p', { class: 'hint' }, 'Alerta: en ese municipio se recetaron más unidades de las que salieron por sus farmacias (vouchers y ventas del laboratorio). Puede ser una venta perdida o una farmacia sin inventario.'), tabla([
    { t: 'Zona', v: (x) => [x.municipio, sub(x.provincia)] }, { t: 'Medicamento', v: (x) => x.medicamento },
    { t: 'Recetado', num: true, v: (x) => [fmtN.format(x.recetadas), sub(RD(x.volumenRecetado))] },
    { t: 'Vouchers', num: true, v: (x) => [fmtN.format(x.vendidasVoucher), sub(RD(x.montoVoucher)), x.vouchersPendientes ? sub(`${x.vouchersPendientes} por revisar`) : null] },
    { t: 'Laboratorio', num: true, v: (x) => [fmtN.format(x.vendidasLaboratorio), sub(RD(x.montoLaboratorio))] },
    { t: 'Estado', v: (x) => (x.alerta ? h('span', { class: 'chip alerta' }, 'Recetado sin venta') : h('span', { class: 'chip ok' }, 'Cubierto')) },
  ], r.filas, ['Sin movimiento', 'Elige otro mes o provincia.'], { exportar: { nombre: `movimiento-${prov || 'pais'}-${mes}`, titulo: `Movimiento ${prov || 'todo el país'} ${mes}` } })));
  bloques.push(S('farmacias', 'Farmacias que más venden', h('p', { class: 'hint' }, 'Según los vouchers que suben sus dependientes (aprobados y por revisar).'), rankingOrdenable('farmacias', r.farmaciasTop, [{ id: 'monto', etiqueta: 'Volumen de ventas (RD$)', valor: (x) => x.monto }, { id: 'unidades', etiqueta: 'Unidades vendidas', valor: (x) => x.unidades }, { id: 'vouchers', etiqueta: 'Vouchers', valor: (x) => x.vouchers }], (lista, o) => tabla([
    { t: '#', num: true, v: (x) => lista.indexOf(x) + 1 }, { t: 'Farmacia', v: (x) => [x.farmacia, sub(`${x.municipio}, ${x.provincia}`)] },
    { t: 'Vendido', num: true, v: (x) => RD(x.monto) }, { t: 'Unidades', num: true, v: (x) => fmtN.format(x.unidades) }, { t: 'Vouchers', num: true, v: (x) => fmtN.format(x.vouchers) },
    { t: 'Dependientes', num: true, v: (x) => fmtN.format(x.dependientes) }, { t: 'Más vendido', v: (x) => x.masVendido ?? '' },
  ], lista, ['Sin vouchers este mes', 'Aparecen cuando las dependientes suben sus vouchers.'], { porPagina: 15, exportar: { nombre: `farmacias-top-${mes}-${o.id}`, titulo: `Farmacias que más venden ${mes}, por ${o.etiqueta.toLowerCase()}` } }))));
  const OPC_VENTA = [{ id: 'monto', etiqueta: 'Volumen de ventas (RD$)', valor: (x) => x.monto }, { id: 'unidades', etiqueta: 'Unidades vendidas', valor: (x) => x.unidades }];
  bloques.push(S('medicamentos', 'Medicamentos más vendidos', rankingOrdenable('medicamentos', r.medicamentosTop, [...OPC_VENTA, { id: 'recetadas', etiqueta: 'Unidades recetadas', valor: (x) => x.recetadas }], (lista, o) => tabla([
    { t: '#', num: true, v: (x) => lista.indexOf(x) + 1 }, { t: 'Medicamento', v: (x) => x.medicamento },
    { t: 'Vendido', num: true, v: (x) => RD(x.monto) }, { t: 'Unidades vendidas', num: true, v: (x) => fmtN.format(x.unidades) },
    { t: 'Unidades recetadas', num: true, v: (x) => fmtN.format(x.recetadas) }, { t: 'Municipios', num: true, v: (x) => fmtN.format(x.municipios) },
  ], lista, ['Sin ventas este mes', ''], { porPagina: 15, exportar: { nombre: `medicamentos-top-${mes}-${o.id}`, titulo: `Medicamentos más vendidos ${mes}, por ${o.etiqueta.toLowerCase()}` } }))));
  bloques.push(S('municipios', 'Municipios que más venden', rankingOrdenable('municipios', r.municipiosTop, [...OPC_VENTA, { id: 'recetado', etiqueta: 'Volumen recetado', valor: (x) => x.recetado }], (lista, o) => tabla([
    { t: '#', num: true, v: (x) => lista.indexOf(x) + 1 }, { t: 'Municipio', v: (x) => [x.municipio, sub(x.provincia)] },
    { t: 'Vendido', num: true, v: (x) => RD(x.monto) }, { t: 'Unidades', num: true, v: (x) => fmtN.format(x.unidades) }, { t: 'Recetado', num: true, v: (x) => RD(x.recetado) },
  ], lista, ['Sin ventas este mes', ''], { porPagina: 15, exportar: { nombre: `municipios-top-${mes}-${o.id}`, titulo: `Municipios que más venden ${mes}, por ${o.etiqueta.toLowerCase()}` } }))));
  bloques.push(S('medicos', 'Médicos que más recetan', tabla([
    { t: '#', num: true, v: (x) => r.ranking.indexOf(x) + 1 }, { t: 'Médico', v: (x) => [x.medico, x.especialidad ? sub(x.especialidad) : null] },
    { t: 'Centro', v: (x) => [x.centro ?? '', sub(x.zona)] }, { t: 'Recetas', num: true, v: (x) => fmtN.format(x.recetas) }, { t: 'Unidades', num: true, v: (x) => fmtN.format(x.unidades) },
    { t: 'Volumen', num: true, v: (x) => RD(x.volumen) }, { t: 'Última receta', v: (x) => (x.ultima ? fecha(x.ultima) : '') },
  ], r.ranking, ['Sin recetas este mes', ''], { exportar: { nombre: `ranking-medicos-${mes}`, titulo: `Médicos que más recetan ${mes}` } })));
  return vistaS('territorio', ['provincias', 'detalle', 'farmacias', 'medicamentos', 'municipios', 'medicos'], 'Movimiento por territorio', 'Qué medicamentos y cuánto volumen se movió en cada provincia y municipio: lo recetado (precio del catálogo), lo vendido en las farmacias según los vouchers y lo vendido por el laboratorio.', ...bloques);
};

// ---------------------------------------------------------------- metas
const fmtMeta = (m, v) => (v == null ? '' : m.unidad === 'RD$' ? RD(v) : m.decimal ? fmtN.format(v) : fmtN.format(Math.round(v)));
/** Barra de avance: el número va siempre en texto, la barra solo acompaña. */
function barraMeta(m, dias) {
  if (m.meta == null) return h('div', { class: 'meta-celda' }, h('strong', {}, fmtMeta(m, m.valor)), h('small', {}, 'Sin meta'));
  const pct = m.porcentaje ?? 0; const esperado = dias.total ? Math.round((dias.transcurridos / dias.total) * 100) : 0;
  const atrasado = m.clave !== 'medicamentosPorReceta' && dias.transcurridos > 0 && dias.transcurridos < dias.total && pct < esperado * 0.8;
  return h('div', { class: 'meta-celda' }, h('span', {}, h('strong', {}, fmtMeta(m, m.valor)), ` de ${fmtMeta(m, m.meta)}`),
    h('div', { class: 'meta-barra', role: 'img', 'aria-label': `${pct}% de la meta` }, h('span', { style: `width:${Math.min(pct, 100)}%` }), m.clave !== 'medicamentosPorReceta' && esperado > 0 && esperado < 100 ? h('i', { style: `left:${esperado}%`, title: `Ritmo esperado a hoy: ${esperado}%` }) : null),
    h('small', { class: atrasado ? 'atrasado' : '' }, `${pct}%${atrasado ? ' · por debajo del ritmo' : ''}${m.fuente === 'representante' ? ' · meta propia' : ''}`),
    m.vecesPorLugar != null ? h('small', { class: 'meta-calculo' }, `${fmtN.format(m.vecesPorLugar)} ${m.vecesPorLugar === 1 ? 'vez' : 'veces'} × ${fmtN.format(m.lugares)} ${m.porLugar === 'farmacia' ? 'farmacias' : 'centros'} de su zona. Con todas sus visitas: ${fmtN.format(m.cubiertos)} de ${fmtN.format(m.lugares)}.`) : null);
}
/** Equipos por zona: vendedor + visitador + promotora (y PVC) de la misma zona; un objetivo común, vender más. */
async function seccionEquipos(mes) {
  const r = await api('GET', `/api/metas/equipos?mes=${mes}`);
  const ritmo = r.dias.total && r.dias.transcurridos < r.dias.total ? Math.round((r.dias.transcurridos / r.dias.total) * 100) : null;
  const tarjeta = (e) => {
    const barra = e.meta ? barraMeta({ clave: 'ventas', nombre: 'Ventas', unidad: 'RD$', decimal: true, meta: e.meta, valor: e.ventas.total, porcentaje: e.porcentaje, fuente: null }, r.dias) : h('p', { class: 'hint' }, `Ventas: ${RD(e.ventas.total)}. Sin meta de ventas para este equipo.`);
    let metaForm = null;
    if (ES_GER()) {
      const inp = h('input', { type: 'number', min: 1, step: 0.01, inputmode: 'decimal', value: e.metaFuente === 'equipo' ? e.meta : '', placeholder: r.equipoGlobal ? `General: ${fmtN.format(r.equipoGlobal)}` : 'RD$', 'aria-label': `Meta de ventas del equipo de ${e.vendedor.nombre}` });
      const b = h('button', { class: 'btn-sec btn-peq', type: 'submit' }, 'Guardar meta');
      metaForm = h('form', { class: 'equipo-meta', novalidate: true }, h('label', {}, h('span', {}, 'Meta de ventas del equipo (RD$ al mes)'), inp), b);
      metaForm.addEventListener('submit', async (ev) => { ev.preventDefault(); if (await enviar(metaForm, b, () => api('POST', `/api/metas/equipo/${e.vendedor.id}`, { monto: inp.value }))) router(); });
    }
    return h('article', { class: 'tarjeta equipo' },
      h('div', { class: 'equipo-cabeza' }, h('div', {}, h('h3', {}, `Equipo de ${e.vendedor.nombre}`), h('small', {}, e.zona)), e.porcentaje != null ? h('span', { class: `chip ${e.porcentaje >= (ritmo ?? 100) ? 'ok' : 'alerta'}` }, `${e.porcentaje}% de la meta`) : null),
      barra,
      h('dl', { class: 'equipo-cifras' }, h('div', {}, h('dt', {}, 'Vouchers de farmacias'), h('dd', {}, RD(e.ventas.vouchers))), h('div', {}, h('dt', {}, 'Ventas del laboratorio'), h('dd', {}, RD(e.ventas.laboratorio))), h('div', {}, h('dt', {}, 'Recetado en la zona'), h('dd', {}, RD(e.recetado)))),
      h('ul', { class: 'equipo-miembros' }, e.integrantes.map((i) => h('li', {}, h('span', {}, h('strong', {}, i.nombre), h('small', {}, i.posicion)), h('span', { class: 'equipo-prom' }, i.promedio != null ? `${i.promedio}% de sus metas` : 'Sin metas')))),
      e.faltan.length ? h('div', { class: 'aviso' }, `Falta ${e.faltan.join(' y ').toLowerCase()} en esta zona.`) : null, metaForm);
  };
  const glob = ES_GER() ? (() => {
    const inp = h('input', { type: 'number', min: 1, step: 0.01, inputmode: 'decimal', value: r.equipoGlobal ?? '', 'aria-label': 'Meta de ventas general por equipo' });
    const b = h('button', { class: 'btn-sec', type: 'submit' }, 'Guardar meta general');
    const f = h('form', { class: 'tarjeta equipo-meta', novalidate: true }, h('label', {}, h('span', {}, 'Meta de ventas general por equipo (RD$ al mes); cada equipo puede tener la suya'), inp), b);
    f.addEventListener('submit', async (ev) => { ev.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/metas/equipo/global', { monto: inp.value }))) router(); });
    return f;
  })() : null;
  return h('div', { class: 'equipos' },
    h('p', { class: 'hint' }, 'Cada zona es un equipo: el vendedor y los visitadores, promotoras y PVC que trabajan su territorio. Cada uno tiene su meta y todas suman a un mismo objetivo: las ventas del equipo en su zona (vouchers de sus farmacias y ventas del laboratorio).'),
    glob, r.equipos.length ? h('div', { class: 'equipos-lista' }, r.equipos.map(tarjeta)) : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Aún no hay equipos'), 'Un equipo se forma cuando un vendedor tiene zona asignada.'),
    r.sinEquipo.length ? h('div', { class: 'aviso' }, `Sin equipo: ${r.sinEquipo.map((u) => `${u.nombre} (${u.posicion}${u.conZona ? '' : ', sin zona'})`).join(', ')}.`) : null);
}

/** Encender las metas de recetas de una posición (visitador, vendedor, PVC). Apagadas si nadie las activa. */
function interruptorRecetas(pos, cfg, ids = []) {
  const on = cfg.recetas?.porPosicion?.[pos] === true;
  const ajustes = ids.filter((id) => cfg.recetas?.porRep?.[id] != null).length;
  const guardar = (activo, aplicarATodos = false) => api('POST', '/api/metas/recetas', { posicion: pos, activo, aplicarATodos }).then(() => router(), (e) => aviso(e.message, 'error'));
  const id = `rec-${pos}`;
  const chk = h('input', { type: 'checkbox', id, checked: on, onchange: (e) => guardar(e.target.checked) });
  return h('div', { class: 'metas-rec' },
    h('label', { for: id, class: 'metas-rec-l' }, chk, h('span', {}, h('strong', {}, 'Metas de recetas'), h('small', {}, on ? `Activas para ${pos === 'PVC' ? 'los PVC' : `los ${pos.toLowerCase()}es`}, salvo quien tenga su propio ajuste.` : 'Apagadas. Actívalas para medir recetas a esta posición.'))),
    ajustes ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { if (await confirmar('Aplicar a todos', `Todos los de ${pos} quedarán con las metas de recetas ${on ? 'activas' : 'apagadas'}, aunque alguno tenga su propio ajuste.`, { okTexto: 'Aplicar a todos' })) guardar(on, true); } }, `Aplicar a todos (${ajustes} con ajuste propio)`) : null);
}
/** Ajuste de un representante: seguir a su posición, activas o apagadas. */
function recetasRep(r, cfg) {
  const propio = cfg.recetas?.porRep?.[r.id];
  const valor = propio === true ? 'si' : propio === false ? 'no' : '';
  const pos = cfg.recetas?.porPosicion?.[r.posicion] === true;
  const c = campo('recetasRep', 'Metas de recetas', { options: [{ value: '', label: `Seguir a su posición (${pos ? 'activas' : 'apagadas'})` }, { value: 'si', label: 'Activas para esta persona' }, { value: 'no', label: 'Apagadas para esta persona' }], value: valor });
  c.querySelector('select').addEventListener('change', (e) => api('POST', '/api/metas/recetas', { representanteId: r.id, activo: e.target.value === '' ? null : e.target.value === 'si' }).then(() => router(), (x) => aviso(x.message, 'error')));
  return h('div', { style: 'max-width:28rem' }, c);
}
V.metas = async () => {
  const mes = mesDe();
  const esRep = yo.role === 'representante';
  const av = await api('GET', `/api/metas/avance?mes=${mes}`);
  const nota = av.dias.transcurridos && av.dias.transcurridos < av.dias.total ? `Van ${av.dias.transcurridos} de ${av.dias.total} días del mes; la línea en cada barra marca el ritmo esperado a hoy.` : '';
  if (esRep) {
    const yoAv = av.items[0];
    const cuerpo = !yoAv || !yoAv.metricas.length ? h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Tu posición aún no tiene metas'), 'La gerencia las fija; aquí verás tu avance.')
      : h('div', { class: 'metas-tarjetas' }, yoAv.metricas.map((m) => h('article', { class: 'tarjeta meta-tarjeta' }, h('h2', {}, m.nombre), barraMeta(m, av.dias))));
    const equipo = await seccionEquipos(mes);
    return vista('Mis metas', `${nota} ${yoAv?.metricas.some((m) => m.clave.startsWith('visitas')) ? 'Una visita cuenta cuando la marcas en Mis jornadas → Marcar visitas.' : ''}`.trim() || null, filtroMes(mes, 'metas'), cuerpo, h('h2', { style: 'margin-top:2rem' }, 'Mi equipo'), equipo);
  }
  const cfg = ES_GER() || yo.role === 'supervisor' ? (await api('GET', '/api/metas')).item : null;
  const bloques = [h('div', { class: 'form-fila' }, filtroMes(mes, 'metas'))];
  bloques.push(S('equipos', 'Equipos por zona', await seccionEquipos(mes)));
  const grupos = ['Vendedor', 'PVC', 'Visitador', 'Promotora'].map((pos) => [pos, av.items.filter((x) => x.representante.posicion === pos)]).filter(([, xs]) => xs.length);
  bloques.push(S('avance', 'Avance del mes', ...(grupos.length ? grupos.map(([pos, xs]) => h('div', { class: 'tarjeta', style: 'margin-bottom:1rem' }, h('h2', {}, pos === 'Promotora' ? 'Promotoras' : `${pos}es`.replace('PVCes', 'PVC')),
    tabla([{ t: 'Representante', v: (x) => [x.representante.nombre, x.promedio != null ? h('small', { style: 'display:block;color:var(--texto-2)' }, `Promedio ${x.promedio}%`) : null] },
      ...[...new Map(xs.flatMap((x) => x.metricas).map((m) => [m.clave, m.nombre])).entries()].map(([k, t]) => ({ t, v: (x) => { const m = x.metricas.find((y) => y.clave === k); return m ? barraMeta(m, av.dias) : h('span', { style: 'color:var(--texto-2)' }, 'Sin meta de recetas'); } }))], xs, ['', ''], { exportar: { nombre: `metas-${pos.toLowerCase()}-${mes}`, titulo: `Metas ${pos} ${mes}` } }))) : [h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay representantes activos con metas'), 'Vendedores, PVC, visitadores y promotoras aparecen aquí.')]), nota ? h('p', { class: 'hint' }, nota) : null));
  if (ES_GER()) {
    // Una posición a la vez (control segmentado): visitas y recetas en grupos separados, con la unidad en cada campo.
    const ETQ = { visitasFarmacias: ['Farmacias', 'veces al mes'], visitasCentros: ['Centros de salud', 'veces al mes'], visitasMedicos: ['Médicos de su cartera', 'veces al mes'],
      recetas: ['Recetas', 'al mes'], medicamentosPorReceta: ['Medicamentos por receta', 'promedio'], volumen: ['Volumen recetado', 'RD$ al mes'], pacientes: ['Pacientes', 'al mes'] };
    const campoMeta = (pos, k) => {
      const m = cfg.metricas[k]; const [t, u] = ETQ[k] ?? [m.etiquetaMeta ?? m.nombre, m.unidad];
      const id = `meta-${pos}-${k}`;
      const inp = h('input', { id, name: k, type: 'number', min: 0, step: m.decimal ? 0.1 : 1, inputmode: m.decimal ? 'decimal' : 'numeric', value: cfg.porPosicion?.[pos]?.[k] ?? '', placeholder: 'Sin meta', 'aria-describedby': `${id}-u ${id}-e` });
      return h('div', { class: 'field meta-campo' }, h('label', { for: id }, t), h('div', { class: 'meta-entrada' }, inp, h('span', { id: `${id}-u`, class: 'meta-unidad' }, u)), h('p', { class: 'error', id: `${id}-e`, dataset: { for: k } }));
    };
    const formPos = (pos) => {
      const ks = cfg.porPosicionMetricas[pos];
      const vis = ks.filter((k) => k.startsWith('visitas')); const rec = ks.filter((k) => !k.startsWith('visitas'));
      const b = h('button', { class: 'btn', type: 'submit' }, `Guardar metas de ${pos}`);
      const ayudaVis = { Vendedor: 'Cuántas veces al mes visita cada farmacia de su zona.', PVC: 'Cuántas veces al mes visita cada lugar de su zona y cada médico de su cartera.', Visitador: 'Cuántas veces al mes visita cada lugar de su zona y cada médico de su cartera.' }[pos];
      const grupo = (titulo, ayuda, extra, keys) => h('fieldset', { class: 'metas-grupo' }, h('legend', {}, titulo), ayuda ? h('p', { class: 'hint' }, ayuda) : null, extra, h('div', { class: 'metas-campos' }, keys.map((k) => campoMeta(pos, k))));
      const interruptor = pos !== 'Promotora' ? interruptorRecetas(pos, cfg, av.items.filter((x) => x.representante.posicion === pos).map((x) => x.representante.id)) : null;
      const f = h('form', { class: 'tarjeta metas-form', novalidate: true },
        h('h2', {}, pos === 'Promotora' ? 'Promotoras' : `${pos}es`.replace('PVCes', 'PVC')),
        vis.length ? grupo('Visitas', `${ayudaVis} La meta del mes es veces × lugares (2 veces × 100 farmacias = 200 visitas).`, null, vis) : null,
        rec.length ? grupo('Recetas', pos === 'Promotora' ? 'Las promotoras siempre tienen metas de recetas. Cuentan solo las aprobadas.' : 'Cuentan solo las recetas aprobadas, y solo si están activas para esta posición.', interruptor, rec) : null,
        h('div', { class: 'acciones' }, b));
      f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/metas/posicion', { posicion: pos, valores: Object.fromEntries(ks.map((k) => [k, f[k].value])) }))) router(); });
      return f;
    };
    const POSICIONES = ['Vendedor', 'PVC', 'Visitador', 'Promotora'];
    const posSel = POSICIONES.includes(param('pos')) ? param('pos') : 'Vendedor';
    bloques.push(S('posicion', 'Metas por posición', h('p', { class: 'hint' }, 'Aplican a todos los de esa posición, cada mes. Elige la posición para ver y cambiar sus metas.'),
      h('div', { class: 'metas-pos-seg' }, segmentos('Posición', POSICIONES.map((p) => [p, p === 'Promotora' ? 'Promotoras' : `${p}es`.replace('PVCes', 'PVC')]), posSel, (p) => irA('metas', { mes, sec: 'posicion', pos: p }))), formPos(posSel)));
    const reps = av.items.map((x) => x.representante);
    const rep = param('rep') || '';
    const sel = campo('rep', 'Representante', { options: reps.map((r) => ({ value: r.id, label: `${r.nombre} (${r.posicion})` })), value: rep, placeholder: 'Elige el representante' });
    sel.querySelector('select').addEventListener('change', (e) => irA('metas', { mes, sec: 'propias', ...(e.target.value ? { rep: e.target.value } : {}) }));
    const r = reps.find((x) => x.id === rep);
    let fr = null;
    if (r) {
      const ks = cfg.porPosicionMetricas[r.posicion]; const propias = cfg.porRep?.[r.id] ?? {};
      const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar metas propias');
      fr = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, r.nombre), r.posicion !== 'Promotora' ? recetasRep(r, cfg) : null,
        h('p', { class: 'hint' }, 'Deja en blanco lo que debe seguir la meta de su posición (aparece como sugerencia).'),
        h('div', { class: 'form-fila' }, ks.map((k) => campo(k, cfg.metricas[k].etiquetaMeta ?? cfg.metricas[k].nombre, { type: 'number', min: 0, step: cfg.metricas[k].decimal ? 0.1 : 1, value: propias[k] ?? '', placeholder: cfg.porPosicion?.[r.posicion]?.[k] != null ? `Posición: ${fmtN.format(cfg.porPosicion[r.posicion][k])}` : 'Sin meta' }))),
        h('div', { class: 'acciones' }, b, Object.keys(propias).length ? h('button', { class: 'btn-sec', type: 'button', onclick: async () => { if (await confirmar('Quitar metas propias', `${r.nombre} volverá a la meta de ${r.posicion}.`, { okTexto: 'Quitar metas propias' })) { await api('POST', `/api/metas/representante/${r.id}`, { quitar: true }).catch((e) => alert(e.message)); router(); } } }, 'Usar las de su posición') : null));
      fr.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(fr, b, () => api('POST', `/api/metas/representante/${r.id}`, { valores: Object.fromEntries(ks.map((k) => [k, fr[k].value])) }))) router(); });
    }
    bloques.push(S('propias', 'Metas por representante', h('p', { class: 'hint' }, 'Para quien necesite una meta distinta a la de su posición.'), h('div', { style: 'max-width:28rem' }, sel), fr));
  }
  return vistaS('metas', ['equipos', 'avance', 'posicion', 'propias'], 'Metas', 'Metas mensuales de visitas, recetas y volumen. Las visitas cuentan cuando el representante las marca como hechas en su jornada.', ...bloques);
};

V.comision = async () => {
  if (yo.role === 'dependiente') { location.hash = '#misMeses'; return []; }
  const [r, { items: cierres }] = await Promise.all([api('GET', '/api/comisiones/resumen'), api('GET', `/api/comisiones/cierres?dependienteId=${yo.id}`).catch(() => ({ items: [] }))]);
  // Sus períodos cerrados: cuánto le toca y si ya se pagó (a ella o a la cuenta de su farmacia).
  const hist = [...cierres].filter((c) => Number(c.comision) > 0).sort((a, b) => String(b.hasta).localeCompare(String(a.hasta)));
  const pagos = h('section', { class: 'tarjeta', style: 'margin-top:1rem' }, h('h2', {}, 'Mis pagos de comisión'),
    tabla([
      { t: 'Período', v: (c) => `${fecha(c.desde)} al ${fecha(c.hasta)}` },
      { t: 'Comisión', num: true, v: (c) => RD(c.comision) },
      { t: 'Estado', v: (c) => (c.pagadoAt ? h('span', { class: 'chip ok' }, `Pagada el ${fecha(c.pagadoAt)}`) : h('span', { class: 'chip pendiente' }, 'Por pagar')) },
      { t: 'Se pagó a', v: (c) => (c.pagadoAt ? (c.pagoDestinatario === 'farmacia' ? 'Cuenta de tu farmacia' : 'Tu cuenta') + (c.pagoCuenta?.numero ? ` ${c.pagoCuenta.numero}` : '') : '—') },
      { t: 'Referencia', v: (c) => c.pagoReferencia || '—' },
    ], hist, ['Todavía no tienes períodos cerrados', 'Cuando finanzas cierre tu período, aquí verás cuánto te toca y cuándo se pagó.']));
  return vista('Mi comisión', null, resumenComision(r), pagos);
};

/** Tarjeta con la cuenta de banco (número completo o enmascarado según quién la ve). */
function tarjetaCuenta(c, nombre) {
  if (!c) return h('div', { class: 'aviso' }, `${nombre ? `${nombre} aún no` : 'Aún no'} ha registrado su cuenta de banco.`);
  return h('div', { class: 'cuenta-banco' }, h('span', { class: 'cuenta-banco-nombre' }, c.bancoNombre),
    h('strong', { class: 'cuenta-banco-numero' }, c.numero), h('span', {}, `Cuenta de ${c.tipoNombre.toLowerCase()} a nombre de ${c.titular}`), h('small', {}, `Aviso de transferencia: ${c.correo}`));
}
V.banco = async () => {
  const [{ bancos, tipos }, r] = await Promise.all([api('GET', '/api/banco/opciones'), api('GET', '/api/banco/mia')]);
  const c = r.cuenta;
  const b = h('button', { class: 'btn', type: 'submit' }, c ? 'Actualizar cuenta' : 'Guardar cuenta');
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, c ? 'Actualizar tu cuenta' : 'Agrega tu cuenta'),
    h('div', { class: 'form-fila' },
      campo('banco', 'Banco', { options: bancos, value: c?.banco, placeholder: 'Elige el banco' }),
      campo('tipo', 'Tipo de cuenta', { options: tipos, value: c?.tipo, placeholder: 'Ahorro o corriente' }),
      campo('numero', 'Número de cuenta', { inputmode: 'numeric', autocomplete: 'off', value: c?.numero ?? '', placeholder: 'Solo números' })),
    h('div', { class: 'form-fila' },
      campo('titular', 'Titular de la cuenta', { value: c?.titular ?? r.titularSugerido ?? '', autocomplete: 'name' }),
      campo('correo', 'Correo para el aviso de la transferencia', { type: 'email', value: c?.correo ?? r.correoSugerido ?? '', autocomplete: 'email' }, '(se completa con el de tu cuenta)')),
    h('p', { class: 'hint' }, 'Solo tú, finanzas y la gerencia ven el número completo. Si lo cambias, queda registrado.'),
    h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await enviar(f, b, () => api('POST', '/api/banco/mia', { banco: f.banco.value, tipo: f.tipo.value, numero: f.numero.value, titular: f.titular.value, correo: f.correo.value }))) irA('banco', { sec: 'registrada' });
  });
  const sub = 'Aquí se te paga la comisión. Bancos disponibles: BHD, Banco Popular y Banreservas.';
  if (!c) return vista('Mi cuenta de banco', sub, f);
  return vistaS('banco', ['registrada', 'actualizar'], 'Mi cuenta de banco', sub,
    S('registrada', 'Cuenta registrada', h('div', { class: 'tarjeta' }, h('h2', {}, 'Cuenta registrada'), tarjetaCuenta(c))),
    S('actualizar', 'Actualizar tu cuenta', f));
};

// ---------------------------------------------------------------- vistas: promotora
V.operativo = async () => {
  const [{ items }, div, mias] = await Promise.all([api('GET', `/api/operativos?fecha=${hoy()}`), division(), api('GET', '/api/territorio/mis-provincias')]);
  const lista = tabla([{ t: 'Centro', v: (o) => o.centro }, { t: 'Municipio', v: (o) => o.municipio }, { t: 'Provincia', v: (o) => o.provincia }], items, ['Aún no registras operativos hoy', 'Registra el centro donde estás para empezar a cargar recetas.']);
  const titulo = h('h2', { style: 'margin:1.5rem 0 .75rem;font-size:1.2rem' }, 'Operativos de hoy');
  if (!mias.items.length) return vista('Operativo de hoy', 'Registra cada centro donde trabajas hoy. Luego cargas las recetas de ese centro.',
    h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Aún no tienes zona asignada'), 'Pide a tu supervisor que te asigne las provincias y municipios que visitas. Luego podrás registrar tus operativos.'), titulo, lista);
  // Solo las provincias de su zona y, en cada una, sus municipios (todos si la zona tiene la provincia completa).
  const munsDe = (p) => { const z = mias.municipios?.[p]; return (z?.length ? z : div.municipios[p] ?? []).slice().sort((a, b) => a.localeCompare(b, 'es')); };
  const provs = mias.items.slice().sort((a, b) => a.localeCompare(b, 'es'));
  const cProv = campo('provincia', 'Provincia', { options: provs.map((p) => ({ value: p, label: p })), required: true, placeholder: 'Elige la provincia', value: provs.length === 1 ? provs[0] : '' });
  const cMun = campo('municipio', 'Municipio', { options: [], required: true, placeholder: 'Primero elige la provincia' });
  const cCentro = campo('centro', 'Centro de salud', { required: true, autocomplete: 'off', placeholder: 'Escribe o elige el centro' });
  const sProv = cProv.querySelector('select'); const sMun = cMun.querySelector('select'); const iCentro = cCentro.querySelector('input');
  const dl = h('datalist', { id: `centros-${Math.random().toString(36).slice(2, 7)}` }); iCentro.setAttribute('list', dl.id); cCentro.append(dl);
  let turnoC = 0;
  const cargarCentros = async () => {
    const t = ++turnoC; dl.replaceChildren();
    if (!sProv.value || !sMun.value) return;
    try {
      const r = await api('GET', `/api/territorio/establecimientos?${new URLSearchParams({ provincia: sProv.value, municipio: sMun.value })}`);
      if (t !== turnoC) return;
      dl.replaceChildren(...r.items.filter((x) => x.tipo !== 'farmacia').map((x) => h('option', { value: x.nombre })));
    } catch { /* sin sugerencias: se escribe a mano */ }
  };
  const pintarMuns = () => {
    const ms = sProv.value ? munsDe(sProv.value) : [];
    sMun.replaceChildren(h('option', { value: '' }, sProv.value ? 'Elige el municipio' : 'Primero elige la provincia'), ...ms.map((m) => h('option', { value: m }, m)));
    sMun.disabled = !sProv.value;
    if (ms.length === 1) sMun.value = ms[0];
    cargarCentros();
  };
  sProv.addEventListener('change', pintarMuns); sMun.addEventListener('change', cargarCentros);
  pintarMuns();
  const boton = h('button', { class: 'btn', type: 'submit' }, 'Registrar operativo');
  const form = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, '¿Dónde estás trabajando hoy?'),
    h('p', { class: 'hint' }, 'Solo aparecen las provincias y municipios de tu zona.'),
    h('div', { class: 'form-fila' }, cProv, cMun, cCentro),
    h('div', { class: 'acciones' }, boton));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(form, boton, () => api('POST', '/api/operativos', { provincia: sProv.value, municipio: sMun.value, centro: iCentro.value }));
    if (r) location.hash = '#receta';
  });
  return vista('Operativo de hoy', 'Registra cada centro donde trabajas hoy. Luego cargas las recetas de ese centro.', form, titulo, lista);
};
/**
 * Paciente por teléfono o por nombre. Con el teléfono, si ya existe, su nombre se llena solo.
 * Con el nombre (desde 3 letras) aparecen los pacientes ya registrados; al elegir uno se llena su teléfono
 * (oculto salvo los 4 últimos) y la receta se suma a su historial sin duplicarlo.
 */
function buscadorPaciente(inTel, inNom, nota) {
  let elegido = null; let qTel = 0; let qNom = 0; let opciones = []; let activo = -1;
  const lista = h('ul', { class: 'pac-sugerencias', role: 'listbox', hidden: true, id: `pac-${Math.random().toString(36).slice(2)}` });
  inNom.setAttribute('autocomplete', 'off'); inNom.setAttribute('role', 'combobox'); inNom.setAttribute('aria-autocomplete', 'list'); inNom.setAttribute('aria-controls', lista.id); inNom.setAttribute('aria-expanded', 'false');
  inNom.parentElement.classList.add('pac-caja'); inNom.insertAdjacentElement('afterend', lista);
  const cerrar = () => { lista.hidden = true; inNom.setAttribute('aria-expanded', 'false'); activo = -1; };
  const marcar = () => [...lista.children].forEach((li, i) => { li.setAttribute('aria-selected', String(i === activo)); if (i === activo) inNom.setAttribute('aria-activedescendant', li.id); });
  const soltar = () => { if (!elegido) return; elegido = null; inTel.readOnly = false; inTel.value = ''; inTel.classList.remove('paciente-conocido'); nota.textContent = ''; };
  const elegir = (p) => {
    elegido = p; inNom.value = p.nombre; inTel.value = p.telefono; inTel.readOnly = true; inTel.classList.add('paciente-conocido');
    nota.replaceChildren(`Paciente ya registrado, con ${fmtN.format(p.recetas)} receta(s)${p.ultima ? `, la última el ${fecha(p.ultima)}` : ''}. Su teléfono ya está guardado; esta receta se suma a su historial. `,
      h('button', { type: 'button', class: 'btn-enlace', onclick: () => { soltar(); inNom.value = ''; inNom.focus(); } }, 'Es otra persona'));
    cerrar();
  };
  inNom.addEventListener('input', async () => {
    if (elegido) soltar();
    if (inTel.readOnly) return; // el teléfono ya identificó al paciente
    const q = inNom.value.trim(); const k = ++qNom;
    if (q.length < 3) { cerrar(); return; }
    try {
      const { pacientes } = await api('GET', `/api/pacientes?nombre=${encodeURIComponent(q)}`);
      if (k !== qNom) return;
      opciones = pacientes; activo = -1;
      lista.replaceChildren(...pacientes.map((p, i) => h('li', { role: 'option', id: `${lista.id}-${i}`, 'aria-selected': 'false', onmousedown: (e) => { e.preventDefault(); elegir(p); } },
        h('strong', {}, p.nombre), h('span', {}, `Tel. ${p.telefono} · ${fmtN.format(p.recetas)} receta(s)${p.municipio ? ` · ${p.municipio}` : ''}`))));
      lista.hidden = !pacientes.length; inNom.setAttribute('aria-expanded', String(!!pacientes.length));
      if (!pacientes.length && !String(inTel.value).replace(/\D/g, '')) nota.textContent = 'Paciente nuevo: escribe también su teléfono.';
      else if (pacientes.length) nota.textContent = 'Si es uno de estos pacientes, elígelo: su teléfono se llena solo.';
    } catch { cerrar(); }
  });
  inNom.addEventListener('keydown', (e) => {
    if (lista.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); activo = Math.min(opciones.length - 1, activo + 1); marcar(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); activo = Math.max(0, activo - 1); marcar(); }
    else if (e.key === 'Enter' && activo >= 0) { e.preventDefault(); elegir(opciones[activo]); }
    else if (e.key === 'Escape') cerrar();
  });
  inNom.addEventListener('blur', () => setTimeout(cerrar, 120));
  inTel.addEventListener('input', async () => {
    if (elegido) return;
    const d = String(inTel.value).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); const k = ++qTel;
    if (d.length < 10) { if (inNom.readOnly) { inNom.readOnly = false; inNom.value = ''; inNom.classList.remove('paciente-conocido'); nota.textContent = ''; } return; }
    try {
      const { paciente } = await api('GET', `/api/pacientes?telefono=${d}`);
      if (k !== qTel) return;
      if (paciente) { inNom.value = paciente.nombre; inNom.readOnly = true; inNom.classList.add('paciente-conocido'); cerrar(); nota.textContent = `Paciente ya registrado, con ${fmtN.format(paciente.recetas)} receta(s). Esta receta se suma a su historial; no se duplica su contacto.`; }
      else { if (inNom.readOnly) { inNom.readOnly = false; inNom.value = ''; inNom.classList.remove('paciente-conocido'); } nota.textContent = 'Paciente nuevo: escribe su nombre.'; }
    } catch { /* se puede escribir el nombre igual */ }
  });
  return {
    valor: () => (elegido ? { id: elegido.id } : { telefono: inTel.value, nombre: inNom.value }),
    conocido: () => Boolean(elegido) || inNom.readOnly,
    reiniciar: () => { elegido = null; inTel.readOnly = false; inNom.readOnly = false; inTel.value = ''; inNom.value = ''; inTel.classList.remove('paciente-conocido'); inNom.classList.remove('paciente-conocido'); nota.textContent = ''; cerrar(); },
  };
}

V.receta = async () => {
  if (yo.role === 'medico') return recetaMedico();
  const [ops, meds] = await Promise.all([api('GET', '/api/operativos'), api('GET', '/api/catalogo/medicos')]);
  // Nada es obligatorio al subir: el operativo, el médico, el lugar y el paciente se pueden poner después (se le recuerda).
  const recientes = ops.items.filter((o) => o.fecha >= new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)).reverse();
  const opcionesOp = [{ value: '', label: 'Sin operativo (lo pones después)' }, ...recientes.map((o) => ({ value: o.id, label: `${o.centro}, ${o.municipio} (${fecha(o.fecha)})` }))];
  const ed = lineasEditor({ conMonto: false }); await ed.init();
  if (!ed.hayMeds()) return vista('Cargar receta', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no hay medicamentos en el catálogo'), 'La gerencia debe agregarlos primero.'));
  const opcionesMedico = () => meds.items.map((m) => ({ value: m.id, label: `${m.nombre}, ${m.especialidad}${m.estado === 'pendiente' ? ' (por validar)' : ''}` }));
  let selMedico = campo('medicoId', 'Médico que prescribió', { options: opcionesMedico(), placeholder: 'Elige el médico' }, '(opcional)');
  const nuevoMed = h('details', { class: 'tarjeta', style: 'background:var(--canvas)' }, h('summary', { style: 'cursor:pointer;font-weight:600;color:var(--marino)' }, '¿El médico no está en la lista? Agrégalo'),
    h('div', { class: 'form-fila', style: 'margin-top:1rem' }, campo('m_nombre', 'Nombre del médico'), campo('m_especialidad', 'Especialidad'), campo('m_centro', 'Centro', {}, '(opcional)')));
  const foto = campo('adjunto', 'Foto de la receta', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf', capture: 'environment' }, '(opcional, hasta 5 MB)');
  const boton = h('button', { class: 'btn', type: 'submit' }, 'Guardar receta');
  const alertas = h('div', {});
  // Paciente: el teléfono lo identifica. Si ya existe, el nombre se completa solo y no se duplica.
  const fTel = campo('paciente.telefono', 'Teléfono del paciente', { type: 'tel', inputmode: 'tel', autocomplete: 'off' }, '(opcional)');
  const fNom = campo('paciente.nombre', 'Nombre del paciente', { autocomplete: 'off' }, '(opcional)');
  const pacNota = h('p', { class: 'hint paciente-nota', 'aria-live': 'polite' }, 'Escribe primero el teléfono: si el paciente ya está registrado, su nombre aparece solo.');
  const inTel = fTel.querySelector('input'); const inNom = fNom.querySelector('input');
  const pac = buscadorPaciente(inTel, inNom, pacNota);
  const reiniciarPaciente = () => { pac.reiniciar(); pacNota.textContent = 'Escribe el teléfono o el nombre: si el paciente ya está registrado, sus datos aparecen solos.'; };
  pacNota.textContent = 'Escribe el teléfono o el nombre: si el paciente ya está registrado, sus datos aparecen solos.';
  const pacBloque = h('div', {}, h('h2', {}, 'Paciente'), h('div', { class: 'form-fila' }, fTel, fNom), pacNota);
  const form = h('form', { class: 'tarjeta', novalidate: true },
    campo('operativoId', 'Operativo', { options: opcionesOp, value: recientes[0]?.id ?? '' }, '(opcional)'),
    selMedico, nuevoMed, pacBloque,
    h('h2', {}, 'Medicamentos recetados'), h('p', { class: 'error', dataset: { for: 'items' } }), ed.el, h('div', { class: 'acciones' }, ed.boton),
    foto, h('div', { class: 'acciones' }, boton));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(form, boton, async () => {
      let medicoId = form.medicoId.value;
      if (nuevoMed.open && form.m_nombre.value.trim()) {
        const op = recientes.find((o) => o.id === form.operativoId.value) ?? {};
        const m = await api('POST', '/api/catalogo/medicos', { nombre: form.m_nombre.value, especialidad: form.m_especialidad.value, centro: form.m_centro.value || op.centro, provincia: op.provincia ?? yo.province, municipio: op.municipio })
          .catch((err) => { throw Object.assign(err, { fields: Object.fromEntries(Object.entries(err.fields ?? {}).map(([k, v]) => [`m_${k}`, v])) }); });
        medicoId = m.item.id; meds.items.push(m.item);
      }
      let adjunto;
      const file = form.adjunto.files[0];
      if (file) {
        if (file.size > 5 * 1024 * 1024) throw new ApiError(413, { error: 'La foto no puede pasar de 5 MB.', fields: { adjunto: 'Archivo demasiado grande.' } });
        const b64 = await new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = ko; fr.readAsDataURL(file); });
        adjunto = { nombre: file.name, tipo: file.type, base64: b64 };
      }
      const pv = pac.valor(); const conPac = pv.id || String(pv.telefono ?? '').replace(/\D/g, '') || String(pv.nombre ?? '').trim();
      return api('POST', '/api/recetas', { operativoId: form.operativoId.value || undefined, medicoId: medicoId || undefined, items: ed.valores().filter((l) => l.medicamentoId), adjunto, ...(conPac ? { paciente: pv } : {}) });
    });
    if (r) {
      const faltan = faltanTexto(r.receta);
      estado(form.querySelector('.aviso'), 'ok', `${r.paciente?.nuevo === false ? `Receta guardada y sumada a ${r.paciente.nombre}.` : 'Receta guardada.'}${faltan ? ` Te falta ${faltan}: complétalo después en Mis recetas.` : ''}`);
      reiniciarPaciente();
      alertas.replaceChildren(...r.alertas.filter((a) => a.estado !== 'ok').map((a) => h('div', { class: `aviso ${a.estado === 'alerta' ? 'error' : ''}` },
        a.estado === 'alerta' ? `Alerta: en ${a.municipio} ya se recetaron ${fmtN.format(a.recetado)} unidades de ${a.medicamento} y las farmacias de la zona tienen ${fmtN.format(a.disponible)}. Coordina compra con el vendedor.` : `${a.medicamento}: ${a.mensaje}`)));
      form.adjunto.value = ''; ed.el.replaceChildren(); ed.boton.click();
      if (nuevoMed.open) { nuevoMed.open = false; const nuevo = campo('medicoId', 'Médico que prescribió', { options: opcionesMedico(), placeholder: 'Elige el médico' }, '(opcional)'); selMedico.replaceWith(nuevo); selMedico = nuevo; }
    }
  });
  // Varias por foto: cada foto es una fila con su médico, su paciente y sus medicamentos.
  const selOp = campo('opMasivo', 'Operativo de estas recetas', { options: opcionesOp, value: recientes[0]?.id ?? '' }, '(opcional)');
  const listaMed = meds.items.filter((m) => m.estado !== 'inactivo').sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const catMed = { items: meds.items.filter((m) => m.estado !== 'inactivo'), especialidades: meds.especialidades ?? [] };
  const opElegido = () => recientes.find((o) => o.id === selOp.querySelector('select').value) ?? {};
  const extrasReceta = () => {
    const med = selectorMedico(catMed, { ubicacion: () => ({ operativoId: opElegido().id }), preferir: opElegido });
    const est = selectorEstablecimiento({ preferir: opElegido });
    enlazarMedicoEst(med, est, catMed);
    const tel = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '809-000-0000', 'aria-label': 'Teléfono del paciente' });
    const nom = h('input', { autocomplete: 'off', placeholder: 'Nombre del paciente', 'aria-label': 'Nombre del paciente' });
    const nota = h('small', { class: 'hint pac-nota' }, 'Médico, lugar y paciente: opcionales. Si no los tienes ahora, ponlos después.');
    const lNom = h('label', {}, h('span', {}, 'Nombre del paciente (opcional)'), nom);
    const nodos = h('div', { class: 'cm-extras' }, ...med.nodos, ...est.nodos, h('label', {}, h('span', {}, 'Teléfono del paciente (opcional)'), tel), lNom, nota);
    const pac = buscadorPaciente(tel, nom, nota);
    const conPac = () => pac.valor().id || String(tel.value).replace(/\D/g, '') || nom.value.trim();
    return {
      nodos,
      valores: () => ({ medico: med, paciente: conPac() ? pac.valor() : null, establecimientoId: est.valor() }),
      // Solo se revisa lo que se empezó a escribir: el paciente, si se puso, debe quedar completo.
      valido: () => med.valido() ?? (!conPac() || pac.valor().id ? null : String(tel.value).replace(/\D/g, '').length < 10 ? 'Escribe el teléfono completo del paciente, o deja los dos campos del paciente vacíos.' : !pac.conocido() && nom.value.trim().length < 3 ? 'Escribe el nombre del paciente.' : null),
    };
  };
  const cmR = cargaMasiva({
    nombre: 'receta', meds: await medicamentos(), conPrecio: false, etiquetaCant: 'Cantidad indicada', extras: extrasReceta, medsOpcional: true,
    notaOpcional: 'Puedes enviar solo la foto. El operativo, el médico, el lugar, el paciente y los medicamentos los completas después en Mis recetas; el sistema te lo recordará hasta que estén completos.',
    arriba: h('div', {}, h('div', { class: 'form-fila' }, selOp), h('p', { class: 'hint' }, '¿El médico no está en la lista? Elige "No está en la lista" y escribe su nombre, apellido y especialidad. Queda guardado para la próxima vez.')),
    enviar: async ({ items, foto, huella, dhash, extras }) => api('POST', '/api/recetas', { operativoId: selOp.querySelector('select').value || undefined, medicoId: (await extras.medico.valor()) || undefined, establecimientoId: extras.establecimientoId || undefined, ...(extras.paciente ? { paciente: extras.paciente } : {}), items, adjunto: foto, fotoHuella: huella, fotoDhash: dhash }),
  });
  return vistaS('receta', ['fotos', 'una'], 'Cargar recetas', 'Sube todas las fotos de las prescripciones de una vez, o regístralas una por una. Ningún dato es obligatorio ahora: lo que falte lo completas después.',
    S('fotos', 'Varias por foto', cmR.el), S('una', 'Una por una', alertas, form));
};
/**
 * Cargar recetas del médico: el médico de cada receta es él (nombre, apellido y especialidad, sin buscarlo).
 * Solo si la prescribió otro médico lo cambia. El paciente es opcional. Todas van a revisión.
 */
async function recetaMedico() {
  const [perfil, cat, meds] = await Promise.all([api('GET', '/api/medico/perfil'), api('GET', '/api/catalogo/medicos').catch(() => ({ items: [], especialidades: [] })), medicamentos()]);
  const yoMed = perfil.item;
  if (!yoMed) return vista('Cargar recetas', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Tu ficha de médico no está lista'), 'Pide a la gerencia que revise tu cuenta.'));
  const lugares = yoMed.lugares ?? [];
  const catMed = { items: cat.items.filter((m) => m.estado !== 'inactivo' && m.estado !== 'rechazado' && m.id !== yoMed.id), especialidades: cat.especialidades ?? perfil.especialidades ?? [] };
  const yoTxt = `${yoMed.tratamiento ? `${yoMed.tratamiento} ` : ''}${yoMed.nombre}, ${yoMed.especialidad}`;
  const selLugar = campo('lugarMed', 'Lugar donde recetaste', { options: lugares.map((l) => ({ value: l.establecimientoId, label: `${l.nombre}, ${l.municipio}` })), value: lugares[0]?.establecimientoId });
  const lugarElegido = () => lugares.find((l) => l.establecimientoId === selLugar.querySelector('select').value) ?? lugares[0] ?? {};
  const extras = () => {
    // El médico es él; solo se despliega para elegir a otro si la receta no fue suya.
    const med = selectorMedico(catMed, { yo: `Yo: ${yoTxt}`, ubicacion: () => ({ provincia: lugarElegido().provincia, municipio: lugarElegido().municipio }), preferir: lugarElegido });
    // Por defecto, el médico que la carga; se despliega solo si la prescribió otro.
    const otro = h('div', { class: 'med-yo' }, h('span', { class: 'med-yo-etq' }, 'Médico'), h('strong', {}, yoTxt),
      h('details', { class: 'med-otro' }, h('summary', {}, '¿La prescribió otro médico? Cámbialo'), ...med.nodos));
    const tel = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '809-000-0000', 'aria-label': 'Teléfono del paciente' });
    const nom = h('input', { autocomplete: 'off', placeholder: 'Nombre del paciente', 'aria-label': 'Nombre del paciente' });
    const nota = h('small', { class: 'hint pac-nota' }, 'Paciente: opcional.');
    const nodos = h('div', { class: 'cm-extras' }, otro, h('label', {}, h('span', {}, 'Teléfono del paciente (opcional)'), tel), h('label', {}, h('span', {}, 'Nombre del paciente (opcional)'), nom), nota);
    const pac = buscadorPaciente(tel, nom, nota);
    const conPac = () => pac.valor().id || String(tel.value).replace(/\D/g, '') || nom.value.trim();
    return {
      nodos,
      valores: () => ({ medico: med, paciente: conPac() ? pac.valor() : null }),
      valido: () => med.valido() ?? (!conPac() || pac.valor().id ? null : String(tel.value).replace(/\D/g, '').length < 10 ? 'Escribe el teléfono completo del paciente, o deja los dos campos del paciente vacíos.' : !pac.conocido() && nom.value.trim().length < 3 ? 'Escribe el nombre del paciente.' : null),
    };
  };
  const cm = cargaMasiva({
    nombre: 'receta', meds, conPrecio: false, etiquetaCant: 'Cantidad indicada', extras, fechaReceta: true, medsOpcional: true, sinMeds: true,
    fechaMin: `${hoy().slice(0, 7)}-01`, // el mes que ya cerró no recibe recetas
    notaOpcional: 'Solo sube la foto. FERSUAZ revisa cada receta y registra los medicamentos.',
    arriba: h('div', {}, h('div', { class: 'form-fila' }, selLugar), h('p', { class: 'hint' }, `Cada receta lleva tu nombre (${yoTxt}). Solo se cargan recetas de este mes: cuando el mes cierra, ya no se reciben. Las fotos repetidas se rechazan. Todas pasan a revisión antes de contar para tu aporte.`)),
    enviar: async ({ items, foto, huella, dhash, fecha: f, extras: x }) => api('POST', '/api/recetas', { establecimientoId: lugarElegido().establecimientoId, fecha: f, medicoId: (await x.medico.valor()) || undefined, ...(x.paciente ? { paciente: x.paciente } : {}), items, adjunto: foto, fotoHuella: huella, fotoDhash: dhash }),
  });
  return vista('Cargar recetas', 'Sube todas las fotos de tus prescripciones de una vez. FERSUAZ verifica los medicamentos de cada una.', cm.el);
}
const ESTADO_RECETA = { pendiente: 'En revisión', aprobada: 'Aprobada', rechazada: 'Declinada' };

/** Inventario de mi zona: stock que bajan los vouchers, lo recetado en la zona y lo que falta por vender, por farmacia.
 *  El vendedor lo revisa antes de llegar a cada cliente. Lo cuentan la promotora, el visitador, el vendedor y el PVC. */
V.invZona = async () => {
  const mes = new URLSearchParams(location.hash.split('?')[1]).get('mes') || mesActual();
  const [r, ms] = await Promise.all([api('GET', `/api/inventario/zona?mes=${mes}`), medicamentos()]);
  const gestion = !['representante'].includes(yo.role);
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  const n = (x) => x == null ? '—' : fmtN.format(x);
  const fs = r.farmacias;
  const conAlerta = fs.filter((f) => f.items.some((i) => i.alerta === 'alerta'));
  const porAct = fs.filter((f) => f.porActualizar);
  const falta = r.alertas.reduce((s, a) => s + a.falta, 0);
  const contar = async (f) => {
    const filas = ms.filter((m) => m.activo !== false).map((m) => {
      const it = f.items.find((i) => i.medicamentoId === m.id);
      const inp = h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', class: 'inv-num', 'aria-label': `Unidades de ${m.nombre}` });
      return { m, inp, el: h('tr', {}, h('td', {}, m.nombre, it?.stock != null ? sub(`Esperado por vouchers: ${n(it.stock)}`) : null), h('td', {}, inp)) };
    });
    const err = h('p', { class: 'error', role: 'alert' });
    const dlg = dialogoPR(`Contar inventario: ${f.nombre}`, [h('p', { class: 'vista-sub' }, 'Escribe las unidades que hay hoy en el anaquel. Deja en blanco lo que no contaste.'),
      h('table', { class: 'tabla' }, h('thead', {}, h('tr', {}, h('th', {}, 'Medicamento'), h('th', {}, 'Unidades hoy'))), h('tbody', {}, ...filas.map((x) => x.el))), err], { ok: 'Guardar conteo', ancho: true });
    dlg.d.querySelector('form').addEventListener('submit', async (e) => {
      if (e.submitter?.value !== 'ok') return;
      e.preventDefault();
      const items = filas.filter((x) => x.inp.value !== '').map((x) => ({ medicamentoId: x.m.id, unidades: Number(x.inp.value) }));
      if (!items.length) { err.textContent = 'Escribe las unidades de al menos un medicamento.'; return; }
      try { await api('POST', '/api/inventario/conteo', { farmaciaId: f.id, items }); dlg.d.close('ok'); router(); }
      catch (x) { err.textContent = x.message; }
    });
    filas[0]?.inp.focus();
  };
  const tarjeta = (f) => h('li', { class: `tarjeta inv-f${f.items.some((i) => i.alerta === 'alerta') ? ' inv-alerta' : ''}` },
    h('div', { class: 'inv-cab' },
      h('div', {}, h('h3', {}, f.nombre), sub([f.sector, f.municipio, f.provincia].filter(Boolean).join(', '))),
      h('div', { class: 'inv-estado' },
        f.porActualizar ? h('span', { class: 'chip pendiente' }, f.ultimoConteo ? `Por actualizar: ${f.diasSinContar} días sin contar` : 'Por actualizar: nunca contada')
          : h('span', { class: 'chip ok' }, `✓ Contada ${fecha(f.ultimoConteo)}`),
        h('button', { class: 'btn btn-peq', type: 'button', onclick: () => contar(f) }, 'Contar inventario'))),
    f.items.length ? h('div', { class: 'tabla-envoltura' }, h('table', { class: 'tabla' },
      h('thead', {}, h('tr', {}, ...['Medicamento', 'Último conteo', 'Colocado en el mes', 'Rotó con voucher', 'Stock hoy', 'Recetado en la zona', 'Falta por vender'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, ...f.items.map((i) => h('tr', {},
        h('td', {}, i.medicamento),
        h('td', {}, i.conteo ? [n(i.conteo.unidades), sub(fecha(i.conteo.fecha)), sub(`${i.conteo.porNombre}${i.conteo.porPosicion ? `, ${i.conteo.porPosicion}` : ''}`)] : h('span', { style: 'color:var(--texto-2)' }, 'Sin conteo')),
        h('td', {}, n(i.colocadoMes)),
        h('td', {}, n(i.vendidoMes)),
        h('td', {}, n(i.stock), i.sinVoucher ? sub(`${n(i.sinVoucher)} vendidas sin voucher`) : null),
        h('td', {}, n(i.recetadoZona)),
        h('td', {}, i.alerta === 'alerta' ? h('span', { class: 'chip alerta' }, `⚠ Faltan ${n(i.faltaPorVender)}`) : i.stock == null ? h('span', { class: 'chip pendiente' }, 'Falta contar') : h('span', { class: 'chip ok' }, '✓ Al día'))))))) 
      : h('p', { class: 'vista-sub' }, 'Todavía no hay conteo, recetas ni vouchers de esta farmacia. Cuenta el inventario en tu próxima visita.'));
  const alertas = r.alertas.filter((a) => a.estado === 'alerta');
  return vista('Inventario de mi zona', gestion ? 'Inventario de todas las farmacias, cruzado con recetas y vouchers.' : 'Antes de llegar a cada farmacia, mira qué tiene, qué rotó con voucher y qué falta por vender según lo recetado en la zona.',
    filtroMes(mes, 'invZona'),
    h('dl', { class: 'rejilla kpis' }, kpi('Farmacias', n(fs.length)), kpi('Con alerta', n(conAlerta.length), 'recetas sin convertir en ventas'), kpi('Unidades por vender', n(falta), 'según lo recetado'), kpi('Por actualizar', n(porAct.length), `${r.diasPorActualizar} días o más sin contar`)),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Alertas de la zona'),
      h('p', { class: 'vista-sub' }, 'Los vouchers bajan el stock. Lo recetado dice cuánto debió venderse: si se recetó más de lo vendido y aún hay stock, esas unidades faltan por vender.'),
      tabla([
        { t: 'Medicamento', v: (a) => a.medicamento },
        { t: 'Municipio', v: (a) => [a.municipio, sub(a.provincia)] },
        { t: 'Recetado', v: (a) => n(a.recetado) },
        { t: 'Vendido con voucher', v: (a) => n(a.vendido) },
        { t: 'Stock hoy', v: (a) => n(a.stock) },
        { t: 'Falta por vender', v: (a) => h('span', { class: 'chip alerta' }, `⚠ ${n(a.falta)}`) },
        { t: 'Sin voucher', v: (a) => a.sinVoucher ? n(a.sinVoucher) : '—' },
      ], alertas, ['Sin alertas este mes', 'Lo recetado en la zona ya se convirtió en ventas, o no hay stock pendiente.'])),
    fs.length ? listaFiltrable(fs, tarjeta, { clase: 'inv-lista', buscar: 'Buscar farmacia o medicamento…', texto: (f) => [f.nombre, f.municipio, f.sector, ...f.items.map((i) => i.medicamento)].join(' '),
      filtros: [['Municipio', (f) => f.municipio], ['Estado', (f) => f.items.some((i) => i.alerta === 'alerta') ? 'Con alerta' : f.porActualizar ? 'Por actualizar' : 'Al día']] })
      : h('div', { class: 'tarjeta vacio' }, h('h2', {}, 'No hay farmacias en tu zona'), h('p', {}, gestion ? 'Agrega farmacias en Catálogo.' : 'Pide a tu supervisor que configure tu zona o agregue las farmacias.')));
};

// ---------------------------------------------------------------- Desempeño Comercial: territorios y equipos
const lugaresTxt = (ls) => (ls?.length ? ls.map((l) => (l.municipios?.length ? `${l.municipios.join(', ')} (${l.provincia})` : l.provincia)).join('; ') : 'Sin provincia');
const POS_CORTA = { Vendedor: 'Vendedor', Visitador: 'Visitador', Promotora: 'Promotora', PVC: 'PVC' };
/** Lista de los 19 territorios del reporte de ventas con su equipo (gestión). */
V.desTerritorios = async () => {
  const r = await api('GET', '/api/desempeno/territorios');
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  const iniciar = r.puedeEditar && r.faltan ? h('div', { class: 'tarjeta', style: 'margin-bottom:1rem' }, h('h2', {}, r.items.length ? `Faltan ${r.faltan} territorio(s) del reporte` : 'Crea los territorios del reporte'),
    h('p', {}, 'Se crean T1 a T19 con los nombres del reporte "Logros de Ventas: Territorios" y las provincias y municipios que incluye cada uno. Luego armas el equipo de cada territorio.'),
    h('button', { class: 'btn', type: 'button', onclick: async () => { await api('POST', '/api/desempeno/territorios/iniciar'); router(); } }, 'Crear los territorios del reporte')) : null;
  if (!r.items.length) return vista('Territorios y equipos', null, iniciar ?? h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no hay territorios'), 'La administración o la gerencia los crean.'));
  const tarjeta = (t) => h('li', { class: 'tarjeta dt-terr' },
    h('div', { class: 'dt-cab' }, h('div', {}, h('h2', {}, h('span', { class: 'dt-cod' }, t.codigo), ' ', t.nombre), sub(lugaresTxt(t.lugares))),
      h('span', { class: `chip ${t.estado === 'activo' ? (t.equipo.length ? 'ok' : 'pendiente') : 'anulado'}` }, t.estado !== 'activo' ? 'Inactivo' : t.equipo.length ? `${t.equipo.length} en el equipo` : 'Sin equipo')),
    t.equipo.length ? h('ul', { class: 'dt-equipo' }, t.equipo.map((m) => h('li', { class: m.enZona === 'no' ? 'fuera' : null }, m.nombre, h('small', {}, `${POS_CORTA[m.posicion] ?? m.posicion ?? ''}${m.enZona === 'no' ? ', fuera de su zona' : ''}`)))) : h('p', { class: 'vista-sub', style: 'margin:0' }, 'Nadie ve este territorio todavía, solo la gestión.'),
    t.sugeridos.length && r.puedeEditar ? sub(`Sugeridos por su zona: ${t.sugeridos.map((s) => s.nombre).join(', ')}`) : null,
    h('div', { class: 'acciones', style: 'margin:0' }, h('a', { class: 'btn-sec btn-peq', href: `#desTerritorio?id=${t.id}` }, r.puedeEditar ? 'Ver y editar equipo' : 'Ver equipo')));
  const fuera = r.items.flatMap((t) => t.equipo.filter((m) => m.enZona === 'no').map((m) => `${m.nombre} en ${t.codigo}`));
  const avisoFuera = fuera.length ? h('div', { class: 'aviso', role: 'note', style: 'margin-bottom:1rem' }, h('strong', {}, `${fuera.length} persona(s) en un equipo fuera de su zona: `), fuera.join(', '), '. Siguen viendo ese territorio en su resumen hasta que se quiten del equipo (abre el territorio y usa Quitar).') : null;
  return vista('Territorios y equipos', `Los ${r.items.length} territorios del reporte de ventas. Cada uno lo comparten sus vendedores, visitadores y promotores: todos ven sus resultados y nadie puede cambiarlos.${r.puedeEditar ? '' : ' Tu rol solo consulta.'}`,
    iniciar, avisoFuera,
    listaFiltrable(r.items, tarjeta, { clase: 'inv-lista', buscar: 'Buscar territorio, provincia o persona…', texto: (t) => [t.codigo, t.nombre, lugaresTxt(t.lugares), ...t.equipo.map((m) => m.nombre)].join(' '),
      filtros: [['Equipo', (t) => (t.equipo.length ? 'Con equipo' : 'Sin equipo')], ['Posición', (t) => t.equipo.map((m) => m.posicion), true]] }));
};
/** Un territorio: su equipo, sugeridos, alta y baja con fecha, e historial. */
V.desTerritorio = async () => {
  const id = param('id');
  if (!id) { irA('desTerritorios'); return vista('Territorio', null); }
  const { item: t } = await api('GET', `/api/desempeno/territorios/${id}`);
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  const quitar = async (m) => {
    const fechaI = h('input', { type: 'date', id: 'dt-hasta', value: hoy() < m.desde ? m.desde : hoy(), min: m.desde });
    const motivo = h('input', { id: 'dt-motivo', autocomplete: 'off', placeholder: 'Ej.: cambió de zona' });
    const err = h('p', { class: 'error', role: 'alert' });
    const dlg = dialogoPR(`Quitar a ${m.nombre} de ${t.codigo}`, [h('p', { class: 'hint' }, 'No se borra: queda en el historial con la fecha de salida. Desde el día siguiente deja de ver este territorio.'),
      h('div', { class: 'field' }, h('label', { for: 'dt-hasta' }, 'Último día en el equipo'), fechaI), h('div', { class: 'field' }, h('label', { for: 'dt-motivo' }, 'Motivo (opcional)'), motivo), err], { ok: 'Quitar del equipo' });
    dlg.d.querySelector('form').addEventListener('submit', async (e) => {
      if (e.submitter?.value !== 'ok') return; e.preventDefault();
      try { await api('POST', `/api/desempeno/territorios/${t.id}/equipo/${m.id}/quitar`, { hasta: fechaI.value, motivo: motivo.value }); dlg.d.close('ok'); router(); } catch (x) { err.textContent = x.fields ? Object.values(x.fields).join(' ') : x.message; }
    });
  };
  // Traspasar: otra persona toma su lugar con todo el historial (desde la misma fecha de entrada); la anterior sale hoy.
  const traspasar = async (m) => {
    const sel = h('select', { id: 'dt-nuevo' }, h('option', { value: '' }, 'Elige a quién se le traspasa'), ...t.disponibles.filter((d) => d.representanteId !== m.representanteId).map((d) => h('option', { value: d.representanteId }, `${d.nombre} (${d.posicion})`)));
    const motivo = h('input', { id: 'dt-mot2', autocomplete: 'off', placeholder: 'Ej.: el territorio pertenece a su zona' });
    const err = h('p', { class: 'error', role: 'alert' });
    const dlg = dialogoPR(`Traspasar ${t.codigo} de ${m.nombre}`, [h('p', { class: 'hint' }, `La persona que elijas entra al equipo desde el ${fecha(m.desde)} (la misma fecha que ${m.nombre}), así ve todos los meses del territorio. ${m.nombre} sale hoy y deja de verlo. Todo queda en el historial.`),
      h('div', { class: 'field' }, h('label', { for: 'dt-nuevo' }, 'Nueva persona'), sel), h('div', { class: 'field' }, h('label', { for: 'dt-mot2' }, 'Motivo (opcional)'), motivo), err], { ok: 'Traspasar' });
    dlg.d.querySelector('form').addEventListener('submit', async (e) => {
      if (e.submitter?.value !== 'ok') return; e.preventDefault();
      if (!sel.value) { err.textContent = 'Elige a la nueva persona.'; return; }
      try { await api('POST', `/api/desempeno/territorios/${t.id}/equipo/${m.id}/transferir`, { representanteId: sel.value, motivo: motivo.value }); dlg.d.close('ok'); router(); } catch (x) { err.textContent = x.fields ? Object.values(x.fields).join(' ') : x.message; }
    });
    await dlg.espera;
  };
  const agregar = (repId, desde) => api('POST', `/api/desempeno/territorios/${t.id}/equipo`, { representanteId: repId, desde });
  const equipo = t.equipo.length ? h('ul', { class: 'dt-lista' }, t.equipo.map((m) => h('li', {},
    h('div', {}, h('strong', {}, m.nombre), m.enZona === 'no' ? h('span', { class: 'chip pendiente', style: 'margin-left:.4rem' }, 'Fuera de su zona') : m.enZona === 'sin_zona' ? h('span', { class: 'chip pendiente', style: 'margin-left:.4rem' }, 'Sin zona asignada') : null, sub(`${m.posicion ?? ''}. Desde ${fecha(m.desde)}${m.vigente ? '' : ' (todavía no empieza)'}${m.agregadoPor ? `. Lo agregó ${m.agregadoPor}` : ''}.${m.enZona === 'no' ? ' Su zona ya no incluye ninguna provincia ni municipio de este territorio, pero sigue en el equipo y por eso lo ve en su resumen. Quítalo si ya no le corresponde.' : ''}`)),
    t.puedeEditar ? h('div', { class: 'acciones', style: 'margin:0;flex-wrap:nowrap' }, h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => traspasar(m) }, 'Traspasar'), h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => quitar(m) }, 'Quitar')) : null)))
    : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Sin equipo'), t.puedeEditar ? 'Agrega a los vendedores, visitadores y promotores que comparten este territorio.' : 'La administración arma el equipo.');
  let form = null;
  if (t.puedeEditar) {
    const desde = h('input', { type: 'date', id: 'dt-desde', value: hoy() });
    const sel = h('select', { id: 'dt-rep' }, h('option', { value: '' }, 'Elige la persona'),
      t.sugeridos.length ? h('optgroup', { label: 'Sugeridos por su zona' }, t.sugeridos.map((s) => h('option', { value: s.representanteId }, `${s.nombre} (${s.posicion})`))) : null,
      h('optgroup', { label: 'Todo el equipo comercial' }, t.disponibles.filter((d) => !t.sugeridos.some((s) => s.representanteId === d.representanteId)).map((d) => h('option', { value: d.representanteId }, `${d.nombre} (${d.posicion})`))));
    const b = h('button', { class: 'btn', type: 'submit' }, 'Agregar al equipo');
    form = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Agregar al equipo'),
      h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'dt-rep' }, 'Vendedor, visitador o promotora'), sel), h('div', { class: 'field' }, h('label', { for: 'dt-desde' }, 'Forma parte desde'), desde)),
      t.sugeridos.length ? h('div', { class: 'acciones' }, h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { for (const s of t.sugeridos) await api('POST', `/api/desempeno/territorios/${t.id}/equipo`, { representanteId: s.representanteId, desde: desde.value }); router(); } }, t.sugeridos.length === 1 ? `Agregar a ${t.sugeridos[0].nombre}, sugerida por su zona` : `Agregar a los ${t.sugeridos.length} sugeridos`)) : null,
      h('div', { class: 'acciones' }, b));
    form.addEventListener('submit', async (e) => { e.preventDefault(); if (!sel.value) { aviso('Elige la persona.', 'error'); return; } if (await enviar(form, b, () => agregar(sel.value, desde.value))) router(); });
  }
  const hist = tabla([
    { t: 'Persona', v: (x) => [x.nombre, sub(x.posicion)] },
    { t: 'Desde', v: (x) => fecha(x.desde) }, { t: 'Hasta', v: (x) => (x.hasta ? fecha(x.hasta) : 'Sigue') },
    { t: 'Cambios', v: (x) => [x.agregadoPor ? `Agregó: ${x.agregadoPor}` : '', x.quitadoPor ? sub(`Quitó: ${x.quitadoPor}`) : null, x.motivo ? sub(`Motivo: ${x.motivo}`) : null] },
  ], t.historial, ['Sin cambios todavía', 'Cada alta o salida del equipo aparecerá aquí.']);
  return vista(`${t.codigo} ${t.nombre}`, `Incluye: ${lugaresTxt(t.lugares)}.${t.nota ? ` ${t.nota}` : ''}`,
    h('p', {}, h('a', { href: '#desTerritorios' }, '← Todos los territorios')),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Equipo actual'), h('p', { class: 'vista-sub' }, 'Todos ven los mismos resultados del territorio. El vendedor se mide con todo lo vendido; el visitador y el promotor, solo con los éticos.'), equipo),
    form, h('h2', { style: 'margin-top:1.5rem' }, 'Historial del equipo'), hist);
};
/** Representante: los territorios que comparte. */
V.misTerritorios = async () => {
  const r = await api('GET', '/api/desempeno/territorios');
  return vista('Mis territorios', 'Los territorios del reporte de ventas que compartes con tu equipo. Los resultados aparecen cuando la administración publica el reporte del mes.',
    r.items.length ? listaFiltrable(r.items, (t) => h('li', { class: 'tarjeta dt-terr' }, h('h2', {}, h('span', { class: 'dt-cod' }, t.codigo), ' ', t.nombre), h('p', { class: 'vista-sub', style: 'margin:0' }, lugaresTxt(t.lugares)),
      h('div', { class: 'acciones', style: 'margin:.5rem 0 0' }, h('a', { class: 'btn-sec btn-peq', href: '#miDesempeno' }, 'Ver resultados'))), {
      clase: 'inv-lista', porPagina: 6, buscar: 'Buscar por territorio, provincia o municipio…',
      texto: (t) => [t.codigo, t.nombre, lugaresTxt(t.lugares)].join(' '),
      filtros: [['Provincia', (t) => (t.lugares ?? []).map((l) => l.provincia), true], ['Municipio', (t) => (t.lugares ?? []).flatMap((l) => l.municipios ?? []), true]] })
      : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no tienes territorios'), 'Aparecen los territorios de tu zona, o los del equipo donde te agregue la administración. Si tu zona aún no está asignada, pídesela a tu supervisor.'));
};

/** Desempeño Comercial: carga de reportes mensuales (Excel o PDF) e historial de cargas. */
const EST_REP = { borrador: 'En revisión', publicado: 'Publicado', reemplazado: 'Reemplazado', descartado: 'Descartado' };
const chipRep = (e) => h('span', { class: `chip ${({ publicado: 'aprobado', borrador: 'pendiente', reemplazado: 'anulado', descartado: 'anulado' })[e] ?? ''}` }, EST_REP[e] ?? e);
const nombreMesRep = (p) => new Date(`${p}-15T12:00:00Z`).toLocaleDateString('es-DO', { month: 'long', year: 'numeric', timeZone: 'UTC' });
async function descargarOriginal(r, tipo = 'reportes') {
  try {
    const res = await fetch(`${API}/api/desempeno/${tipo}/${r.id}/original`, { headers: { authorization: `Bearer ${token()}` } });
    if (!res.ok) throw new Error(res.status === 403 ? 'Tu rol no descarga reportes.' : 'No se pudo descargar el archivo original.');
    const url = URL.createObjectURL(await res.blob()); const a = h('a', { href: url, download: r.archivoNombre }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (e) { aviso(e.message, 'error'); }
}
V.desReportes = async () => {
  const r = await api('GET', '/api/desempeno/reportes');
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  let form = null;
  if (r.puedeEditar) {
    const mes = h('input', { type: 'month', id: 'dr-mes', max: hoy().slice(0, 7) });
    const dia = h('input', { type: 'date', id: 'dr-dia', max: hoy() });
    const arch = h('input', { type: 'file', id: 'dr-archivo', accept: '.xls,.xlsx,.pdf,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', required: true });
    const b = h('button', { class: 'btn', type: 'submit' }, 'Cargar y revisar');
    const err = h('p', { class: 'error', role: 'alert' });
    form = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Cargar el reporte del mes'),
      h('p', { class: 'vista-sub' }, 'Arrastra aquí el reporte "Logros de Ventas: Territorios" en Excel (.xls o .xlsx) o PDF, hasta 10 MB. Primero se revisa; nada se publica hasta que lo confirmes y no tenga errores.'),
      h('div', { class: 'field' }, h('span', { class: 'za-etq' }, 'Archivo del reporte'), zonaArchivo(arch)),
      h('p', { class: 'hint' }, 'Durante el mes puedes subir el reporte cada día: cada uno trae las ventas acumuladas y reemplaza al anterior. El sistema lee el mes y el año del reporte; si no trae el día, toma la fecha de hoy (o el último día, si el mes ya cerró).'),
      h('details', { class: 'dr-mes' }, h('summary', {}, '¿Quieres indicar tú el mes o el día del reporte?'),
        h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'dr-mes' }, 'Mes y año (opcional)'), mes, h('p', { class: 'hint' }, 'Si el archivo dice otro mes, se marca como error.')),
          h('div', { class: 'field' }, h('label', { for: 'dr-dia' }, 'Ventas al día (opcional)'), dia, h('p', { class: 'hint' }, 'El día hasta el que llegan las ventas del reporte.')))), err,
      h('div', { class: 'acciones' }, b));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const f = arch.files[0];
      if (!f) { err.textContent = 'Arrastra o elige el archivo del reporte.'; return; }
      if (f.size > 10 * 1024 * 1024) { err.textContent = 'El archivo debe pesar menos de 10 MB.'; return; }
      b.disabled = true; b.textContent = 'Leyendo el archivo…';
      try { const x = await api('POST', '/api/desempeno/reportes', { ...(mes.value ? { periodo: mes.value } : (dia.value ? { periodo: dia.value.slice(0, 7) } : {})), ...(dia.value ? { fecha: dia.value } : {}), archivo: { nombre: f.name, base64: await archivoB64(f) } }); irA('desReporte', { id: x.item.id }); }
      catch (x) { err.textContent = x.message; b.disabled = false; b.textContent = 'Cargar y revisar'; }
    });
  }
  const hist = tabla([
    { t: 'Período', v: (x) => [nombreMesRep(x.periodo), sub(`Versión ${x.version}${x.resumen?.fecha ? `. Ventas al ${fecha(x.resumen.fecha.dia)}` : ''}`)] },
    { t: 'Archivo', v: (x) => [x.archivoNombre, sub(`${fmtN.format(Math.round(x.archivoTam / 1024))} KB`)] },
    { t: 'Estado', v: (x) => [chipRep(x.estado), x.resumen?.validaciones?.errores?.length && x.estado === 'borrador' ? sub(`${x.resumen.validaciones.errores.length} error(es)`) : null] },
    { t: 'Cargado', v: (x) => fecha(x.createdAt) },
    { t: '', v: (x) => h('a', { class: 'btn-sec btn-peq', href: `#desReporte?id=${x.id}` }, x.estado === 'borrador' && r.puedeEditar ? 'Revisar' : 'Ver') },
  ], r.items, ['Todavía no se ha cargado ningún reporte', r.puedeEditar ? 'Carga el reporte del mes arriba.' : 'La administración los carga cada mes.']);
  return vista('Carga de reportes', 'Reportes mensuales de ventas por territorio. Cada carga es una versión: publicar una nueva deja la anterior como reemplazada, sin borrarla.', form, h('h2', { style: 'margin-top:1.5rem' }, 'Historial de cargas'), hist);
};
V.desReporte = async () => {
  const id = param('id'); if (!id) { irA('desReportes'); return vista('Reporte', null); }
  const { item: r } = await api('GET', `/api/desempeno/reportes/${id}`);
  const v = r.resumen?.validaciones ?? { errores: [], avisos: [], ok: [] }; const t = r.resumen?.totales ?? {};
  const item = (cls, icono, txt) => h('li', { class: `dr-val ${cls}` }, h('span', { 'aria-hidden': 'true', class: 'dr-ico' }, icono), h('span', {}, txt));
  const n2 = (x) => RD(x ?? 0);
  const acciones = h('div', { class: 'acciones' },
    r.puedePublicar ? h('button', { class: 'btn', type: 'button', onclick: async () => { if (await confirmar(`Publicar ${nombreMesRep(r.periodo)}`, 'Cada equipo verá los resultados de sus territorios y se le avisará. Si después hay que corregir, se sube una versión nueva.', { okTexto: 'Publicar' })) { await api('POST', `/api/desempeno/reportes/${r.id}/publicar`); router(); } } }, `Confirmar y publicar ${nombreMesRep(r.periodo)}`) : null,
    r.puedeEditar && r.estado === 'borrador' ? h('button', { class: 'btn-sec', type: 'button', onclick: async () => { if (await confirmar('Descartar esta carga', 'No se publica. Queda en el historial como descartada.', { okTexto: 'Descartar' })) { await api('POST', `/api/desempeno/reportes/${r.id}/descartar`); irA('desReportes'); } } }, 'Descartar') : null,
    h('button', { class: 'btn-sec', type: 'button', onclick: () => descargarOriginal(r) }, 'Descargar original'));
  const cols = [
    { t: 'Territorio', v: (l) => [h('span', { class: 'dt-cod' }, l.codigo), ' ', l.territorio ?? h('span', { class: 'chip rechazado' }, 'No existe'), h('small', { style: 'display:block;color:var(--texto-2)' }, `En el archivo: ${l.nombreArchivo}`)] },
    { t: 'Venta bruta', v: (l) => n2(l.ventaBruta), num: true }, { t: 'Genérico', v: (l) => n2(l.generico), num: true }, { t: 'Populares', v: (l) => n2(l.populares), num: true },
    { t: 'Suministro', v: (l) => n2(l.suministro), num: true }, { t: 'Nota de crédito', v: (l) => n2(l.notaCredito), num: true },
    { t: 'Neta ética', v: (l) => h('strong', {}, n2(l.netaEtica)), num: true }, { t: 'Neta vendedor', v: (l) => h('strong', {}, n2(l.netaVendedor)), num: true },
    { t: 'Objetivo (archivo)', v: (l) => n2(l.objetivoArchivo), num: true }, { t: 'Calif. (archivo)', v: (l) => l.calificacionArchivo ?? '—' },
  ];
  const f = r.resumen?.fecha;
  const fuenteP = { archivo: 'leído del reporte', nombre: 'leído del nombre del archivo', elegido: 'elegido al cargar' }[r.resumen?.periodoFuente] ?? '';
  const fechaTxt = f ? `Ventas al ${new Date(`${f.dia}T12:00:00Z`).toLocaleDateString('es-DO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} (${({ archivo: 'la dice el reporte', elegida: 'indicada al cargar', carga: 'día en que se subió', cierre: 'cierre del mes' })[f.fuente] ?? ''}). Mes y año ${fuenteP}.${r.resumen?.generado ? ` Generado el ${fecha(r.resumen.generado.slice(0, 10))}.` : ''}` : '';
  return vista(`Reporte de ${nombreMesRep(r.periodo)}`, `Versión ${r.version}. ${r.archivoNombre}. ${fechaTxt}`,
    h('p', {}, h('a', { href: '#desReportes' }, '← Historial de cargas'), ' ', chipRep(r.estado)),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Revisión del archivo'),
      v.errores.length ? h('p', { class: 'error', role: 'alert' }, 'Tiene errores: no se puede publicar. Corrige el archivo y súbelo otra vez.') : null,
      h('ul', { class: 'dr-vals' }, ...v.errores.map((x) => item('mal', '✕', x)), ...v.avisos.map((x) => item('aviso', '!', x)), ...v.ok.map((x) => item('bien', '✓', x)))),
    h('dl', { class: 'rejilla kpis', style: 'margin-top:1rem' }, kpi('Venta bruta', n2(t.bruta)), kpi('Nota de crédito', n2(t.nc)), kpi('Venta neta vendedores', n2(t.netaVendedor), 'Bruta − nota de crédito', { destacada: true }),
      kpi('Venta neta ética', n2(t.netaEtica), 'Visitadores y promotores'), kpi('Objetivos del archivo', n2(t.objetivoArchivo), 'Se usa la meta oficial')),
    acciones, h('h2', { style: 'margin-top:1.5rem' }, 'Territorios identificados'),
    tabla(cols, r.lineas, ['El archivo no trae territorios', 'Revisa que sea el reporte correcto.'], { porPagina: 20, exportar: { nombre: `reporte-${r.periodo}-v${r.version}`, titulo: `Reporte ${nombreMesRep(r.periodo)} v${r.version}` } }));
};

/** Ventas por artículo por pueblo: unidades de cada artículo en cada pueblo (alimenta el avance por medicamento de las metas). */
V.desArticulos = async () => {
  const r = await api('GET', '/api/desempeno/articulos');
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  let form = null;
  if (r.puedeEditar) {
    const mes = h('input', { type: 'month', id: 'da-mes', max: hoy().slice(0, 7) });
    const arch = h('input', { type: 'file', id: 'da-archivo', accept: '.xls,.xlsx,.pdf,application/pdf,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', required: true });
    const b = h('button', { class: 'btn', type: 'submit' }, 'Cargar y revisar');
    const err = h('p', { class: 'error', role: 'alert' });
    form = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Cargar el reporte del mes'),
      h('p', { class: 'vista-sub' }, 'Arrastra aquí el reporte "Ventas por Artículo Por Pueblo" en Excel (.xls o .xlsx) o PDF, hasta 10 MB. Primero se revisa; nada se publica hasta que lo confirmes y no tenga errores.'),
      h('div', { class: 'field' }, h('span', { class: 'za-etq' }, 'Archivo del reporte'), zonaArchivo(arch)),
      h('details', { class: 'dr-mes' }, h('summary', {}, '¿Quieres indicar tú el mes del reporte?'),
        h('div', { class: 'field' }, h('label', { for: 'da-mes' }, 'Mes y año (opcional)'), mes, h('p', { class: 'hint' }, 'El sistema lo lee de la fecha del reporte. Si el archivo dice otro mes, se marca como error.'))), err,
      h('div', { class: 'acciones' }, b));
    form.addEventListener('submit', async (e) => {
      e.preventDefault(); err.textContent = '';
      const f = arch.files[0];
      if (!f) { err.textContent = 'Arrastra o elige el archivo del reporte.'; return; }
      if (f.size > 10 * 1024 * 1024) { err.textContent = 'El archivo debe pesar menos de 10 MB.'; return; }
      b.disabled = true; b.textContent = 'Leyendo el archivo…';
      try { const x = await api('POST', '/api/desempeno/articulos', { ...(mes.value ? { periodo: mes.value } : {}), archivo: { nombre: f.name, base64: await archivoB64(f) } }); irA('desArticulo', { id: x.item.id }); }
      catch (x) { err.textContent = x.message; b.disabled = false; b.textContent = 'Cargar y revisar'; }
    });
  }
  const hist = tabla([
    { t: 'Período', v: (x) => [nombreMesRep(x.periodo), sub(`Versión ${x.version}`)] },
    { t: 'Archivo', v: (x) => [x.archivoNombre, sub(`${fmtN.format(Math.round(x.archivoTam / 1024))} KB`)] },
    { t: 'Artículos', num: true, v: (x) => fmtN.format(x.resumen?.articulos ?? 0) },
    { t: 'Estado', v: (x) => [chipRep(x.estado), x.resumen?.validaciones?.errores?.length && x.estado === 'borrador' ? sub(`${x.resumen.validaciones.errores.length} error(es)`) : null] },
    { t: 'Cargado', v: (x) => fecha(x.createdAt) },
    { t: '', v: (x) => h('a', { class: 'btn-sec btn-peq', href: `#desArticulo?id=${x.id}` }, x.estado === 'borrador' && r.puedeEditar ? 'Revisar' : 'Ver') },
  ], r.items, ['Todavía no se ha cargado ningún reporte', r.puedeEditar ? 'Carga el reporte del mes arriba.' : 'La administración los carga cada mes.']);
  return vista('Ventas por artículo', 'Unidades vendidas de cada artículo en cada pueblo. Cada pueblo cuenta para su territorio, y cada artículo para su medicamento del catálogo: así se ve el avance en unidades de las metas por etapas.',
    form, h('h2', { style: 'margin-top:1.5rem' }, 'Historial de cargas'), hist);
};
V.desArticulo = async () => {
  const id = param('id'); if (!id) { irA('desArticulos'); return vista('Reporte', null); }
  const { item: r } = await api('GET', `/api/desempeno/articulos/${id}`);
  const v = r.resumen?.validaciones ?? { errores: [], avisos: [], ok: [] };
  const item = (cls, icono, txt) => h('li', { class: `dr-val ${cls}` }, h('span', { 'aria-hidden': 'true', class: 'dr-ico' }, icono), h('span', {}, txt));
  const u = (x) => fmtN.format(x);
  const acciones = h('div', { class: 'acciones' },
    r.puedePublicar ? h('button', { class: 'btn', type: 'button', onclick: async () => { if (await confirmar(`Publicar ${nombreMesRep(r.periodo)}`, 'Las metas por etapas mostrarán las unidades vendidas de este mes. Si después hay que corregir, se sube una versión nueva.', { okTexto: 'Publicar' })) { await api('POST', `/api/desempeno/articulos/${r.id}/publicar`); aviso('Listo: reporte publicado.', 'ok'); router(); } } }, 'Publicar') : null,
    r.puedeEditar && r.estado === 'borrador' ? h('button', { class: 'btn-sec', type: 'button', onclick: async () => { if (await confirmar('Descartar esta carga', 'No se publica. Queda en el historial como descartada.', { okTexto: 'Descartar' })) { await api('POST', `/api/desempeno/articulos/${r.id}/descartar`); irA('desArticulos'); } } }, 'Descartar') : null,
    h('button', { class: 'btn-sec', type: 'button', onclick: () => descargarOriginal(r, 'articulos') }, 'Descargar original'));
  // Pueblo → territorio (lo asignado queda para los próximos meses)
  const SIN = '__sin__';
  const selPueblo = (p) => {
    const s = h('select', { 'aria-label': `Territorio de ${p.pueblo}` }, h('option', { value: '' }, 'Elegir territorio…'), h('option', { value: SIN, selected: p.sinTerritorio }, 'Sin territorio (no cuenta para nadie)'),
      ...r.territorios.map((t) => h('option', { value: t.id, selected: t.id === p.territorioId }, t.nombre)));
    s.addEventListener('change', async () => { if (!s.value) return;
      try { await api('POST', '/api/desempeno/articulos/pueblo', { pueblo: p.pueblo, territorioId: s.value === SIN ? null : s.value }); aviso(`Listo: ${p.pueblo} queda asignado para este y los próximos reportes.`, 'ok'); router(); } catch (e) { aviso(e.message, 'error'); } });
    return s;
  };
  const FUENTE = { municipio: 'por su municipio', provincia: 'por su provincia', asignado: 'asignado por la gerencia', varios: 'está en varios territorios', sin_ubicar: 'no se reconoce' };
  const colsP = [
    { t: 'Pueblo (en el archivo)', v: (p) => h('strong', {}, p.pueblo), f: (p) => p.pueblo },
    { t: 'Unidades', num: true, v: (p) => u(p.unidades) },
    { t: 'Territorio', v: (p) => (p.territorioId ? [p.territorio, h('small', { style: 'display:block;color:var(--texto-2)' }, FUENTE[p.fuente] ?? '')] : p.sinTerritorio ? 'Sin territorio' : h('span', { class: 'chip revisar' }, `Sin ubicar: ${FUENTE[p.fuente] ?? ''}`)) },
    ...(r.puedeEditar ? [{ t: 'Cambiar', v: (p) => selPueblo(p) }] : []),
  ];
  const selArt = (a) => {
    const s = h('select', { 'aria-label': `Medicamento de ${a.articulo}` }, h('option', { value: '' }, 'Elegir medicamento…'), h('option', { value: SIN }, 'No es un medicamento del catálogo'),
      ...r.catalogo.map((m) => h('option', { value: m.id, selected: m.id === a.medicamentoId }, m.nombre)));
    s.addEventListener('change', async () => { if (!s.value) return;
      try { await api('POST', '/api/desempeno/articulos/articulo', { articulo: a.articulo, medicamentoId: s.value === SIN ? null : s.value }); aviso('Listo: queda asignado para este y los próximos reportes.', 'ok'); router(); } catch (e) { aviso(e.message, 'error'); } });
    return s;
  };
  const colsA = [
    { t: 'Artículo (en el archivo)', v: (a) => h('strong', {}, a.articulo), f: (a) => a.articulo },
    { t: 'Unidades', num: true, v: (a) => u(a.unidades) },
    { t: 'Medicamento del catálogo', v: (a) => a.medicamento ?? h('span', { class: 'hint' }, a.asignado ? 'No es del catálogo' : 'Sin asignar') },
    ...(r.puedeEditar ? [{ t: 'Cambiar', v: (a) => selArt(a) }] : []),
  ];
  return vista(`Ventas por artículo: ${nombreMesRep(r.periodo)}`, `Versión ${r.version}. ${r.archivoNombre}.${r.resumen?.rango ? ` Del ${fecha(r.resumen.rango.desde)} al ${fecha(r.resumen.rango.hasta)}.` : ''}`,
    h('p', {}, h('a', { href: '#desArticulos' }, '← Historial de cargas'), ' ', chipRep(r.estado)),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Revisión del archivo'),
      v.errores.length ? h('p', { class: 'error', role: 'alert' }, 'Tiene errores: no se puede publicar. Corrige el archivo y súbelo otra vez.') : null,
      h('ul', { class: 'dr-vals' }, ...v.errores.map((x) => item('mal', '✕', x)), ...v.avisos.map((x) => item('aviso', '!', x)),
        ...(r.sinUbicar ? [item('aviso', '!', `${r.sinUbicar} pueblo(s) sin territorio: sus unidades no cuentan para ninguna zona hasta que los asignes abajo.`)] : []),
        ...v.ok.map((x) => item('bien', '✓', x)))),
    h('dl', { class: 'rejilla kpis', style: 'margin-top:1rem' }, kpi('Unidades', u(r.resumen?.unidades ?? 0)), kpi('Artículos', u(r.resumen?.articulos ?? 0)), kpi('Pueblos', u(r.pueblos.length)),
      kpi('Pueblos sin territorio', u(r.sinUbicar), r.sinUbicar ? 'Asígnalos abajo' : 'Todos ubicados', { destacada: Boolean(r.sinUbicar) })),
    acciones,
    h('h2', { style: 'margin-top:1.5rem' }, 'Pueblos y su territorio'),
    h('p', { class: 'hint' }, 'Cada pueblo cuenta para el territorio que lo incluye (Territorios y equipos). Lo que asignes aquí se recuerda para los próximos reportes.'),
    tabla(colsP, r.pueblos, ['El archivo no trae pueblos', ''], { porPagina: 25, buscar: 'Buscar pueblo…' }),
    h('h2', { style: 'margin-top:1.5rem' }, 'Artículos y su medicamento'),
    h('p', { class: 'hint' }, 'Solo cuentan para las metas los artículos que son un medicamento priorizado. Se reconocen por el nombre del catálogo; los demás se pueden asignar a mano.'),
    tabla(colsA, r.articulos, ['El archivo no trae artículos', ''], { porPagina: 25, buscar: 'Buscar artículo…', exportar: { nombre: `ventas-articulos-${r.periodo}-v${r.version}`, titulo: `Ventas por artículo ${nombreMesRep(r.periodo)} v${r.version}` } }));
};

/** Desempeño Comercial: dashboard general (gestión), mi resumen (representante), comparador y metas. */
const CALIF_TXT = { A: 'Muy bueno', B: 'Bueno', C: 'Aprobado', D: 'Deficiente', I: 'Insuficiente' };
const chipCalif = (c) => (c ? h('span', { class: `chip dc-calif dc-${c}` }, `${c}: ${CALIF_TXT[c]}`) : h('span', { class: 'chip' }, 'Sin meta'));
const pctTxt = (n) => (n == null ? 'N/A' : `${n.toLocaleString('es-DO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`);
const chipVar = (f) => (f.variacion == null ? h('span', { class: 'chip' }, 'Sin mes anterior') : f.variacionPct == null && f.variacion !== 0
  ? h('span', { class: `chip dc-var ${f.variacion > 0 ? 'sube' : 'baja'}` }, `${f.variacion > 0 ? '▲' : '▼'} N/A`)
  : h('span', { class: `chip dc-var ${f.tendencia}` }, `${f.tendencia === 'sube' ? '▲' : f.tendencia === 'baja' ? '▼' : '='} ${pctTxt(f.variacionPct)}`));
const RD0 = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}RD$${Math.abs(Math.round(n)).toLocaleString('es-DO')}`);
function selPeriodo(r, ruta, extra = {}) {
  if (!r.periodos.length) return null;
  const s = h('select', { id: 'dc-periodo', 'aria-label': 'Mes' }, r.periodos.map((p) => h('option', { value: p, selected: p === r.periodo }, nombreMesRep(p))));
  s.addEventListener('change', () => irA(ruta, { ...extra, periodo: s.value }));
  return h('div', { class: 'field', style: 'max-width:16rem' }, h('label', { for: 'dc-periodo' }, 'Mes publicado'), s);
}
function selModo(r, ruta) {
  if (!r.gestion) return h('p', { class: 'vista-sub' }, r.modo === 'vendedor' ? 'Como vendedor, tu venta neta es venta bruta − nota de crédito (todo lo vendido en tu zona).' : 'Tu venta neta es la de éticos: bruta − genérico − populares − suministro − nota de crédito.');
  return h('div', { class: 'dc-modo' }, h('span', {}, 'Medir como'), segmentos('Medir como', [['etica', 'Visitador y promotor (solo éticos)'], ['vendedor', 'Vendedor (todo lo vendido)']], r.modo, (v) => irA(ruta, { periodo: r.periodo, ...(r.anterior && ruta === 'desComparador' ? { anterior: r.anterior } : {}), modo: v })));
}
function kpisDes(r) {
  const c = r.consolidado;
  return h('dl', { class: 'rejilla kpis' },
    kpi(r.gestion ? 'Meta del mes' : 'Meta comercial', RD0(c.meta), r.gestion && c.metaGeneral ? `Meta general oficial: ${RD0(c.metaGeneral)}` : 'Suma de tus territorios'),
    kpi('Venta bruta', RD0(c.bruta)), kpi('Deducciones', RD0(c.deducciones), r.modo === 'vendedor' ? 'Solo nota de crédito' : 'Genérico, populares, suministro y NC'),
    kpi('Venta neta', RD0(c.neta), c.variacion == null ? 'Sin mes anterior publicado' : `${c.variacion >= 0 ? '▲' : '▼'} ${pctTxt(c.variacionPct)} vs. ${nombreMesRep(r.anterior)}`, { destacada: true }),
    kpi('Pendiente por lograr', RD0(c.pendiente), c.pendiente != null && c.pendiente <= 0 ? 'Meta lograda' : 'Meta − venta neta'),
    kpi('Cumplimiento', pctTxt(c.cumplimiento), c.calificacion ? `Calificación ${c.calificacion}: ${CALIF_TXT[c.calificacion]}` : 'Falta la meta'),
    ...(r.recetasAprobadas != null ? [kpi('Recetas aprobadas', fmtN.format(r.recetasAprobadas), `Las que cargaste en ${nombreMesRep(r.periodo)}`)] : []));
}
function barrasCumplimiento(filas) {
  const con = filas.filter((f) => f.meta);
  if (!con.length) return h('p', { class: 'vista-sub' }, 'Configura las metas del mes para ver el cumplimiento.');
  const tope = 150;
  return h('div', { class: 'dc-barras', role: 'list' }, con.map((f) => {
    const p = Math.max(0, Math.min(f.cumplimiento ?? 0, tope));
    return h('div', { class: 'dc-barra', role: 'listitem' }, h('span', { class: 'dc-bn', title: f.nombre }, h('strong', {}, f.codigo), ` ${f.nombre}`),
      h('span', { class: 'dc-bt', 'aria-hidden': 'true' }, h('span', { class: `dc-bv ${f.cumplimiento >= 100 ? 'ok' : f.cumplimiento >= 60 ? 'medio' : 'bajo'}`, style: `width:${(p / tope) * 100}%` }), h('span', { class: 'dc-b100', style: `left:${(100 / tope) * 100}%` })),
      h('span', { class: 'dc-bp' }, pctTxt(f.cumplimiento)));
  }));
}
function evolucion(r) {
  if (r.evolucion.length < 1) return null;
  const top = Math.max(...r.evolucion.map((e) => Math.max(e.neta, e.meta ?? 0)), 1) * 1.1;
  return h('section', { class: 'tarjeta' }, h('h2', {}, 'Evolución mensual'),
    h('p', { class: 'vista-sub' }, h('span', { class: 'dc-ley neta' }), ' Venta neta ', h('span', { class: 'dc-ley meta' }), ' Meta del mes'),
    h('div', { class: 'dc-evol', role: 'list' }, r.evolucion.map((e) => h('div', { class: 'dc-ev', role: 'listitem', 'aria-label': `${nombreMesRep(e.periodo)}: venta neta ${RD0(e.neta)}${e.meta ? `, meta ${RD0(e.meta)}` : ''}` },
      h('span', { class: 'dc-evv' }, `${Math.round(e.neta / 1000).toLocaleString('es-DO')} mil`),
      h('span', { class: 'dc-evc' }, h('span', { class: `dc-evb${e.periodo === r.periodo ? ' actual' : ''}`, style: `height:${Math.max(0, (e.neta / top) * 100)}%` }), e.meta ? h('span', { class: 'dc-evm', style: `bottom:${(e.meta / top) * 100}%` }) : null),
      h('span', { class: 'dc-evl' }, new Date(`${e.periodo}-15T12:00:00Z`).toLocaleDateString('es-DO', { month: 'short', timeZone: 'UTC' }))))));
}
const colsDes = (r) => [
  { t: 'Territorio', v: (f) => [h('span', { class: 'dt-cod' }, f.codigo), ' ', f.nombre] },
  { t: 'Venta bruta', v: (f) => RD0(f.bruta), num: true }, { t: 'Deducciones', v: (f) => RD0(f.deducciones), num: true },
  { t: 'Venta neta', v: (f) => h('strong', {}, RD0(f.neta)), num: true }, { t: 'Meta', v: (f) => RD0(f.meta), num: true },
  { t: 'Pendiente', v: (f) => RD0(f.pendiente), num: true }, { t: 'Cumplimiento', v: (f) => pctTxt(f.cumplimiento), num: true },
  { t: 'Calificación', v: (f) => chipCalif(f.calificacion), filtro: true, f: (f) => f.calificacion ?? 'Sin meta' },
  { t: `Vs. ${r.anterior ? nombreMesRep(r.anterior) : 'mes anterior'}`, v: (f) => chipVar(f) },
];
/** "Ventas al 15 de noviembre de 2026" o "Noviembre de 2026 (cierre)". */
const alDiaTxt = (r) => { const d = r.publicado?.alDia; if (!d) return nombreMesRep(r.periodo); const t = new Date(`${d}T12:00:00Z`).toLocaleDateString('es-DO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }); return r.publicado.cierre ? `${nombreMesRep(r.periodo)}, cierre del mes` : `Ventas al ${t}`; };
function sinPublicar(titulo, sub) { return vista(titulo, sub, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no hay resultados publicados'), 'Aparecen cuando la administración publica el reporte del mes.')); }

V.desPanel = async () => {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const r = await api('GET', `/api/desempeno/resultados?${new URLSearchParams({ ...(q.periodo ? { periodo: q.periodo } : {}), ...(q.modo ? { modo: q.modo } : {}) })}`);
  if (!r.periodo) return sinPublicar('Dashboard general', 'Ventas por territorio contra su meta.');
  return vista('Dashboard general', `${alDiaTxt(r)}, versión ${r.publicado?.version ?? '—'}. Los ${r.territorios.length} territorios; la gerencia y la administración ven el total de todas las zonas.${yo.role === 'supervisor' || yo.role === 'finanzas' ? ' Tu rol solo consulta.' : ''}`,
    h('div', { class: 'form-fila' }, selPeriodo(r, 'desPanel', { modo: r.modo })), selModo(r, 'desPanel'), kpisDes(r),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Cumplimiento por territorio'), h('p', { class: 'vista-sub' }, 'Venta neta ÷ meta. La línea marca el 100 %.'), barrasCumplimiento(r.territorios)),
    evolucion(r), h('h2', { style: 'margin-top:1.5rem' }, 'Territorios'),
    tabla(colsDes(r), r.territorios, ['Sin territorios', ''], { porPagina: 20, buscar: 'Buscar territorio…', exportar: { nombre: `desempeno-${r.periodo}-${r.modo}`, titulo: `Desempeño ${nombreMesRep(r.periodo)} (${r.modoTexto})` } }));
};
V.miDesempeno = async () => {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const r = await api('GET', `/api/desempeno/resultados${q.periodo ? `?periodo=${q.periodo}` : ''}`);
  if (!r.territorios.length) return vista('Mi resumen comercial', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no tienes territorios'), 'Aparecen los territorios de tu zona, o los del equipo donde te agregue la administración. Si tu zona aún no está asignada, pídesela a tu supervisor.'));
  if (!r.periodo) return sinPublicar('Mi resumen comercial', `${yo.fullName}. Tus territorios: ${r.territorios.map((t) => `${t.codigo} ${t.nombre}`).join(', ')}.`);
  const tarjeta = (f) => h('article', { class: 'tarjeta dc-zona' }, h('p', { class: 'dc-zc' }, f.codigo), h('h3', {}, f.nombre), f.lugares?.length ? h('p', { class: 'dc-lugares' }, lugaresTxt(f.lugares)) : null,
    h('dl', { class: 'dc-zd' }, h('dt', {}, 'Venta bruta'), h('dd', {}, RD0(f.bruta)), h('dt', {}, 'Deducciones'), h('dd', {}, RD0(f.deducciones)), h('dt', {}, 'Venta neta'), h('dd', {}, h('strong', {}, RD0(f.neta))), h('dt', {}, 'Meta'), h('dd', {}, RD0(f.meta)), h('dt', {}, 'Pendiente'), h('dd', {}, RD0(f.pendiente))),
    h('div', { class: 'acciones', style: 'margin:0' }, chipCalif(f.calificacion), h('span', { class: 'chip' }, pctTxt(f.cumplimiento)), chipVar(f)));
  return vista('Mi resumen comercial', `${yo.fullName}. ${alDiaTxt(r)}. Tus territorios: ${r.territorios.map((t) => `${t.codigo} ${t.nombre}`).join(', ')}.`,
    h('div', { class: 'form-fila' }, selPeriodo(r, 'miDesempeno')), selModo(r, 'miDesempeno'), kpisDes(r),
    ...(r.territorios.length > 1 ? [h('h2', {}, 'Detalle por territorio'), h('div', { class: 'dc-zonas' }, r.territorios.map(tarjeta)), h('section', { class: 'tarjeta' }, h('h2', {}, 'Cumplimiento por territorio'), barrasCumplimiento(r.territorios))] : [h('div', { class: 'dc-zonas' }, r.territorios.map(tarjeta))]),
    evolucion(r), h('p', {}, h('a', { href: `#desComparador?periodo=${r.periodo}` }, 'Comparar con otro mes →')));
};
V.desComparador = async () => {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const base = await api('GET', `/api/desempeno/resultados?${new URLSearchParams({ ...(q.periodo ? { periodo: q.periodo } : {}), ...(q.anterior ? { anterior: q.anterior } : {}), ...(q.modo ? { modo: q.modo } : {}) })}`);
  if (!base.periodo) return sinPublicar('Comparación mensual', null);
  const opts = base.periodos;
  const sA = h('select', { id: 'dc-a' }, opts.filter((p) => p < base.periodo).map((p) => h('option', { value: p, selected: p === base.anterior }, nombreMesRep(p))));
  const sB = h('select', { id: 'dc-b' }, opts.map((p) => h('option', { value: p, selected: p === base.periodo }, nombreMesRep(p))));
  const ir = () => irA('desComparador', { periodo: sB.value, ...(sA.value ? { anterior: sA.value } : {}), ...(base.gestion ? { modo: base.modo } : {}) });
  sA.addEventListener('change', ir); sB.addEventListener('change', ir);
  const c = base.comparacion;
  const filas = base.territorios;
  const max = Math.max(1, ...filas.map((f) => Math.abs(f.variacion ?? 0)));
  // Control segmentado: todos, los que aumentaron, los que disminuyeron o sin variación (filtra gráfica y tabla).
  const grupoDe = (f) => (f.tendencia === 'sube' ? 'sube' : f.tendencia === 'baja' ? 'baja' : 'igual');
  const todasFilas = filas;
  const detalleVar = h('div', { class: 'dc-detalle' });
  const pintarVar = (sel, enfocar = false) => {
    const filas = sel === 'todos' ? todasFilas : todasFilas.filter((f) => grupoDe(f) === sel);
    const seg = segmentos('Mostrar territorios', [['todos', `Todos (${todasFilas.length})`], ['sube', `Aumentaron (${todasFilas.filter((f) => grupoDe(f) === 'sube').length})`], ['baja', `Disminuyeron (${todasFilas.filter((f) => grupoDe(f) === 'baja').length})`], ['igual', `Sin variación (${todasFilas.filter((f) => grupoDe(f) === 'igual').length})`]], sel, (x) => pintarVar(x, true));
    detalleVar.replaceChildren(h('div', { class: 'dc-seg' }, seg), ...(filas.length ? [
      h('section', { class: 'tarjeta' }, h('h2', {}, 'Variación por territorio'), h('p', { class: 'vista-sub' }, 'Azul con ▲: aumentó. Rojo con ▼: disminuyó. Gris: sin variación. N/A: el mes anterior fue cero o negativo.'),
        h('div', { class: 'dc-diverge', role: 'list' }, filas.map((f) => h('div', { class: 'dc-dv', role: 'listitem' }, h('span', { class: 'dc-bn' }, h('strong', {}, f.codigo), ` ${f.nombre}`),
          h('span', { class: 'dc-dneg' }, f.variacion < 0 ? h('span', { style: `width:${(Math.abs(f.variacion) / max) * 100}%` }) : null), h('span', { class: 'dc-dpos' }, f.variacion > 0 ? h('span', { style: `width:${(f.variacion / max) * 100}%` }) : null),
          h('span', { class: `dc-dt ${f.tendencia ?? ''}` }, `${f.variacion > 0 ? '+' : ''}${RD0(f.variacion)}`))))),
      tabla([{ t: 'Territorio', v: (f) => [h('span', { class: 'dt-cod' }, f.codigo), ' ', f.nombre] }, { t: `Neta ${nombreMesRep(base.anterior)}`, v: (f) => RD0(f.anterior), num: true }, { t: `Neta ${nombreMesRep(base.periodo)}`, v: (f) => RD0(f.neta), num: true },
        { t: 'Diferencia', v: (f) => RD0(f.variacion), num: true }, { t: 'Variación', v: (f) => pctTxt(f.variacionPct), num: true }, { t: 'Indicador', v: (f) => chipVar(f), filtro: true, f: (f) => (f.tendencia === 'sube' ? 'Aumentó' : f.tendencia === 'baja' ? 'Disminuyó' : 'Sin variación') }],
      filas, ['Sin territorios', ''], { porPagina: 20, exportar: { nombre: `comparacion-${base.anterior}-${base.periodo}`, titulo: `Comparación ${nombreMesRep(base.anterior)} vs. ${nombreMesRep(base.periodo)}` } })] : [h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Ningún territorio en este grupo'), 'Elige otra opción.')]));
    if (enfocar) seg.querySelector('[aria-selected="true"]')?.focus();
  };
  if (c) pintarVar('todos');
  return vista('Comparación mensual', `${base.gestion ? 'Todos los territorios' : 'Solo tus territorios'}. Venta neta de un mes contra otro.`,
    h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'dc-a' }, 'Mes anterior'), sA.options.length ? sA : h('p', { class: 'vista-sub' }, 'No hay un mes publicado antes de este.')), h('div', { class: 'field' }, h('label', { for: 'dc-b' }, 'Mes actual'), sB)),
    base.gestion ? selModo(base, 'desComparador') : null,
    ...(!c ? [h('div', { class: 'tarjeta vacio' }, h('strong', {}, `${nombreMesRep(base.anterior)} no está publicado`), 'Elige otro mes para comparar.')] : [
      h('dl', { class: 'rejilla kpis' }, kpi('Aumentaron', `▲ ${c.suben}`, `de ${filas.length} territorios`), kpi('Disminuyeron', `▼ ${c.bajan}`, `de ${filas.length} territorios`), kpi('Sin variación', `= ${c.iguales}`, 'misma venta neta'),
        kpi('Variación en dinero', RD0(c.variacion), `${RD0(c.anterior)} → ${RD0(c.actual)}`, { destacada: true }), kpi('Crecimiento general', pctTxt(c.variacionPct), c.variacionPct == null ? 'El mes anterior fue cero o negativo' : `sobre ${nombreMesRep(base.anterior)}`)),
      detalleVar,
    ]));
};
V.desMetas = async () => {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const periodo = q.periodo || (() => { const [y, m] = hoy().slice(0, 7).split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; })();
  const r = await api('GET', `/api/desempeno/metas?periodo=${periodo}`);
  const mes = h('input', { type: 'month', id: 'dm-mes', value: periodo }); mes.addEventListener('change', () => mes.value && irA('desMetas', { periodo: mes.value }));
  const gen = h('input', { id: 'dm-general', inputmode: 'decimal', value: r.general ?? '', disabled: !r.puedeEditar });
  const inputs = r.items.map((x) => ({ x, base: h('input', { inputmode: 'decimal', class: 'dm-num', 'aria-label': `Meta base de ${x.codigo}`, value: x.metaBase ?? '', disabled: !r.puedeEditar }), aj: h('input', { inputmode: 'decimal', class: 'dm-num', 'aria-label': `Reajuste de ${x.codigo}`, value: x.reajuste || '', disabled: !r.puedeEditar }) }));
  const total = h('strong', {}); const estado = h('span', {});
  const val = (i) => Number(String(i.value).replace(/,/g, '')) || 0;
  const recalcular = () => { const s = inputs.reduce((a, i) => a + val(i.base), 0); const g = val(gen); total.textContent = RD(s); const ok = g > 0 && Math.abs(s - g) < 0.01; estado.textContent = ok ? '✓ Cuadra con la meta general.' : g ? `! ${s > g ? 'Sobran' : 'Faltan'} ${RD(Math.abs(s - g))}.` : ''; estado.className = ok ? 'dm-ok' : 'dm-mal'; };
  [gen, ...inputs.flatMap((i) => [i.base, i.aj])].forEach((i) => i.addEventListener('input', recalcular));
  const motivo = h('input', { id: 'dm-motivo', autocomplete: 'off', placeholder: 'Ej.: meta oficial de la gerencia', disabled: !r.puedeEditar });
  const err = h('p', { class: 'error', role: 'alert' });
  const b = h('button', { class: 'btn', type: 'submit' }, `Guardar metas de ${nombreMesRep(periodo)}`);
  const form = h('form', { class: 'tarjeta', novalidate: true },
    h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'dm-mes' }, 'Mes'), mes), h('div', { class: 'field' }, h('label', { for: 'dm-general' }, 'Meta general del mes (RD$)'), gen, h('p', { class: 'hint' }, r.generalFuente === 'oficial' ? 'Meta oficial indicada por la gerencia.' : r.objetivosArchivo ? `Los objetivos del archivo suman ${RD(r.objetivosArchivo)}; se usa esta meta.` : ''))),
    r.puedeEditar && r.items.some((x) => x.propuesta != null) ? h('div', { class: 'acciones' }, h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => { const pr = r.items.map((x) => x.propuesta ?? 0); inputs.forEach((i, k) => { i.base.value = pr[k]; }); recalcular(); } }, 'Repartir en proporción a los objetivos del archivo')) : null,
    h('div', { class: 'tabla-envoltura' }, h('table', { class: 'tabla' }, h('thead', {}, h('tr', {}, ...['Territorio', 'Objetivo del archivo', 'Meta base', 'Reajuste', 'Meta total'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, inputs.map((i) => h('tr', {}, h('td', {}, h('span', { class: 'dt-cod' }, i.x.codigo), ' ', i.x.nombre), h('td', { class: 'num' }, i.x.objetivoArchivo != null ? RD(i.x.objetivoArchivo) : '—'), h('td', {}, i.base), h('td', {}, i.aj), h('td', { class: 'num' }, i.x.meta != null ? RD(i.x.meta) : '—')))))),
    h('p', { class: 'dm-suma' }, 'Suma de las metas base: ', total, ' ', estado),
    h('p', { class: 'hint' }, 'La meta es la misma para el vendedor, el visitador y el promotor del territorio. Los reajustes se suman a la meta base y no entran en el cuadre con la meta general.'),
    r.puedeEditar ? [h('div', { class: 'field' }, h('label', { for: 'dm-motivo' }, 'Motivo del cambio (queda en el historial)'), motivo), err, h('div', { class: 'acciones' }, b)] : h('p', { class: 'vista-sub' }, 'Tu rol solo consulta las metas.'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = '';
    b.disabled = true;
    try { await api('POST', '/api/desempeno/metas', { periodo, general: gen.value, motivo: motivo.value, metas: inputs.map((i) => ({ territorioId: i.x.territorioId, metaBase: i.base.value, reajuste: i.aj.value })) }); router(); }
    catch (x) { err.textContent = x.fields ? Object.values(x.fields).join(' ') : x.message; b.disabled = false; }
  });
  setTimeout(recalcular, 0);
  return vista('Configuración de metas', 'Meta general del mes y la de cada territorio. Cada cambio queda en el historial con su motivo.', form);
};

/** Calendario del mes: recetas por día contra la meta diaria (lunes a viernes, sin feriados). */
async function calendarioRecetasVista(mes, filas, cols) {
  const c = await api('GET', `/api/recetas/calendario?mes=${mes}`);
  const DOW = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const detalle = h('div', { class: 'rc-detalle', 'aria-live': 'polite' });
  const estadoTxt = { cumplido: 'Meta del día cumplida', parcial: 'Por debajo de la meta del día', sin: 'Sin recetas aprobadas' };
  const verDia = (d, boton) => {
    grid.querySelectorAll('.rc-dia[aria-pressed="true"]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    boton?.setAttribute('aria-pressed', 'true');
    const xs = filas.filter((r) => String(r.fecha).slice(0, 10) === d.fecha);
    detalle.replaceChildren(h('h2', {}, `Recetas del ${fecha(d.fecha)}`), xs.length ? tabla(cols, xs, ['', ''], { porPagina: 10 }) : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Ningún registro este día'), d.laborable ? 'Las recetas que cargues este día aparecerán aquí.' : d.feriado ? `Feriado: ${d.feriado}.` : 'Fin de semana.'));
  };
  const vacios = (c.dias[0].dow + 6) % 7; // lunes primero
  const grid = h('div', { class: 'rc-cal', role: 'grid', 'aria-label': `Calendario de recetas de ${nombreMesRep(mes)}` },
    h('div', { class: 'rc-fila rc-cab', role: 'row' }, DOW.map((x) => h('span', { role: 'columnheader' }, x))),
    h('div', { class: 'rc-fila', role: 'row' }, ...Array.from({ length: vacios }, () => h('span', { class: 'rc-vacio', 'aria-hidden': 'true' })),
      ...c.dias.map((d) => {
        const n = Number(d.fecha.slice(8));
        const etiqueta = `${fecha(d.fecha)}: ${d.aprobadas} aprobada(s)${d.pendientes ? `, ${d.pendientes} pendiente(s)` : ''}${d.feriado ? `. Feriado: ${d.feriado}` : !d.laborable ? '. Fin de semana' : ''}${d.estadoMeta ? `. ${estadoTxt[d.estadoMeta]}` : ''}`;
        const b = h('button', { type: 'button', role: 'gridcell', class: `rc-dia${d.laborable ? '' : ' libre'}${d.hoy ? ' hoy' : ''}${d.estadoMeta ? ` ${d.estadoMeta}` : ''}${d.futuro ? ' futuro' : ''}`, 'aria-pressed': 'false', 'aria-label': etiqueta, title: etiqueta },
          h('span', { class: 'rc-num' }, String(n)),
          d.aprobadas || d.pendientes ? h('span', { class: 'rc-cuenta' }, h('strong', {}, String(d.aprobadas)), c.metaDiaria && d.laborable ? h('small', {}, ` / ${c.metaDiaria}`) : null) : c.metaDiaria && d.laborable && !d.futuro ? h('span', { class: 'rc-cuenta' }, h('strong', {}, '0'), h('small', {}, ` / ${c.metaDiaria}`)) : null,
          d.pendientes ? h('span', { class: 'rc-pend' }, `${d.pendientes} pend.`) : null,
          d.feriado ? h('span', { class: 'rc-fer' }, d.feriado) : null);
        b.addEventListener('click', () => verDia(d, b));
        return b;
      })));
  const sinMeta = !c.metaDiaria;
  const kpis = h('dl', { class: 'rejilla kpis' },
    kpi('Aprobadas del mes', fmtN.format(c.aprobadas), c.pendientes ? `${fmtN.format(c.pendientes)} pendiente(s) de revisión` : 'Ninguna pendiente', { destacada: true }),
    kpi('Meta del mes', c.meta != null ? fmtN.format(c.meta) : 'Sin meta', c.meta != null ? `${c.diasLaborables} días de trabajo` : 'La gerencia la fija en Metas'),
    kpi('Meta diaria', c.metaDiaria != null ? fmtN.format(c.metaDiaria) : 'Sin meta', 'Lunes a viernes, sin feriados'),
    kpi('Esperado a hoy', c.esperado != null ? fmtN.format(c.esperado) : 'Sin meta', c.diferencia == null ? `${fmtN.format(c.diasTranscurridos)} días de trabajo transcurridos` : c.diferencia >= 0 ? `▲ ${fmtN.format(c.diferencia)} por encima` : `▼ ${fmtN.format(-c.diferencia)} por debajo`),
    kpi('Te faltan', c.faltan != null ? fmtN.format(c.faltan) : 'Sin meta', c.porDiaRestante != null && c.faltan ? `${fmtN.format(c.porDiaRestante)} por día en los días que quedan` : c.faltan === 0 ? 'Meta del mes cumplida' : `Promedio: ${c.promedioDiario} por día`));
  const leyenda = h('ul', { class: 'rc-leyenda', 'aria-label': 'Qué significa cada color' }, ...(sinMeta ? [] : [h('li', {}, h('span', { class: 'rc-m cumplido' }), 'Meta del día cumplida'), h('li', {}, h('span', { class: 'rc-m parcial' }), 'Por debajo'), h('li', {}, h('span', { class: 'rc-m sin' }), 'Sin aprobadas')]), h('li', {}, h('span', { class: 'rc-m libre' }), 'Fin de semana o feriado'));
  return [kpis, sinMeta ? h('p', { class: 'hint' }, 'Todavía no tienes meta de recetas este mes: el calendario cuenta tus recetas igual. Cuando la gerencia la active, verás tu meta de cada día.') : h('p', { class: 'hint' }, 'Cada día muestra tus recetas aprobadas sobre la meta del día. Las pendientes aún no cuentan. Toca un día para ver sus recetas.'),
    h('section', { class: 'tarjeta rc-tarjeta' }, grid, leyenda), detalle];
}
/** Lo que le falta a una receta (igual que faltanDatosReceta del servidor): médico, lugar, paciente y medicamentos. */
const faltanDeReceta = (r) => (!r || ['rechazada', 'anulada'].includes(r.estado) ? [] : [!r.medicoId && 'médico', !r.establecimientoId && 'lugar', !(r.pacienteId || r.paciente) && 'paciente', !(r.items ?? []).length && 'medicamentos'].filter(Boolean));
const unirY = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs.at(-1)}` : xs[0] ?? '');
const faltanTexto = (r) => unirY(faltanDeReceta(r).map((k) => (k === 'medicamentos' ? 'los medicamentos' : `el ${k}`)));
const faltaDatosReceta = (r) => (r.cargadoPor ?? r.promotoraId) === yo.id && r.promotoraId && faltanDeReceta(r).length > 0;
/** Quien cargó la receta completa después el médico y el establecimiento (no son obligatorios al subir ni al aprobar). */
async function completarDatosReceta(r) {
  const cat = await api('GET', '/api/catalogo/medicos').catch(() => ({ items: [], especialidades: [] }));
  const catMed = { items: cat.items.filter((m) => m.estado !== 'inactivo' && m.estado !== 'rechazado'), especialidades: cat.especialidades ?? [] };
  const pref = () => ({ provincia: r.provincia, municipio: r.municipio });
  const med = selectorMedico(catMed, { preferir: pref });
  const est = selectorEstablecimiento({ preferir: pref, valor: r.establecimientoId });
  enlazarMedicoEst(med, est, catMed);
  if (r.medicoId) med.poner?.(r.medicoId);
  // Paciente (si falta) y medicamentos (si faltan y la receta sigue pendiente): los representantes los completan aquí.
  const rep = yo.role === 'representante';
  const sinPac = rep && !(r.pacienteId || r.paciente);
  const tel = h('input', { type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: '809-000-0000', 'aria-label': 'Teléfono del paciente' });
  const nom = h('input', { autocomplete: 'off', placeholder: 'Nombre del paciente', 'aria-label': 'Nombre del paciente' });
  const notaPac = h('small', { class: 'hint pac-nota' });
  const lTel = h('label', {}, h('span', {}, 'Teléfono del paciente'), tel); const lNom = h('label', {}, h('span', {}, 'Nombre del paciente'), nom);
  const pac = sinPac ? buscadorPaciente(tel, nom, notaPac) : null; // las cajas ya están en su etiqueta (el buscador se pega debajo)
  const conPac = () => pac && (pac.valor().id || String(tel.value).replace(/\D/g, '') || nom.value.trim());
  const sinMeds = rep && !(r.items ?? []).length && (!r.estado || r.estado === 'pendiente');
  const ed = sinMeds ? lineasEditor({ conMonto: false }) : null;
  if (ed) { await ed.init(); ed.boton.click(); }
  const faltan = faltanTexto(r);
  const { d, espera } = dialogoPR('Completar datos de la receta', h('div', { class: 'cm-extras cm-extras-med' },
    h('p', { class: 'hint' }, `Receta del ${fecha(r.fecha)}${(r.items ?? []).length ? `: ${medsTexto(r.items)}` : ''}. ${faltan ? `Le falta ${faltan}. ` : ''}Pon lo que sepas ahora; lo que quede, lo completas otro día.`),
    ...med.nodos, ...est.nodos,
    sinPac ? lTel : null, sinPac ? lNom : null, sinPac ? notaPac : null,
    ed ? h('div', { class: 'cdr-meds' }, h('strong', {}, 'Medicamentos recetados'), ed.el, h('div', { class: 'acciones' }, ed.boton)) : null), { ok: 'Guardar datos', ancho: Boolean(ed) });
  d.querySelector('form').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    try {
      const medicoId = (await med.valor()) || null; const establecimientoId = est.valor();
      if (conPac() && !pac.valor().id) {
        if (String(tel.value).replace(/\D/g, '').length < 10) { aviso('Escribe el teléfono completo del paciente, o deja el paciente vacío.', 'error'); return; }
        if (!pac.conocido() && nom.value.trim().length < 3) { aviso('Escribe el nombre del paciente.', 'error'); return; }
      }
      const items = ed ? ed.valores().filter((l) => l.medicamentoId) : [];
      const body = { ...(medicoId ? { medicoId } : {}), ...(establecimientoId ? { establecimientoId } : {}), ...(conPac() ? { paciente: pac.valor() } : {}), ...(items.length ? { items } : {}) };
      if (!Object.keys(body).length) { aviso('Pon al menos un dato: el médico, el lugar, el paciente o los medicamentos.', 'error'); return; }
      await api('POST', `/api/recetas/${r.id}/completar`, body);
      d.close('ok');
    } catch (err) { aviso(err.message, 'error'); }
  });
  if (await espera) router();
}

V.misRecetas = async () => {
  const mes = new URLSearchParams(location.hash.split('?')[1]).get('mes') || mesActual();
  const soloFaltan = param('faltan') === '1' && yo.role === 'representante';
  const { items: todas } = await api('GET', soloFaltan ? '/api/recetas' : `/api/recetas?mes=${mes}`);
  const items = soloFaltan ? todas.filter(faltaDatosReceta) : todas;
  const propio = ['medico', 'representante'].includes(yo.role);
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  const uni = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const filas = items.slice().reverse();
  let vistos = filas;
  const meds = (r) => medsTexto(r.items);
  const campos = [
    { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Medicamento, médico, paciente…', valor: (r) => [meds(r), r.medico, r.paciente?.nombre, r.cargadoPorNombre, r.lugar].join(' ') },
    { id: 'estado', etiqueta: 'Estado', tipo: 'opciones', opciones: Object.entries(ESTADO_RECETA).filter(([k]) => items.some((r) => r.estado === k)).map(([value, label]) => ({ value, label })), valor: (r) => r.estado },
    { id: 'med', etiqueta: 'Medicamento', tipo: 'opciones', plural: 'medicamentos', opciones: uni(items.flatMap((r) => r.items.map((i) => i.medicamento))), valor: (r) => r.items.map((i) => i.medicamento) },
    { id: 'medico', etiqueta: 'Médico', tipo: 'opciones', plural: 'médicos', opciones: uni(items.map((r) => r.medico)), valor: (r) => r.medico },
    { id: 'mun', etiqueta: 'Municipio', tipo: 'opciones', plural: 'municipios', opciones: uni(items.map((r) => r.municipio)), valor: (r) => r.municipio },
    ...(!propio ? [{ id: 'por', etiqueta: 'Cargada por', tipo: 'opciones', opciones: uni(items.map((r) => r.cargadoPorNombre)), valor: (r) => r.cargadoPorNombre }] : []),
  ];
  const cols = [
    { t: 'Fecha', v: (r) => fecha(r.fecha) },
    { t: 'Médico', v: (r) => [r.medico, sub(r.especialidad)] },
    ...(!propio ? [{ t: 'Cargada por', v: (r) => [r.cargadoPorNombre, sub(r.cargadoPorRol)] }] : []),
    { t: 'Paciente', v: (r) => r.paciente ? [r.paciente.nombre, sub(r.paciente.telefono)] : h('span', { style: 'color:var(--texto-2)' }, 'Sin registrar') },
    { t: 'Lugar', v: (r) => (r.municipio === 'Por confirmar' && !r.lugar ? h('span', { style: 'color:var(--texto-2)' }, r.provincia && r.provincia !== 'Por confirmar' ? `${r.provincia} (municipio por confirmar)` : 'Por confirmar') : [r.lugar ?? r.municipio, sub(`${r.municipio}, ${r.provincia}`)]) },
    { t: 'Medicamentos', v: (r) => meds(r) },
    { t: 'Estado', v: (r) => [chip(r.estado), r.motivo ? sub(r.motivo) : null, r.nota ? sub(`Nota: ${r.nota}`) : null] },
    { t: 'Foto', v: (r) => r.adjunto ? h('button', { class: 'btn-sec btn-peq btn-suave', onclick: () => verAdjunto(r.adjunto.clave, vistos.filter((x) => x.adjunto).map((x) => ({ clave: x.adjunto.clave, nombre: `Receta del ${fecha(x.fecha)}`, detalle: `${x.medico} · ${meds(x)} · ${ESTADO_RECETA[x.estado] ?? x.estado}` }))) }, 'Ver foto') : 'Sin foto' },
  ];
  if (yo.role === 'representante') cols.push({ t: '', v: (r) => (faltaDatosReceta(r) ? h('button', { class: 'btn btn-peq', type: 'button', onclick: () => completarDatosReceta(r) }, 'Completar datos') : null) });
  if (soloFaltan) {
    return vista('Recetas por completar', `${fmtN.format(items.length)} receta(s) con datos por completar: médico, lugar, paciente o medicamentos. Con esos datos tus indicadores y tus metas salen completos.`,
      h('p', {}, h('a', { class: 'btn-enlace', href: '#misRecetas' }, 'Ver todas mis recetas')),
      tabla([...cols.slice(0, -1), { t: 'Le falta', v: (r) => h('span', { class: 'chip pendiente' }, faltanDeReceta(r).join(', ')) }, cols.at(-1)], items, ['No tienes recetas por completar', 'Todas tienen sus datos completos.'], { porPagina: 20 }));
  }
  const resumen = (vs) => Object.entries(ESTADO_RECETA).map(([k, l]) => `${fmtN.format(vs.filter((r) => r.estado === k).length)} ${l.toLowerCase()}(s)`).join(' · ');
  const lista = () => listaFiltrada(`recetas-${mes}`, filas, campos, (vs, activos) => { vistos = vs; return tabla(cols, vs, activos ? ['Ninguna receta con estos filtros', 'Cambia o limpia los filtros.'] : ['No hay recetas en este mes', 'Las recetas que se carguen aparecerán aquí.'], { porPagina: 25 }); }, resumen);
  // Quien carga sus propias recetas elige: la lista o el calendario del mes con su meta diaria.
  const modo = propio && param('ver') === 'calendario' ? 'calendario' : 'lista';
  const seg = propio ? segmentos('Cómo ver mis recetas', [['lista', 'Lista'], ['calendario', 'Calendario']], modo, (id) => irA('misRecetas', { mes, ...(id === 'calendario' ? { ver: 'calendario' } : {}) })) : null;
  const cuerpo = modo === 'calendario' ? await calendarioRecetasVista(mes, filas, cols) : lista();
  // Barra del mes para quien carga sus recetas (promotora y demás representantes): sin "Completado".
  const vivas = items.filter((r) => r.estado !== 'anulada');
  const estRep = !vivas.length ? 'pendiente' : vivas.some((r) => r.estado === 'pendiente') ? 'en_revision' : 'aprobado';
  const nRev = vivas.filter((r) => r.estado === 'pendiente').length; const nApr = vivas.filter((r) => r.estado === 'aprobada').length; const nDec = vivas.filter((r) => r.estado === 'rechazada').length;
  const barraRep = yo.role === 'representante' && !soloFaltan ? barraEstados(nombreMesLargo(mes), ['pendiente', 'en_revision', 'aprobado'], estRep,
    vivas.length ? `Cargaste ${fmtN.format(vivas.length)} receta(s): ${fmtN.format(nApr)} aprobada(s), ${fmtN.format(nRev)} en revisión y ${fmtN.format(nDec)} declinada(s).` : 'Todavía no has cargado recetas este mes.') : null;
  return vista(propio ? 'Mis recetas' : 'Recetas', propio ? 'Cada receta pasa por revisión. Solo las aprobadas cuentan en metas y reportes.' : null, filtroMes(mes, 'misRecetas', modo === 'calendario' ? () => 'ver=calendario' : undefined), barraRep, seg ? h('div', { class: 'rc-seg' }, seg) : null, ...[cuerpo].flat());
};

/** Recetas por revisar: las de promotoras y médicos. Aprobar o rechazar, una por una, desde la foto o todas. */
V.revisarRecetas = async () => {
  const { items } = await api('GET', '/api/recetas?estado=pendiente');
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  const uni = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const meds = (r) => medsTexto(r.items);
  const filas = items.slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.createdAt).localeCompare(String(b.createdAt)));
  let vistos = filas; let cambios = false;
  const SUG_R = [
    { texto: 'El medicamento cargado no coincide con la prescripción.' }, { texto: 'Las unidades no coinciden con la prescripción.' },
    { texto: 'La fecha de la receta no pertenece al mes.' }, { texto: 'El médico no coincide con la prescripción.' },
    { texto: 'La foto no se ve clara. Vuelve a cargarla.' }, { texto: 'Receta repetida.' }, { texto: 'No incluye medicamentos de FERSUAZ.' },
  ];
  const SUG_A = [{ texto: 'Todo coincide con la prescripción.' }, { texto: 'Verificado: medicamentos, unidades y médico correctos.' }];
  async function decidir(r, aprobar) {
    const quien = `${r.cargadoPorNombre}${r.cargadoPorRol ? ` (${r.cargadoPorRol})` : ''}`;
    const m = aprobar ? await confirmar('Aprobar receta', `¿Aprobar la receta del ${fecha(r.fecha)} cargada por ${quien}? Contará en metas y reportes.`, { okTexto: 'Sí, aprobar', pedirMotivo: true, etiquetaMotivo: 'Nota (opcional)', sugerencias: SUG_A })
      : await confirmar('Rechazar receta', `¿Rechazar la receta del ${fecha(r.fecha)} cargada por ${quien}? Elige o escribe el motivo: lo verá.`, { okTexto: 'Sí, rechazar', pedirMotivo: true, sugerencias: SUG_R });
    if (m == null || m === false) return null;
    try { await api('POST', `/api/recetas/${r.id}/${aprobar ? 'aprobar' : 'rechazar'}`, { motivo: m }); cambios = true; return aprobar ? 'Aprobada' : 'Rechazada'; } catch (e) { alert(e.message); return null; }
  }
  const etiquetas = (r) => ({ titulo: 'Datos de la receta', lineas: r.items.length ? r.items.map((i) => ({ texto: i.medicamento, extra: cantLinea(i) })) : [{ texto: 'Sin medicamentos', extra: 'Agrégalos antes de aprobar' }],
    notas: [r.medico ? `Médico: ${r.medico}${r.especialidad ? `, ${r.especialidad}` : ''}` : 'Sin médico', r.lugar ? `Establecimiento: ${r.lugar}` : 'Sin establecimiento', `Fecha: ${fecha(r.fecha)}`, r.paciente ? `Paciente: ${r.paciente.nombre}` : 'Sin paciente', `Cargada por ${r.cargadoPorNombre}${r.cargadoPorRol ? ` (${r.cargadoPorRol})` : ''}`] });
  // En la foto: los datos se corrigen al lado (medicamento, médico, establecimiento) y se aprueba sin cerrar.
  const abrir = async (r) => {
    const [ms, cm] = await Promise.all([medicamentos(), catalogoMedicos()]);
    verAdjunto(r.adjunto.clave, vistos.filter((x) => x.adjunto).map((x) => {
      const pr = panelRevision({ tipo: 'recetas', x, meds: ms, catMed: cm, alGuardar: (y) => { cambios = true; y.medico = cm.items.find((m) => m.id === y.medicoId)?.nombre ?? y.medico; } });
      return { clave: x.adjunto.clave, nombre: `${x.cargadoPorNombre} · ${x.lugar ?? x.municipio}`, detalle: `${x.municipio}, ${x.provincia} · ${meds(x)}`, panel: pr.panel,
        etiquetas: () => etiquetas(x), acciones: [{ texto: 'Aprobar', clase: 'ok', accion: async () => ((await pr.listo()) ? decidir(x, true) : null) }, { texto: 'Rechazar', clase: 'no', accion: () => decidir(x, false) }] };
    }), { onClose: () => { if (cambios) router(); } });
  };
  const sel = new Set();
  const elegidos = () => vistos.filter((r) => sel.has(r.id));
  const marcaTodos = h('input', { type: 'checkbox', 'aria-label': 'Seleccionar todas las recetas que se ven con los filtros' });
  marcaTodos.addEventListener('change', () => { if (marcaTodos.checked) vistos.forEach((r) => sel.add(r.id)); else sel.clear(); document.querySelectorAll('input[data-sel-receta]').forEach((c) => { c.checked = sel.has(c.dataset.selReceta); c.closest('tr')?.classList.toggle('fila-sel', c.checked); }); pintarLote(); });
  const loteCaja = h('div', { class: 'lote-barra' });
  async function todos(aprobar) {
    const rs = elegidos().length ? elegidos() : vistos; if (!rs.length) return;
    const que = elegidos().length ? 'Son las que seleccionaste.' : 'Son todas las que se ven con los filtros de ahora.';
    const m = aprobar ? await confirmar(`Aprobar ${fmtN.format(rs.length)} receta(s)`, `¿Seguro que quieres aprobar ${fmtN.format(rs.length)} receta(s)? ${que}`, { okTexto: `Sí, aprobar ${fmtN.format(rs.length)}`, pedirMotivo: true, etiquetaMotivo: 'Nota (opcional)', sugerencias: SUG_A })
      : await confirmar(`Rechazar ${fmtN.format(rs.length)} receta(s)`, `¿Seguro que quieres rechazar ${fmtN.format(rs.length)} receta(s)? ${que} Elige o escribe el motivo.`, { okTexto: `Sí, rechazar ${fmtN.format(rs.length)}`, pedirMotivo: true, sugerencias: SUG_R });
    if (m == null || m === false) return;
    try { const out = await api('POST', '/api/recetas/decidir', { ids: rs.map((r) => r.id), aprobar, motivo: m }); aviso(out.errores.length ? `${fmtN.format(out.hechos)} listas; ${out.errores.length} no se pudieron: ${out.errores[0].error}` : `Listo: ${fmtN.format(out.hechos)} receta(s) ${aprobar ? 'aprobada(s)' : 'rechazada(s)'}.`, out.errores.length ? 'error' : 'ok'); } catch (e) { alert(e.message); }
    router();
  }
  function pintarLote() {
    const n = elegidos().length;
    marcaTodos.checked = n > 0 && n === vistos.length; marcaTodos.indeterminate = n > 0 && n < vistos.length;
    loteCaja.replaceChildren(...(vistos.length < 2 && !n ? [] : [
      h('span', { class: 'lote-estado' }, n ? `${fmtN.format(n)} seleccionada(s)` : `Ninguna seleccionada. Los botones actúan sobre las ${fmtN.format(vistos.length)} que se ven.`),
      h('div', { class: 'acciones', style: 'margin:0' },
        h('button', { class: 'btn', type: 'button', onclick: () => todos(true) }, n ? `Aprobar seleccionadas (${fmtN.format(n)})` : `Aprobar todas (${fmtN.format(vistos.length)})`),
        h('button', { class: 'btn-sec btn-peligro', type: 'button', onclick: () => todos(false) }, n ? `Rechazar seleccionadas (${fmtN.format(n)})` : `Rechazar todas (${fmtN.format(vistos.length)})`),
        n ? h('button', { class: 'btn-enlace', type: 'button', onclick: () => { marcaTodos.checked = false; marcaTodos.indeterminate = false; marcaTodos.dispatchEvent(new Event('change')); } }, 'Quitar selección') : null),
    ]));
  }
  const campos = [
    { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Medicamento, médico, quién la cargó…', valor: (r) => [meds(r), r.medico, r.cargadoPorNombre, r.paciente?.nombre, r.lugar].join(' ') },
    { id: 'rol', etiqueta: 'Cargada por (tipo)', tipo: 'opciones', opciones: uni(items.map((r) => r.cargadoPorRol)), valor: (r) => r.cargadoPorRol },
    { id: 'por', etiqueta: 'Cargada por', tipo: 'opciones', opciones: uni(items.map((r) => r.cargadoPorNombre)), valor: (r) => r.cargadoPorNombre },
    { id: 'prov', etiqueta: 'Provincia', tipo: 'opciones', plural: 'provincias', opciones: uni(items.map((r) => r.provincia)), valor: (r) => r.provincia },
    { id: 'mun', etiqueta: 'Municipio', tipo: 'opciones', plural: 'municipios', opciones: uni(items.map((r) => r.municipio)), valor: (r) => r.municipio },
    { id: 'medico', etiqueta: 'Médico', tipo: 'opciones', plural: 'médicos', opciones: uni(items.map((r) => r.medico)), valor: (r) => r.medico },
    { id: 'med', etiqueta: 'Medicamento', tipo: 'opciones', plural: 'medicamentos', opciones: uni(items.flatMap((r) => r.items.map((i) => i.medicamento))), valor: (r) => r.items.map((i) => i.medicamento) },
    { id: 'desde', etiqueta: 'Desde', tipo: 'desde', valor: (r) => r.fecha }, { id: 'hasta', etiqueta: 'Hasta', tipo: 'hasta', valor: (r) => r.fecha },
  ];
  const cols = [
    { t: marcaTodos, etiqueta: 'Seleccionar esta receta', clase: 'td-sel', v: (r) => { const c = h('input', { type: 'checkbox', 'data-sel-receta': r.id, 'aria-label': `Seleccionar receta del ${fecha(r.fecha)} de ${r.cargadoPorNombre}` }); c.checked = sel.has(r.id); c.addEventListener('change', () => { c.checked ? sel.add(r.id) : sel.delete(r.id); c.closest('tr')?.classList.toggle('fila-sel', c.checked); pintarLote(); }); return h('span', { class: 'celda-sel' }, c); } },
    { t: 'Cargada por', v: (r) => [r.cargadoPorNombre, sub(r.cargadoPorRol)] },
    { t: 'Foto', v: (r) => (r.adjunto ? h('button', { class: 'btn-sec btn-peq btn-suave', onclick: () => abrir(r) }, 'Ver foto') : 'Sin foto') },
    { t: 'Fecha', v: (r) => fecha(r.fecha) },
    { t: 'Médico', v: (r) => [r.medico, sub(r.especialidad)] },
    { t: 'Lugar', v: (r) => [r.lugar ?? r.municipio, sub(`${r.municipio}, ${r.provincia}`)] },
    { t: 'Medicamentos', v: (r) => [r.items.length ? meds(r) : null, faltaDe(r).length ? h('span', { class: 'chip pendiente falta-chip' }, `Falta: ${faltaDe(r).join(', ')}`) : null,
      h('button', { class: 'btn-enlace btn-completar', type: 'button', onclick: async () => { if (await corregirRevision({ tipo: 'recetas', x: r, foto: r.adjunto?.clave })) router(); } }, 'Corregir datos')] },
    { t: '', clase: 'td-acciones', v: (r) => h('span', { class: 'acciones', style: 'margin:0;flex-wrap:nowrap' }, h('button', { class: 'btn btn-peq', disabled: faltaDe(r).length > 0, title: faltaDe(r).length ? `Antes de aprobar, pon: ${faltaDe(r).join(', ')} (Corregir datos)` : null, onclick: async () => { if (await decidir(r, true)) router(); } }, 'Aprobar'), h('button', { class: 'btn-sec btn-peq', onclick: async () => { if (await decidir(r, false)) router(); } }, 'Rechazar')) },
  ];
  return vista('Recetas por revisar', 'Todas las pendientes: de promotoras y de médicos. Solo las aprobadas cuentan en metas y reportes. En la foto puedes comparar lo cargado, corregir el medicamento, el médico o el establecimiento, y aprobar o rechazar sin cerrarla.',
    listaFiltrada('revisarRecetas', filas, campos, (vs, activos) => { vistos = vs; for (const id of [...sel]) if (!vs.some((r) => r.id === id)) sel.delete(id); pintarLote(); return h('div', {}, loteCaja, tabla(cols, vs, activos ? ['Ninguna receta pendiente con estos filtros', 'Cambia o limpia los filtros.'] : ['No hay recetas pendientes', 'Cuando una promotora o un médico cargue una, aparecerá aquí.'], { porPagina: 25 })); }));
};

/** Perfil del médico: especialidad y lugares de trabajo. */
V.miPerfilMedico = async () => {
  const p = await api('GET', '/api/medico/perfil');
  const m = p.item;
  if (!m) return vista('Mi perfil', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Tu ficha de médico no está lista'), 'Pide a la gerencia que revise tu cuenta.'));
  const cuenta = await cuentaMedico(m.id);
  const aportes = yo.aportes ?? [];
  const real = (x) => (x && x !== 'Por confirmar' ? x : null);
  const lugares = m.lugares ?? [];
  const icoLugar = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.4"/></svg>';
  const conIcono = (svg) => { const s = h('span', { class: 'mp-ico' }); s.innerHTML = svg; return s; };
  const dato = (t, v) => (v ? h('div', { class: 'mp-dato' }, h('dt', {}, t), h('dd', {}, v)) : null);
  const hero = h('header', { class: 'pm-hero' },
    h('div', { class: 'pm-avatar', 'aria-hidden': 'true' }, iniciales(m.nombre) || 'M'),
    h('div', { class: 'pm-id' }, h('h1', {}, m.nombre), h('p', {}, [real(m.especialidad), real(m.municipio) && real(m.provincia) ? `${m.municipio}, ${m.provincia}` : null].filter(Boolean).join(' · ') || 'Médico del programa de aportes'),
      h('div', { class: 'pm-chips' }, ...(aportes.some((x) => x.estado !== 'cerrado') ? aportes.filter((x) => x.estado !== 'cerrado').map((x) => h('span', { class: 'chip' }, APORTE_NOMBRE[x.tipo])) : (m.aporteConfirmado ?? m.aporteSolicitado) ? [h('span', { class: 'chip' }, `${APORTE_NOMBRE[m.aporteConfirmado ?? m.aporteSolicitado]} (por activar)`)] : []), cuenta?.cuenta ? h('span', { class: 'chip' }, 'Cuenta de banco registrada') : h('span', { class: 'chip' }, 'Falta la cuenta de banco'))));
  const trabajo = h('section', { class: 'tarjeta mp-tarjeta' },
    h('h2', {}, 'Dónde trabajas'),
    lugares.length ? h('ul', { class: 'mp-lugares' }, ...lugares.map((l) => h('li', {}, conIcono(icoLugar), h('div', {}, h('strong', {}, l.nombre), h('span', {}, [real(l.municipio), real(l.provincia)].filter(Boolean).join(', ')))))) : h('p', { class: 'hint' }, 'Todavía no hay lugares de trabajo en tu ficha.'),
    h('p', { class: 'hint mp-nota' }, 'Para cambiar tus lugares de trabajo o tu especialidad, escribe a la gerencia.'));
  // Tipo de aporte: el que está abierto; si aún no hay, el que eligió al registrarse.
  const abierto = aportes.find((x) => x.estado !== 'cerrado');
  const tipoAporte = abierto?.tipo ?? m.aporteConfirmado ?? m.aporteSolicitado ?? yo.aporteElegido ?? null;
  const solicitud = m.aporteCambioTipo ? { tipo: m.aporteCambioTipo, motivo: m.aporteCambioMotivo, fecha: m.aporteCambioAt ? String(m.aporteCambioAt).slice(0, 10) : null } : yo.aporteSolicitud;
  const cajaSolicitud = solicitud
    ? h('div', { class: 'aviso' }, `Pediste cambiar al ${APORTE_TIPO_TXT[solicitud.tipo]}${solicitud.fecha ? ` el ${fecha(solicitud.fecha)}` : ''}. La gerencia lo revisa y te avisa. `,
      h('button', { class: 'btn-enlace', type: 'button', onclick: async () => { if (!(await confirmar('Retirar solicitud', 'Tu tipo de aporte se queda como está.', { okTexto: 'Retirar solicitud' }))) return; try { await api('POST', '/api/medico/aporte/cambio/retirar'); yo.aporteSolicitud = null; aviso('Listo. Retiraste la solicitud.'); router(); } catch (e) { aviso(e.message, 'error'); } } }, 'Retirar solicitud'))
    : null;
  const botonCambio = h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { if (await solicitarCambioAporte(tipoAporte, solicitud)) router(); } }, solicitud ? 'Cambiar mi solicitud' : 'Solicitar cambio de tipo de aporte');
  const misAportes = h('section', { class: 'tarjeta mp-tarjeta' },
    h('h2', {}, 'Mis aportes'),
    h('p', { class: 'mp-tipo' }, 'Tipo de aporte: ', h('strong', {}, tipoAporte ? APORTE_TIPO_TXT[tipoAporte] : 'Sin elegir')),
    aportes.length ? h('ul', { class: 'mp-aportes' }, ...aportes.map((x) => h('li', {}, h('div', {}, h('strong', {}, APORTE_NOMBRE[x.tipo]), h('span', {}, `Generado ${RD(x.totales?.generado ?? 0)} · Pagado ${RD(x.totales?.pagado ?? 0)}`)),
      chipAporte(x.estado), h('a', { class: 'btn-sec btn-peq', href: x.estado === 'cerrado' ? `#miAporte?id=${x.id}` : `#${MENU_APORTE[x.tipo]}` }, 'Ver'))))
      : h('p', { class: 'hint' }, tipoAporte ? `Elegiste el ${APORTE_TIPO_TXT[tipoAporte]}. La gerencia lo está activando; cuando esté listo, aquí verás tus metas y pagos.` : 'Todavía no participas en un aporte. Cuando la administración te asigne uno, aparece aquí.'),
    cajaSolicitud,
    h('div', { class: 'acciones' }, botonCambio, h('a', { class: 'btn btn-peq', href: '#receta' }, 'Cargar recetas')));
  const datos = h('section', { class: 'tarjeta mp-tarjeta' },
    h('h2', {}, 'Mis datos'),
    h('div', { class: 'mp-trat' }, h('p', { class: 'hint', style: 'margin:0 0 .4rem' }, 'Cómo te saludamos en los correos'), segmentos('Saludo en los correos', [['Dr.', 'Dr.'], ['Dra.', 'Dra.']], m.tratamiento ?? (p.tratamientoSugerido ?? 'Dr.'), async (t) => { try { await api('POST', '/api/medico/perfil', { tratamiento: t }); aviso('Listo. Así te saludaremos en los correos.'); router(); } catch (e) { aviso(e.message, 'error'); } })),
    h('dl', { class: 'mp-datos' }, dato('Nombre', m.nombre), dato('Especialidad', real(m.especialidad)), dato('Tipo de aporte', tipoAporte ? APORTE_TIPO_TXT[tipoAporte] : null), dato('Correo de tu cuenta', yo.email), dato('Teléfono', m.telefono || yo.phone || null), dato('Centro', real(m.centro))));
  return [hero, h('div', { class: 'pm-grid mp-grid' },
    h('div', { class: 'mp-principal' }, misAportes, trabajo),
    h('aside', { class: 'pm-lado' }, tarjetaBanco({ medicoId: m.id, medico: m.nombre }, cuenta, { editable: true }), datos))];
};
const APORTE_TIPO_TXT = { anual: 'aporte anual', mensual: 'aporte mensual', rango: 'aporte por rango' };
/** El médico pide cambiar su tipo de aporte. Solo envía la solicitud: la gerencia decide. */
async function solicitarCambioAporte(actual, previa) {
  const opciones = ['anual', 'mensual', 'rango'].filter((t) => t !== actual);
  const tipo = h('select', { id: 'sca-tipo' }, h('option', { value: '' }, 'Elige el tipo de aporte'), ...opciones.map((t) => h('option', { value: t }, APORTE_TIPO_TXT[t][0].toUpperCase() + APORTE_TIPO_TXT[t].slice(1))));
  tipo.value = previa?.tipo && opciones.includes(previa.tipo) ? previa.tipo : '';
  const motivo = h('textarea', { id: 'sca-motivo', rows: 3, maxlength: 500 }, previa?.motivo ?? '');
  const err = h('div', { role: 'alert' });
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = 'Solicitar cambio de tipo de aporte';
  $('#dialogo-cuerpo').replaceChildren(
    h('p', { class: 'hint' }, actual ? `Hoy estás en el ${APORTE_TIPO_TXT[actual]}. ` : '', 'La gerencia revisa tu solicitud y te avisa. Lo que ya ganaste se conserva.'),
    h('div', { class: 'field' }, h('label', { for: 'sca-tipo' }, 'Quiero pasar al'), tipo),
    h('div', { class: 'field' }, h('label', { for: 'sca-motivo' }, 'Motivo ', h('span', { class: 'hint' }, '(opcional)')), motivo), err);
  $('#dialogo-ok').textContent = 'Enviar solicitud';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    err.replaceChildren();
    if (!tipo.value) { err.append(h('div', { class: 'aviso error' }, 'Elige el tipo de aporte.')); continue; }
    try { const r = await api('POST', '/api/medico/aporte/cambio', { tipo: tipo.value, motivo: motivo.value }); yo.aporteSolicitud = r.solicitud; aviso('Listo. Enviamos tu solicitud a la gerencia.'); return true; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); }
  }
}
/** El médico registra la cuenta donde FERSUAZ le transfiere sus aportes. */
V.miBancoMedico = async () => {
  const m = (await api('GET', '/api/medico/perfil')).item;
  if (!m) return vista('Mi cuenta de banco', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Tu ficha de médico no está lista'), 'Pide a la gerencia que revise tu cuenta.'));
  const cuenta = await cuentaMedico(m.id);
  const c = cuenta?.cuenta;
  const agregar = h('button', { class: 'btn', type: 'button', onclick: async () => { if (await editarBancoMedico(m.id, m.nombre)) router(); } }, c ? 'Cambiar' : 'Agregar mi cuenta de banco');
  return vista('Mi cuenta de banco', 'Es la cuenta donde FERSUAZ te transfiere tus aportes. Solo la ven completa tú, finanzas, la gerencia y la administración.',
    c ? null : h('div', { class: 'aviso' }, 'Todavía no tienes cuenta registrada. Agrégala para que finanzas pueda transferirte tus aportes.'),
    h('div', { class: 'mb-banco' }, tarjetaBanco({ medicoId: m.id, medico: m.nombre }, cuenta, { editable: true })),
    c ? null : h('div', { class: 'acciones' }, agregar));
};
const adjuntosCache = new Map();
/** Descarga un adjunto con la sesión y lo deja listo para el visor (se guarda mientras la página esté abierta). */
function cargarAdjunto(clave) {
  if (!adjuntosCache.has(clave)) {
    adjuntosCache.set(clave, fetch(`${API}/api/adjuntos/${encodeURIComponent(clave)}`, { headers: { authorization: `Bearer ${token()}` } })
      .then(async (r) => {
        if (r.status === 404) throw Object.assign(new Error('El archivo de esta foto no está guardado en el servidor. Pide que la vuelvan a cargar o recházalo.'), { permanente: true });
        if (!r.ok) throw new Error(`El servidor no entregó la foto (${r.status}).`);
        const b = await r.blob(); return { url: URL.createObjectURL(b), tipo: b.type };
      })
      .catch((e) => { adjuntosCache.delete(clave); throw e; }));
    if (adjuntosCache.size > 60) { const [k, p] = adjuntosCache.entries().next().value; adjuntosCache.delete(k); p.then((x) => URL.revokeObjectURL(x.url)).catch(() => {}); }
  }
  return adjuntosCache.get(clave);
}
/** Una foto sola, o varias: `lista` = [{ clave, nombre, detalle }] para pasar de una a otra sin cerrar. */
async function verAdjunto(clave, lista = null, opciones = {}) {
  const items = (lista ?? [{ clave, nombre: 'Foto adjunta' }]).map((x) => ({ ...x, nombre: x.nombre ?? 'Foto adjunta', cargar: () => cargarAdjunto(x.clave) }));
  verGaleria(items, Math.max(0, (lista ?? []).findIndex((x) => x.clave === clave)), opciones);
}
function filtroMes(mes, ruta, extra, { futuro = false } = {}) {
  const inp = h('input', { type: 'month', value: mes, id: 'filtro-mes', max: futuro ? null : mesActual() });
  inp.addEventListener('change', () => { location.hash = `#${ruta}?mes=${inp.value}${extra ? `&${extra()}` : ''}`; });
  return h('div', { class: 'field', style: 'max-width:14rem' }, h('label', { for: 'filtro-mes' }, 'Mes'), inp);
}
V.alertas = async () => {
  const mes = new URLSearchParams(location.hash.split('?')[1]).get('mes') || mesActual();
  const { items, umbral } = await api('GET', `/api/alertas?mes=${mes}`);
  return vista('Alertas de inventario', `Se avisa cuando lo recetado en una zona llega al ${Math.round(umbral * 100)} % de las unidades disponibles en sus farmacias.`, filtroMes(mes, 'alertas'), tabla([
    { t: 'Estado', v: (a) => chip(a.estado) }, { t: 'Medicamento', v: (a) => a.medicamento }, { t: 'Zona', v: (a) => `${a.municipio}, ${a.provincia}` },
    { t: 'Recetado', num: true, v: (a) => fmtN.format(a.recetado) }, { t: 'Disponible', num: true, v: (a) => a.disponible == null ? 'Sin datos' : fmtN.format(a.disponible) },
  ], items, ['Sin alertas este mes', 'Aparecen cuando se registran recetas en una zona.']));
};

// ---------------------------------------------------------------- vistas: gestión
V.revisar = async () => {
  // Por defecto: todos los pendientes, de cualquier usuario, provincia o municipio. Los filtros son opcionales.
  const { items } = await api('GET', '/api/vouchers?estado=pendiente');
  const sub = (x) => h('small', { style: 'display:block;color:var(--texto-2)' }, x);
  const medsDe = (v) => medsTexto(v.items);
  const unicos = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const filas = items.slice().sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.createdAt).localeCompare(String(b.createdAt)));
  let vistos = filas; let cambios = false;
  // Respuestas rápidas. Las que se pueden arreglar (fecha, medicamento, cantidad, precio) dejan que el usuario corrija
  // el voucher hasta fin de mes; si no lo hace, se elimina al cerrar el mes.
  const SUG_RECHAZO = [
    { texto: 'La fecha del voucher no pertenece al mes.', corregible: true },
    { texto: 'El medicamento cargado no coincide con la prescripción.', corregible: true },
    { texto: 'La cantidad no coincide con la prescripción.', corregible: true },
    { texto: 'El precio no coincide con el voucher.', corregible: true },
    { texto: 'Falta el médico o no coincide con la prescripción.', corregible: true },
    { texto: 'La foto no se ve clara. Vuelve a cargarla.', corregible: false },
    { texto: 'La foto no quedó guardada. Vuelve a cargarla.', corregible: false },
    { texto: 'Voucher repetido.', corregible: false },
    { texto: 'No es un voucher de esta farmacia.', corregible: false },
  ];
  const SUG_APROBAR = [{ texto: 'Todo coincide con la prescripción.' }, { texto: 'Verificado: medicamento, cantidad y fecha correctos.' }, { texto: 'Aprobado con observación: ' }];
  const CORREGIR = { texto: 'Dejar que lo corrija (fecha, medicamento, cantidad, precio o médico) hasta fin de mes. Si no lo corrige, se elimina al cerrar el mes.', marcada: true };
  const pedirAprobar = (v) => confirmar('Aprobar voucher', `¿Aprobar el voucher del ${fecha(v.fecha)} de ${v.dependiente} por ${RD(v.total)}? Contará para su comisión.`, { okTexto: 'Sí, aprobar', pedirMotivo: true, etiquetaMotivo: 'Nota (opcional)', sugerencias: SUG_APROBAR });
  const pedirRechazo = (v) => confirmar('Rechazar voucher', `¿Rechazar el voucher del ${fecha(v.fecha)} de ${v.dependiente} por ${RD(v.total)}? Elige o escribe el motivo: la dependiente lo verá.`, { okTexto: 'Sí, rechazar', pedirMotivo: true, sugerencias: SUG_RECHAZO, corregir: CORREGIR });
  async function decidir(v, aprobar) {
    const r = aprobar ? await pedirAprobar(v) : await pedirRechazo(v);
    if (r == null || r === false) return null;
    try {
      await api('POST', `/api/vouchers/${v.id}/${aprobar ? 'aprobar' : 'rechazar'}`, aprobar ? { motivo: r } : { motivo: r.motivo, corregible: r.corregible });
      cambios = true; return aprobar ? 'Aprobado' : r.corregible ? 'Rechazado: lo puede corregir' : 'Rechazado';
    } catch (e) { alert(e.message); return null; }
  }
  const etiquetasDe = (v) => ({ titulo: 'Datos del voucher', lineas: v.items.length ? v.items.map((i) => ({ texto: `${i.medicamento}${i.presentacion ? `, ${i.presentacion}` : ''}`, extra: `${cantLinea(i)} × ${RD(i.precio ?? (i.monto / (i.cantidad || 1)))} = ${RD(i.monto)}` })) : [{ texto: 'Sin medicamentos', extra: 'Agrégalos antes de aprobar' }],
    notas: [`Fecha del voucher: ${fecha(v.fecha)}`, v.medico ? `Médico: ${v.medico}` : 'Sin médico', v.establecimiento ? `Establecimiento: ${v.establecimiento}` : 'Sin establecimiento', v.cargadoPor ? `Cargado por ${v.cargadoPor}` : null].filter(Boolean), total: `Total ${RD(v.total)}` });
  // En la foto: los datos se corrigen al lado (medicamento, médico, establecimiento) y se aprueba sin cerrar.
  const abrirFoto = async (v) => {
    const [ms, cm] = await Promise.all([medicamentos(), catalogoMedicos()]);
    verAdjunto(v.foto.clave, vistos.filter((x) => x.foto).map((x) => {
      const pr = panelRevision({ tipo: 'vouchers', x, meds: ms, catMed: cm, alGuardar: () => { cambios = true; } });
      return {
        clave: x.foto.clave, nombre: `${x.dependiente} · ${x.farmacia ?? ''}`, detalle: () => `${x.municipio ? `${x.municipio}, ${x.provincia} · ` : ''}${medsDe(x)} · ${RD(x.total)}`, panel: pr.panel,
        etiquetas: () => etiquetasDe(x),
        acciones: [{ texto: 'Aprobar', clase: 'ok', accion: async () => ((await pr.listo()) ? decidir(x, true) : null) }, { texto: 'Rechazar', clase: 'no', accion: () => decidir(x, false) }],
      };
    }), { onClose: () => { if (cambios) router(); } });
  };
  const campos = [
    { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Dependiente, farmacia, medicamento, médico…', valor: (v) => [v.dependiente, v.farmacia, medsDe(v), v.medico, v.cargadoPor, v.referencia].join(' ') },
    { id: 'prov', etiqueta: 'Provincia', tipo: 'opciones', opciones: unicos(items.map((v) => v.provincia)), valor: (v) => v.provincia },
    { id: 'mun', etiqueta: 'Municipio', tipo: 'opciones', opciones: unicos(items.map((v) => v.municipio)), valor: (v) => v.municipio },
    { id: 'farm', etiqueta: 'Farmacia', tipo: 'opciones', opciones: unicos(items.map((v) => v.farmacia)), valor: (v) => v.farmacia },
    { id: 'dep', etiqueta: 'Dependiente', tipo: 'opciones', opciones: unicos(items.map((v) => v.dependiente)), valor: (v) => v.dependiente },
    { id: 'med', etiqueta: 'Medicamento', tipo: 'opciones', opciones: unicos(items.flatMap((v) => v.items.map((i) => i.medicamento))), valor: (v) => v.items.map((i) => i.medicamento) },
    { id: 'medico', etiqueta: 'Médico', tipo: 'opciones', opciones: [...unicos(items.map((v) => v.medico)), ...(items.some((v) => !v.medico) ? [{ value: '—', label: 'Sin médico' }] : [])], valor: (v) => v.medico ?? '—' },
    { id: 'por', etiqueta: 'Cargado por', tipo: 'opciones', opciones: unicos(items.map((v) => v.cargadoPor ?? 'La dependiente')), valor: (v) => v.cargadoPor ?? 'La dependiente' },
    { id: 'desde', etiqueta: 'Desde', tipo: 'desde', valor: (v) => v.fecha },
    { id: 'hasta', etiqueta: 'Hasta', tipo: 'hasta', valor: (v) => v.fecha },
    { id: 'min', etiqueta: 'Total desde RD$', tipo: 'minimo', valor: (v) => v.total },
  ];
  // Selección: una por una o todas las que se ven con los filtros (en todas las páginas).
  const sel = new Set();
  const elegidos = () => vistos.filter((v) => sel.has(v.id));
  const marcaTodos = h('input', { type: 'checkbox', 'aria-label': 'Seleccionar todos los vouchers que se ven con los filtros' });
  marcaTodos.addEventListener('change', () => { if (marcaTodos.checked) vistos.forEach((v) => sel.add(v.id)); else sel.clear(); document.querySelectorAll('input[data-sel-voucher]').forEach((c) => { c.checked = sel.has(c.dataset.selVoucher); c.closest('tr')?.classList.toggle('fila-sel', c.checked); }); pintarLote(); });
  const loteCaja = h('div', { class: 'lote-barra' });
  function pintarLote() {
    const es = elegidos(); const n = es.length; const objetivo = n ? es : vistos;
    marcaTodos.checked = n > 0 && n === vistos.length; marcaTodos.indeterminate = n > 0 && n < vistos.length;
    const total = RD(objetivo.reduce((t, v) => t + v.total, 0));
    loteCaja.replaceChildren(...(vistos.length < 2 && !n ? [] : [
      h('span', { class: 'lote-estado' }, n ? `${fmtN.format(n)} seleccionado(s) · ${total}` : `Ninguno seleccionado. Los botones actúan sobre los ${fmtN.format(vistos.length)} que se ven.`),
      h('div', { class: 'acciones', style: 'margin:0' },
        h('button', { class: 'btn', type: 'button', onclick: () => todos(true) }, n ? `Aprobar seleccionados (${fmtN.format(n)})` : `Aprobar todos (${fmtN.format(vistos.length)})`),
        h('button', { class: 'btn-sec btn-peligro', type: 'button', onclick: () => todos(false) }, n ? `Rechazar seleccionados (${fmtN.format(n)})` : `Rechazar todos (${fmtN.format(vistos.length)})`),
        n ? h('button', { class: 'btn-enlace', type: 'button', onclick: () => { marcaTodos.checked = false; marcaTodos.indeterminate = false; marcaTodos.dispatchEvent(new Event('change')); } }, 'Quitar selección') : null),
    ]));
  }
  async function todos(aprobar) {
    const vs = elegidos().length ? elegidos() : vistos; if (!vs.length) return;
    const que = elegidos().length ? 'Son los que seleccionaste.' : 'Son todos los que se ven con los filtros de ahora.';
    const total = RD(vs.reduce((n, v) => n + v.total, 0));
    const r = aprobar
      ? await confirmar(`Aprobar ${fmtN.format(vs.length)} voucher(s)`, `¿Seguro que quieres aprobar ${fmtN.format(vs.length)} voucher(s) por ${total} en total? ${que} Contarán para la comisión de cada dependiente.`, { okTexto: `Sí, aprobar ${fmtN.format(vs.length)}`, pedirMotivo: true, etiquetaMotivo: 'Nota (opcional)', sugerencias: SUG_APROBAR })
      : await confirmar(`Rechazar ${fmtN.format(vs.length)} voucher(s)`, `¿Seguro que quieres rechazar ${fmtN.format(vs.length)} voucher(s) por ${total} en total? ${que} Elige o escribe el motivo: cada dependiente lo verá.`, { okTexto: `Sí, rechazar ${fmtN.format(vs.length)}`, pedirMotivo: true, sugerencias: SUG_RECHAZO, corregir: CORREGIR });
    if (r == null || r === false) return;
    try {
      const out = await api('POST', '/api/vouchers/decidir', { ids: vs.map((v) => v.id), aprobar, ...(aprobar ? { motivo: r } : { motivo: r.motivo, corregible: r.corregible }) });
      aviso(out.errores.length ? `${fmtN.format(out.hechos)} ${aprobar ? 'aprobado(s)' : 'rechazado(s)'}; ${out.errores.length} no se pudieron: ${out.errores[0].error}` : `Listo: ${fmtN.format(out.hechos)} voucher(s) ${aprobar ? 'aprobado(s)' : 'rechazado(s)'}.`, out.errores.length ? 'error' : 'ok');
    } catch (e) { alert(e.message); }
    router();
  }
  const cols = [
    { t: marcaTodos, etiqueta: 'Seleccionar este voucher', clase: 'td-sel', v: (v) => { const c = h('input', { type: 'checkbox', 'data-sel-voucher': v.id, 'aria-label': `Seleccionar voucher de ${v.dependiente} del ${fecha(v.fecha)} por ${RD(v.total)}` }); c.checked = sel.has(v.id); c.addEventListener('change', () => { if (c.checked) sel.add(v.id); else sel.delete(v.id); c.closest('tr')?.classList.toggle('fila-sel', c.checked); pintarLote(); }); queueMicrotask(() => c.closest('tr')?.classList.toggle('fila-sel', c.checked)); return h('span', { class: 'celda-sel' }, c); } },
    { t: 'Dependiente', v: (v) => [v.dependiente, sub(v.farmacia ?? ''), v.municipio ? sub(`${v.municipio}, ${v.provincia}`) : null] },
    { t: 'Foto', v: (v) => (v.foto ? h('button', { class: 'btn-sec btn-peq btn-suave', onclick: () => abrirFoto(v) }, 'Ver foto') : v.referencia ?? '') }, { t: 'Fecha', v: (v) => fecha(v.fecha) },
    { t: 'Medicamentos', v: (v) => [v.items.length ? medsDe(v) : null, v.medico ? sub(v.medico) : null, v.establecimiento ? sub(v.establecimiento) : null, faltaDe(v).length ? h('span', { class: 'chip pendiente falta-chip' }, `Falta: ${faltaDe(v).join(', ')}`) : null,
      h('button', { class: 'btn-enlace btn-completar', type: 'button', onclick: async () => { if (await corregirRevision({ tipo: 'vouchers', x: v, foto: v.foto?.clave })) router(); } }, 'Corregir datos')] }, { t: 'Total', num: true, v: (v) => RD(v.total) },
    { t: '', clase: 'td-acciones', v: (v) => h('span', { class: 'acciones', style: 'margin:0;flex-wrap:nowrap' }, h('button', { class: 'btn btn-peq', disabled: faltaDe(v).length > 0, title: faltaDe(v).length ? `Antes de aprobar, pon: ${faltaDe(v).join(', ')} (Corregir datos)` : null, onclick: async () => { if (await decidir(v, true)) router(); } }, 'Aprobar'), h('button', { class: 'btn-sec btn-peq', onclick: async () => { if (await decidir(v, false)) router(); } }, 'Rechazar')) },
  ];

  return vista('Vouchers por revisar', 'Todos los pendientes, de cualquier dependiente, provincia o municipio. Solo los aprobados cuentan para la comisión. En la foto puedes comparar lo cargado, corregir el medicamento, el médico o el establecimiento, y aprobar o rechazar sin cerrarla.',
    listaFiltrada('revisar', filas, campos, (vs, activos) => { vistos = vs; for (const id of [...sel]) if (!vs.some((v) => v.id === id)) sel.delete(id); pintarLote(); return h('div', {}, loteCaja, tabla(cols, vs, activos ? ['Ningún voucher pendiente con estos filtros', 'Cambia o limpia los filtros.'] : ['No hay vouchers pendientes', 'Cuando un dependiente cargue uno, aparecerá aquí.'], { porPagina: 25 })); }, (vs) => `Total ${RD(vs.reduce((n, v) => n + v.total, 0))}`));
};
V.comisiones = async () => {
  const puedeConfig = ['administrador', 'gerencia', 'finanzas'].includes(yo.role);
  const [cfg, deps] = await Promise.all([api('GET', '/api/comisiones/config'), api('GET', '/api/dependientes')]);
  const bloques = [];
  if (puedeConfig) {
    const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar configuración');
    const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Configuración general'),
      h('div', { class: 'form-fila' }, campo('porcentaje', 'Porcentaje de comisión', { type: 'number', min: 0, max: 100, step: 0.01, value: cfg.global?.porcentaje ?? '', inputmode: 'decimal' }),
        campo('periodo', 'Período de pago', { options: [{ value: 'quincenal', label: 'Quincenal' }, { value: 'mensual', label: 'Mensual' }], value: cfg.global?.periodo })),
      h('div', { class: 'acciones' }, b));
    f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/comisiones/config', { porcentaje: f.porcentaje.value, periodo: f.periodo.value }))) router(); });
    bloques.push(S('config', 'Configuración general', f));
  }
  if (!cfg.global) bloques.push(h('div', { class: 'aviso' }, 'Todavía no hay porcentaje ni período configurados. Hasta entonces no se calculan comisiones.'));
  const sel = campo('dep', 'Dependiente', { options: deps.items.map((d) => ({ value: d.id, label: `${d.fullName}${d.pharmacy ? `, ${d.pharmacy}` : ''}` })), placeholder: 'Elige un dependiente' });
  // Período: una lista con el actual y los anteriores, según la configuración (mensual o quincenal).
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const periodos = (tipo) => {
    const [y0, m0] = hoy().split('-').map(Number); const d0 = Number(hoy().slice(8, 10)); const out = [];
    for (let k = 0; k < 13; k++) {
      const d = new Date(Date.UTC(y0, m0 - 1 - k, 1)); const y = d.getUTCFullYear(); const m = d.getUTCMonth() + 1; const mm = String(m).padStart(2, '0');
      const ult = new Date(Date.UTC(y, m, 0)).getUTCDate();
      if (tipo === 'quincenal') {
        if (!(k === 0 && d0 <= 15)) out.push({ value: `${y}-${mm}-Q2`, label: `16 al ${ult} de ${MESES[m - 1]} ${y}` });
        out.push({ value: `${y}-${mm}-Q1`, label: `1 al 15 de ${MESES[m - 1]} ${y}` });
      } else out.push({ value: `${y}-${mm}`, label: `${MESES[m - 1][0].toUpperCase()}${MESES[m - 1].slice(1)} ${y}` });
    }
    out[0].label += ' (actual)';
    return out;
  };
  const per = h('div', { class: 'field' }, h('label', { for: 'per' }, 'Período'), h('select', { id: 'per', 'data-sin-buscador': '1', disabled: true }, h('option', { value: '' }, 'Elige primero el dependiente')));
  const selPer = per.querySelector('select'); let tipoPer = null;
  const detalle = h('div', {});
  const ver = async () => {
    const id = sel.querySelector('select').value; if (!id) return;
    const p = selPer.value;
    try {
      const r = await api('GET', `/api/comisiones/resumen?dependienteId=${id}${p ? `&periodo=${encodeURIComponent(p)}` : ''}`);
      if (r.configurado && r.tipo !== tipoPer) {
        tipoPer = r.tipo;
        selPer.replaceChildren(...periodos(r.tipo).map((o) => h('option', { value: o.value }, o.label)));
        selPer.value = r.periodo.clave; selPer.disabled = false;
      }
      const kids = [resumenComision(r)];
      try { const cb = await api('GET', `/api/banco/${id}`); kids.push(h('div', { class: 'tarjeta', style: 'margin-top:1rem' }, h('h2', {}, 'Cuenta para el pago'), tarjetaCuenta(cb.cuenta, deps.items.find((d) => d.id === id)?.fullName))); } catch { /* sin permiso */ }
      if (r.configurado && !r.cierre && puedeConfig && r.periodo.hasta < hoy()) kids.push(h('div', { class: 'acciones' }, h('button', { class: 'btn', onclick: async () => {
        if (!(await confirmar('Cerrar período', `Cerrar ${r.periodo.clave} con una comisión de ${RD(r.comision)}. Después no se pueden aprobar ni cargar vouchers de ese período.`, { okTexto: 'Cerrar período' }))) return;
        try { await api('POST', '/api/comisiones/cierres', { dependienteId: id, periodo: r.periodo.clave }); ver(); } catch (e) { alert(e.message); }
      } }, 'Cerrar período')));
      if (r.cierre) kids.push(h('div', { class: 'aviso ok' }, `Período cerrado el ${fecha(r.cierre.createdAt)}.`));
      else if (r.configurado && puedeConfig && r.periodo.hasta >= hoy()) kids.push(h('p', { class: 'hint' }, `Este período termina el ${fecha(r.periodo.hasta)}. Se podrá cerrar desde el día siguiente.`));
      detalle.replaceChildren(...kids);
    } catch (e) { detalle.replaceChildren(h('div', { class: 'aviso error' }, e.message)); }
  };
  sel.querySelector('select').addEventListener('change', ver);
  selPer.addEventListener('change', ver);
  bloques.push(S('dep', 'Comisión por dependiente', h('div', { class: 'tarjeta' }, h('h2', {}, 'Comisión por dependiente'), deps.items.length ? h('div', { class: 'form-fila' }, sel, per) : h('p', { class: 'vacio' }, 'Aún no hay dependientes con cuenta activa.'), detalle)));
  return vistaS('comisiones', ['dep', 'config'], 'Comisiones', 'Configura el porcentaje, revisa lo acumulado y cierra cada período para pagarlo.', ...bloques);
};
V.reportes = async () => {
  const q = new URLSearchParams(location.hash.split('?')[1]);
  const mes = q.get('mes') || mesActual(); const agrupar = q.get('agrupar') || 'medicamento';
  const r = await api('GET', `/api/reportes/recetas?mes=${mes}&agrupar=${agrupar}`);
  const OPC = { medicamento: 'Medicamento', linea: 'Línea', promotora: 'Promotora', medico: 'Médico', especialidad: 'Especialidad', provincia: 'Provincia', municipio: 'Municipio', centro: 'Centro de salud' };
  const sel = h('select', { id: 'agrupar' }, Object.entries(OPC).map(([v, l]) => h('option', { value: v, selected: v === agrupar }, l)));
  sel.addEventListener('change', () => { location.hash = `#reportes?mes=${mes}&agrupar=${sel.value}`; });
  return vista('Reporte de recetas', `${fmtN.format(r.totalRecetas)} recetas registradas en el mes.`,
    h('div', { class: 'form-fila', style: 'max-width:30rem' }, filtroMes(mes, 'reportes', () => `agrupar=${agrupar}`), h('div', { class: 'field' }, h('label', { for: 'agrupar' }, 'Agrupar por'), sel)),
    tabla([{ t: OPC[agrupar], v: (f) => f.clave }, { t: 'Recetas', num: true, v: (f) => fmtN.format(f.recetas) }, { t: 'Unidades', num: true, v: (f) => fmtN.format(f.unidades) }],
      r.filas, ['No hay recetas en este mes', 'El reporte se llena cuando las promotoras registran recetas.']));
};
V.inventario = async () => {
  const [fs, ms] = await Promise.all([api('GET', '/api/catalogo/farmacias'), medicamentos()]);
  const b = h('button', { class: 'btn', type: 'submit' }, 'Registrar inventario');
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Unidades disponibles en farmacia'),
    fs.items.length ? null : h('div', { class: 'aviso' }, 'Primero agrega farmacias en Catálogo.'),
    h('div', { class: 'form-fila' },
      campo('farmaciaId', 'Farmacia', { options: fs.items.map((x) => ({ value: x.id, label: `${x.nombre}, ${x.municipio}` })) }),
      campo('medicamentoId', 'Medicamento', { options: ms.map((m) => ({ value: m.id, label: m.nombre })) }),
      campo('unidades', 'Unidades disponibles', { type: 'number', min: 0, step: 1, inputmode: 'numeric' }),
      campo('fechaCorte', 'Fecha del conteo', { type: 'date', value: hoy(), max: hoy() })),
    h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(f, b, () => api('POST', '/api/inventario', { farmaciaId: f.farmaciaId.value, medicamentoId: f.medicamentoId.value, unidades: Number(f.unidades.value), fechaCorte: f.fechaCorte.value }));
    if (r) { estado(f.querySelector('.aviso:last-of-type') ?? f.appendChild(h('div', { class: 'aviso' })), 'ok', 'Inventario registrado.'); f.unidades.value = ''; }
  });
  // Cargar ventas por archivo: plantilla de Excel, o factura en PDF / foto leída con inteligencia artificial.
  const mes = hoy().slice(0, 7);
  const [{ ia }, cargadas] = await Promise.all([api('GET', '/api/ventas/estado').catch(() => ({ ia: false })), api('GET', `/api/ventas?mes=${mes}`).then((x) => x.items).catch(() => [])]);
  const vistaPrevia = h('div', { 'aria-live': 'polite' });
  const bLeer = h('button', { class: 'btn', type: 'submit' }, 'Leer archivo');
  const fv = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Cargar lo que se vendió a cada farmacia'),
    h('p', { class: 'hint' }, ia
      ? 'Sube la plantilla de Excel, o la factura o el reporte en PDF, Excel o foto: la plataforma lo lee con inteligencia artificial. Antes de guardar verás cada línea para revisarla. Al guardar, el inventario de cada farmacia sube con las unidades vendidas.'
      : 'Sube la plantilla de Excel con las ventas. Antes de guardar verás cada línea para revisarla. Al guardar, el inventario de cada farmacia sube con las unidades vendidas. La lectura de facturas en PDF o fotos con inteligencia artificial está desactivada por ahora.'),
    h('div', { class: 'form-fila' }, campo('archivoVentas', 'Archivo', { type: 'file', accept: ia ? '.xlsx,.csv,application/pdf,image/jpeg,image/png,image/webp' : '.xlsx,.csv' }, ia ? '(Excel, CSV, PDF o foto; hasta 6 MB)' : '(Excel o CSV; hasta 6 MB)')),
    h('div', { class: 'acciones' }, bLeer, h('a', { class: 'btn-sec', href: 'assets/plantillas/ventas.xlsx', download: 'plantilla-ventas-fersuaz.xlsx' }, 'Descargar plantilla')), vistaPrevia);
  fv.addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = fv.archivoVentas.files[0];
    const r = await enviar(fv, bLeer, async () => {
      if (!file) throw new ApiError(422, { error: 'Elige el archivo.', fields: { archivoVentas: 'Elige el archivo.' } });
      if (file.size > 6 * 1024 * 1024) throw new ApiError(413, { error: 'El archivo no puede pasar de 6 MB.', fields: { archivoVentas: 'Archivo demasiado grande.' } });
      bLeer.textContent = /pdf|image/.test(file.type) ? 'Leyendo con inteligencia artificial…' : 'Leyendo…';
      return api('POST', '/api/ventas/leer', { archivo: { nombre: file.name, tipo: file.type, base64: await archivoB64(file) } });
    });
    bLeer.textContent = 'Leer archivo';
    if (r) pintarVistaPrevia(r);
  });
  function pintarVistaPrevia(r) {
    const filas = r.filas.map((x) => ({ ...x, incluir: true }));
    const sel = (x, k, ops, etiqueta) => {
      const s = h('select', { 'aria-label': `${etiqueta}, línea ${x.n}` }, h('option', { value: '' }, `Elige ${k === 'farmaciaId' ? 'la farmacia' : 'el medicamento'}`),
        ...ops.map((o) => h('option', { value: o.id, selected: o.id === x[k] }, k === 'farmaciaId' ? `${o.nombre}, ${o.municipio}` : o.nombre)),
        // Debajo de las sugerencias, toda la lista (se abre con buscador), por si la correcta no salió sugerida.
        ...(k === 'farmaciaId' ? fs.items.map((o) => ({ id: o.id, txt: `${o.nombre}, ${o.municipio}` })) : ms.map((o) => ({ id: o.id, txt: `${o.nombre}${o.presentacion ? ` ${o.presentacion}` : ''}` })))
          .filter((o) => !ops.some((p) => p.id === o.id)).map((o) => h('option', { value: o.id }, o.txt)));
      s.addEventListener('change', () => { x[k] = s.value || null; contar(); });
      return s;
    };
    const num = (x, k, etiqueta, paso) => { const i = h('input', { type: 'number', min: 0, step: paso, value: x[k] ?? '', 'aria-label': `${etiqueta}, línea ${x.n}` }); i.addEventListener('input', () => { x[k] = i.value === '' ? null : Number(i.value); contar(); }); return i; };
    const fechaIn = (x) => { const i = h('input', { type: 'date', value: x.fecha ?? '', max: hoy(), 'aria-label': `Fecha, línea ${x.n}` }); i.addEventListener('input', () => { x.fecha = i.value || null; contar(); }); return i; };
    const lista = (x) => x.incluir && x.farmaciaId && x.medicamentoId && Number.isInteger(x.unidades) && x.unidades > 0 && x.fecha;
    const bGuardar = h('button', { class: 'btn', type: 'button' }, 'Guardar');
    const resumen = h('p', { class: 'hint' });
    const contar = () => { const n = filas.filter(lista).length; const fuera = filas.filter((x) => x.incluir && !lista(x)).length; bGuardar.textContent = `Guardar ${fmtN.format(n)} línea(s)`; bGuardar.disabled = !n || fuera > 0; resumen.textContent = fuera ? `${fuera} línea(s) incluidas tienen datos por completar: corrígelas o quítalas.` : `${n} línea(s) listas.`; };
    const tablaV = h('div', { class: 'tabla-montos ventas-previa' }, h('table', {}, h('thead', {}, h('tr', {}, ...['Incluir', 'En el archivo', 'Farmacia', 'Medicamento', 'Unidades', 'Precio RD$', 'Fecha', 'Factura'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, filas.map((x) => {
        const inc = h('input', { type: 'checkbox', checked: true, 'aria-label': `Incluir línea ${x.n}` }); inc.addEventListener('change', () => { x.incluir = inc.checked; tr.classList.toggle('fila-fuera', !inc.checked); contar(); });
        const tr = h('tr', { class: x.avisos.length ? 'fila-revisar' : null }, h('td', {}, inc),
          h('td', {}, h('small', {}, `${x.original.farmacia}${x.original.municipio ? `, ${x.original.municipio}` : ''}`), h('small', { style: 'display:block' }, x.original.medicamento), x.avisos.length ? h('small', { class: 'precio-subio' }, x.avisos.join('. ')) : null),
          h('td', {}, sel(x, 'farmaciaId', x.farmaciaOpciones, 'Farmacia')), h('td', {}, sel(x, 'medicamentoId', x.medicamentoOpciones, 'Medicamento')),
          h('td', {}, num(x, 'unidades', 'Unidades', 1)), h('td', {}, num(x, 'precioUnitario', 'Precio', 0.01)), h('td', {}, fechaIn(x)), h('td', {}, h('small', {}, x.factura ?? '')));
        return tr;
      }))));
    bGuardar.addEventListener('click', async () => {
      bGuardar.disabled = true;
      try {
        const out = await api('POST', '/api/ventas/confirmar', { filas: filas.filter(lista).map(({ farmaciaId, medicamentoId, unidades, precioUnitario, fecha, factura }) => ({ farmaciaId, medicamentoId, unidades, precioUnitario, fecha, factura })), archivo: r.archivo, fuente: r.fuente });
        vistaPrevia.replaceChildren(h('div', { class: 'aviso ok' }, `Se guardaron ${fmtN.format(out.insertadas)} línea(s): ${fmtN.format(out.unidades)} unidades por ${RD(out.monto)}. Se actualizó el inventario de ${fmtN.format(out.inventarioActualizado)} producto(s) en farmacias.${out.duplicadas ? ` ${out.duplicadas} línea(s) ya estaban cargadas y no se repitieron.` : ''}`),
          h('div', { class: 'acciones' }, h('button', { class: 'btn-sec', type: 'button', onclick: () => router() }, 'Ver ventas cargadas')));
      } catch (e2) { alert(e2.fields ? Object.values(e2.fields).join(' ') : e2.message); bGuardar.disabled = false; }
    });
    vistaPrevia.replaceChildren(...[h('h3', { style: 'margin:1.5rem 0 .25rem' }, `Vista previa: ${fmtN.format(filas.length)} línea(s) ${r.fuente === 'ia' ? 'leídas con inteligencia artificial' : 'de la plantilla'}`),
      r.fuente === 'ia' ? h('p', { class: 'hint' }, 'Revisa cada línea: la inteligencia artificial puede equivocarse con letras poco claras. Las marcadas en rojo necesitan tu ayuda.') : null,
      r.notas ? h('div', { class: 'aviso' }, `Nota de la lectura: ${r.notas}`) : null, tablaV, resumen, h('div', { class: 'acciones' }, bGuardar)].filter(Boolean));
    contar();
  }
  const tablaCargadas = tabla([
    { t: 'Fecha', v: (x) => fecha(x.fecha) }, { t: 'Farmacia', v: (x) => [x.farmacia, h('small', { style: 'display:block;color:var(--texto-2)' }, x.municipio)] }, { t: 'Medicamento', v: (x) => x.medicamento },
    { t: 'Unidades', num: true, v: (x) => fmtN.format(x.unidades) }, { t: 'Monto', num: true, v: (x) => x.monto != null ? RD(x.monto) : '' }, { t: 'Factura', v: (x) => x.factura ?? '' },
    { t: 'Origen', v: (x) => x.fuente === 'ia' ? 'Leído con IA' : 'Plantilla' }], cargadas, ['Aún no hay ventas cargadas este mes', 'Sube la plantilla o una factura en "Cargar ventas".']);
  return vistaS('inventario', ['ventas', 'conteo', 'cargadas'], 'Inventario en farmacias', 'Lo vendido a cada farmacia y sus conteos. Las alertas comparan las recetas de la zona con el inventario de cada farmacia.',
    S('ventas', 'Cargar ventas', fv), S('conteo', 'Conteo manual', f), S('cargadas', `Ventas del mes (${fmtN.format(cargadas.length)})`, tablaCargadas));
};
const APORTE_TIPO = { anual: 'Anual', mensual: 'Mensual', rango: 'Por rango' };
/** Revisar al médico antes de aprobar: nombre, especialidad y el tipo de aporte que eligió (se puede cambiar). */
async function revisarMedico(u, especialidades = []) {
  const m = u.medico;
  const nombre = h('input', { id: 'rm-nombre', value: u.fullName, autocomplete: 'off' });
  const esp = h('select', { id: 'rm-esp' }, ...especialidades.map((x) => h('option', { value: x, selected: x === m.especialidad }, x)));
  const ops = Object.entries(APORTE_TIPO).map(([v, t]) => h('label', { class: 'opcion-tarjeta' }, h('input', { type: 'radio', name: 'rm-aporte', value: v, checked: v === m.aporteSolicitado }),
    h('span', {}, h('strong', {}, t), v === m.aporteSolicitado ? h('small', {}, 'Lo eligió el médico') : null)));
  const err = h('p', { class: 'error', role: 'alert' });
  const dlg = dialogoPR(`Revisar médico: ${u.fullName}`, [
    h('p', { class: 'hint' }, `${u.email}${u.phone ? `, ${u.phone}` : ''}. Revisa sus datos y confirma o cambia el tipo de aporte.`),
    h('div', { class: 'field' }, h('label', { for: 'rm-nombre' }, 'Nombre del médico'), nombre),
    h('div', { class: 'field' }, h('label', { for: 'rm-esp' }, 'Especialidad'), esp),
    m.lugares.length ? h('div', { class: 'field' }, h('span', { class: 'etq' }, 'Dónde trabaja'), h('ul', { class: 'rm-lugares' }, m.lugares.map((l) => h('li', {}, `${l.nombre}, ${l.municipio}, ${l.provincia}`)))) : null,
    h('fieldset', { class: 'rm-aporte' }, h('legend', {}, 'Tipo de aporte'), m.aporteSolicitado ? null : h('p', { class: 'hint' }, 'Se registró antes de esta opción: elige el tipo.'), h('div', { class: 'rm-ops' }, ops)),
    h('p', { class: 'hint' }, 'Al aprobar te llega un aviso para completar el aporte (fechas, monto y medicamentos) en Aportes a médicos.'), err,
  ], { ok: 'Aprobar médico', ancho: true });
  dlg.d.querySelector('form').addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'ok') return;
    e.preventDefault();
    const tipo = dlg.d.querySelector('input[name=rm-aporte]:checked')?.value;
    if (!tipo) { err.textContent = 'Elige el tipo de aporte.'; return; }
    try { await api('POST', `/api/auth/requests/${u.id}/aprobar`, { nombre: nombre.value, especialidad: esp.value, aporteTipo: tipo }); cache.catMed = null; dlg.d.close('ok'); router(); }
    catch (x) { err.textContent = x.fields ? Object.values(x.fields).join(' ') : x.message; }
  });
}
V.solicitudes = async () => {
  const { pending, especialidades = [] } = await api('GET', '/api/auth/pending');
  const decidir = async (u, ok) => {
    if (!(await confirmar(ok ? 'Aprobar cuenta' : 'Rechazar cuenta', `${ok ? 'Aprobar' : 'Rechazar'} la solicitud de ${u.fullName} como ${ROLES[u.role]}.`, { okTexto: ok ? 'Aprobar cuenta' : 'Rechazar cuenta' }))) return;
    try { await api('POST', `/api/auth/requests/${u.id}/${ok ? 'aprobar' : 'rechazar'}`); } catch (e) { alert(e.message); }
    router();
  };
  const deps = await api('GET', '/api/usuarios/dependientes').then((x) => x.items).catch(() => []);
  const cuentas = await api('GET', '/api/banco/cuentas').then((x) => Object.fromEntries(x.items.map((c) => [c.usuarioId, c]))).catch(() => ({}));
  const ligar = async (d) => {
    const opciones = d.candidatas.length ? d.candidatas : [];
    const dlg = $('#dialogo'); $('#dialogo-titulo').textContent = `Farmacia de ${d.nombre}`;
    const sel = h('select', { id: 'dep-farm' }, h('option', { value: '' }, 'Elige la farmacia'), ...opciones.map((f) => h('option', { value: f.id }, `${f.nombre} (${f.municipio}, ${f.provincia})`)));
    const busc = h('input', { id: 'dep-busca', type: 'search', placeholder: 'Escribe parte del nombre' });
    let todas = null;
    busc.addEventListener('input', async () => {
      todas ??= (await api('GET', '/api/catalogo/farmacias')).items;
      const k = busc.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const xs = todas.filter((f) => f.nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(k)).slice(0, 40);
      sel.replaceChildren(h('option', { value: '' }, xs.length ? 'Elige la farmacia' : 'Sin resultados'), ...xs.map((f) => h('option', { value: f.id }, `${f.nombre} (${f.municipio}, ${f.provincia})`)));
    });
    $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, `Escribió: ${d.escrita ?? 'sin farmacia'}${d.provinciaEscrita ? `, ${d.provinciaEscrita}` : ''}.`), h('label', { for: 'dep-busca', class: 'hint' }, 'Buscar en el catálogo'), busc, h('label', { for: 'dep-farm', class: 'hint', style: 'display:block;margin-top:.75rem' }, 'Farmacia'), sel);
    $('#dialogo-ok').textContent = 'Guardar'; dlg.showModal();
    const ok = await new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
    if (!ok || !sel.value) return;
    try { await api('POST', `/api/usuarios/${d.id}/farmacia`, { farmaciaId: sel.value }); } catch (e) { alert(e.message); }
    router();
  };
  const tablaDepsDe = (lista) => tabla([
    { t: 'Dependiente', v: (d) => [d.nombre, d.encargada ? h('span', { class: 'chip ok', style: 'margin-left:.4rem' }, 'Encargada: carga reportes') : null, d.escrita ? h('small', { style: 'display:block;color:var(--texto-2)' }, `Escribió: ${d.escrita}`) : null] },
    { t: 'Farmacia', v: (d) => d.farmacia ? [d.farmacia.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, [d.farmacia.sector, d.farmacia.municipio, d.farmacia.provincia].filter(Boolean).join(', '))] : h('span', { class: 'chip pendiente' }, 'Sin ligar') },
    { t: 'Cuenta de banco', v: (d) => cuentas[d.id] ? [cuentas[d.id].bancoNombre, h('small', { style: 'display:block;color:var(--texto-2)' }, `${cuentas[d.id].tipoNombre}, ${cuentas[d.id].numero}`)] : h('span', { class: 'chip pendiente' }, 'Sin cuenta') },
    { t: '', v: (d) => yo.role !== 'finanzas' ? h('button', { class: 'btn-sec btn-peq', onclick: () => ligar(d) }, d.farmacia ? 'Cambiar' : 'Ligar') : '' },
  ], lista, lista === deps ? ['No hay dependientes activas', 'Aparecen aquí cuando se aprueban sus cuentas.'] : ['Ninguna dependiente en este grupo', 'Elige otra opción del filtro.']);
  // Filtro por cuenta de banco: todas, con cuenta o sin cuenta.
  const conCuenta = deps.filter((d) => cuentas[d.id]); const sinCuenta = deps.filter((d) => !cuentas[d.id]);
  const tablaDeps = h('div', {});
  const pintarDeps = (filtro, enfocar = false) => {
    const lista = filtro === 'con' ? conCuenta : filtro === 'sin' ? sinCuenta : deps;
    const seg = segmentos('Filtrar por cuenta de banco', [['todas', `Todas (${fmtN.format(deps.length)})`], ['con', `Con cuenta (${fmtN.format(conCuenta.length)})`], ['sin', `Sin cuenta (${fmtN.format(sinCuenta.length)})`]], filtro, (id) => pintarDeps(id, true));
    tablaDeps.replaceChildren(...(deps.length ? [h('div', { class: 'deps-filtro' }, seg)] : []), tablaDepsDe(lista));
    if (enfocar) seg.querySelector('[aria-selected="true"]')?.focus();
  };
  pintarDeps('todas');
  // Decidir varias a la vez: marcar con la casilla (o todas) y aprobar o rechazar en un solo paso.
  // El servidor vuelve a revisar cada una con el rol de quien decide; las que no le tocan quedan pendientes.
  const marcadas = new Set();
  const casillas = () => [...document.querySelectorAll('input[data-solicitud]')];
  const todas = h('input', { type: 'checkbox', id: 'sol-todas' });
  const bAprobar = h('button', { class: 'btn btn-peq', type: 'button' }); const bRechazar = h('button', { class: 'btn-sec btn-peq', type: 'button' });
  const bAprobarTodas = h('button', { class: 'btn-sec btn-peq', type: 'button' }, `Aprobar todas (${fmtN.format(pending.length)})`);
  const pintarLote = () => {
    const n = marcadas.size;
    bAprobar.textContent = `Aprobar seleccionadas (${fmtN.format(n)})`; bRechazar.textContent = `Rechazar seleccionadas (${fmtN.format(n)})`;
    bAprobar.disabled = bRechazar.disabled = !n;
    todas.checked = n > 0 && n === pending.length; todas.indeterminate = n > 0 && n < pending.length;
    for (const c of casillas()) c.checked = marcadas.has(c.dataset.solicitud);
  };
  todas.addEventListener('change', () => { marcadas.clear(); if (todas.checked) pending.forEach((u) => marcadas.add(u.id)); pintarLote(); });
  const decidirLote = async (ids, ok) => {
    const lista = pending.filter((u) => ids.includes(u.id));
    if (!lista.length) return;
    const nombres = lista.slice(0, 6).map((u) => `${u.fullName} (${ROLES[u.role]})`).join(', ') + (lista.length > 6 ? ` y ${lista.length - 6} más` : '');
    if (!(await confirmar(ok ? 'Aprobar cuentas' : 'Rechazar cuentas', `${ok ? 'Aprobar' : 'Rechazar'} ${fmtN.format(lista.length)} solicitud(es): ${nombres}.`, { okTexto: ok ? `Aprobar ${lista.length}` : `Rechazar ${lista.length}` }))) return;
    let hechas = 0; const fallas = [];
    avisosEnPausa = true;
    try {
      for (const u of lista) {
        try { await api('POST', `/api/auth/requests/${u.id}/${ok ? 'aprobar' : 'rechazar'}`); hechas++; } catch (e) { fallas.push(`${u.fullName}: ${e.message}`); }
      }
    } finally { avisosEnPausa = false; }
    aviso(`Listo: ${fmtN.format(hechas)} ${ok ? 'aprobada(s)' : 'rechazada(s)'}.${fallas.length ? ` ${fallas.length} no se pudo: ${fallas.join(' ')}` : ''}`, fallas.length ? 'error' : 'ok');
    router();
  };
  bAprobar.addEventListener('click', () => decidirLote([...marcadas], true));
  bRechazar.addEventListener('click', () => decidirLote([...marcadas], false));
  bAprobarTodas.addEventListener('click', () => decidirLote(pending.map((u) => u.id), true));
  const lote = pending.length ? h('div', { class: 'sol-lote' },
    h('label', { class: 'check', for: 'sol-todas' }, todas, h('span', {}, 'Seleccionar todas')),
    h('div', { class: 'acciones', style: 'margin:0' }, bAprobar, bRechazar, bAprobarTodas)) : null;
  pintarLote();
  // Revisar acceso: por qué alguien no puede entrar (cuenta, estado, intentos) y restablecer su contraseña.
  const acceso = h('div', {});
  {
    const fh = (x) => (x ? new Date(x).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santo_Domingo' }) : 'Nunca registrado');
    const inp = h('input', { id: 'acc-login', name: 'login', type: 'search', autocomplete: 'off', spellcheck: 'false', placeholder: 'nombre@gmail.com o jperez', 'aria-describedby': 'acc-login-e' });
    const b = h('button', { class: 'btn', type: 'submit' }, 'Revisar');
    const res = h('div', { 'aria-live': 'polite' });
    const f = h('form', { class: 'tarjeta acc-form', novalidate: true }, h('h2', {}, 'Revisar acceso de una persona'),
      h('p', { class: 'hint' }, 'Escribe el correo o el usuario con el que intenta entrar. Verás si la cuenta existe, su estado, sus últimos intentos y por qué falló cada uno. Nunca se guarda ni se muestra la contraseña.'),
      h('div', { class: 'acc-buscar' }, h('div', { class: 'field' }, h('label', { for: 'acc-login' }, 'Correo o usuario'), inp, h('p', { class: 'error', id: 'acc-login-e', dataset: { for: 'login' } })), b));
    const tablaIntentos = (xs) => xs.length ? tabla([{ t: 'Fecha', v: (i) => fh(i.fecha) }, { t: 'Resultado', v: (i) => h('span', { class: `chip ${i.ok ? 'ok' : 'pendiente'}` }, i.motivo) }, { t: 'Lo que escribió', v: (i) => i.escrito ?? '' }], xs, ['', ''], { porPagina: 5 })
      : h('p', { class: 'hint' }, 'Sin intentos registrados. Los intentos se registran desde el 3 de diciembre de 2026.');
    const restablecer = async (c) => {
      if (!(await confirmar('Restablecer contraseña', `${c.nombre} recibirá una contraseña nueva y deberá cambiarla al entrar. La contraseña que tiene ahora deja de servir.`, { okTexto: 'Restablecer' }))) return;
      try { const x = await api('POST', `/api/usuarios/${c.id}/restablecer-clave`); mostrarCredenciales(`Acceso de ${x.nombre}`, { ...x, usuario: x.entraCon }, () => revisar()); } catch (e) { alert(e.message); }
    };
    const tarjeta = (c, puede) => h('article', { class: 'tarjeta acc-cuenta' },
      h('header', { class: 'acc-cab' }, h('div', {}, h('h3', {}, c.nombre), h('p', { class: 'hint' }, [c.rol, c.posicion].filter(Boolean).join(', '))), h('span', { class: `chip ${c.activa ? 'ok' : 'pendiente'}` }, c.estado)),
      h('dl', { class: 'rf-datos' }, ...[['Correo', c.correo ?? 'Sin correo'], ['Usuario', c.usuario ?? 'Sin usuario'], ['Cuenta creada', fecha(c.creada)], ['Último ingreso', fh(c.ultimoIngreso)], ['Último cambio de contraseña', fh(c.ultimoCambioClave)]].map(([t, v]) => h('div', {}, h('dt', {}, t), h('dd', {}, v)))),
      c.diagnostico.length ? h('div', { class: 'aviso acc-diag', role: 'note' }, h('strong', {}, 'Qué encontramos'), h('ul', {}, c.diagnostico.map((d) => h('li', {}, d)))) : null,
      h('h4', {}, 'Últimos intentos de entrada'), tablaIntentos(c.intentos),
      puede ? h('div', { class: 'acciones' }, h('button', { class: 'btn-sec', type: 'button', onclick: () => restablecer(c) }, 'Restablecer contraseña')) : null);
    async function revisar(login = inp.value) {
      if (!String(login).trim()) { inp.focus(); return; }
      inp.value = login; res.replaceChildren(h('p', { class: 'cargando' }, 'Revisando…')); b.disabled = true;
      try {
        const r = await api('GET', `/api/usuarios/acceso?login=${encodeURIComponent(login.trim())}`);
        if (r.cuentas.length) res.replaceChildren(...r.cuentas.map((c) => tarjeta(c, r.puedeRestablecer)));
        else res.replaceChildren(h('div', { class: 'tarjeta acc-cuenta' }, h('h3', {}, 'No hay ninguna cuenta con ese correo o usuario'),
          h('p', {}, 'Por eso sale "Correo, usuario o contraseña incorrectos". Revisa que esté bien escrito, o que la persona haya creado su cuenta.'),
          r.parecidos.length ? [h('h4', {}, '¿Quizás es una de estas?'), h('ul', { class: 'acc-parecidos' }, r.parecidos.map((x) => h('li', {}, h('span', {}, h('strong', {}, x.nombre), ` ${x.rol}, ${x.estado.toLowerCase()}. `, x.correo ?? x.usuario), h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => revisar(x.correo ?? x.usuario) }, 'Revisar esta'))))] : null,
          h('h4', {}, 'Intentos con lo que escribió'), tablaIntentos(r.intentosSinCuenta)));
      } catch (e) { res.replaceChildren(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); } finally { b.disabled = false; }
    }
    f.addEventListener('submit', (e) => { e.preventDefault(); revisar(); });
    acceso.append(f, res);
    if (param('login')) setTimeout(() => revisar(param('login')), 0);
  }
  // Correos (Amazon SES): estado, prueba y recordatorios. Solo administración y gerencia.
  let correosTab = null;
  if (['administrador', 'gerencia'].includes(yo.role)) {
    let est = null; try { est = await api('GET', '/api/correo/estado'); } catch { est = null; }
    const res = h('div', { 'aria-live': 'polite' });
    const bProbar = h('button', { class: 'btn btn-peq', type: 'button', disabled: !est?.activo }, 'Enviarme un correo de prueba');
    bProbar.addEventListener('click', async () => { bProbar.disabled = true; try { const r = await api('POST', '/api/correo/prueba'); res.replaceChildren(h('div', { class: 'aviso ok' }, `Enviado a ${r.para}. Si no llega en unos minutos, revisa la carpeta de correo no deseado.`)); } catch (e) { res.replaceChildren(h('div', { class: 'aviso error' }, e.message)); } finally { bProbar.disabled = false; } });
    const bRec = h('button', { class: 'btn-sec btn-peq', type: 'button' }, 'Enviar ahora los recordatorios de pendientes');
    bRec.addEventListener('click', async () => { if (!(await confirmar('Enviar recordatorios', 'Cada persona con algo pendiente recibe un aviso (campana y correo). Quien ya lo recibió esta semana no lo recibe de nuevo.', { okTexto: 'Enviar' }))) return; bRec.disabled = true; try { const r = await api('POST', '/api/correo/recordatorios'); res.replaceChildren(h('div', { class: 'aviso ok' }, `Listo: ${r.enviados} persona(s) recibieron su recordatorio.`)); } catch (e) { res.replaceChildren(h('div', { class: 'aviso error' }, e.message)); } finally { bRec.disabled = false; } });
    let ver = null; try { ver = await api('GET', '/api/correo/verificacion'); } catch { ver = null; }
    const bVer = h('button', { class: ver?.activa ? 'btn-sec btn-peq' : 'btn btn-peq', type: 'button', disabled: !ver || (!ver.activa && !ver.correoActivo) }, ver?.activa ? 'Dejar de pedir el código' : 'Pedir el código al entrar');
    bVer.addEventListener('click', async () => {
      const activar = !ver.activa;
      if (!(await confirmar(activar ? 'Pedir verificación del correo' : 'Dejar de pedir el código', activar
        ? 'Al iniciar sesión, cada persona con correo recibirá un código de 6 números y no podrá usar el panel hasta escribirlo. Al verificarlo recibe un correo de bienvenida. Tú también recibirás tu código enseguida. Antes de activarlo, confirma que el correo de prueba te llegó y que Amazon ya sacó la cuenta del modo de prueba: si no, los códigos no llegan.'
        : 'Las personas que no han verificado su correo podrán entrar sin el código. Las que ya lo verificaron siguen verificadas.', { okTexto: activar ? 'Activar' : 'Desactivar' }))) return;
      try { await api('POST', '/api/correo/verificacion', { activa: activar }); router(); } catch (e) { res.replaceChildren(h('div', { class: 'aviso error' }, e.message)); }
    });
    const verSec = ver ? h('div', { style: 'display:grid;gap:.5rem;padding-top:.75rem;border-top:1px solid var(--linea)' }, h('h3', { style: 'margin:0' }, 'Verificación del correo'),
      h('p', { style: 'margin:0' }, ver.activa ? h('span', { class: 'chip ok' }, 'Se pide al entrar') : h('span', { class: 'chip pendiente' }, 'Apagada'),
        ` ${fmtN.format(ver.verificados)} de ${fmtN.format(ver.conCorreo)} personas con correo ya lo verificaron.`),
      h('p', { class: 'hint', style: 'margin:0' }, ver.correoActivo ? 'Cada persona recibe un código de 6 números (vence en 15 minutos) y, al escribirlo, un correo de bienvenida a FERSUAZ.NET. Quien no tiene correo, como los usuarios de representante, no lo necesita.' : 'Se puede activar cuando las claves de Amazon SES estén guardadas.'),
      h('div', { class: 'acciones', style: 'margin:0' }, bVer)) : null;
    const u7 = est?.ultimos7dias ?? {};
    correosTab = h('div', {},
      h('section', { class: 'tarjeta', style: 'display:grid;gap:.75rem' }, h('h2', { style: 'margin:0' }, 'Correos de FERSUAZ.NET'),
        h('p', {}, est?.activo ? h('span', { class: 'chip ok' }, 'Correo activo') : h('span', { class: 'chip pendiente' }, 'Correo sin configurar'), est?.activo && est.remitente ? ` Se envían desde ${est.remitente} (región ${est.region}).` : ' Las notificaciones llegan a la campana; los correos empiezan cuando se guarden las claves de Amazon SES.'),
        h('dl', { class: 'rejilla kpis' }, kpi('Enviados', fmtN.format(u7.enviados ?? 0), 'Últimos 7 días'), kpi('Con error', fmtN.format(u7.errores ?? 0), 'Sin correo o rechazados'), kpi('En cola', fmtN.format(u7.pendientes ?? 0), 'Enviándose'), kpi('Solo campana', fmtN.format(u7.soloCampana ?? 0), 'Sin correo')),
        h('div', {}, h('h3', { style: 'margin:.25rem 0' }, 'Lo que se envía solo'), h('ul', { style: 'margin:0;padding-left:1.2rem;display:grid;gap:.25rem' },
          h('li', {}, 'Lunes 8:00 a. m.: a cada persona, lo que le falta para completar su cuenta (cuenta de banco, farmacia, perfil, foto, contraseña).'),
          h('li', {}, 'Cada día 8:00 a. m.: a cada médico con cuenta, el resumen de sus recetas aprobadas el día anterior.'),
          h('li', {}, 'Al momento: vouchers aprobados o rechazados (a la dependiente y a quien los cargó), comisión cerrada, reportes de farmacia y pagos, aportes cerrados y pagados, viáticos, cuentas aprobadas y tickets.'))),
        h('div', { class: 'acciones', style: 'margin:0' }, bProbar, bRec), verSec, res));
  }
  return vistaS('solicitudes', ['pendientes', 'dependientes', 'acceso', 'correos'], 'Solicitudes de cuenta', 'Solo puedes decidir las solicitudes que tu rol permite aprobar. Liga a cada dependiente con su farmacia del catálogo para ubicarla por provincia, municipio y sector.', S('dependientes', `Dependientes y su farmacia (${fmtN.format(deps.length)})`, tablaDeps), S('acceso', 'Revisar acceso', acceso), correosTab ? S('correos', 'Correos', correosTab) : null, S('pendientes', `Pendientes (${fmtN.format(pending.length)})`, lote, tabla([
    { t: 'Elegir', v: (u) => { const c = h('input', { type: 'checkbox', 'data-solicitud': u.id, checked: marcadas.has(u.id), 'aria-label': `Elegir a ${u.fullName}` }); c.addEventListener('change', () => { c.checked ? marcadas.add(u.id) : marcadas.delete(u.id); pintarLote(); }); return c; } },
    { t: 'Nombre', v: (u) => [u.fullName, h('small', { style: 'display:block;color:var(--texto-2)' }, u.email)] },
    { t: 'Rol', v: (u) => `${ROLES[u.role]}${u.position ? `, ${u.position}` : ''}` },
    { t: 'Detalle', v: (u) => u.medico ? [u.medico.especialidad, h('small', { style: 'display:block;color:var(--texto-2)' }, u.medico.lugares.map((l) => l.nombre).join(', ')),
      u.medico.aporteSolicitado ? h('span', { class: 'chip pendiente', style: 'margin-top:.3rem' }, `Aporte ${APORTE_TIPO[u.medico.aporteSolicitado].toLowerCase()}`) : h('span', { class: 'chip', style: 'margin-top:.3rem' }, 'Sin tipo de aporte')] : u.pharmacy ? `${u.pharmacy}, ${u.province}` : '' },
    { t: 'Fecha', v: (u) => fecha(u.createdAt) },
    { t: '', v: (u) => h('span', { class: 'acciones', style: 'margin:0;flex-wrap:nowrap' }, h('button', { class: 'btn btn-peq', onclick: () => (u.medico ? revisarMedico(u, especialidades) : decidir(u, true)) }, u.medico ? 'Revisar y aprobar' : 'Aprobar'), h('button', { class: 'btn-sec btn-peq', onclick: () => decidir(u, false) }, 'Rechazar')) },
  ], pending, ['No hay solicitudes pendientes', 'Las nuevas cuentas aparecerán aquí.'])));
};
V.pronto = async () => vista('Tu panel', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay módulos para tu rol todavía'), 'Pide a la gerencia que revise los permisos de tu cuenta.'));

// ---------------------------------------------------------------- vistas: rutas y viáticos
const CAT = { combustible: 'Combustible', transporte: 'Transporte', alimentacion: 'Alimentación', hospedaje: 'Hospedaje', peajes: 'Peajes', estacionamiento: 'Estacionamiento', otros: 'Otros' };
const EST_P = { sin_solicitud: 'Sin solicitud', borrador: 'Borrador', solicitado: 'Solicitado', aprobado: 'Aprobado', rechazado: 'Rechazado', desembolsado: 'Desembolsado', liquidado: 'Liquidado', planificada: 'Planificada', realizada: 'Realizada', cancelada: 'Cancelada', propuesto: 'Por autorizar', reportado: 'Por revisar', aceptado: 'Aceptado' };
const chipP = (e) => h('span', { class: `chip ${({ aprobado: 'aprobado', liquidado: 'aprobado', realizada: 'aprobado', aceptado: 'aprobado', solicitado: 'pendiente', propuesto: 'pendiente', reportado: 'pendiente', desembolsado: 'ok', rechazado: 'rechazado', cancelada: 'anulado' })[e] ?? ''}` }, EST_P[e] ?? e);
const mesDe = () => new URLSearchParams(location.hash.split('?')[1]).get('mes') || mesActual();
const archivoB64 = (file) => new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = ko; fr.readAsDataURL(file); });
function desglose(d, total) {
  return h('dl', { class: 'rejilla' }, ...Object.entries(CAT).map(([k, l]) => h('div', { class: 'cifra' }, h('dt', {}, l), h('dd', {}, RD(d[k] ?? 0)))),
    h('div', { class: 'cifra destacada' }, h('dt', {}, 'Total'), h('dd', {}, RD(total))));
}

/** "16 al 22 nov" para una semana del mes. */
function rangoSemana(w) {
  const d = (f) => Number(f.slice(8, 10));
  const m = new Date(`${w.hasta}T12:00:00Z`).toLocaleDateString('es-DO', { month: 'short', timeZone: 'UTC' }).replace('.', '');
  return w.desde === w.hasta ? `${d(w.desde)} ${m}` : `${d(w.desde)} al ${d(w.hasta)} ${m}`;
}
/** Cuadro por semana y explicación de cada partida del presupuesto de viáticos. */
const COMB_NOMBRE = { gasolina_regular: 'gasolina regular', gasolina_premium: 'gasolina premium', gasoil_regular: 'gasoil regular', gasoil_optimo: 'gasoil óptimo', glp: 'GLP', electrico: 'electricidad' };
function detalleCalculo(c, partes = false) {
  const s = c.supuestos; if (!s?.semanas?.length) return null;
  const pub = !!s.transportePublico;
  const tot = (k) => s.semanas.reduce((x, w) => x + (w[k] || 0), 0);
  const filas = [...s.semanas, { total: true, desde: '', hasta: '', dias: tot('dias'), lugares: tot('lugares'), km: tot('km'), galones: tot('galones'), combustible: tot('combustible'), transporte: tot('transporte'), alimentacion: tot('alimentacion'), hospedaje: tot('hospedaje'), otros: tot('otros') }];
  filas.at(-1).total = filas.at(-1).combustible + filas.at(-1).transporte + filas.at(-1).alimentacion + filas.at(-1).hospedaje + filas.at(-1).otros;
  const b = (w, v) => (w.total === true || typeof w.total === 'number' && !w.n ? h('strong', {}, v) : v);
  const cols = [
    { t: 'Semana', v: (w) => w.n ? h('span', { class: 'sem-nombre' }, h('strong', {}, `Semana ${w.n}`), h('small', {}, rangoSemana(w))) : h('strong', {}, 'Total del mes') },
    { t: 'Días', num: true, v: (w) => b(w, fmtN.format(w.dias)) }, { t: 'Lugares', num: true, v: (w) => b(w, fmtN.format(w.lugares)) },
    ...(pub ? [{ t: 'Transporte', num: true, v: (w) => b(w, RD(w.transporte)) }] : [
      { t: 'Km', num: true, v: (w) => b(w, fmtN.format(w.km)) }, { t: 'Galones', num: true, v: (w) => b(w, fmtN.format(w.galones)) }, { t: 'Combustible', num: true, v: (w) => b(w, RD(w.combustible)) }]),
    { t: 'Comida', num: true, v: (w) => b(w, RD(w.alimentacion)) }, { t: 'Hotel', num: true, v: (w) => b(w, w.hospedaje ? RD(w.hospedaje) : '') },
    { t: 'Peajes y otros', num: true, v: (w) => b(w, w.otros ? RD(w.otros) : '') }, { t: 'Total', num: true, v: (w) => h('strong', {}, RD(w.n ? w.total : filas.at(-1).total)) },
  ];
  const precios = Object.entries(s.preciosUsados ?? {}).map(([desde, p]) => `${RD(p)} por galón (vigente desde ${fecha(desde)})`).join(' y ');
  const comb = COMB_NOMBRE[s.combustible];
  const como = pub ? [
    `Transporte: cada día cuenta como "dentro" si todos sus lugares están en su zona de trabajo (${RD(s.tarifas.transporteDentro)} por día) o "fuera" si visita un lugar fuera de su zona (${RD(s.tarifas.transporteFuera)} por día). Este mes: ${s.diasDentro} día(s) dentro y ${s.diasFuera} fuera.`,
    `Comida: ${RD(s.tarifas.comidaDentro)} por día dentro de su zona y ${RD(s.tarifas.comidaFuera)} por día fuera.`,
  ] : [
    `Kilómetros: ruta de cada día, ${s.kmTipo}, saliendo de su residencia, pasando por los lugares del día y regresando. Total del mes: ${fmtN.format(s.km)} km.`,
    s.reembolsoPorKm ? `Combustible: reembolso de ${RD(s.reembolsoPorKm)} por km recorrido.` : `Combustible: ${fmtN.format(s.km)} km ÷ ${fmtN.format(s.rendimiento ?? 0)} km por galón = ${fmtN.format(s.galones)} galones${comb ? ` de ${comb}` : ''}${precios ? `, a ${precios}` : ''}.`,
    s.comidaFuera != null && s.comidaFuera !== s.comidaDentro
      ? `Comida: ${s.diasComidaDentro} día(s) dentro de su zona × ${RD(s.comidaDentro)} y ${s.diasComidaFuera} día(s) fuera × ${RD(s.comidaFuera)}${s.comidaFuente === 'posicion' ? ` (montos de la posición ${s.posicion})` : s.comidaFuente === 'global' ? ' (monto global)' : ''}.`
      : `Comida: ${s.diasAlimentacion} día(s) de trabajo × ${RD(s.tarifaAlimentacion)} por día${s.comidaDesglose ? ` (desayuno ${RD(s.comidaDesglose.desayuno)} + almuerzo ${RD(s.comidaDesglose.almuerzo)} + cena ${RD(s.comidaDesglose.cena)})` : ''}.`,
  ];
  const FUENTE_NOCHE = { hotel: 'hotel elegido', verificado: 'hotel verificado', 'referencia-provincia': 'referencia de la provincia', 'referencia-global': 'referencia general' };
  const plan = (s.porDia ?? []).filter((d) => d.noche);
  const deJornada = (s.hospedajes ?? 0) - plan.length;
  if (s.desayunos?.noches) como.push(`Desayuno incluido en el hotel: ${s.desayunos.noches} noche(s), se rebajan ${RD(s.desayunos.descuento)} de la comida (${s.desayunos.porDia.map((d) => `${fecha(d.fecha)}${d.hotel ? ` en ${d.hotel}` : ''}: ${RD(d.descuento)}`).join('; ')}). Comida sin descuento: ${RD(s.comidaBruta)}.`);
  if (plan.length) como.push(`Hotel planificado: ${plan.length} noche(s) fuera del cronograma, ${RD(plan.reduce((x, d) => x + d.noche.precio, 0))}. ${plan.map((d) => `${fecha(d.fecha)} en ${d.noche.municipio ?? ''}: ${RD(d.noche.precio)}${d.noche.hotel ? ` (${d.noche.hotel})` : ''}, ${FUENTE_NOCHE[d.noche.fuente]}`).join('; ')}. Cuando crea la jornada de ese día, cuenta el hotel real.`);
  if (deJornada > 0) como.push(`Hotel en jornadas: ${deJornada} noche(s); solo cuentan las autorizadas por la gerencia.`);
  if (!plan.length && deJornada <= 0) como.push('Hotel: no aplica este mes. Se agrega cuando un día del cronograma está marcado "duerme fuera" o cuando una jornada necesita dormir fuera y la gerencia lo autoriza.');
  if (s.tope != null) como.push(`Tope mensual de ${pub ? 'transporte' : 'combustible'}: ${RD(s.tope)} (${s.topeFuente === 'representante' ? 'propio del representante' : 'global'}).${s.excedenteTope ? ` Lo calculado pasa el tope por ${RD(s.excedenteTope)}; se presupuesta el tope.` : ''}`);
  como.push(`Origen: ${s.diasCronograma ? `${s.diasCronograma} día(s) del cronograma aprobado` : ''}${s.diasCronograma && s.jornadas ? ' y ' : ''}${s.jornadas ? `${s.jornadas} jornada(s) creada(s)` : ''}. El salario no forma parte de los viáticos.`);
  const semana = h('div', { class: 'tarjeta' }, h('h2', {}, 'Por semana'), tabla(cols, filas, ['', '']));
  const explicacion = h('div', { class: 'tarjeta como-se-calcula' }, h('h2', {}, 'Cómo se calcula'), h('ul', {}, como.map((x) => h('li', {}, x))));
  return partes ? { semana, como: explicacion } : h('div', {}, semana, explicacion);
}

V.jornadas = async () => {
  const mes = mesDe();
  const cronId = param('cron');
  const [{ items }, { items: crons }] = await Promise.all([api('GET', `/api/viaticos/jornadas?mes=${mes}`), api('GET', `/api/cronogramas?mes=${mes}`)]);
  const accion = async (j, a) => {
    if (a === 'realizada') {
      const km = await confirmar('Marcar jornada realizada', `Escribe los km reales del ${fecha(j.fecha)} según el odómetro.`, { okTexto: 'Guardar', pedirMotivo: true });
      if (km == null) return; try { await api('POST', `/api/viaticos/jornadas/${j.id}/realizada`, { kmReales: Number(String(km).replace(',', '.')) }); } catch (e) { alert(e.message); }
    } else if (await confirmar('Cancelar jornada', `¿Cancelar la jornada del ${fecha(j.fecha)}? No contará en el presupuesto.`, { okTexto: 'Cancelar jornada' })) {
      try { await api('POST', `/api/viaticos/jornadas/${j.id}/cancelar`); } catch (e) { alert(e.message); }
    }
    router();
  };
  // Marcar qué lugares visitó: cada visita hecha cuenta para sus metas.
  const marcarVisitas = async (j) => {
    const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Visitas del ${fecha(j.fecha)}`;
    const cajas = j.paradas.map((p, i) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'visita', value: i, checked: p.hecha === true }), h('span', {}, p.lugar, h('small', { style: 'display:block;color:var(--texto-2)' }, `${p.refTipo === 'farmacia' ? 'Farmacia' : 'Centro de salud'} · ${p.municipio ?? ''}`), p.medicos?.length ? h('small', { style: 'display:block;color:var(--celeste-texto)' }, `Médicos: ${p.medicos.map((m) => `${m.nombre}${m.especialidad ? ` (${m.especialidad})` : ''}`).join(', ')}`) : null)));
    $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, 'Marca los lugares que visitaste. Solo las visitas marcadas cuentan para tus metas del mes.'), h('div', { class: 'dialogo-checks' }, cajas));
    $('#dialogo-ok').textContent = 'Guardar visitas'; d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return;
    accionPendiente = 'guardar visitas';
    try { await api('POST', `/api/viaticos/jornadas/${j.id}/visita`, { hechas: [...d.querySelectorAll('input[name=visita]:checked')].map((x) => Number(x.value)) }); } catch (e) { alert(e.message); }
    router();
  };
  const bloques = [];
  if (cronId) {
    const c = crons.find((x) => x.id === cronId);
    const r = await api('GET', `/api/cronogramas/${cronId}/ruta`);
    const boton = h('button', { class: 'btn', type: 'submit' }, 'Crear mi jornada');
    const fin = r.paradas.at(-1);
    const [{ items: hotelesProv }, { item: rec }] = await Promise.all([
      api('GET', `/api/hoteles?provincia=${encodeURIComponent(fin.provincia)}`).catch(() => ({ items: [] })),
      api('GET', `/api/hoteles/recomendado?provincia=${encodeURIComponent(fin.provincia)}&municipio=${encodeURIComponent(fin.municipio)}`).catch(() => ({ item: null }))]);
    const aptos = hotelesProv.filter((x) => x.cumple && x.precioNoche);
    // Hotel: el aprobado por la gerencia, con su precio. Cambiarlo pide la razón; otro precio pide el comprobante.
    const otros = aptos.filter((x) => x.id !== rec?.hotel?.id);
    const opcion = (v, titulo, texto, marcado) => h('label', {}, h('input', { type: 'radio', name: 'hotelModo', value: v, checked: marcado }), h('span', {}, h('strong', {}, titulo), h('small', {}, texto)));
    const modos = h('fieldset', { class: 'modo-montos hotel-modos' }, h('legend', { class: 'sr-only' }, 'Hotel'),
      rec ? opcion('aprobado', 'Usar el hotel aprobado', 'Queda autorizado al guardar la jornada.', true) : null,
      opcion('otro', rec ? 'Usar otro hotel' : 'Proponer un hotel', rec ? 'Explica por qué; la gerencia lo revisa.' : 'Aún no hay hotel aprobado aquí; la gerencia lo revisa.', !rec));
    const tarjetaRec = rec ? h('div', { class: 'hotel-aprobado' },
      h('span', { class: 'hotel-sello' }, 'Aprobado por la gerencia'),
      h('strong', {}, rec.hotel.nombre), h('span', {}, `${rec.hotel.municipio}, ${rec.hotel.provincia}${rec.hotel.telefono ? `. Tel. ${rec.hotel.telefono}` : ''}`),
      h('span', { class: 'hotel-precio' }, `${RD(rec.hotel.precioNoche)} por noche`),
      h('small', {}, `El más económico ${rec.alcance === 'municipio' ? `en ${fin.municipio}` : `de ${fin.provincia}`} que cumple servicios básicos, aire, agua, cama cómoda, higiene, parqueo y seguridad.`)) : null;
    const precioCaja = h('input', { type: 'checkbox', name: 'precioDistinto' });
    const precioDistinto = h('div', { class: 'precio-distinto', hidden: !rec },
      h('label', { class: 'check' }, precioCaja, h('span', {}, 'El hotel me cobró un precio distinto')),
      h('div', { class: 'precio-campos', hidden: true },
        h('div', { class: 'form-fila' }, campo('hospedaje.tarifaCobrada', 'Precio cobrado por noche RD$', { type: 'number', min: 0, step: 0.01, inputmode: 'decimal' }),
          campo('hospedaje.comprobante', 'Comprobante (voucher)', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf', capture: 'environment' }, '(foto o PDF, hasta 5 MB)')),
        h('p', { class: 'hint' }, 'La gerencia recibe un aviso para llamar al hotel y aprobar o no el precio. Así queda registro si el hotel subió el precio.')));
    precioCaja.addEventListener('change', () => { precioDistinto.querySelector('.precio-campos').hidden = !precioCaja.checked; sincronizarRazon(); });
    const selOtro = campo('hospedaje.hotelId', 'Hotel', { options: [...otros.map((x) => ({ value: x.id, label: `${x.nombre} (${x.municipio}), ${RD(x.precioNoche)} por noche` })), { value: 'manual', label: 'Otro que no está en la lista (lo escribo)' }], value: otros.length ? '' : 'manual', placeholder: 'Elige el hotel' });
    const manual = h('div', { class: 'form-fila', hidden: !!otros.length }, campo('hospedaje.hotel', 'Nombre del hotel'), campo('hospedaje.tarifaNoche', 'Tarifa por noche RD$', { type: 'number', min: 0, step: 0.01 }));
    selOtro.querySelector('select').addEventListener('change', (e) => { manual.hidden = e.target.value !== 'manual'; });
    const bloqueOtro = h('div', { class: 'hotel-otro', hidden: !!rec }, selOtro, manual);
    const razon = campo('hospedaje.motivoCambio', 'Razón del cambio', { placeholder: 'Ejemplo: el hotel aprobado estaba lleno' });
    const sincronizarRazon = () => {
      const modo = modos.querySelector('input:checked')?.value;
      razon.hidden = !(modo === 'otro' || precioCaja.checked);
      razon.querySelector('label').firstChild.textContent = precioCaja.checked && modo !== 'otro' ? 'Razón del precio distinto' : rec ? 'Razón del cambio' : 'Motivo del hospedaje';
    };
    modos.addEventListener('change', () => {
      const modo = modos.querySelector('input:checked').value;
      bloqueOtro.hidden = modo !== 'otro'; precioDistinto.hidden = modo !== 'aprobado';
      if (modo !== 'aprobado') { precioCaja.checked = false; precioDistinto.querySelector('.precio-campos').hidden = true; }
      sincronizarRazon();
    });
    sincronizarRazon();
    const hosp = h('details', { class: 'tarjeta hotel-jornada', style: 'background:var(--canvas)', open: c?.duermeFuera === true }, h('summary', {}, c?.duermeFuera ? `La gerencia programó que este día duermes fuera${rec ? `. Hotel aprobado: ${rec.hotel.nombre}, ${RD(rec.hotel.precioNoche)} por noche` : ''}` : rec ? `¿Duermes fuera? Hotel aprobado: ${rec.hotel.nombre}, ${RD(rec.hotel.precioNoche)} por noche` : '¿Necesitas hotel? La gerencia debe autorizarlo'),
      tarjetaRec, modos, bloqueOtro, precioDistinto,
      h('div', { class: 'form-fila' }, campo('hospedaje.noches', 'Noches', { type: 'number', min: 1, step: 1, inputmode: 'numeric', value: 1 }), campo('hospedaje.cargos', 'Impuestos y cargos RD$', { type: 'number', min: 0, step: 0.01, value: 0 })),
      razon);
    const form = h('form', { class: 'tarjeta', novalidate: true },
      h('h2', {}, `Ruta del ${fecha(r.fecha)}`),
      h('p', { class: 'hint' }, r.optimizado ? 'Ordenada por distancia para que recorras menos y gastes menos combustible.' : r.km != null ? 'Ruta calculada por carretera.' : 'El mapa aún no está conectado: se respeta el orden del cronograma y escribes los km por carretera.'),
      h('ol', { class: 'ruta-orden' }, h('li', { class: 'casa' }, h('span', {}, 'Sales de tu residencia')), ...r.paradas.map((p) => h('li', {}, h('span', {}, h('strong', {}, p.lugar), h('small', { style: 'display:block;color:var(--texto-2)' }, `${p.municipio}, ${p.provincia}`), p.medicos?.length ? h('small', { style: 'display:block;color:var(--celeste-texto)' }, `${p.medicos.length} médico(s): ${p.medicos.map((m) => m.nombre).join(', ')}`) : null))), h('li', { class: 'casa' }, h('span', {}, 'Regresas a tu residencia'))),
      r.km != null ? h('dl', { class: 'rejilla', style: 'margin-top:1.25rem' }, h('div', { class: 'cifra' }, h('dt', {}, 'Recorrido por carretera'), h('dd', {}, `${fmtN.format(r.km)} km`)), r.minutos ? h('div', { class: 'cifra' }, h('dt', {}, 'Manejo aproximado'), h('dd', {}, `${fmtN.format(Math.round(r.minutos / 6) / 10)} h`)) : null)
        : h('div', { class: 'form-fila', style: 'margin-top:1rem' }, campo('kmEstimados', 'Km por carretera (ida, paradas y regreso)', { type: 'number', min: 0, step: 0.1, inputmode: 'decimal' })),
      c?.nota ? h('p', { class: 'aviso' }, `Nota del administrador: ${c.nota}`) : null,
      h('div', { class: 'form-fila', style: 'margin-top:1rem' }, campo('peajes', 'Peajes RD$', { type: 'number', min: 0, step: 0.01, value: 0 }), campo('estacionamiento', 'Estacionamiento RD$', { type: 'number', min: 0, step: 0.01, value: 0 }), campo('otros', 'Otros RD$', { type: 'number', min: 0, step: 0.01, value: 0 })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'conAlimentacion', checked: true }), h('span', {}, 'Este día lleva gasto de alimentación')),
      hosp, h('div', { class: 'acciones' }, boton, h('a', { class: 'btn-sec', href: `#jornadas?mes=${mes}` }, 'Volver')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const g = (k) => form.elements[k]?.value;
      const body = { cronogramaId: cronId, kmEstimados: g('kmEstimados'), peajes: g('peajes'), estacionamiento: g('estacionamiento'), otros: g('otros'), conAlimentacion: form.conAlimentacion.checked,
        hospedaje: null };
      if (await enviar(form, boton, async () => {
        if (hosp.open && g('hospedaje.noches')) {
          const modo = form.querySelector('[name=hotelModo]:checked')?.value;
          const base = { noches: Number(g('hospedaje.noches')), cargos: g('hospedaje.cargos'), motivoCambio: g('hospedaje.motivoCambio') };
          if (modo === 'aprobado') {
            body.hospedaje = { ...base, hotelId: rec.hotel.id };
            if (precioCaja.checked) {
              const file = form.elements['hospedaje.comprobante'].files[0];
              if (file && file.size > 5 * 1024 * 1024) throw new ApiError(413, { error: 'El comprobante no puede pasar de 5 MB.', fields: { 'hospedaje.comprobante': 'Archivo demasiado grande.' } });
              body.hospedaje.tarifaCobrada = g('hospedaje.tarifaCobrada');
              body.hospedaje.comprobante = file ? { nombre: file.name, tipo: file.type, base64: await archivoB64(file) } : undefined;
            }
          } else if (g('hospedaje.hotelId') && g('hospedaje.hotelId') !== 'manual') body.hospedaje = { ...base, hotelId: g('hospedaje.hotelId') };
          else body.hospedaje = { ...base, tarifaNoche: g('hospedaje.tarifaNoche'), hotel: g('hospedaje.hotel'), motivo: g('hospedaje.motivoCambio') };
        }
        return api('POST', '/api/viaticos/jornadas', body);
      })) irA('jornadas', { mes });
    });
    return vista('Crear jornada', 'Los lugares y el día los programó el administrador. El sistema calcula el recorrido, el combustible y los viáticos.', form);
  }
  bloques.push(filtroMes(mes, 'jornadas', null, { futuro: true }),
    S('cronograma', `Mi cronograma (${fmtN.format(crons.length)})`, tabla([
      { t: 'Día', v: (c) => fecha(c.fecha) },
      { t: 'Lugares', v: (c) => c.lugares.map((l) => l.lugar).join(', ') },
      { t: 'Estado', v: (c) => c.jornadaId ? h('span', { class: 'chip aprobado' }, 'Jornada creada') : h('span', { class: 'chip pendiente' }, 'Por planificar') },
      { t: '', v: (c) => c.jornadaId ? '' : h('a', { class: 'btn btn-peq', href: `#jornadas?mes=${mes}&cron=${c.id}` }, 'Crear jornada') },
    ], crons, ['No tienes días programados este mes', 'El administrador programa tu cronograma; te llegará una notificación.'])),
    S('jornadas', `Jornadas del mes (${fmtN.format(items.length)})`, tabla([
      { t: 'Fecha', v: (j) => fecha(j.fecha) }, { t: 'Recorrido', v: (j) => j.paradas.map((p) => p.lugar).join(' → ') },
      { t: 'Km', num: true, v: (j) => [fmtN.format(j.kmEstimados), h('small', { style: 'display:block;color:var(--texto-2)' }, j.kmFuente === 'google' ? 'mapa' : 'manual'), j.kmReales != null ? h('small', { style: 'display:block' }, `real ${fmtN.format(j.kmReales)}`) : null] },
      { t: 'Hotel', v: (j) => j.hospedaje ? [`${j.hospedaje.noches} noche(s)`, ' ', chipP(j.hospedaje.estado)] : 'No' },
      { t: 'Estado', v: (j) => [chipP(j.estado), j.estado !== 'cancelada' && j.fecha <= hoy() ? h('small', { style: 'display:block;color:var(--texto-2);margin-top:.25rem' }, `${j.paradas.filter((p) => p.hecha).length} de ${j.paradas.length} visitados`) : null] },
      { t: '', v: (j) => h('span', { class: 'acciones', style: 'margin:0;flex-wrap:nowrap' },
        j.estado !== 'cancelada' && j.fecha <= hoy() ? h('button', { class: 'btn-sec btn-peq btn-suave', onclick: () => marcarVisitas(j) }, 'Marcar visitas') : null,
        j.estado === 'planificada' && j.fecha <= hoy() ? h('button', { class: 'btn btn-peq', onclick: () => accion(j, 'realizada') }, 'Realizada') : null,
        j.estado === 'planificada' ? h('button', { class: 'btn-sec btn-peq', onclick: () => accion(j, 'cancelar') }, 'Cancelar') : null) },
    ], items, ['No hay jornadas en este mes', 'Crea tus jornadas desde tu cronograma.'])));
  return vistaS('jornadas', ['cronograma', 'jornadas'], 'Mis jornadas', 'Tu cronograma lo programa el administrador; desde cada día creas tu jornada y el sistema calcula la ruta y los viáticos.', ...bloques);
};

/** [1,2,3,4,5] → "lunes a viernes"; [1,3,5] → "lunes, miércoles y viernes". */
function nombresDias(ds = [1, 2, 3, 4, 5]) {
  const N = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const orden = [...ds].map(Number).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const pos = orden.map((d) => (d + 6) % 7);
  if (orden.length > 2 && pos.every((p, i) => i === 0 || p === pos[i - 1] + 1)) return `${N[orden[0]]} a ${N[orden.at(-1)]}`;
  const ns = orden.map((d) => N[d]);
  return ns.length > 1 ? `${ns.slice(0, -1).join(', ')} y ${ns.at(-1)}` : ns[0] ?? '';
}
/**
 * Revisión de días antes de aprobar (propuesta automática o copia del mes anterior):
 * quitar días o lugares y marcar las noches que duerme fuera. Aprueba todo junto con el lote.
 */
function revisarDias(salida, diasIn, rep, mes, div, intro, avisos = [], alAprobar = null) {
  const etiqueta = (l) => (l.refTipo === 'farmacia' ? 'Farmacia' : div.tipos[l.tipo] ?? 'Centro');
  const quitados = new Set(); const diasFuera = new Set();
  const noches = new Set(diasIn.filter((d) => d.duermeFuera).map((d) => d.fecha));
  const aprobar = h('button', { class: 'btn', type: 'button' });
  const contar = () => {
    const n = diasIn.filter((d) => !diasFuera.has(d.fecha) && d.lugares.some((l) => !quitados.has(`${d.fecha}|${l.refId}`))).length;
    const nf = diasIn.filter((d) => !diasFuera.has(d.fecha) && noches.has(d.fecha)).length;
    aprobar.textContent = `Aprobar ${n} día(s)${nf ? `, ${nf} noche(s) fuera` : ''}`; aprobar.disabled = !n;
  };
  const tarjetas = diasIn.map((d) => {
    const lista = h('ol', { class: 'propuesta-lugares' }, d.lugares.map((l) => {
      const k = `${d.fecha}|${l.refId}`;
      const li = h('li', {}, h('span', {}, h('strong', {}, l.lugar), h('small', {}, `${etiqueta(l)} · ${l.municipio}${l.lat == null ? ' · sin ubicación' : ''}`),
        l.medicos?.length ? h('small', { class: 'propuesta-medicos' }, `${fmtN.format(l.medicos.length)} médico(s): ${l.medicos.map((m) => `${m.nombre}${m.especialidad ? ` (${m.especialidad})` : ''}`).join(', ')}`) : null),
        h('button', { class: 'btn-enlace', type: 'button', 'aria-label': `Quitar ${l.lugar}`, onclick: (ev) => {
          const fuera = !quitados.has(k); fuera ? quitados.add(k) : quitados.delete(k);
          li.classList.toggle('quitado', fuera); ev.target.textContent = fuera ? 'Volver a poner' : 'Quitar'; contar();
        } }, 'Quitar'));
      return li;
    }));
    const muns = [...new Set(d.lugares.map((l) => l.municipio))].join(', ');
    const art = h('article', { class: 'propuesta-dia' });
    const caja = h('input', { type: 'checkbox', checked: true, onchange: (ev) => { ev.target.checked ? diasFuera.delete(d.fecha) : diasFuera.add(d.fecha); art.classList.toggle('quitado', !ev.target.checked); contar(); } });
    const noche = h('label', { class: 'noche-fuera' }, h('input', { type: 'checkbox', checked: noches.has(d.fecha), onchange: (ev) => { ev.target.checked ? noches.add(d.fecha) : noches.delete(d.fecha); contar(); } }), h('span', {}, `Duerme fuera esta noche${d.lugares.at(-1) ? ` (${d.lugares.at(-1).municipio})` : ''}`));
    art.append(...[h('label', { class: 'propuesta-cabeza' }, caja, h('span', {}, h('strong', {}, fecha(d.fecha)), h('small', {}, `${d.desde ? `Copia del ${fecha(d.desde)} · ` : ''}${d.lugares.length} lugar(es) · ${muns}`))), lista, noche,
      d.quitados?.length ? h('small', { class: 'hint' }, `Ya no están activos: ${d.quitados.join(', ')}.`) : null].filter(Boolean));
    return art;
  });
  aprobar.addEventListener('click', async () => {
    const dias = diasIn.filter((d) => !diasFuera.has(d.fecha))
      .map((d) => ({ fecha: d.fecha, duermeFuera: noches.has(d.fecha), hotelId: noches.has(d.fecha) ? d.hotelId ?? null : null, lugares: d.lugares.filter((l) => !quitados.has(`${d.fecha}|${l.refId}`)).map(({ refTipo, refId, medicos }) => ({ refTipo, refId, ...(medicos?.length ? { medicos: medicos.map((m) => ({ medicoId: m.medicoId })) } : {}) })) }))
      .filter((d) => d.lugares.length);
    const nf = dias.filter((d) => d.duermeFuera).length;
    const nMed = dias.reduce((n, d) => n + d.lugares.reduce((x, l) => x + (l.medicos?.length ?? 0), 0), 0);
    if (!(await confirmar('Aprobar cronograma', `Se aprobarán ${dias.length} día(s) con ${dias.reduce((n, d) => n + d.lugares.length, 0)} lugares${nMed ? ` (${nMed} médicos)` : ''}${nf ? ` y ${nf} noche(s) fuera, que entran al presupuesto con el precio del hotel verificado o el de referencia` : ''}. El representante recibirá un aviso y podrá crear sus jornadas.`, { okTexto: 'Aprobar' }))) return;
    aprobar.disabled = true; aprobar.textContent = 'Aprobando…';
    try { await api('POST', '/api/cronogramas/lote', { representanteId: rep, dias }); if (alAprobar) alAprobar(); else irA('cronogramas', { mes, rep, sec: 'dias' }); }
    catch (err) { const a = h('div', { role: 'status' }); estado(a, 'error', err.message); salida.prepend(a); contar(); }
  });
  contar();
  salida.replaceChildren(intro, ...avisos.map((t) => h('div', { class: 'aviso' }, t)), h('div', { class: 'propuesta' }, tarjetas), h('div', { class: 'acciones' }, aprobar));
}

/** Copiar el cronograma del mes anterior: mismos lugares y noches fuera, en el mismo día de la semana. */
function copiarMes(rep, mes, div, alAprobar = null) {
  const b = h('button', { class: 'btn', type: 'submit' }, 'Copiar del mes anterior');
  const salida = h('div', { 'aria-live': 'polite' });
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Copiar el mes anterior'),
    h('p', { class: 'hint' }, 'Como cada representante repite su ruta cada mes, copia los días aprobados del mes anterior al mismo día de la semana (el 2.º martes pasa al 2.º martes), con sus lugares y sus noches fuera. Revisas y apruebas; nada se guarda antes.'),
    h('div', { class: 'acciones' }, b), salida);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(f, b, () => api('POST', '/api/cronogramas/copiar-mes-anterior', { representanteId: rep, mes }));
    if (!r) return;
    const p = r.item;
    const avisos = p.omitidos.length ? [`${fmtN.format(p.omitidos.length)} día(s) no se copian: ${p.omitidos.map((o) => `${fecha(o.desde)} (${o.razon.replace(/\.$/, '').toLowerCase()})`).join('; ')}.`] : [];
    if (!p.dias.length) { salida.replaceChildren(...avisos.map((t) => h('div', { class: 'aviso' }, t)), h('div', { class: 'tarjeta vacio', style: 'margin-top:1rem' }, h('strong', {}, 'No hay días para copiar'), 'Ya están programados o ya pasaron.')); return; }
    revisarDias(salida, p.dias, rep, mes, div, h('p', { class: 'hint', style: 'margin-top:1rem' }, `${fmtN.format(p.resumen.copiados)} de ${fmtN.format(p.resumen.origen)} día(s) de ${p.anterior} copiados${p.resumen.nochesFuera ? `, ${fmtN.format(p.resumen.nochesFuera)} con noche fuera` : ''}.`), avisos, alAprobar);
  });
  return f;
}

/** Propuesta automática del mes (solo administrador): el sistema reparte los lugares de la zona; el admin ajusta y aprueba. */
async function propuestaMes(rep, mes, div, alAprobar = null, posicion = null) {
  const vpd = await api('GET', '/api/cronogramas/visitas-por-dia').then((x) => x.item).catch(() => null);
  const n0 = (posicion && vpd?.porPosicion?.[posicion]) || vpd?.predeterminado || 8;
  const cart = ['Visitador', 'PVC'].includes(posicion) ? await api('GET', `/api/territorio/zonas/${rep}/cartera`).then((x) => x.item).catch(() => null) : null;
  const conMed = !!cart?.medicos?.length; const esPVC = posicion === 'PVC';
  const nF0 = esPVC ? cart?.visitas?.farmacias ?? Math.floor(n0 / 2) : 0;
  const nM0 = cart?.visitas?.medicos ?? (esPVC ? Math.max(n0 - nF0, 0) : n0);
  const fpd = conMed ? h('div', { class: 'form-fila' }, campo('porDia', 'Médicos por día', { type: 'number', min: 0, max: 40, step: 1, value: nM0, inputmode: 'numeric' }, `(de su cartera de ${fmtN.format(cart.medicos.length)})`),
    esPVC ? campo('farmaciasPorDia', 'Farmacias por día', { type: 'number', min: 0, max: 15, step: 1, value: nF0, inputmode: 'numeric' }) : null)
    : campo('porDia', 'Visitas por día', { type: 'number', min: 1, max: 15, step: 1, value: n0, inputmode: 'numeric' }, posicion ? `(${posicion}: ${n0}${vpd?.porPosicion?.[posicion] ? ', configurado' : ', predeterminado'})` : '');
  // Días de la semana que trabaja (por defecto, lunes a viernes) y fechas que no trabaja
  const SEMANA = [[1, 'Lun', 'lunes'], [2, 'Mar', 'martes'], [3, 'Mié', 'miércoles'], [4, 'Jue', 'jueves'], [5, 'Vie', 'viernes'], [6, 'Sáb', 'sábado'], [0, 'Dom', 'domingo']];
  const sab = h('fieldset', { class: 'dias-semana' }, h('legend', {}, 'Días laborables'),
    h('div', { class: 'dias-chips' }, SEMANA.map(([n, c, l]) => h('label', { title: l }, h('input', { type: 'checkbox', name: 'dia', value: n, checked: n >= 1 && n <= 5 }), h('span', {}, c)))),
    h('p', { class: 'hint' }, 'Por defecto, de lunes a viernes. Se cuentan desde hoy hasta el fin del mes.'));
  const [anioM, mesM] = mes.split('-').map(Number);
  const ultimo = `${mes}-${String(new Date(Date.UTC(anioM, mesM, 0)).getUTCDate()).padStart(2, '0')}`;
  const feriados = new Set();
  const listaFer = h('div', { class: 'feriados-lista', 'aria-live': 'polite' });
  const inFer = h('input', { type: 'date', id: 'feriado', min: mes === hoy().slice(0, 7) ? hoy() : `${mes}-01`, max: ultimo });
  const pintarFer = () => listaFer.replaceChildren(...[...feriados].sort().map((d) => h('span', { class: 'chip-fecha' }, fecha(d),
    h('button', { type: 'button', 'aria-label': `Quitar ${fecha(d)}`, onclick: () => { feriados.delete(d); pintarFer(); } }, '×'))));
  const bFer = h('button', { type: 'button', class: 'btn-sec' }, 'Agregar fecha');
  bFer.addEventListener('click', () => { if (inFer.value && inFer.value >= inFer.min && inFer.value <= ultimo) { feriados.add(inFer.value); inFer.value = ''; pintarFer(); } });
  const fer = h('div', { class: 'feriados' }, h('label', { for: 'feriado' }, 'Fechas que no trabaja ', h('small', {}, '(feriados, vacaciones; opcional)')),
    h('div', { class: 'feriados-fila' }, inFer, bFer), listaFer);
  const b = h('button', { class: 'btn', type: 'submit' }, 'Proponer el mes');
  const salida = h('div', { 'aria-live': 'polite' });
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Propuesta automática del mes'),
    h('p', { class: 'hint' }, conMed ? `Reparte los médicos de su cartera por centro${cart.centroInicioId ? ', empezando por su centro de inicio' : ''} y sigue por cercanía${esPVC ? '; cada día lleva también farmacias de su zona' : ''}. Un centro puede llenar el día entero. Nada se guarda hasta que apruebes.` : 'El sistema reparte las farmacias, hospitales, clínicas y UNAP de su zona que aún no tienen día este mes, en los días laborables libres. Empieza por su municipio de residencia y agrupa por cercanía para gastar menos combustible. Nada se guarda hasta que apruebes.'),
    h('div', { class: 'form-fila' }, fpd), sab, fer, h('p', { class: 'error', dataset: { for: 'dias' } }), h('div', { class: 'acciones' }, b), salida);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(f, b, () => api('POST', '/api/cronogramas/propuesta', { representanteId: rep, mes, porDia: Number(f.porDia.value), ...(f.farmaciasPorDia ? { farmaciasPorDia: Number(f.farmaciasPorDia.value) } : {}), dias: [...f.querySelectorAll('[name=dia]:checked')].map((x) => Number(x.value)), feriados: [...feriados] }));
    if (!r) return;
    const p = r.item;
    if (!p.dias.length) {
      salida.replaceChildren(h('div', { class: 'tarjeta vacio', style: 'margin-top:1rem' }, h('strong', {}, p.resumen.lugares ? 'No quedan días laborables libres este mes' : 'No hay lugares pendientes'),
        p.resumen.lugares ? 'Elige el mes siguiente o anula algún día.' : 'Todos los lugares de su zona ya tienen día este mes, o su zona no tiene lugares registrados.'));
      return;
    }
    const avisos = [];
    if (p.sinDia.length) avisos.push(`${fmtN.format(p.sinDia.length)} lugar(es) no caben en los días libres de este mes; quedarán para el próximo.`);
    if (p.resumen.sinUbicacion) avisos.push(`${fmtN.format(p.resumen.sinUbicacion)} lugar(es) no tienen ubicación y van al final de su municipio.`);
    if (p.sinResidencia) avisos.push('Este representante no tiene perfil de viático: el recorrido no empieza en su residencia.');
    revisarDias(salida, p.dias, rep, mes, div, h('p', { class: 'hint', style: 'margin-top:1rem' }, `${fmtN.format(p.resumen.lugares)} lugares pendientes en ${fmtN.format(p.resumen.diasLibres)} día(s) laborable(s) libre(s) (${nombresDias(p.resumen.diasSemana)}, desde ${fecha(p.resumen.desde > `${mes}-01` ? p.resumen.desde : `${mes}-01`)}${p.resumen.feriados?.length ? `, sin ${p.resumen.feriados.length} fecha(s) quitada(s)` : ''}). Quita lo que no quieras y marca las noches que duerme fuera antes de aprobar; el orden exacto de cada día lo calcula el mapa cuando el representante crea su jornada.`), avisos, alAprobar);
  });
  return f;
}

V.cronogramas = async () => {
  const mes = mesDe(); const rep = param('rep') || '';
  const [{ items: reps }, div] = await Promise.all([api('GET', '/api/viaticos/representantes'), division()]);
  const esAdmin = yo.role === 'administrador';
  const selRep = campo('rep', 'Representante', { options: reps.map((r) => ({ value: r.id, label: `${r.fullName} (${r.position ?? ''})` })), value: rep, placeholder: 'Elige el representante' });
  selRep.querySelector('select').addEventListener('change', (e) => irA('cronogramas', { mes, rep: e.target.value }));
  const bloques = [h('div', { class: 'form-fila' }, selRep, filtroMes(mes, 'cronogramas', () => `rep=${rep}`, { futuro: true }))];
  const visitas = ES_GER() ? S('visitas', 'Visitas por día', await formVisitasPorDia()) : null;
  if (!rep) return vistaS('cronogramas', ['visitas'], 'Cronogramas', 'Elige un representante para ver y programar sus días.', ...bloques, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Elige un representante'), 'Verás sus días, la propuesta automática y la copia del mes anterior.'), visitas);
  const [{ item: zona }, { items: crons }, lz] = await Promise.all([api('GET', `/api/territorio/zonas/${rep}`), api('GET', `/api/cronogramas?representanteId=${rep}&mes=${mes}`), api('GET', `/api/territorio/zonas/${rep}/lugares`)]);
  if (esAdmin) {
    if (!zona.provincias.length) bloques.push(h('div', { class: 'aviso error' }, 'Este representante no tiene provincias asignadas. ', h('a', { href: `#representantes?rep=${rep}` }, 'Asignar provincias')));
    else {
      bloques.push(S('copiar', 'Copiar mes anterior', copiarMes(rep, mes, div)));
      bloques.push(S('propuesta', 'Propuesta automática', await propuestaMes(rep, mes, div, null, reps.find((x) => x.id === rep)?.position)));
      const lugares = [...lz.establecimientos.map((x) => ({ ...x, refTipo: 'establecimiento', etiqueta: div.tipos[x.tipo] })), ...lz.farmacias.map((x) => ({ ...x, refTipo: 'farmacia', etiqueta: 'Farmacia' }))]
        .sort((a, b) => a.provincia.localeCompare(b.provincia, 'es') || a.municipio.localeCompare(b.municipio, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
      // Días del mes como botones
      const [y, m] = mes.split('-').map(Number); const nDias = new Date(y, m, 0).getDate();
      const ocupados = new Set(crons.filter((c) => c.estado === 'aprobado').map((c) => c.fecha));
      const elegidos = new Set();
      const minimo = `${hoy().slice(0, 7)}-01`;
      const dias = h('div', { class: 'dias', role: 'group', 'aria-label': 'Días a programar' }, Array.from({ length: nDias }, (_, i) => {
        const f = `${mes}-${String(i + 1).padStart(2, '0')}`; const dow = new Date(`${f}T12:00:00`).toLocaleDateString('es-DO', { weekday: 'short' }).replace('.', '');
        const b = h('button', { type: 'button', 'aria-pressed': 'false', disabled: ocupados.has(f) || f < minimo, title: ocupados.has(f) ? 'Ya programado' : null, onclick: () => { const on = !elegidos.has(f); on ? elegidos.add(f) : elegidos.delete(f); b.setAttribute('aria-pressed', String(on)); } }, String(i + 1), h('small', {}, dow));
        return b;
      }));
      const fmun = campo('fmun', 'Filtrar lugares por municipio', { options: [...new Set(lugares.map((l) => l.municipio))].map((x) => ({ value: x, label: x })), placeholder: 'Todos los municipios' });
      const lista = h('div', { class: 'lugares-lista' }, lugares.map((l) => h('label', { dataset: { mun: l.municipio } }, h('input', { type: 'checkbox', name: 'lugar', value: `${l.refTipo}:${l.id}` }), h('span', {}, l.nombre, h('small', {}, `${l.etiqueta} · ${l.municipio}, ${l.provincia}`)))));
      fmun.querySelector('select').addEventListener('change', (e) => lista.querySelectorAll('label').forEach((x) => { x.hidden = !!e.target.value && x.dataset.mun !== e.target.value; }));
      const b = h('button', { class: 'btn', type: 'submit' }, 'Aprobar cronograma');
      const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Programar días a mano'),
        h('p', { class: 'hint' }, `Zona: ${zona.provincias.map((p) => (zona.municipios?.[p]?.length ? `${p} (${zona.municipios[p].join(', ')})` : p)).join('; ')}. Elige los días y los lugares; el orden de visita lo calcula el sistema por distancia.`),
        h('p', { class: 'error', dataset: { for: 'fechas' } }), dias,
        lugares.length ? [fmun, h('p', { class: 'error', dataset: { for: 'lugares' } }), lista] : h('div', { class: 'aviso' }, 'No hay lugares registrados en sus provincias. ', h('a', { href: '#establecimientos' }, 'Registrar establecimientos')),
        h('label', { class: 'noche-fuera' }, h('input', { type: 'checkbox', name: 'duermeFuera' }), h('span', {}, 'Duerme fuera la noche de cada día elegido')),
        campo('nota', 'Nota para el representante', {}, '(opcional)'), h('div', { class: 'acciones' }, b));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const sel = [...f.querySelectorAll('[name=lugar]:checked')].map((x) => { const [refTipo, refId] = x.value.split(':'); return { refTipo, refId }; });
        if (await enviar(f, b, () => api('POST', '/api/cronogramas', { representanteId: rep, fechas: [...elegidos].sort(), lugares: sel, nota: f.nota.value, duermeFuera: f.duermeFuera.checked }))) irA('cronogramas', { mes, rep, sec: 'dias' });
      });
      bloques.push(S('mano', 'Programar a mano', f));
    }
  }
  const puedeNoche = ['administrador', 'gerencia'].includes(yo.role);
  const noche = async (c) => {
    const poner = !c.duermeFuera;
    if (!(await confirmar(poner ? 'Marcar noche fuera' : 'Quitar noche fuera', poner ? `El ${fecha(c.fecha)} duerme fuera. La noche entra al presupuesto con el hotel verificado de ${c.lugares.at(-1)?.municipio ?? 'la zona'} o el precio de referencia.` : `El ${fecha(c.fecha)} ya no duerme fuera; la noche sale del presupuesto.`, { okTexto: poner ? 'Marcar noche fuera' : 'Quitar noche fuera' }))) return;
    try { await api('POST', `/api/cronogramas/${c.id}/hotel`, { duermeFuera: poner }); } catch (e) { alert(e.message); } router();
  };
  const anular = async (c) => { const m = await confirmar('Anular cronograma', `El representante dejará de ver el día ${fecha(c.fecha)}. Escribe el motivo.`, { okTexto: 'Anular', pedirMotivo: true }); if (m == null) return; try { await api('POST', `/api/cronogramas/${c.id}/anular`, { motivo: m }); } catch (e) { alert(e.message); } router(); };
  bloques.push(S('dias', `Días programados (${fmtN.format(crons.filter((c) => c.estado === 'aprobado').length)})`,
    tabla([{ t: 'Día', v: (c) => fecha(c.fecha) }, { t: 'Lugares', v: (c) => c.lugares.map((l) => (l.medicos?.length ? `${l.lugar} (${l.medicos.length} médicos)` : l.lugar)).join(', ') },
      { t: 'Estado', v: (c) => c.estado === 'anulado' ? [h('span', { class: 'chip anulado' }, 'Anulado'), c.motivo ? h('small', { style: 'display:block;color:var(--texto-2)' }, c.motivo) : null] : c.jornadaId ? h('span', { class: 'chip aprobado' }, 'Jornada creada') : h('span', { class: 'chip pendiente' }, 'Aprobado') },
      { t: 'Noche', v: (c) => (c.duermeFuera ? h('span', { class: 'chip noche' }, 'Duerme fuera') : '') },
      { t: '', v: (c) => c.estado === 'aprobado' && !c.jornadaId ? h('div', { class: 'acciones-fila' }, puedeNoche ? h('button', { class: 'btn-sec btn-peq btn-suave', onclick: () => noche(c) }, c.duermeFuera ? 'Quitar noche fuera' : 'Noche fuera') : null, esAdmin ? h('button', { class: 'btn-sec btn-peq', onclick: () => anular(c) }, 'Anular') : null) : '' }],
    crons, ['Sin días programados en este mes', esAdmin ? 'Usa la propuesta automática o programa a mano.' : 'El administrador aún no programa este mes.'])));
  bloques.push(visitas);
  return vistaS('cronogramas', ['copiar', 'propuesta', 'mano', 'dias', 'visitas'], 'Cronogramas', 'El administrador programa y aprueba los días y lugares de cada representante.', ...bloques);
};

// ---------------------------------------------------------------- campana de notificaciones
async function campana() {
  const btn = $('#campana'); const panel = $('#campana-panel'); const lista = $('#campana-lista'); const cuenta = $('#campana-cuenta');
  if (!btn) return;
  const pintar = async () => {
    let r; try { r = await api('GET', '/api/notificaciones?limite=30'); } catch { return; }
    cuenta.hidden = !r.sinLeer; cuenta.textContent = r.sinLeer > 99 ? '99+' : String(r.sinLeer);
    btn.setAttribute('aria-label', r.sinLeer ? `Notificaciones, ${r.sinLeer} sin leer` : 'Notificaciones');
    const relativo = (iso) => {
      const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
      if (min < 1) return 'Ahora'; if (min < 60) return `Hace ${min} min`;
      const hrs = Math.round(min / 60); if (hrs < 24) return `Hace ${hrs} h`;
      return new Date(iso).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    };
    const ICONO_TIPO = { voucher: 'misVouchers', cronograma: 'cronogramas', viatico: 'viaticos', presupuesto: 'viaticos', solicitud: 'solicitudes', territorio: 'establecimientos', cuenta: 'solicitudes' };
    lista.replaceChildren(...(r.items.length ? r.items.map((n) => {
      const ic = icono(ICONO_TIPO[n.tipo] ?? 'inicio'); ic.classList.add('campana-icono');
      const cuerpo = [ic, h('span', { class: 'campana-texto' }, h('strong', {}, n.titulo), h('span', {}, n.texto), h('small', {}, relativo(n.createdAt))), n.leida ? null : h('span', { class: 'campana-punto', 'aria-label': 'Sin leer' })];
      const marcar = () => { if (!n.leida) api('POST', `/api/notificaciones/${n.id}/leer`).then(pintar).catch(() => {}); };
      return h('li', { class: n.leida ? '' : 'nueva' }, n.enlace ? h('a', { href: n.enlace, onclick: () => { marcar(); cerrar(); } }, cuerpo) : h('div', { onclick: marcar }, cuerpo));
    }) : [h('li', { class: 'campana-vacia' }, h('strong', {}, 'Estás al día'), 'Aquí verás aprobaciones, cronogramas y avisos del sistema.')]));
    $('#campana-todas').hidden = !r.sinLeer;
  };
  const cerrar = () => { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', () => { const abrir = panel.hidden; panel.hidden = !abrir; btn.setAttribute('aria-expanded', String(abrir)); if (abrir) pintar(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { cerrar(); btn.focus(); } });
  document.addEventListener('click', (e) => { if (!panel.hidden && !e.target.closest('.campana')) cerrar(); });
  $('#campana-todas').addEventListener('click', async () => { try { await api('POST', '/api/notificaciones/leer-todas'); } catch {} pintar(); });
  await pintar();
  setInterval(() => { if (document.visibilityState === 'visible') pintar(); }, 60000);
}

/** Balance del mes: asignado, gastado y disponible, total y por partida. */
function balanceViaticos(p) {
  const r = p.resumen; if (r.aprobado == null) return null;
  const pct = r.aprobado ? Math.min(100, Math.round((r.reportado / r.aprobado) * 100)) : 0;
  const partidas = Object.entries(r.porCategoria ?? {}).filter(([, x]) => x.asignado || x.gastado);
  return h('div', { class: 'tarjeta balance' }, h('h2', {}, 'Tu balance de viáticos'),
    h('div', { class: 'balance-cifras' },
      h('div', {}, h('span', {}, 'Asignado'), h('strong', {}, RD(r.aprobado))),
      h('div', {}, h('span', {}, 'Gastos registrados'), h('strong', {}, RD(r.reportado))),
      h('div', { class: r.disponible < 0 ? 'balance-neg' : 'balance-disp' }, h('span', {}, r.disponible < 0 ? 'Te pasaste' : 'Disponible'), h('strong', {}, RD(Math.abs(r.disponible))))),
    h('div', { class: 'balance-barra', role: 'img', 'aria-label': `Usado ${pct}% del asignado` }, h('span', { style: `width:${pct}%` })),
    partidas.length ? h('table', { class: 'balance-partidas' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Partida'), h('th', { scope: 'col' }, 'Asignado'), h('th', { scope: 'col' }, 'Gastado'), h('th', { scope: 'col' }, 'Disponible'))),
      h('tbody', {}, partidas.map(([k, x]) => h('tr', {}, h('th', { scope: 'row' }, CAT[k]), h('td', {}, RD(x.asignado)), h('td', {}, RD(x.gastado)), h('td', { class: x.disponible < 0 ? 'balance-neg' : '' }, RD(x.disponible)))))) : null,
    h('p', { class: 'hint' }, 'Registra cada gasto con su comprobante a medida que cumples tus jornadas; el disponible baja solo. El salario no forma parte de los viáticos.'));
}
function bloqueResumen(p) {
  const r = p.resumen;
  return h('dl', { class: 'rejilla' },
    h('div', { class: 'cifra' }, h('dt', {}, 'Aprobado'), h('dd', {}, r.aprobado == null ? 'Pendiente' : RD(r.aprobado))),
    h('div', { class: 'cifra' }, h('dt', {}, 'Entregado'), h('dd', {}, RD(r.entregado))),
    h('div', { class: 'cifra' }, h('dt', {}, 'Justificado'), h('dd', {}, RD(r.justificado))),
    h('div', { class: 'cifra destacada' }, h('dt', {}, r.saldo > 0 ? 'Saldo por devolver' : r.saldo < 0 ? 'FERSUAZ te debe' : 'Saldo'), h('dd', {}, RD(Math.abs(r.saldo)))));
}
function tablaGastos(p, acciones) {
  return tabla([
    { t: 'Fecha', v: (g) => fecha(g.fecha) }, { t: 'Categoría', v: (g) => CAT[g.categoria] }, { t: 'Comprobante', v: (g) => [g.referencia, g.adjunto ? h('button', { class: 'enlace', style: 'display:block', onclick: () => verAdjunto(g.adjunto.clave) }, 'Ver archivo') : null] },
    { t: 'Monto', num: true, v: (g) => RD(g.monto) }, { t: 'Estado', v: (g) => [chipP(g.estado), g.motivo ? h('small', { style: 'display:block;color:var(--texto-2)' }, g.motivo) : null] },
    ...(acciones ? [{ t: '', v: acciones }] : []),
  ], p.gastos ?? [], ['Aún no hay gastos reportados', 'Cada gasto con su comprobante aparecerá aquí.']);
}
V.presupuesto = async () => {
  const mes = mesDe();
  const { guardado: p, calculo: c } = await api('GET', `/api/viaticos/presupuesto?mes=${mes}`);
  const bloques = [filtroMes(mes, 'presupuesto', null, { futuro: true })];
  const editable = !p || ['borrador', 'rechazado'].includes(p.estado);
  if (p) bloques.push(h('div', { class: `aviso ${p.estado === 'rechazado' ? 'error' : 'ok'}` }, `Estado: ${EST_P[p.estado]}.${p.motivo ? ` Motivo: ${p.motivo}` : ''}${p.estado === 'liquidado' ? ` Resultado: ${p.liquidacion.resultado}.` : ''}`));
  if (editable) {
    if (c.faltan?.length) bloques.push(h('div', { class: 'aviso' }, h('strong', {}, 'Para solicitar falta: '), c.faltan.join(' ')));
    if (c.detalle) {
      for (const a of c.avisos ?? []) bloques.push(h('div', { class: 'aviso' }, a));
      bloques.push(h('div', { class: 'tarjeta' }, h('h2', {}, 'Presupuesto calculado'), desglose(c.detalle, c.total),
        h('p', { class: 'hint', style: 'margin-top:1rem' }, c.supuestos.transportePublico ? `${c.supuestos.jornadas} jornadas en transporte público: ${c.supuestos.diasDentro} día(s) dentro de tu zona (transporte ${RD(c.supuestos.tarifas.transporteDentro)} y comida ${RD(c.supuestos.tarifas.comidaDentro)} por día) y ${c.supuestos.diasFuera} día(s) fuera (transporte ${RD(c.supuestos.tarifas.transporteFuera)} y comida ${RD(c.supuestos.tarifas.comidaFuera)} por día).${c.supuestos.tope != null ? ` Tope mensual: ${RD(c.supuestos.tope)}.` : ''} Tu salario no forma parte de este presupuesto.` : `${c.supuestos.jornadas} jornadas, ${fmtN.format(c.supuestos.km)} km (${c.supuestos.kmTipo}), ${c.supuestos.diasAlimentacion} días de alimentación a ${RD(c.supuestos.tarifaAlimentacion)}.${c.supuestos.reembolsoPorKm ? ` Reembolso de ${RD(c.supuestos.reembolsoPorKm)} por km.` : c.supuestos.galones ? ` ${fmtN.format(c.supuestos.galones)} galones a ${c.supuestos.rendimiento} km/gal.` : ''}${c.supuestos.tope != null ? ` Tope mensual de combustible: ${RD(c.supuestos.tope)} (${c.supuestos.topeFuente === 'representante' ? 'propio' : 'global'}).` : ''} Tu salario no forma parte de este presupuesto.`),
        detalleCalculo(c),
        h('div', { class: 'acciones' }, h('button', { class: 'btn', disabled: c.faltan?.length > 0, onclick: async (ev) => {
          if (!(await confirmar('Solicitar viáticos', `Enviar a la gerencia el presupuesto de ${mes} por ${RD(c.total)}. Después no podrás cambiar las jornadas del mes.`, { okTexto: 'Solicitar' }))) return;
          ev.target.disabled = true; try { await api('POST', '/api/viaticos/presupuesto/solicitar', { mes }); } catch (e) { alert(e.message); } router();
        } }, 'Solicitar viáticos'))));
    }
  } else {
    bloques.push(S('resumen', 'Presupuesto', balanceViaticos(p), h('div', { class: 'tarjeta' }, h('h2', {}, p.origen === 'asignado' ? 'Asignado por la gerencia' : 'Presupuesto solicitado'), desglose(p.detalle, p.total),
      p.ajustes?.length ? h('div', { style: 'margin-top:1rem' }, h('h3', { style: 'font-size:1rem' }, 'Ajustes'), h('ul', {}, p.ajustes.map((a) => h('li', {}, `${fecha(a.fecha)}: ${a.motivo}, ${RD(a.monto)}`)))) : null), bloqueResumen(p)));
    if (['aprobado', 'desembolsado'].includes(p.estado)) {
      const b = h('button', { class: 'btn', type: 'submit' }, 'Reportar gasto');
      const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Reportar un gasto'),
        h('div', { class: 'form-fila' }, campo('categoria', 'Categoría', { options: Object.entries(CAT).map(([value, label]) => ({ value, label })) }), campo('monto', 'Monto RD$', { type: 'number', min: 0.01, step: 0.01, inputmode: 'decimal' }),
          campo('fecha', 'Fecha', { type: 'date', value: hoy().startsWith(mes) ? hoy() : `${mes}-01`, min: `${mes}-01`, max: hoy() }), campo('referencia', 'Factura o NCF')),
        campo('adjunto', 'Comprobante', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf', capture: 'environment' }, '(foto o PDF, hasta 5 MB)'), campo('nota', 'Nota', {}, '(opcional)'),
        h('div', { class: 'acciones' }, b));
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const r = await enviar(f, b, async () => {
          const file = f.adjunto.files[0];
          if (file && file.size > 5 * 1024 * 1024) throw new ApiError(413, { error: 'El comprobante no puede pasar de 5 MB.', fields: { adjunto: 'Archivo demasiado grande.' } });
          const adjunto = file ? { nombre: file.name, tipo: file.type, base64: await archivoB64(file) } : undefined;
          return api('POST', `/api/viaticos/presupuestos/${p.id}/gastos`, { categoria: f.categoria.value, monto: f.monto.value, fecha: f.fecha.value, referencia: f.referencia.value, nota: f.nota.value, adjunto });
        });
        if (r) router();
      });
      bloques.push(S('reportar', 'Reportar gasto', f));
    }
    bloques.push(S('gastos', `Gastos reportados (${fmtN.format(p.gastos?.length ?? 0)})`, tablaGastos(p)));
  }
  return vistaS('presupuesto', ['resumen', 'reportar', 'gastos'], 'Mi presupuesto de viáticos', 'Sale del cronograma que programó la gerencia: km de cada día, rendimiento de tu vehículo, precio del combustible, comida y hoteles. Registra tus gastos y verás cuánto te queda.', ...bloques);
};

V.perfiles = async () => {
  const [{ items: reps }, { items: combs }] = await Promise.all([api('GET', '/api/viaticos/representantes'), api('GET', '/api/viaticos/combustibles')]);
  const puede = ['administrador', 'gerencia', 'supervisor'].includes(yo.role);
  const id = new URLSearchParams(location.hash.split('?')[1]).get('rep');
  const lista = tabla([
    { t: 'Representante', v: (r) => [r.fullName, h('small', { style: 'display:block;color:var(--texto-2)' }, r.position ?? '')] },
    { t: 'Residencia', v: (r) => r.perfil ? `${r.perfil.residencia.municipio}, ${r.perfil.residencia.provincia}` : 'Sin perfil' },
    { t: 'Vehículo', v: (r) => !r.perfil ? '' : r.perfil.vehiculo.propiedad === 'ninguno' ? 'Transporte público' : [`${r.perfil.vehiculo.propiedad === 'propio' ? 'Propio' : 'Asignado'}${r.perfil.vehiculo.marca ? `, ${[r.perfil.vehiculo.marca, r.perfil.vehiculo.modelo, r.perfil.vehiculo.anio].filter(Boolean).join(' ')}` : ''}`,
      h('small', { style: 'display:block;color:var(--texto-2)' }, `${combs.find((c) => c.value === r.perfil.vehiculo.combustible)?.label ?? ''}${r.perfil.vehiculo.rendimiento ? `, ${fmtN.format(r.perfil.vehiculo.rendimiento)} km/gal${r.perfil.vehiculo.rendimientoFuente === 'epa' ? ' (EPA)' : ''}` : ''}`)] },
    { t: 'Comida/día', num: true, v: (r) => !r.perfil ? '' : r.perfil.vehiculo.propiedad === 'ninguno' ? 'Por zona' : RD(r.perfil.tarifaAlimentacion) },
    { t: 'Tope combustible', num: true, v: (r) => r.perfil?.topeCombustible ? RD(r.perfil.topeCombustible) : r.perfil ? 'Global' : '' },
    { t: '', v: (r) => puede ? h('a', { class: 'btn-sec btn-peq', href: `#configurar?rep=${r.id}&paso=${r.perfil ? 'vehiculo' : 'zona'}` }, r.perfil ? 'Editar' : 'Configurar') : '' },
  ], reps, ['Aún no hay representantes activos', 'Aparecen aquí cuando se aprueban sus cuentas.']);
  if (!id || !puede) {
    const bloques = [];
    if (ES_GER()) {
      const { item: tg } = await api('GET', '/api/viaticos/tope-global');
      const bt = h('button', { class: 'btn', type: 'submit' }, 'Guardar tope');
      const ft = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Tope mensual global de combustible o transporte'),
        h('p', { class: 'hint' }, 'Se aplica a todos los representantes que no tengan un tope propio. El combustible se calcula por los km del cronograma; si pasa del tope, se presupuesta el tope y se avisa. Déjalo vacío para no usar tope.'),
        h('div', { class: 'form-fila' }, campo('monto', 'Tope mensual RD$', { type: 'number', min: 0, step: 0.01, value: tg.monto ?? '', inputmode: 'decimal' })), h('div', { class: 'acciones' }, bt));
      ft.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(ft, bt, () => api('POST', '/api/viaticos/tope-global', { monto: ft.monto.value || null }))) router(); });
      const { item: tp } = await api('GET', '/api/viaticos/tarifas-publico');
      const bp = h('button', { class: 'btn', type: 'submit' }, 'Guardar montos');
      const inp = (pre, k, val) => h('input', { type: 'number', min: 0, step: 0.01, inputmode: 'decimal', name: `${pre}.${k}`, value: val ?? '', 'aria-label': `${TARIFAS_PUB.find((x) => x[0] === k)[1]}${pre === 'global' ? '' : `, ${pre}`}` });
      const cab = h('tr', {}, h('th', { scope: 'col' }, ''), ...TARIFAS_PUB.map(([, l]) => h('th', { scope: 'col' }, l)));
      // Visitador, Vendedor y PVC usan vehículo: su transporte sale solo de la ruta (km ÷ km por galón × precio).
      // Se puede escribir un monto para quien de esas posiciones no tenga vehículo.
      const CON_VEHICULO = ['Visitador', 'Vendedor', 'PVC'];
      const celdaPos = (pos, k) => {
        const i = inp(pos, k, tp.porPosicion?.[pos]?.[k]);
        if (CON_VEHICULO.includes(pos) && k.startsWith('transporte')) { i.placeholder = 'Automático por ruta'; i.title = 'Se calcula por los km de su ruta y su vehículo. Escribe un monto solo para quien no tenga vehículo.'; }
        return h('td', {}, i);
      };
      const tablaPos = h('div', { class: 'tabla-montos' }, h('table', {}, h('thead', {}, cab),
        h('tbody', {}, ...POSICIONES.map((pos) => h('tr', {}, h('th', { scope: 'row' }, pos, CON_VEHICULO.includes(pos) ? h('small', { style: 'display:block;font-weight:400;color:var(--texto-2)' }, 'Transporte por ruta') : null), ...TARIFAS_PUB.map(([k]) => celdaPos(pos, k)))))),
        h('p', { class: 'hint', style: 'margin-top:.75rem' }, 'Comida: aplica a todos los de la posición, tengan o no vehículo (dentro o fuera de su zona). Transporte de Visitador, Vendedor y PVC: automático por los km de su ruta, el rendimiento de su vehículo y el precio del combustible; escribe un monto solo si alguno no tiene vehículo.'));
      const filaGlobal = h('div', { class: 'tabla-montos' }, h('table', {}, h('thead', {}, cab.cloneNode(true)),
        h('tbody', {}, h('tr', {}, h('th', { scope: 'row' }, 'Todas las posiciones'), ...TARIFAS_PUB.map(([k]) => h('td', {}, inp('global', k, tp.global?.[k])))))));
      const modo = h('fieldset', { class: 'modo-montos' }, h('legend', {}, '¿Cómo se fijan los montos?'),
        h('label', {}, h('input', { type: 'radio', name: 'modo', value: 'posicion', checked: tp.modo !== 'global' }), h('span', {}, h('strong', {}, 'Por posición'), h('small', {}, 'Un monto para Visitador, otro para Promotora, etc.'))),
        h('label', {}, h('input', { type: 'radio', name: 'modo', value: 'global', checked: tp.modo === 'global' }), h('span', {}, h('strong', {}, 'Un monto para todos'), h('small', {}, 'El mismo monto sin importar la posición.'))));
      const pintarModo = () => { const g = modo.querySelector('input:checked').value === 'global'; tablaPos.hidden = g; filaGlobal.hidden = !g; };
      modo.addEventListener('change', pintarModo); pintarModo();
      const fp = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Comida y transporte: montos por día'),
        h('p', { class: 'hint' }, 'Comida por día para todos y transporte para quienes no tienen vehículo. Un día del cronograma cuenta como "dentro" si todas sus paradas están en su zona de trabajo (las provincias y municipios que le asignaste), aunque no viva allí; si va a un lugar fuera de su zona, cuenta como "fuera". Un representante puede tener montos propios en su perfil.'),
        modo, tablaPos, filaGlobal, h('div', { class: 'acciones' }, bp));
      const leer = (pre) => Object.fromEntries(TARIFAS_PUB.map(([k]) => [k, fp.elements[`${pre}.${k}`].value || null]));
      fp.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(fp, bp, () => api('POST', '/api/viaticos/tarifas-publico', { modo: fp.elements.modo.value, global: leer('global'), porPosicion: Object.fromEntries(POSICIONES.map((p) => [p, leer(p)])) }))) router(); });
      bloques.push(S('tope', 'Montos globales', fp, ft));
    }
    return vistaS('perfiles', ['lista', 'tope'], 'Perfiles de viático', 'Vehículo, residencia, tarifa y tope de cada representante. La dirección exacta solo la ven la gerencia y el propio representante.', S('lista', 'Representantes', lista), ...bloques);
  }
  location.replace(`#configurar?rep=${id}&paso=vehiculo`); return [];
};

V.precios = async () => {
  const [{ items }, { items: combs }, { item: micm }] = await Promise.all([api('GET', '/api/viaticos/precios'), api('GET', '/api/viaticos/combustibles'), api('GET', '/api/viaticos/precios/micm')]);
  const puede = ['administrador', 'gerencia', 'finanzas'].includes(yo.role);
  const bloques = [];
  const estadoMicm = h('div', { class: 'tarjeta' }, h('h2', {}, 'Actualización automática desde el MICM'),
    h('p', { class: 'hint' }, 'Cada 6 horas se revisa el aviso semanal oficial del MICM. Un precio solo se registra si los componentes del aviso suman el precio oficial; si algo no cuadra, no se registra nada y se avisa aquí.'),
    micm ? h('div', { class: `aviso ${micm.estado === 'error' ? 'error' : 'ok'}`, role: 'status' },
      `${micm.estado === 'error' ? 'No se pudo actualizar' : micm.estado === 'al dia' ? 'Al día' : 'Actualizado'}: ${micm.mensaje ?? ''} Última revisión: ${new Date(micm.revisado).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo', dateStyle: 'medium', timeStyle: 'short' }).replace(/\.$/, '')}.`,
      micm.pdf ? [' ', h('a', { href: micm.pdf, target: '_blank', rel: 'noopener' }, micm.aviso ?? 'Ver aviso')] : null)
      : h('p', {}, 'Todavía no se ha revisado el aviso del MICM.'),
    puede ? h('div', { class: 'acciones' }, h('button', { class: 'btn-sec', type: 'button', onclick: async (ev) => {
      ev.target.disabled = true; ev.target.textContent = 'Revisando el MICM…';
      try { await api('POST', '/api/viaticos/precios/micm'); } catch (e) { alert(e.message); }
      router();
    } }, 'Revisar el MICM ahora')) : null);
  bloques.push(S('micm', 'Actualización MICM', estadoMicm));
  if (puede) {
    const b = h('button', { class: 'btn', type: 'submit' }, 'Registrar precio');
    const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Registrar a mano'),
      h('p', { class: 'hint' }, 'Úsalo solo si el MICM no se pudo leer. Un precio registrado a mano no se sobrescribe.'),
      h('div', { class: 'form-fila' }, campo('combustible', 'Combustible', { options: combs.filter((c) => !['hibrido', 'electrico'].includes(c.value)) }),
        campo('precioGalon', 'Precio por galón RD$', { type: 'number', min: 0.01, step: 0.01, inputmode: 'decimal' }), campo('vigenteDesde', 'Vigente desde', { type: 'date', value: hoy() })),
      h('div', { class: 'acciones' }, b));
    f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/viaticos/precios', { combustible: f.combustible.value, precioGalon: f.precioGalon.value, vigenteDesde: f.vigenteDesde.value }))) irA('precios', {}); });
    bloques.push(S('manual', 'Registrar a mano', f));
  }
  bloques.push(S('historial', 'Historial de precios', tabla([{ t: 'Combustible', v: (p) => combs.find((c) => c.value === p.combustible)?.label ?? p.combustible }, { t: 'Precio por galón', num: true, v: (p) => RD(p.precioGalon) }, { t: 'Vigente desde', v: (p) => fecha(p.vigenteDesde) },
      { t: 'Fuente', v: (p) => p.fuente === 'micm' ? h('a', { href: p.enlace, target: '_blank', rel: 'noopener' }, 'Aviso MICM') : 'Manual' }],
    items, ['Aún no hay precios registrados', 'Se cargarán solos con el próximo aviso del MICM, o puedes revisarlo ahora.'])));
  return vistaS('precios', ['historial', 'micm', 'manual'], 'Precios de combustible', 'Cada jornada usa el precio vigente en su fecha. Los presupuestos ya aprobados no cambian.', ...bloques);
};
V.viaticos = async () => {
  const mes = mesDe();
  const r = await api('GET', `/api/viaticos/consolidado?mes=${mes}`);
  return vista('Presupuestos de viáticos', `Consolidado de ${mes}: ${RD(r.totales.total)} solicitados, ${RD(r.totales.entregado)} entregados, ${RD(r.totales.justificado)} justificados.`,
    filtroMes(mes, 'viaticos'),
    tabla([
      { t: 'Representante', v: (f) => [f.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, f.posicion ?? '')] },
      { t: 'Jornadas', num: true, v: (f) => fmtN.format(f.jornadas) }, { t: 'Km est. / real', num: true, v: (f) => `${fmtN.format(f.kmEstimados)} / ${fmtN.format(f.kmReales)}` },
      { t: 'Presupuesto', num: true, v: (f) => f.total == null ? '' : RD(f.total) }, { t: 'Entregado', num: true, v: (f) => RD(f.entregado) }, { t: 'Saldo', num: true, v: (f) => RD(f.saldo) },
      { t: 'Estado', v: (f) => [chipP(f.estado), f.porRevisar ? h('small', { style: 'display:block;color:var(--alerta)' }, `${f.porRevisar} gasto(s) por revisar`) : null] },
      { t: '', v: (f) => h('a', { class: 'btn-sec btn-peq', href: `#viatico?rep=${f.representanteId}&mes=${mes}` }, 'Abrir') },
    ], r.filas, ['No hay representantes activos', 'Aparecen aquí cuando se aprueban sus cuentas.']));
};
V.viatico = async () => {
  const q = new URLSearchParams(location.hash.split('?')[1]); const rep = q.get('rep'); const mes = q.get('mes') || mesActual();
  const [{ guardado: p, calculo: c }, { items: js }, reps] = await Promise.all([
    api('GET', `/api/viaticos/presupuesto?representanteId=${rep}&mes=${mes}`), api('GET', `/api/viaticos/jornadas?representanteId=${rep}&mes=${mes}`), api('GET', '/api/viaticos/representantes')]);
  const nombre = reps.items.find((r) => r.id === rep)?.fullName ?? 'Representante';
  const ger = ['administrador', 'gerencia'].includes(yo.role); const fin = ['administrador', 'finanzas'].includes(yo.role);
  const recargar = () => router();
  const accion = async (fn) => { try { await fn(); } catch (e) { alert(e.message); } recargar(); };
  const bloques = [h('p', {}, h('a', { href: `#viaticos?mes=${mes}` }, 'Volver al consolidado'))];
  const hoteles = js.filter((j) => j.hospedaje && j.estado !== 'cancelada');
  const sub = (t) => h('small', { style: 'display:block;color:var(--texto-2)' }, t);
  if (hoteles.length) bloques.push(S('hoteles', `Hospedajes (${fmtN.format(hoteles.length)})`, tabla([
    { t: 'Fecha', v: (j) => fecha(j.fecha) },
    { t: 'Hotel', v: (j) => [j.hospedaje.hotel ?? 'Sin nombre', sub(`${j.hospedaje.municipio ?? ''}${j.hospedaje.telefonoHotel ? `. Tel. ${j.hospedaje.telefonoHotel}` : ''}`),
      j.hospedaje.cambioHotel ? sub(`En vez de ${j.hospedaje.recomendado ?? 'el aprobado'}`) : null] },
    { t: 'Precio por noche', num: true, v: (j) => [RD(j.hospedaje.tarifaNoche), j.hospedaje.cambioPrecio ? h('small', { class: 'precio-subio' }, `Aprobado: ${RD(j.hospedaje.tarifaAprobada)}`) : null] },
    { t: 'Razón', v: (j) => [j.hospedaje.motivoCambio ?? j.hospedaje.motivo, j.hospedaje.comprobante ? h('button', { class: 'enlace', style: 'display:block', onclick: () => verAdjunto(j.hospedaje.comprobante.clave) }, 'Ver comprobante') : null,
      j.hospedaje.nota ? sub(`Gerencia: ${j.hospedaje.nota}`) : null] },
    { t: 'Total', num: true, v: (j) => RD(j.hospedaje.noches * j.hospedaje.tarifaNoche + j.hospedaje.cargos) },
    { t: 'Estado', v: (j) => [chipP(j.hospedaje.estado), j.hospedaje.decididoPor === 'hotel-aprobado' ? sub('Hotel aprobado') : null] },
    { t: '', v: (j) => ger && j.hospedaje.estado === 'propuesto' ? [
      h('button', { class: 'btn btn-peq', onclick: async () => {
        let actualizarPrecio = false;
        if (j.hospedaje.cambioPrecio) {
          const ok = await confirmar('Autorizar precio distinto', `${j.hospedaje.hotel} cobró ${RD(j.hospedaje.tarifaNoche)} por noche; el precio aprobado era ${RD(j.hospedaje.tarifaAprobada)}. Revisa el comprobante y confírmalo con el hotel antes de autorizar.`, { okTexto: 'Autorizar', casilla: { texto: `Actualizar el precio del hotel a ${RD(j.hospedaje.tarifaNoche)} para las próximas jornadas` } });
          if (ok === null) return; actualizarPrecio = ok.casilla;
        }
        accion(() => api('POST', `/api/viaticos/jornadas/${j.id}/hospedaje`, { aprobar: true, actualizarPrecio }));
      } }, 'Autorizar'),
      h('button', { class: 'btn-sec btn-peq', onclick: async () => { const m = await confirmar('No autorizar hotel', 'Explica la razón al representante.', { okTexto: 'No autorizar', pedirMotivo: true }); if (m != null) accion(() => api('POST', `/api/viaticos/jornadas/${j.id}/hospedaje`, { aprobar: false, nota: m })); } }, 'No autorizar')] : '' },
  ], hoteles, ['', ''])));
  if (!p || ['borrador', 'rechazado'].includes(p.estado)) {
    bloques.push(h('div', { class: 'aviso' }, p?.estado === 'rechazado' ? `Rechazado: ${p.motivo}. Puedes asignarlo de nuevo cuando esté listo.` : 'Aún no tiene viáticos asignados este mes. Asígnalos desde su cronograma aprobado: el representante verá su balance y registrará sus gastos.'));
    if (ger && c.detalle) bloques.push(h('div', { class: 'acciones' }, h('button', { class: 'btn', disabled: c.faltan?.length > 0, title: c.faltan?.length ? c.faltan.join(' ') : null, onclick: async () => {
      if (!(await confirmar('Asignar viáticos del mes', `${nombre} tendrá ${RD(c.total)} de viáticos en ${mes}. Cada gasto que registre rebaja su balance. Los cambios después se hacen con ajustes.`, { okTexto: 'Asignar' }))) return;
      accion(() => api('POST', '/api/viaticos/presupuestos/asignar', { representanteId: rep, mes }));
    } }, `Asignar ${RD(c.total)}`)));
    if (c.faltan?.length) bloques.push(h('div', { class: 'aviso' }, c.faltan.join(' ')));
    for (const a of c.avisos ?? []) bloques.push(h('div', { class: 'aviso' }, a));
    if (c.detalle) { const d = detalleCalculo(c, true); bloques.push(S('calculo', 'Cálculo del mes', h('div', { class: 'tarjeta' }, h('h2', {}, 'Cálculo del mes'), desglose(c.detalle, c.total)), d?.semana), S('como', 'Cómo se calcula', d?.como)); }
  } else {
    const dp = detalleCalculo({ supuestos: p.supuestos }, true);
    bloques.push(S('calculo', 'Cálculo del mes', balanceViaticos(p), h('div', { class: 'tarjeta' }, h('h2', {}, `Presupuesto ${EST_P[p.estado].toLowerCase()}${p.origen === 'asignado' ? ' (asignado por la gerencia)' : ''}`), desglose(p.detalle, p.total),
      h('p', { class: 'hint', style: 'margin-top:1rem' }, `${p.supuestos.jornadas} jornadas, ${fmtN.format(p.supuestos.km)} km (${p.supuestos.kmTipo}).`)), bloqueResumen(p), dp?.semana), dp ? S('como', 'Cómo se calcula', dp.como) : null);
    const acc = h('div', { class: 'acciones' });
    if (ger && p.estado === 'solicitado') {
      acc.append(h('button', { class: 'btn', onclick: async () => { const m = await confirmar('Aprobar presupuesto', `Monto a aprobar (máximo ${RD(p.total)}). Déjalo vacío para aprobar el total.`, { okTexto: 'Aprobar', pedirMotivo: true }); if (m == null) return; accion(() => api('POST', `/api/viaticos/presupuestos/${p.id}/aprobar`, { montoAprobado: m.trim() ? Number(m.replace(',', '.')) : null })); } }, 'Aprobar'),
        h('button', { class: 'btn-sec', onclick: async () => { const m = await confirmar('Rechazar presupuesto', 'Explica qué debe corregir el representante.', { okTexto: 'Rechazar', pedirMotivo: true }); if (m == null) return; accion(() => api('POST', `/api/viaticos/presupuestos/${p.id}/rechazar`, { motivo: m })); } }, 'Rechazar'));
    }
    if (fin && ['aprobado', 'desembolsado'].includes(p.estado)) {
      const b = h('button', { class: 'btn', type: 'submit' }, 'Registrar desembolso');
      const f = h('form', { class: 'tarjeta', novalidate: true, style: 'margin-top:1.25rem' }, h('h2', {}, 'Desembolso'),
        h('div', { class: 'form-fila' }, campo('monto', 'Monto RD$', { type: 'number', min: 0.01, step: 0.01, value: r2(p.montoAprobado - p.resumen.entregado) }), campo('fecha', 'Fecha', { type: 'date', value: hoy(), max: hoy() }), campo('referencia', 'Referencia (transferencia o cheque)')),
        h('div', { class: 'acciones' }, b));
      f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', `/api/viaticos/presupuestos/${p.id}/desembolsos`, { monto: f.monto.value, fecha: f.fecha.value, referencia: f.referencia.value }))) recargar(); });
      bloques.push(S('calculo', 'Cálculo del mes', f));
    }
    if (fin && p.estado === 'desembolsado') acc.append(h('button', { class: 'btn', onclick: async () => { if (await confirmar('Liquidar viáticos', `Cerrar ${mes} de ${nombre}. Entregado ${RD(p.resumen.entregado)}, justificado ${RD(p.resumen.justificado)}.`, { okTexto: 'Liquidar' })) accion(() => api('POST', `/api/viaticos/presupuestos/${p.id}/liquidar`)); } }, 'Liquidar'));
    bloques.push(S('calculo', 'Cálculo del mes', acc), S('gastos', `Gastos y comprobantes (${fmtN.format((p.gastos ?? []).length)})`,
      tablaGastos(p, fin && p.estado !== 'liquidado' ? (g) => g.estado === 'reportado' ? h('span', { class: 'acciones', style: 'margin:0;flex-wrap:nowrap' },
        h('button', { class: 'btn btn-peq', onclick: () => accion(() => api('POST', `/api/viaticos/presupuestos/${p.id}/gastos/${g.id}/aceptar`)) }, 'Aceptar'),
        h('button', { class: 'btn-sec btn-peq', onclick: async () => { const m = await confirmar('No aceptar gasto', 'Explica el motivo.', { okTexto: 'No aceptar', pedirMotivo: true }); if (m != null) accion(() => api('POST', `/api/viaticos/presupuestos/${p.id}/gastos/${g.id}/rechazar`, { motivo: m })); } }, 'No aceptar')) : '' : null)));
  }
  bloques.push(S('jornadas', `Jornadas (${fmtN.format(js.length)})`,
    tabla([{ t: 'Fecha', v: (j) => fecha(j.fecha) }, { t: 'Paradas', v: (j) => j.paradas.map((x) => x.lugar).join(' → ') }, { t: 'Km', num: true, v: (j) => `${fmtN.format(j.kmEstimados)}${j.kmReales != null ? ` / ${fmtN.format(j.kmReales)} real` : ''}` }, { t: 'Estado', v: (j) => chipP(j.estado) }],
      js, ['Sin jornadas creadas en el mes', 'El representante las crea desde su cronograma; mientras tanto, el cálculo usa los días aprobados.'], { porPagina: 10 })));
  return vistaS('viatico', ['calculo', 'como', 'jornadas', 'hoteles', 'gastos'], `${nombre}: viáticos de ${mes}`, null, ...bloques);
};
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// ---------------------------------------------------------------- territorio, catálogo e importación
const GESTION_T = () => ['administrador', 'gerencia', 'supervisor'].includes(yo.role);
const ES_GER = () => ['administrador', 'gerencia'].includes(yo.role);
async function division() { return (cache.div ??= await api('GET', '/api/territorio/division')); }
const param = (k) => new URLSearchParams(location.hash.split('?')[1]).get(k);

/** Control segmentado accesible: flechas izquierda/derecha cambian de opción. */
function segmentos(etiqueta, opciones, actual, alCambiar) {
  const cont = h('div', { class: 'segmentos', role: 'tablist', 'aria-label': etiqueta });
  const hay = opciones.some(([id]) => id === actual);
  const botones = opciones.map(([id, label], i) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === actual), tabindex: id === actual || (!hay && i === 0) ? '0' : '-1', onclick: () => alCambiar(id) }, label));
  cont.addEventListener('keydown', (e) => {
    const i = botones.indexOf(document.activeElement); if (i < 0) return;
    const j = e.key === 'ArrowRight' ? (i + 1) % botones.length : e.key === 'ArrowLeft' ? (i - 1 + botones.length) % botones.length : -1;
    if (j >= 0) { e.preventDefault(); botones[j].focus(); botones[j].click(); }
  });
  cont.append(...botones);
  return cont;
}
const irA = (ruta, params) => { location.hash = `#${ruta}?${new URLSearchParams(params)}`; };

/** Selects de provincia y municipio dependientes. */
/**
 * Selección múltiple con buscador: un botón que dice lo elegido ("Todas", "Duarte, Santiago", "3 municipios")
 * y una lista de casillas. opciones: [{ value, label, grupo? }]. alCambiar(valores) al pulsar "Aplicar".
 */
function multiSel({ id, etiqueta, opciones, valores = [], todas = 'Todos', plural = 'elegidos', alCambiar, conAplicar = true }) {
  let elegidos = new Set(valores.filter((v) => opciones.some((o) => o.value === v)));
  const texto = () => { const xs = opciones.filter((o) => elegidos.has(o.value)); return !xs.length ? todas : xs.length <= 2 ? xs.map((o) => o.label).join(', ') : `${fmtN.format(xs.length)} ${plural}`; };
  const boton = h('button', { type: 'button', class: 'ms-boton', id, 'aria-haspopup': 'true', 'aria-expanded': 'false' }, h('span', { class: 'ms-texto' }, texto()), h('span', { class: 'ms-flecha', 'aria-hidden': 'true' }));
  const buscar = h('input', { type: 'search', placeholder: 'Buscar', 'aria-label': `Buscar en ${etiqueta}`, autocomplete: 'off' });
  const lista = h('div', { class: 'ms-lista', role: 'group', 'aria-label': etiqueta });
  const pintar = () => {
    const k = sinTilde(buscar.value.trim());
    const vis = opciones.filter((o) => !k || sinTilde(o.label).includes(k) || sinTilde(o.grupo ?? '').includes(k));
    const nodos = []; let grupo = null;
    for (const o of vis) {
      if (o.grupo && o.grupo !== grupo) { grupo = o.grupo; nodos.push(h('div', { class: 'ms-grupo' }, grupo)); }
      const c = h('input', { type: 'checkbox', value: o.value, checked: elegidos.has(o.value) });
      c.addEventListener('change', () => { c.checked ? elegidos.add(o.value) : elegidos.delete(o.value); boton.querySelector('.ms-texto').textContent = texto(); if (!conAplicar) alCambiar?.([...elegidos]); });
      nodos.push(h('label', { class: 'ms-op' }, c, h('span', {}, o.label)));
    }
    lista.replaceChildren(...(nodos.length ? nodos : [h('p', { class: 'hint', style: 'margin:.5rem' }, 'Sin resultados.')]));
  };
  buscar.addEventListener('input', pintar);
  const todo = h('button', { type: 'button', class: 'btn-enlace' }, 'Todos'); const nada = h('button', { type: 'button', class: 'btn-enlace' }, 'Ninguno');
  todo.addEventListener('click', () => { lista.querySelectorAll('input').forEach((c) => elegidos.add(c.value)); pintar(); boton.querySelector('.ms-texto').textContent = texto(); if (!conAplicar) alCambiar?.([...elegidos]); });
  nada.addEventListener('click', () => { elegidos.clear(); pintar(); boton.querySelector('.ms-texto').textContent = texto(); if (!conAplicar) alCambiar?.([]); });
  const aplicar = h('button', { type: 'button', class: 'btn btn-peq' }, 'Aplicar');
  const panel = h('div', { class: 'ms-panel', hidden: true }, buscar, h('div', { class: 'ms-acc' }, todo, nada), lista, conAplicar ? h('div', { class: 'ms-pie' }, aplicar) : null);
  const caja = h('div', { class: 'ms' }, boton, panel);
  const cerrar = (aplicarCambios) => { if (panel.hidden) return; panel.hidden = true; boton.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', fuera, true); if (aplicarCambios && conAplicar) alCambiar?.([...elegidos]); };
  const fuera = (e) => { if (!caja.contains(e.target)) cerrar(true); };
  boton.addEventListener('click', () => {
    if (!panel.hidden) return cerrar(true);
    panel.hidden = false; boton.setAttribute('aria-expanded', 'true'); buscar.value = ''; pintar(); buscar.focus();
    document.addEventListener('pointerdown', fuera, true);
  });
  aplicar.addEventListener('click', () => { cerrar(true); boton.focus(); });
  caja.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { e.stopPropagation(); cerrar(true); boton.focus(); } });
  caja.valores = () => [...elegidos];
  return h('div', { class: 'field ms-campo' }, h('label', { for: id }, etiqueta), caja);
}

function selectorZona(provincias, municipios, { provincia = '', municipio = '', prefijo = '' } = {}) {
  const fp = campo(`${prefijo}provincia`, 'Provincia', { options: provincias.map((p) => ({ value: p, label: p })), value: provincia, placeholder: 'Elige la provincia' });
  const fm = campo(`${prefijo}municipio`, 'Municipio', { options: [], placeholder: 'Elige primero la provincia' });
  const sp = fp.querySelector('select'); const sm = fm.querySelector('select');
  const llenar = (sel) => {
    const lista = municipios[sp.value] ?? [];
    sm.replaceChildren(h('option', { value: '' }, lista.length ? 'Elige el municipio' : 'Elige primero la provincia'), ...lista.map((m) => h('option', { value: m, selected: m === sel }, m)));
    sm.disabled = !lista.length;
  };
  sp.addEventListener('change', () => { llenar(''); sm.dispatchEvent(new Event('change')); });
  llenar(municipio);
  return { fp, fm, sp, sm };
}

/** Subir Excel: primero revisa (vista previa), luego importa todo o nada. */
function importador(tipo, titulo, ayuda, alTerminar) {
  const archivo = campo('archivo', 'Archivo Excel (.xlsx) o CSV', { type: 'file', accept: '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv' });
  const revisar = h('button', { class: 'btn-sec', type: 'submit' }, 'Revisar archivo');
  const salida = h('div', { 'aria-live': 'polite' });
  const f = h('form', { class: 'tarjeta importador', novalidate: true },
    h('h2', {}, titulo), h('p', { class: 'hint' }, ayuda, ' ', h('a', { href: `assets/plantillas/${tipo}.xlsx`, download: true }, 'Descargar plantilla')),
    archivo, h('div', { class: 'acciones' }, revisar), salida);
  let leido = null;
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); salida.replaceChildren();
    const file = f.archivo.files[0];
    const r = await enviar(f, revisar, async () => {
      if (!file) throw new ApiError(422, { error: 'Elige un archivo.', fields: { archivo: 'Elige un archivo .xlsx o .csv.' } });
      if (file.size > 8 * 1024 * 1024) throw new ApiError(413, { error: 'El archivo no puede pasar de 8 MB.', fields: { archivo: 'Archivo demasiado grande.' } });
      leido = { archivo: await archivoB64(file), nombre: file.name };
      return api('POST', `/api/importar/${tipo}`, leido);
    });
    if (!r) return;
    const chips = Object.entries(r.resumen).map(([k, n]) => h('span', {}, `${fmtN.format(n)} ${k}`));
    if (r.errores.length) chips.push(h('span', { class: 'mal' }, `${fmtN.format(r.errores.length)} con errores`));
    salida.append(h('p', {}, `${fmtN.format(r.total)} filas leídas de ${file.name}.`), h('div', { class: 'resumen' }, chips));
    if (r.errores.length) {
      salida.append(h('div', { class: 'aviso error' }, 'Corrige estas filas en el Excel y vuelve a revisarlo. No se guarda nada mientras haya errores.'),
        h('ul', { class: 'errores' }, r.errores.slice(0, 100).map((x) => h('li', {}, `Fila ${x.fila}: ${x.errores.join(' ')}`))));
      return;
    }
    const cambios = r.total - (r.resumen['ya existe'] ?? 0) - (r.resumen['sin cambio'] ?? 0) - (r.resumen['ya tiene cuenta'] ?? 0);
    if (!cambios) { salida.append(h('div', { class: 'aviso ok' }, 'No hay nada nuevo que guardar: todo ya está registrado.')); return; }
    const imp = h('button', { class: 'btn', type: 'button', onclick: async () => {
      imp.disabled = true; imp.textContent = 'Importando…';
      try { const ok = await api('POST', `/api/importar/${tipo}`, { ...leido, confirmar: true }); salida.replaceChildren(h('div', { class: 'aviso ok' }, `Importación lista: ${Object.entries(ok.resumen).map(([k, n]) => `${n} ${k}`).join(', ')}.`)); cache = {}; setTimeout(alTerminar, 1200); }
      catch (err) { imp.disabled = false; imp.textContent = 'Importar'; salida.append(h('div', { class: 'aviso error' }, err.message)); }
    } }, `Importar ${fmtN.format(cambios)} fila(s)`);
    salida.append(h('div', { class: 'acciones' }, imp));
  });
  return f;
}

/** Búsqueda de Google Maps por municipio (solo gestión). */
async function buscadorGoogle(tipos, alAgregar, { provincias = null, municipios = null, titulo = 'Buscar en Google Maps', nota = 'Busca por municipio y agrega con un clic. Cada búsqueda consume cuota de Google.' } = {}) {
  const [{ activo }, div] = await Promise.all([api('GET', '/api/territorio/google/estado'), division()]);
  if (!activo) return h('div', { class: 'tarjeta' }, h('h2', {}, titulo), h('p', { class: 'hint' }, 'La búsqueda en Google Maps se activa cuando se configure la clave del mapa (MAPS_API_KEY) en el servidor. Mientras tanto, registra a mano o importa un Excel.'));
  const z = selectorZona(provincias ?? div.provincias, municipios ?? div.municipios, provincias?.length === 1 ? { provincia: provincias[0] } : {});
  // Opción "Todos los municipios" de la provincia elegida (busca en cada uno).
  const conTodos = () => { if (z.sp.value && !z.sm.querySelector('option[value="todos"]')) z.sm.insertBefore(h('option', { value: 'todos' }, 'Todos los municipios'), z.sm.options[1] ?? null); };
  z.sp.addEventListener('change', () => setTimeout(conTodos, 0)); conTodos();
  const ft = campo('tipo', 'Tipo', { options: tipos.map(([value, label]) => ({ value, label })), value: tipos[0][0] });
  const ftx = campo('texto', 'Nombre o palabra', {}, '(opcional)');
  const b = h('button', { class: 'btn-sec', type: 'submit' }, 'Buscar en Google Maps');
  const res = h('div', { 'aria-live': 'polite' });
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, titulo), h('p', { class: 'hint' }, nota),
    h('div', { class: 'form-fila' }, z.fp, z.fm, ft, ftx), h('div', { class: 'acciones' }, b), res);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = { tipo: f.tipo.value, provincia: z.sp.value, municipio: z.sm.value, texto: f.texto.value };
    const r = await enviar(f, b, () => api('GET', `/api/territorio/google/buscar?${new URLSearchParams(q)}`));
    if (!r) return;
    res.replaceChildren(tabla([
      { t: 'Nombre', v: (x) => [x.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, x.direccion)] },
      ...(q.municipio === 'todos' ? [{ t: 'Municipio', v: (x) => x.municipio }] : []),
      { t: 'Teléfono', v: (x) => x.telefono ?? '' },
      { t: '', v: (x) => x.registrado ? h('div', { class: 'acciones-fila' }, h('span', { class: 'chip validado', title: x.registradoEn ? `Registrado en ${x.registradoEn}` : null }, x.registradoEn ? `Ya registrado en ${x.registradoEn.split(',')[0]}` : 'Ya registrado'),
        x.registradoEn && x.registradoId && q.tipo === 'hotel' ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async (ev) => {
          ev.target.disabled = true;
          try { await api('POST', `/api/hoteles/${x.registradoId}`, { provincia: x.provincia ?? q.provincia, municipio: x.municipio ?? q.municipio }); ev.target.closest('.acciones-fila').replaceChildren(h('span', { class: 'chip validado' }, `Pasado a ${x.municipio ?? q.municipio}`)); alAgregar?.(); }
          catch (err) { ev.target.disabled = false; alert(err.fields ? Object.values(err.fields).join(' ') : err.message); }
        } }, `Pasar a ${x.municipio ?? q.municipio}`) : null) : h('button', { class: 'btn btn-peq', type: 'button', onclick: async (ev) => {
        ev.target.disabled = true;
        try { await api('POST', '/api/territorio/google/agregar', { ...q, municipio: x.municipio ?? q.municipio, placeId: x.placeId }); ev.target.replaceWith(h('span', { class: 'chip validado' }, 'Agregado')); alAgregar?.(); }
        catch (err) { if (err.status === 409) ev.target.replaceWith(h('span', { class: 'chip validado', title: err.message }, 'Ya registrado')); else { ev.target.disabled = false; alert(err.message); } }
      } }, 'Agregar') },
    ], r.items, ['Google no encontró resultados', 'Prueba con otro tipo o escribe parte del nombre.']));
  });
  return f;
}

/** Registro automático: el sistema recorre los municipios y guarda lo que Google encuentre (solo administración y gerencia). */
async function registroAutomatico(tipos) {
  const [{ activo }, div, st] = await Promise.all([api('GET', '/api/territorio/google/estado'), division(), api('GET', '/api/territorio/google/barrido')]);
  if (!activo) return null;
  const ft = campo('tipo', 'Qué registrar', { options: tipos.map(([value, label]) => ({ value, label })), value: tipos[0][0] });
  const fp = campo('provincia', 'Dónde', { options: [{ value: 'todas', label: 'Todo el país (158 municipios)' }, ...div.provincias.map((p) => ({ value: p, label: p }))], value: 'todas' });
  const fm = campo('municipio', 'Municipio', { options: [], placeholder: 'Todos los municipios' });
  const sp = fp.querySelector('select'); const sm = fm.querySelector('select');
  const llenar = () => { const l = div.municipios[sp.value] ?? []; sm.replaceChildren(h('option', { value: '' }, 'Todos los municipios'), ...l.map((m) => h('option', { value: m }, m))); sm.disabled = !l.length; };
  sp.addEventListener('change', llenar); llenar();
  const b = h('button', { class: 'btn', type: 'submit' }, 'Registrar automáticamente');
  const panel = h('div', { 'aria-live': 'polite' });
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Registro automático desde Google Maps'),
    h('p', { class: 'hint' }, 'El sistema recorre cada municipio, busca en Google Maps y guarda solo lo que falte, con dirección, teléfono y ubicación. No duplica lo ya registrado. Puedes salir de esta pantalla mientras trabaja; te avisa en la campana al terminar.'),
    h('div', { class: 'form-fila' }, ft, fp, fm), h('div', { class: 'acciones' }, b), panel);
  const nombreTipo = (t) => (tipos.find(([v]) => v === t)?.[1] ?? t).toLowerCase();
  const pintar = (e) => {
    if (!e) { panel.replaceChildren(); b.disabled = false; return; }
    const zona = e.alcance.municipio ?? (e.alcance.provincia === 'todas' ? 'todo el país' : e.alcance.provincia);
    const hechos = e.hechos?.length ?? 0;
    const cifras = h('p', {}, `${fmtN.format(e.agregados)} nuevos · ${fmtN.format(e.existentes)} ya estaban · ${fmtN.format(e.consultas)} consultas a Google${e.descartados ? ` · ${fmtN.format(e.descartados)} de otra provincia (no se guardaron)` : ''}${e.errores ? ` · ${fmtN.format(e.errores)} con error` : ''}`);
    const titulo = { en_curso: `Registrando ${nombreTipo(e.tipo)} en ${zona}…`, terminado: `Terminado: ${nombreTipo(e.tipo)} en ${zona}`, interrumpido: `Se interrumpió: ${nombreTipo(e.tipo)} en ${zona}`, error: `Se detuvo: ${nombreTipo(e.tipo)} en ${zona}` }[e.estado];
    const partes = [h('strong', {}, titulo),
      h('progress', { max: e.total, value: hechos, style: 'width:100%;height:.75rem;accent-color:var(--marino)', 'aria-label': 'Avance del registro' }),
      h('p', { class: 'hint' }, `${fmtN.format(hechos)} de ${fmtN.format(e.total)} municipios${e.actual ? `. Ahora: ${e.actual}` : ''}`), cifras];
    if (e.mensajes?.length && e.estado !== 'terminado') partes.push(h('p', { class: 'hint', style: 'color:var(--alerta)' }, e.mensajes.at(-1)));
    if (['interrumpido', 'error'].includes(e.estado)) partes.push(h('button', { class: 'btn-sec', type: 'button', onclick: () => lanzar({ tipo: e.tipo, provincia: e.alcance.provincia, municipio: e.alcance.municipio, continuar: true }) }, 'Continuar donde quedó'));
    panel.replaceChildren(h('div', { class: 'tarjeta', style: 'margin-top:1rem;background:var(--panel);display:grid;gap:.5rem' }, ...partes));
    b.disabled = e.estado === 'en_curso';
  };
  const seguir = async () => {
    if (!f.isConnected) return;
    try { const { item } = await api('GET', '/api/territorio/google/barrido'); pintar(item); if (item?.estado === 'en_curso') setTimeout(seguir, 3000); } catch { setTimeout(seguir, 6000); }
  };
  async function lanzar(datos) {
    try { const { item } = await api('POST', '/api/territorio/google/barrido', datos); pintar(item); setTimeout(seguir, 2000); }
    catch (err) { const a = h('div', { role: 'status' }); estado(a, 'error', err.message); panel.replaceChildren(a); }
  }
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const datos = { tipo: f.tipo.value, provincia: sp.value, municipio: sm.value || undefined };
    const q = new URLSearchParams(Object.entries(datos).filter(([, v]) => v));
    const est = await enviar(f, b, () => api('GET', `/api/territorio/google/barrido/estimar?${q}`));
    if (!est) return;
    const zona = datos.municipio ?? (datos.provincia === 'todas' ? 'todo el país' : datos.provincia);
    const ok = await confirmar('Registrar automáticamente', `Se buscarán ${nombreTipo(datos.tipo)} en ${zona}: ${fmtN.format(est.item.municipios)} municipio(s), hasta ${fmtN.format(est.item.consultasMaximas)} consultas a Google (normalmente menos). Google cobra cada consulta según tu plan de Google Cloud.`, { okTexto: 'Empezar' });
    if (ok) lanzar(datos);
  });
  pintar(st.item); if (st.item?.estado === 'en_curso') setTimeout(seguir, 3000);
  return f;
}

V.catalogo = async () => {
  const ver = param('ver') || 'medicamentos';
  const seg = h('div', { class: 'segmentos-doble' }, segmentos('Secciones del catálogo', [['medicamentos', 'Medicamentos'], ['farmacias', 'Farmacias'], ['medicos', 'Médicos']], ver, (id) => irA('catalogo', { ver: id })));
  const validar = async (col, id) => { try { await api('POST', `/api/catalogo/${col}/${id}/validar`); router(); } catch (e) { alert(e.message); } };
  const bloques = [seg];
  if (ver === 'medicamentos') {
    const ms = await medicamentos();
    const margenGen = (await api('GET', '/api/catalogo/margen')).pct;
    {
      const inp = h('input', { id: 'margen-gen', inputmode: 'decimal', value: String(margenGen), 'aria-describedby': 'margen-ayuda', disabled: !ES_GER() });
      const b = h('button', { class: 'btn-sec', type: 'submit', hidden: !ES_GER() }, 'Guardar margen');
      const f = h('form', { class: 'tarjeta margen-gen', novalidate: true },
        h('div', {}, h('h2', {}, 'Margen de las farmacias'), h('p', { id: 'margen-ayuda', class: 'hint' }, `Los precios del catálogo son el costo. El precio en farmacia es el costo más este margen, y es el que se propone en los vouchers. Cada producto puede tener su propio margen (Editar). Ejemplo: costo RD$ 100 con ${fmtN.format(margenGen)} % = ${RD(Math.round(100 * (1 + margenGen / 100) * 100) / 100)}.`)),
        h('div', { class: 'margen-campo' }, h('label', { for: 'margen-gen' }, 'Margen general'), h('span', { class: 'con-sufijo' }, inp, h('span', { 'aria-hidden': 'true' }, '%')), b),
        h('div', { class: 'aviso', role: 'status', hidden: true }));
      f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/catalogo/margen', { pct: inp.value }))) { cache = {}; router(); } });
      bloques.push(f);
    }
    if (ES_GER()) {
      const b = h('button', { class: 'btn', type: 'submit' }, 'Agregar medicamento');
      const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Nuevo medicamento'),
        h('div', { class: 'form-fila' }, campo('codigo', 'Código', { placeholder: 'Ej. TIODEX01', autocomplete: 'off' }, '(opcional)'), campo('nombre', 'Medicamento / Producto'), campo('linea', 'Línea', {}, '(opcional)'), campo('presentacion', 'Presentación', {}, '(opcional)'), campo('unidadesPorCaja', 'Unidades por caja', { type: 'number', min: 2, step: 1, inputmode: 'numeric', placeholder: 'Ej. 30' }, '(vacío si es jarabe)'), campo('precio', 'Precio final RD$', { type: 'number', min: 0.01, step: 0.01, inputmode: 'decimal' }, '(opcional)')),
        h('div', { class: 'acciones' }, b));
      f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/catalogo/medicamentos', { codigo: f.codigo.value, nombre: f.nombre.value, linea: f.linea.value, presentacion: f.presentacion.value, unidadesPorCaja: f.unidadesPorCaja.value || undefined, precio: f.precio.value || undefined }))) { cache = {}; irA('catalogo', { ver: 'medicamentos' }); } });
      bloques.push(S('nuevo', 'Nuevo medicamento', f));
    }
    const ponerPrecio = async (m) => {
      const v = await confirmar(m.precio != null ? 'Cambiar precio' : 'Poner precio', `${m.nombre}${m.presentacion ? `, ${m.presentacion}` : ''}. ${m.precio != null ? `Precio actual: ${RD(m.precio)}. ` : ''}El precio anterior queda en el historial.`, { okTexto: 'Guardar precio', campos: [{ name: 'precio', label: 'Precio RD$', value: m.precio ?? '', type: 'number', inputmode: 'decimal' }, { name: 'vigenteDesde', label: 'Vigente desde', value: hoy(), type: 'date' }] });
      if (!v) return;
      try { await api('POST', `/api/catalogo/medicamentos/${m.id}/precios`, v); router(); } catch (e) { alert(e.fields ? Object.values(e.fields).join(' ') : e.message); }
    };
    // Editar código, nombre, presentación, línea y precio. Si el precio cambia, el anterior queda en el historial.
    const editarMed = async (m) => {
      const v = await confirmar(`Editar ${m.nombre}`, 'Cambia lo que necesites. Si cambias el precio, el anterior queda en el historial.', { okTexto: 'Guardar cambios', campos: [
        { name: 'codigo', label: 'Código', value: m.codigo ?? '' }, { name: 'nombre', label: 'Medicamento / Producto', value: m.nombre },
        { name: 'presentacion', label: 'Presentación (opcional)', value: m.presentacion ?? '' }, { name: 'linea', label: 'Línea (opcional)', value: m.linea ?? '' },
        { name: 'unidadesPorCaja', label: `Unidades por caja (vacío si es jarabe)${m.unidadesInferidas ? ', tomadas de la presentación' : ''}`, value: m.unidadesPorCaja ?? '', type: 'number', inputmode: 'numeric' },
        { name: 'formaDefecto', label: 'En recetas y vouchers se indica por defecto en', value: m.formaDefecto ?? 'caja', opciones: [['caja', 'Cajas'], ['unidad', 'Unidades (tabletas, cápsulas…)']] },
        { name: 'precio', label: 'Costo RD$ (lo que paga la farmacia)', value: m.precio ?? '', type: 'number', inputmode: 'decimal' },
        { name: 'margen', label: `Margen de farmacia % (vacío = el general, ${fmtN.format(margenGen)} %)`, value: m.margenFarmacia ?? '', inputmode: 'decimal' }] });
      if (!v) return;
      try {
        await api('POST', `/api/catalogo/medicamentos/${m.id}`, { codigo: v.codigo, nombre: v.nombre, presentacion: v.presentacion, linea: v.linea, unidadesPorCaja: v.unidadesPorCaja, formaDefecto: v.formaDefecto });
        if (String(v.margen ?? '').trim() !== String(m.margenFarmacia ?? '')) await api('POST', `/api/catalogo/medicamentos/${m.id}/margen`, { pct: v.margen });
        if (v.precio !== '' && Number(v.precio) !== Number(m.precio)) { accionPendiente = 'cambiar precio'; await api('POST', `/api/catalogo/medicamentos/${m.id}/precios`, { precio: v.precio, vigenteDesde: hoy() }); }
        cache = {}; router();
      } catch (e) { alert(e.fields ? Object.values(e.fields).join(' ') : e.message); }
    };
    const eliminarMed = async (m) => {
      const r = await confirmar(`Eliminar ${m.nombre}`, 'Deja de aparecer para cargar recetas, vouchers, pedidos y en la tienda. Las recetas, vouchers y ventas que ya lo usan se conservan. Escribe el motivo (opcional).', { okTexto: 'Eliminar medicamento', pedirMotivo: true });
      if (r == null) return;
      try { await api('POST', `/api/catalogo/medicamentos/${m.id}/eliminar`, { motivo: r }); cache = {}; router(); } catch (e) { alert(e.message); }
    };
    const historial = async (m) => {
      const { items } = await api('GET', `/api/catalogo/medicamentos/${m.id}/precios`);
      await confirmar(`Precios de ${m.nombre}`, items.length ? items.map((p) => `${fecha(p.vigenteDesde)}: ${RD(p.precio)} (${p.fuente})`).join('  ·  ') : 'Sin historial de precios.', { okTexto: 'Cerrar' });
    };
    bloques.push(S('lista', `Medicamentos (${fmtN.format(ms.length)})`, tabla([{ t: 'Código', v: (m) => (m.codigo ? h('code', { class: 'codigo-med' }, m.codigo) : '') }, { t: 'Medicamento / Producto', v: (m) => [m.nombre, m.presentacion ? h('small', { style: 'display:block;color:var(--texto-2)' }, m.presentacion) : null] }, { t: 'Línea', v: (m) => m.linea ?? '' },
        { t: 'Costo', num: true, v: (m) => m.precio != null ? h('span', { class: 'precio-unidad' }, h('strong', {}, RD(m.precio)), h('small', {}, m.unidadesPorCaja && precioUnidadMed(m) ? `${RD(precioUnidadMed(m))} c/u` : 'por caja'), m.formaDefecto === 'unidad' ? h('small', {}, 'Se indica en unidades') : null) : h('span', { class: 'chip pendiente' }, 'Sin precio') },
        { t: 'Margen', num: true, v: (m) => h('span', { class: 'precio-unidad' }, h('strong', {}, `${fmtN.format(m.margenAplicado ?? 15)} %`), h('small', {}, m.margenFarmacia != null ? 'propio' : 'general')) },
        { t: 'Precio en farmacia', num: true, v: (m) => m.precioFarmacia != null ? h('span', { class: 'precio-unidad' }, h('strong', { class: 'precio-cat' }, RD(m.precioFarmacia)), h('small', {}, m.precioFarmaciaUnidad != null ? `${RD(m.precioFarmaciaUnidad)} c/u (caja de ${fmtN.format(m.unidadesPorCaja)})` : 'por caja')) : h('span', { class: 'hint' }, '—') },
        { t: '', v: (m) => h('span', { class: 'acciones-fila' }, ES_GER() ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => editarMed(m) }, 'Editar') : null, ES_GER() ? h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => ponerPrecio(m) }, m.precio != null ? 'Cambiar precio' : 'Poner precio') : null,
          h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => historial(m) }, 'Historial'),
          ES_GER() ? h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', onclick: () => eliminarMed(m) }, 'Eliminar') : null) }], ms, ['Catálogo vacío', 'Agrega los medicamentos de FERSUAZ o impórtalos desde Excel.'], { exportar: { nombre: 'medicamentos-fersuaz', titulo: 'Medicamentos' } })));
    if (ES_GER()) {
      const { grupos } = await api('GET', '/api/catalogo/medicamentos/repetidos');
      const exactos = grupos.filter((g) => g.exacto);
      const nombreM = (m) => `${m.nombre}${m.presentacion ? `, ${m.presentacion}` : ''}`;
      const tarjetaG = (g, i) => {
        const nombre = `grupo-${i}`;
        const op = g.items.map((m) => h('label', { class: 'rep-opcion' }, h('input', { type: 'radio', name: nombre, value: m.id, checked: m.id === g.conservar }),
          h('span', {}, m.codigo ? h('code', { class: 'codigo-med' }, m.codigo) : null, ' ', h('strong', {}, nombreM(m)), h('small', {}, m.precio != null ? RD(m.precio) : 'Sin precio'))));
        const b = h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => {
          const conservar = op.map((l) => l.querySelector('input')).find((x) => x.checked).value;
          const quitar = g.items.map((m) => m.id).filter((x) => x !== conservar);
          if (!(await confirmar('Quitar repetidos', `Se conserva ${nombreM(g.items.find((m) => m.id === conservar))} y se eliminan ${quitar.length} repetido(s). Si al conservado le falta código, precio o línea, se le pasan.`, { okTexto: 'Quitar repetidos' }))) return;
          try { await api('POST', '/api/catalogo/medicamentos/repetidos', { grupos: [{ conservar, quitar }] }); cache = {}; router(); } catch (e) { alert(e.message); }
        } }, 'Conservar el marcado y eliminar los demás');
        return h('div', { class: 'tarjeta rep-grupo' }, h('p', {}, h('span', { class: `chip ${g.exacto ? 'alerta' : 'pendiente'}` }, g.exacto ? 'Repetido' : 'Posible repetido'), ` ${g.motivo}`), op, h('div', { class: 'acciones' }, b));
      };
      const auto = exactos.length ? h('button', { class: 'btn', type: 'button', onclick: async () => {
        if (!(await confirmar('Eliminar repetidos automáticamente', `Se quitan ${exactos.reduce((n, g) => n + g.items.length - 1, 0)} medicamento(s) repetidos exactos (mismo código, o mismo nombre y presentación). En cada grupo queda el más completo.`, { okTexto: 'Eliminar repetidos' }))) return;
        try { const r = await api('POST', '/api/catalogo/medicamentos/repetidos', { auto: true }); cache = {}; aviso(`Listo: ${r.eliminados} repetido(s) eliminado(s).`, 'ok'); router(); } catch (e) { alert(e.message); }
      } }, `Eliminar automáticamente ${exactos.length} grupo(s) de repetidos exactos`) : null;
      bloques.push(S('repetidos', `Repetidos (${fmtN.format(grupos.length)})`,
        h('p', { class: 'hint' }, 'El sistema compara código, nombre y presentación sin tildes, espacios ni signos ("Tio dex, Jarabe de 120ml" y "Tio-Dex Jarabe Frasco 120 mL"). Al crear o importar, los repetidos se rechazan o se unen solos; aquí ves los que ya estaban.'),
        grupos.length ? [auto ? h('div', { class: 'acciones' }, auto) : null, ...grupos.map(tarjetaG)] : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay medicamentos repetidos'), 'El catálogo está limpio.')));
    }
    if (ES_GER()) bloques.push(S('importar', 'Importar Excel', importador('medicamentos', 'Importar medicamentos y precios', 'Columnas: Código, Medicamento / Producto y Precio Final. Si el código ya existe, se actualizan su nombre y su precio (el precio anterior queda en el historial); si no tiene código, se busca por nombre y se le pone. Puedes volver a subir la lista completa cada vez que cambien precios.', () => { cache = {}; router(); })));
  } else if (ver === 'farmacias') {
    const [fs, div] = await Promise.all([api('GET', '/api/catalogo/farmacias'), division()]);
    const fprov = param('provincia') || '';
    if (GESTION_T() || (yo.role === 'representante' && yo.position === 'Vendedor')) {
      const z = selectorZona(div.provincias, div.municipios);
      const b = h('button', { class: 'btn', type: 'submit' }, 'Agregar farmacia');
      const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Nueva farmacia'),
        h('div', { class: 'form-fila' }, campo('nombre', 'Nombre'), z.fp, z.fm, campo('sector', 'Sector o distrito municipal', {}, '(opcional)'), campo('direccion', 'Dirección', {}, '(opcional)'), campo('telefono', 'Teléfono', { inputmode: 'tel' }, '(opcional)')),
        h('div', { class: 'acciones' }, b));
      f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/catalogo/farmacias', { nombre: f.nombre.value, provincia: z.sp.value, municipio: z.sm.value, sector: f.sector.value, direccion: f.direccion.value, telefono: f.telefono.value }))) irA('catalogo', { ver: 'farmacias' }); });
      bloques.push(S('nueva', 'Nueva farmacia', f));
    }
    const filtro = campo('fprov', 'Filtrar por provincia', { options: div.provincias.map((p) => ({ value: p, label: p })), value: fprov, placeholder: 'Todas las provincias' });
    filtro.querySelector('select').addEventListener('change', (e) => irA('catalogo', { ver: 'farmacias', provincia: e.target.value }));
    const lista = fs.items.filter((x) => !fprov || x.provincia === fprov).sort((a, b) => a.provincia.localeCompare(b.provincia, 'es') || a.municipio.localeCompare(b.municipio, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
    bloques.push(S('lista', `Farmacias (${fmtN.format(lista.length)})`, h('div', { style: 'max-width:20rem;margin-bottom:1rem' }, filtro), botonFotos('farmacia'),
      tabla([{ t: 'Nombre', v: (x) => conFoto(x, [x.nombre, x.direccion ? h('small', { style: 'display:block;color:var(--texto-2)' }, x.direccion) : null]) }, { t: 'Zona', v: (x) => `${x.sector ? `${x.sector}, ` : ''}${x.municipio}, ${x.provincia}` }, { t: 'Estado', v: (x) => chip(x.estado) },
        { t: '', v: (x) => ES_GER() && x.estado === 'pendiente' ? h('button', { class: 'btn-sec btn-peq', onclick: () => validar('farmacias', x.id) }, 'Validar') : '' }], lista, ['Aún no hay farmacias', 'Agrégalas a mano, impórtalas desde Excel o búscalas en Google Maps.'], { exportar: { nombre: 'farmacias-fersuaz', titulo: 'Farmacias' } })));
    if (GESTION_T()) bloques.push(S('importar', 'Importar Excel', importador('farmacias', 'Importar farmacias', 'Provincia y municipio deben ser oficiales. Las que ya existen en el mismo municipio no se duplican.', router)),
      S('google', 'Buscar en Google', await buscadorGoogle([['farmacia', 'Farmacias']], null)), ES_GER() ? S('auto', 'Registro automático', await registroAutomatico([['farmacia', 'Farmacias']])) : null);
  } else {
    bloques.push(...await seccionesMedicos());
  }
  return vistaS('catalogo', ['lista', 'nuevo', 'nueva', 'documento', 'repetidos', 'importar', 'google', 'auto'], 'Catálogo', 'Lo que agregan las promotoras y los vendedores queda pendiente hasta que la gerencia lo valida.', ...bloques);
};

// ---------------------------------------------------------------- médicos: lista, a mano, documento y Google
const ENLACE_RED = { instagram: 'Instagram', facebook: 'Facebook', web: 'Web' };
const redesCelda = (r = {}) => h('span', { class: 'redes' }, Object.entries(ENLACE_RED).filter(([k]) => r[k]).map(([k, t]) => h('a', { href: r[k], target: '_blank', rel: 'noopener noreferrer' }, t)));
const telMed = (t) => (t ? `${t.slice(0, 3)}-${t.slice(3, 6)}-${t.slice(6)}` : '');
const puedeRegistrarMedico = () => ES_GER() || yo.role === 'supervisor' || (yo.role === 'representante' && ['Promotora', 'Visitador'].includes(yo.position));
/** Elegir especialidad de la lista, u "Otra" con texto libre. */
function campoEspecialidad(lista, valor = '') {
  const otra = valor && !lista.includes(valor) && valor !== 'Por confirmar';
  const sel = campo('especialidad', 'Especialidad', { options: [...lista.map((x) => ({ value: x, label: x })), { value: '__otra', label: 'Otra (la escribo)' }], value: otra ? '__otra' : valor, placeholder: 'Elige la especialidad' });
  const txt = campo('especialidadOtra', 'Cuál especialidad', { value: otra ? valor : '' });
  txt.hidden = !otra;
  sel.querySelector('select').addEventListener('change', (e) => { txt.hidden = e.target.value !== '__otra'; });
  return { nodos: [sel, txt], valor: () => (sel.querySelector('select').value === '__otra' ? txt.querySelector('input').value : sel.querySelector('select').value) };
}
/** Establecimiento donde labora (de la lista de Establecimientos) u otro lugar con provincia y municipio. */
function campoCentro(ests, div, valor = '') {
  const sel = campo('establecimientoId', 'Establecimiento donde labora', { options: [...ests.map((x) => ({ value: x.id, label: `${x.nombre} (${x.municipio}, ${x.provincia})` })), { value: '__otro', label: 'No está en la lista' }], value: valor, placeholder: 'Elige el hospital, clínica o consultorio' });
  const z = selectorZona(div.provincias, div.municipios);
  const zona = h('div', { class: 'form-fila', hidden: true }, z.fp, z.fm, h('p', { class: 'hint', style: 'flex-basis:100%' }, 'Si su centro no está, regístralo en Establecimientos para que aparezca en las rutas. Mientras, indica dónde trabaja.'));
  sel.querySelector('select').addEventListener('change', (e) => { zona.hidden = e.target.value !== '__otro'; });
  return { nodos: [sel, zona], valor: () => { const v = sel.querySelector('select').value; return v === '__otro' || !v ? { provincia: z.sp.value, municipio: z.sm.value } : { establecimientoId: v }; } };
}
/** Médicos repetidos: el mismo médico escrito de otra forma. Se elige cuál se conserva y todo lo del otro pasa a él. */
async function seccionMedicosRepetidos() {
  let grupos = [];
  try { ({ grupos } = await api('GET', '/api/catalogo/medicos/repetidos')); } catch (e) { return S('repetidos', 'Repetidos', h('div', { class: 'aviso error', role: 'alert' }, e.message)); }
  const exactos = grupos.filter((g) => g.exacto);
  const usoTxt = (m) => [m.aportes && `${m.aportes} aporte(s)`, m.recetas && `${m.recetas} receta(s)`, m.vouchers && `${m.vouchers} voucher(s)`, m.cuenta && 'cuenta de banco', m.usuarioId && 'cuenta en el portal'].filter(Boolean).join(', ') || 'Sin historial';
  const tarjeta = (g, i) => {
    const op = g.items.map((m) => h('label', { class: 'rep-opcion' }, h('input', { type: 'radio', name: `med-grupo-${i}`, value: m.id, checked: m.id === g.conservar }),
      h('span', {}, h('strong', {}, m.nombre), h('small', {}, `${m.especialidad}${m.centro ? `, ${m.centro}` : ''}. ${m.municipio}, ${m.provincia}`), h('small', {}, usoTxt(m)))));
    const b = h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => {
      const conservar = op.map((l) => l.querySelector('input')).find((x) => x.checked).value;
      const k = g.items.find((m) => m.id === conservar); const otros = g.items.filter((m) => m.id !== conservar);
      if (!(await confirmar('Unir médicos', `Se conserva ${k.nombre}. Las recetas, vouchers, aportes, cuenta de banco y carteras de ${otros.map((m) => m.nombre).join(', ')} pasan a él, y ${otros.length === 1 ? 'ese queda inactivo' : 'esos quedan inactivos'}. Si los dos tienen cuenta de banco, se queda la del conservado.`, { okTexto: 'Unir médicos' }))) return;
      accionPendiente = 'unir médicos';
      try { await api('POST', '/api/catalogo/medicos/repetidos', { conservar, quitar: otros.map((m) => m.id) }); router(); } catch (e) { alert(e.message); }
    } }, 'Conservar el marcado y unir los demás');
    return h('div', { class: 'tarjeta rep-grupo' }, h('p', {}, h('span', { class: `chip ${g.exacto ? 'alerta' : 'pendiente'}` }, g.exacto ? 'Repetido' : 'Posible repetido'), ` ${g.motivo}`), op, h('div', { class: 'acciones' }, b));
  };
  const auto = exactos.length ? h('button', { class: 'btn', type: 'button', onclick: async () => {
    if (!(await confirmar('Unir repetidos automáticamente', `Se unen ${exactos.length} grupo(s) con el mismo nombre en la misma zona. En cada uno se conserva el de más historial. Los que tengan el mismo tipo de aporte o dos cuentas en el portal se saltan para revisarlos a mano.`, { okTexto: 'Unir repetidos' }))) return;
    try {
      avisosEnPausa = true;
      const r = await api('POST', '/api/catalogo/medicos/repetidos', { auto: true });
      avisosEnPausa = false;
      aviso(`Listo: ${r.unidos} médico(s) repetido(s) unido(s).${r.saltados.length ? ` ${r.saltados.length} grupo(s) quedan para revisar a mano.` : ''}`, r.saltados.length ? 'info' : 'ok');
      router();
    } catch (e) { avisosEnPausa = false; alert(e.message); }
  } }, `Unir automáticamente ${exactos.length} grupo(s) de repetidos exactos`) : null;
  return S('repetidos', `Repetidos (${fmtN.format(grupos.length)})`,
    h('p', { class: 'hint' }, 'El sistema compara las palabras del nombre en cualquier orden, sin Dr., Dra. ni tildes ("Dra. Lisania Paulino García" y "PAULINO GARCIA LISANIA"). "Posible repetido" es cuando a uno le falta un apellido o están en provincias distintas: revísalos, pueden ser dos personas. Nada se borra: el repetido queda inactivo y todo queda en la auditoría.'),
    grupos.length ? [auto ? h('div', { class: 'acciones' }, auto) : null, ...grupos.map(tarjeta)] : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay médicos repetidos'), 'La lista de médicos está limpia.'));
}
async function seccionesMedicos() {
  const [mds, div, ests] = await Promise.all([api('GET', '/api/catalogo/medicos'), division(), api('GET', '/api/territorio/establecimientos').then((x) => x.items).catch(() => [])]);
  const lista = ests.slice().sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  const out = [];
  // Lista
  const fprov = param('provincia') || ''; const fesp = param('especialidad') || ''; const fq = param('q') || '';
  const fp = campo('fprov', 'Provincia', { options: div.provincias.map((p) => ({ value: p, label: p })), value: fprov, placeholder: 'Todas las provincias' });
  const fe = campo('fesp', 'Especialidad', { options: [...new Set([...mds.especialidades, ...mds.items.map((m) => m.especialidad)])].sort((a, b) => a.localeCompare(b, 'es')).map((x) => ({ value: x, label: x })), value: fesp, placeholder: 'Todas' });
  const fb = campo('fq', 'Buscar', { type: 'search', value: fq, placeholder: 'Nombre, centro o teléfono' });
  const aplicar = () => irA('catalogo', Object.fromEntries(Object.entries({ ver: 'medicos', provincia: fp.querySelector('select').value, especialidad: fe.querySelector('select').value, q: fb.querySelector('input').value.trim() }).filter(([, v]) => v)));
  fp.querySelector('select').addEventListener('change', aplicar); fe.querySelector('select').addEventListener('change', aplicar);
  fb.querySelector('input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); aplicar(); } });
  const k = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const vis = mds.items.filter((m) => m.estado !== 'inactivo' && (!fprov || m.provincia === fprov) && (!fesp || m.especialidad === fesp) && (!fq || k(`${m.nombre} ${m.centro ?? ''} ${m.telefono ?? ''}`).includes(k(fq.replace(/-/g, '')))));
  const editar = async (m) => {
    const d = $('#dialogo'); $('#dialogo-titulo').textContent = m.nombre;
    const esp = campoEspecialidad(mds.especialidades, m.especialidad); const cen = campoCentro(lista, div, m.establecimientoId ?? '');
    const tel = campo('telefono', 'Teléfono', { inputmode: 'tel', value: telMed(m.telefono) });
    const ig = campo('instagram', 'Instagram', { value: m.redes?.instagram ?? '', placeholder: '@usuario' }); const fbk = campo('facebook', 'Facebook', { value: m.redes?.facebook ?? '' }); const web = campo('web', 'Página web', { value: m.redes?.web ?? '' });
    const trat = campo('tratamiento', 'Saludo en los correos', { options: [{ value: 'Dr.', label: 'Dr.' }, { value: 'Dra.', label: 'Dra.' }], value: m.tratamiento ?? '', placeholder: 'Según su nombre' });
    $('#dialogo-cuerpo').replaceChildren(trat, ...esp.nodos, ...cen.nodos, tel, ig, fbk, web);
    $('#dialogo-ok').textContent = 'Guardar'; d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return;
    accionPendiente = 'guardar médico';
    const c = cen.valor();
    try { await api('POST', `/api/catalogo/medicos/${m.id}`, { tratamiento: trat.querySelector('select').value, especialidad: esp.valor(), ...(c.establecimientoId ? { establecimientoId: c.establecimientoId } : {}), telefono: tel.querySelector('input').value, instagram: ig.querySelector('input').value, facebook: fbk.querySelector('input').value, web: web.querySelector('input').value }); } catch (e) { alert(e.fields ? Object.values(e.fields).join(' ') : e.message); }
    router();
  };
  const validarMed = async (m) => { accionPendiente = 'validar médico'; try { await api('POST', `/api/catalogo/medicos/${m.id}/validar`); } catch (e) { alert(e.message); } router(); };
  out.push(S('lista', `Médicos (${fmtN.format(vis.length)})`, h('div', { class: 'form-fila' }, fp, fe, fb),
    tabla([{ t: 'Médico', v: (m) => [m.nombre, m.telefono ? h('small', { style: 'display:block;color:var(--texto-2)' }, telMed(m.telefono)) : null] },
      { t: 'Especialidad', v: (m) => (m.especialidad === 'Por confirmar' ? h('span', { class: 'chip pendiente' }, 'Por confirmar') : m.especialidad) },
      { t: 'Establecimiento', v: (m) => m.centro ?? '' }, { t: 'Zona', v: (m) => `${m.municipio}, ${m.provincia}` },
      { t: 'Redes', v: (m) => redesCelda(m.redes) }, { t: 'Estado', v: (m) => chip(m.estado) },
      { t: '', v: (m) => (ES_GER() ? h('div', { class: 'acciones-fila' }, m.estado === 'pendiente' ? h('button', { class: 'btn-sec btn-peq', onclick: () => validarMed(m) }, 'Validar') : null, h('button', { class: 'btn-sec btn-peq btn-suave', onclick: () => editar(m) }, 'Editar')) : '') }],
    vis, ['Aún no hay médicos con estos filtros', 'Agrégalos a mano, carga un documento o usa el registro automático desde Google Maps.'], { exportar: { nombre: 'medicos-fersuaz', titulo: 'Médicos' } })));
  if (ES_GER()) out.push(await seccionMedicosRepetidos());
  if (!puedeRegistrarMedico()) return out;
  // A mano
  const esp = campoEspecialidad(mds.especialidades); const cen = campoCentro(lista, div);
  const b = h('button', { class: 'btn', type: 'submit' }, 'Agregar médico');
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Nuevo médico'),
    h('p', { class: 'hint' }, 'Al elegir el establecimiento donde labora, la provincia y el municipio se llenan solos. Si el médico ya está registrado, solo se completan los datos que le faltan.'),
    h('div', { class: 'form-fila' }, campo('nombre', 'Nombre completo', { placeholder: 'Sin "Dr." ni "Dra."' }), ...esp.nodos), ...cen.nodos,
    h('div', { class: 'form-fila' }, campo('telefono', 'Teléfono', { inputmode: 'tel' }, '(opcional)'), campo('instagram', 'Instagram', { placeholder: '@usuario' }, '(opcional)'), campo('facebook', 'Facebook', { placeholder: 'facebook.com/usuario' }, '(opcional)'), campo('web', 'Página web', {}, '(opcional)')),
    h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(f, b, () => api('POST', '/api/catalogo/medicos', { nombre: f.nombre.value, especialidad: esp.valor(), ...cen.valor(), telefono: f.telefono.value, instagram: f.instagram.value, facebook: f.facebook.value, web: f.web.value }));
    if (r) { if (r.accion === 'existente') aviso('Ese médico ya estaba registrado con estos datos.', 'ok'); irA('catalogo', { ver: 'medicos' }); }
  });
  out.push(S('nuevo', 'Nuevo médico', f));
  out.push(S('documento', 'Cargar documento', formDocumentoMedicos(lista, mds)));
  if (ES_GER()) out.push(S('auto', 'Registro automático', await registroAutomatico([['medico', 'Médicos']])));
  return out;
}
/** Cargar un documento de médicos: plantilla de Excel, o PDF/foto/otra hoja leída con IA. Vista previa editable. */
function formDocumentoMedicos(ests, mds) {
  const archivo = campo('archivo', 'Archivo', { type: 'file', accept: '.xlsx,.csv,application/pdf,image/jpeg,image/png,image/webp' });
  const b = h('button', { class: 'btn-sec', type: 'submit' }, 'Leer documento');
  const salida = h('div', { 'aria-live': 'polite' });
  const f = h('form', { class: 'tarjeta importador', novalidate: true }, h('h2', {}, 'Cargar un documento de médicos'),
    h('p', { class: 'hint' }, 'Sube la plantilla de Excel llena', mds.iaActiva ? ', o un PDF, una foto o cualquier lista: la inteligencia artificial la lee' : ' (la lectura de PDF y fotos con inteligencia artificial está desactivada por ahora)', '. Revisas antes de guardar. ', h('a', { href: 'assets/plantillas/medicos.xlsx', download: true }, 'Descargar plantilla')),
    archivo, h('div', { class: 'acciones' }, b), salida);
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); salida.replaceChildren();
    const file = f.archivo.files[0];
    const r = await enviar(f, b, async () => {
      if (!file) throw new ApiError(422, { error: 'Elige un archivo.', fields: { archivo: 'Elige el archivo.' } });
      if (file.size > 6 * 1024 * 1024) throw new ApiError(413, { error: 'El archivo no puede pasar de 6 MB.', fields: { archivo: 'Archivo demasiado grande.' } });
      return api('POST', '/api/medicos/documento/leer', { archivo: { nombre: file.name, tipo: file.type, base64: await archivoB64(file) } });
    });
    if (!r) return;
    const filas = r.filas.map((x) => ({ ...x, incluir: !x.existe && !x.repetidoEn }));
    const nYa = filas.filter((x) => x.existe).length; const nRep = filas.filter((x) => !x.existe && x.repetidoEn).length;
    const opcionesEst = (x) => [...x.opciones, ...ests.filter((y) => !x.opciones.some((o) => o.id === y.id))];
    const guardar = h('button', { class: 'btn', type: 'button' });
    const contar = () => { const n = filas.filter((x) => x.incluir).length; guardar.textContent = `Guardar ${fmtN.format(n)} médico(s)`; guardar.disabled = !n; };
    const cuerpo = tabla([
      { t: '', v: (x) => h('input', { type: 'checkbox', checked: x.incluir, disabled: !!(x.existe || x.repetidoEn), 'aria-label': `Incluir ${x.nombre}`, onchange: (ev) => { x.incluir = ev.target.checked; contar(); } }) },
      { t: 'Médico', v: (x) => [x.nombre, x.telefono ? h('small', { style: 'display:block;color:var(--texto-2)' }, telMed(x.telefono)) : null, x.existe ? h('span', { class: 'chip pendiente', style: 'margin-top:.25rem' }, 'Ya registrado: no se carga') : x.repetidoEn ? h('span', { class: 'chip pendiente', style: 'margin-top:.25rem' }, `Repetido de la fila ${x.repetidoEn}`) : h('span', { class: 'chip ok', style: 'margin-top:.25rem' }, 'Nuevo'), ...x.avisos.map((t) => h('small', { style: 'display:block;color:var(--texto-2)' }, t))] },
      { t: 'Especialidad', v: (x) => { const s = h('select', { 'aria-label': `Especialidad de ${x.nombre}`, onchange: (ev) => { x.especialidad = ev.target.value; } }, h('option', { value: '' }, 'Por confirmar'), ...[...new Set([...(x.especialidad ? [x.especialidad] : []), ...mds.especialidades])].map((y) => h('option', { value: y, selected: y === x.especialidad }, y))); return s; } },
      { t: 'Establecimiento', v: (x) => h('select', { 'aria-label': `Establecimiento de ${x.nombre}`, onchange: (ev) => { const est = ests.find((y) => y.id === ev.target.value); x.establecimientoId = est?.id ?? null; if (est) { x.provincia = est.provincia; x.municipio = est.municipio; } } },
        h('option', { value: '' }, x.municipio ? `Sin establecimiento (${x.municipio})` : 'Sin establecimiento'), ...opcionesEst(x).slice(0, 400).map((y) => h('option', { value: y.id, selected: y.id === x.establecimientoId }, `${y.nombre} (${y.municipio})`))) },
      { t: 'Redes', v: (x) => redesCelda(x.redes) }], filas, ['', ''], { porPagina: 50 });
    guardar.addEventListener('click', async () => {
      const sel = filas.filter((x) => x.incluir);
      if (!(await confirmar('Guardar médicos', `Se cargarán ${sel.length} médico(s) nuevo(s). Los que ya están registrados no se cargan ni se cambian.`, { okTexto: 'Guardar' }))) return;
      guardar.disabled = true; guardar.textContent = 'Guardando…';
      try {
        const ok = await api('POST', '/api/medicos/documento/confirmar', { filas: sel, fuente: r.fuente, soloNuevos: true });
        salida.replaceChildren(...[h('div', { class: 'aviso ok' }, `Listo: ${fmtN.format(ok.resumen.creado)} nuevo(s), ${fmtN.format(ok.resumen.completado)} completado(s), ${fmtN.format(ok.resumen.existente)} sin cambios${ok.resumen.error ? `, ${fmtN.format(ok.resumen.error)} con error` : ''}.`),
          ok.errores.length ? h('ul', { class: 'hint' }, ok.errores.map((x) => h('li', {}, `${x.nombre}: ${x.error}`))) : null, h('div', { class: 'acciones' }, h('a', { class: 'btn', href: '#representantes?ver=cartera' }, 'Asignar médicos a visitadores'), h('a', { class: 'btn-sec', href: '#catalogo?ver=medicos' }, 'Ver la lista'))].filter(Boolean));
      } catch (err) { guardar.disabled = false; contar(); salida.prepend(h('div', { class: 'aviso error' }, err.message)); }
    });
    contar();
    salida.replaceChildren(...[h('p', { class: 'hint' }, `${fmtN.format(filas.length)} médico(s) leídos${r.fuente === 'ia' ? ' con inteligencia artificial: revisa bien cada fila' : ' de la plantilla'}: ${fmtN.format(filas.length - nYa - nRep)} nuevo(s), ${fmtN.format(nYa)} ya registrado(s)${nRep ? `, ${fmtN.format(nRep)} repetido(s) en el archivo` : ''}. Solo se cargan los nuevos.`), r.notas ? h('div', { class: 'aviso' }, `Nota de la lectura: ${r.notas}`) : null, cuerpo, h('div', { class: 'acciones' }, guardar)].filter(Boolean));
  });
  return f;
}

V.establecimientos = async () => {
  const [div, mias] = await Promise.all([division(), api('GET', '/api/territorio/mis-provincias')]);
  const provincias = mias.items;
  if (!provincias.length) return vista('Establecimientos', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Aún no tienes provincias asignadas'), 'Pide a tu supervisor que te asigne las provincias que visitas.'));
  // Filtros de varias opciones a la vez: provincias, municipios y tipos (en la dirección, separados por coma).
  const lst = (k) => (param(k) || '').split(',').filter(Boolean);
  const fprovs = lst('provincia').length ? lst('provincia') : provincias.length === 1 ? [provincias[0]] : [];
  const fmuns = lst('municipio'); const ftipos = lst('tipo');
  const fprov = fprovs.length === 1 ? fprovs[0] : ''; const fmun = fmuns.length === 1 ? fmuns[0] : '';
  const fver = GESTION_T() && ['revisar', 'descartados'].includes(param('ver')) ? param('ver') : '';
  const qs = new URLSearchParams(Object.entries({ provincia: fprovs.join(','), municipio: fmuns.join(','), tipo: ftipos.join(','), ver: fver }).filter(([, v]) => v));
  const { items } = await api('GET', `/api/territorio/establecimientos?${qs}`);
  const tipos = Object.entries(div.tipos);
  const ir = (cambio) => irA('establecimientos', Object.fromEntries(Object.entries({ sec: 'lista', provincia: fprovs.join(','), municipio: fmuns.join(','), tipo: ftipos.join(','), ver: fver, ...cambio }).filter(([, v]) => v)));
  const msProv = multiSel({ id: 'fprov', etiqueta: 'Provincias', opciones: provincias.map((p) => ({ value: p, label: p })), valores: fprovs, todas: 'Todas mis provincias', plural: 'provincias',
    alCambiar: (vs) => { const munsOk = fmuns.filter((m) => vs.some((p) => (div.municipios[p] ?? []).includes(m))); ir({ provincia: vs.join(','), municipio: munsOk.join(',') }); } });
  const provsMun = fprovs.length ? fprovs : provincias;
  const msMun = multiSel({ id: 'fmun', etiqueta: 'Municipios', opciones: provsMun.flatMap((p) => (div.municipios[p] ?? []).map((m) => ({ value: m, label: m, grupo: provsMun.length > 1 ? p : null }))), valores: fmuns, todas: 'Todos los municipios', plural: 'municipios',
    alCambiar: (vs) => ir({ municipio: vs.join(',') }) });
  const msTipo = multiSel({ id: 'ftipo', etiqueta: 'Tipos', opciones: tipos.map(([value, label]) => ({ value, label })), valores: ftipos, todas: 'Todos los tipos', plural: 'tipos', alCambiar: (vs) => ir({ tipo: vs.join(',') }) });
  const fv = GESTION_T() ? campo('fver', 'Mostrar', { options: [{ value: '', label: 'Todos los activos' }, { value: 'revisar', label: 'Posibles errores de Google' }, { value: 'descartados', label: 'No son centros de salud' }], value: fver }) : null;
  fv?.querySelector('select').addEventListener('change', (e) => ir({ ver: e.target.value }));
  const fz = { fp: msProv, fm: msMun }; const ft = msTipo;
  const z = selectorZona(provincias, div.municipios, { provincia: fprov, municipio: fmun });
  const b = h('button', { class: 'btn', type: 'submit' }, 'Registrar establecimiento');
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Nuevo establecimiento'),
    h('div', { class: 'form-fila' }, campo('tipo', 'Tipo', { options: tipos.map(([value, label]) => ({ value, label })) }), campo('nombre', 'Nombre'), z.fp, z.fm, campo('sector', 'Sector o distrito municipal', {}, '(opcional)'), campo('direccion', 'Dirección', {}, '(opcional)'), campo('telefono', 'Teléfono', { inputmode: 'tel' }, '(opcional)')),
    h('p', { class: 'hint' }, GESTION_T() ? 'Queda validado de inmediato.' : 'Queda pendiente hasta que tu supervisor lo valide.'), h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/territorio/establecimientos', { tipo: f.tipo.value, nombre: f.nombre.value, provincia: z.sp.value, municipio: z.sm.value, sector: f.sector.value, direccion: f.direccion.value, telefono: f.telefono.value }))) irA('establecimientos', {}); });
  const validar = async (x) => { try { await api('POST', `/api/territorio/establecimientos/${x.id}/validar`); router(); } catch (e) { alert(e.message); } };
  // "No es un centro de salud": por fila o varios marcados a la vez. Se puede restaurar.
  const marcados = new Set();
  const bDesc = h('button', { class: 'btn-sec', type: 'button', disabled: true }, 'Marcar como no es centro de salud');
  // Marcar todos: los de la lista con los filtros actuales (todas las páginas).
  const marcaTodosE = h('input', { type: 'checkbox', 'aria-label': 'Marcar todos los de la lista' });
  const contar = () => {
    bDesc.disabled = !marcados.size; bDesc.textContent = marcados.size ? `Marcar ${fmtN.format(marcados.size)} como no es centro de salud` : 'Marcar como no es centro de salud';
    marcaTodosE.checked = marcados.size > 0 && marcados.size === items.length; marcaTodosE.indeterminate = marcados.size > 0 && marcados.size < items.length;
  };
  marcaTodosE.addEventListener('change', () => { if (marcaTodosE.checked) items.forEach((x) => marcados.add(x.id)); else marcados.clear(); document.querySelectorAll('input[data-marca]').forEach((c) => { c.checked = marcados.has(c.dataset.marca); }); contar(); });
  const descartar = async (ids) => {
    if (!(await confirmar('No es un centro de salud', `${fmtN.format(ids.length)} registro(s) saldrán de las zonas, los cronogramas y las propuestas. El registro automático no los volverá a traer. Puedes restaurarlos en "No son centros de salud".`, { okTexto: 'Marcar' }))) return;
    try { await api('POST', '/api/territorio/establecimientos/descartar', { ids }); router(); } catch (e) { alert(e.message); }
  };
  bDesc.addEventListener('click', () => descartar([...marcados]));
  const restaurar = async (x) => { try { await api('POST', `/api/territorio/establecimientos/${x.id}/restaurar`); router(); } catch (e) { alert(e.message); } };
  const columnas = [
    ...(GESTION_T() && fver !== 'descartados' ? [{ t: marcaTodosE, etiqueta: 'Marcar', v: (x) => h('input', { type: 'checkbox', class: 'marca', 'data-marca': x.id, 'aria-label': `Marcar ${x.nombre}`, checked: marcados.has(x.id), onchange: (e) => { e.target.checked ? marcados.add(x.id) : marcados.delete(x.id); contar(); } }) }] : []),
    { t: 'Nombre', v: (x) => conFoto(x, [x.nombre, x.revisar && GESTION_T() ? h('span', { class: 'chip pendiente', style: 'margin-left:.5rem' }, 'Revisar') : null, x.direccion ? h('small', { style: 'display:block;color:var(--texto-2)' }, x.direccion) : null]) },
    // Tipo y zona ya se filtran arriba (provincias, municipios y tipos): sin filtros repetidos en la tabla.
    { t: 'Tipo', v: (x) => div.tipos[x.tipo], filtro: false }, { t: 'Zona', v: (x) => `${x.sector ? `${x.sector}, ` : ''}${x.municipio}, ${x.provincia}`, filtro: false },
    { t: 'Estado', v: (x) => (x.estado === 'inactivo' ? [h('span', { class: 'chip anulado' }, 'No es centro de salud'), x.descarteMotivo ? h('small', { style: 'display:block;color:var(--texto-2)' }, x.descarteMotivo) : null] : chip(x.estado)) },
    { t: '', v: (x) => !GESTION_T() ? '' : x.estado === 'inactivo' ? h('button', { class: 'btn-sec btn-peq', onclick: () => restaurar(x) }, 'Restaurar')
      : [x.tipo !== 'farmacia' ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => verMedicosCentro(x.id, x.nombre) }, 'Médicos') : null, x.estado === 'pendiente' ? h('button', { class: 'btn-sec btn-peq', onclick: () => validar(x) }, 'Validar') : null, h('button', { class: 'btn-enlace', onclick: () => descartar([x.id]) }, 'No es centro de salud')] },
  ];
  const vacioTxt = fver === 'revisar' ? ['No hay posibles errores con estos filtros', 'Todos los nombres parecen de centros de salud.'] : fver === 'descartados' ? ['Nada descartado', 'Aquí aparecen los registros que marques como "no es centro de salud".'] : ['No hay establecimientos con estos filtros', 'Regístralos en "Nuevo"; tu supervisor también puede importarlos desde Excel.'];
  const bloques = [S('nuevo', 'Nuevo', f), S('lista', `Registrados (${fmtN.format(items.length)})`, h('div', { class: 'est-filtros' }, fz.fp, fz.fm, ft, fv), botonFotos('establecimiento'),
    fver === 'revisar' ? h('div', { class: 'aviso' }, 'Nombres que parecen una dirección, un negocio ajeno (spa, hotel, colmado…) o que no dicen ser de salud. Revisa y marca los que no son centros de salud; los que sí lo son, déjalos.') : null,
    GESTION_T() && fver !== 'descartados' ? h('div', { class: 'acciones', style: 'margin:0 0 .75rem' }, bDesc) : null,
    tabla(columnas, items, vacioTxt, { exportar: { nombre: 'establecimientos-fersuaz', titulo: 'Establecimientos de salud' } }))];
  if (GESTION_T()) bloques.push(S('importar', 'Importar Excel', importador('establecimientos', 'Importar clínicas, hospitales, UNAP y centros', 'Tipo, nombre, provincia y municipio son obligatorios. Los que ya existen en el mismo municipio no se duplican.', router)),
    S('google', 'Buscar en Google', await buscadorGoogle(tipos, null)), ES_GER() ? S('auto', 'Registro automático', await registroAutomatico([['salud', 'Hospitales, clínicas, UNAP y centros de primer nivel (todo junto)'], ...tipos])) : null);
  return vistaS('establecimientos', ['lista', 'nuevo', 'importar', 'google', 'auto'], 'Establecimientos', 'Clínicas, hospitales, UNAP y centros de primer nivel por municipio. Se usan como paradas exactas de las jornadas.', ...bloques);
};

/** Precio de referencia por noche (por provincia y general), para las noches fuera sin hotel verificado. */
async function formReferenciaHotel(div) {
  const { item: ref } = await api('GET', '/api/viaticos/hotel-referencia');
  const general = campo('global', 'Precio general por noche (RD$)', { type: 'number', min: 1, step: 0.01, inputmode: 'decimal', value: ref.global ?? '' }, '(se usa donde la provincia no tiene precio)');
  const filas = h('div', { class: 'ref-provincias' }, div.provincias.map((p) => h('label', {}, h('span', {}, p), h('input', { type: 'number', min: 1, step: 0.01, inputmode: 'decimal', name: `prov-${p}`, dataset: { prov: p }, value: ref.porProvincia?.[p] ?? '', placeholder: ref.global ? `General: ${fmtN.format(ref.global)}` : 'Sin precio', 'aria-label': `Precio por noche en ${p}` }))));
  const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar precios de referencia');
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Precio de referencia por noche'),
    h('p', { class: 'hint' }, 'Cuando un día del cronograma está marcado "duerme fuera", la noche entra al presupuesto así: primero el hotel verificado más económico del municipio o la provincia; si no hay, el precio de referencia de la provincia; si tampoco, el general. Cuando el representante crea su jornada, usa el hotel real.'),
    general, h('p', { class: 'error', dataset: { for: 'global' } }), filas, h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const porProvincia = Object.fromEntries([...filas.querySelectorAll('input')].filter((x) => x.value !== '').map((x) => [x.dataset.prov, x.value]));
    if (await enviar(f, b, () => api('POST', '/api/viaticos/hotel-referencia', { global: f.global.value, porProvincia }))) router();
  });
  return f;
}

V.hoteles = async () => {
  const [div, { items: reqs }] = await Promise.all([division(), api('GET', '/api/hoteles/requisitos')]);
  const fprov = param('provincia') || ''; const fmun = param('municipio') || '';
  const qs = new URLSearchParams(Object.entries({ provincia: fprov, municipio: fmun }).filter(([, v]) => v));
  const [{ items }, rec] = await Promise.all([api('GET', `/api/hoteles?${qs}`), fprov ? api('GET', `/api/hoteles/recomendado?${qs}`).then((x) => x.item) : null]);
  const fz = selectorZona(div.provincias, div.municipios, { provincia: fprov, municipio: fmun, prefijo: 'f' });
  fz.sp.options[0].textContent = 'Todas las provincias'; if (fz.sp.value) fz.sm.options[0].textContent = 'Todos los municipios';
  const aplicar = () => irA('hoteles', Object.fromEntries(Object.entries({ provincia: fz.sp.value, municipio: fz.sm.value }).filter(([, v]) => v)));
  fz.sp.addEventListener('change', aplicar); fz.sm.addEventListener('change', aplicar);
  const editar = async (x) => {
    const d = $('#dialogo'); $('#dialogo-titulo').textContent = x.nombre;
    const precio = h('input', { id: 'h-precio', type: 'number', min: 1, step: 0.01, inputmode: 'decimal', value: x.precioNoche ?? '' });
    const cajas = reqs.map((r) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `req-${r.value}`, checked: x.requisitos?.[r.value] === true }), h('span', {}, r.label)));
    const notas = h('textarea', { id: 'h-notas', rows: 2 }, x.notas ?? '');
    const inactivo = h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'h-inactivo', checked: x.estado === 'inactivo' }), h('span', {}, 'No usar este hotel'));
    const des = camposDesayuno(x); const fis = camposFiscal(x, precio);
    const zh = selectorZona(div.provincias, div.municipios, { provincia: x.provincia, municipio: x.municipio, prefijo: 'hz' });
    const dato = (id, label, props) => h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, ...props }));
    $('#dialogo-cuerpo').replaceChildren(dato('h-nombre', 'Nombre', { value: x.nombre, maxlength: 160, autocomplete: 'off' }),
      h('div', { class: 'form-fila' }, dato('h-tel', 'Teléfono', { value: x.telefono ?? '', inputmode: 'tel', autocomplete: 'off', placeholder: '809-000-0000' }), dato('h-dir', 'Dirección', { value: x.direccion ?? '', maxlength: 200, autocomplete: 'off' })),
      h('div', { class: 'form-fila' }, zh.fp, zh.fm),h('p', { class: 'hint' }, 'Confirma el precio y marca solo lo que hayas verificado por llamada o visita.'),
      h('label', { for: 'h-precio', class: 'hint' }, 'Precio por noche RD$'), precio, fis.nodo, des.nodo, h('div', { class: 'dialogo-checks' }, cajas), h('label', { for: 'h-notas', class: 'hint' }, 'Notas'), notas, inactivo);
    $('#dialogo-ok').textContent = 'Guardar'; d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return;
    const requisitos = Object.fromEntries(reqs.map((r) => [r.value, d.querySelector(`input[name="req-${r.value}"]`).checked]));
    try { await api('POST', `/api/hoteles/${x.id}`, { precioNoche: precio.value || null, requisitos, notas: notas.value, nombre: d.querySelector('#h-nombre').value, telefono: d.querySelector('#h-tel').value, direccion: d.querySelector('#h-dir').value, ...des.leer(), ...fis.leer(), ...(zh.sm.value && (zh.sp.value !== x.provincia || zh.sm.value !== x.municipio) ? { provincia: zh.sp.value, municipio: zh.sm.value } : {}), estado: d.querySelector('input[name=h-inactivo]').checked ? 'inactivo' : 'activo' }); } catch (e) { alert(e.message); }
    router();
  };
  const bloques = [];
  if (rec) bloques.push(h('div', { class: 'tarjeta recomendado' }, h('h2', {}, 'Recomendado'), h('p', {}, h('strong', {}, rec.hotel.nombre), ` en ${rec.hotel.municipio}: ${RD(rec.hotel.precioNoche)} por noche. Es el más económico ${rec.alcance === 'municipio' ? 'del municipio' : 'de la provincia'} que cumple todos los requisitos.`)));
  else if (fprov) bloques.push(h('div', { class: 'aviso' }, `Aún no hay un hotel verificado en ${fmun || fprov} que cumpla todos los requisitos.`));
  bloques.push(S('lista', `Hoteles (${fmtN.format(items.length)})`, h('div', { class: 'form-fila' }, fz.fp, fz.fm), botonFotos('hotel'),
    tabla([
      { t: 'Hotel', v: (x) => conFoto(x, [x.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, [x.direccion, x.telefono].filter(Boolean).join('. '))]) },
      { t: 'Zona', v: (x) => `${x.municipio}, ${x.provincia}` },
      { t: 'Calificación', num: true, v: (x) => x.calificacion != null ? `${fmtN.format(x.calificacion)} de 5` : '' },
      { t: 'Por noche', num: true, v: (x) => [x.precioNoche ? RD(x.precioFinal ?? x.precioNoche) : 'Sin confirmar', x.itbis ? h('small', { style: 'display:block;color:var(--texto-2)' }, `${RD(x.precioNoche)} + ITBIS`) : x.comprobanteFiscal ? h('small', { style: 'display:block;color:var(--texto-2)' }, 'Con comprobante, ITBIS incluido') : null, x.desayunoIncluido ? h('small', { style: 'display:block;color:var(--celeste-texto)' }, x.valorDesayuno ? `Con desayuno (${RD(x.valorDesayuno)})` : 'Con desayuno') : null] },
      { t: 'Requisitos', v: (x) => x.estado === 'inactivo' ? h('span', { class: 'chip anulado' }, 'No usar') : x.cumple ? h('span', { class: 'chip validado' }, 'Cumple todo') : h('span', { class: 'chip pendiente', title: x.faltan.map((k) => reqs.find((r) => r.value === k)?.label).join(', ') }, `Faltan ${x.faltan.length}`) },
      { t: '', v: (x) => ES_GER() ? h('button', { class: 'btn-sec btn-peq', onclick: () => editar(x) }, x.precioNoche ? 'Editar' : 'Confirmar') : '' },
    ], items, ['No hay hoteles con estos filtros', ES_GER() ? 'Tráelos de Google Maps en "Registro automático".' : 'La administración los registra y verifica.'], { exportar: { nombre: 'hoteles-fersuaz', titulo: 'Hoteles' } })));
  if (ES_GER()) bloques.push(S('referencia', 'Precio de referencia', await formReferenciaHotel(div)), S('google', 'Buscar en Google', await buscadorGoogle([['hotel', 'Hoteles']], null)), S('auto', 'Registro automático', await registroAutomatico([['hotel', 'Hoteles']])));
  return vistaS('hoteles', ['lista', 'referencia', 'google', 'auto'], 'Hoteles', 'Para el hospedaje de los representantes. Google Maps trae los hoteles; la administración confirma precio y requisitos: servicios básicos, aire, agua, cama cómoda, higiene, parqueo y seguridad. Se recomienda el más económico que cumple todo.', ...bloques);
};

// ---------------------------------------------------------------- vehículo del representante (EPA o a mano) o transporte público
const TIPOS_VEH = [['carro', 'Carro'], ['jeepeta', 'Jeepeta'], ['camioneta', 'Camioneta'], ['motocicleta', 'Motocicleta']];
const TARIFAS_PUB = [['transporteDentro', 'Transporte dentro de su zona'], ['comidaDentro', 'Comida dentro de su zona'], ['transporteFuera', 'Transporte fuera de su zona'], ['comidaFuera', 'Comida fuera de su zona']];
const POSICIONES = ['Visitador', 'PVC', 'Vendedor', 'Promotora'];
/** Monto que le tocaría a una posición según la configuración (por posición o global). */
const montoBase = (g, pos, k) => (g?.modo === 'global' || !pos ? g?.global?.[k] : g?.porPosicion?.[pos]?.[k]) ?? null;
/**
 * Campos del vehículo. Con vehículo: año, marca, modelo y versión desde FuelEconomy.gov (EPA) completan el
 * rendimiento en km por galón; si no aparece (p. ej., motocicleta o modelo que no se vende en EE. UU.), se escribe a mano.
 * Sin vehículo: transporte público, con montos propios opcionales (vacío = monto global).
 */
function formularioVehiculo(pf, combs, globales, posicion) {
  const v = pf?.vehiculo ?? {};
  let tiene = v.propiedad ? v.propiedad !== 'ninguno' : true;
  let epaId = v.epaId ?? null; let fuente = v.rendimientoFuente ?? (v.epaId ? 'epa' : 'manual');
  const radio = (valor, texto, detalle) => h('label', { class: 'opcion-tarjeta' }, h('input', { type: 'radio', name: 'tieneVehiculo', value: valor, checked: (valor === 'si') === tiene }), h('span', {}, h('strong', {}, texto), h('small', {}, detalle)));
  const eleccion = h('div', { class: 'opciones-tarjeta', role: 'radiogroup', 'aria-label': '¿Tiene vehículo?' },
    radio('si', 'Tiene vehículo', 'Se calcula el combustible por los km del cronograma.'), radio('no', 'No tiene vehículo', 'Transporte público: transporte y comida por día, dentro o fuera de su zona.'));

  // --- con vehículo
  const fProp = campo('vehiculo.propiedad', 'Propiedad', { options: [{ value: 'asignado', label: 'Asignado por FERSUAZ' }, { value: 'propio', label: 'Propio' }], value: v.propiedad && v.propiedad !== 'ninguno' ? v.propiedad : 'asignado' });
  const fTipo = campo('vehiculo.tipo', 'Tipo de vehículo', { options: TIPOS_VEH.map(([value, label]) => ({ value, label })), value: v.tipo ?? 'carro' });
  const sAnio = h('select', { id: 'epa-anio' }, h('option', { value: '' }, 'Año'));
  const sMarca = h('select', { id: 'epa-marca', disabled: true }, h('option', { value: '' }, 'Marca'));
  const sModelo = h('select', { id: 'epa-modelo', disabled: true }, h('option', { value: '' }, 'Modelo'));
  const VACIA_VER = 'Elige motor y caja de cambios';
  const sVersion = h('select', { id: 'epa-version', disabled: true }, h('option', { value: '' }, VACIA_VER));
  const lab = (id, t) => h('label', { for: id }, t);
  const epaNota = h('p', { class: 'hint', 'aria-live': 'polite' });
  const manualCaja = h('input', { type: 'checkbox', id: 'veh-manual', checked: Boolean(v.marca) && !v.epaId });
  const fMarca = campo('vehiculo.marca', 'Marca', { value: v.marca ?? '' }); const fModelo = campo('vehiculo.modelo', 'Modelo', { value: v.modelo ?? '' });
  const fAnio = campo('vehiculo.anio', 'Año', { type: 'number', min: 1980, max: Number(hoy().slice(0, 4)) + 1, value: v.anio ?? '', inputmode: 'numeric' });
  const manualRef = h('div'); const agHueco = h('div');
  const manual = h('div', { hidden: !manualCaja.checked }, h('div', { class: 'form-fila' }, fMarca, fModelo, fAnio), manualRef);
  const fComb = campo('vehiculo.combustible', 'Combustible', { options: combs, value: v.combustible });
  const fRend = campo('vehiculo.rendimiento', 'Kilómetros por galón', { type: 'number', min: 1, step: 0.1, value: v.rendimiento ?? '', inputmode: 'decimal' });
  const fPlaca = campo('vehiculo.placa', 'Placa', { value: v.placa ?? '' }, '(opcional)');
  fRend.querySelector('input').addEventListener('input', () => { fuente = 'manual'; epaNota.textContent = 'Rendimiento escrito a mano.'; });
  // Referencia automática de km por galón para lo escrito a mano (marca, modelo y año)
  const refCaja = h('div', { class: 'referencia', 'aria-live': 'polite' });
  const bRef = h('button', { type: 'button', class: 'btn-sec' }, 'Buscar referencia de km por galón');
  bRef.addEventListener('click', () => buscarReferencia({ marca: fMarca.querySelector('input').value, modelo: fModelo.querySelector('input').value, anio: fAnio.querySelector('input').value }, bRef, refCaja,
    (km, texto) => { fRend.querySelector('input').value = km; fuente = 'manual'; epaNota.textContent = `Rendimiento tomado de la referencia: ${texto}. Ajústalo si conoces el real.`; }));
  manualRef.append(h('div', { class: 'acciones', style: 'margin-top:0' }, bRef), refCaja);
  const epa = h('div', { class: 'epa', hidden: manualCaja.checked },
    h('p', { class: 'hint' }, 'Elige año, marca, modelo y versión: el sistema completa los kilómetros por galón con el dato oficial de FuelEconomy.gov (EPA). Puedes ajustarlo al rendimiento real.'),
    h('div', { class: 'epa-fila' }, h('div', { class: 'field' }, lab('epa-anio', 'Año'), sAnio), h('div', { class: 'field' }, lab('epa-marca', 'Marca'), sMarca), h('div', { class: 'field' }, lab('epa-modelo', 'Modelo'), sModelo), h('div', { class: 'field epa-version' }, lab('epa-version', 'Versión'), sVersion)),
    h('p', { class: 'hint epa-ayuda' }, '¿Qué es la versión? Es el motor y la caja de cambios de ese modelo (por ejemplo, "Automática de 6 velocidades, 4 cilindros, motor de 2.4 L"). Lo dice la matrícula o el manual. Si no lo sabes, elige la más común: la diferencia en km por galón suele ser pequeña.'),
    agHueco);
  const llenar = (sel, items, vacio) => { sel.replaceChildren(h('option', { value: '' }, vacio), ...items.map((x) => (typeof x === 'string' ? h('option', { value: x }, x) : h('option', { value: x.id }, x.texto)))); sel.disabled = !items.length; };
  const fallo = (e) => { epaNota.textContent = `${e.message} Marca "No está en la lista" para escribirlo a mano.`; };
  let cargado = false;
  async function cargarAnios() {
    if (cargado) return; cargado = true;
    try { llenar(sAnio, (await api('GET', '/api/vehiculos/anios')).items, 'Año'); if (v.anio && !manualCaja.checked) sAnio.value = String(v.anio); } catch (e) { fallo(e); }
  }
  sAnio.addEventListener('change', async () => { llenar(sMarca, [], 'Marca'); llenar(sModelo, [], 'Modelo'); llenar(sVersion, [], VACIA_VER); if (!sAnio.value) return; try { llenar(sMarca, (await api('GET', `/api/vehiculos/marcas?anio=${sAnio.value}`)).items, 'Marca'); } catch (e) { fallo(e); } });
  let agregadosModelo = [];
  async function cargarModelos(elegir) {
    llenar(sModelo, [], 'Modelo'); llenar(sVersion, [], VACIA_VER); agregarCaja.hidden = true; if (!sMarca.value) return;
    try {
      const r = await api('GET', `/api/vehiculos/modelos?anio=${sAnio.value}&marca=${encodeURIComponent(sMarca.value)}`);
      agregadosModelo = r.agregados ?? [];
      llenar(sModelo, r.items, 'Modelo');
      for (const a of agregadosModelo) sModelo.append(h('option', { value: `agregado:${a.id}` }, `${a.modelo}${a.version ? ` ${a.version}` : ''} (agregado)`));
      sModelo.append(h('option', { value: '__agregar' }, '+ Agregar un modelo que no aparece'));
      sModelo.disabled = false;
      if (elegir) { sModelo.value = elegir; sModelo.dispatchEvent(new Event('change')); }
    } catch (e) { fallo(e); }
  }
  sMarca.addEventListener('change', () => cargarModelos());
  // Formulario para agregar un modelo (queda guardado para todos)
  const agModelo = campo('ag-modelo', 'Modelo', { autocomplete: 'off', placeholder: 'Ejemplo: K5' });
  const agVersion = campo('ag-version', 'Motor (opcional)', { autocomplete: 'off', placeholder: 'Ejemplo: 2.0 L automática' });
  const agKm = campo('ag-km', 'Kilómetros por galón', { type: 'number', min: 1, step: 0.1, inputmode: 'decimal' });
  const agRef = h('div', { class: 'referencia', 'aria-live': 'polite' });
  const bAgRef = h('button', { type: 'button', class: 'btn-sec' }, 'Buscar referencia');
  const bAg = h('button', { type: 'button', class: 'btn' }, 'Guardar modelo');
  const agAviso = h('p', { class: 'aviso-ag', role: 'alert', hidden: true });
  bAgRef.addEventListener('click', () => buscarReferencia({ marca: sMarca.value, modelo: agModelo.querySelector('input').value, anio: sAnio.value }, bAgRef, agRef, (km) => { agKm.querySelector('input').value = km; }));
  bAg.addEventListener('click', async () => {
    bAg.disabled = true; agAviso.hidden = true;
    try {
      const { item } = await api('POST', '/api/vehiculos/agregados', { anio: sAnio.value, marca: sMarca.value, modelo: agModelo.querySelector('input').value, version: agVersion.querySelector('input').value, kmPorGalon: agKm.querySelector('input').value, combustible: fComb.querySelector('select').value });
      agModelo.querySelector('input').value = ''; agVersion.querySelector('input').value = ''; agKm.querySelector('input').value = ''; agRef.replaceChildren();
      await cargarModelos(`agregado:${item.id}`);
    } catch (e) { agAviso.hidden = false; agAviso.textContent = e.fields ? Object.values(e.fields).join(' ') : e.message; }
    bAg.disabled = false;
  });
  const agregarCaja = h('div', { class: 'agregar-modelo', hidden: true },
    h('h4', {}, 'Agregar un modelo que no aparece'),
    h('p', { class: 'hint' }, 'Queda guardado para este año y marca, y lo verán todos al registrar otro vehículo igual.'),
    h('div', { class: 'form-fila' }, agModelo, agVersion, agKm), h('div', { class: 'acciones' }, bAgRef, bAg), agRef, agAviso);
  agHueco.append(agregarCaja);
  sModelo.addEventListener('change', async () => {
    llenar(sVersion, [], VACIA_VER); agregarCaja.hidden = sModelo.value !== '__agregar'; if (!sModelo.value) return;
    if (sModelo.value === '__agregar') { sVersion.disabled = true; agModelo.querySelector('input').focus(); return; }
    if (sModelo.value.startsWith('agregado:')) {
      const a = agregadosModelo.find((x) => `agregado:${x.id}` === sModelo.value); if (!a) return;
      sVersion.disabled = true; epaId = null; fuente = 'manual';
      fRend.querySelector('input').value = a.kmPorGalon;
      if (a.combustible && combs.some((c) => c.value === a.combustible)) fComb.querySelector('select').value = a.combustible;
      fMarca.querySelector('input').value = a.marca; fModelo.querySelector('input').value = a.modelo; fAnio.querySelector('input').value = a.anio;
      epaNota.textContent = `${a.marca} ${a.modelo} ${a.anio}: ${fmtN.format(a.kmPorGalon)} km por galón (modelo agregado por la gestión). Puedes ajustarlo.`;
      return;
    }
    try { const vs = (await api('GET', `/api/vehiculos/versiones?anio=${sAnio.value}&marca=${encodeURIComponent(sMarca.value)}&modelo=${encodeURIComponent(sModelo.value)}`)).items; llenar(sVersion, vs, VACIA_VER); if (vs.length === 1) { sVersion.value = vs[0].id; sVersion.dispatchEvent(new Event('change')); } } catch (e) { fallo(e); }
  });
  sVersion.addEventListener('change', async () => {
    if (!sVersion.value) return;
    try {
      const f = (await api('GET', `/api/vehiculos/ficha/${sVersion.value}`)).item;
      fRend.querySelector('input').value = f.kmPorGalon; epaId = f.id; fuente = 'epa';
      if (f.combustible && combs.some((c) => c.value === f.combustible)) fComb.querySelector('select').value = f.hibrido ? 'hibrido' : f.combustible;
      fMarca.querySelector('input').value = f.marca; fModelo.querySelector('input').value = f.modelo; fAnio.querySelector('input').value = f.anio;
      epaNota.textContent = `${f.marca} ${f.modelo} ${f.anio} (${f.motor}): ${fmtN.format(f.mpgCombinado)} millas por galón combinado según la EPA = ${fmtN.format(f.kmPorGalon)} km por galón.${f.kmPorGalonCiudad ? ` En ciudad: ${fmtN.format(f.kmPorGalonCiudad)} km por galón.` : ''}`;
    } catch (e) { fallo(e); }
  });
  manualCaja.addEventListener('change', () => { manual.hidden = !manualCaja.checked; epa.hidden = manualCaja.checked; if (manualCaja.checked) { epaId = null; fuente = 'manual'; } else cargarAnios(); });
  if (v.epaId) epaNota.textContent = `Rendimiento de FuelEconomy.gov (EPA): ${[v.marca, v.modelo, v.anio].filter(Boolean).join(' ')}, ${fmtN.format(v.rendimiento)} km por galón.`;
  const conVehiculo = h('div', { class: 'grupo-vehiculo' }, h('div', { class: 'form-fila' }, fProp, fTipo), epa,
    h('label', { class: 'check' }, manualCaja, h('span', {}, 'No está en la lista (motocicleta o modelo que no se vende en EE. UU.): escribirlo a mano')), manual, epaNota,
    h('div', { class: 'form-fila' }, fComb, fRend, fPlaca));

  // --- sin vehículo: transporte público
  const pub = pf?.publico ?? {};
  const sinVehiculo = h('div', { class: 'grupo-vehiculo' }, h('p', { class: 'hint' }, `Montos por día. Déjalos vacíos para usar los de ${globales?.modo === 'global' ? 'todas las posiciones' : posicion ? `la posición ${posicion}` : 'su posición'}; escribe uno solo si este representante tiene un monto distinto. "Dentro" es su zona de trabajo; "fuera", cualquier lugar fuera de ella.`),
    h('div', { class: 'form-fila' }, ...TARIFAS_PUB.map(([k, l]) => { const b = montoBase(globales, posicion, k); return campo(`publico.${k}`, `${l} (por día)`, { type: 'number', min: 0, step: 0.01, value: pub[k] ?? '', inputmode: 'decimal', placeholder: b != null ? `Según posición: ${RD(b)}` : (globales?.modo === 'global' || posicion ? 'Sin monto configurado' : 'Según su posición') }); })));
  const pintar = () => { conVehiculo.hidden = !tiene; sinVehiculo.hidden = tiene; if (tiene && !manualCaja.checked) cargarAnios(); };
  eleccion.addEventListener('change', (e) => { tiene = e.target.value === 'si'; pintar(); });
  pintar();
  return {
    el: h('div', {}, eleccion, conVehiculo, sinVehiculo),
    valores(f) {
      const g = (k) => f.elements[k]?.value ?? '';
      if (!tiene) return { vehiculo: { propiedad: 'ninguno' }, publico: Object.fromEntries(TARIFAS_PUB.map(([k]) => [k, g(`publico.${k}`) || null])) };
      return { vehiculo: { propiedad: g('vehiculo.propiedad'), tipo: g('vehiculo.tipo'), combustible: g('vehiculo.combustible'), rendimiento: g('vehiculo.rendimiento'),
        marca: g('vehiculo.marca'), modelo: g('vehiculo.modelo'), anio: g('vehiculo.anio'), placa: g('vehiculo.placa'), epaId, rendimientoFuente: fuente } };
    },
    tiene: () => tiene,
  };
}

/** Selector de provincia y municipio oficiales (residencia). */
function residenciaCampos(div, valor) {
  const z = selectorZona(div.provincias, div.municipios, { provincia: valor?.provincia ?? '', municipio: valor?.municipio ?? '', prefijo: 'res' });
  z.fp.querySelector('label').textContent = 'Provincia donde vive'; z.fm.querySelector('label').textContent = 'Municipio donde vive';
  z.sp.name = 'residencia.provincia'; z.sm.name = 'residencia.municipio';
  const err = (f, k) => { let e = f.querySelector('.error'); if (!e) { e = h('p', { class: 'error' }); f.append(e); } e.dataset.for = k; };
  err(z.fp, 'residencia.provincia'); err(z.fm, 'residencia.municipio');
  return z;
}

/**
 * Busca una referencia oficial de km por galón (EPA, año más cercano) o un modelo ya agregado.
 * Nunca inventa cifras: si no hay dato, lo dice. usar(km, texto) aplica el valor elegido.
 */
async function buscarReferencia({ marca, modelo, anio }, boton, caja, usar) {
  if (!marca?.trim() || !modelo?.trim() || !/^\d{4}$/.test(String(anio).trim())) { caja.replaceChildren(h('p', { class: 'hint' }, 'Escribe la marca, el modelo y el año para buscar la referencia.')); return; }
  const texto0 = boton.textContent; boton.disabled = true; boton.textContent = 'Buscando…';
  caja.replaceChildren(h('p', { class: 'hint' }, 'Buscando el dato oficial del mismo modelo en años cercanos. Puede tardar unos segundos.'));
  try {
    const r = await api('GET', `/api/vehiculos/referencia?marca=${encodeURIComponent(marca.trim())}&modelo=${encodeURIComponent(modelo.trim())}&anio=${encodeURIComponent(String(anio).trim())}`);
    const usarBtn = (km, txt) => h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => usar(km, txt) }, `Usar ${fmtN.format(km)}`);
    const partes = [];
    if (r.agregado) {
      const txt = `${r.agregado.marca} ${r.agregado.modelo} ${r.agregado.anio}, agregado por la gestión`;
      partes.push(h('div', { class: 'ref-fila' }, h('span', {}, `${txt}: `, h('strong', {}, `${fmtN.format(r.agregado.kmPorGalon)} km por galón`)), usarBtn(r.agregado.kmPorGalon, txt)));
    }
    if (r.epa) {
      partes.push(h('p', { class: 'ref-titulo' }, `${r.epa.marca} ${r.epa.modelo} ${r.epa.anio}, dato oficial de FuelEconomy.gov${r.epa.mismoAnio ? '' : ` (el año más cercano con datos; tú buscaste ${anio})`}:`));
      for (const v of r.epa.versiones) {
        const txt = `${r.epa.marca} ${r.epa.modelo} ${r.epa.anio}, ${v.version}`;
        partes.push(h('div', { class: 'ref-fila' }, h('span', {}, `${v.version}: `, h('strong', {}, `${fmtN.format(v.kmPorGalon)} km por galón`)), usarBtn(v.kmPorGalon, txt)));
      }
    }
    if (!partes.length) partes.push(h('p', { class: 'hint' }, r.epaError ? `No pudimos consultar FuelEconomy.gov ahora (${r.epaError}). Escribe el rendimiento que conozcas.` : `No encontramos datos oficiales de ${marca} ${modelo} cerca de ${anio}. Escribe el rendimiento que conozcas (por ejemplo, el que marca el tablero o el manual).`));
    else partes.push(h('p', { class: 'hint' }, 'Es una referencia: el rendimiento real cambia con el estado del vehículo y las vías. Con GLP suele rendir menos que con gasolina; ajústalo si conoces el real.'));
    caja.replaceChildren(h('div', { class: 'ref-caja' }, ...partes));
  } catch (e) { caja.replaceChildren(h('p', { class: 'hint' }, e.message)); }
  boton.disabled = false; boton.textContent = texto0;
}

/** Cómo quedó el correo de bienvenida (usuario, pasos y enlace). */
function estadoCorreo(e) {
  const t = { enviado: 'Le enviamos un correo con su usuario, los pasos y el enlace para entrar.', sin_correo: 'No tiene correo registrado: entrégale los datos en persona. Puedes agregarle un correo con "Editar datos".',
    no_configurado: 'El envío de correos aún no está activado en la plataforma; entrégale los datos en persona.', error: 'No se pudo enviar el correo ahora; entrégale los datos en persona.' }[e];
  return t ? h('p', { class: `estado-correo ${e === 'enviado' ? 'ok' : ''}` }, t) : '';
}
/** Muestra el usuario y la contraseña para entregar al representante (la temporal solo se ve una vez). */
function mostrarCredenciales(titulo, x, alCerrar) {
  $('#dialogo-titulo').textContent = titulo;
  $('#dialogo-cuerpo').replaceChildren(h('dl', { class: 'credenciales-lista' }, h('dt', {}, 'Usuario'), h('dd', {}, x.usuario),
    h('dt', {}, x.claveInicialGlobal ? 'Contraseña' : 'Contraseña temporal'), h('dd', {}, x.claveInicialGlobal ? 'La contraseña inicial global de FERSUAZ' : x.claveTemporal)),
    estadoCorreo(x.correoBienvenida),
    h('p', { class: 'hint' }, x.claveInicialGlobal ? 'Al entrar por primera vez deberá cambiarla por una propia.' : 'No se volverá a mostrar. Entrégala por un medio seguro; al entrar deberá cambiarla.'));
  $('#dialogo-ok').textContent = 'Listo';
  if (alCerrar) $('#dialogo').addEventListener('close', alCerrar, { once: true });
  $('#dialogo').showModal();
}
/** Provincias (y municipios opcionales) de una zona, como casillas. */
function filasZona(div, item) {
  const marcadas = new Set(item?.provincias ?? []);
  const resumenMun = (n) => (n ? `Solo ${n} municipio(s)` : 'Toda la provincia (elegir municipios)');
  return div.provincias.map((p) => {
    const elegidos = new Set(item?.municipios?.[p] ?? []);
    const muns = h('details', { class: 'prov-muns', hidden: !marcadas.has(p), open: elegidos.size > 0 },
      h('summary', {}, resumenMun(elegidos.size)),
      h('div', { class: 'prov-muns-lista' }, div.municipios[p].map((m) => h('label', {}, h('input', { type: 'checkbox', name: `mun:${p}`, value: m, checked: elegidos.has(m) }), h('span', {}, m)))));
    muns.addEventListener('change', () => { muns.querySelector('summary').textContent = resumenMun(muns.querySelectorAll('input:checked').length); });
    const caja = h('input', { type: 'checkbox', name: 'prov', value: p, checked: marcadas.has(p), onchange: (e) => { muns.hidden = !e.target.checked; if (e.target.checked && muns.dataset.parcial) muns.open = true; } });
    return h('div', { class: 'prov-item', dataset: { prov: p } }, h('label', {}, caja, h('span', {}, p)), h('small', { class: 'ocupada', hidden: true }), muns);
  });
}
const zonaDeForm = (f) => {
  const provincias = [...f.querySelectorAll('[name=prov]:checked')].map((x) => x.value);
  const municipios = Object.fromEntries(provincias.map((p) => [p, [...f.querySelectorAll(`[name="mun:${p}"]:checked`)].map((x) => x.value)]).filter(([, ms]) => ms.length));
  return { provincias, municipios };
};
/**
 * Marca el territorio que ya cubre otro representante de la misma posición (no se puede repetir).
 * Con otra posición sí se puede compartir, por eso se vuelve a pintar al cambiar la posición.
 */
async function marcarOcupadas(cont, posicion, excluirId) {
  cont.querySelectorAll('.prov-item').forEach((it) => {
    const n = it.querySelector('.ocupada'); n.hidden = true; n.textContent = ''; it.classList.remove('prov-ocupada'); delete it.querySelector('.prov-muns').dataset.parcial;
    it.querySelectorAll('input').forEach((x) => { if (x.dataset.bloqueada) { x.disabled = false; delete x.dataset.bloqueada; } });
    it.querySelectorAll('.mun-ocupado').forEach((x) => x.remove());
  });
  if (!posicion) return;
  let items = [];
  try { items = (await api('GET', `/api/territorio/zonas-ocupadas?posicion=${encodeURIComponent(posicion)}${excluirId ? `&excluir=${excluirId}` : ''}`)).items; } catch { return; }
  const bloquear = (x) => { if (!x.checked) { x.disabled = true; x.dataset.bloqueada = '1'; } };
  for (const z of items) for (const p of z.provincias) {
    const it = cont.querySelector(`.prov-item[data-prov="${CSS.escape(p)}"]`); if (!it) continue;
    const n = it.querySelector('.ocupada'); const muns = z.municipios?.[p];
    const txt = muns?.length ? `${z.representante} cubre ${muns.join(', ')}` : `Ya la cubre ${z.representante}`;
    n.textContent = n.textContent ? `${n.textContent}. ${txt}` : txt; n.hidden = false;
    if (!muns?.length) { it.classList.add('prov-ocupada'); bloquear(it.querySelector('[name=prov]')); it.querySelectorAll('[name^="mun:"]').forEach(bloquear); continue; }
    it.querySelector('.prov-muns').dataset.parcial = '1';
    for (const m of muns) {
      const x = it.querySelector(`[name="mun:${CSS.escape(p)}"][value="${CSS.escape(m)}"]`); if (!x) continue;
      bloquear(x); x.closest('label').append(h('small', { class: 'mun-ocupado' }, z.representante));
    }
  }
  // Si toda la provincia quedó repartida, no se puede elegir.
  cont.querySelectorAll('.prov-item').forEach((it) => {
    const ms = [...it.querySelectorAll('[name^="mun:"]')];
    if (ms.length && ms.every((x) => x.dataset.bloqueada)) { it.classList.add('prov-ocupada'); bloquear(it.querySelector('[name=prov]')); }
  });
}

/** Primera entrada con contraseña temporal: debe elegir la suya antes de usar el panel. */
/** Mi cuenta: cada persona ve su usuario y corrige su teléfono, su correo y su contraseña. */
V.cuenta = async () => {
  const { user: u } = await api('GET', '/api/auth/me');
  const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar mis datos');
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Mis datos'),
    h('dl', { class: 'credenciales-lista datos-lista' }, h('dt', {}, 'Nombre'), h('dd', {}, u.fullName), u.username ? h('dt', {}, 'Usuario') : null, u.username ? h('dd', {}, u.username) : null, h('dt', {}, 'Rol'), h('dd', {}, `${ROLES[u.role] ?? u.role}${u.position ? `, ${u.position}` : ''}`)),
    h('p', { class: 'hint' }, 'Si tu nombre está mal escrito, pídele a la administración que lo corrija.'),
    h('div', { class: 'form-fila' }, campo('telefono', 'Teléfono', { type: 'tel', inputmode: 'tel', value: u.phone ?? '' }), campo('correo', 'Correo', { type: 'email', value: u.email ?? '', autocomplete: 'email' }, '(para recibir avisos y recuperar tu contraseña)')),
    h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => { e.preventDefault(); await enviar(f, b, () => api('POST', '/api/auth/mis-datos', { telefono: f.telefono.value, correo: f.correo.value })); });
  const bc = h('button', { class: 'btn', type: 'submit' }, 'Cambiar mi contraseña');
  const fc = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Contraseña'),
    h('div', { class: 'form-fila' }, campo('actual', 'Contraseña actual', { type: 'password', autocomplete: 'current-password' }), campo('nueva', 'Nueva contraseña', { type: 'password', autocomplete: 'new-password' }, '(10 o más, letras y números)'), campo('repetir', 'Repite la nueva', { type: 'password', autocomplete: 'new-password' })),
    h('div', { class: 'acciones' }, bc));
  fc.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await enviar(fc, bc, async () => { if (fc.nueva.value !== fc.repetir.value) throw new ApiError(422, { error: 'Las contraseñas no coinciden.', fields: { repetir: 'No coincide con la nueva.' } }); return api('POST', '/api/auth/cambiar-clave', { actual: fc.actual.value, nueva: fc.nueva.value }); })) { fc.reset(); aviso('Listo, tu contraseña quedó cambiada. Úsala la próxima vez que entres.', 'ok'); }
  });
  // Cómo lo saludamos en los correos: Sr./Sra. (médicos: Dr./Dra.). Se guarda al tocar.
  const med = u.role === 'medico';
  const trat = h('section', { class: 'tarjeta' }, h('h2', {}, 'Cómo te saludamos'),
    h('p', { class: 'hint', style: 'margin:0 0 .6rem' }, `Va antes de tu nombre en los correos, por ejemplo: "${med ? 'Dra.' : 'Sra.'} ${u.fullName}".`),
    segmentos('Cómo te saludamos', med ? [['F', 'Dra.'], ['M', 'Dr.']] : [['F', 'Sra. (femenino)'], ['M', 'Sr. (masculino)']], u.sexo ?? null, async (sx) => {
      try { await api('POST', '/api/auth/mis-datos', { sexo: sx }); yo.sexo = sx; aviso('Listo. Así te saludaremos en los correos.'); router(); } catch (e) { aviso(e.message, 'error'); }
    }),
    u.sexo ? null : h('p', { class: 'hint', style: 'margin:.6rem 0 0' }, 'Todavía no lo has elegido.'));
  // Cumpleaños (opcional): el sistema le felicita ese día y el laboratorio, si está a disponibilidad, le prepara un obsequio.
  const bn = h('button', { class: 'btn', type: 'submit' }, u.fechaNacimiento ? 'Guardar fecha' : 'Guardar mi cumpleaños');
  const fn = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Tu cumpleaños'),
    h('p', { class: 'hint', style: 'margin:0 0 .6rem' }, 'Ese día te llegará una felicitación de FERSUAZ. Solo la administración y la gerencia ven el día y el mes; el año no se muestra a nadie.'),
    campo('fechaNacimiento', 'Fecha de nacimiento', { type: 'date', value: u.fechaNacimiento ?? '', max: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' }), min: '1925-01-01', autocomplete: 'bday' }, '(opcional)'),
    h('div', { class: 'acciones' }, bn, u.fechaNacimiento ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => {
      try { await api('POST', '/api/auth/mis-datos', { fechaNacimiento: '' }); router(); } catch (e) { aviso(e.message, 'error'); }
    } }, 'Quitar fecha') : null));
  fn.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!fn.fechaNacimiento.value) { aviso('Elige tu fecha de nacimiento.', 'error'); fn.fechaNacimiento.focus(); return; }
    if (await enviar(fn, bn, () => api('POST', '/api/auth/mis-datos', { fechaNacimiento: fn.fechaNacimiento.value }))) router();
  });
  return vista('Mi cuenta', 'Tus datos de acceso y de contacto.', ['representante', 'administrador', 'gerencia', 'supervisor'].includes(u.role) ? await tarjetaFoto() : null, trat, f, fn, fc);
};
/** Metas por etapas (gestión): reglas para todos y la meta de cada visitador o PVC. Se recalcula al escribir. */
V.metasEtapas = async () => {
  const r = await api('GET', '/api/metas-etapas');
  const n = (v) => { const x = Number(String(v ?? '').replace(/[,\s]|RD\$?|%/gi, '')); return Number.isFinite(x) ? x : 0; };
  const R = (x) => RD0(x);
  // Reglas
  const cfg = r.config;
  const inp = (id, val, lab) => h('div', { class: 'field' }, h('label', { for: id }, lab), h('input', { id, type: 'text', inputmode: 'decimal', value: fmtN.format(val), autocomplete: 'off' }));
  const meds = cfg.medicamentos.map((m) => ({ ...m }));
  const listaMeds = h('div', { class: 'me-meds' }); const sumaP = h('p', { class: 'me-suma', role: 'status' });
  const opciones = (sel) => r.catalogo.map((c) => h('option', { value: c.id, selected: c.id === sel }, `${c.nombre}${c.presentacion ? ` (${c.presentacion})` : ''}`));
  const pintarMeds = () => {
    listaMeds.replaceChildren(...meds.map((m, i) => {
      const sel = h('select', { 'aria-label': `Medicamento ${i + 1}` }, ...opciones(m.medicamentoId));
      const pct = h('input', { type: 'text', inputmode: 'decimal', value: String(m.pct), 'aria-label': `Porcentaje del medicamento ${i + 1}` });
      const precio = () => r.catalogo.find((c) => c.id === m.medicamentoId)?.precio;
      const pr = h('small', {}, precio() ? `${RD(precio())} c/u (del catálogo)` : 'Sin precio en el catálogo: no se calculan unidades');
      sel.addEventListener('change', () => { m.medicamentoId = sel.value; pr.textContent = precio() ? `${RD(precio())} c/u (del catálogo)` : 'Sin precio en el catálogo: no se calculan unidades'; });
      pct.addEventListener('input', () => { m.pct = pct.value; suma(); });
      return h('div', { class: 'me-med' }, h('div', { class: 'me-med-f' }, sel, h('span', { class: 'me-pct' }, pct, ' %')), h('div', { class: 'me-med-p' }, pr,
        h('button', { class: 'btn-enlace', type: 'button', onclick: () => { meds.splice(i, 1); pintarMeds(); } }, 'Quitar')));
    }), h('button', { class: 'btn-sec btn-peq', type: 'button', disabled: !r.catalogo.length, onclick: () => {
      const libre = r.catalogo.find((c) => !meds.some((m) => m.medicamentoId === c.id)); if (!libre) return aviso('Ya están todos los medicamentos del catálogo.', 'error');
      meds.push({ medicamentoId: libre.id, pct: 0 }); pintarMeds(); } }, '+ Agregar medicamento'));
    suma();
  };
  const suma = () => { const t = meds.reduce((a, m) => a + n(m.pct), 0); const ok = Math.abs(t - 100) < 0.01;
    sumaP.className = `me-suma ${ok ? 'ok' : 'mal'}`; sumaP.textContent = ok ? 'Los porcentajes suman 100 %.' : `Los porcentajes suman ${fmtN.format(t)} %: deben sumar 100 % para guardar.`; };
  pintarMeds();
  const fr = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Reglas para todos'),
    h('div', { class: 'me-reglas' }, inp('me-m1', cfg.porMedico[0], '1ra etapa: RD$ por médico'), inp('me-m2', cfg.porMedico[1], '2da etapa: RD$ por médico'), inp('me-m3', cfg.porMedico[2], '3ra etapa: RD$ por médico'),
      inp('me-pe', cfg.factorEquilibrio, 'Factor punto de equilibrio (%)'), inp('me-nom', cfg.nomina, 'Nómina máxima sobre ventas (%)')),
    h('p', { class: 'hint' }, 'Etapa = médicos de aporte × RD$ por médico + paquete salarial. Punto de equilibrio = paquete ÷ factor. Mínimo recomendado = paquete ÷ % de nómina.'),
    h('h3', { style: 'margin:1rem 0 .3rem' }, 'Medicamentos priorizados'),
    h('p', { class: 'hint' }, 'Del catálogo cargado, con su precio. Meta en unidades = % del medicamento × meta ÷ precio. Unidades por médico = esas unidades ÷ médicos de aporte.'),
    listaMeds, sumaP, r.guardada ? null : h('p', { class: 'hint' }, 'Estas reglas son las del Excel y todavía no se han guardado.'),
    h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'submit' }, 'Guardar reglas')));
  fr.addEventListener('submit', async (e) => { e.preventDefault();
    const body = { porMedico: ['me-m1', 'me-m2', 'me-m3'].map((id) => fr.querySelector(`#${id}`).value), factorEquilibrio: fr.querySelector('#me-pe').value, nomina: fr.querySelector('#me-nom').value, medicamentos: meds.map((m) => ({ medicamentoId: m.medicamentoId, pct: m.pct })) };
    const b = fr.querySelector('button[type=submit]'); b.disabled = true;
    try { await api('POST', '/api/metas-etapas/reglas', body); aviso('Listo: reglas guardadas. Las metas se recalcularon.', 'ok'); router(); }
    catch (x) { aviso(x.fields ? Object.values(x.fields).join(' ') : x.message, 'error'); b.disabled = false; } });
  // Tabla de representantes (cálculo al momento con las reglas guardadas)
  const calc = (ma, paq, et) => { const e3 = cfg.porMedico.map((m) => ma * m + paq); const min = paq / (cfg.nomina / 100);
    return { etapas: e3, equilibrio: paq / (cfg.factorEquilibrio / 100), minimo: min, meta: e3[et - 1], revisar: min > e3[0] }; };
  const filas = r.items.map((x) => {
    const ma = h('input', { type: 'text', inputmode: 'numeric', value: String(x.medicosAporte), 'aria-label': `Médicos de aporte de ${x.nombre}`, class: 'me-num' });
    const paq = h('input', { type: 'text', inputmode: 'decimal', value: fmtN.format(x.paqueteSalarial), 'aria-label': `Paquete salarial de ${x.nombre}`, class: 'me-num me-paq' });
    const et = h('select', { 'aria-label': `Etapa de ${x.nombre}` }, ...r.etapas.map((y) => h('option', { value: y.n, selected: y.n === x.etapa }, y.nombre)));
    const cel = { pe: h('td', { class: 'num' }), min: h('td', { class: 'num' }), e1: h('td', { class: 'num' }), e2: h('td', { class: 'num' }), e3: h('td', { class: 'num' }), rev: h('td', {}) };
    const btn = h('button', { class: 'btn btn-peq', type: 'button', disabled: true }, 'Guardar');
    const pintar = () => { const c = calc(n(ma.value), n(paq.value), Number(et.value));
      cel.pe.textContent = R(c.equilibrio); cel.min.textContent = R(c.minimo);
      ['e1', 'e2', 'e3'].forEach((k, i) => { cel[k].replaceChildren(i === Number(et.value) - 1 ? h('strong', {}, R(c.etapas[i])) : R(c.etapas[i])); });
      cel.rev.replaceChildren(c.revisar ? h('span', { class: 'chip revisar', title: 'El mínimo recomendado supera la meta de la 1ra etapa' }, 'Revisar') : h('span', { class: 'chip validado' }, 'Compatible'));
      btn.disabled = n(ma.value) === x.medicosAporte && n(paq.value) === x.paqueteSalarial && Number(et.value) === x.etapa; };
    [ma, paq].forEach((i) => i.addEventListener('input', pintar)); et.addEventListener('change', pintar);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { await api('POST', `/api/metas-etapas/representante/${x.representanteId}`, { medicosAporte: ma.value, paqueteSalarial: paq.value, etapa: et.value }); aviso(`Listo: meta de ${x.nombre} guardada.`, 'ok'); router(); }
      catch (e) { aviso(e.fields ? Object.values(e.fields).join(' ') : e.message, 'error'); btn.disabled = false; }
    });
    pintar();
    return h('tr', {}, h('td', {}, h('strong', {}, x.nombre), h('br'), h('small', { class: 'hint' }, `${x.posicion}${x.configurado ? '' : ' · sin configurar'}`)), h('td', {}, ma), h('td', {}, paq), h('td', {}, et),
      cel.pe, cel.min, cel.e1, cel.e2, cel.e3, cel.rev, h('td', {}, h('div', { class: 'me-acc' }, btn, h('a', { href: `#miMetaEtapa?representante=${x.representanteId}` }, 'Ver como lo ve'))));
  });
  const t = r.totales;
  const tablaReps = r.items.length ? h('div', { class: 'tabla-envoltura' }, h('table', { class: 'tabla me-tabla' },
    h('thead', {}, h('tr', {}, ...['Representante', 'Médicos de aporte', 'Paquete salarial', 'Etapa', 'Punto de equilibrio', 'Mínimo recomendado', '1ra etapa', '2da etapa', '3ra etapa', 'Revisión', ''].map((x) => h('th', { scope: 'col' }, x)))),
    h('tbody', {}, ...filas, h('tr', { class: 'me-total' }, h('td', {}, 'Total (guardado)'), h('td', { class: 'num' }, fmtN.format(t.medicosAporte)), h('td', { class: 'num' }, R(t.paqueteSalarial)), h('td', {}),
      h('td', { class: 'num' }, R(t.equilibrio)), h('td', { class: 'num' }, R(t.minimo)), ...t.etapas.map((v) => h('td', { class: 'num' }, R(v))), h('td', {}), h('td', {})))))
    : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay visitadores ni PVC activos'), 'Aparecen aquí los representantes con posición Visitador o PVC.');
  return vista('Metas por etapas', 'Solo visitadores y PVC. Cambia los médicos de aporte, el paquete salarial o la etapa y el cálculo se ve al momento; guarda cada fila. Las promotoras y los vendedores toman la meta de los visitadores y PVC de sus territorios.',
    fr,
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Meta mensual por representante'), h('p', { class: 'hint' }, '"Revisar" sale cuando el mínimo recomendado es mayor que la meta de la 1ra etapa: la zona se revisa antes de fijar la meta. El paquete salarial solo lo ven la administración y la gerencia.'), tablaReps),
    h('div', { class: 'me-etapas' }, ...r.etapas.map((y, i) => h('div', { class: `tarjeta me-etapa${i === 0 ? ' fuerte' : ''}` }, h('small', {}, `${y.nombre} · ${y.periodo} · ${y.nivel}`), h('strong', {}, R(t.etapas[i])), h('small', {}, 'meta mensual de todos los visitadores y PVC')))));
};

/** Mi meta por etapas (representante) o "como lo ve" (gestión, con ?representante=). */
V.miMetaEtapa = async () => {
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1]));
  const r = await api('GET', `/api/metas-etapas/vista?${new URLSearchParams({ ...(q.representante ? { representante: q.representante } : {}), ...(q.periodo ? { periodo: q.periodo } : {}) })}`);
  const R = (x) => RD0(x); const yoMismo = !q.representante;
  const mes = h('input', { type: 'month', id: 'mme-mes', value: r.periodo });
  mes.addEventListener('change', () => mes.value && irA('miMetaEtapa', { ...(q.representante ? { representante: q.representante } : {}), periodo: mes.value }));
  const titulo = yoMismo ? 'Mi meta por etapas' : `Meta de ${r.representante.nombre}`;
  const sub = `${r.representante.posicion ?? ''}${r.territorios.length ? ` · ${r.territorios.join(', ')}` : ''}`;
  if (r.tipo === 'propia' && !r.configurado) return vista(titulo, sub, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no hay meta configurada'), 'La gerencia la configura en Metas por etapas con tus médicos de aporte.'));
  if (r.tipo === 'suma' && !r.zonas.length) return vista(titulo, sub, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Tus territorios no tienen visitador ni PVC con meta'), 'Tu meta es la suma de la meta de cada visitador o PVC de tus territorios. Aparece cuando la gerencia la configure.'));
  const etapaN = r.tipo === 'propia' ? r.etapa : null;
  const meta = r.meta; const venta = r.venta ?? 0; const avance = meta ? venta / meta : 0;
  // Barra con marcas
  const marcas = [...(r.tipo === 'propia' ? [['Punto de equilibrio', r.equilibrio, 'guia'], ['Mínimo', r.minimo, 'guia']] : []), ...r.etapas.map((v, i) => [`${i + 1}${['ra', 'da', 'ra'][i]} etapa`, v, 'etapa'])]
    .sort((a, b) => a[1] - b[1]);
  const tope = Math.max(...marcas.map((m) => m[1]), venta) * 1.06 || 1;
  const pct = (v) => `${Math.min(100, (v / tope) * 100).toFixed(2)}%`;
  const barra = h('div', { class: 'me-barra', role: 'img', 'aria-label': `Vendido ${R(venta)} de una meta de ${R(meta)}` },
    h('div', { class: 'me-pista' }, h('div', { class: 'me-lleno', style: `width:${pct(venta)}` })),
    ...marcas.map(([txt, v, tipo], k) => { const actual = etapaN && txt.startsWith(String(etapaN));
      return h('div', { class: `me-marca ${tipo}${k % 2 ? ' arriba' : ''}${actual ? ' actual' : ''}`, style: `left:${pct(v)}` }, h('span', {}, h('b', {}, actual ? `Tu meta: ${txt}` : txt), h('br'), R(v))); }));
  let txtAviso; let clase = 'info';
  if (!r.publicado) txtAviso = `Todavía no hay reporte de ventas publicado de ${nombreMesRep(r.periodo)}: el avance sale cuando se publique.`;
  else if (venta >= meta) txtAviso = 'Llegaste a la meta de este mes. Lo que vendas de más te acerca a la siguiente etapa.';
  else if (r.tipo === 'propia' && venta >= r.minimo) txtAviso = `Ya pasaste el mínimo recomendado. Te faltan ${R(r.ritmo.falta)} para la meta.`;
  else if (r.tipo === 'propia' && venta >= r.equilibrio) txtAviso = `Pasaste el punto de equilibrio. El próximo paso es el mínimo recomendado: ${R(r.minimo)}.`;
  else if (r.tipo === 'propia') { txtAviso = `Todavía no llegas al punto de equilibrio (${R(r.equilibrio)}).`; clase = 'alerta'; }
  else txtAviso = `Te faltan ${R(r.ritmo.falta)} para la meta.`;
  const kpi = (lab, val, cls = '') => h('div', { class: `me-kpi ${cls}` }, h('span', {}, lab), h('strong', {}, val));
  const etapaTxt = etapaN ? r.etapasInfo[etapaN - 1].nombre : 'suma de tus zonas';
  const principal = h('section', { class: 'tarjeta me-principal' },
    h('div', { class: 'me-kpis' }, kpi(`Meta del mes (${etapaTxt})`, R(meta)), kpi(r.publicado ? `Vendido en tu zona${r.alDia ? ` al ${r.alDia}` : ''}` : 'Vendido en tu zona', r.publicado ? R(venta) : '—'),
      kpi('Te falta', r.publicado ? R(r.ritmo.falta) : '—', 'falta'), kpi('Avance', r.publicado ? `${Math.round(avance * 100)} %` : '—')),
    barra,
    h('div', { class: 'me-ritmo' },
      h('div', {}, h('span', {}, 'Para llegar, cada día laborable'), h('strong', {}, r.publicado && r.ritmo.porDiaQueda != null ? R(r.ritmo.porDiaQueda) : '—'), h('small', {}, r.ritmo.diasQuedan ? `quedan ${r.ritmo.diasQuedan} días laborables (lunes a viernes)` : 'el mes ya terminó')),
      h('div', {}, h('span', {}, 'Meta por semana'), h('strong', {}, R(r.ritmo.semanal)), h('small', {}, 'meta del mes ÷ 4.2')),
      h('div', {}, h('span', {}, 'Meta por quincena'), h('strong', {}, R(r.ritmo.quincenal)), h('small', {}, 'meta del mes ÷ 2'))),
    h('p', { class: `me-aviso ${clase}` }, txtAviso));
  const zonas = r.tipo === 'suma' ? h('section', { class: 'tarjeta' }, h('h2', {}, 'De dónde sale tu meta'),
    h('p', { class: 'hint' }, r.representante.posicion === 'Vendedor' ? 'La suma de la meta de cada visitador o PVC de los territorios donde vendes.' : 'La misma meta del visitador o PVC de tu zona (si hay más de uno, la suma).'),
    h('ul', { class: 'me-zonas' }, ...r.zonas.map((z) => h('li', {}, h('span', {}, h('strong', {}, z.nombre), h('br'), h('small', { class: 'hint' }, `${z.posicion} · ${z.territorios.join(', ')}${z.configurado ? '' : ' · sin meta configurada'}`)), h('strong', {}, R(z.meta))))),
    h('p', { class: 'hint' }, `Por etapa: 1ra ${R(r.etapas[0])} · 2da ${R(r.etapas[1])} · 3ra ${R(r.etapas[2])}.`)) : null;
  const avanceMed = (m) => { if (m.vendidas == null) return h('span', { class: 'hint' }, 'Sin reporte'); const p = m.unidades ? Math.min(100, (m.vendidas / m.unidades) * 100) : 0;
    return h('div', { class: 'me-mini' }, h('div', { class: 'me-mini-pista' }, h('div', { style: `width:${Math.max(0, p).toFixed(1)}%` })), h('span', {}, m.unidades != null ? `${fmtN.format(m.vendidas)} de ${fmtN.format(m.unidades)}` : fmtN.format(m.vendidas))); };
  const colsMed = r.tipo === 'propia'
    ? [{ t: 'Medicamento', v: (m) => h('span', {}, h('strong', {}, m.nombre), h('br'), h('small', { class: 'hint' }, `${fmtN.format(m.pct)} % · ${R(m.monto)}${m.precio ? ` · ${RD(m.precio)} c/u` : ''}`)) },
      { t: 'Meta del mes', num: true, v: (m) => (m.unidades != null ? `${fmtN.format(m.unidades)} unidades` : 'Sin precio') }, { t: 'Vendidas', v: (m) => avanceMed(m) }, { t: 'Por médico al mes', num: true, v: (m) => m.porMedico ?? '—' },
      { t: 'Por quincena', num: true, v: (m) => m.quincena ?? '—' }, { t: 'Por semana', num: true, v: (m) => m.semana ?? '—' }, { t: 'Por día', num: true, v: (m) => m.dia ?? '—' }]
    : [{ t: 'Medicamento', v: (m) => h('strong', {}, m.nombre) }, { t: '%', num: true, v: (m) => `${fmtN.format(m.pct)} %` }, { t: 'Monto', num: true, v: (m) => R(m.monto) }, { t: 'Meta del mes', num: true, v: (m) => (m.unidades != null ? `${fmtN.format(m.unidades)} unidades` : 'Sin precio') }, { t: 'Vendidas', v: (m) => avanceMed(m) }];
  const medsSec = h('section', { class: 'tarjeta' }, h('h2', {}, 'Tus medicamentos este mes'),
    h('p', { class: 'hint' }, `${r.tipo === 'propia' ? 'Cada uno lleva el % que fija la gerencia. Lo que se espera de cada médico de aporte, en unidades.' : 'Cada uno lleva el % que fija la gerencia.'} ${r.unidadesPublicado ? `Vendidas: reporte de ventas por artículo${r.unidadesAlDia ? ` al ${fecha(r.unidadesAlDia)}` : ''}, en los pueblos de tus territorios.` : 'Las unidades vendidas aparecen cuando se publique el reporte de ventas por artículo del mes.'}`),
    tabla(colsMed, r.medicamentos, ['Sin medicamentos priorizados', 'La gerencia los elige en Metas por etapas.']));
  return vista(titulo, sub, h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'mme-mes' }, 'Mes'), mes)),
    yoMismo ? null : h('p', {}, h('a', { href: '#metasEtapas' }, '← Volver a Metas por etapas')), principal, zonas, medsSec,
    r.tipo === 'propia' && yoMismo ? h('p', { class: 'hint' }, 'Tus marcas: punto de equilibrio, mínimo recomendado y las tres etapas. La etapa en la que estás la fija la gerencia.') : null);
};

/** Cumpleaños (administración y gerencia): próximos 60 días y el obsequio de cada uno. */
V.cumpleanos = async () => {
  const r = await api('GET', '/api/cumpleanos');
  const ROL = { administrador: 'Administración', gerencia: 'Gerencia', supervisor: 'Supervisión', representante: 'Representante', finanzas: 'Finanzas', dependiente: 'Dependiente', medico: 'Médico' };
  const OBS = { entregado: ['chip validado', 'Obsequio entregado'], no_disponible: ['chip anulado', 'Sin obsequio'] };
  const anotar = async (x) => {
    const nota = h('textarea', { id: 'cu-nota', rows: 2, maxlength: 300 }, x.obsequio?.nota ?? '');
    const ac = x.obsequio?.estado ?? 'entregado';
    const estado = h('fieldset', { style: 'margin:0;display:grid;gap:.5rem' }, h('legend', { style: 'font:600 1rem/1.4 Figtree, sans-serif;margin-bottom:.4rem;color:#0F2A44' }, '¿Qué pasó con el obsequio?'),
      ...[['entregado', 'Se entregó'], ['no_disponible', 'No hubo disponibilidad']].map(([v, t]) => h('label', { class: 'ap-opcion' }, h('input', { type: 'radio', name: 'cu-estado', value: v, checked: v === ac }), h('span', {}, h('strong', {}, t)))));
    const { espera } = dialogoPR(`Obsequio de ${x.nombre}`, [h('p', { class: 'hint' }, `Cumpleaños: ${x.diaMes}.`), estado,
      h('div', { class: 'field', style: 'margin-top:.8rem' }, h('label', { for: 'cu-nota' }, 'Nota ', h('span', { class: 'hint' }, '(opcional: qué se entregó o por qué no)')), nota)]);
    if (!(await espera)) return;
    const elegido = estado.querySelector('input:checked')?.value ?? 'entregado';
    try { await api('POST', `/api/cumpleanos/${x.usuarioId}/obsequio`, { estado: elegido, nota: nota.value }); router(); } catch (e) { aviso(e.message, 'error'); }
  };
  const cols = [
    { t: 'Persona', v: (x) => h('strong', {}, x.nombre), f: (x) => x.nombre },
    { t: 'Rol', v: (x) => `${ROL[x.rol] ?? x.rol}${x.posicion ? `, ${x.posicion}` : ''}` },
    { t: 'Cumpleaños', v: (x) => x.diaMes, filtro: false },
    { t: 'Cuándo', v: (x) => x.dias === 0 ? h('span', { class: 'chip validado' }, 'Hoy') : x.dias === 1 ? 'Mañana' : `En ${x.dias} días`, filtro: false },
    { t: 'Obsequio', v: (x) => x.obsequio ? h('span', { class: OBS[x.obsequio.estado][0], title: x.obsequio.nota ?? '' }, OBS[x.obsequio.estado][1]) : 'Sin anotar' },
    { t: '', v: (x) => h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => anotar(x) }, x.obsequio ? 'Cambiar' : 'Anotar'), filtro: false },
  ];
  return vista('Cumpleaños', 'El sistema felicita a cada persona el día de su cumpleaños y te avisa ese día y 7 días antes, para el obsequio si está a disponibilidad.',
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Próximos 60 días'),
      tabla(cols, r.items, ['Nadie cumple años en los próximos 60 días', 'O todavía no han puesto su fecha. Cada persona la agrega en Mi cuenta.']),
      r.sinFecha ? h('p', { class: 'hint', style: 'margin:.8rem 0 0' }, `${fmtN.format(r.sinFecha)} persona(s) activa(s) no han puesto su fecha. Cada quien la agrega en Mi cuenta.`) : null));
};
/** Verificar el correo con el código de 6 dígitos (cuando la administración lo activó). */
function vistaVerificarCorreo() {
  const st = h('div', { class: 'aviso', role: 'status', hidden: true });
  const reenviar = h('button', { class: 'btn-sec btn-peq', type: 'button' }, 'Enviarme otro código');
  let espera = null;
  const contar = (s) => {
    clearInterval(espera); let n = s;
    const pintar = () => { reenviar.disabled = n > 0; reenviar.textContent = n > 0 ? `Enviarme otro código (${n} s)` : 'Enviarme otro código'; };
    pintar(); espera = setInterval(() => { n -= 1; pintar(); if (n <= 0) clearInterval(espera); }, 1000);
  };
  const pedir = async () => {
    reenviar.disabled = true;
    try {
      const r = await api('POST', '/api/auth/verificar-correo/enviar');
      // El correo no salió: no se bloquea. Se explica y se abre el panel.
      if (r.noEnviado) { estado(st, 'error', `No pudimos enviarte el código, así que por ahora entras sin verificar. ${r.motivo}`); setTimeout(() => location.reload(), 6000); return; }
      estado(st, 'ok', `Te enviamos un código de 6 números a ${r.enviadoA}. Vence en ${r.venceMin} minutos. Si no lo ves, revisa la carpeta de correo no deseado.`); contar(60);
    }
    catch (e) { estado(st, e.status === 429 ? 'info' : 'error', e.message); const s = Number(String(e.message).match(/en (\d+) segundos/)?.[1]); contar(Number.isFinite(s) ? s : 0); }
  };
  reenviar.addEventListener('click', pedir);
  const b = h('button', { class: 'btn', type: 'submit' }, 'Verificar mi correo');
  const f = h('form', { class: 'tarjeta cambio-clave', novalidate: true }, h('h2', {}, 'Escribe el código'),
    h('p', { class: 'hint' }, 'Lo enviamos a tu correo. Son 6 números.'),
    campo('codigo', 'Código', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, pattern: '[0-9 ]*', style: 'font-size:1.5rem;letter-spacing:.35em;font-variant-numeric:tabular-nums;max-width:14rem' }),
    st, h('div', { class: 'acciones' }, b, reenviar));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(f, b, () => api('POST', '/api/auth/verificar-correo', { codigo: f.codigo.value }));
    if (r?.verificado) { estado(st, 'ok', 'Listo, tu correo quedó verificado. Te enviamos un correo de bienvenida.'); setTimeout(() => location.reload(), 1600); }
  });
  // ¿Correo mal escrito? Se corrige aquí y se envía el código al nuevo.
  const bc = h('button', { class: 'btn-sec btn-peq', type: 'submit' }, 'Guardar y enviar el código');
  const fc = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, '¿Ese no es tu correo?'),
    h('p', { class: 'hint' }, 'Escríbelo bien y te enviamos el código ahí.'),
    campo('correo', 'Tu correo', { type: 'email', autocomplete: 'email', inputmode: 'email', value: yo.email ?? '' }), h('div', { class: 'acciones' }, bc));
  fc.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await enviar(fc, bc, () => api('POST', '/api/auth/mis-datos', { correo: fc.correo.value.trim() }));
    if (r) { yo.email = fc.correo.value.trim(); correoTxt.textContent = yo.email; f.codigo.value = ''; f.codigo.focus(); pedir(); }
  });
  const correoTxt = h('strong', {}, yo.email ?? '');
  setTimeout(() => { pedir(); f.codigo.focus(); }, 0);
  return [h('h1', {}, `Hola, ${yo.fullName.split(' ')[0]}`), h('p', { class: 'vista-sub' }, 'Para proteger tu cuenta, confirma que este correo es tuyo: ', correoTxt, '.'), f, fc];
}

function vistaCambioClave() {
  const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar mi contraseña');
  const f = h('form', { class: 'tarjeta cambio-clave', novalidate: true }, h('h2', {}, 'Elige tu contraseña'),
    h('p', { class: 'hint' }, 'Entraste con una contraseña temporal. Escribe una nueva de al menos 10 caracteres, con letras y números.'),
    campo('actual', 'Contraseña temporal', { type: 'password', autocomplete: 'current-password' }),
    campo('nueva', 'Nueva contraseña', { type: 'password', autocomplete: 'new-password' }),
    campo('repetir', 'Repite la nueva contraseña', { type: 'password', autocomplete: 'new-password' }),
    h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (f.nueva.value !== f.repetir.value) { const st = f.querySelector('.aviso') ?? f.appendChild(h('div', { class: 'aviso', role: 'status' })); estado(st, 'error', 'Las contraseñas nuevas no coinciden.'); return; }
    if (await enviar(f, b, () => api('POST', '/api/auth/cambiar-clave', { actual: f.actual.value, nueva: f.nueva.value }))) location.reload();
  });
  return [h('h1', {}, `Hola, ${yo.fullName.split(' ')[0]}`), h('p', { class: 'vista-sub' }, `Tu usuario es ${yo.username ?? yo.email}.`), f];
}

/** Importar representantes desde el Excel del paquete: vista previa, confirmar y verificación con lo que falta (zona). */
function importarPaquete() {
  const archivo = campo('archivo', 'Archivo Excel (.xlsx)', { type: 'file', accept: '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv' });
  const revisar = h('button', { class: 'btn-sec', type: 'submit' }, 'Revisar archivo');
  const salida = h('div', { 'aria-live': 'polite' });
  const f = h('form', { class: 'tarjeta importador', novalidate: true },
    h('h2', {}, 'Importar desde el paquete de viáticos'),
    h('p', { class: 'hint' }, 'El Excel debe tener las columnas Representante, Posición, Días fuera de la zona y Días en la zona. Las filas de totales sin nombre se ignoran. A cada uno se le crea su usuario y entra con la contraseña inicial; después le asignas su zona.'),
    archivo, h('div', { class: 'acciones' }, revisar), salida);
  let leido = null;
  const chipAccion = (x) => h('span', { class: `chip ${x.accion === 'error' ? 'rechazado' : x.accion === 'crear cuenta' ? 'validado' : 'pendiente'}` }, x.accion === 'error' ? 'Con error' : x.accion === 'crear cuenta' ? 'Cuenta nueva' : 'Ya existe: actualiza días');
  const notas = (x) => [...x.errores.map((t) => h('small', { style: 'display:block;color:var(--alerta)' }, t)), ...x.avisos.map((t) => h('small', { style: 'display:block;color:var(--texto-2)' }, t))];
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); salida.replaceChildren();
    const file = f.archivo.files[0];
    const r = await enviar(f, revisar, async () => {
      if (!file) throw new ApiError(422, { error: 'Elige un archivo.', fields: { archivo: 'Elige el Excel del paquete.' } });
      if (file.size > 8 * 1024 * 1024) throw new ApiError(413, { error: 'El archivo no puede pasar de 8 MB.', fields: { archivo: 'Archivo demasiado grande.' } });
      leido = { archivo: await archivoB64(file), nombre: file.name };
      return api('POST', '/api/representantes/importar-paquete', leido);
    });
    if (!r) return;
    const nuevos = r.filas.filter((x) => x.accion === 'crear cuenta').length;
    salida.append(h('p', {}, `${fmtN.format(r.total)} representante(s) leídos de ${file.name}: ${fmtN.format(nuevos)} nuevo(s), ${fmtN.format(r.total - nuevos - r.errores)} ya existen${r.errores ? `, ${fmtN.format(r.errores)} con error` : ''}.`),
      tabla([{ t: 'Fila', num: true, v: (x) => x.fila }, { t: 'Representante', v: (x) => [x.nombre, ...notas(x)] }, { t: 'Posición', v: (x) => x.posicion ?? '' },
        { t: 'Días en la zona', num: true, v: (x) => fmtN.format(x.diasDentro) }, { t: 'Días fuera', num: true, v: (x) => fmtN.format(x.diasFuera) },
        { t: 'Total', num: true, v: (x) => fmtN.format(x.diasDentro + x.diasFuera) }, { t: 'Qué se hará', v: chipAccion }], r.filas, ['', ''], { porPagina: 50 }));
    if (r.errores) { salida.append(h('div', { class: 'aviso error' }, 'Corrige las filas con error en el Excel y vuelve a revisarlo. No se guarda nada mientras haya errores.')); return; }
    const imp = h('button', { class: 'btn', type: 'button', onclick: async () => {
      if (!(await confirmar('Importar representantes', `Se crearán ${nuevos} cuenta(s) nuevas y se guardarán los días de ${r.total} representante(s). Después asígnales su zona.`, { okTexto: 'Importar' }))) return;
      imp.disabled = true; imp.textContent = 'Importando…';
      try {
        const ok = await api('POST', '/api/representantes/importar-paquete', { ...leido, confirmar: true });
        cache = {};
        const [{ items: reps }] = await Promise.all([api('GET', '/api/viaticos/representantes')]);
        const zPor = new Map((await api('GET', '/api/territorio/zonas').then((x) => x.items).catch(() => [])).map((z) => [z.representanteId, z]));
        const zonas = ok.items.map((x) => zPor.get(x.id) ?? null);
        const conClave = ok.items.some((x) => x.claveTemporal);
        const global = ok.items.some((x) => x.claveInicialGlobal);
        const sinZona = ok.items.filter((x, i) => !zonas[i]?.provincias?.length).length;
        const enSistema = new Set(reps.map((x) => x.id));
        salida.replaceChildren(...[
          h('div', { class: 'aviso ok' }, `Listo: ${ok.items.filter((x) => x.nuevo).length} cuenta(s) nuevas y ${ok.total} plan(es) de días guardados. Verificado: ${ok.items.filter((x) => enSistema.has(x.id)).length} de ${ok.total} ya aparecen en Representantes.`),
          sinZona ? h('div', { class: 'aviso' }, `Falta asignar la zona a ${sinZona} representante(s). Usa "Asignar zona" en cada fila.`) : null,
          global ? h('p', { class: 'hint' }, 'Entran con la contraseña inicial global y deberán cambiarla al entrar.') : null,
          conClave ? h('p', { class: 'hint' }, 'Anota o entrega ahora las contraseñas temporales: no se vuelven a mostrar.') : null,
          tabla([{ t: 'Representante', v: (x) => [x.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, x.posicion)] },
            { t: 'Usuario', v: (x) => x.usuario ?? '' }, ...(conClave ? [{ t: 'Contraseña temporal', v: (x) => x.claveTemporal ? h('code', {}, x.claveTemporal) : '' }] : []),
            { t: 'Días en la zona', num: true, v: (x) => fmtN.format(x.diasDentro) }, { t: 'Días fuera', num: true, v: (x) => fmtN.format(x.diasFuera) },
            { t: 'Zona', v: (x) => { const z = zonas[ok.items.indexOf(x)]; return z?.provincias?.length ? z.provincias.join(', ') : h('a', { class: 'btn-sec btn-peq', href: `#representantes?rep=${x.id}` }, 'Asignar zona'); } }],
          ok.items, ['', ''], { porPagina: 50 })].filter(Boolean));
      } catch (err) { imp.disabled = false; imp.textContent = 'Importar'; salida.append(h('div', { class: 'aviso error' }, err.message)); }
    } }, `Importar ${fmtN.format(r.total)} representante(s)`);
    salida.append(h('div', { class: 'acciones' }, imp));
  });
  return f;
}

async function formClaveInicial() {
  const { configurada } = await api('GET', '/api/representantes/clave-inicial');
  const b = h('button', { class: 'btn', type: 'submit' }, configurada ? 'Cambiar contraseña inicial' : 'Guardar contraseña inicial');
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Contraseña inicial global'),
    h('p', {}, configurada ? 'Hay una contraseña inicial configurada. Por seguridad no se puede ver; puedes cambiarla o quitarla.' : 'Aún no hay contraseña inicial: a cada representante se le genera una temporal distinta al azar.'),
    h('p', { class: 'hint' }, 'Se usa al registrar un representante, al cambiarle el nombre, al darle "Nueva clave" y al reactivarlo. Al entrar por primera vez, el sistema le obliga a cambiarla por una propia. Cuidado: quien la conozca puede entrar a las cuentas que todavía no la cambiaron; compártela solo con el equipo nuevo y cámbiala de vez en cuando.'),
    h('div', { class: 'form-fila' }, campo('clave', 'Contraseña inicial', { type: 'password', autocomplete: 'new-password', minlength: 10 }, '(10 o más caracteres, con letras y números)')),
    h('div', { class: 'acciones' }, b, configurada ? h('button', { class: 'btn-sec btn-peligro', type: 'button', onclick: async () => {
      if (!(await confirmar('Quitar contraseña inicial', 'Desde ahora, cada representante recibirá una contraseña temporal distinta al azar.', { okTexto: 'Quitar' }))) return;
      try { await api('POST', '/api/representantes/clave-inicial', { quitar: true }); router(); } catch (e) { alert(e.message); }
    } }, 'Quitar') : null));
  f.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(f, b, () => api('POST', '/api/representantes/clave-inicial', { clave: f.clave.value }))) { f.clave.value = ''; router(); } });
  return f;
}
V.representantes = async () => {
  const ver = param('ver') || 'zonas';
  const seg = segmentos('Representantes', [...(ES_GER() ? [['nuevo', 'Nuevo representante'], ['paquete', 'Importar desde Excel']] : []), ['zonas', 'Zonas por representante'], ...(GESTION_T() ? [['cartera', 'Cartera de médicos']] : []), ['preregistro', 'Pre-registro por Excel'], ...(yo.role === 'administrador' ? [['clave', 'Contraseña inicial']] : [])], ver, (id) => irA('representantes', { ver: id }));
  if (ver === 'clave' && yo.role === 'administrador') return vista('Representantes', 'La contraseña con la que entra por primera vez cada representante nuevo o cuyo nombre cambió.', seg, await formClaveInicial());
  if (ver === 'nuevo' && ES_GER()) { borradorRep = {}; delete SESION_REP.nuevo; location.replace('#configurar?paso=datos'); return []; }
  if (ver === 'paquete' && ES_GER()) return vista('Representantes', 'Crea de una vez las cuentas de tu equipo desde el Excel del paquete de viáticos. Solo se toman nombre, posición y días en la zona y fuera de ella; el salario y los montos no se leen.', seg, importarPaquete());
  if (ver === 'cartera' && GESTION_T()) return vista('Representantes', 'Elige médicos por establecimiento y especialidad y agrégalos de una vez a uno o varios visitadores o PVC. A cada uno solo se le agregan los médicos de centros de su ruta.', seg, ...(await carteraLote()));
  if (ver === 'preregistro') {
    const { items } = await api('GET', '/api/territorio/preregistros');
    const anular = async (p) => { if (await confirmar('Anular pre-registro', `${p.nombre} ya no quedará aprobado automáticamente al registrarse.`, { okTexto: 'Anular' })) { try { await api('POST', `/api/territorio/preregistros/${p.id}/anular`); } catch (e) { alert(e.message); } router(); } };
    return vista('Representantes', 'Carga promotores, visitadores, vendedores y PVC con sus provincias. Cuando cada uno se registra con su mismo correo, su cuenta se activa sola.', seg,
      importador('representantes', 'Importar representantes', 'Nadie recibe contraseñas por Excel: cada representante crea la suya al registrarse en la web.', router),
      h('h2', { style: 'margin:1.5rem 0 .75rem;font-size:1.2rem' }, 'Pre-registrados'),
      tabla([{ t: 'Nombre', v: (p) => [p.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, p.email)] }, { t: 'Cargo', v: (p) => p.posicion }, { t: 'Provincias', v: (p) => p.provincias.join(', ') || 'Sin asignar' },
        { t: 'Estado', v: (p) => h('span', { class: `chip ${p.estado === 'usado' ? 'validado' : 'pendiente'}` }, p.estado === 'usado' ? 'Ya registrado' : 'Esperando registro') },
        { t: '', v: (p) => p.estado === 'pendiente' ? h('button', { class: 'btn-sec btn-peq', onclick: () => anular(p) }, 'Anular') : '' }], items, ['Aún no hay pre-registros', 'Importa el Excel de tu equipo comercial.']));
  }
  const [{ items: reps }, div] = await Promise.all([api('GET', '/api/viaticos/representantes'), division()]);
  const id = param('rep');
  if (id) {
    const r = reps.find((x) => x.id === id);
    const [{ item }, lz] = await Promise.all([api('GET', `/api/territorio/zonas/${id}`), api('GET', `/api/territorio/zonas/${id}/lugares`)]);
    const marcadas = new Set(item.provincias);
    const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar zona');
    const pos = campo('posicion', 'Posición', { options: ['Visitador', 'PVC', 'Vendedor', 'Promotora'].map((x) => ({ value: x, label: x })), value: r?.position ?? '' });
    const filas = filasZona(div, item);
    const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, r?.fullName ?? 'Representante'),
      h('div', { class: 'form-fila' }, pos),
      h('p', { class: 'hint' }, 'Marca las provincias que visita. Si solo visita algunos municipios de una provincia, ábrela y márcalos; si no marcas ninguno, visita toda la provincia. Dos representantes de la misma posición no pueden compartir zona; con otra posición sí, por eso lo ya cubierto cambia según la posición.'),
      h('p', { class: 'error', dataset: { for: 'municipios' } }), h('p', { class: 'error', dataset: { for: 'provincias' } }),
      h('div', { class: 'provincias provincias-zona' }, filas),
      h('div', { class: 'acciones' }, b, h('a', { class: 'btn-sec', href: '#representantes' }, 'Volver')));
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { provincias, municipios } = zonaDeForm(f);
      if (await enviar(f, b, () => api('POST', `/api/territorio/zonas/${id}`, { provincias, municipios, posicion: f.posicion.value || undefined }))) irA('representantes', { rep: id, sec: 'lugares' });
    });
    f.posicion.addEventListener('change', () => marcarOcupadas(f, f.posicion.value, id));
    marcarOcupadas(f, r?.position, id);
    const T = (n) => (n ? fmtN.format(n) : '');
    // Lista de cada lugar de su zona: para revisar qué entró (por ejemplo, del registro automático de Google) y quitar lo que no va.
    const ORIGEN = { google: 'Google', manual: 'Manual', excel: 'Excel', registro_dependiente: 'Registro de dependiente' };
    const TIPOS_L = { farmacia: 'Farmacia', hospital: 'Hospital', clinica: 'Clínica', unap: 'UNAP', cpn: 'Primer nivel', diagnostico: 'Centro diagnóstico', consultorio: 'Consultorio' };
    const todos = [...lz.farmacias.map((x) => ({ ...x, tipo: 'farmacia', esFarmacia: true })), ...lz.establecimientos].sort((a, b) => a.municipio.localeCompare(b.municipio, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
    const uni = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'es'));
    const selL = new Set();
    const bQuitar = h('button', { class: 'btn-sec btn-peligro', type: 'button', disabled: true }, 'Quitar los marcados');
    let vistosL = [];
    const marcaTodosL = h('input', { type: 'checkbox', 'aria-label': 'Marcar todos los lugares que se ven con los filtros' });
    const contarL = () => {
      bQuitar.disabled = !selL.size; bQuitar.textContent = selL.size ? `Quitar ${fmtN.format(selL.size)} marcado(s)` : 'Quitar los marcados';
      const n = vistosL.filter((x) => selL.has(x.id)).length; marcaTodosL.checked = n > 0 && n === vistosL.length; marcaTodosL.indeterminate = n > 0 && n < vistosL.length;
    };
    marcaTodosL.addEventListener('change', () => { if (marcaTodosL.checked) vistosL.forEach((x) => selL.add(x.id)); else vistosL.forEach((x) => selL.delete(x.id)); document.querySelectorAll('input[data-marca-l]').forEach((c) => { c.checked = selL.has(c.dataset.marcaL); }); contarL(); });
    const quitarL = async (ids) => {
      const r2 = await confirmar('Quitar lugares', `${fmtN.format(ids.length)} lugar(es) saldrán de las zonas, los cronogramas y las metas de visitas. El registro automático no los volverá a traer. Los establecimientos se pueden restaurar en Establecimientos → "No son centros de salud".`, { okTexto: 'Quitar', pedirMotivo: true, etiquetaMotivo: 'Motivo', sugerencias: [{ texto: 'No es un centro de salud.' }, { texto: 'No es una farmacia.' }, { texto: 'Está cerrado.' }, { texto: 'Repetido.' }, { texto: 'No está en esta zona.' }] });
      if (r2 == null) return;
      try { await api('POST', '/api/territorio/establecimientos/descartar', { ids, motivo: r2 }); aviso(`Listo: ${fmtN.format(ids.length)} lugar(es) quitado(s).`, 'ok'); router(); } catch (e) { alert(e.message); }
    };
    bQuitar.addEventListener('click', () => quitarL([...selL]));
    const camposL = [
      { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Nombre o dirección', valor: (x) => `${x.nombre} ${x.direccion ?? ''} ${x.sector ?? ''}` },
      { id: 'prov', etiqueta: 'Provincias', tipo: 'opciones', plural: 'provincias', opciones: uni(todos.map((x) => x.provincia)), valor: (x) => x.provincia },
      { id: 'mun', etiqueta: 'Municipios', tipo: 'opciones', plural: 'municipios', opciones: uni(todos.map((x) => x.municipio)), valor: (x) => x.municipio },
      { id: 'tipo', etiqueta: 'Tipos', tipo: 'opciones', plural: 'tipos', opciones: uni(todos.map((x) => x.tipo)).map((t) => ({ value: t, label: TIPOS_L[t] ?? t })), valor: (x) => x.tipo },
      { id: 'origen', etiqueta: 'Cómo entró', tipo: 'opciones', plural: 'orígenes', opciones: uni(todos.map((x) => x.fuente ?? 'manual')).map((t) => ({ value: t, label: ORIGEN[t] ?? t })), valor: (x) => x.fuente ?? 'manual' },
      { id: 'est', etiqueta: 'Estado', tipo: 'opciones', opciones: uni(todos.map((x) => x.estado)).map((t) => ({ value: t, label: t[0].toUpperCase() + t.slice(1) })), valor: (x) => x.estado },
      { id: 'ubic', etiqueta: 'Ubicación', tipo: 'opciones', opciones: [{ value: 'si', label: 'Con ubicación' }, { value: 'no', label: 'Sin ubicación' }], valor: (x) => (x.lat == null || x.lng == null ? 'no' : 'si') },
      { id: 'desde', etiqueta: 'Agregado desde', tipo: 'desde', valor: (x) => String(x.createdAt ?? '').slice(0, 10) },
    ];
    const colsL = [
      ...(ES_GER() ? [{ t: marcaTodosL, etiqueta: 'Marcar', clase: 'td-sel', v: (x) => { const c = h('input', { type: 'checkbox', 'data-marca-l': x.id, 'aria-label': `Marcar ${x.nombre}`, checked: selL.has(x.id) }); c.addEventListener('change', () => { c.checked ? selL.add(x.id) : selL.delete(x.id); contarL(); }); return h('span', { class: 'celda-sel' }, c); } }] : []),
      { t: 'Lugar', v: (x) => conFoto(x, [x.nombre, x.direccion ? h('small', { style: 'display:block;color:var(--texto-2)' }, x.direccion) : null]) },
      { t: 'Tipo', v: (x) => TIPOS_L[x.tipo] ?? x.tipo }, { t: 'Municipio', v: (x) => [x.municipio, h('small', { style: 'display:block;color:var(--texto-2)' }, x.provincia)] },
      { t: 'Cómo entró', v: (x) => [ORIGEN[x.fuente ?? 'manual'] ?? x.fuente, x.createdAt ? h('small', { style: 'display:block;color:var(--texto-2)' }, fecha(String(x.createdAt).slice(0, 10))) : null] },
      { t: 'Estado', v: (x) => [chip(x.estado), x.lat == null ? h('small', { style: 'display:block;color:var(--alerta)' }, 'Sin ubicación') : null] },
      ...(ES_GER() ? [{ t: '', v: (x) => h('button', { class: 'btn-enlace', type: 'button', onclick: () => quitarL([x.id]) }, 'Quitar') }] : []),
    ];
    const detalle = todos.length ? h('div', { style: 'margin-top:1.5rem' }, h('h2', {}, 'Cada lugar de su zona'),
      h('p', { class: 'hint' }, 'Todos los lugares activos de sus provincias y municipios, con cómo entraron al sistema. Si alguno no va (no es centro de salud, está cerrado, repetido), márcalo y quítalo.'),
      listaFiltrada(`lugares-${id}`, todos, camposL, (vs) => { vistosL = vs; contarL(); return h('div', {}, ES_GER() ? h('div', { class: 'acciones', style: 'margin:0 0 .75rem' }, bQuitar) : null, tabla(colsL, vs, ['Ningún lugar con estos filtros', 'Cambia o limpia los filtros.'], { porPagina: 25 })); })) : null;
    const lugares = h('div', {},
      tabla([{ t: 'Municipio', v: (x) => [x.municipio, h('small', { style: 'display:block;color:var(--texto-2)' }, x.provincia)] },
        { t: 'Farmacias', num: true, v: (x) => T(x.farmacia) }, { t: 'Hospitales', num: true, v: (x) => T(x.hospital) }, { t: 'Clínicas', num: true, v: (x) => T(x.clinica) },
        { t: 'UNAP', num: true, v: (x) => T(x.unap) }, { t: 'Primer nivel', num: true, v: (x) => T(x.cpn) },
        { t: 'Sin ubicación', num: true, v: (x) => x.sinUbicacion ? h('span', { style: 'color:var(--alerta)' }, fmtN.format(x.sinUbicacion)) : '' }],
      lz.resumen, ['Su zona aún no tiene lugares registrados', 'Usa el registro automático en Catálogo → Farmacias y en Establecimientos.']),
      lz.resumen.length ? h('p', { class: 'hint' }, 'Los lugares sin ubicación no entran en el cálculo de distancia; regístralos desde Google Maps para tener km exactos.') : null,
      lz.resumen.length && yo.role === 'administrador' ? h('div', { class: 'acciones' }, h('a', { class: 'btn', href: `#cronogramas?rep=${id}` }, 'Programar su cronograma')) : null, detalle);
    return vistaS('representantes', ['zona', 'lugares'], 'Zona del representante', `${r?.fullName ?? ''}: posición, provincias y municipios que visita. De aquí salen sus lugares, su cronograma, los km, el combustible y sus viáticos.`, S('zona', 'Zona y posición', f), S('lugares', `Lugares de su zona (${fmtN.format(lz.farmacias.length + lz.establecimientos.length)})`, lugares));
  }
  // Todas las zonas y los planes en dos pedidos (antes era uno por representante y la sección tardaba).
  const [zTodas, pTodos] = await Promise.all([api('GET', '/api/territorio/zonas').then((x) => x.items).catch(() => []), ES_GER() ? api('GET', '/api/representantes/plan-dias').then((x) => x.items).catch(() => []) : []]);
  const zPor = new Map(zTodas.map((z) => [z.representanteId, z])); const pPor = new Map(pTodos.map((x) => [x.representanteId, x]));
  const zonas = reps.map((r) => zPor.get(r.id) ?? { provincias: [], municipios: {} });
  const planes = ES_GER() ? reps.map((r) => pPor.get(r.id) ?? null) : [];
  const nuevaClave = async (r) => {
    if (!(await confirmar('Nueva contraseña temporal', `${r.fullName} volverá a la contraseña inicial (la global, si está configurada, o una temporal nueva). La actual dejará de funcionar y deberá cambiarla al entrar.`, { okTexto: 'Generar' }))) return;
    try {
      const x = await api('POST', `/api/representantes/${r.id}/clave`);
      mostrarCredenciales('Nueva contraseña', x);
    } catch (e) { alert(e.message); }
  };
  const texto = (z) => z.provincias.map((p) => (z.municipios?.[p]?.length ? `${p} (${z.municipios[p].join(', ')})` : p)).join('; ');
  const editarDatos = async (r) => {
    const [nombre, ...resto] = (r.fullName ?? '').split(' ');
    const v = await confirmar('Editar datos', `Corrige los datos de ${r.fullName}. Si cambias el nombre o el apellido, se le crea un usuario nuevo y vuelve a la contraseña inicial (deberá cambiarla al entrar).`, { okTexto: 'Guardar', campos: [
      { name: 'nombre', label: 'Nombre', value: nombre }, { name: 'apellido', label: 'Apellido', value: resto.join(' ') },
      { name: 'telefono', label: 'Teléfono (opcional)', value: r.phone ?? '', type: 'tel', inputmode: 'tel' }, { name: 'correo', label: 'Correo (opcional)', value: r.email ?? '', type: 'email' }] });
    if (!v) return;
    try { const x = await api('POST', `/api/representantes/${r.id}/editar`, v); if (x.usuario) mostrarCredenciales('Nombre cambiado: acceso nuevo', x, () => router()); else router(); } catch (e) { alert(e.fields ? Object.values(e.fields).join(' ') : e.message); }
  };
  const darBaja = async (r) => {
    const m = await confirmar('Dar de baja', `${r.fullName} ya no podrá entrar. Su zona queda libre para otro ${r.position ?? 'representante'} y se anulan sus días de cronograma futuros que no tengan jornada. Su historial (jornadas, viáticos, recetas) se conserva y puedes reactivarlo después.`, { okTexto: 'Dar de baja', pedirMotivo: true });
    if (m == null) return;
    try { const x = await api('POST', `/api/representantes/${r.id}/baja`, { motivo: m }); alert(`${r.fullName} quedó dado de baja.${x.cronogramasAnulados ? ` Se anularon ${x.cronogramasAnulados} día(s) futuros de su cronograma.` : ''}`); router(); } catch (e) { alert(e.fields ? Object.values(e.fields).join(' ') : e.message); }
  };
  const inactivos = ES_GER() ? await api('GET', '/api/representantes/inactivos').then((x) => x.items).catch(() => []) : [];
  const reactivar = async (r) => {
    if (!(await confirmar('Reactivar', `${r.fullName} podrá entrar de nuevo con una contraseña temporal. Revisa su zona después: si otro de su posición ya cubre ese territorio, deberás ajustarla.`, { okTexto: 'Reactivar' }))) return;
    try {
      const x = await api('POST', `/api/representantes/${r.id}/reactivar`);
      mostrarCredenciales('Reactivado', x, () => router());
    } catch (e) { alert(e.message); }
  };
  const bajas = inactivos.length ? h('details', { class: 'tarjeta bajas', style: 'margin-top:1.25rem' }, h('summary', {}, `Dados de baja (${fmtN.format(inactivos.length)})`),
    tabla([{ t: 'Representante', v: (r) => [r.fullName, h('small', { style: 'display:block;color:var(--texto-2)' }, r.position ?? '')] }, { t: 'Usuario', v: (r) => r.username ?? '' },
      { t: '', v: (r) => h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => reactivar(r) }, 'Reactivar') }], inactivos, ['', ''])) : null;
  return vista('Representantes', 'Asigna a cada representante su posición y las provincias o municipios que visita.', seg,
    tabla([{ t: 'Representante', v: (r) => [r.fullName, h('small', { style: 'display:block;color:var(--texto-2)' }, r.position ?? '')] },
      { t: 'Zona', v: (r) => texto(zonas[reps.indexOf(r)]) || h('span', { class: 'chip pendiente' }, 'Sin asignar') },
      ...(planes.some(Boolean) ? [{ t: 'Días en zona / fuera', v: (r) => { const p = planes[reps.indexOf(r)]; return p ? `${fmtN.format(p.diasDentro)} / ${fmtN.format(p.diasFuera)}` : ''; } }] : []),
      { t: '', v: (r) => [GESTION_T() ? h('a', { class: 'btn btn-peq', href: `#configurar?rep=${r.id}` }, 'Configurar todo') : null, GESTION_T() ? h('a', { class: 'btn-sec btn-peq', href: `#representantes?rep=${r.id}` }, texto(zonas[reps.indexOf(r)]) ? 'Editar zona' : 'Asignar zona') : null,
        ES_GER() ? h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => editarDatos(r) }, 'Editar datos') : null,
        ES_GER() ? h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => nuevaClave(r) }, 'Nueva clave') : null,
        ES_GER() ? h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', onclick: () => darBaja(r) }, 'Dar de baja') : null] }], reps, ['Aún no hay representantes activos', 'Regístralos en "Nuevo representante".']), bajas);
};


// ---------------------------------------------------------------- configurar representante: todo en un solo lugar, paso a paso
const PASOS_REP = [['datos', 'Datos'], ['zona', 'Zona de trabajo'], ['vehiculo', 'Vehículo y comida'], ['lugares', 'Establecimientos'], ['medicos', 'Médicos'], ['hoteles', 'Hoteles y noches'], ['cronograma', 'Cronograma'], ['resumen', 'Resumen']];
/** Barra de progreso + control segmentado de pasos. Un paso bloqueado no se puede abrir hasta completar el anterior. */
function barraPasosRep(actual, hechos, maxAbierto, ir) {
  const i0 = PASOS_REP.findIndex(([id]) => id === actual);
  const pct = Math.round(((i0 + 1) / PASOS_REP.length) * 100);
  const botones = PASOS_REP.map(([id, label], i) => {
    const bloqueado = i > maxAbierto; const hecho = hechos.has(id) && id !== actual;
    return h('button', { type: 'button', role: 'tab', class: `asis-paso${hecho ? ' hecho' : ''}${bloqueado ? ' bloqueado' : ''}`, 'aria-selected': String(id === actual), 'aria-disabled': bloqueado ? 'true' : null,
      tabindex: id === actual ? '0' : '-1', title: bloqueado ? 'Completa el paso anterior para abrirlo' : null, onclick: () => { if (!bloqueado && id !== actual) ir(id); } },
    h('span', { class: 'asis-num', 'aria-hidden': 'true' }, hecho ? '✓' : String(i + 1)), h('span', { class: 'asis-txt' }, label));
  });
  const seg = h('div', { class: 'asis-pasos', role: 'tablist', 'aria-label': 'Pasos de la configuración' }, ...botones);
  seg.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const i = botones.indexOf(document.activeElement); if (i < 0) return;
    e.preventDefault(); let j = i;
    do { j = (j + (e.key === 'ArrowRight' ? 1 : -1) + botones.length) % botones.length; } while (j > maxAbierto && j !== i);
    botones[j].focus();
  });
  return h('div', { class: 'asis-barra' },
    h('p', { class: 'asis-texto' }, `Paso ${i0 + 1} de ${PASOS_REP.length}: ${PASOS_REP[i0][1]}`),
    h('div', { class: 'asis-riel', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': 'Avance de la configuración' }, h('span', { style: `width:${pct}%` })),
    seg);
}
/** Botones Atrás / Siguiente del asistente. */
function navPasosRep(paso, ir, { siguiente, textoSiguiente = 'Siguiente', bloqueado = false, motivo = null } = {}) {
  const i = PASOS_REP.findIndex(([id]) => id === paso);
  const sig = PASOS_REP[i + 1];
  const b = sig ? h('button', { class: 'btn', type: siguiente === 'submit' ? 'submit' : 'button', disabled: bloqueado, title: bloqueado ? motivo : null }, textoSiguiente) : null;
  if (b && siguiente !== 'submit') b.addEventListener('click', async () => { if (typeof siguiente === 'function') { b.disabled = true; const ok = await siguiente(); b.disabled = false; if (ok === false) return; } ir(sig[0]); });
  return { nodo: h('div', { class: 'acciones asis-nav' }, i > 0 ? h('button', { class: 'btn-sec', type: 'button', onclick: () => ir(PASOS_REP[i - 1][0]) }, 'Atrás') : null, b, bloqueado && motivo ? h('p', { class: 'hint asis-motivo' }, motivo) : null), boton: b };
}
const SESION_REP = {}; // pasos abiertos por representante en esta sesión
V.configurar = async () => {
  if (!GESTION_T()) return vista('Configurar representante', null, h('div', { class: 'aviso' }, 'Solo la gerencia y la administración configuran representantes.'));
  const rep = param('rep'); const mesP = param('mes'); const mes = /^\d{4}-\d{2}$/.test(mesP ?? '') ? mesP : mesActual();
  const [div, { items: combs }, { item: globales }, { items: reps }] = await Promise.all([division(), api('GET', '/api/viaticos/combustibles'), api('GET', '/api/viaticos/tarifas-publico'), api('GET', '/api/viaticos/representantes')]);
  const r = rep ? reps.find((x) => x.id === rep) : null;
  if (rep && !r) return vista('Configurar representante', null, h('div', { class: 'aviso error' }, 'Ese representante no está activo.'), h('a', { class: 'btn-sec', href: '#representantes' }, 'Volver a representantes'));
  if (!rep && !ES_GER()) return vista('Configurar representante', null, h('div', { class: 'aviso' }, 'Solo la gerencia registra representantes nuevos.'));
  const [zona, pf, todosCron] = rep ? await Promise.all([api('GET', `/api/territorio/zonas/${rep}`).then((x) => x.item), api('GET', `/api/viaticos/perfiles/${rep}`).then((x) => x.item).catch(() => null), api('GET', `/api/cronogramas?representanteId=${rep}`).then((x) => x.items)]) : [null, null, []];
  const diasAprob = todosCron.filter((c) => c.estado === 'aprobado' && c.fecha.startsWith(mes));
  const yaProgramado = todosCron.some((c) => c.estado === 'aprobado'); // ya tiene ruta en algún mes: los pasos de revisión cuentan como hechos
  // Qué está completo y hasta dónde se puede abrir
  const hechos = new Set();
  if (r?.position) hechos.add('datos');
  if (zona?.provincias?.length && pf?.residencia?.provincia) hechos.add('zona');
  if (pf?.vehiculo?.propiedad) hechos.add('vehiculo');
  const ses = (SESION_REP[rep ?? 'nuevo'] ??= new Set());
  for (const x of ses) hechos.add(x);
  if (yaProgramado && hechos.has('vehiculo')) ['lugares', 'medicos', 'hoteles'].forEach((x) => hechos.add(x));
  if (diasAprob.length && hechos.has('vehiculo')) hechos.add('cronograma');
  if (hechos.has('lugares') && r && !['Visitador', 'PVC'].includes(r.position)) hechos.add('medicos'); // los vendedores no tienen cartera de médicos
  if (ses.has('cronograma')) hechos.add('cronograma');
  let maxAbierto = PASOS_REP.findIndex(([id]) => !hechos.has(id)); if (maxAbierto < 0) maxAbierto = PASOS_REP.length - 1;
  const pedido = param('paso'); const iPed = PASOS_REP.findIndex(([id]) => id === pedido);
  const paso = iPed >= 0 && iPed <= maxAbierto ? pedido : PASOS_REP[Math.min(maxAbierto, rep ? maxAbierto : 0)][0];
  const ir = (id) => irA('configurar', { ...(rep ? { rep } : {}), paso: id, mes });
  const titulo = r ? `Configurar a ${r.fullName}` : 'Nuevo representante';
  const sub = 'Todo su territorio en un solo lugar: datos, zona, establecimientos, vehículo, comida, hoteles y cronograma. Al terminar verás el resumen de km y gastos del mes. El salario no forma parte de los viáticos.';
  const barra = barraPasosRep(paso, hechos, maxAbierto, ir);
  const cuerpo = await pasoRep(paso, { rep, r, zona, pf, div, combs, globales, mes, diasAprob, ir, ses });
  return vista(titulo, sub, h('p', { class: 'asis-volver' }, h('a', { href: '#representantes' }, 'Volver a representantes')), barra, ...[cuerpo].flat());
};

/** Borrador del representante nuevo (pasos 1 a 3), se guarda todo junto al crear la cuenta. */
let borradorRep = {};
async function pasoRep(paso, ctx) {
  const { rep, r, zona, pf, div, combs, globales, mes, diasAprob, ir, ses } = ctx;
  const nuevo = !rep; const B = borradorRep;
  if (paso === 'datos') {
    const [n0, ...a0] = (r?.fullName ?? '').split(' ');
    const v = (k, x) => (nuevo ? B[k] ?? '' : x ?? '');
    const pos = campo('posicion', 'Posición', { options: POSICIONES.map((x) => ({ value: x, label: x })), placeholder: 'Elige la posición', value: v('posicion', r?.position) });
    const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Datos del representante'),
      h('p', { class: 'hint' }, nuevo ? 'El sistema crea su usuario y una contraseña temporal cuando termines el paso 3. Al entrar por primera vez, elige su propia contraseña.' : 'Si cambias el nombre o el apellido, se le crea un usuario nuevo y vuelve a la contraseña inicial.'),
      h('div', { class: 'form-fila' }, campo('nombre', 'Nombre', { autocomplete: 'off', value: v('nombre', n0) }), campo('apellido', 'Apellido', { autocomplete: 'off', value: v('apellido', a0.join(' ')) }), pos),
      h('div', { class: 'form-fila' }, campo('telefono', 'Teléfono', { inputmode: 'tel', autocomplete: 'off', value: v('telefono', r?.phone) }, '(opcional)'), campo('correo', 'Correo', { type: 'email', autocomplete: 'off', value: v('correo', r?.email) }, '(opcional: le llega su usuario y el enlace para entrar)')));
    const nav = navPasosRep('datos', ir, { siguiente: 'submit' }); f.append(nav.nodo);
    if (nuevo && B.errores) { const e0 = B.errores; delete B.errores; setTimeout(() => errPaso(f, e0, 'Revisa los campos marcados.'), 0); }
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const g = (k) => f.elements[k].value.trim();
      const err = {};
      if (g('nombre').length < 2) err.nombre = 'Escribe el nombre.';
      if (g('apellido').length < 2) err.apellido = 'Escribe el apellido.';
      if (!g('posicion')) err.posicion = 'Elige la posición.';
      if (Object.keys(err).length) { errPaso(f, err); return; }
      if (nuevo) { Object.assign(B, { nombre: g('nombre'), apellido: g('apellido'), posicion: g('posicion'), telefono: g('telefono'), correo: g('correo') }); ses.add('datos'); ir('zona'); return; }
      const cambio = {}; if (`${g('nombre')} ${g('apellido')}` !== r.fullName) Object.assign(cambio, { nombre: g('nombre'), apellido: g('apellido') });
      if (g('telefono') !== (r.phone ?? '')) cambio.telefono = g('telefono'); if (g('correo') !== (r.email ?? '')) cambio.correo = g('correo');
      const ok = await enviar(f, nav.boton, async () => {
        let x = {}; if (Object.keys(cambio).length) x = await api('POST', `/api/representantes/${rep}/editar`, cambio);
        if (g('posicion') !== r.position && zona?.provincias?.length) await api('POST', `/api/territorio/zonas/${rep}`, { provincias: zona.provincias, municipios: zona.municipios ?? {}, posicion: g('posicion') });
        return x;
      });
      if (!ok) return;
      ses.add('datos');
      if (ok.usuario) mostrarCredenciales('Nombre cambiado: acceso nuevo', ok, () => ir('zona')); else ir('zona');
    });
    return f;
  }
  if (paso === 'zona') {
    const res = residenciaCampos(div, nuevo ? B.residencia : pf?.residencia);
    const puntoSalida = campoPuntoSalida(nuevo ? B.residencia : pf?.residencia, res);
    const provs = h('div', { class: 'provincias provincias-zona' }, filasZona(div, nuevo ? B.zona : zona));
    const posicion = nuevo ? B.posicion : r.position;
    const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Dónde vive y dónde trabaja'),
      h('h3', { class: 'subtitulo-form' }, 'Dónde vive'), h('p', { class: 'hint' }, 'De aquí sale y aquí regresa cada día: con esto se calculan los km.'),
      h('div', { class: 'form-fila' }, res.fp, res.fm),
      puntoSalida.nodo,
      h('h3', { class: 'subtitulo-form' }, 'Provincias y municipios que trabajará'),
      h('p', { class: 'hint' }, `Con esto se conectan sus farmacias, hospitales, clínicas, UNAP y hoteles. Si solo trabaja algunos municipios, abre la provincia y márcalos. Lo marcado en gris ya lo cubre otro ${posicion ?? 'representante'} de la misma posición.`),
      h('p', { class: 'error', dataset: { for: 'provincias' } }), h('p', { class: 'error', dataset: { for: 'municipios' } }), provs);
    marcarOcupadas(provs, posicion, rep);
    const nav = navPasosRep('zona', ir, { siguiente: 'submit' }); f.append(nav.nodo);
    if (nuevo && B.errores) { const e0 = B.errores; delete B.errores; setTimeout(() => errPaso(f, e0, 'Revisa los campos marcados.'), 0); }
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const z = zonaDeForm(f); const pto = puntoSalida.leer();
      const residencia = { provincia: res.sp.value, municipio: res.sm.value, direccion: f.elements['residencia.direccion'].value.trim(), lat: pto.lat ?? null, lng: pto.lng ?? null };
      const err = {};
      if (pto.error) err['residencia.coordenadas'] = pto.error;
      if (!residencia.provincia) err['residencia.provincia'] = 'Elige la provincia donde vive.'; else if (!residencia.municipio) err['residencia.municipio'] = 'Elige el municipio donde vive.';
      if (!z.provincias.length) err.provincias = 'Elige al menos una provincia que trabajará.';
      if (Object.keys(err).length) { errPaso(f, err); return; }
      if (nuevo) { B.residencia = residencia; B.zona = z; ses.add('zona'); ir('vehiculo'); return; }
      const ok = await enviar(f, nav.boton, async () => {
        await api('POST', `/api/territorio/zonas/${rep}`, { ...z, posicion: r.position });
        // La residencia vive en el perfil de viático: si ya hay perfil, se actualiza solo la residencia.
        if (pf?.vehiculo) await api('POST', `/api/viaticos/perfiles/${rep}`, { ...perfilBody(pf), residencia });
        else ctx.ses.residencia = residencia;
        return true;
      });
      if (ok) { ses.add('zona'); ir('vehiculo'); }
    });
    return f;
  }
  if (paso === 'vehiculo') {
    const base = nuevo ? B.perfil ?? null : pf;
    const veh = formularioVehiculo(base, combs, globales, nuevo ? B.posicion : r.position);
    const comida = camposComida(base);
    const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Vehículo, comida y tope'),
      veh.el,
      h('h3', { class: 'subtitulo-form' }, 'Comida por día'), comida.nodo,
      h('h3', { class: 'subtitulo-form' }, 'Reembolso y tope'),
      h('div', { class: 'form-fila' },
        h('div', { class: 'solo-vehiculo' }, campo('reembolsoPorKm', 'Reembolso por km RD$', { type: 'number', min: 0, step: 0.01, inputmode: 'decimal', value: base?.reembolsoPorKm ?? '' }, '(solo vehículo propio; reemplaza al combustible)')),
        campo('topeCombustible', 'Tope mensual de combustible o transporte RD$', { type: 'number', min: 0, step: 0.01, inputmode: 'decimal', value: base?.topeCombustible ?? '' }, '(vacío = tope global)')));
    const sincronizar = () => f.querySelectorAll('.solo-vehiculo').forEach((x) => { x.hidden = !veh.tiene(); });
    veh.el.addEventListener('change', sincronizar); sincronizar();
    const nav = navPasosRep('vehiculo', ir, { siguiente: 'submit', textoSiguiente: nuevo ? 'Crear representante y seguir' : 'Guardar y seguir' }); f.append(nav.nodo);
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); const g = (k) => f.elements[k].value;
      const cm = comida.leer();
      const extra = { tarifaAlimentacion: veh.tiene() && !cm.comidaDesglose ? cm.tarifaAlimentacion : '', comidaDesglose: cm.comidaDesglose, reembolsoPorKm: veh.tiene() ? g('reembolsoPorKm') : '', topeCombustible: g('topeCombustible') };
      if (nuevo) {
        const body = { nombre: B.nombre, apellido: B.apellido, posicion: B.posicion, telefono: B.telefono, correo: B.correo, residencia: B.residencia, ...B.zona, ...veh.valores(f), ...extra };
        let x = null; const txt = nav.boton.textContent; nav.boton.disabled = true; nav.boton.textContent = 'Creando…';
        try { x = await api('POST', '/api/representantes', body); }
        catch (err) {
          const k = Object.keys(err.fields ?? {});
          const aDatos = k.some((c) => ['nombre', 'apellido', 'posicion', 'telefono', 'correo'].includes(c));
          const aZona = k.some((c) => c.startsWith('residencia') || ['provincias', 'municipios'].includes(c));
          if (aDatos || aZona) { B.errores = err.fields; ses.delete(aDatos ? 'datos' : 'zona'); ir(aDatos ? 'datos' : 'zona'); return; }
          errPaso(f, err.fields, err.message); return;
        } finally { nav.boton.disabled = false; nav.boton.textContent = txt; }
        borradorRep = {}; SESION_REP[x.representante.id] = new Set(['datos', 'zona', 'vehiculo']);
        mostrarCredenciales(`${x.representante.nombre} quedó registrado`, { ...x, usuario: x.representante.usuario }, () => irA('configurar', { rep: x.representante.id, paso: 'lugares', mes }));
        return;
      }
      const residencia = pf?.residencia ?? ses.residencia;
      if (!residencia) { ir('zona'); return; }
      const ok = await enviar(f, nav.boton, () => api('POST', `/api/viaticos/perfiles/${rep}`, { residencia, ...veh.valores(f), ...extra }));
      if (ok) { ses.add('vehiculo'); ir('lugares'); }
    });
    return f;
  }
  if (paso === 'lugares') {
    const TIP = { farmacia: 'Farmacia', hospital: 'Hospital', clinica: 'Clínica', unap: 'UNAP', cpn: 'Primer nivel', diagnostico: 'Centro diagnóstico', consultorio: 'Consultorio' };
    const uni = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'es'));
    const cont = h('div', { class: 'asis-lista', 'aria-live': 'polite' }); const sel = new Set(); let deshacer = null; let abierto = false;
    const nav = navPasosRep('lugares', ir, { siguiente: () => { ses.add('lugares'); } });
    const nombreRep = r?.fullName ?? 'el representante';
    const cambiar = async (cuerpo, hecho) => {
      try { await api('POST', `/api/territorio/zonas/${rep}/excluidos`, cuerpo); }
      catch (e) { alert(e.message); return; }
      deshacer = hecho ? { texto: hecho, cuerpo: cuerpo.quitar ? { volver: cuerpo.quitar } : { quitar: cuerpo.volver } } : null;
      sel.clear(); await pintar();
    };
    const quitar = (ids) => cambiar({ quitar: ids }, `${fmtN.format(ids.length)} lugar(es) quitado(s) de la ruta de ${nombreRep}.`);
    // Plan de ruta del mes (o del siguiente o el anterior): sus municipios deciden qué lugares entran a la ruta.
    const mesesPlan = (() => { const [y, m] = (mes || mesActual()).split('-').map(Number); const f = (d) => new Date(Date.UTC(y, m - 1 + d, 15)).toISOString().slice(0, 7); return [f(0), f(1), f(-1)]; })();
    let planRep = null;
    for (const mm of mesesPlan) {
      const x = (await api('GET', `/api/planes-ruta?mes=${mm}`).catch(() => ({ items: [] }))).items.find((i) => i.representanteId === rep);
      if (x?.plan) { planRep = (await api('GET', `/api/planes-ruta/${x.plan.id}?mes=${mm}`).catch(() => ({ item: null }))).item; if (planRep) break; }
    }
    const tarjetaPlan = (todos, fuera) => {
      if (!planRep) return h('div', { class: 'tarjeta asis-plan' }, h('h2', {}, 'Llenar con su plan de ruta'),
        h('p', { class: 'hint' }, 'Todavía no tiene plan de ruta. Cuando lo importes, aquí podrás dejar en su ruta solo los lugares de los municipios que visita.'),
        yo.role === 'administrador' ? h('div', { class: 'acciones' }, h('a', { class: 'btn-sec btn-peq', href: `#planRuta?mes=${mesesPlan[0]}` }, 'Ir a Plan de ruta')) : null);
      const clave = (pv, mu) => `${pv}|${mu}`;
      const munis = new Map();
      for (const d of planRep.dias) for (const t of [d.am, d.pm, ...(d.extra ?? [])]) if (t?.municipio) munis.set(clave(t.provincia, t.municipio), t);
      const dentro = (x) => munis.has(clave(x.provincia, x.municipio));
      const entran = fuera.filter(dentro); const salen = todos.filter((x) => !dentro(x));
      const conLugares = new Set([...todos, ...fuera].filter(dentro).map((x) => clave(x.provincia, x.municipio)));
      const sinLugares = [...munis.values()].filter((t) => !conLugares.has(clave(t.provincia, t.municipio)));
      const quedan = todos.length - salen.length + entran.length;
      const b = h('button', { class: 'btn', type: 'button', disabled: !entran.length && !salen.length }, 'Llenar con su plan de ruta');
      b.addEventListener('click', async () => {
        if (!(await confirmar('Llenar con su plan de ruta', `Quedarán en su ruta ${fmtN.format(quedan)} lugar(es) de los ${fmtN.format(munis.size)} municipios del plan: entran ${fmtN.format(entran.length)} y salen ${fmtN.format(salen.length)}. Nada se borra del catálogo y puedes deshacerlo.`, { okTexto: 'Llenar' }))) return;
        b.disabled = true; b.textContent = 'Aplicando…';
        const q = salen.map((x) => x.id); const v = entran.map((x) => x.id);
        try {
          avisosEnPausa = true;
          for (let i = 0; i < Math.max(q.length, v.length); i += 900) await api('POST', `/api/territorio/zonas/${rep}/excluidos`, { quitar: q.slice(i, i + 900), volver: v.slice(i, i + 900) });
          avisosEnPausa = false;
          aviso(`Listo: ${fmtN.format(quedan)} lugar(es) en su ruta, según su plan de ruta.`);
          deshacer = { texto: `Ruta llenada con su plan de ruta: entraron ${fmtN.format(v.length)} y salieron ${fmtN.format(q.length)}.`, cuerpo: { quitar: v, volver: q } };
          sel.clear(); await pintar();
        } catch (e) { avisosEnPausa = false; aviso(e.message, 'error'); b.disabled = false; b.textContent = 'Llenar con su plan de ruta'; }
      });
      return h('div', { class: 'tarjeta asis-plan' }, h('h2', {}, 'Llenar con su plan de ruta'),
        h('p', {}, `Su plan de ruta (${planRep.estado === 'aprobado' ? 'aprobado' : 'borrador'}, rige desde ${mesLargo(planRep.vigenteDesde ?? planRep.mes)}) pasa por ${fmtN.format(munis.size)} municipio(s): ${[...munis.values()].map((t) => t.municipio).join(', ')}.`),
        entran.length || salen.length
          ? h('p', { class: 'hint' }, `Con un clic quedan en su ruta los ${fmtN.format(quedan)} lugar(es) de esos municipios: entran ${fmtN.format(entran.length)} que estaban quitados y salen ${fmtN.format(salen.length)} de otros municipios.`)
          : h('p', { class: 'hint' }, 'Su ruta ya coincide con su plan de ruta.'),
        sinLugares.length ? h('div', { class: 'aviso' }, `Sin lugares registrados en: ${sinLugares.map((t) => t.municipio).join(', ')}. Búscalos abajo en Google Maps, o revisa en "Zona de trabajo" que esos municipios estén en su zona.`) : null,
        h('div', { class: 'acciones' }, b));
    };
    const volver = (ids) => cambiar({ volver: ids }, `${fmtN.format(ids.length)} lugar(es) agregado(s) de nuevo a su ruta.`);
    async function pintar() {
      let lz; try { lz = await api('GET', `/api/territorio/zonas/${rep}/lugares`); } catch (e) { cont.replaceChildren(h('div', { class: 'aviso error' }, e.message)); return; }
      const todos = [...lz.farmacias.map((x) => ({ ...x, tipo: 'farmacia' })), ...lz.establecimientos].sort((a, b) => a.municipio.localeCompare(b.municipio, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
      const fuera = (lz.excluidos ?? []).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
      if (nav.boton) { nav.boton.disabled = !todos.length; nav.boton.title = todos.length ? '' : 'Agrega al menos un lugar a su ruta para seguir.'; }
      const porTipo = Object.entries(todos.reduce((m, x) => ((m[x.tipo] = (m[x.tipo] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
      let vistos = [];
      const todosVis = h('input', { type: 'checkbox', 'aria-label': 'Marcar todos los lugares que se ven' });
      const bMarc = h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', disabled: true });
      const bTodos = h('button', { class: 'btn-sec btn-peq', type: 'button' });
      const contar = () => {
        const n = vistos.filter((x) => sel.has(x.id)).length;
        todosVis.checked = n > 0 && n === vistos.length; todosVis.indeterminate = n > 0 && n < vistos.length;
        bMarc.disabled = !sel.size; bMarc.textContent = sel.size ? `Quitar ${fmtN.format(sel.size)} marcado(s)` : 'Quitar marcados';
        bTodos.textContent = `Quitar todos los que se ven (${fmtN.format(vistos.length)})`; bTodos.disabled = !vistos.length;
      };
      todosVis.addEventListener('change', () => { vistos.forEach((x) => (todosVis.checked ? sel.add(x.id) : sel.delete(x.id))); cont.querySelectorAll('input[data-lugar]').forEach((c) => { c.checked = sel.has(c.dataset.lugar); }); contar(); });
      bMarc.addEventListener('click', () => quitar([...sel]));
      bTodos.addEventListener('click', async () => {
        if (!(await confirmar('Quitar todos', `${fmtN.format(vistos.length)} lugar(es) saldrán de la ruta de ${nombreRep}: de su propuesta de cronograma y de su meta de visitas. Siguen en el catálogo y en la zona de los demás. Puedes deshacerlo.`, { okTexto: `Quitar ${fmtN.format(vistos.length)}` }))) return;
        quitar(vistos.map((x) => x.id));
      });
      const cols = [
        { t: '', v: (x) => h('input', { type: 'checkbox', 'data-lugar': x.id, checked: sel.has(x.id), 'aria-label': `Marcar ${x.nombre}`, onchange: (e) => { e.target.checked ? sel.add(x.id) : sel.delete(x.id); contar(); } }) },
        { t: 'Lugar', v: (x) => conFoto(x, [x.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, x.direccion ?? '')]) }, { t: 'Tipo', v: (x) => TIP[x.tipo] ?? x.tipo },
        { t: 'Municipio', v: (x) => `${x.municipio}, ${x.provincia}` }, { t: 'Ubicación', v: (x) => (x.lat == null ? h('span', { class: 'chip pendiente' }, 'Sin ubicación') : 'Sí') },
        { t: '', v: (x) => h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => quitar([x.id]) }, 'Quitar') }];
      const campos = [
        { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Nombre o dirección', valor: (x) => `${x.nombre} ${x.direccion ?? ''}` },
        { id: 'mun', etiqueta: 'Municipios', tipo: 'opciones', plural: 'municipios', opciones: uni(todos.map((x) => x.municipio)), valor: (x) => x.municipio },
        { id: 'tipo', etiqueta: 'Tipos', tipo: 'opciones', plural: 'tipos', opciones: uni(todos.map((x) => x.tipo)).map((t) => ({ value: t, label: TIP[t] ?? t })), valor: (x) => x.tipo },
      ];
      const lista = todos.length ? listaFiltrada(`asis-lugares-${rep}`, todos, campos, (vs, activos) => {
        vistos = vs; contar();
        return h('div', {}, h('div', { class: 'lote-barra asis-lote' }, h('label', { class: 'check' }, todosVis, h('span', {}, 'Marcar los que se ven')), bMarc, bTodos),
          tabla(cols, vs, activos ? ['Ningún lugar con estos filtros', 'Cambia o limpia los filtros.'] : ['', ''], { porPagina: 15 }));
      }) : h('div', { class: 'tarjeta vacio' }, h('strong', {}, fuera.length ? 'Quitaste todos los lugares de su ruta' : 'Su zona no tiene lugares'), fuera.length ? 'Vuelve a agregar los que visitará en "Quitados de su ruta" o búscalos abajo.' : 'Búscalos abajo en Google Maps.');
      const quitados = fuera.length ? h('details', { class: 'tarjeta asis-quitados', open: abierto || !todos.length, ontoggle: (e) => { abierto = e.target.open; } }, h('summary', {}, `Quitados de su ruta (${fmtN.format(fuera.length)})`),
        h('div', { class: 'asis-quitados-cabeza' }, h('p', { class: 'hint' }, 'No entran en su cronograma ni en su meta de visitas. Siguen en el catálogo. Filtra, marca los que visitará y agrégalos.')),
        listaMarcable({ clave: `asis-quitados-${rep}`, filas: fuera, verbo: 'Agregar', accion: (ids) => volver(ids),
          campos: [{ id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Nombre o dirección', valor: (x) => `${x.nombre} ${x.direccion ?? ''}` },
            { id: 'mun', etiqueta: 'Municipios', tipo: 'opciones', plural: 'municipios', opciones: uni(fuera.map((x) => x.municipio)), valor: (x) => x.municipio },
            { id: 'tipo', etiqueta: 'Tipos', tipo: 'opciones', plural: 'tipos', opciones: uni(fuera.map((x) => x.tipo)).map((t) => ({ value: t, label: TIP[t] ?? t })), valor: (x) => x.tipo }],
          cols: [{ t: 'Lugar', v: (x) => [x.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, x.direccion ?? '')] }, { t: 'Tipo', v: (x) => TIP[x.tipo] ?? x.tipo }, { t: 'Municipio', v: (x) => `${x.municipio}, ${x.provincia}` },
            { t: '', v: (x) => h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => volver([x.id]) }, 'Volver a agregar') }] })) : null;
      cont.replaceChildren(...[
        tarjetaPlan(todos, fuera),
        deshacer ? h('div', { class: 'asis-deshacer', role: 'status' }, h('span', {}, deshacer.texto), h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => cambiar(deshacer.cuerpo, null) }, 'Deshacer')) : null,
        h('div', { class: 'tarjeta' }, h('h2', {}, `Establecimientos que visitará (${fmtN.format(todos.length)})`),
          h('p', { class: 'hint' }, 'Son los lugares de su zona que entran a su cronograma y a su meta de visitas. Quitar aquí lo saca solo de su ruta: no se borra del catálogo ni de la zona de los demás.'),
          porTipo.length ? h('div', { class: 'asis-chips' }, porTipo.map(([t, n]) => h('span', { class: 'asis-chip' }, h('strong', {}, fmtN.format(n)), ` ${TIP[t] ?? t}`))) : null, lista),
        quitados].filter(Boolean));
    }
    await pintar();
    const zprov = zona?.provincias ?? [];
    const buscador = await buscadorGoogle([['farmacia', 'Farmacias'], ['clinica', 'Clínicas'], ['hospital', 'Hospitales'], ['unap', 'UNAP'], ['cpn', 'Centros de primer nivel'], ['diagnostico', 'Centros diagnósticos'], ['consultorio', 'Consultorios']], () => pintar(),
      { provincias: zprov, municipios: Object.fromEntries(zprov.map((p) => [p, zona.municipios?.[p]?.length ? zona.municipios[p] : div.municipios[p]])), titulo: 'Buscar y agregar lugares', nota: 'Busca en Google Maps dentro de su zona y agrega con un clic: entra al catálogo y a su ruta. Si ya está registrado pero lo quitaste, vuélvelo a agregar en "Quitados de su ruta".' });
    return [cont, buscador, nav.nodo];
  }
  if (paso === 'medicos') return pasoMedicosRep({ rep, r, ir, ses });
  if (paso === 'hoteles') {
    const provs = zona?.provincias ?? [];
    const puedeEditar = ES_GER();
    const reqs = (await api('GET', '/api/hoteles/requisitos')).items;
    const cont = h('div', { class: 'asis-lista', 'aria-live': 'polite' }); const sel = new Set(); let deshacer = null; let abierto = false;
    const nav = navPasosRep('hoteles', ir, { siguiente: () => { ses.add('hoteles'); } });
    const enZona = (x) => !zona.municipios?.[x.provincia]?.length || zona.municipios[x.provincia].includes(x.municipio);
    const lote = async (ids, estado, hecho) => {
      try { await api('POST', '/api/hoteles/lote', { ids, estado }); } catch (e) { alert(e.message); return; }
      deshacer = hecho ? { texto: hecho, ids, estado: estado === 'inactivo' ? 'activo' : 'inactivo' } : null; sel.clear(); await pintar();
    };
    const quitar = (ids) => lote(ids, 'inactivo', `${fmtN.format(ids.length)} hotel(es) quitado(s): ya no se usan para las noches fuera.`);
    const volver = (ids) => lote(ids, 'activo', `${fmtN.format(ids.length)} hotel(es) se vuelven a usar.`);
    async function pintar() {
      const [listas, recs] = await Promise.all([Promise.all(provs.map((p) => api('GET', `/api/hoteles?provincia=${encodeURIComponent(p)}`).then((x) => x.items).catch(() => []))),
        Promise.all(provs.map((p) => api('GET', `/api/hoteles/recomendado?provincia=${encodeURIComponent(p)}`).then((x) => x.item).catch(() => null)))]);
      const todos = listas.flat().filter(enZona);
      const hs = todos.filter((x) => x.estado !== 'inactivo'); const fuera = todos.filter((x) => x.estado === 'inactivo');
      const recIds = new Set(recs.map((x) => x?.hotel?.id).filter(Boolean));
      let vistos = [];
      const todosVis = h('input', { type: 'checkbox', 'aria-label': 'Marcar todos los hoteles que se ven' });
      const bMarc = h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', disabled: true });
      const bTodos = h('button', { class: 'btn-sec btn-peq', type: 'button' });
      const contar = () => {
        const n = vistos.filter((x) => sel.has(x.id)).length;
        todosVis.checked = n > 0 && n === vistos.length; todosVis.indeterminate = n > 0 && n < vistos.length;
        bMarc.disabled = !sel.size; bMarc.textContent = sel.size ? `Quitar ${fmtN.format(sel.size)} marcado(s)` : 'Quitar marcados';
        bTodos.textContent = `Quitar todos los que se ven (${fmtN.format(vistos.length)})`; bTodos.disabled = !vistos.length;
      };
      todosVis.addEventListener('change', () => { vistos.forEach((x) => (todosVis.checked ? sel.add(x.id) : sel.delete(x.id))); cont.querySelectorAll('input[data-hotel]').forEach((c) => { c.checked = sel.has(c.dataset.hotel); }); contar(); });
      bMarc.addEventListener('click', () => quitar([...sel]));
      bTodos.addEventListener('click', async () => { if (await confirmar('Quitar todos', `${fmtN.format(vistos.length)} hotel(es) dejarán de usarse para las noches fuera. Su historial se conserva y puedes deshacerlo.`, { okTexto: `Quitar ${fmtN.format(vistos.length)}` })) quitar(vistos.map((x) => x.id)); });
      const precio = (x) => {
        if (!puedeEditar) return Number(x.precioNoche) > 0 ? RD(x.precioNoche) : h('span', { class: 'chip pendiente' }, 'Sin precio');
        const i = h('input', { type: 'number', min: 1, step: 0.01, inputmode: 'decimal', class: 'precio-celda', value: x.precioNoche ?? '', placeholder: 'Sin precio', 'aria-label': `Precio por noche de ${x.nombre} en RD$` });
        const ok = h('small', { class: 'precio-ok', 'aria-live': 'polite' });
        i.addEventListener('change', async () => {
          ok.textContent = 'Guardando…';
          try { await api('POST', `/api/hoteles/${x.id}`, { precioNoche: i.value || null }); x.precioNoche = i.value ? Number(i.value) : null; ok.textContent = 'Guardado'; setTimeout(() => { ok.textContent = ''; }, 2500); }
          catch (e) { ok.textContent = ''; alert(e.message); i.value = x.precioNoche ?? ''; }
        });
        return h('div', { class: 'precio-caja' }, h('span', { 'aria-hidden': 'true' }, 'RD$'), i, ok, x.itbis ? h('small', { class: 'precio-desayuno' }, `+ ITBIS: ${RD(x.precioFinal)} por noche`) : null, x.desayunoIncluido ? h('small', { class: 'precio-desayuno' }, x.valorDesayuno ? `Con desayuno (${RD(x.valorDesayuno)})` : 'Con desayuno') : null);
      };
      const estadoReq = (x) => x.cumple ? h('span', { class: 'chip validado' }, 'Cumple todo') : h('span', { class: 'chip pendiente', title: (x.faltan ?? []).map((k) => reqs.find((q) => q.value === k)?.label ?? k).join(', ') }, `Faltan ${fmtN.format(x.faltan?.length ?? reqs.length)} requisito(s)`);
      const cols = [
        ...(puedeEditar ? [{ t: '', v: (x) => h('input', { type: 'checkbox', 'data-hotel': x.id, checked: sel.has(x.id), 'aria-label': `Marcar ${x.nombre}`, onchange: (e) => { e.target.checked ? sel.add(x.id) : sel.delete(x.id); contar(); } }) }] : []),
        { t: 'Hotel', v: (x) => conFoto(x, [h('span', {}, x.nombre, recIds.has(x.id) ? h('span', { class: 'chip ok', style: 'margin-left:.4rem' }, 'Recomendado') : null), h('small', { style: 'display:block;color:var(--texto-2)' }, [x.telefono, x.direccion].filter(Boolean).join('. '))]) },
        { t: 'Municipio', v: (x) => `${x.municipio}, ${x.provincia}` },
        { t: 'Precio por noche', v: precio }, { t: 'Requisitos', v: estadoReq },
        ...(puedeEditar ? [{ t: '', v: (x) => h('div', { class: 'acciones-fila' }, h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => { if (await editarHotel(x, reqs)) pintar(); } }, 'Editar'), h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => quitar([x.id]) }, 'Quitar')) }] : []),
      ];
      const campos = [
        { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Nombre, teléfono o dirección', valor: (x) => `${x.nombre} ${x.telefono ?? ''} ${x.direccion ?? ''}` },
        { id: 'mun', etiqueta: 'Municipios', tipo: 'opciones', plural: 'municipios', opciones: [...new Set(hs.map((x) => x.municipio))].sort((a, b) => a.localeCompare(b, 'es')), valor: (x) => x.municipio },
        { id: 'precio', etiqueta: 'Precio', tipo: 'opciones', opciones: [{ value: 'con', label: 'Con precio' }, { value: 'sin', label: 'Sin precio' }], valor: (x) => (Number(x.precioNoche) > 0 ? 'con' : 'sin') },
      ];
      const lista = hs.length ? listaFiltrada(`asis-hoteles-${rep}`, hs, campos, (vs, activos) => {
        vistos = vs; contar();
        return h('div', {}, puedeEditar ? h('div', { class: 'lote-barra asis-lote' }, h('label', { class: 'check' }, todosVis, h('span', {}, 'Marcar los que se ven')), bMarc, bTodos) : null,
          tabla(cols, vs, activos ? ['Ningún hotel con estos filtros', 'Cambia o limpia los filtros.'] : ['', ''], { porPagina: 10 }));
      }) : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay hoteles en uso en su zona'), 'Si nunca duerme fuera, puedes seguir. Para agregar uno, búscalo abajo.');
      const quitados = fuera.length && puedeEditar ? h('details', { class: 'tarjeta asis-quitados', open: abierto, ontoggle: (e) => { abierto = e.target.open; } }, h('summary', {}, `Hoteles que no se usan (${fmtN.format(fuera.length)})`),
        h('div', { class: 'asis-quitados-cabeza' }, h('p', { class: 'hint' }, 'No se usan para las noches fuera. Su historial se conserva.')),
        listaMarcable({ clave: `asis-hq-${rep}`, filas: fuera, verbo: 'Volver a usar', accion: (ids) => volver(ids),
          campos: [{ id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Nombre o teléfono', valor: (x) => `${x.nombre} ${x.telefono ?? ''}` },
            { id: 'mun', etiqueta: 'Municipios', tipo: 'opciones', plural: 'municipios', opciones: [...new Set(fuera.map((x) => x.municipio))].sort((a, b) => a.localeCompare(b, 'es')), valor: (x) => x.municipio }],
          cols: [{ t: 'Hotel', v: (x) => x.nombre }, { t: 'Municipio', v: (x) => `${x.municipio}, ${x.provincia}` }, { t: 'Precio', num: true, v: (x) => (Number(x.precioNoche) > 0 ? RD(x.precioNoche) : '') },
            { t: '', v: (x) => h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => volver([x.id]) }, 'Volver a usar') }] })) : null;
      cont.replaceChildren(...[
        deshacer ? h('div', { class: 'asis-deshacer', role: 'status' }, h('span', {}, deshacer.texto), h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => lote(deshacer.ids, deshacer.estado, null) }, 'Deshacer')) : null,
        h('div', { class: 'tarjeta' }, h('h2', {}, `Hoteles de su zona (${fmtN.format(hs.length)})`),
          h('p', { class: 'hint' }, 'Cuando un día del cronograma está marcado "duerme fuera", la noche entra al presupuesto con el hotel recomendado de esa provincia: el más económico con precio confirmado que cumple todos los requisitos. Si ninguno cumple, se usa el precio de referencia.'),
          h('dl', { class: 'rejilla' }, provs.map((p, i) => h('div', { class: 'cifra' }, h('dt', {}, `Recomendado en ${p}`), h('dd', {}, recs[i]?.hotel ? `${recs[i].hotel.nombre}, ${RD(recs[i].hotel.precioFinal ?? recs[i].hotel.precioNoche)}` : 'Sin hotel confirmado')))),
          recs.some((x) => !x) && puedeEditar ? h('p', { class: 'hint' }, 'Para tener recomendado, escribe el precio y marca los requisitos con "Editar".') : null, lista),
        quitados].filter(Boolean));
    }
    await pintar();
    const zm = Object.fromEntries(provs.map((p) => [p, zona.municipios?.[p]?.length ? zona.municipios[p] : div.municipios[p]]));
    const buscador = puedeEditar ? await buscadorGoogle([['hotel', 'Hoteles']], () => pintar(), { provincias: provs, municipios: zm, titulo: 'Buscar y agregar hoteles', nota: 'Busca en Google Maps dentro de su zona y agrega con un clic. Después escribe su precio y marca los requisitos.' }) : null;
    const noches = await nochesFueraRep({ rep, zona, div, mes, alCambiarMes: (m) => history.replaceState(null, '', `#configurar?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(location.hash.split('?')[1])), mes: m })}`) });
    return [noches, cont, buscador, nav.nodo];
  }
  if (paso === 'cronograma') {
    const esAdmin = yo.role === 'administrador';
    const sig = (() => { const [y, m] = mesActual().split('-').map(Number); const d = new Date(Date.UTC(y, m, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; })();
    const meses = [[mesActual(), `Este mes (${nombreMesLargo(mesActual())})`], [sig, `Próximo mes (${nombreMesLargo(sig)})`]];
    if (!meses.some(([m]) => m === mes)) meses.push([mes, nombreMesLargo(mes)]);
    const segMes = segmentos('Mes del cronograma', meses, mes, (m) => irA('configurar', { rep, paso: 'cronograma', mes: m }));
    const recargar = () => { ses.add('cronograma'); router(); };
    const nav = navPasosRep('cronograma', ir, { siguiente: () => { ses.add('cronograma'); }, textoSiguiente: 'Ver resumen', bloqueado: !diasAprob.length && esAdmin, motivo: 'Aprueba al menos un día del cronograma de este mes para ver el resumen.' });
    const nLug = diasAprob.reduce((n, c) => n + c.lugares.length, 0); const nNoche = diasAprob.filter((c) => c.duermeFuera).length;
    const partes = [h('div', { class: 'asis-mes' }, h('span', { class: 'asis-mes-etq' }, 'Mes'), segMes),
      h('div', { class: 'tarjeta' }, h('h2', {}, `Días aprobados en ${nombreMesLargo(mes)} (${fmtN.format(diasAprob.length)})`),
        diasAprob.length ? [h('p', { class: 'hint' }, `${fmtN.format(nLug)} visitas programadas${nNoche ? ` y ${fmtN.format(nNoche)} noche(s) fuera` : ''}. Marca las noches que duerme fuera: entran al presupuesto con el hotel elegido o el recomendado de esa provincia.`),
          h('p', { class: 'hint' }, 'También puedes poner noches fuera en días sin cronograma en el paso ', h('a', { href: `#configurar?rep=${rep}&paso=hoteles&mes=${mes}` }, 'Hoteles y noches'), '.'),
          await nochesFuera(diasAprob, recargar)]
          : h('p', { class: 'hint' }, esAdmin ? 'Aún no tiene días este mes. Copia la ruta del mes anterior o deja que el sistema la proponga; revisas y apruebas.' : 'Aún no tiene días este mes. El administrador programa y aprueba el cronograma.'))];
    if (esAdmin) partes.push(h('div', { class: 'asis-dos' }, await propuestaMes(rep, mes, div, recargar, r?.position), copiarMes(rep, mes, div, recargar)));
    if (!esAdmin && !diasAprob.length) partes.push(h('div', { class: 'aviso' }, 'Sin cronograma, el resumen no tendrá km ni gastos del mes.'));
    partes.push(nav.nodo);
    return partes;
  }
  // ---- resumen
  const [{ calculo: c, guardado: p }, av] = await Promise.all([api('GET', `/api/viaticos/presupuesto?representanteId=${rep}&mes=${mes}`), api('GET', `/api/metas/avance?mes=${mes}&representanteId=${rep}`).catch(() => ({ items: [] }))]);
  const lz = await api('GET', `/api/territorio/zonas/${rep}/lugares`).catch(() => ({ farmacias: [], establecimientos: [] }));
  const v = pf?.vehiculo ?? {};
  const s = c?.supuestos ?? {};
  const pub = v.propiedad === 'ninguno';
  const det = c?.detalle ?? {};
  const cifra = (t, val, extra) => h('div', { class: `cifra${extra ? ' destacada' : ''}` }, h('dt', {}, t), h('dd', {}, val));
  const fila = (t, val) => [h('dt', {}, t), h('dd', {}, val || '—')];
  const zonaTxt = (zona?.provincias ?? []).map((pr) => (zona.municipios?.[pr]?.length ? `${pr} (${zona.municipios[pr].join(', ')})` : pr)).join('; ');
  const vehTxt = pub ? 'Transporte público' : [v.propiedad === 'propio' ? 'Propio' : 'Asignado por FERSUAZ', [v.marca, v.modelo, v.anio].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const rend = v.rendimiento ? `${fmtN.format(v.rendimiento)} km por galón${v.rendimientoFuente === 'epa' ? ' (EPA)' : ''}` : '';
  const metas = av.items?.[0]?.metricas ?? [];
  const diasMes = (s.semanas ?? []).reduce((n, w) => n + (w.dias || 0), 0) || (s.jornadas ?? 0);
  const bloques = [];
  if (c?.faltan?.length) bloques.push(h('div', { class: 'aviso' }, h('strong', {}, 'Para calcular todo falta: '), c.faltan.join(' ')));
  for (const a of c?.avisos ?? []) bloques.push(h('div', { class: 'aviso' }, a));
  bloques.push(h('div', { class: 'tarjeta asis-resumen' }, h('h2', {}, `Viáticos estimados de ${nombreMesLargo(mes)}`),
    h('dl', { class: 'rejilla' },
      pub ? cifra('Transporte', RD(det.transporte ?? 0)) : [cifra('Km a recorrer', `${fmtN.format(s.km ?? 0)} km`), cifra('Combustible', RD(det.combustible ?? 0))],
      cifra('Comida', RD(det.alimentacion ?? 0)), cifra('Hoteles', RD(det.hospedaje ?? 0)),
      ((det.peajes ?? 0) + (det.estacionamiento ?? 0) + (det.otros ?? 0)) ? cifra('Peajes y otros', RD((det.peajes ?? 0) + (det.estacionamiento ?? 0) + (det.otros ?? 0))) : null,
      cifra('Total del mes', RD(c?.total ?? 0), true)),
    h('p', { class: 'hint', style: 'margin-top:.75rem' }, pub ? `${fmtN.format(diasMes)} día(s): ${fmtN.format(s.diasDentro ?? 0)} dentro de su zona y ${fmtN.format(s.diasFuera ?? 0)} fuera. El salario va aparte y no forma parte de estos viáticos.` : `${fmtN.format(diasMes)} día(s) de trabajo, ${fmtN.format(s.km ?? 0)} km (${s.kmTipo ?? 'estimados'})${s.galones ? `, ${fmtN.format(s.galones)} galones` : ''}${s.diasAlimentacion ? `, ${fmtN.format(s.diasAlimentacion)} día(s) de comida` : ''}. El salario va aparte y no forma parte de estos viáticos.`),
    p && !['borrador', 'rechazado'].includes(p.estado) ? h('div', { class: 'aviso ok' }, `Viáticos de este mes: ${EST_P[p.estado].toLowerCase()} por ${RD(p.total)}.`) : null));
  const dc = c?.detalle ? detalleCalculo(c, true) : null;
  if (dc?.semana) bloques.push(dc.semana);
  bloques.push(h('div', { class: 'asis-dos' },
    h('div', { class: 'tarjeta' }, h('h2', {}, 'Perfil'), h('dl', { class: 'asis-ficha' },
      fila('Nombre', r.fullName), fila('Posición', r.position), fila('Teléfono', r.phone), fila('Correo', r.email),
      fila('Vive en', pf?.residencia ? `${pf.residencia.municipio}, ${pf.residencia.provincia}` : ''),
      fila('Vehículo', vehTxt), pub ? null : fila('Rendimiento', rend), pub ? null : fila('Combustible', COMB_NOMBRE[v.combustible] ?? ''),
      fila('Comida por día', pf?.comidaDesglose ? `${RD(pf.tarifaAlimentacion)} (desayuno ${RD(pf.comidaDesglose.desayuno)}, almuerzo ${RD(pf.comidaDesglose.almuerzo)}, cena ${RD(pf.comidaDesglose.cena)})` : pub ? 'Por zona (dentro o fuera)' : pf?.tarifaAlimentacion ? RD(pf.tarifaAlimentacion) : 'Monto de su posición'),
      fila('Tope mensual', pf?.topeCombustible ? RD(pf.topeCombustible) : 'Tope global'))),
    h('div', { class: 'tarjeta' }, h('h2', {}, 'Territorio y ruta'), h('dl', { class: 'asis-ficha' },
      fila('Zona', zonaTxt), fila('Farmacias', fmtN.format(lz.farmacias.length)), fila('Centros de salud', fmtN.format(lz.establecimientos.length)),
      fila('Días aprobados', fmtN.format(diasAprob.length)), fila('Visitas programadas', fmtN.format(diasAprob.reduce((n, x) => n + x.lugares.length, 0))),
      fila('Noches fuera', fmtN.format(diasAprob.filter((x) => x.duermeFuera).length)),
      ...metas.filter((m) => m.meta != null).flatMap((m) => fila(`Meta: ${m.nombre.toLowerCase()}`, `${fmtN.format(m.meta)} ${m.unidad}${m.vecesPorLugar ? ` (${m.vecesPorLugar} por lugar × ${fmtN.format(m.lugares)})` : ''}`))))));
  if (dc?.como) bloques.push(dc.como);
  bloques.push(h('div', { class: 'acciones asis-nav' }, h('button', { class: 'btn-sec', type: 'button', onclick: () => ir('cronograma') }, 'Atrás'),
    h('a', { class: 'btn', href: `#viatico?rep=${rep}&mes=${mes}` }, p && !['borrador', 'rechazado'].includes(p.estado) ? 'Ver sus viáticos' : 'Asignar viáticos del mes'),
    h('button', { class: 'btn-sec', type: 'button', onclick: () => print() }, 'Imprimir resumen')));
  return bloques;
}
/** Lee "19.4517, -70.6970", "19.4517 -70.6970" o un enlace de Google Maps con "@19.45,-70.69". */
function leerPunto(t) {
  const x = String(t ?? '').trim(); if (!x) return {};
  const m = x.match(/(-?\d{1,3}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)/);
  if (!m) return { error: 'Escribe la latitud y la longitud separadas por una coma, por ejemplo 19.4517, -70.6970.' };
  const lat = Number(m[1]); const lng = Number(m[2]);
  if (lat < 17.3 || lat > 20.1 || lng < -72.1 || lng > -68.1) return { error: 'Ese punto no está en República Dominicana. La latitud va primero (cerca de 18 o 19) y la longitud después (negativa, cerca de -70).' };
  return { lat, lng };
}
/**
 * Punto exacto desde donde sale: coordenadas, el nombre que da Google y el nombre editable.
 * Las coordenadas hacen exacto el cálculo de km; el nombre es solo para reconocerlo.
 */
function campoPuntoSalida(valor, res) {
  const coords = h('input', { id: 'res-coord', name: 'residencia.coordenadas', autocomplete: 'off', placeholder: '19.4517, -70.6970 o https://maps.app.goo.gl/…', value: valor?.lat != null ? `${valor.lat}, ${valor.lng}` : '' });
  const nombre = h('input', { id: 'res-dir', name: 'residencia.direccion', autocomplete: 'off', maxlength: 160, value: valor?.direccion ?? '', placeholder: 'Ejemplo: Calle 5, Los Jardines, Tamboril' });
  const buscar = h('button', { type: 'button', class: 'btn-sec' }, 'Buscar el lugar');
  const aqui = 'geolocation' in navigator ? h('button', { type: 'button', class: 'btn-sec btn-suave' }, 'Usar mi ubicación actual') : null;
  const res0 = h('div', { class: 'punto-resultado', 'aria-live': 'polite' });
  const mapa = (lat, lng) => h('a', { href: `https://www.google.com/maps?q=${lat},${lng}`, target: '_blank', rel: 'noopener' }, 'Ver en el mapa');
  const pintarGuardado = () => { const p = leerPunto(coords.value); if (p.lat != null) res0.replaceChildren(h('span', {}, 'Punto guardado. '), mapa(p.lat, p.lng)); };
  const esEnlace = (t) => /^\s*https?:\/\//i.test(t);
  const mostrar = (r, lat, lng, nota) => {
    if (!r.item) { res0.replaceChildren(h('span', {}, nota ?? '', r.motivo ?? 'No se encontró un nombre; escríbelo abajo.'), ' ', mapa(lat, lng)); nombre.focus(); return; }
    nombre.value = r.item.nombre;
    // Si Google reconoce la provincia y el municipio, se eligen solos (se pueden cambiar).
    if (r.item.provincia && res.sp.value !== r.item.provincia) { res.sp.value = r.item.provincia; res.sp.dispatchEvent(new Event('change', { bubbles: true })); }
    if (r.item.municipio) { res.sm.value = r.item.municipio; res.sm.dispatchEvent(new Event('change', { bubbles: true })); }
    res0.replaceChildren(h('span', {}, nota ?? '', h('strong', {}, r.item.fuente === 'cercano' ? 'Lugar conocido más cercano: ' : 'Google lo nombra así: '), r.item.nombre, '. Si no es correcto, corrige el nombre abajo. '), mapa(lat, lng));
  };
  const consultar = async () => {
    const err = coords.closest('.field').querySelector('.error');
    const marcar = (t) => { err.textContent = t ?? ''; coords.toggleAttribute('aria-invalid', !!t); };
    const texto = coords.value.trim();
    if (!texto) { marcar('Escribe las coordenadas o pega el enlace.'); return; }
    buscar.disabled = true; const t0 = buscar.textContent; buscar.textContent = 'Buscando…';
    try {
      if (esEnlace(texto)) {
        const r = await api('GET', `/api/territorio/ubicacion-enlace?url=${encodeURIComponent(texto)}`);
        coords.value = `${r.lat}, ${r.lng}`; marcar(null);
        mostrar(r, r.lat, r.lng, h('span', { class: 'punto-desde' }, `Del enlace: ${r.lat}, ${r.lng}${r.aproximado ? ' (centro del mapa; revisa en el mapa)' : ''}. `));
        return;
      }
      const p = leerPunto(texto); marcar(p.error);
      if (p.lat == null) return;
      mostrar(await api('GET', `/api/territorio/ubicacion?lat=${p.lat}&lng=${p.lng}`), p.lat, p.lng);
    } catch (e) { if (e.fields?.['residencia.coordenadas']) marcar(e.fields['residencia.coordenadas']); else res0.replaceChildren(h('span', {}, `${e.message} Escribe el nombre abajo.`)); }
    finally { buscar.disabled = false; buscar.textContent = t0; }
  };
  buscar.addEventListener('click', consultar);
  coords.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); consultar(); } });
  coords.addEventListener('paste', () => setTimeout(() => { if (esEnlace(coords.value) || leerPunto(coords.value).lat != null) consultar(); }, 0));
  aqui?.addEventListener('click', () => {
    aqui.disabled = true;
    navigator.geolocation.getCurrentPosition((pos) => { aqui.disabled = false; coords.value = `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`; consultar(); },
      () => { aqui.disabled = false; res0.replaceChildren(h('span', {}, 'No se pudo leer tu ubicación. Permite el acceso a la ubicación o escribe las coordenadas.')); }, { enableHighAccuracy: true, timeout: 15000 });
  });
  pintarGuardado();
  const nodo = h('div', { class: 'punto-salida' },
    h('div', { class: 'field' }, h('label', { for: 'res-coord' }, 'Punto exacto desde donde sale ', h('small', {}, '(coordenadas o enlace de Google Maps; opcional)')),
      h('div', { class: 'punto-fila' }, coords, buscar, aqui), h('p', { class: 'error', dataset: { for: 'residencia.coordenadas' } }),
      h('p', { class: 'hint' }, 'Pega el enlace del lugar (en Google Maps: Compartir → Copiar enlace, o el que te enviaron por WhatsApp), o mantén presionado el punto y copia los números. Con el punto exacto, los km de cada día se calculan desde ahí.')),
    res0,
    h('div', { class: 'field' }, h('label', { for: 'res-dir' }, 'Nombre del lugar de salida ', h('small', {}, '(se puede editar; solo lo ven la gerencia y el representante)')), nombre, h('p', { class: 'error', dataset: { for: 'residencia.direccion' } })));
  return { nodo, leer: () => (esEnlace(coords.value) ? { error: 'Pulsa «Buscar el lugar» para leer el enlace.' } : leerPunto(coords.value)) };
}
/**
 * Lista con filtros y casillas: marcar uno a uno o todos los que se ven, y aplicar una acción a los marcados
 * o a todos los que se ven. `accion(ids)` recibe los ids elegidos.
 */
function listaMarcable({ clave, filas, campos, cols, verbo, accion, porPagina = 10, vacio = ['Nada con estos filtros', 'Cambia o limpia los filtros.'] }) {
  const sel = new Set(); let vistos = [];
  const todos = h('input', { type: 'checkbox', 'aria-label': 'Marcar todos los que se ven' });
  const bMarc = h('button', { class: 'btn btn-peq', type: 'button', disabled: true });
  const bTodos = h('button', { class: 'btn-sec btn-peq', type: 'button' });
  const contar = () => {
    const n = vistos.filter((x) => sel.has(x.id)).length;
    todos.checked = n > 0 && n === vistos.length; todos.indeterminate = n > 0 && n < vistos.length;
    bMarc.disabled = !sel.size; bMarc.textContent = sel.size ? `${verbo} ${fmtN.format(sel.size)} marcado(s)` : `${verbo} marcados`;
    bTodos.textContent = `${verbo} todos los que se ven (${fmtN.format(vistos.length)})`; bTodos.disabled = !vistos.length;
  };
  const caja = h('div', {});
  todos.addEventListener('change', () => { vistos.forEach((x) => (todos.checked ? sel.add(x.id) : sel.delete(x.id))); caja.querySelectorAll('input[data-marca]').forEach((c) => { c.checked = sel.has(c.dataset.marca); }); contar(); });
  bMarc.addEventListener('click', () => accion([...sel]));
  bTodos.addEventListener('click', () => accion(vistos.map((x) => x.id)));
  const colsM = [{ t: '', v: (x) => h('input', { type: 'checkbox', 'data-marca': x.id, checked: sel.has(x.id), 'aria-label': `Marcar ${x.nombre ?? ''}`, onchange: (e) => { e.target.checked ? sel.add(x.id) : sel.delete(x.id); contar(); } }) }, ...cols];
  caja.append(listaFiltrada(clave, filas, campos, (vs, activos) => {
    vistos = vs; contar();
    return h('div', {}, h('div', { class: 'lote-barra asis-lote' }, h('label', { class: 'check' }, todos, h('span', {}, 'Marcar los que se ven')), bMarc, bTodos),
      tabla(colsM, vs, activos ? vacio : ['', ''], { porPagina }));
  }));
  return caja;
}
/**
 * Cartera de médicos del visitador o PVC: qué médicos visita (por centro y especialidad), por qué centro empieza
 * y cuántos médicos (y farmacias, si es PVC) por día. La propuesta del cronograma los reparte.
 */
async function pasoMedicosRep({ rep, r, ir, ses }) {
  const nav = navPasosRep('medicos', ir, { siguiente: () => { ses.add('medicos'); } });
  let c = await api('GET', `/api/territorio/zonas/${rep}/cartera`).then((x) => x.item);
  if (!c.aplica) return [h('div', { class: 'tarjeta vacio' }, h('strong', {}, `${r?.position ?? 'Esta posición'}: sin cartera de médicos`), c.posicion === 'Vendedor' ? 'Los vendedores visitan farmacias; sus visitas por día se configuran en Cronogramas → Visitas por día.' : 'Solo los visitadores y los PVC visitan médicos en los centros.'), nav.nodo];
  const vpd = await api('GET', '/api/cronogramas/visitas-por-dia').then((x) => x.item).catch(() => null);
  const nPos = vpd?.porPosicion?.[c.posicion] ?? vpd?.predeterminado ?? 8;
  const cont = h('div', { class: 'asis-lista', 'aria-live': 'polite' }); let deshacer = null;
  const id = (x) => `${x.medicoId}|${x.establecimientoId}`;
  const guardar = async (medicos, extra = {}, hecho = null, previo = null) => {
    try { c = await api('POST', `/api/territorio/zonas/${rep}/cartera`, { medicos: medicos.map((x) => ({ medicoId: x.medicoId, establecimientoId: x.establecimientoId })), centroInicioId: extra.centroInicioId !== undefined ? extra.centroInicioId : c.centroInicioId, visitas: extra.visitas ?? c.visitas }).then((x) => x.item); }
    catch (e) { alert(e.fields ? Object.values(e.fields).join(' ') : e.message); return; }
    deshacer = hecho ? { texto: hecho, medicos: previo } : null; pintar();
  };
  const esp = (xs) => [...new Set(xs.map((x) => x.especialidad).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const uni = (xs) => [...new Set(xs)].sort((a, b) => a.localeCompare(b, 'es'));
  const campos = (xs) => [
    { id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Nombre del médico', valor: (x) => `${x.nombre} ${x.especialidad ?? ''}` },
    { id: 'esp', etiqueta: 'Especialidades', tipo: 'opciones', plural: 'especialidades', opciones: esp(xs), valor: (x) => x.especialidad ?? '' },
    { id: 'centro', etiqueta: 'Centros', tipo: 'opciones', plural: 'centros', opciones: uni(xs.map((x) => x.centro)), valor: (x) => x.centro },
    { id: 'mun', etiqueta: 'Municipios', tipo: 'opciones', plural: 'municipios', opciones: uni(xs.map((x) => x.municipio)), valor: (x) => x.municipio },
  ];
  const cols = [{ t: 'Médico', v: (x) => x.nombre }, { t: 'Especialidad', v: (x) => x.especialidad ?? '' }, { t: 'Centro', v: (x) => [x.centro, h('small', { style: 'display:block;color:var(--texto-2)' }, `${x.municipio}, ${x.provincia}`)] }];
  function pintar() {
    const en = new Set(c.medicos.map(id));
    const libres = c.disponibles.filter((x) => !en.has(id(x))).map((x) => ({ ...x, id: id(x) }));
    const mios = c.medicos.map((x) => ({ ...x, id: id(x) }));
    const centrosC = [...new Map(c.medicos.map((x) => [x.establecimientoId, x])).values()];
    // Visitas por día y centro de inicio
    const fM = campo('vis-med', 'Médicos por día', { type: 'number', min: 0, max: 40, step: 1, inputmode: 'numeric', value: c.visitas.medicos ?? '', placeholder: String(c.posicion === 'PVC' ? Math.max(nPos - Math.floor(nPos / 2), 0) : nPos) });
    const fF = c.posicion === 'PVC' ? campo('vis-far', 'Farmacias por día', { type: 'number', min: 0, max: 40, step: 1, inputmode: 'numeric', value: c.visitas.farmacias ?? '', placeholder: String(Math.floor(nPos / 2)) }) : null;
    const fI = campo('centro-inicio', 'Centro de inicio', { options: centrosC.map((x) => ({ value: x.establecimientoId, label: `${x.centro} (${x.municipio})` })), value: c.centroInicioId ?? '', placeholder: 'El más cercano a su casa' });
    const bG = h('button', { class: 'btn btn-peq', type: 'button' }, 'Guardar');
    bG.addEventListener('click', () => guardar(c.medicos, { centroInicioId: fI.querySelector('select').value || null, visitas: { medicos: fM.querySelector('input').value, farmacias: fF?.querySelector('input').value ?? null } }));
    const nMed = c.visitas.medicos ?? (c.posicion === 'PVC' ? Math.max(nPos - (c.visitas.farmacias ?? Math.floor(nPos / 2)), 0) : nPos);
    const dias = nMed ? Math.ceil(c.medicos.length / nMed) : 0;
    cont.replaceChildren(...[
      deshacer ? h('div', { class: 'asis-deshacer', role: 'status' }, h('span', {}, deshacer.texto), h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => guardar(deshacer.medicos) }, 'Deshacer')) : null,
      h('div', { class: 'tarjeta' }, h('h2', {}, 'Cómo se arma su día'),
        h('p', { class: 'hint' }, c.posicion === 'PVC' ? 'El PVC hace promoción, ventas y cobros: cada día visita médicos de su cartera y también farmacias. Vacío = lo de su posición.' : 'Cada médico visitado cuenta como una visita: puede ver 10 médicos en un solo centro. Vacío = lo de su posición.'),
        h('div', { class: 'form-fila' }, fM, fF, fI), h('div', { class: 'acciones', style: 'margin-top:.25rem' }, bG),
        c.medicos.length ? h('p', { class: 'hint' }, `Con ${fmtN.format(c.medicos.length)} médico(s) a ${fmtN.format(nMed)} por día, necesita unos ${fmtN.format(dias)} día(s) para verlos a todos una vez.`) : null),
      h('div', { class: 'tarjeta' }, h('h2', {}, `Su cartera (${fmtN.format(mios.length)} médicos)`),
        mios.length ? listaMarcable({ clave: `asis-cartera-${rep}`, filas: mios, campos: campos(mios), cols, verbo: 'Quitar', accion: (ids) => { const prev = c.medicos; guardar(c.medicos.filter((x) => !ids.includes(id(x))), {}, `${fmtN.format(ids.length)} médico(s) quitado(s) de su cartera.`, prev); } })
          : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Aún no tiene médicos'), 'Agrégalos abajo. Sin cartera, la propuesta reparte centros y farmacias como antes.')),
      h('div', { class: 'tarjeta' }, h('h2', {}, `Agregar médicos (${fmtN.format(libres.length)} en los centros de su ruta)`),
        h('p', { class: 'hint' }, 'Filtra por especialidad, centro o municipio, marca los que visitará y agrégalos. Si falta un médico, regístralo en ', h('a', { href: '#catalogo?ver=medicos' }, 'Catálogo → Médicos'), ' con su centro.'),
        libres.length ? listaMarcable({ clave: `asis-libres-${rep}`, filas: libres, campos: campos(libres), cols, verbo: 'Agregar', accion: (ids) => { const prev = c.medicos; guardar([...c.medicos, ...libres.filter((x) => ids.includes(x.id))], {}, `${fmtN.format(ids.length)} médico(s) agregado(s) a su cartera.`, prev); } })
          : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay más médicos en los centros de su ruta'), 'Registra médicos en el catálogo con el centro donde trabajan.'))].filter(Boolean));
  }
  pintar();
  return [cont, nav.nodo];
}
let ultimoLoteCartera = null; let repsCartera = []; // se conservan al volver a pintar
/** Asignar médicos (de los cargados) a varios visitadores/PVC a la vez, con filtros y deshacer. */
async function carteraLote() {
  const [mds, ests, reps, zonas] = await Promise.all([api('GET', '/api/catalogo/medicos').then((x) => x.items), api('GET', '/api/territorio/establecimientos').then((x) => x.items).catch(() => []),
    api('GET', '/api/viaticos/representantes').then((x) => x.items), api('GET', '/api/territorio/zonas').then((x) => x.items).catch(() => [])]);
  const repsM = reps.filter((r) => ['Visitador', 'PVC'].includes(r.position)).sort((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
  const nombreRep = new Map(reps.map((r) => [r.id, r.fullName]));
  const asignados = new Map(); for (const z of zonas) for (const k of z.cartera ?? []) asignados.set(k, [...(asignados.get(k) ?? []), z.representanteId]);
  const porEst = new Map(ests.map((x) => [x.id, x]));
  const filas = []; let sinCentro = 0;
  for (const m of mds) {
    if (m.estado === 'inactivo') continue;
    const cs = [...new Set([m.establecimientoId, ...(m.lugares ?? []).map((l) => l.establecimientoId)].filter((id) => id && porEst.has(id)))];
    if (!cs.length) { sinCentro++; continue; }
    for (const cid of cs) { const c = porEst.get(cid); const id = `${m.id}|${cid}`; filas.push({ id, medicoId: m.id, establecimientoId: cid, nombre: m.nombre, especialidad: m.especialidad ?? 'Por confirmar', centro: c.nombre, municipio: c.municipio, provincia: c.provincia, reps: asignados.get(id) ?? [] }); }
  }
  filas.sort((a, b) => a.centro.localeCompare(b.centro, 'es') || a.nombre.localeCompare(b.nombre, 'es'));
  const msReps = multiSel({ id: 'cart-reps', etiqueta: 'Agregar a', opciones: repsM.map((r) => ({ value: r.id, label: `${r.fullName} (${r.position})` })), valores: repsCartera, todas: 'Elige visitadores o PVC', plural: 'representantes', conAplicar: false, alCambiar: (v) => { repsCartera = v; } });
  let elegidos = repsCartera;
  const salida = h('div', { 'aria-live': 'polite' });
  const uni = (xs) => [...new Set(xs)].sort((a, b) => a.localeCompare(b, 'es'));
  const pintarResultado = (r, deshacer) => salida.replaceChildren(h('div', { class: 'tarjeta' }, h('h2', {}, deshacer ? 'Médicos agregados' : 'Se deshizo'),
    tabla([{ t: 'Representante', v: (x) => x.nombre ?? nombreRep.get(x.representanteId) ?? '' },
      { t: 'Resultado', v: (x) => x.error ?? (x.agregados ? `${fmtN.format(x.agregados.length)} agregado(s)${x.yaTenia ? `, ${fmtN.format(x.yaTenia)} ya los tenía` : ''}${x.fueraDeRuta ? `, ${fmtN.format(x.fueraDeRuta)} fuera de su ruta (no se agregan)` : ''}` : `${fmtN.format(x.quitados?.length ?? 0)} quitado(s)`) },
      { t: '', v: (x) => (x.representanteId && !x.error ? h('a', { class: 'btn-sec btn-peq', href: `#configurar?rep=${x.representanteId}&paso=medicos` }, 'Ver su cartera') : '') }], r.resultados, ['', '']),
    deshacer ? h('div', { class: 'acciones' }, h('button', { class: 'btn-sec', type: 'button', onclick: deshacer }, 'Deshacer')) : null));
  const agregar = async (ids) => {
    elegidos = repsCartera;
    if (!elegidos.length) { alert('Elige primero a qué visitadores o PVC se los agregas (arriba, en "Agregar a").'); return; }
    const medicos = filas.filter((x) => ids.includes(x.id)).map(({ medicoId, establecimientoId }) => ({ medicoId, establecimientoId }));
    try {
      const r = await api('POST', '/api/territorio/cartera/agregar', { representanteIds: elegidos, medicos });
      const n = r.resultados.reduce((t, x) => t + (x.agregados?.length ?? 0), 0);
      aviso(`${fmtN.format(n)} asignación(es) nueva(s).`, 'ok');
      // Se vuelve a pintar la sección (para ver "En la cartera de" al día) conservando el resultado y su Deshacer.
      ultimoLoteCartera = { r, deshacer: async () => {
        const res = [];
        for (const x of r.resultados.filter((y) => y.agregados?.length)) res.push(...(await api('POST', '/api/territorio/cartera/quitar', { representanteIds: [x.representanteId], medicos: x.agregados })).resultados);
        ultimoLoteCartera = { r: { resultados: res }, deshacer: null }; aviso('Se deshizo la asignación.', 'ok'); router();
      } };
      router();
    } catch (e) { alert(e.fields ? Object.values(e.fields).join(' ') : e.message); }
  };
  if (ultimoLoteCartera) { const u = ultimoLoteCartera; ultimoLoteCartera = null; pintarResultado(u.r, u.deshacer); setTimeout(() => salida.scrollIntoView({ block: 'start' }), 0); }
  const lista = filas.length ? listaMarcable({ clave: 'cartera-lote', filas, verbo: 'Agregar', accion: agregar, porPagina: 25,
    campos: [{ id: 'q', etiqueta: 'Buscar', tipo: 'buscar', placeholder: 'Nombre del médico', valor: (x) => x.nombre },
      { id: 'prov', etiqueta: 'Provincias', tipo: 'opciones', plural: 'provincias', opciones: uni(filas.map((x) => x.provincia)), valor: (x) => x.provincia },
      { id: 'mun', etiqueta: 'Municipios', tipo: 'opciones', plural: 'municipios', opciones: uni(filas.map((x) => x.municipio)), valor: (x) => x.municipio },
      { id: 'centro', etiqueta: 'Establecimientos', tipo: 'opciones', plural: 'establecimientos', opciones: uni(filas.map((x) => x.centro)), valor: (x) => x.centro },
      { id: 'esp', etiqueta: 'Especialidades', tipo: 'opciones', plural: 'especialidades', opciones: uni(filas.map((x) => x.especialidad)), valor: (x) => x.especialidad },
      { id: 'asig', etiqueta: 'Asignación', tipo: 'opciones', opciones: [{ value: 'no', label: 'Sin visitador' }, { value: 'si', label: 'Con visitador' }], valor: (x) => (x.reps.length ? 'si' : 'no') }],
    cols: [{ t: 'Médico', v: (x) => x.nombre }, { t: 'Especialidad', v: (x) => x.especialidad }, { t: 'Establecimiento', v: (x) => [x.centro, h('small', { style: 'display:block;color:var(--texto-2)' }, `${x.municipio}, ${x.provincia}`)] },
      { t: 'En la cartera de', v: (x) => (x.reps.length ? x.reps.map((id) => nombreRep.get(id) ?? '').filter(Boolean).join(', ') : h('span', { class: 'chip pendiente' }, 'Nadie')) }] })
    : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Aún no hay médicos con establecimiento'), 'Cárgalos en Catálogo → Médicos → Cargar documento.');
  return [
    h('div', { class: 'tarjeta' }, h('h2', {}, '1. Carga médicos y farmacias'),
      h('p', { class: 'hint' }, 'Sube la plantilla de médicos (Nombre, Especialidad, Establecimiento, Provincia, Municipio) o la de farmacias. Solo se cargan los que no están registrados; los repetidos se descartan.'),
      h('div', { class: 'acciones', style: 'margin-top:.25rem' }, h('a', { class: 'btn-sec', href: '#catalogo?ver=medicos&sec=documento' }, 'Cargar médicos'), h('a', { class: 'btn-sec', href: '#catalogo?ver=farmacias&sec=importar' }, 'Cargar farmacias'))),
    h('div', { class: 'tarjeta' }, h('h2', {}, '2. Elige a quién se los agregas'), h('div', { class: 'form-fila' }, msReps),
      h('p', { class: 'hint' }, `${fmtN.format(repsM.length)} visitador(es) y PVC. Los vendedores visitan farmacias: sus farmacias salen solas de su zona.`)),
    h('div', { class: 'tarjeta' }, h('h2', {}, `3. Busca y marca los médicos (${fmtN.format(filas.length)})`),
      sinCentro ? h('p', { class: 'hint' }, `${fmtN.format(sinCentro)} médico(s) sin establecimiento no aparecen: ponles su centro en Catálogo → Médicos.`) : null, lista),
    salida];
}
/** Visitas por día de cada posición: el número con que la propuesta automática reparte los lugares. */
async function formVisitasPorDia() {
  const { item } = await api('GET', '/api/cronogramas/visitas-por-dia');
  const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar visitas por día');
  const fila = (p, nota) => campo(`porPosicion.${p}`, p, { type: 'number', min: 1, max: 15, step: 1, inputmode: 'numeric', value: item.porPosicion[p] ?? '', placeholder: String(item.predeterminado) }, nota);
  const f = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, 'Visitas por día'),
    h('p', { class: 'hint' }, `Cuántos lugares visita cada uno por día en la propuesta automática del cronograma. Vacío = ${item.predeterminado}. Al proponer el mes se puede cambiar para un representante.`),
    h('div', { class: 'form-fila' }, fila('Visitador'), fila('Vendedor'), fila('PVC'), fila('Promotora', '(opcional: solo si alguna vez necesitan cronograma)')),
    h('div', { class: 'acciones' }, b));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await enviar(f, b, () => api('POST', '/api/cronogramas/visitas-por-dia', { porPosicion: Object.fromEntries(POSICIONES.map((p) => [p, f.elements[`porPosicion.${p}`].value])) }))) aviso('Visitas por día guardadas.', 'ok');
  });
  return f;
}
/**
 * Noches fuera de la zona con hotel pagado: se eligen los días en el calendario del mes, dónde duerme y el hotel
 * (vacío = el recomendado). Si ese día ya tiene cronograma en la misma provincia, se marca allí. Todas se suman
 * al presupuesto del mes. Quitar se puede deshacer.
 */
async function nochesFueraRep({ rep, zona, div, mes, alCambiarMes }) {
  const puede = ['administrador', 'gerencia'].includes(yo.role);
  const caja = h('div', { class: 'tarjeta noches-caja', id: 'noches-fuera' });
  const provs = zona?.provincias ?? [];
  const muns = Object.fromEntries(provs.map((p) => [p, zona?.municipios?.[p]?.length ? zona.municipios[p] : div.municipios[p] ?? []]));
  const sel = new Set(); let deshacer = null;
  const hotelesPorProv = {};
  const hotelesDe = (p) => (hotelesPorProv[p] ??= api('GET', `/api/hoteles?provincia=${encodeURIComponent(p)}`).then((x) => x.items.filter((y) => y.estado !== 'inactivo' && Number(y.precioNoche) > 0)).catch(() => []));
  const sig = (() => { const [y, m] = mesActual().split('-').map(Number); const d = new Date(Date.UTC(y, m, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; })();
  const meses = [[mesActual(), `Este mes (${nombreMesLargo(mesActual())})`], [sig, `Próximo mes (${nombreMesLargo(sig)})`]];
  if (!meses.some(([m]) => m === mes)) meses.push([mes, nombreMesLargo(mes)]);
  const fuente = (x) => ({ hotel: 'Hotel elegido', verificado: 'Recomendado', 'referencia-provincia': 'Precio de referencia de la provincia', 'referencia-global': 'Precio de referencia general' }[x.fuente] ?? 'Sin precio');
  async function pintar() {
    let datos;
    try { datos = await api('GET', `/api/noches-fuera?representanteId=${rep}&mes=${mes}`); }
    catch (e) { caja.replaceChildren(h('h2', {}, 'Noches fuera de la zona'), h('div', { class: 'aviso error' }, e.message), h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: pintar }, 'Reintentar')); return; }
    const porFecha = new Map(datos.items.map((x) => [x.fecha, x]));
    const bAgregar = h('button', { class: 'btn btn-peq', type: 'button' });
    const bQuitar = h('button', { class: 'btn-sec btn-peq btn-peligro', type: 'button', hidden: true });
    const estadoSel = h('span', { class: 'hint noches-estado', 'aria-live': 'polite' });
    const msg = h('div', { role: 'status' });
    const contar = () => {
      const ya = [...sel].filter((f) => porFecha.has(f)).length;
      bAgregar.textContent = sel.size ? `Poner noche fuera (${fmtN.format(sel.size)})` : 'Poner noche fuera';
      bAgregar.disabled = !sel.size; bQuitar.hidden = !ya; bQuitar.textContent = `Quitar noche (${fmtN.format(ya)})`;
      estadoSel.textContent = sel.size ? `${fmtN.format(sel.size)} día(s) elegido(s)${ya ? `; ${fmtN.format(ya)} ya tiene(n) noche: se cambia el lugar o el hotel` : ''}.` : 'Toca en el calendario los días que duerme fuera.';
    };
    // Calendario del mes, de lunes a domingo
    const [y, m] = mes.split('-').map(Number); const fin = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const blanco = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const inicio = `${mesActual()}-01`;
    const dias = [];
    for (let i = 0; i < blanco; i++) dias.push(h('span', { class: 'cal-vacio', 'aria-hidden': 'true' }));
    for (let d = 1; d <= fin; d++) {
      const f = `${mes}-${String(d).padStart(2, '0')}`; const n = porFecha.get(f);
      const bloqueado = !puede || f < inicio || n?.conJornada;
      const b = h('button', { type: 'button', class: `cal-dia${n ? ' con-noche' : ''}${sel.has(f) ? ' elegido' : ''}`, disabled: bloqueado, 'aria-pressed': String(sel.has(f)),
        'aria-label': `${fecha(f)}${n ? `, noche fuera${n.precio != null ? ` ${RD(n.precio)}` : ''}` : ''}`, title: n?.conJornada ? 'Ya tiene jornada: el hotel lo reporta el representante.' : null },
        h('span', { class: 'cal-num' }, String(d)), n ? h('span', { class: 'cal-marca', 'aria-hidden': 'true' }, 'Hotel') : null);
      b.addEventListener('click', () => { sel.has(f) ? sel.delete(f) : sel.add(f); b.classList.toggle('elegido', sel.has(f)); b.setAttribute('aria-pressed', String(sel.has(f))); contar(); });
      dias.push(b);
    }
    const cal = h('div', { class: 'cal', role: 'group', 'aria-label': `Días de ${nombreMesLargo(mes)}` }, ...['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((x) => h('span', { class: 'cal-cab', 'aria-hidden': 'true' }, x)), ...dias);
    // Dónde duerme y en qué hotel
    const ultimo = datos.items.at(-1);
    const z = selectorZona(provs, muns, { provincia: ultimo?.provincia ?? provs[0] ?? '', municipio: ultimo?.municipio ?? '', prefijo: 'nf' });
    const selH = h('select', { 'aria-label': 'Hotel', class: 'noche-hotel', 'data-sin-buscador': '1' });
    const llenarH = async () => {
      const xs = z.sp.value ? [...(await hotelesDe(z.sp.value))] : [];
      const mun = z.sm.value;
      xs.sort((a, b) => (a.municipio === mun ? 0 : 1) - (b.municipio === mun ? 0 : 1) || Number(a.precioFinal ?? a.precioNoche) - Number(b.precioFinal ?? b.precioNoche));
      selH.replaceChildren(h('option', { value: '' }, 'Recomendado (el mejor verificado de la zona)'), ...xs.map((x) => h('option', { value: x.id }, `${x.nombre}, ${x.municipio}: ${RD(x.precioFinal ?? x.precioNoche)}${x.desayunoIncluido ? ', con desayuno' : ''}`)));
    };
    z.sp.addEventListener('change', llenarH); z.sm.addEventListener('change', llenarH);
    if (provs.length) await llenarH();
    bAgregar.addEventListener('click', async () => {
      if (!z.sp.value) { msg.replaceChildren(h('div', { class: 'aviso error' }, 'Elige la provincia donde duerme.')); return; }
      bAgregar.disabled = true; msg.replaceChildren();
      try {
        avisosEnPausa = true;
        const r = (await api('POST', '/api/noches-fuera', { representanteId: rep, fechas: [...sel], provincia: z.sp.value, municipio: z.sm.value || null, hotelId: selH.value || null })).item;
        avisosEnPausa = false;
        aviso(`${fmtN.format(r.hechos.length)} noche(s) fuera guardada(s). Se suman al presupuesto del mes.`, 'ok');
        if (r.omitidos.length) aviso(`${fmtN.format(r.omitidos.length)} día(s) sin cambiar: ${r.omitidos[0].motivo}`, 'info');
        sel.clear(); deshacer = null; await pintar();
      } catch (e) { avisosEnPausa = false; msg.replaceChildren(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); bAgregar.disabled = false; }
    });
    const quitar = async (fechas) => {
      try {
        avisosEnPausa = true;
        const r = (await api('POST', '/api/noches-fuera/quitar', { representanteId: rep, fechas })).item;
        avisosEnPausa = false; deshacer = r.quitadas; sel.clear(); await pintar();
      } catch (e) { avisosEnPausa = false; alert(e.message); }
    };
    bQuitar.addEventListener('click', () => quitar([...sel].filter((f) => porFecha.has(f))));
    const volver = async () => {
      const grupos = new Map();
      for (const x of deshacer) { if (!x.provincia) continue; const k = `${x.provincia}|${x.municipio ?? ''}|${x.hotelId ?? ''}`; grupos.set(k, [...(grupos.get(k) ?? []), x]); }
      try { avisosEnPausa = true; for (const xs of grupos.values()) await api('POST', '/api/noches-fuera', { representanteId: rep, fechas: [...new Set(xs.map((x) => x.fecha))], provincia: xs[0].provincia, municipio: xs[0].municipio, hotelId: xs[0].hotelId }); aviso('Listo: noches fuera devueltas.', 'ok'); }
      catch (e) { alert(e.message); } finally { avisosEnPausa = false; }
      deshacer = null; await pintar();
    };
    const cols = [
      { t: 'Noche del', v: (x) => [fecha(x.fecha), x.origen === 'cronograma' ? h('small', { class: 'hint', style: 'display:block' }, 'Marcada en el cronograma') : null] },
      { t: 'Duerme en', v: (x) => (x.municipio ? [x.municipio, h('small', { class: 'hint', style: 'display:block' }, x.provincia)] : x.provincia ?? '') },
      { t: 'Hotel', v: (x) => [x.hotel ?? (x.precio != null ? 'Sin hotel verificado' : 'Falta el precio'), h('small', { class: 'hint', style: 'display:block' }, fuente(x))] },
      { t: 'Precio', num: true, v: (x) => (x.precio != null ? RD(x.precio) : h('span', { class: 'chip pendiente' }, 'Sin precio')) },
      ...(puede ? [{ t: '', v: (x) => (x.conJornada ? h('small', { class: 'hint' }, 'Con jornada') : h('button', { class: 'btn-enlace', type: 'button', onclick: () => quitar([x.fecha]) }, 'Quitar')) }] : []),
    ];
    const r0 = datos.resumen;
    caja.replaceChildren(...[
      h('h2', {}, 'Noches fuera de la zona (hotel pagado)'),
      h('p', { class: 'hint' }, 'Marca los días que duerme fuera y dónde. Cada noche se suma al presupuesto del mes con el hotel elegido o el recomendado de esa zona, aunque ese día todavía no tenga cronograma.'),
      h('div', { class: 'asis-mes' }, h('span', { class: 'asis-mes-etq' }, 'Mes'), segmentos('Mes de las noches', meses, mes, (x) => { mes = x; sel.clear(); deshacer = null; alCambiarMes?.(x); pintar(); })),
      h('p', { class: 'noches-total', 'aria-live': 'polite' }, r0.noches
        ? [h('strong', {}, `${fmtN.format(r0.noches)} noche(s) fuera`), ` en ${nombreMesLargo(mes)}: `, h('strong', {}, RD(r0.total)), ' se suman al presupuesto.', r0.sinPrecio ? h('span', { class: 'chip pendiente', style: 'margin-left:.5rem' }, `${fmtN.format(r0.sinPrecio)} sin precio`) : null]
        : `Ninguna noche fuera en ${nombreMesLargo(mes)}.`),
      deshacer?.length ? h('div', { class: 'aviso noches-deshacer' }, h('span', {}, `${fmtN.format(new Set(deshacer.map((x) => x.fecha)).size)} noche(s) quitada(s).`), h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: volver }, 'Deshacer')) : null,
      puede ? h('div', { class: 'noches-grid' },
        h('div', { class: 'noches-cal' }, cal, h('p', { class: 'hint cal-leyenda' }, h('span', { class: 'cal-muestra con-noche', 'aria-hidden': 'true' }), 'Con noche fuera', h('span', { class: 'cal-muestra elegido', 'aria-hidden': 'true' }), 'Elegido')),
        h('div', { class: 'noches-form' }, h('h3', {}, 'Dónde duerme'), provs.length ? [z.fp, z.fm, h('div', { class: 'field' }, h('label', {}, 'Hotel'), selH)] : h('div', { class: 'aviso' }, 'Primero asígnale su zona de trabajo.'),
          estadoSel, h('div', { class: 'acciones' }, bAgregar, bQuitar), msg)) : null,
      datos.items.length ? tabla(cols, datos.items, ['', ''], { porPagina: 31 }) : null].filter(Boolean));
    contar();
  }
  await pintar();
  return caja;
}
/**
 * Noches fuera de los días aprobados: marcar o quitar una o varias, y elegir el hotel de cada noche
 * (vacío = el recomendado de la provincia). Los días que ya tienen jornada no se cambian aquí.
 */
async function nochesFuera(dias, recargar) {
  const puede = ['administrador', 'gerencia'].includes(yo.role);
  const provs = [...new Set(dias.map((c) => c.lugares.at(-1)?.provincia).filter(Boolean))];
  const hoteles = puede ? (await Promise.all(provs.map((p) => api('GET', `/api/hoteles?provincia=${encodeURIComponent(p)}`).then((x) => x.items).catch(() => [])))).flat().filter((x) => x.estado !== 'inactivo' && Number(x.precioNoche) > 0) : [];
  const sel = new Set();
  const editable = (c) => puede && !c.jornadaId;
  const poner = async (ids, duermeFuera, hotelId = null) => {
    try { for (const id of ids) await api('POST', `/api/cronogramas/${id}/hotel`, { duermeFuera, hotelId }); aviso(duermeFuera ? `${fmtN.format(ids.length)} noche(s) fuera marcada(s).` : `${fmtN.format(ids.length)} noche(s) fuera quitada(s).`, 'ok'); }
    catch (e) { alert(e.message); }
    recargar();
  };
  const bSi = h('button', { class: 'btn btn-peq', type: 'button', disabled: true }, 'Marcar noche fuera');
  const bNo = h('button', { class: 'btn-sec btn-peq', type: 'button', disabled: true }, 'Quitar noche fuera');
  const todos = h('input', { type: 'checkbox', 'aria-label': 'Marcar todos los días' });
  const lista = dias.filter(editable);
  const contar = () => { const n = sel.size; bSi.disabled = bNo.disabled = !n; bSi.textContent = n ? `Marcar noche fuera (${n})` : 'Marcar noche fuera'; bNo.textContent = n ? `Quitar noche fuera (${n})` : 'Quitar noche fuera'; todos.checked = n > 0 && n === lista.length; todos.indeterminate = n > 0 && n < lista.length; };
  todos.addEventListener('change', () => { lista.forEach((c) => (todos.checked ? sel.add(c.id) : sel.delete(c.id))); caja.querySelectorAll('input[data-dia]').forEach((x) => { x.checked = sel.has(x.dataset.dia); }); contar(); });
  bSi.addEventListener('click', () => poner([...sel], true)); bNo.addEventListener('click', () => poner([...sel], false));
  const selHotel = (c) => {
    const prov = c.lugares.at(-1)?.provincia; const mun = c.lugares.at(-1)?.municipio;
    const xs = hoteles.filter((x) => x.provincia === prov).sort((a, b) => (a.municipio === mun ? 0 : 1) - (b.municipio === mun ? 0 : 1) || Number(a.precioNoche) - Number(b.precioNoche));
    const s0 = h('select', { 'aria-label': `Hotel de la noche del ${fecha(c.fecha)}`, 'data-sin-buscador': '1', class: 'noche-hotel' }, h('option', { value: '' }, 'Recomendado (automático)'),
      ...xs.map((x) => h('option', { value: x.id, selected: c.hotelId === x.id }, `${x.nombre}, ${x.municipio}: ${RD(x.precioFinal ?? x.precioNoche)}${x.itbis ? ' con ITBIS' : ''}${x.desayunoIncluido ? ', con desayuno' : ''}`)));
    s0.addEventListener('change', () => poner([c.id], true, s0.value || null));
    return s0;
  };
  const cols = [
    ...(puede ? [{ t: '', v: (c) => editable(c) ? h('input', { type: 'checkbox', 'data-dia': c.id, checked: sel.has(c.id), 'aria-label': `Marcar ${fecha(c.fecha)}`, onchange: (e) => { e.target.checked ? sel.add(c.id) : sel.delete(c.id); contar(); } }) : '' }] : []),
    { t: 'Día', v: (c) => fecha(c.fecha) }, { t: 'Lugares', v: (c) => { const nm = c.lugares.reduce((x, l) => x + (l.medicos?.length ?? 0), 0); return [c.lugares.map((l) => l.lugar).join(', '), h('small', { style: 'display:block;color:var(--texto-2)' }, [...new Set(c.lugares.map((l) => l.municipio))].join(', ') + (nm ? ` · ${nm} médico(s)` : ''))]; } },
    { t: 'Noche fuera', v: (c) => !c.duermeFuera ? (editable(c) ? h('button', { class: 'btn-sec btn-peq btn-suave', type: 'button', onclick: () => poner([c.id], true) }, 'Duerme fuera') : '')
      : h('div', { class: 'noche-celda' }, h('span', { class: 'chip noche' }, 'Duerme fuera'), editable(c) ? selHotel(c) : null, editable(c) ? h('button', { class: 'btn-enlace', type: 'button', onclick: () => poner([c.id], false) }, 'Quitar') : null,
        c.jornadaId ? h('small', { class: 'hint' }, 'Ya tiene jornada: el hotel lo reporta el representante.') : null) },
  ];
  const caja = h('div', {}, puede && lista.length ? h('div', { class: 'lote-barra asis-lote' }, h('label', { class: 'check' }, todos, h('span', {}, 'Marcar todos los días')), bSi, bNo) : null,
    tabla(cols, dias, ['', ''], { porPagina: 15 }));
  return caja;
}
/**
 * Comida por día: un solo monto, o desayuno + almuerzo + cena (la suma es la comida del día). Con el desglose,
 * cuando el hotel incluye desayuno se rebaja exactamente su desayuno.
 */
function camposComida(base) {
  const d = base?.comidaDesglose ?? null;
  const modo = (v, t, det) => h('label', { class: 'opcion-tarjeta' }, h('input', { type: 'radio', name: 'comidaModo', value: v, checked: (v === 'desglose') === !!d }), h('span', {}, h('strong', {}, t), h('small', {}, det)));
  const eleccion = h('div', { class: 'opciones-tarjeta', role: 'radiogroup', 'aria-label': 'Cómo se fija la comida' },
    modo('monto', 'Un monto por día', 'Vehículo: vacío = monto de su posición. Sin vehículo: los montos de comida dentro y fuera de arriba.'),
    modo('desglose', 'Desayuno, almuerzo y cena', 'La comida del día es la suma. Si el hotel incluye desayuno, se le rebaja el desayuno.'));
  const monto = h('div', { class: 'solo-vehiculo' }, campo('tarifaAlimentacion', 'Comida por día RD$', { type: 'number', min: 0, step: 0.01, inputmode: 'decimal', value: d ? '' : base?.tarifaAlimentacion ?? '' }, '(vacío = monto de su posición)'));
  const total = h('p', { class: 'comida-total', 'aria-live': 'polite' });
  const k3 = [['desayuno', 'Desayuno'], ['almuerzo', 'Almuerzo'], ['cena', 'Cena']];
  const filas = h('div', { class: 'form-fila comida-desglose' }, k3.map(([k, l]) => campo(`comidaDesglose.${k}`, `${l} RD$`, { type: 'number', min: 0, step: 0.01, inputmode: 'decimal', value: d?.[k] ?? '' })));
  const desglose = h('div', {}, filas, total);
  const caja = h('div', { class: 'comida-caja' }, eleccion, monto, desglose);
  const v = (k) => caja.querySelector(`[name="comidaDesglose.${k}"]`).value;
  const sumar = () => { const t = k3.reduce((x, [k]) => x + (Number(v(k)) || 0), 0); total.textContent = t ? `Comida por día: ${RD(t)}` : 'Escribe al menos un monto.'; };
  const pintar = () => { const des = caja.querySelector('[name=comidaModo]:checked').value === 'desglose'; desglose.hidden = !des; monto.classList.toggle('oculto-modo', des); if (des) sumar(); };
  caja.addEventListener('change', pintar); caja.addEventListener('input', sumar); pintar();
  return { nodo: caja, leer: () => {
    const des = caja.querySelector('[name=comidaModo]:checked').value === 'desglose';
    return des ? { comidaDesglose: Object.fromEntries(k3.map(([k]) => [k, v(k)])), tarifaAlimentacion: '' } : { comidaDesglose: null, tarifaAlimentacion: caja.querySelector('[name=tarifaAlimentacion]').value };
  } };
}
/**
 * Comprobante fiscal del hotel y si el precio incluye el ITBIS (18%, DGII). Si emite comprobante y el precio no
 * lo incluye, el precio que se usa en los viáticos es precio + 18%. `precio` es el campo de precio por noche.
 */
function camposFiscal(x, precio) {
  const cf = h('input', { type: 'checkbox', id: 'h-comprobante', checked: x.comprobanteFiscal === true });
  const op = (v, t) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'h-itbis', value: v, checked: x.comprobanteFiscal === true && String(x.precioIncluyeItbis) === v }), h('span', {}, t));
  const opciones = h('div', { class: 'desayuno-opciones', role: 'radiogroup', 'aria-label': '¿El precio incluye ITBIS?' }, op('true', 'El precio ya incluye el ITBIS'), op('false', 'El precio no incluye el ITBIS (se suma 18%)'));
  const final = h('p', { class: 'fiscal-final', 'aria-live': 'polite' });
  const caja = h('div', { class: 'desayuno-caja' }, h('label', { class: 'check desayuno-si' }, cf, h('span', {}, h('strong', {}, 'Emite comprobante fiscal'), h('small', {}, 'Factura con NCF de la DGII.'))), opciones, final);
  const pintar = () => {
    opciones.hidden = !cf.checked;
    const p = Number(precio.value.replace(/,/g, '')); const sin = cf.checked && opciones.querySelector('input:checked')?.value === 'false';
    final.textContent = p > 0 ? (sin ? `Precio final por noche: ${RD(p * 1.18)} (${RD(p)} + ITBIS ${RD(p * 0.18)})` : `Precio final por noche: ${RD(p)}`) : '';
    final.hidden = !cf.checked || !(p > 0);
  };
  caja.addEventListener('change', pintar); precio.addEventListener('input', pintar); pintar();
  return { nodo: caja, leer: () => (cf.checked ? { comprobanteFiscal: true, precioIncluyeItbis: opciones.querySelector('input:checked') ? opciones.querySelector('input:checked').value === 'true' : '' } : { comprobanteFiscal: false }) };
}
/** Desayuno incluido en el hotel y su valor (se rebaja de la comida del día de esa noche). */
function camposDesayuno(x) {
  const valor0 = Number(x.valorDesayuno) || null;
  const si = h('input', { type: 'checkbox', id: 'h-desayuno', checked: x.desayunoIncluido === true });
  const op = (v, t) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'h-desayuno-valor', value: v, checked: v === 'otro' ? valor0 != null && ![300, 500].includes(valor0) : v === 'rep' ? x.desayunoIncluido === true && valor0 == null : valor0 === Number(v) }), h('span', {}, t));
  const otro = h('input', { type: 'number', id: 'h-desayuno-otro', min: 1, step: 0.01, inputmode: 'decimal', placeholder: 'RD$', 'aria-label': 'Otro valor del desayuno en RD$', value: valor0 != null && ![300, 500].includes(valor0) ? valor0 : '' });
  const opciones = h('div', { class: 'desayuno-opciones', role: 'radiogroup', 'aria-label': 'Cuánto se rebaja' }, op('rep', 'El desayuno del representante'), op('300', 'RD$300'), op('500', 'RD$500'), h('span', { class: 'desayuno-otro' }, op('otro', 'Otro:'), otro));
  const caja = h('div', { class: 'desayuno-caja' }, h('label', { class: 'check desayuno-si' }, si, h('span', {}, h('strong', {}, 'Incluye desayuno'), h('small', {}, 'Se rebaja de la comida del día de esa noche fuera. Si el representante tiene desayuno en su comida (desayuno, almuerzo y cena), se rebaja ese; si no, el valor que elijas aquí.'))), opciones);
  const pintar = () => { opciones.hidden = !si.checked; if (si.checked && !opciones.querySelector('input:checked')) opciones.querySelector('input[value="rep"]').checked = true; };
  si.addEventListener('change', pintar); otro.addEventListener('focus', () => { opciones.querySelector('input[value="otro"]').checked = true; }); pintar();
  return { nodo: caja, leer: () => {
    if (!si.checked) return { desayunoIncluido: false };
    const v = opciones.querySelector('input:checked')?.value;
    return { desayunoIncluido: true, valorDesayuno: v === 'otro' ? otro.value : v === 'rep' ? null : v };
  } };
}
/** Editar un hotel: nombre, teléfono, dirección, precio por noche, requisitos y notas. Devuelve true si se guardó. */
async function editarHotel(x, reqs) {
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Editar ${x.nombre}`;
  const inp = (id, label, props) => [h('label', { for: id, class: 'hint' }, label), h('input', { id, ...props })];
  const cajas = reqs.map((q) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: `req-${q.value}`, checked: x.requisitos?.[q.value] === true }), h('span', {}, q.label)));
  const notas = h('textarea', { id: 'eh-notas', rows: 2 }, x.notas ?? '');
  const des = camposDesayuno(x);
  const err = h('p', { class: 'error', role: 'alert' });
  const precioI = h('input', { id: 'eh-precio', type: 'number', min: 1, step: 0.01, inputmode: 'decimal', value: x.precioNoche ?? '' });
  const fis = camposFiscal(x, precioI);
  $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, `${x.municipio}, ${x.provincia}. Marca solo lo que hayas verificado por llamada o visita.`),
    ...inp('eh-nombre', 'Nombre', { value: x.nombre, maxlength: 160 }), ...inp('eh-tel', 'Teléfono', { value: x.telefono ?? '', inputmode: 'tel' }),
    ...inp('eh-dir', 'Dirección', { value: x.direccion ?? '', maxlength: 200 }), h('label', { for: 'eh-precio', class: 'hint' }, 'Precio por noche RD$'), precioI,
    fis.nodo, des.nodo, h('div', { class: 'dialogo-checks' }, cajas), h('label', { for: 'eh-notas', class: 'hint' }, 'Notas'), notas, err);
  $('#dialogo-ok').textContent = 'Guardar'; d.showModal();
  for (;;) {
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    const v = (id) => d.querySelector(`#${id}`).value;
    try {
      await api('POST', `/api/hoteles/${x.id}`, { nombre: v('eh-nombre'), telefono: v('eh-tel'), direccion: v('eh-dir'), precioNoche: v('eh-precio') || null, notas: notas.value, ...des.leer(), ...fis.leer(),
        requisitos: Object.fromEntries(reqs.map((q) => [q.value, d.querySelector(`input[name="req-${q.value}"]`).checked])) });
      aviso('Hotel actualizado.', 'ok'); return true;
    } catch (e) { err.textContent = e.fields ? Object.values(e.fields).join(' ') : e.message; d.showModal(); }
  }
}
/** Errores de un paso: cada campo marcado y un aviso general. */
function errPaso(f, fields, msg = 'Completa este paso para seguir.') {
  mostrarErrores(f, { fields });
  const st = f.querySelector(':scope > .aviso') ?? f.appendChild(h('div', { class: 'aviso', role: 'status' }));
  estado(st, 'error', msg);
}
/** Cuerpo para guardar el perfil sin cambiar nada más que lo indicado. */
function perfilBody(pf) {
  const v = pf.vehiculo ?? {};
  return { vehiculo: v, publico: pf.publico ?? null, comidaDesglose: pf.comidaDesglose ?? null, tarifaAlimentacion: pf.tarifaAlimentacion ?? '', reembolsoPorKm: pf.reembolsoPorKm ?? '', topeCombustible: pf.topeCombustible ?? '' };
}
const MESES_L = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const nombreMesLargo = (m) => { const [y, n] = m.split('-').map(Number); return `${MESES_L[n - 1]} ${y}`; };

// ---------------------------------------------------------------- panel de inicio (tipo tablero)
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const nombreMes = (m) => { const [y, n] = m.split('-').map(Number); return `${MESES[n - 1]} ${String(y).slice(2)}`; };
const pct = (n) => `${fmtN.format(Math.round(n))} %`;
const fmtC = { format: (n) => {
  const a = Math.abs(n); const f = (x) => fmtN.format(Math.round(x * 10) / 10);
  return a >= 1e6 ? `${f(n / 1e6)} M` : a >= 1e3 ? `${f(n / 1e3)} mil` : fmtN.format(Math.round(n));
} };
const RDc = (n) => `RD$ ${fmtC.format(n)}`;

/** Tarjeta de gráfico: título, nota, el gráfico y su tabla de datos (accesible). */
function tg(titulo, nota, grafico, filas, { ancho = 1, cols } = {}) {
  const tabla = filas?.length ? h('details', { class: 'tg-tabla' }, h('summary', {}, 'Ver como tabla'),
    h('table', { class: 'tabla' }, h('thead', {}, h('tr', {}, (cols ?? ['Elemento', 'Valor']).map((c) => h('th', { scope: 'col' }, c)))), h('tbody', {}, filas.map((f) => h('tr', {}, f.map((c) => h('td', {}, c))))))) : null;
  return h('section', { class: `tg tg-${ancho}` }, h('header', {}, h('h2', {}, titulo), nota ? h('p', {}, nota) : null), grafico, tabla);
}

/** Barras horizontales de una serie: etiqueta, barra y valor en la punta. Pasa el cursor o el foco para ver el detalle. */
function barras(items, { fmt = fmtN.format, max, enlace, detalle, vacio = 'Sin datos todavía.' } = {}) {
  if (!items.length) return h('p', { class: 'tg-vacio' }, vacio);
  const tope = max ?? Math.max(...items.map((x) => x.valor), 1);
  return h('ul', { class: 'barras' }, items.map((x) => {
    const w = Math.max(x.valor > 0 ? 1.5 : 0, (x.valor / tope) * 100);
    const contenido = [h('span', { class: 'barras-etq' }, x.nombre), h('span', { class: 'barras-pista' }, h('span', { class: 'barras-fill', style: `--w:${w}%` })), h('span', { class: 'barras-val' }, fmt(x.valor)),
      h('span', { class: 'tip', role: 'tooltip' }, detalle ? detalle(x) : `${x.nombre}: ${fmt(x.valor)}`)];
    return h('li', {}, enlace ? h('a', { href: enlace(x), class: 'barras-fila' }, contenido) : h('div', { class: 'barras-fila', tabindex: '0' }, contenido));
  }));
}

/** Barras apiladas de dos series (farmacias y centros) con leyenda y separación de 2px. */
function barrasDobles(items, series, { enlace } = {}) {
  if (!items.length) return h('p', { class: 'tg-vacio' }, 'Sin datos todavía.');
  const tope = Math.max(...items.map((x) => series.reduce((s, [k]) => s + x[k], 0)), 1);
  return h('div', {}, h('ul', { class: 'leyenda' }, series.map(([, l], i) => h('li', {}, h('span', { class: `sw s${i}` }), l))),
    h('ul', { class: 'barras' }, items.map((x) => {
      const total = series.reduce((s, [k]) => s + x[k], 0);
      const contenido = [h('span', { class: 'barras-etq' }, x.nombre),
        h('span', { class: 'barras-pista apilada' }, series.map(([k], i) => (x[k] ? h('span', { class: `barras-fill s${i}`, style: `--w:${(x[k] / tope) * 100}%` }) : null))),
        h('span', { class: 'barras-val' }, fmtN.format(total)),
        h('span', { class: 'tip', role: 'tooltip' }, `${x.nombre}: ${series.map(([k, l]) => `${fmtN.format(x[k])} ${l.toLowerCase()}`).join(', ')}`)];
      return h('li', {}, enlace ? h('a', { href: enlace(x), class: 'barras-fila' }, contenido) : h('div', { class: 'barras-fila', tabindex: '0' }, contenido));
    })));
}

/** Columnas por mes (una serie), valor en el tope de la columna. */
function columnas(items, { fmt = fmtN.format, corto = fmt } = {}) {
  const tope = Math.max(...items.map((x) => x.valor), 1);
  return h('div', { class: 'columnas', role: 'img', 'aria-label': items.map((x) => `${x.nombre}: ${fmt(x.valor)}`).join('; ') },
    items.map((x) => h('div', { class: 'col', tabindex: '0' }, h('span', { class: 'col-val' }, x.valor ? corto(x.valor) : ''), h('span', { class: 'col-pista' }, h('span', { class: 'col-fill', style: `--h:${x.valor ? Math.max(2, (x.valor / tope) * 100) : 0}%` })), h('span', { class: 'col-etq' }, x.nombre),
      h('span', { class: 'tip', role: 'tooltip' }, `${x.nombre}: ${fmt(x.valor)}`))));
}

/** Medidor: cuánto de un total (cobertura, combustible frente al tope). */
function medidor(valor, total, { etiqueta, fmt = fmtN.format, marca, marcaTexto } = {}) {
  const lim = Math.max(total, valor, marca ?? 0, 1);
  const p = Math.min(100, (valor / lim) * 100);
  return h('div', { class: 'medidor' }, etiqueta ? h('div', { class: 'medidor-cab' }, h('span', {}, etiqueta), h('strong', {}, fmt(valor))) : null,
    h('div', { class: 'medidor-pista', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(lim), 'aria-valuenow': String(valor), 'aria-label': etiqueta ?? 'Avance' },
      h('span', { class: `medidor-fill${marca != null && valor > marca ? ' excede' : ''}`, style: `--w:${p}%` }),
      marca != null ? h('span', { class: 'medidor-marca', style: `left:${Math.min(100, (marca / lim) * 100)}%` }) : null),
    marcaTexto ? h('p', { class: 'medidor-nota' }, marcaTexto) : null);
}

const kpi = (dt, dd, nota, { destacada, enlace } = {}) => {
  const cont = [h('dt', {}, dt), h('dd', {}, dd), nota ? h('p', { class: 'kpi-nota' }, nota) : null];
  return h('div', { class: `cifra kpi${destacada ? ' destacada' : ''}` }, enlace ? h('a', { href: enlace }, cont) : cont);
};
const chipsZona = (z) => z.provincias.length ? h('ul', { class: 'chips-zona' }, z.provincias.map((p) => h('li', {}, h('strong', {}, p), z.municipios?.[p]?.length ? h('span', {}, z.municipios[p].join(', ')) : h('span', {}, 'toda la provincia')))) : h('p', { class: 'kpi-nota' }, 'Sin zona asignada todavía.');

function encabezadoInicio(r, extra) {
  const hora = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Santo_Domingo', hour: 'numeric', hour12: false }));
  const saludo = hora < 12 ? 'Buenos días' : hora < 19 ? 'Buenas tardes' : 'Buenas noches';
  return h('div', { class: 'inicio-cabeza' }, h('div', {}, h('p', { class: 'inicio-saludo' }, `${saludo}, ${r.usuario.nombre.split(' ')[0]}`),
    h('h1', {}, 'Tu panel'), h('p', { class: 'vista-sub' }, `${ROLES[r.usuario.rol]}${r.usuario.posicion ? `, ${r.usuario.posicion}` : ''}. Todo lo que pasa en tu trabajo, en una sola vista.`)), extra);
}

const VISTAS_REP = [['resumen', 'Mi mes'], ['ruta', 'Mi ruta'], ['zona', 'Mi zona'], ['viaticos', 'Mis viáticos']];
async function inicioRepresentante(r) {
  const v = r.viaticos; const c = r.cronograma; const prox = c.proximo;
  const vistaAct = VISTAS_REP.some(([id]) => id === param('vista')) ? param('vista') : 'resumen';
  const viat = v.detalle ? Object.entries(CAT).map(([k, l]) => ({ nombre: l, valor: v.detalle[k] ?? 0 })).filter((x) => x.valor > 0) : [];
  const tarjetas = (xs) => h('ul', { class: 'bi-cartas' }, xs.filter(Boolean));
  const pctDe = (a, b) => (b ? (a / b) * 100 : null);
  const avisos = (v.avisos ?? []).map((a) => h('div', { class: 'aviso' }, a));
  const proxCarta = () => tg('Tu próximo día', prox ? fecha(prox.fecha) : 'Sin días pendientes este mes', prox ? h('div', {}, h('ol', { class: 'prox-lista' }, prox.lugares.map((l) => h('li', {}, h('strong', {}, l.lugar), h('span', {}, l.municipio)))),
    h('div', { class: 'acciones' }, prox.jornadaId ? h('a', { class: 'btn-sec', href: `#jornadas?mes=${r.mes}&sec=jornadas` }, 'Ver mi jornada') : h('a', { class: 'btn', href: `#jornadas?mes=${r.mes}&cron=${prox.id}` }, 'Crear mi jornada')))
    : h('p', { class: 'tg-vacio' }, 'El administrador te avisará en la campana cuando programe tus días.'), null, { ancho: 2 });
  const vistas = {
    resumen: async () => {
      const av = await api('GET', `/api/metas/avance?mes=${r.mes}`).catch(() => null);
      const mias = (av?.items?.[0]?.metricas ?? []).filter((m) => m.meta != null).slice(0, 4);
      return [
        tarjetas([
          cartaBI({ ico: 'caja', titulo: 'Días programados', valor: fmtN.format(c.dias), nota: `${fmtN.format(c.conJornada)} con jornada`, enlace: `#jornadas?mes=${r.mes}`, destacada: true }),
          cartaBI({ ico: 'medico', titulo: 'Lugares con día', valor: `${fmtN.format(c.lugaresProgramados)} de ${fmtN.format(r.lugares.total)}`, nota: 'De tu zona', enlace: `#jornadas?mes=${r.mes}` }),
          r.recetas != null ? cartaBI({ ico: 'receta', titulo: 'Recetas del mes', valor: fmtN.format(r.recetas), enlace: '#misRecetas' })
            : cartaBI({ ico: 'receta', titulo: 'Km del mes', valor: fmtN.format(r.jornadas.km), nota: `${fmtN.format(r.jornadas.total)} jornada(s)` }),
          cartaBI({ ico: 'venta', titulo: 'Viáticos estimados', valor: v.detalle ? RD(v.total) : 'Sin calcular', nota: EST_P[v.estado] ?? null, enlace: `#presupuesto?mes=${r.mes}` }),
        ]),
        ...avisos,
        h('div', { class: 'tablero' },
          tg('¿Cómo voy?', mias.length ? '80 % o más: vas bien. De 50 a 79 %: atención. Menos de 50 %: hay que empujar.' : 'Tus metas del mes', mias.length
            ? h('ul', { class: 'anillos' }, mias.map((m) => anillo({ titulo: m.nombre, porcentaje: m.porcentaje, texto: `${fmtMeta(m, m.valor)} de ${fmtMeta(m, m.meta)}`, enlace: `#metas?mes=${r.mes}` })))
            : h('ul', { class: 'anillos' }, anillo({ titulo: 'Lugares con día', porcentaje: pctDe(c.lugaresProgramados, r.lugares.total), texto: `${fmtN.format(c.lugaresProgramados)} de ${fmtN.format(r.lugares.total)}` }),
              anillo({ titulo: 'Días con jornada', porcentaje: pctDe(c.conJornada, c.dias), texto: `${fmtN.format(c.conJornada)} de ${fmtN.format(c.dias)}` })), null, { ancho: 2 }),
          proxCarta()),
      ];
    },
    ruta: async () => {
      const dias = (c.dias_lista ?? []).slice().sort((a, b) => a.fecha.localeCompare(b.fecha));
      return [
        tarjetas([
          cartaBI({ ico: 'caja', titulo: 'Días programados', valor: fmtN.format(c.dias), enlace: `#jornadas?mes=${r.mes}`, destacada: true }),
          cartaBI({ ico: 'receta', titulo: 'Días con jornada', valor: `${fmtN.format(c.conJornada)} de ${fmtN.format(c.dias)}`, enlace: `#jornadas?mes=${r.mes}&sec=jornadas` }),
          cartaBI({ ico: 'venta', titulo: 'Km del mes', valor: fmtN.format(r.jornadas.km), nota: r.jornadas.kmReales ? `${fmtN.format(r.jornadas.kmReales)} km reales` : `${fmtN.format(r.jornadas.total)} jornada(s)` }),
          cartaBI({ ico: 'medico', titulo: 'Jornadas realizadas', valor: `${fmtN.format(r.jornadas.realizadas)} de ${fmtN.format(r.jornadas.total)}` }),
        ]),
        h('div', { class: 'tablero' },
          proxCarta(),
          tg('Cobertura del mes', 'Cuánto de tu zona ya tiene día', h('ul', { class: 'anillos' },
            anillo({ titulo: 'Lugares con día', porcentaje: pctDe(c.lugaresProgramados, r.lugares.total), texto: `${fmtN.format(c.lugaresProgramados)} de ${fmtN.format(r.lugares.total)}` }),
            anillo({ titulo: 'Días con jornada', porcentaje: pctDe(c.conJornada, c.dias), texto: `${fmtN.format(c.conJornada)} de ${fmtN.format(c.dias)}` })), null, { ancho: 2 }),
          tg('Tus días del mes', 'Cada cuadro es un día con visita; el azul ya tiene jornada', dias.length ? h('ul', { class: 'rep-dias' }, dias.map((d) => h('li', { class: d.jornada ? 'con' : '' },
            h('strong', {}, String(Number(d.fecha.slice(8, 10)))), h('span', {}, DIAS_SEM[diaPR(d.fecha).getDay()].slice(0, 3)), h('small', {}, `${fmtN.format(d.lugares)} lugar${d.lugares === 1 ? '' : 'es'}`), h('em', {}, d.jornada ? 'Con jornada' : 'Sin jornada'))))
            : h('p', { class: 'tg-vacio' }, 'Aún no tienes días programados este mes.'), null, { ancho: 3 })),
      ];
    },
    zona: async () => [
      tarjetas([
        cartaBI({ ico: 'medico', titulo: 'Lugares en tu zona', valor: fmtN.format(r.lugares.total), destacada: true, enlace: '#misTerritorios' }),
        cartaBI({ ico: 'caja', titulo: 'Provincias', valor: fmtN.format(r.zona.provincias.length) }),
        cartaBI({ ico: 'receta', titulo: 'Municipios', valor: fmtN.format(r.lugares.porMunicipio.length) }),
        cartaBI({ ico: 'venta', titulo: 'Sin ubicación en el mapa', valor: fmtN.format(r.lugares.sinUbicacion ?? 0), nota: r.lugares.sinUbicacion ? 'Avisa para ubicarlos' : 'Todos ubicados' }),
      ]),
      h('div', { class: 'tablero' },
        tg('Lugares por tipo', 'Farmacias y centros de salud de tu zona', dona(r.lugares.porTipo, { centro: 'lugares' }), r.lugares.porTipo.map((x) => [x.nombre, fmtN.format(x.valor)]), { ancho: 2 }),
        tg('Lugares por municipio', 'Los 10 con más lugares', barras(r.lugares.porMunicipio.slice(0, 10), { detalle: (x) => `${x.nombre}, ${x.provincia}: ${fmtN.format(x.valor)} lugares` }), r.lugares.porMunicipio.map((x) => [`${x.nombre}, ${x.provincia}`, fmtN.format(x.valor)]), { ancho: 2 }),
        tg('Tu zona', 'Provincias y municipios que cubres', chipsZona(r.zona), null, { ancho: 3 })),
    ],
    viaticos: async () => [
      tarjetas([
        cartaBI({ ico: 'venta', titulo: 'Viáticos estimados', valor: v.detalle ? RD(v.total) : 'Sin calcular', nota: EST_P[v.estado] ?? null, enlace: `#presupuesto?mes=${r.mes}`, destacada: true }),
        cartaBI({ ico: 'caja', titulo: 'Galones', valor: v.galones != null ? fmtN.format(v.galones) : 'Sin calcular' }),
        cartaBI({ ico: 'receta', titulo: 'Combustible', valor: v.combustibleCalculado != null ? RD(v.combustibleCalculado) : 'Sin calcular', nota: v.tope != null ? `Tope ${RD(v.tope)}` : null }),
        cartaBI({ ico: 'medico', titulo: 'Entregado', valor: RD(v.entregado ?? 0), enlace: `#presupuesto?mes=${r.mes}` }),
      ]),
      ...avisos,
      v.detalle ? h('div', { class: 'tablero' },
        tg('En qué se va el viático', `Estimado del mes: ${RD(v.total)}`, dona(viat, { fmt: RD, centro: 'del mes' }), viat.map((x) => [x.nombre, RD(x.valor)]), { ancho: 2 }),
        tg('Combustible frente al tope', v.tope != null ? `Tope ${v.topeFuente === 'representante' ? 'propio' : 'global'}` : 'Sin tope definido', v.tope != null ? medidor(v.combustibleCalculado, v.tope, { etiqueta: 'Combustible calculado', fmt: RD, marca: v.tope, marcaTexto: `Tope: ${RD(v.tope)}${v.combustibleCalculado > v.tope ? '. Se presupuesta el tope.' : ''}` }) : h('p', { class: 'tg-vacio' }, 'La administración aún no define el tope.'), null, { ancho: 2 }))
        : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Tu viático se calcula cuando tengas jornadas'), v.faltan?.length ? v.faltan.join(' ') : 'Crea tus jornadas del mes.'),
    ],
  };
  const seg = segmentos('Qué ver en tu panel', VISTAS_REP, vistaAct, (id) => irA('inicio', { mes: r.mes, ...(id === 'resumen' ? {} : { vista: id }) }));
  return [
    encabezadoInicio(r, filtroMes(r.mes, 'inicio', vistaAct === 'resumen' ? null : () => `vista=${vistaAct}`, { futuro: true })),
    h('div', { class: 'bi-seg' }, seg),
    ...(await vistas[vistaAct]()),
  ];
}

async function inicioDependiente(r) {
  const f = r.farmacia;
  // Sin comisión (prototipo aprobado): el mes, sus vouchers aprobados y en qué paso va.
  const prog = await api('GET', '/api/mi-progreso').catch(() => null); const mesAct = prog?.meses?.[0] ?? null;
  const cuenta = await api('GET', '/api/banco/mia').then((x) => x.cuenta).catch(() => null);
  let ficha;
  if (f) {
    ficha = h('dl', { class: 'ficha' }, [['Farmacia', f.nombre], ['Provincia', f.provincia], ['Municipio', f.municipio], ['Sector o distrito municipal', f.sector ?? 'Sin registrar'], ['Dirección', f.direccion ?? 'Sin registrar'], ['Teléfono', f.telefono ?? 'Sin registrar']]
      .map(([dt, dd]) => h('div', {}, h('dt', {}, dt), h('dd', {}, dd))));
  } else {
    const sel = campo('farmaciaId', 'Elige tu farmacia', { options: r.candidatas.map((x) => ({ value: x.id, label: `${x.nombre} (${x.municipio}, ${x.provincia})` })), placeholder: r.candidatas.length ? 'Elige tu farmacia' : 'No encontramos coincidencias' });
    const b = h('button', { class: 'btn', type: 'submit', disabled: !r.candidatas.length }, 'Esta es mi farmacia');
    ficha = h('form', { novalidate: true }, h('p', { class: 'hint' }, `Escribiste "${r.farmaciaEscrita.nombre ?? ''}". Elige tu farmacia del catálogo para ubicarla por provincia, municipio y sector. Solo puedes hacerlo una vez; después lo cambia tu supervisor.`), sel, h('div', { class: 'acciones' }, b));
    ficha.addEventListener('submit', async (e) => { e.preventDefault(); if (await enviar(ficha, b, () => api('POST', `/api/usuarios/${yo.id}/farmacia`, { farmaciaId: ficha.farmaciaId.value }))) router(); });
  }
  const est = r.vouchers.porEstado;
  const porEstado = [['aprobado', 'Aprobados'], ['pendiente', 'En revisión'], ['rechazado', 'Declinados'], ['anulado', 'Anulados']].map(([k, l]) => ({ nombre: l, valor: est[k] ?? 0 })).filter((x) => x.valor);
  const porMed = (mesAct?.medicamentos ?? []).map((x) => ({ nombre: x.nombre, valor: x.unidades }));
  const meses = r.vouchers.ventasPorMes.map((x) => ({ nombre: nombreMes(x.nombre), valor: x.valor }));
  const VISTAS_DEP = [['resumen', 'Mi mes'], ['vouchers', 'Mis vouchers'], ['farmacia', 'Mi farmacia']];
  const vistaAct = VISTAS_DEP.some(([id]) => id === param('vista')) ? param('vista') : 'resumen';
  const tarjetas = (xs) => h('ul', { class: 'bi-cartas' }, xs.filter(Boolean));
  const accion = h('section', { class: 'tg tg-2 tg-accion' }, h('h2', {}, '¿Vendiste hoy?'), h('p', {}, 'Carga la foto del voucher; la gerencia lo revisa y cuenta para tu mes.'), h('a', { class: 'btn', href: '#voucher' }, 'Cargar voucher'));
  const cuentaCarta = tg('Tu cuenta de banco', cuenta ? 'Aquí se te paga' : 'Falta registrarla', cuenta ? h('div', {}, tarjetaCuenta(cuenta), h('div', { class: 'acciones' }, h('a', { class: 'btn-sec', href: '#banco' }, 'Cambiar')))
    : h('div', {}, h('p', { class: 'tg-vacio' }, 'Agrega tu cuenta de BHD, Banco Popular o Banreservas para recibir tus pagos.'), h('div', { class: 'acciones' }, h('a', { class: 'btn', href: '#banco' }, 'Agregar mi cuenta'))), null, { ancho: 2 });
  const aprob = mesAct?.aprobados ?? est.aprobado ?? 0; const pend = mesAct?.enRevision ?? est.pendiente ?? 0;
  const vistas = {
    resumen: () => [
      tarjetas([
        cartaBI({ ico: 'venta', titulo: `Vouchers aprobados${mesAct ? ` de ${nombreMesLargo(mesAct.mes)}` : ''}`, valor: RD(mesAct?.totalAprobado ?? 0), nota: mesAct ? `Estado del mes: ${ESTADO_MES_TXT[mesAct.estado]}` : null, enlace: '#misMeses', destacada: true }),
        cartaBI({ ico: 'caja', titulo: 'Paso del mes', valor: mesAct ? ESTADO_MES_TXT[mesAct.estado] : 'Pendiente', nota: mesAct ? notaMesDep(mesAct) : null, enlace: '#misMeses' }),
        cartaBI({ ico: 'receta', titulo: 'Vouchers aprobados', valor: fmtN.format(aprob), enlace: '#misVouchers' }),
        cartaBI({ ico: 'medico', titulo: 'Por revisar', valor: fmtN.format(pend), nota: pend ? 'La gerencia los revisa' : 'Nada pendiente', enlace: '#misVouchers' }),
      ]),
      h('div', { class: 'tablero' },
        tg('Tus ventas aprobadas por mes', 'Últimos 6 meses, en RD$', columnas(meses, { fmt: RD, corto: (n) => fmtC.format(n) }), meses.map((x) => [x.nombre, RD(x.valor)]), { ancho: 2, cols: ['Mes', 'Ventas'] }),
        cuentaCarta, accion,
        instalada() ? null : h('section', { class: 'tg tg-2 tg-accion' }, h('h2', {}, 'Instala la app'), h('p', {}, 'En el celular cargas los vouchers con la cámara, sin buscar la página.'), h('button', { class: 'btn', type: 'button', onclick: () => instalarApp() }, 'Instalar la app'))),
    ],
    vouchers: () => [
      tarjetas([
        cartaBI({ ico: 'receta', titulo: 'Vouchers en total', valor: fmtN.format(r.vouchers.total), enlace: '#misVouchers', destacada: true }),
        cartaBI({ ico: 'caja', titulo: 'Aprobados', valor: fmtN.format(est.aprobado ?? 0) }),
        cartaBI({ ico: 'medico', titulo: 'Pendientes', valor: fmtN.format(est.pendiente ?? 0) }),
        cartaBI({ ico: 'venta', titulo: 'Rechazados', valor: fmtN.format(est.rechazado ?? 0), nota: est.rechazado ? 'Revisa el motivo en Mis vouchers' : null, enlace: '#misVouchers' }),
      ]),
      h('div', { class: 'tablero' },
        tg('Tus vouchers por estado', `${fmtN.format(r.vouchers.total)} en total`, dona(porEstado, { centro: 'vouchers' }), porEstado.map((x) => [x.nombre, fmtN.format(x.valor)]), { ancho: 2 }),
        tg('Unidades por medicamento', 'Vouchers aprobados del mes', barras(porMed, { fmt: (n) => fmtN.format(n), vacio: 'Aún no hay vouchers aprobados este mes.' }), porMed.map((x) => [x.nombre, fmtN.format(x.valor)]), { ancho: 2 }),
        accion),
    ],
    farmacia: () => [
      h('div', { class: 'tablero' }, tg('Tu farmacia', f ? 'Dónde trabajas' : 'Aún no está ligada al catálogo', ficha, null, { ancho: 2 }), cuentaCarta),
    ],
  };
  const seg = segmentos('Qué ver en tu panel', VISTAS_DEP, vistaAct, (id) => irA('inicio', id === 'resumen' ? {} : { vista: id }));
  return [encabezadoInicio(r, null), h('div', { class: 'bi-seg' }, seg), ...vistas[vistaAct]()];
}

// ---------------------------------------------------------------- panel de gestión: pulso del mes, avance y mapa
const ICONO_PULSO = {
  receta: '<path d="M7 3.5h10v17H7z"/><path d="M9.5 8h3a2 2 0 0 1 0 4h-3V8Zm0 4v4M12 12l3 4"/>',
  caja: '<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M4 8l8 4 8-4M12 12v8"/>',
  venta: '<path d="M4 18h16"/><path d="M6 15l4-4 3 3 5-6"/><path d="M15 8h3v3"/>',
  medico: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
};
const iconoPulso = (k) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', 'pulso-ico'); s.innerHTML = ICONO_PULSO[k]; return s; };

/** Comparación en palabras con el mes anterior: más, menos o igual. */
function comparacion(cambio, mesAnt) {
  const nom = nombreMesLargo(mesAnt).split(' ')[0];
  if (cambio == null) return h('span', { class: 'pulso-cmp neutro' }, `Sin datos de ${nom} para comparar`);
  if (cambio === 0) return h('span', { class: 'pulso-cmp neutro' }, `Igual que ${nom}`);
  const sube = cambio > 0;
  return h('span', { class: `pulso-cmp ${sube ? 'sube' : 'baja'}` }, h('span', { 'aria-hidden': 'true' }, sube ? '▲ ' : '▼ '), `${fmtN.format(Math.abs(cambio))} % ${sube ? 'más' : 'menos'} que ${nom}`);
}

function pulsoDelMes(c, mes, mesAnt) {
  const carta = (ico, titulo, valor, cambio, nota, enlace) => h('a', { class: 'pulso-carta', href: enlace }, iconoPulso(ico),
    h('span', { class: 'pulso-tit' }, titulo), h('strong', { class: 'pulso-num' }, valor), comparacion(cambio, mesAnt), nota ? h('span', { class: 'pulso-nota' }, nota) : null);
  const k = `#kpis?desde=${mes}&hasta=${mes}`;
  return h('section', { class: 'pulso', 'aria-labelledby': 'pulso-t' },
    h('h2', { id: 'pulso-t', class: 'pulso-h' }, `Así va ${nombreMesLargo(mes)}`),
    h('div', { class: 'pulso-grid' },
      carta('receta', 'Recetas aprobadas', fmtN.format(c.recetas), c.cambios.recetas, null, `${k}&fuente=recetas`),
      carta('caja', 'Cajas recetadas', fmtN.format(c.cajasRecetadas), c.cambios.cajasRecetadas, `${RD(c.volumenRecetado)} en volumen`, `${k}&fuente=recetas`),
      carta('venta', 'Vendido en farmacias', RD(c.ventas), c.cambios.ventas, `${fmtN.format(c.cajasVendidas)} cajas en vouchers aprobados`, `${k}&fuente=vouchers`),
      carta('medico', 'Médicos que recetaron', fmtN.format(c.medicos), c.cambios.medicos, null, k)));
}

const ESTADO_AVANCE = { bien: ['Vamos bien', '✓'], atencion: ['Atención', '!'], empujar: ['Hay que empujar', '↑'], sin_meta: ['Sin meta', '–'] };
const estadoDe = (p) => (p == null ? 'sin_meta' : p >= 80 ? 'bien' : p >= 50 ? 'atencion' : 'empujar');
/** Una fila de avance: qué es, barra, porcentaje y el estado en palabras (no solo color). */
function filaAvance({ titulo, valor, total, texto, porcentaje, enlace, ayuda }) {
  const p = porcentaje ?? (total ? Math.round((valor / total) * 100) : null);
  const e = estadoDe(p); const [et, simb] = ESTADO_AVANCE[e];
  const cuerpo = [
    h('div', { class: 'av-cab' }, h('span', { class: 'av-tit' }, titulo), h('span', { class: `av-estado ${e}` }, h('span', { 'aria-hidden': 'true', class: 'av-simb' }, simb), et)),
    h('div', { class: 'av-pista', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.min(100, p ?? 0)), 'aria-label': `${titulo}: ${p == null ? 'sin meta' : `${p} %`}` },
      h('span', { class: `av-fill ${e}`, style: `--w:${Math.min(100, p ?? 0)}%` })),
    h('div', { class: 'av-pie' }, h('span', {}, texto), h('strong', {}, p == null ? '' : `${fmtN.format(p)} %`)),
    ayuda ? h('small', { class: 'hint' }, ayuda) : null,
  ];
  return h('li', {}, enlace ? h('a', { class: 'av-fila', href: enlace }, cuerpo) : h('div', { class: 'av-fila' }, cuerpo));
}

function vamosBien(r) {
  const k = r.catalogo; const m = r.metas; const lugares = r.cobertura.reduce((s, x) => s + x.lugares, 0); const prog = r.cobertura.reduce((s, x) => s + x.programados, 0);
  const repsTot = r.equipo.porPosicion.reduce((s, x) => s + x.valor, 0);
  const filas = [
    m?.ventasEquipos ? filaAvance({ titulo: 'Ventas del equipo contra su meta', valor: m.ventasEquipos.total, total: m.ventasEquipos.meta, texto: `${RD(m.ventasEquipos.total)} de ${RD(m.ventasEquipos.meta)}`, enlace: '#metas' })
      : filaAvance({ titulo: 'Ventas del equipo contra su meta', porcentaje: null, texto: 'Aún no hay meta de ventas del equipo', enlace: '#metas', ayuda: 'Ponla en Metas para ver el avance aquí.' }),
    filaAvance({ titulo: 'Metas de los representantes (promedio)', porcentaje: m?.promedio ?? null, texto: m?.promedio != null ? `${fmtN.format(m.representantes.filter((x) => x.promedio != null).length)} representante(s) con meta` : 'Sin metas definidas', enlace: '#metas' }),
    filaAvance({ titulo: 'Lugares con visita programada', valor: prog, total: lugares, texto: lugares ? `${fmtN.format(prog)} de ${fmtN.format(lugares)} lugares de sus zonas` : 'Sin lugares en las zonas', porcentaje: lugares ? undefined : null, enlace: `#cronogramas?mes=${r.mes}` }),
    filaAvance({ titulo: 'Representantes con zona asignada', valor: repsTot - r.equipo.sinZona, total: repsTot, texto: `${fmtN.format(repsTot - r.equipo.sinZona)} de ${fmtN.format(repsTot)}`, porcentaje: repsTot ? undefined : null, enlace: '#representantes' }),
    filaAvance({ titulo: 'Lugares ubicados en el mapa', valor: k.farmacias + k.centros - k.sinUbicacion, total: k.farmacias + k.centros, texto: `${fmtN.format(k.farmacias + k.centros - k.sinUbicacion)} de ${fmtN.format(k.farmacias + k.centros)} farmacias y centros`, enlace: '#establecimientos?sec=auto' }),
    filaAvance({ titulo: 'Hoteles verificados', valor: k.hotelesVerificados, total: k.hoteles, texto: `${fmtN.format(k.hotelesVerificados)} de ${fmtN.format(k.hoteles)}`, porcentaje: k.hoteles ? undefined : null, enlace: '#hoteles' }),
  ];
  return h('section', { class: 'tg tg-2 avance', 'aria-labelledby': 'av-t' }, h('header', {}, h('h2', { id: 'av-t' }, '¿Vamos bien?'), h('p', {}, '80 % o más: vamos bien. De 50 a 79 %: atención. Menos de 50 %: hay que empujar.')), h('ul', { class: 'av-lista' }, filas));
}

/** Mapa de provincias: un solo color, más oscuro donde hay más. Toca una provincia para ver su detalle. */
async function mapaProvincias(r) {
  const { MAPA_RD } = await import('./mapa-rd.js');
  const c = r.comercial; const k = r.catalogo;
  const porNombre = (xs) => new Map(xs.map((x) => [x.nombre, x]));
  const com = porNombre(c?.provincias ?? []); const cat = porNombre(k.provincias);
  const MEDIDAS = [
    ['cajas', 'Cajas recetadas', (p) => com.get(p)?.cajasRecetadas ?? 0, fmtN.format],
    ['ventas', 'Ventas', (p) => com.get(p)?.ventas ?? 0, RD],
    ['medicos', 'Médicos que recetaron', (p) => com.get(p)?.medicos ?? 0, fmtN.format],
    ['lugares', 'Farmacias y centros', (p) => cat.get(p)?.valor ?? 0, fmtN.format],
  ];
  const caja = h('div', { class: 'mapa-caja' });
  const RAMPA = ['#DCE8F2', '#A9C7DE', '#6F9EC4', '#2F6E9E', '#003463'];
  const pintar = (clave) => {
    const [, etq, val, fmt] = MEDIDAS.find((x) => x[0] === clave);
    const valores = MAPA_RD.provincias.map((p) => val(p.nombre)); const max = Math.max(...valores, 0);
    const paso = (v) => (v <= 0 || !max ? -1 : Math.min(4, Math.floor((v / max) * 5 - 1e-9)));
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${MAPA_RD.ancho} ${MAPA_RD.alto}`); svg.setAttribute('class', 'mapa-rd'); svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', `Mapa de provincias: ${etq}`);
    const tip = h('div', { class: 'mapa-tip', role: 'status', hidden: true });
    const mostrar = (p, v, ev) => {
      const x = com.get(p.nombre); const l = cat.get(p.nombre);
      tip.replaceChildren(h('strong', {}, p.nombre), h('span', {}, `${etq}: ${fmt(v)}`), x ? h('span', {}, `${fmtN.format(x.recetas)} receta(s), ${RD(x.ventas)} vendido`) : null, l ? h('span', {}, `${fmtN.format(l.farmacias)} farmacias, ${fmtN.format(l.centros)} centros`) : null);
      tip.hidden = false;
      const b = caja.getBoundingClientRect(); const pt = ev?.clientX != null ? [ev.clientX - b.left, ev.clientY - b.top] : [(p.x / MAPA_RD.ancho) * b.width, (p.y / MAPA_RD.alto) * b.height];
      tip.style.left = `${Math.min(Math.max(pt[0], 90), b.width - 90)}px`; tip.style.top = `${Math.max(pt[1] - 12, 10)}px`;
    };
    for (const p of MAPA_RD.provincias) {
      const v = val(p.nombre); const s = paso(v);
      const a = document.createElementNS(ns, 'a'); a.setAttribute('href', `#kpis?desde=${r.mes}&hasta=${r.mes}&provincia=${encodeURIComponent(p.nombre)}`);
      a.setAttribute('aria-label', `${p.nombre}: ${etq} ${fmt(v)}`);
      const path = document.createElementNS(ns, 'path'); path.setAttribute('d', p.d); path.setAttribute('fill', s < 0 ? '#EEF3F8' : RAMPA[s]); path.setAttribute('class', 'mapa-prov');
      a.append(path);
      a.addEventListener('pointermove', (ev) => mostrar(p, v, ev)); a.addEventListener('focus', () => mostrar(p, v)); a.addEventListener('pointerleave', () => { tip.hidden = true; }); a.addEventListener('blur', () => { tip.hidden = true; });
      svg.append(a);
    }
    // Cada tono cubre (max·i/5, max·(i+1)/5]; se muestran solo los tramos que pueden tener valores.
    const rangos = RAMPA.map((col, i) => { const lo = Math.floor((max * i) / 5) + 1; const hi = Math.floor((max * (i + 1)) / 5);
      return max && lo <= hi ? h('li', {}, h('span', { class: 'sw', style: `background:${col}` }), lo === hi ? fmt(lo) : `${fmt(lo)} a ${fmt(hi)}`) : null; }).filter(Boolean);
    const top = MAPA_RD.provincias.map((p) => ({ nombre: p.nombre, valor: val(p.nombre) })).filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);
    caja.replaceChildren(
      h('div', { class: 'mapa-lienzo' }, svg, tip),
      h('div', { class: 'mapa-lado' },
        h('ul', { class: 'mapa-leyenda', 'aria-label': 'Leyenda' }, h('li', {}, h('span', { class: 'sw', style: 'background:#EEF3F8;border:1px solid #9FB6CA' }), 'Nada todavía'), ...rangos),
        h('h3', { class: 'mapa-sub' }, 'Las 5 provincias con más'),
        barras(top.slice(0, 5), { fmt, enlace: (x) => `#kpis?desde=${r.mes}&hasta=${r.mes}&provincia=${encodeURIComponent(x.nombre)}`, vacio: `Sin ${etq.toLowerCase()} este mes.` })));
    tabla.replaceChildren(h('summary', {}, 'Ver como tabla'), h('table', { class: 'tabla' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Provincia'), h('th', { scope: 'col' }, etq))),
      h('tbody', {}, top.map((x) => h('tr', {}, h('td', {}, x.nombre), h('td', {}, fmt(x.valor)))))));
  };
  const tabla = h('details', { class: 'tg-tabla' });
  let actual = c ? 'cajas' : 'lugares';
  const seg = h('div', { class: 'mapa-medida' });
  const pintarSeg = () => seg.replaceChildren(segmentos('Qué mostrar en el mapa', MEDIDAS.map(([id, l]) => [id, l]), actual, (id) => { actual = id; pintarSeg(); pintar(id); }));
  pintarSeg(); pintar(actual);
  return h('section', { class: 'tg tg-3 mapa-tg', 'aria-labelledby': 'mapa-t' }, h('header', {}, h('h2', { id: 'mapa-t' }, '¿Dónde se mueve?'), h('p', {}, `Más oscuro, más movimiento en ${nombreMesLargo(r.mes)}. Toca una provincia para ver su detalle.`)), seg, caja, tabla);
}

/** Anillo de avance (0 a 100 %) con el porcentaje al centro y el estado en palabras debajo (no solo color). */
function anillo({ titulo, porcentaje, texto, enlace }) {
  const p = porcentaje == null ? null : Math.max(0, Math.round(porcentaje));
  const e = estadoDe(p); const [et, simb] = ESTADO_AVANCE[e];
  const R = 34; const C = 2 * Math.PI * R; const lleno = p == null ? 0 : Math.min(100, p);
  const svg = `<svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="${R}" class="an-pista"/>${lleno > 0 ? `<circle cx="42" cy="42" r="${R}" class="an-fill ${e}" stroke-dasharray="${(lleno / 100) * C} ${C}" transform="rotate(-90 42 42)"/>` : ''}</svg>`;
  const graf = h('span', { class: 'an-graf' }); graf.innerHTML = svg;
  graf.append(h('span', { class: 'an-num' }, p == null ? '–' : `${fmtN.format(p)} %`));
  const cuerpo = [graf, h('span', { class: 'an-tit' }, titulo), h('span', { class: `av-estado ${e}` }, h('span', { 'aria-hidden': 'true', class: 'av-simb' }, simb), et), texto ? h('span', { class: 'an-texto' }, texto) : null];
  const attrs = { class: 'anillo', role: 'group', 'aria-label': `${titulo}: ${p == null ? 'sin meta' : `${p} %`}, ${et}` };
  return h('li', {}, enlace ? h('a', { ...attrs, href: enlace }, cuerpo) : h('div', attrs, cuerpo));
}
/** Dona de partes de un total, con leyenda que dice cantidad y porcentaje (el color no carga solo el dato). */
const TONOS = ['#003463', '#3085AC', '#246C8E', '#7FB0CC', '#0F2A44', '#A9C7DE', '#52677A', '#C7D6E3'];
function dona(items, { fmt = fmtN.format, centro = 'en total' } = {}) {
  const xs = items.filter((x) => x.valor > 0);
  if (!xs.length) return h('p', { class: 'tg-vacio' }, 'Sin datos todavía.');
  const total = xs.reduce((n, x) => n + x.valor, 0);
  const lista = xs.length > TONOS.length ? [...xs.slice(0, TONOS.length - 1), { nombre: 'Otros', valor: xs.slice(TONOS.length - 1).reduce((n, x) => n + x.valor, 0) }] : xs;
  const R = 40; const C = 2 * Math.PI * R; let acum = 0;
  const arcos = lista.map((x, i) => { const largo = (x.valor / total) * C; const gap = lista.length > 1 ? Math.min(2, largo / 3) : 0;
    const a = `<circle cx="60" cy="60" r="${R}" fill="none" stroke="${TONOS[i]}" stroke-width="18" stroke-dasharray="${Math.max(0, largo - gap)} ${C}" stroke-dashoffset="${-acum}" transform="rotate(-90 60 60)"/>`; acum += largo; return a; }).join('');
  const graf = h('div', { class: 'dona-graf', role: 'img', 'aria-label': lista.map((x) => `${x.nombre}: ${fmt(x.valor)}`).join('; ') });
  graf.innerHTML = `<svg viewBox="0 0 120 120" aria-hidden="true">${arcos}</svg>`;
  graf.append(h('span', { class: 'dona-centro' }, h('strong', {}, fmt(total)), h('span', {}, centro)));
  return h('div', { class: 'dona' }, h('div', { class: 'dona-in' }, graf,
    h('ul', { class: 'dona-ley' }, lista.map((x, i) => h('li', {}, h('span', { class: 'sw', style: `background:${TONOS[i]}` }), h('span', { class: 'dona-n' }, x.nombre), h('strong', {}, fmt(x.valor)), h('span', { class: 'dona-p' }, `${fmtN.format(Math.round((x.valor / total) * 100))} %`))))));
}
/** Tarjeta de cifra estilo tablero: título, número grande, comparación corta y enlace. */
function cartaBI({ titulo, valor, nota, cambio, mesAnt, enlace, destacada, ico }) {
  const cuerpo = [h('span', { class: 'bi-cab' }, ico ? iconoPulso(ico) : null, h('span', { class: 'bi-tit' }, titulo)), h('strong', { class: 'bi-num' }, valor),
    cambio !== undefined ? comparacion(cambio, mesAnt) : null, nota ? h('span', { class: 'bi-nota' }, nota) : null];
  return h('li', {}, enlace ? h('a', { class: `bi-carta${destacada ? ' destacada' : ''}`, href: enlace }, cuerpo) : h('div', { class: `bi-carta${destacada ? ' destacada' : ''}` }, cuerpo));
}

const VISTAS_GESTION = [['resumen', 'Resumen'], ['ventas', 'Ventas y recetas'], ['equipo', 'Equipo'], ['lugares', 'Lugares']];
async function inicioGestion(r) {
  const k = r.catalogo; const e = r.equipo; const v = r.viaticos; const c = r.comercial; const m = r.metas;
  const vistaAct = VISTAS_GESTION.some(([id]) => id === param('vista')) ? param('vista') : 'resumen';
  const kq = `#kpis?desde=${r.mes}&hasta=${r.mes}`;
  const alertas = [
    e.solicitudes ? ['#solicitudes?sec=pendientes', e.solicitudes, 'solicitud(es) de cuenta'] : null,
    r.vouchersPendientes ? ['#revisar', r.vouchersPendientes, 'voucher(s) por revisar'] : null,
    e.sinZona ? ['#representantes', e.sinZona, 'representante(s) sin zona'] : null,
    e.dependientesSinFarmacia ? ['#solicitudes?sec=dependientes', e.dependientesSinFarmacia, 'dependiente(s) sin farmacia'] : null,
    k.sinUbicacion ? ['#establecimientos?sec=auto', k.sinUbicacion, 'lugar(es) sin ubicación'] : null,
  ].filter(Boolean);
  const atender = alertas.length ? h('section', { class: 'bi-atender', 'aria-label': 'Para atender' }, h('strong', {}, 'Para atender'),
    h('ul', {}, alertas.map(([href, n, t]) => h('li', {}, h('a', { href }, h('span', { class: 'bi-atender-n' }, fmtN.format(n)), ` ${t}`))))) : null;
  const lugares = r.cobertura.reduce((s, x) => s + x.lugares, 0); const prog = r.cobertura.reduce((s, x) => s + x.programados, 0);
  const repsTot = e.porPosicion.reduce((s, x) => s + x.valor, 0); const ubic = k.farmacias + k.centros;
  const pctDe = (a, b) => (b ? (a / b) * 100 : null);
  const anillos = () => tg('¿Vamos bien?', '80 % o más: vamos bien. De 50 a 79 %: atención. Menos de 50 %: hay que empujar.', h('ul', { class: 'anillos' },
    anillo({ titulo: 'Ventas contra la meta', porcentaje: m?.ventasEquipos ? pctDe(m.ventasEquipos.total, m.ventasEquipos.meta) : null, texto: m?.ventasEquipos ? `${RD(m.ventasEquipos.total)} de ${RD(m.ventasEquipos.meta)}` : 'Pon la meta en Metas', enlace: '#metas' }),
    anillo({ titulo: 'Metas de los representantes', porcentaje: m?.promedio ?? null, texto: 'Promedio del equipo', enlace: `#metas?mes=${r.mes}` }),
    anillo({ titulo: 'Lugares con visita', porcentaje: pctDe(prog, lugares), texto: `${fmtN.format(prog)} de ${fmtN.format(lugares)}`, enlace: `#cronogramas?mes=${r.mes}` }),
    anillo({ titulo: 'Lugares en el mapa', porcentaje: pctDe(ubic - k.sinUbicacion, ubic), texto: `${fmtN.format(ubic - k.sinUbicacion)} de ${fmtN.format(ubic)}`, enlace: '#establecimientos?sec=auto' })), null, { ancho: 2 });
  const medsTop = c ? tg('Medicamentos que más se mueven', 'Cajas recetadas y vendidas este mes', barrasDobles(c.medicamentos.slice(0, 8), [['recetadas', 'Recetadas'], ['vendidas', 'Vendidas']], { enlace: () => kq }),
    c.medicamentos.map((x) => [x.nombre, fmtN.format(x.recetadas), fmtN.format(x.vendidas)]), { ancho: 2, cols: ['Medicamento', 'Recetadas', 'Vendidas'] }) : null;
  const porRep = m?.representantes?.length ? h('section', { class: 'tg tg-2 avance', 'aria-labelledby': 'rep-t' }, h('header', {}, h('h2', { id: 'rep-t' }, 'Cómo va cada representante'), h('p', {}, 'Promedio de sus metas del mes')),
    h('ul', { class: 'av-lista' }, m.representantes.map((x) => filaAvance({ titulo: `${x.nombre}${x.posicion ? `, ${x.posicion}` : ''}`, porcentaje: x.promedio, texto: x.promedio == null ? 'Sin meta definida' : 'De sus metas', enlace: `#metas?rep=${x.id}&mes=${r.mes}` })))) : null;
  const tarjetas = (xs) => h('ul', { class: 'bi-cartas' }, xs.filter(Boolean));
  const provinciasBar = (campo, fmt) => (c?.provincias ?? []).map((x) => ({ nombre: x.nombre, valor: x[campo] ?? 0 })).filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor).slice(0, 10);
  const vistas = {
    resumen: async () => [
      tarjetas([
        c ? cartaBI({ ico: 'receta', titulo: 'Recetas aprobadas', valor: fmtN.format(c.recetas), cambio: c.cambios.recetas, mesAnt: r.mesAnterior, enlace: `${kq}&fuente=recetas`, destacada: true }) : null,
        c ? cartaBI({ ico: 'venta', titulo: 'Vendido en farmacias', valor: RD(c.ventas), cambio: c.cambios.ventas, mesAnt: r.mesAnterior, enlace: `${kq}&fuente=vouchers` }) : null,
        c ? cartaBI({ ico: 'medico', titulo: 'Médicos que recetaron', valor: fmtN.format(c.medicos), cambio: c.cambios.medicos, mesAnt: r.mesAnterior, enlace: kq }) : null,
        cartaBI({ ico: 'caja', titulo: 'Representantes activos', valor: fmtN.format(repsTot), nota: e.sinZona ? `${fmtN.format(e.sinZona)} sin zona` : 'Todos con zona', enlace: '#representantes' }),
      ]),
      atender,
      h('div', { class: 'tablero' }, anillos(), medsTop ?? tg('Medicamentos que más se mueven', null, h('p', { class: 'tg-vacio' }, 'Sin datos de este mes.'), null, { ancho: 2 }), await mapaProvincias(r)),
    ],
    ventas: async () => [
      tarjetas([
        c ? cartaBI({ ico: 'receta', titulo: 'Recetas aprobadas', valor: fmtN.format(c.recetas), cambio: c.cambios.recetas, mesAnt: r.mesAnterior, enlace: `${kq}&fuente=recetas`, destacada: true }) : null,
        c ? cartaBI({ ico: 'caja', titulo: 'Cajas recetadas', valor: fmtN.format(c.cajasRecetadas), cambio: c.cambios.cajasRecetadas, mesAnt: r.mesAnterior, nota: `${RD(c.volumenRecetado)} en volumen`, enlace: `${kq}&fuente=recetas` }) : null,
        c ? cartaBI({ ico: 'venta', titulo: 'Vendido en farmacias', valor: RD(c.ventas), cambio: c.cambios.ventas, mesAnt: r.mesAnterior, nota: `${fmtN.format(c.cajasVendidas)} cajas`, enlace: `${kq}&fuente=vouchers` }) : null,
        c ? cartaBI({ ico: 'medico', titulo: 'Médicos que recetaron', valor: fmtN.format(c.medicos), cambio: c.cambios.medicos, mesAnt: r.mesAnterior, enlace: kq }) : null,
      ]),
      c ? null : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Aún no hay ventas ni recetas este mes'), 'Aparecen cuando se aprueben vouchers y recetas.'),
      c ? h('div', { class: 'tablero' },
        medsTop,
        tg('Ventas por provincia', 'Las 10 que más venden', barras(provinciasBar('ventas'), { fmt: RD, enlace: (x) => `${kq}&provincia=${encodeURIComponent(x.nombre)}`, vacio: 'Sin ventas este mes.' }), null, { ancho: 1 }),
        tg('Cajas recetadas por provincia', 'Las 10 con más recetas', barras(provinciasBar('cajasRecetadas'), { enlace: (x) => `${kq}&provincia=${encodeURIComponent(x.nombre)}`, vacio: 'Sin recetas este mes.' }), null, { ancho: 1 }),
        await mapaProvincias(r)) : null,
    ],
    equipo: async () => {
      const viajes = v ? v.porRepresentante.filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor) : [];
      return [
        tarjetas([
          cartaBI({ ico: 'medico', titulo: 'Cuentas activas', valor: fmtN.format(e.activos), nota: `${fmtN.format(repsTot)} representantes`, enlace: '#usuarios', destacada: true }),
          cartaBI({ ico: 'caja', titulo: 'Días programados', valor: fmtN.format(r.cronogramas.dias), nota: `${fmtN.format(r.cronogramas.representantesConDias)} representante(s)`, enlace: `#cronogramas?mes=${r.mes}` }),
          cartaBI({ ico: 'receta', titulo: 'Metas (promedio)', valor: m?.promedio != null ? `${fmtN.format(m.promedio)} %` : 'Sin meta', nota: 'De los representantes', enlace: `#metas?mes=${r.mes}` }),
          v ? cartaBI({ ico: 'venta', titulo: 'Viáticos solicitados', valor: RD(v.totales.total), nota: `${RD(v.totales.entregado)} entregados`, enlace: `#viaticos?mes=${r.mes}` }) : null,
        ]),
        atender,
        h('div', { class: 'tablero' },
          porRep ?? tg('Cómo va cada representante', null, h('p', { class: 'tg-vacio' }, 'Aún no hay metas este mes.'), null, { ancho: 2 }),
          tg('Equipo por posición', 'Representantes activos', dona(e.porPosicion, { centro: 'representantes' }), e.porPosicion.map((x) => [x.nombre, fmtN.format(x.valor)]), { ancho: 1 }),
          tg('Cuentas por rol', `${fmtN.format(e.activos)} cuentas activas`, dona(e.porRol.map((x) => ({ nombre: ROLES[x.nombre] ?? x.nombre, valor: x.valor })), { centro: 'cuentas' }), null, { ancho: 1 }),
          tg('Cobertura por representante', 'Lugares de su zona con día este mes', r.cobertura.length ? h('ul', { class: 'av-lista' }, r.cobertura.map((x) => filaAvance({ titulo: `${x.nombre}${x.posicion ? `, ${x.posicion}` : ''}`, valor: x.programados, total: x.lugares, porcentaje: x.lugares ? undefined : null, texto: x.lugares ? `${fmtN.format(x.programados)} de ${fmtN.format(x.lugares)} lugares` : 'Sin lugares en su zona', enlace: `#cronogramas?rep=${x.id}&mes=${r.mes}` })))
            : h('p', { class: 'tg-vacio' }, 'Aún no hay representantes activos.'), null, { ancho: 2 }),
          tg('Viáticos por representante', v ? `Presupuestos de ${nombreMes(r.mes)}` : 'Solo para gestión y finanzas', v ? barras(viajes, { fmt: RD, enlace: () => `#viaticos?mes=${r.mes}`, vacio: 'Nadie ha solicitado viáticos este mes.' }) : h('p', { class: 'tg-vacio' }, 'Sin acceso.'), null, { ancho: 2 })),
      ];
    },
    lugares: async () => [
      tarjetas([
        cartaBI({ ico: 'caja', titulo: 'Farmacias', valor: fmtN.format(k.farmacias), enlace: '#catalogo?ver=farmacias', destacada: true }),
        cartaBI({ ico: 'medico', titulo: 'Centros de salud', valor: fmtN.format(k.centros), nota: 'Hospitales, clínicas, UNAP y más', enlace: '#establecimientos' }),
        cartaBI({ ico: 'receta', titulo: 'Hoteles verificados', valor: `${fmtN.format(k.hotelesVerificados)} de ${fmtN.format(k.hoteles)}`, enlace: '#hoteles' }),
        cartaBI({ ico: 'venta', titulo: 'Sin ubicación en el mapa', valor: fmtN.format(k.sinUbicacion), nota: k.sinUbicacion ? 'Ubícalos para planificar rutas' : 'Todos ubicados', enlace: '#establecimientos?sec=auto' }),
      ]),
      h('div', { class: 'tablero' },
        tg('Lugares por provincia', 'Toca una provincia para ver sus farmacias', barrasDobles(k.provincias.slice(0, 12), [['farmacias', 'Farmacias'], ['centros', 'Centros de salud']], { enlace: (x) => `#catalogo?ver=farmacias&provincia=${encodeURIComponent(x.nombre)}` }),
          k.provincias.map((x) => [x.nombre, fmtN.format(x.farmacias), fmtN.format(x.centros)]), { ancho: 2, cols: ['Provincia', 'Farmacias', 'Centros'] }),
        tg('Centros de salud por tipo', `${fmtN.format(k.centros)} en total`, dona(k.porTipo, { centro: 'lugares' }), k.porTipo.map((x) => [x.nombre, fmtN.format(x.valor)]), { ancho: 2 }),
        h('section', { class: 'tg tg-3 tg-accion' }, h('h2', {}, 'Accesos rápidos'),
          h('div', { class: 'accesos' }, [['#cronogramas', 'Programar cronogramas'], ['#representantes', 'Zonas de representantes'], ['#establecimientos?sec=auto', 'Registrar centros de salud'], ['#hoteles', 'Verificar hoteles'], [`#viaticos?mes=${r.mes}`, 'Presupuestos de viáticos']].map(([href, t]) => h('a', { class: 'btn-sec', href }, t))))),
    ],
  };
  const seg = segmentos('Qué ver en el panel', VISTAS_GESTION, vistaAct, (id) => irA('inicio', { mes: r.mes, ...(id === 'resumen' ? {} : { vista: id }) }));
  return [
    encabezadoInicio(r, filtroMes(r.mes, 'inicio', vistaAct === 'resumen' ? null : () => `vista=${vistaAct}`, { futuro: true })),
    h('div', { class: 'bi-seg' }, seg),
    ...(await vistas[vistaAct]()),
  ];
}

/** Inicio del médico: sus aportes (lo que configuró la administración), no recetas ni ventas. */
async function inicioMedico(r) {
  const items = yo.aportes ?? [];
  // "Dra. Ana Pérez" → "Dra. Ana": el saludo lleva el título si lo tiene.
  const w = r.usuario.nombre.split(/\s+/); const nombre = /^dr[a]?\.?$/i.test(w[0]) && w[1] ? `${w[0]} ${w[1]}` : w[0];
  let cuenta = null; try { const m = (await api('GET', '/api/medico/perfil')).item; cuenta = m ? (await cuentaMedico(m.id))?.cuenta ?? null : null; } catch { /* sin ficha */ }
  if (!items.length) return vista(`Hola, ${nombre}`, r.ficha?.especialidad ?? null,
    h('div', { class: 'tarjeta vacio' }, h('strong', {}, yo.aporteElegido ? `Elegiste el ${APORTE_TIPO_TXT[yo.aporteElegido]}` : 'Todavía no participas en un aporte'),
      yo.aporteElegido ? 'La gerencia lo está activando. Mientras tanto, carga tus recetas: cuentan para tu aporte.' : 'Cuando la administración te asigne tu aporte (anual, mensual o por rango), aquí verás tus meses cumplidos y los medicamentos con los que nos apoyas.'),
    h('div', { class: 'acciones' }, h('a', { class: 'btn', href: '#receta' }, 'Cargar recetas'), h('a', { class: 'btn-sec', href: '#miPerfilMedico' }, 'Ver mi perfil')));
  // Sin montos (prototipo aprobado): meses cumplidos, recetas del mes y medicamentos que apoya.
  const prog = await api('GET', '/api/mi-progreso').catch(() => null);
  const a = prog?.mesActual;
  return vista(`Hola, ${nombre}`, `${r.ficha?.especialidad ? `${r.ficha.especialidad}. ` : ''}Tu apoyo con FERSUAZ: meses cumplidos y medicamentos.`,
    cuenta ? null : h('div', { class: 'aviso' }, 'Registra tu cuenta de banco para recibir tus pagos. ', h('a', { href: '#miBancoMedico' }, 'Agregar mi cuenta')),
    h('div', { class: 'acciones' }, h('a', { class: 'btn', href: '#receta' }, 'Cargar recetas'), h('a', { class: 'btn-sec', href: '#miApoyo' }, 'Ver mi apoyo')),
    a ? barraEstados(nombreMesLargo(a.mes), PASOS_DEP, a.estado, a.estado === 'en_revision' ? `Tienes ${fmtN.format(a.enRevision)} receta(s) en revisión.` : a.estado === 'pendiente' ? 'Todavía no hay recetas tuyas este mes.' : a.estado === 'aprobado' ? 'Tus recetas del mes están revisadas.' : 'Mes aprobado y completo.') : null,
    h('ul', { class: 'bi-cartas' },
      cartaBI({ ico: 'receta', titulo: 'Meses completados', valor: prog ? `${fmtN.format(prog.completados)} de ${fmtN.format(prog.evaluados)}` : '—', nota: 'Este año', enlace: '#miApoyo', destacada: true }),
      cartaBI({ ico: 'caja', titulo: 'Recetas este mes', valor: fmtN.format(a?.recetas ?? 0), nota: a ? `${fmtN.format(a.aprobadas)} aprobada(s) · ${fmtN.format(a.enRevision)} en revisión` : null, enlace: '#misRecetas' }),
      cartaBI({ ico: 'venta', titulo: 'Medicamentos que nos apoyas', valor: fmtN.format(prog?.medicamentos?.length ?? 0), nota: prog?.medicamentosMes ? nombreMesLargo(prog.medicamentosMes) : null, enlace: '#miApoyo' }),
      cartaBI({ ico: 'medico', titulo: 'Tu aporte', valor: fmtN.format(items.filter((p) => p.estado !== 'cerrado').length), nota: items.filter((p) => p.estado !== 'cerrado').map((p) => APORTE_NOMBRE[p.tipo]).join(', ') })),
    instalada() ? null : h('section', { class: 'tarjeta mp-instalar' }, h('span', { class: 'lateral-instalar-f', 'aria-hidden': 'true' }, 'F'),
      h('div', {}, h('h2', {}, 'Lleva FERSUAZ en tu celular o tu PC'), h('p', {}, 'Instala la app: abres tus recetas y tus meses con un toque, y te llegan los avisos al momento.')),
      h('button', { class: 'btn', type: 'button', onclick: () => instalarApp() }, 'Instalar la app')));
}
/** Mapa de pagos del médico: una línea de tiempo con lo pagado, lo por pagar y lo que viene, de todas sus modalidades. */
const MAPA_ESTADO = {
  pagado: ['Pagado', 'mp-pagado'], atrasado: ['En proceso de pago', 'mp-listo'], listo: ['Listo para pagar', 'mp-listo'], programado: ['Programado', 'mp-prog'],
  sin_pago: ['Sin pago este mes', 'mp-sin'], evaluando: ['Evaluando el mes', 'mp-prog'], en_curso: ['Mes en curso', 'mp-curso'],
};
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaCorta = (f) => `${Number(f.slice(8, 10))} ${MESES_CORTOS[Number(f.slice(5, 7)) - 1]} ${f.slice(0, 4)}`;
const rangoPago = (x) => (x.hasta && x.hasta.slice(0, 7) === x.fecha.slice(0, 7) ? `Del ${Number(x.fecha.slice(8, 10))} al ${fechaCorta(x.hasta)}` : fechaCorta(x.fecha));
function mapaDePagos(items, { titulo = 'Mapa de tus pagos', texto = null, conModalidad = true } = {}) {
  const hitos = items.flatMap((p) => (p.mapa ?? []).map((x) => ({ ...x, tipo: p.tipo, modalidad: conModalidad ? APORTE_NOMBRE[p.tipo] : null })))
    .sort((a, b) => (a.estado !== 'pagado') - (b.estado !== 'pagado') || a.fecha.localeCompare(b.fecha));
  // La 4.ª semana del mes siguiente es solo para mensual y rango; el anual se paga al cumplir los meses mínimos.
  const tipos = new Set(items.map((p) => p.tipo)); const conAnual = tipos.has('anual'); const conMes = tipos.has('mensual') || tipos.has('rango');
  const textoDef = conAnual && conMes ? 'Mensual y rango: lo de un mes se paga la 4.ª semana del mes siguiente, si cumples la meta. Anual: cada medicamento se paga al cumplir sus meses mínimos de apoyo.'
    : conAnual ? 'Cada medicamento se paga cuando cumple sus meses mínimos de apoyo, según su categoría en Close Up (que se actualiza el 18 de cada mes).'
      : 'Lo que hiciste en un mes se paga la 4.ª semana del mes siguiente, si estás activo y cumples la meta.';
  const cab = h('header', { class: 'mp-cab' }, h('h2', {}, titulo), h('p', {}, texto ?? textoDef));
  if (!hitos.length) return h('section', { class: 'tarjeta mp' }, cab, h('p', { class: 'hint' }, 'Todavía no hay pagos ni meses en evaluación. Cuando cierre el primer mes, aquí se verá cuándo se paga.'));
  const primeroPorVenir = hitos.findIndex((x) => x.estado !== 'pagado');
  return h('section', { class: 'tarjeta mp', 'aria-labelledby': 'mp-t' }, (cab.querySelector('h2').id = 'mp-t', cab),
    h('ol', { class: 'mp-linea' }, ...hitos.map((x, i) => {
      const [txt0, cls] = MAPA_ESTADO[x.estado] ?? [x.estado, 'mp-prog']; const txt = x.estado === 'en_curso' && String(x.clave).startsWith('ciclo') ? 'Ciclo en curso' : txt0;
      return h('li', { class: `mp-hito ${cls}${i === primeroPorVenir ? ' mp-proximo' : ''}`, 'aria-current': i === primeroPorVenir ? 'step' : null },
        h('span', { class: 'mp-punto', 'aria-hidden': 'true' }, x.estado === 'pagado' ? '✓' : ''),
        h('div', { class: 'mp-txt' },
          h('span', { class: 'mp-fecha' }, x.estado === 'pagado' ? `Pagado el ${fechaCorta(x.fecha)}` : x.tipo === 'anual' ? 'Al cumplir los meses mínimos' : rangoPago(x)),
          h('strong', {}, `${x.titulo[0].toUpperCase()}${x.titulo.slice(1)}`), x.modalidad ? h('span', { class: 'mp-mod' }, x.modalidad) : null,
          h('span', { class: 'mp-estado' }, txt, x.monto ? ` · ${RD(x.monto)}${x.estado === 'pagado' ? ' neto' : ' neto estimado'}` : ''),
          x.nota ? h('small', {}, x.nota) : null));
    })));
}
// ---------------------------------------------------------------- finanzas
// Solo pagos: aportes a médicos y reportes a farmacias. Lo que toca hoy, lo que está por pagar, lo que viene,
// el historial y la trazabilidad de cada acción.
const FIN_ACCION = {
  aporte_pagado: 'Registró el pago de un aporte', reporte_farmacia_pagado: 'Registró el pago de un reporte de farmacia',
  cuenta_banco_medico_registrada: 'Registró la cuenta de banco de un médico', cuenta_banco_medico_actualizada: 'Cambió la cuenta de banco de un médico',
  cuenta_banco_farmacia_registrada: 'Registró la cuenta de banco de una farmacia', cuenta_banco_farmacia_actualizada: 'Cambió la cuenta de banco de una farmacia',
  reporte_farmacia_aprobado: 'Aprobó un reporte de farmacia', reporte_farmacia_rechazado: 'Rechazó un reporte de farmacia', finanzas_cuenta_vista: 'Abrió la cuenta de banco para pagar',
  comision_pagada: 'Registró el pago de una comisión', finanzas_reporte_bancario: 'Abrió el reporte de pagos con datos bancarios',
  login: 'Entró al sistema', logout: 'Salió del sistema',
};
const accionFin = (a) => FIN_ACCION[a.action] ?? a.action.replace(/_/g, ' ');
const detalleAccion = (a) => {
  const x = a.after ?? {};
  const partes = [x.neto != null ? `Neto ${RD(x.neto)}` : x.monto != null ? RD(x.monto) : null, x.clave ? `Período ${x.clave}` : null, x.referencia ? `Ref. ${x.referencia}` : null, x.cuenta ? `Cuenta ${x.cuenta}` : null, x.numero ? `Cuenta ${x.numero}` : null, x.motivo ? x.motivo : null];
  return partes.filter(Boolean).join(' · ');
};
const horaRD = (iso) => new Date(iso).toLocaleString('es-DO', { timeZone: 'America/Santo_Domingo', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const chipTipoPago = (f) => h('span', { class: `chip ${f.tipo === 'medico' ? 'fz-chip-med' : f.tipo === 'dependiente' ? 'fz-chip-dep' : 'fz-chip-far'}` }, f.tipo === 'medico' ? `Médico · ${APORTE_NOMBRE[f.modalidad] ?? 'Aporte'}` : f.tipo === 'dependiente' ? `Comisión${f.destinatario === 'farmacia' ? ' · a la farmacia' : ' · dependiente'}` : 'Farmacia · Reporte');
/** Pagar la comisión de una dependiente: a ella o a la cuenta de su farmacia (mismo monto, otro destinatario). */
async function pagarComisionFila(f) {
  if (!f.cuentaPropia && !f.cuentaFarmacia) { aviso(`Ni ${f.beneficiario} ni su farmacia tienen cuenta de banco registrada. Pídela para poder pagar.`, 'error'); return false; }
  const opciones = [['dependiente', `${f.beneficiario} (su cuenta)`, f.cuentaPropia], ['farmacia', `${f.farmacia ?? 'La farmacia'} (cuenta de la farmacia)`, f.cuentaFarmacia]];
  const sel = h('select', { id: 'pc-dest' }, ...opciones.map(([v, l, ok]) => h('option', { value: v, disabled: !ok }, ok ? l : `${l}: sin cuenta`)));
  sel.value = f.cuentaPropia ? 'dependiente' : 'farmacia';
  const ref = h('input', { id: 'pc-ref', autocomplete: 'off', placeholder: 'Número de la transferencia' });
  const err = h('div', { role: 'alert' });
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Pagar comisión: ${f.beneficiario}`;
  $('#dialogo-cuerpo').replaceChildren(h('p', {}, `${f.concepto}. A transferir: `, h('strong', {}, RD(f.neto)), '.'),
    h('div', { class: 'field' }, h('label', { for: 'pc-dest' }, 'A quién se le transfiere'), sel),
    h('div', { class: 'field' }, h('label', { for: 'pc-ref' }, 'Referencia ', h('span', { class: 'hint' }, '(opcional)')), ref),
    h('p', { class: 'hint' }, 'Un pago registrado no se borra. La dependiente recibe el aviso.'), err);
  $('#dialogo-ok').textContent = 'Registrar pago';
  for (;;) {
    d.showModal();
    const ok = await new Promise((res) => d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true }));
    if (!ok) return false;
    err.replaceChildren();
    try { await api('POST', `/api/finanzas/comisiones/${f.cierreId}/pagar`, { destinatario: sel.value, referencia: ref.value }); aviso('Listo. Pago de comisión registrado.', 'ok'); return true; }
    catch (e) { err.append(h('div', { class: 'aviso error' }, e.message)); }
  }
}
/** Pagar una fila (médico o farmacia), con la cuenta a la vista y constancia de quién la abrió. */
async function pagarFila(f) {
  if (f.tipo === 'dependiente') { api('POST', '/api/finanzas/vista', { tipo: 'dependiente', id: f.dependienteId }).catch(() => {}); return pagarComisionFila(f); }
  if (f.tipo === 'farmacia') { api('POST', '/api/finanzas/vista', { tipo: 'farmacia', id: f.farmaciaId }).catch(() => {}); return pagarReporte({ ...f.reporte }); }
  if (!f.conCuenta) {
    if (!(await confirmar('Falta la cuenta de banco', `${f.beneficiario} no tiene cuenta registrada. Regístrala para poder pagarle.`, { okTexto: 'Registrar la cuenta' }))) return false;
    if (!(await editarBancoMedico(f.medicoId, f.beneficiario))) return false;
  }
  api('POST', '/api/finanzas/vista', { tipo: 'medico', id: f.medicoId }).catch(() => {});
  return pagarAporte({ id: f.participacionId, medico: f.beneficiario, medicoId: f.medicoId, tipo: f.modalidad }, f.item);
}
const botonPagar = (f, texto = 'Pagar') => h('button', { class: f.conCuenta ? 'btn btn-peq' : 'btn-sec btn-peq', type: 'button', onclick: async () => { if (await pagarFila(f)) router(); } }, f.conCuenta ? texto : 'Registrar cuenta y pagar');
const filaTarea = (t) => h('li', { class: `fz-tarea ${t.prioridad === 'alta' ? 'fz-alta' : ''}` },
  h('span', { class: `fz-tarea-ico fz-${t.clase}`, 'aria-hidden': 'true' }, t.clase === 'pagar' ? '$' : '!'),
  h('div', { class: 'fz-tarea-txt' }, h('strong', {}, t.texto), h('span', { class: 'fz-concepto' }, t.fila.concepto), h('span', {}, [t.fila.detalle, t.fila.diasEsperando ? `Esperando ${t.fila.diasEsperando} día(s)` : 'Listo desde hoy'].filter(Boolean).join(' · '))),
  h('strong', { class: 'fz-tarea-monto' }, RD(t.monto)),
  botonPagar(t.fila));
function inicioFinanzas(d) {
  const t = d.totales;
  const meta = t.pagadoMes + t.listo; const pct = meta ? Math.round((t.pagadoMes / meta) * 100) : 100;
  const nombre = yo.fullName.split(/\s+/)[0];
  const barra = (lbl, v, total, clase) => h('div', { class: 'fz-barra-fila' }, h('div', { class: 'fz-barra-cab' }, h('span', {}, lbl), h('strong', {}, RD(v))),
    h('div', { class: 'fz-barra', role: 'img', 'aria-label': `${lbl}: ${RD(v)}` }, h('span', { class: clase, style: `width:${total ? Math.max(2, Math.round((v / total) * 100)) : 0}%` })));
  return vista(`Hola, ${nombre}`, `${t.listoCantidad ? `Hoy hay ${fmtN.format(t.listoCantidad)} pago(s) listo(s) por ${RD(t.listo)}.` : 'No hay pagos listos hoy.'} Así van los pagos de ${nombreMesLargo(d.mes)}.`,
    h('dl', { class: 'rejilla' },
      kpi('Listo para pagar', RD(t.listo), `${fmtN.format(t.listoCantidad)} pago(s)`, { destacada: true, enlace: '#finHoy' }),
      kpi('Pagado este mes', RD(t.pagadoMes), `${fmtN.format(t.pagadoMesCantidad)} pago(s)`, { enlace: '#finPagos' }),
      kpi('Vence esta semana', RD(t.proximos), `${fmtN.format(t.proximosCantidad)} pago(s)`, { enlace: '#finPendientes' }),
      kpi('Sin cuenta de banco', fmtN.format(t.sinCuenta), t.sinCuenta ? 'No se les puede pagar todavía' : 'Todos tienen cuenta', { enlace: '#finHoy' })),
    h('div', { class: 'fz-cuerpo' },
      h('section', { class: 'tarjeta fz-avance' }, h('h2', {}, 'Avance de pagos del mes'),
        h('div', { class: 'fz-anillo', style: `--p:${pct}`, role: 'img', 'aria-label': `${pct} % pagado` }, h('strong', {}, `${pct} %`), h('span', {}, 'pagado')),
        h('p', { class: 'hint' }, `${RD(t.pagadoMes)} pagado de ${RD(meta)} (lo pagado más lo que está listo).`),
        barra('Listo para médicos', t.listoMedicos, t.listo || 1, 'fz-med'), barra('Listo para dependientes', t.listoDependientes ?? 0, t.listo || 1, 'fz-dep'), barra('Listo para farmacias', t.listoFarmacias, t.listo || 1, 'fz-far')),
      h('section', { class: 'tarjeta fz-hoy' }, h('div', { class: 'fz-cab' }, h('h2', {}, 'Para hoy'), h('a', { href: '#finHoy' }, 'Ver todo')),
        d.tareas.length ? h('ul', { class: 'fz-tareas' }, ...d.tareas.slice(0, 5).map(filaTarea)) : h('p', { class: 'fz-vacio' }, 'Nada pendiente para hoy.'))),
    h('section', { class: 'tarjeta fz-act' }, h('div', { class: 'fz-cab' }, h('h2', {}, 'Tu actividad reciente'), h('a', { href: '#finActividad' }, 'Ver toda')),
      d.actividad.length ? h('ol', { class: 'fz-linea' }, ...d.actividad.slice(0, 6).map((a) => h('li', {}, h('time', { datetime: a.at }, horaRD(a.at)), h('span', {}, accionFin(a), a.sobre ? `: ${a.sobre}` : ''), h('small', {}, detalleAccion(a))))) : h('p', { class: 'fz-vacio' }, 'Todavía no hay acciones registradas.')));
}
V.finHoy = async () => {
  const d = await api('GET', '/api/finanzas/panel'); const t = d.totales;
  const pagar = d.tareas.filter((x) => x.clase === 'pagar'); const cuentas = d.tareas.filter((x) => x.clase === 'cuenta');
  return vista('Pendiente hoy', `Lo que toca hacer hoy, ${fecha(d.hoy)}. Lo que lleva más días esperando va primero.`,
    h('div', { class: 'fz-hecho' }, h('strong', {}, t.pagadoHoyCantidad ? `Hoy registraste ${fmtN.format(t.pagadoHoyCantidad)} pago(s) por ${RD(t.pagadoHoy)}.` : 'Todavía no hay pagos registrados hoy.'),
      h('span', {}, `${fmtN.format(d.tareas.length)} tarea(s) pendiente(s)`)),
    d.tareas.length ? null : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Nada pendiente para hoy'), 'Cuando un aporte o un reporte esté listo para pagar, aparece aquí.'),
    cuentas.length ? h('section', { class: 'tarjeta fz-bloque' }, h('h2', {}, `Falta la cuenta de banco (${fmtN.format(cuentas.length)})`), h('p', { class: 'hint' }, 'No se les puede transferir hasta registrar su cuenta. Pídesela o regístrala aquí.'), h('ul', { class: 'fz-tareas' }, ...cuentas.map(filaTarea))) : null,
    pagar.length ? h('section', { class: 'tarjeta fz-bloque' }, h('h2', {}, `Pagos listos (${fmtN.format(pagar.length)})`), h('ul', { class: 'fz-tareas' }, ...pagar.map(filaTarea))) : null,
    d.proximos.length ? h('section', { class: 'tarjeta fz-bloque' }, h('h2', {}, 'Vence esta semana'), h('ul', { class: 'fz-tareas' }, ...d.proximos.map((f) => h('li', { class: 'fz-tarea' }, h('span', { class: 'fz-tarea-ico fz-proximo', 'aria-hidden': 'true' }, '·'),
      h('div', { class: 'fz-tarea-txt' }, h('strong', {}, `${f.beneficiario}: ${f.concepto}`), h('span', {}, `Se puede pagar desde el ${fecha(f.desde)}`)), h('strong', { class: 'fz-tarea-monto' }, RD(f.neto)))))) : null);
};
const colsPorPagar = (conAccion) => [
  { t: 'A quién', v: (f) => [h('strong', {}, f.beneficiario), h('small', { style: 'display:block;color:var(--texto-2)' }, f.detalle || '—'), h('span', { style: 'display:inline-block;margin-top:.3rem' }, chipTipoPago(f))] },
  { t: 'Concepto', v: (f) => f.concepto },
  { t: 'A transferir', num: true, v: (f) => [h('strong', {}, RD(f.neto)), f.isr ? h('small', { style: 'display:block;color:var(--texto-2)' }, `Bruto ${RD(f.monto)} · ISR ${RD(f.isr)}`) : null] },
  { t: conAccion ? 'Espera' : 'Desde', v: (f) => (conAccion ? (f.diasEsperando ? `${f.diasEsperando} día(s)` : 'Desde hoy') : fecha(f.desde)) },
  { t: 'Cuenta', v: (f) => (f.conCuenta ? h('span', { class: 'chip ok' }, 'Registrada') : h('span', { class: 'chip pendiente' }, 'Falta')) },
  ...(conAccion ? [{ t: '', v: (f) => botonPagar(f) }] : []),
];
V.finPorPagar = async () => {
  const d = await api('GET', '/api/finanzas/panel');
  const listos = d.porPagar.filter((f) => f.listo);
  const med = listos.filter((f) => f.tipo === 'medico'); const far = listos.filter((f) => f.tipo === 'farmacia'); const dep = listos.filter((f) => f.tipo === 'dependiente');
  const t = (xs, n) => tabla(colsPorPagar(true), xs, ['No hay nada por pagar aquí', 'Cuando un aporte o reporte esté listo, aparece en esta lista.'], { exportar: { nombre: n, titulo: 'Por pagar' } });
  const total = (xs) => RD(xs.reduce((s, f) => s + f.neto, 0));
  return vistaS('finPorPagar', ['medicos', 'dependientes', 'farmacias', 'todos'], 'Por pagar', 'Todo lo que ya se puede pagar. El monto a transferir es el neto, con el ISR ya descontado. Para el banco, usa el Reporte de pagos.',
    h('p', {}, h('a', { class: 'btn-sec btn-peq', href: '#finReporte' }, 'Reporte de pagos con datos bancarios')),
    S('medicos', `Médicos (${fmtN.format(med.length)}) · ${total(med)}`, t(med, 'medicos-por-pagar')),
    S('dependientes', `Dependientes (${fmtN.format(dep.length)}) · ${total(dep)}`, t(dep, 'comisiones-por-pagar')),
    S('farmacias', `Farmacias (${fmtN.format(far.length)}) · ${total(far)}`, t(far, 'farmacias-por-pagar')),
    S('todos', `Todos (${fmtN.format(listos.length)})`, t(listos, 'por-pagar')));
};
/**
 * Reporte de pagos para el banco: aportes (anual, mensual y rango), comisiones de dependientes y reportes de
 * farmacia, con los datos bancarios completos, el período y los montos (bruto, ISR y neto). Se exporta a Excel o PDF.
 */
V.finReporte = async () => {
  const estado = param('estado') === 'pagado' ? 'pagado' : 'por_pagar';
  const TIPOS = [['todos', 'Todos'], ['anual', 'Aporte anual'], ['mensual', 'Aporte mensual'], ['rango', 'Aporte por rango'], ['dependiente', 'Comisiones de dependientes'], ['farmacia', 'Reportes de farmacia']];
  const tipo = TIPOS.some(([t]) => t === param('tipo')) ? param('tipo') : 'todos';
  const mes = estado === 'pagado' ? (param('mes') || mesActual()) : null;
  const r = await api('GET', `/api/finanzas/reporte?${new URLSearchParams({ estado, tipo, ...(mes ? { mes } : {}) })}`);
  const ir = (cambios) => irA('finReporte', { estado, tipo, ...(mes ? { mes } : {}), ...cambios });
  const selTipo = h('select', { id: 'fr-tipo', 'aria-label': 'Tipo de pago' }, ...TIPOS.map(([v, l]) => h('option', { value: v }, l))); selTipo.value = tipo;
  selTipo.addEventListener('change', () => ir({ tipo: selTipo.value }));
  const selMes = estado === 'pagado' ? h('input', { type: 'month', id: 'fr-mes', value: mes, max: mesActual(), 'aria-label': 'Mes de pago' }) : null;
  selMes?.addEventListener('change', () => ir({ mes: selMes.value }));
  const filtros = h('div', { class: 'fr-filtros' },
    segmentos('Qué pagos', [['por_pagar', 'Por pagar (listos)'], ['pagado', 'Pagados']], estado, (id) => irA('finReporte', { estado: id, tipo })),
    h('label', { class: 'fr-campo' }, h('span', {}, 'Tipo'), selTipo),
    selMes ? h('label', { class: 'fr-campo' }, h('span', {}, 'Mes de pago'), selMes) : null);
  const t = r.totales;
  const cifras = h('dl', { class: 'rejilla kpi-cifras' },
    kpi(estado === 'pagado' ? 'Transferido' : 'A transferir', RD(t.neto), `${fmtN.format(t.cantidad)} pago(s)`, { destacada: true }),
    kpi('Bruto', RD(t.monto), 'Antes de retenciones'), kpi('ISR retenido', RD(t.isr), 'Solo aportes a médicos'),
    kpi('Sin cuenta de banco', fmtN.format(t.sinCuenta), t.sinCuenta ? 'No se les puede transferir todavía' : 'Todos tienen cuenta'));
  const resumen = r.items.length ? h('div', { class: 'fr-resumen' },
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Por tipo'), tabla([{ t: 'Tipo', v: (x) => x.tipo }, { t: 'Pagos', num: true, v: (x) => fmtN.format(x.cantidad) }, { t: 'ISR', num: true, v: (x) => (x.isr ? RD(x.isr) : '—') }, { t: 'Neto', num: true, v: (x) => h('strong', {}, RD(x.neto)) }], r.porTipo, ['', ''])),
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Por banco'), tabla([{ t: 'Banco', v: (x) => x.banco }, { t: 'Pagos', num: true, v: (x) => fmtN.format(x.cantidad) }, { t: 'Neto', num: true, v: (x) => h('strong', {}, RD(x.neto)) }], r.porBanco, ['', '']))) : null;
  const sub = (x) => (x ? h('small', { style: 'display:block;color:var(--texto-2)' }, x) : null);
  const cols = [
    { t: 'Tipo', v: (x) => x.tipoNombre },
    { t: 'Beneficiario', v: (x) => [h('strong', {}, x.beneficiario), sub(x.detalle)] },
    { t: 'Período', v: (x) => x.periodo },
    { t: 'Banco', v: (x) => x.banco ?? h('span', { class: 'chip pendiente' }, 'Sin cuenta') },
    { t: 'Tipo de cuenta', v: (x) => x.tipoCuenta ?? '—' },
    { t: 'Número de cuenta', v: (x) => (x.numero ? h('span', { class: 'fr-num' }, x.numero) : '—') },
    { t: 'Titular', v: (x) => x.titular ?? '—' },
    { t: 'Cédula o RNC', v: (x) => x.identificacion ?? '—' },
    { t: 'Bruto', num: true, v: (x) => RD(x.monto) },
    { t: 'ISR', num: true, v: (x) => (x.isr ? RD(x.isr) : '—') },
    { t: estado === 'pagado' ? 'Transferido' : 'A transferir', num: true, v: (x) => h('strong', {}, RD(x.neto)) },
    ...(estado === 'pagado' ? [{ t: 'Fecha de pago', v: (x) => fecha(x.fechaPago) }, { t: 'Referencia', v: (x) => x.referencia || '—' }] : []),
  ];
  const nombreArch = `pagos-${estado === 'pagado' ? `pagados-${mes}` : 'por-pagar'}${tipo === 'todos' ? '' : `-${tipo}`}`;
  const tituloArch = `${estado === 'pagado' ? `Pagos de ${nombreMesLargo(mes)}` : 'Pagos por hacer'}${tipo === 'todos' ? '' : `: ${TIPOS.find(([v]) => v === tipo)[1]}`}`;
  return vista('Reporte de pagos', 'Para transferir: a quién, a qué cuenta, por qué período y cuánto (bruto, ISR y neto). Incluye aportes anual, mensual y por rango, comisiones de dependientes y reportes de farmacia. Abrir este reporte queda registrado.',
    filtros, cifras, resumen,
    h('section', { class: 'tarjeta fr-tabla' }, h('h2', {}, estado === 'pagado' ? 'Pagos registrados' : 'Pagos listos para transferir'),
      tabla(cols, r.items, estado === 'pagado' ? ['No hay pagos en ese mes', 'Elige otro mes o tipo.'] : ['No hay pagos listos', 'Cuando un aporte, comisión o reporte esté listo para pagar, aparece aquí.'], { exportar: { nombre: nombreArch, titulo: tituloArch }, porPagina: 50 })),
    estado === 'por_pagar' && r.items.length ? h('p', { class: 'hint' }, 'Para registrar cada pago, ve a ', h('a', { href: '#finPorPagar' }, 'Por pagar'), '.') : null);
};
V.finPendientes = async () => {
  const d = await api('GET', '/api/finanzas/panel');
  const futuros = d.porPagar.filter((f) => !f.listo); const sinCuenta = d.porPagar.filter((f) => f.listo && !f.conCuenta);
  return vistaS('finPendientes', ['proximos', 'cuenta'], 'Pendientes de pago', 'Lo que se pagará más adelante y lo que no se puede pagar todavía porque falta la cuenta de banco.',
    S('proximos', `Por fecha de pago (${fmtN.format(futuros.length)})`, tabla(colsPorPagar(false), futuros, ['No hay pagos por venir', 'Los meses cerrados que todavía no llegan a su día de pago aparecen aquí.'], { exportar: { nombre: 'pendientes-de-pago', titulo: 'Pendientes de pago' } })),
    S('cuenta', `Falta la cuenta (${fmtN.format(sinCuenta.length)})`, tabla(colsPorPagar(true), sinCuenta, ['Todos tienen su cuenta de banco', 'Nada está detenido por falta de cuenta.'])));
};
V.finPagos = async () => {
  const d = await api('GET', '/api/finanzas/panel');
  const cols = [
    { t: 'Fecha', v: (x) => fecha(x.fecha) }, { t: 'A quién', v: (x) => h('strong', {}, x.beneficiario) }, { t: 'Tipo', v: (x) => chipTipoPago(x) },
    { t: 'Concepto', v: (x) => x.concepto }, { t: 'Bruto', num: true, v: (x) => RD(x.monto) }, { t: 'ISR', num: true, v: (x) => (x.isr ? RD(x.isr) : '—') }, { t: 'Transferido', num: true, v: (x) => h('strong', {}, RD(x.neto)) },
    { t: 'Referencia', v: (x) => x.referencia || '—' }, { t: 'Registró', v: (x) => x.pagadoPor || '—' },
  ];
  const mes = d.pagos.filter((x) => String(x.fecha).slice(0, 7) === d.mes);
  return vistaS('finPagos', ['mes', 'medicos', 'dependientes', 'farmacias', 'todos'], 'Todos los pagos', 'El historial de pagos registrados. Un pago registrado no se borra.',
    S('mes', `Este mes (${fmtN.format(mes.length)})`, tabla(cols, mes, ['Todavía no hay pagos este mes', ''], { exportar: { nombre: `pagos-${d.mes}`, titulo: `Pagos de ${nombreMesLargo(d.mes)}` } })),
    S('medicos', 'Médicos', tabla(cols, d.pagos.filter((x) => x.tipo === 'medico'), ['Sin pagos a médicos', ''], { exportar: { nombre: 'pagos-medicos', titulo: 'Pagos a médicos' } })),
    S('dependientes', 'Dependientes', tabla(cols, d.pagos.filter((x) => x.tipo === 'dependiente'), ['Sin pagos de comisiones', ''], { exportar: { nombre: 'pagos-comisiones', titulo: 'Pagos de comisiones' } })),
    S('farmacias', 'Farmacias', tabla(cols, d.pagos.filter((x) => x.tipo === 'farmacia'), ['Sin pagos a farmacias', ''], { exportar: { nombre: 'pagos-farmacias', titulo: 'Pagos a farmacias' } })),
    S('todos', `Todos (${fmtN.format(d.pagos.length)})`, tabla(cols, d.pagos, ['Todavía no hay pagos', ''], { exportar: { nombre: 'pagos', titulo: 'Todos los pagos' } })));
};
V.finActividad = async () => {
  const todos = ['administrador', 'gerencia'].includes(yo.role) && param('de') === 'todos';
  const { items } = await api('GET', `/api/finanzas/actividad${todos ? '?todos=1' : ''}`);
  const diaDe = (a) => new Date(a.at).toLocaleDateString('es-DO', { timeZone: 'America/Santo_Domingo', weekday: 'long', day: 'numeric', month: 'long' });
  const selector = ['administrador', 'gerencia'].includes(yo.role) ? segmentos('De quién', [['mia', 'Mi actividad'], ['todos', 'Todo finanzas']], todos ? 'todos' : 'mia', (id) => irA('finActividad', id === 'todos' ? { de: 'todos' } : {})) : null;
  const sub = 'Cada acción queda registrada con la fecha y la hora: pagos, cuentas de banco registradas o cambiadas y cada vez que se abre una cuenta para pagar. No se puede borrar.';
  if (!items.length) return vista(todos ? 'Actividad de finanzas' : 'Mi actividad', sub, selector, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no hay actividad'), 'Cada pago y cada cambio de cuenta aparecerá aquí.'));
  // Buscador, filtros (acción, persona, desde) y páginas de 10 acciones, agrupadas por día.
  const idx = items.map((a) => sinTilde(`${a.actor ?? ''} ${accionFin(a)} ${a.sobre ?? ''} ${detalleAccion(a) ?? ''}`));
  const uid = Math.random().toString(36).slice(2, 7);
  const buscador = h('input', { id: `fa-${uid}`, type: 'search', class: 'tabla-buscar', placeholder: 'Buscar por médico, farmacia, monto…', autocomplete: 'off' });
  const opciones = (t, vals) => [h('option', { value: '' }, `${t}: cualquiera`), ...[...new Set(vals.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')).map((x) => h('option', { value: x }, x))];
  const selAccion = h('select', { id: `fa-${uid}-a`, class: 'tabla-filtro' }, ...opciones('Acción', items.map(accionFin)));
  const selPersona = todos ? h('select', { id: `fa-${uid}-p`, class: 'tabla-filtro' }, ...opciones('Persona', items.map((a) => a.actor))) : null;
  const desde = h('input', { id: `fa-${uid}-d`, type: 'date', class: 'tabla-filtro', 'aria-label': 'Desde la fecha' });
  const estado = h('p', { class: 'tabla-estado', 'aria-live': 'polite' }); const cont = h('div', { class: 'fz-dias' }); const pager = h('nav', { class: 'paginas', 'aria-label': 'Páginas' });
  let vis = items.map((_, i) => i); let pagina = 1; const POR = 10;
  const total = () => Math.max(1, Math.ceil(vis.length / POR));
  const boton = (t, n) => h('button', { type: 'button', class: `pag${n === pagina ? ' actual' : ''}`, disabled: n < 1 || n > total() || undefined, 'aria-current': n === pagina ? 'page' : null, onclick: () => { pagina = n; pintar(); } }, t);
  function pintar() {
    const ini = (pagina - 1) * POR; const pag = vis.slice(ini, ini + POR).map((i) => items[i]);
    const porDia = new Map(); for (const a of pag) { const k = diaDe(a); if (!porDia.has(k)) porDia.set(k, []); porDia.get(k).push(a); }
    cont.replaceChildren(...(pag.length ? [...porDia].map(([dia, xs]) => h('section', { class: 'tarjeta fz-dia' }, h('h2', {}, dia),
      h('ol', { class: 'fz-linea' }, ...xs.map((a) => h('li', {}, h('time', { datetime: a.at }, new Date(a.at).toLocaleTimeString('es-DO', { timeZone: 'America/Santo_Domingo', hour: 'numeric', minute: '2-digit' })), h('span', {}, `${todos ? `${a.actor}: ` : ''}${accionFin(a)}${a.sobre ? `: ${a.sobre}` : ''}`), h('small', {}, detalleAccion(a)))))))
      : [h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Ningún resultado'), 'Prueba con otra búsqueda o quita los filtros.')]));
    estado.textContent = vis.length ? `Mostrando ${fmtN.format(ini + 1)} a ${fmtN.format(ini + pag.length)} de ${fmtN.format(vis.length)} acción(es)` : `0 de ${fmtN.format(items.length)}`;
    const t = total();
    pager.replaceChildren(boton('Anterior', pagina - 1), ...Array.from({ length: t }, (_, k) => boton(fmtN.format(k + 1), k + 1)).slice(Math.max(0, pagina - 3), pagina + 2), boton('Siguiente', pagina + 1));
    pager.hidden = t <= 1;
  }
  const fechaRD = (a) => new Date(a.at).toLocaleDateString('en-CA', { timeZone: 'America/Santo_Domingo' });
  function aplicar() {
    const q = sinTilde(buscador.value).trim().split(/\s+/).filter(Boolean);
    vis = items.map((_, i) => i).filter((i) => q.every((w) => idx[i].includes(w)) && (!selAccion.value || accionFin(items[i]) === selAccion.value)
      && (!selPersona?.value || items[i].actor === selPersona.value) && (!desde.value || fechaRD(items[i]) >= desde.value));
    pagina = 1; pintar();
  }
  let espera; buscador.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(aplicar, 150); });
  [selAccion, selPersona, desde].forEach((x) => x?.addEventListener('change', aplicar));
  pintar();
  return vista(todos ? 'Actividad de finanzas' : 'Mi actividad', sub, selector,
    h('div', { class: 'tabla-barra' }, h('label', { for: buscador.id, class: 'sr-only' }, 'Buscar en la actividad'), buscador,
      h('label', { for: selAccion.id, class: 'sr-only' }, 'Filtrar por acción'), selAccion, selPersona ? h('label', { for: selPersona.id, class: 'sr-only' }, 'Filtrar por persona') : null, selPersona,
      h('span', { class: 'tabla-filtro-campo fa-desde' }, h('label', { for: desde.id }, 'Desde'), desde), estado),
    cont, pager);
};

V.inicio = async () => {
  if (yo.role === 'finanzas') return [h('div', { class: 'inicio' }, inicioFinanzas(await api('GET', '/api/finanzas/panel')))];
  const r = await api('GET', `/api/inicio?mes=${mesDe()}`);
  const partes = r.tipo === 'medico' ? await inicioMedico(r) : r.tipo === 'representante' ? await inicioRepresentante(r) : r.tipo === 'dependiente' ? await inicioDependiente(r) : r.tipo === 'gestion' ? await inicioGestion(r) : vista('Tu panel', null, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay módulos para tu rol todavía'), 'Pide a la gerencia que revise los permisos de tu cuenta.'));
  // Tarea pendiente: datos por completar (recetas sin médico o lugar; vouchers sin medicamentos).
  const tarea = ['representante', 'dependiente'].includes(r.tipo) ? await tareaDatosPendientes() : null;
  if (tarea && Array.isArray(partes)) partes.splice(1, 0, tarea);
  return [h('div', { class: 'inicio' }, partes)];
};

/** Recetas propias sin médico o sin establecimiento (representantes) y vouchers propios sin medicamentos (dependientes). */
async function datosPendientes() {
  if (yo.role === 'dependiente') {
    const { items } = await api('GET', '/api/vouchers');
    return { tipo: 'vouchers', items: items.filter((v) => v.estado === 'pendiente' && !(v.items ?? []).length) };
  }
  if (yo.role === 'representante') {
    const { items } = await api('GET', '/api/recetas');
    return { tipo: 'recetas', items: items.filter(faltaDatosReceta) };
  }
  return { tipo: null, items: [] };
}
async function tareaDatosPendientes() {
  const p = await datosPendientes().catch(() => ({ items: [] }));
  const n = p.items.length;
  if (!n) return null;
  const [txt, sub, enlace, btn] = p.tipo === 'vouchers'
    ? [`Tienes ${fmtN.format(n)} voucher${n === 1 ? '' : 's'} sin medicamentos`, 'Agrega el medicamento y el monto de cada uno para que se revisen más rápido.', '#misVouchers?faltan=1', 'Agregar medicamentos']
    : [`Tienes ${fmtN.format(n)} receta${n === 1 ? '' : 's'} con datos por completar`, (() => { const c = {}; p.items.forEach((r) => faltanDeReceta(r).forEach((k) => { c[k] = (c[k] ?? 0) + 1; })); return `Faltan: ${Object.entries(c).map(([k, v]) => `${fmtN.format(v)} sin ${k}`).join(', ')}. Complétalas para que tus indicadores y tus metas salgan bien.`; })(), '#misRecetas?faltan=1', 'Completar datos'];
  return h('section', { class: 'tarea-datos', 'aria-label': 'Tarea pendiente' },
    h('span', { class: 'tarea-datos-n', 'aria-hidden': 'true' }, fmtN.format(n)),
    h('div', {}, h('strong', {}, txt), h('p', {}, sub)),
    h('a', { class: 'btn btn-peq', href: enlace }, btn));
}

// ---------------------------------------------------------------- menú por rol
let yo;
// Íconos de trazo simple (24×24, esquinas redondeadas), dibujados para FERSUAZ.
const ICONOS = {
  cumpleanos: '<path d="M5 11.5h14v8.5H5z"/><path d="M3.5 8h17v3.5h-17z"/><path d="M12 8v12"/><path d="M12 8c-1.5-3-5-3.2-5-1.2C7 8 9.5 8 12 8Zm0 0c1.5-3 5-3.2 5-1.2C17 8 14.5 8 12 8Z"/>',
  misMeses: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 9.5h16M8.5 3v4M15.5 3v4"/><path d="m9 14.5 2 2 4-4"/>',
  miApoyo: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/><path d="m9.5 11.5 1.8 1.8 3.3-3.6"/>',
  planRuta: '<path d="M4 6.5 9 4.5l6 2 5-2v13l-5 2-6-2-5 2Z"/><path d="M9 4.5v13M15 6.5v13"/><path d="M11.5 10.5h1M11.5 13.5h1"/>',
  miRuta: '<path d="M4 6.5 9 4.5l6 2 5-2v13l-5 2-6-2-5 2Z"/><path d="M9 4.5v13M15 6.5v13"/>',
  revisarRecetas: '<path d="M7 3.5h10a.5.5 0 0 1 .5.5v16a.5.5 0 0 1-.5.5H7a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5Z"/><path d="M9.5 8h3a2 2 0 0 1 0 4h-3V8Zm0 4v4M12 12l3 4"/>',
  miPerfilMedico: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/><path d="M12 14.5v3M10.5 16h3"/>',
  inicio: '<path d="M4 11.5 12 5l8 6.5"/><path d="M6 10v9h12v-9"/><path d="M10 19v-5h4v5"/>',
  calendario: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/><path d="m12 12.6.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2-1.45-1.4 2-.3z"/>',
  cronogramas: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M8 3v4M16 3v4M4 10h16"/><path d="M8.5 14h2M13.5 14h2M8.5 17h2"/>',
  viaticos: '<rect x="3.5" y="6.5" width="17" height="11" rx="2.5"/><circle cx="12" cy="12" r="2.4"/><path d="M7 9.5v.01M17 14.5v.01"/>',
  miBancoMedico: '<path d="M4 9.5 12 5l8 4.5"/><path d="M5 9.5h14M6.5 10v6.5M10 10v6.5M14 10v6.5M17.5 10v6.5M4.5 19.5h15"/>',
  finHoy: '<rect x="4.5" y="4" width="15" height="16.5" rx="2.5"/><path d="M8.5 9.5l1.5 1.5 3-3M8.5 15h7"/>',
  finPorPagar: '<rect x="3.5" y="6.5" width="17" height="11" rx="2.5"/><circle cx="12" cy="12" r="2.4"/><path d="M7 9.5v.01M17 14.5v.01"/>',
  finPendientes: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  finPagos: '<path d="M6 4.5h12v15l-2-1.3-2 1.3-2-1.3-2 1.3-2-1.3-2 1.3z"/><path d="M9 9h6M9 12.5h6"/>',
  finActividad: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5v3.5h3.5"/><path d="M12 8v4.5l3 1.8"/>',
  reportesFarmacia: '<path d="M5 4.5h14v15H5z"/><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4"/>',
  revisar: '<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20Z"/><path d="M14 3.5V8h4"/><path d="m9.5 14 2 2 3.5-4"/>',
  comisiones: '<path d="M5 19 19 5"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  reportes: '<path d="M5 20V10M10 20V5M15 20v-7M20 20v-4"/>',
  aportes: '<path d="M12 3v18"/><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.4 4.5 3.2-2 3-4.5 3-4.5-1.3-4.5-3"/>',
  miAnual: '<path d="M12 3v18"/><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.4 4.5 3.2-2 3-4.5 3-4.5-1.3-4.5-3"/>',
  miMensual: '<path d="M12 3v18"/><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.4 4.5 3.2-2 3-4.5 3-4.5-1.3-4.5-3"/>',
  miRango: '<path d="M12 3v18"/><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.4 4.5 3.2-2 3-4.5 3-4.5-1.3-4.5-3"/>',
  misAportes: '<path d="M12 3v18"/><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3 2 2.6 4.5 3 4.5 1.4 4.5 3.2-2 3-4.5 3-4.5-1.3-4.5-3"/>',
  kpis: '<path d="M4 20h16"/><path d="M7 16v-4M12 16V6M17 16v-7"/><circle cx="12" cy="6" r="1.5"/>',
  misRecetas: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  alertas: '<path d="M12 4 3 19.5h18Z"/><path d="M12 10v4.5M12 17.2v.01"/>',
  perfiles: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8"/><path d="M15.5 6.2a3 3 0 0 1 0 5.6M17.5 14.6c1.6.6 2.7 2.1 3 4.4"/>',
  precios: '<path d="M6 20V6a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v14"/><path d="M4.5 20h12"/><path d="M8 8h5"/><path d="M15 10h2a1.5 1.5 0 0 1 1.5 1.5V16a1.3 1.3 0 0 0 2.6 0V9l-2.6-2.6"/>',
  representantes: '<path d="M12 21s-6.5-5.7-6.5-11a6.5 6.5 0 0 1 13 0c0 5.3-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.4"/>',
  establecimientos: '<path d="M5 20V8l7-4 7 4v12"/><path d="M3.5 20h17"/><path d="M12 9.5v5M9.5 12h5"/>',
  hoteles: '<path d="M3.5 18V7M3.5 14h17v4"/><path d="M20.5 14v-2.5a3 3 0 0 0-3-3H11v5.5"/><circle cx="7.3" cy="11" r="1.8"/>',
  catalogo: '<path d="m12 3.5 8 4.5-8 4.5L4 8Z"/><path d="m4 12 8 4.5 8-4.5"/><path d="m4 16 8 4.5 8-4.5"/>',
  inventario: '<path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5Z"/><path d="M4 8.5 12 13l8-4.5M12 13v7"/>',
  closeUp: '<path d="M4 19V5"/><path d="M4 19h16"/><rect x="7" y="11" width="3" height="6" rx="1"/><rect x="12" y="8" width="3" height="9" rx="1"/><rect x="17" y="5" width="3" height="12" rx="1"/>',
  miCloseUp: '<path d="M4 19V5"/><path d="M4 19h16"/><rect x="7" y="11" width="3" height="6" rx="1"/><rect x="12" y="8" width="3" height="9" rx="1"/><rect x="17" y="5" width="3" height="12" rx="1"/>',
  soporte: '<path d="M5 13v-1.5a7 7 0 0 1 14 0V13"/><rect x="3.5" y="12.5" width="4" height="6" rx="1.5"/><rect x="16.5" y="12.5" width="4" height="6" rx="1.5"/><path d="M18.5 18.5c0 1.6-1.6 2.5-4 2.5h-1.5"/>',
  solicitudes: '<circle cx="10" cy="8.5" r="3.3"/><path d="M4 19.5c.7-3.2 3-5 6-5 1.4 0 2.6.4 3.6 1"/><path d="M18 14v6M15 17h6"/>',
  jornadas: '<circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="6.5" r="2"/><path d="M8.5 17.5H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/>',
  presupuesto: '<rect x="3.5" y="6.5" width="17" height="11" rx="2.5"/><circle cx="12" cy="12" r="2.4"/><path d="M7 9.5v.01M17 14.5v.01"/>',
  voucher: '<rect x="4" y="6" width="16" height="13" rx="3"/><path d="M9 6 10.5 4h3L15 6"/><circle cx="12" cy="12.5" r="3.2"/>',
  misVouchers: '<path d="M6 3.5h12v17l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4Z"/><path d="M9 8.5h6M9 12h6M9 15.5h3"/>',
  comision: '<path d="M5 19 19 5"/><circle cx="7.5" cy="7.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  operativo: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  receta: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M12 8.5v6M9 11.5h6"/>',
  territorio: '<path d="M9 4.5 4 6.5v13l5-2 6 2 5-2v-13l-5 2-6-2Z"/><path d="M9 4.5v13M15 6.5v13"/>',
  tareas: '<path d="M9 6.5h10M9 12h10M9 17.5h10"/><path d="m4 6.5 1.2 1.2L7.5 5.4M4 12l1.2 1.2L7.5 10.9M4 17.5l1.2 1.2 2.3-2.3"/>',
  metas: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1.2"/>',
  pedidos: '<path d="M4.5 5h2l2 10.5h9.5l2-7.5H7.4"/><circle cx="9.5" cy="19" r="1.4"/><circle cx="17" cy="19" r="1.4"/>',
  tienda: '<path d="M4.5 9.5 6 4.5h12l1.5 5"/><path d="M4.5 9.5a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0"/><path d="M5.5 12v7.5h13V12M10 19.5v-4h4v4"/>',
  banco: '<path d="M4 9.5 12 5l8 4.5"/><path d="M5 9.5h14M6.5 10v6.5M10 10v6.5M14 10v6.5M17.5 10v6.5M4.5 19.5h15"/>',
};
const icono = (id) => { const sp = h('span', { class: 'menu-icono', 'aria-hidden': 'true' }); sp.innerHTML = `<svg viewBox="0 0 24 24">${ICONOS[id] ?? ICONOS.inicio}</svg>`; return sp; };

/**
 * Menú por rol: primero accesos directos (sin título), luego hasta 3 grupos de hasta 5 ítems,
 * y utilidades en la base. Formato: [título|null, [[id, etiqueta], ...], 'pie'?]
 */
// ---------------------------------------------------------------- plan de ruta mensual
// El administrador importa el Excel de rutas (DIA | RUTA/ITINERARIO por semanas), lo revisa y lo aprueba.
// Cada día tiene dos tandas (mañana y tarde) con provincia y municipio. Los feriados se marcan y, si no se
// trabajan, sus visitas pasan al siguiente día de trabajo. Los costos los calcula el servidor al guardar.
const DIAS_SEM = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const HORARIO_PR = { am: { desde: '08:00', hasta: '12:30' }, pm: { desde: '14:00', hasta: '18:00' } };
const POSICIONES_PR = [['Visitador', 'Visitadores'], ['Vendedor', 'Vendedores'], ['PVC', 'PVC'], ['Promotora', 'Promotores']];
const diaPR = (f) => new Date(`${f}T12:00:00`);
const mesLargo = (mes) => new Date(`${mes}-15T12:00:00`).toLocaleDateString('es-DO', { month: 'long', year: 'numeric' });
const diaCorto = (f) => diaPR(f).toLocaleDateString('es-DO', { day: 'numeric', month: 'short' }).replace('.', '');
const hora12 = (t) => { const [hh, mm] = String(t).split(':').map(Number); return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'a. m.' : 'p. m.'}`; };
const chipPlan = (e) => (e === 'aprobado' ? h('span', { class: 'chip aprobado' }, 'Aprobado') : e === 'borrador' ? h('span', { class: 'chip pendiente' }, 'Borrador') : h('span', { class: 'chip anulado' }, 'Sin plan'));
const prEstado = { sec: 'semana', semana: null, clave: null };

/** Foto de la persona, o sus iniciales mientras carga o si no tiene foto. */
function fotoPersona(clave, nombre, clase = '') {
  const ini = String(nombre ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  const el = h('span', { class: `pr-foto sin ${clase}`.trim(), 'aria-hidden': 'true' }, ini || '?');
  if (clave) cargarAdjunto(clave).then(({ url }) => { el.classList.remove('sin'); el.replaceChildren(h('img', { src: url, alt: '' })); }).catch(() => {});
  return el;
}
/** Foto reducida a 640 px (JPEG) para el perfil. */
async function fotoPerfilChica(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  return { tipo: 'image/jpeg', nombre: 'foto.jpg', base64: await archivoB64(blob) };
}
/** Diálogo propio (se borra al cerrar). `espera` se resuelve en true si se pulsó el botón principal. */
function dialogoPR(titulo, cuerpo, { ok = 'Guardar', cancelar = 'Cancelar', ancho = false } = {}) {
  const id = `prd-${Math.random().toString(36).slice(2, 7)}`;
  const d = h('dialog', { class: `pr-dlg${ancho ? ' ancho' : ''}`, 'aria-labelledby': id });
  const pie = h('div', { class: 'acciones pr-dlg-pie' }, h('button', { class: 'btn-sec', type: 'submit', value: 'no', formnovalidate: true }, cancelar), ok ? h('button', { class: 'btn', type: 'submit', value: 'ok' }, ok) : null);
  const cuerpoEl = h('div', { class: 'pr-dlg-cuerpo' }, cuerpo);
  d.append(h('form', { method: 'dialog' }, h('h2', { id }, titulo), cuerpoEl, pie));
  document.body.append(d); d.showModal();
  const espera = new Promise((res) => d.addEventListener('close', () => { res(d.returnValue === 'ok'); d.remove(); }, { once: true }));
  return { d, cuerpo: cuerpoEl, pie, espera };
}
/** Agregar o cambiar un lugar de una tanda: centro del municipio, horario y médicos a visitar. Devuelve la parada, null (quitar) o undefined. */
const iconoOjo = () => { const sp = h('span', { class: 'pr-ojo', 'aria-hidden': 'true' }); sp.innerHTML = '<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>'; return sp; };
async function editarParada(t, ventana, actual = null) {
  let centros = [];
  try { centros = (await api('GET', `/api/territorio/establecimientos?${new URLSearchParams({ provincia: t.provincia, municipio: t.municipio })}`)).items.filter((x) => x.tipo !== 'farmacia'); } catch { centros = []; }
  const sel = h('select', { id: 'pa-centro' }, h('option', { value: '' }, centros.length ? 'Elige el centro' : 'No hay centros registrados en este municipio'), ...centros.map((c) => h('option', { value: c.id, selected: c.id === actual?.establecimientoId }, c.nombre)));
  const otro = h('input', { id: 'pa-otro', maxlength: 100, value: actual && !actual.establecimientoId ? actual.nombre : '', placeholder: 'Solo si no está en la lista' });
  // Centro que no está registrado: se registra aquí mismo, sin salir a Establecimientos.
  const registrar = h('input', { id: 'pa-reg', type: 'checkbox' });
  const tipoNuevo = h('select', { id: 'pa-tipo' }, h('option', { value: '' }, 'Elige el tipo'), ...[['clinica', 'Clínica'], ['hospital', 'Hospital'], ['unap', 'UNAP'], ['cpn', 'Centro de primer nivel'], ['diagnostico', 'Centro diagnóstico'], ['consultorio', 'Consultorio']].map(([v, l]) => h('option', { value: v }, l)));
  const cajaTipo = h('div', { class: 'field', hidden: true }, h('label', { for: 'pa-tipo' }, 'Tipo de centro'), tipoNuevo);
  registrar.addEventListener('change', () => { cajaTipo.hidden = !registrar.checked; if (registrar.checked) { sel.value = ''; otro.focus(); } });
  const desde = h('input', { id: 'pa-desde', type: 'time', value: actual?.desde ?? ventana.desde, min: ventana.desde, max: ventana.hasta });
  const hasta = h('input', { id: 'pa-hasta', type: 'time', value: actual?.hasta ?? ventana.hasta, min: ventana.desde, max: ventana.hasta });
  const meds = h('input', { id: 'pa-meds', type: 'number', min: 0, max: 200, step: 1, inputmode: 'numeric', value: actual?.medicos ?? '' });
  const nota = h('p', { class: 'hint', 'aria-live': 'polite' });
  const err = h('p', { class: 'error', role: 'alert' });
  sel.addEventListener('change', async () => {
    nota.textContent = '';
    if (!sel.value) return;
    try { const n = (await api('GET', `/api/establecimientos/medicos/conteos?ids=${sel.value}`)).items[sel.value] ?? 0; nota.textContent = n ? `Este centro tiene ${n} médico(s) registrado(s).` : 'Este centro aún no tiene médicos registrados.'; if (meds.value === '') meds.value = n || ''; } catch { /* sin conteo */ }
  });
  const campoP = (id, l, el, ayuda) => h('div', { class: 'field' }, h('label', { for: id }, l, ayuda ? h('span', { class: 'hint' }, ` ${ayuda}`) : null), el);
  const cuerpo = [h('p', { class: 'hint' }, `${t.municipio}, ${t.provincia}. Horario de la tanda: ${hora12(ventana.desde)} a ${hora12(ventana.hasta)}`),
    campoP('pa-centro', 'Centro', sel), campoP('pa-otro', 'Otro lugar', otro, '(si no está en la lista)'),
    h('label', { class: 'check', for: 'pa-reg' }, registrar, h('span', {}, `Registrarlo como centro nuevo de ${t.municipio}`)), cajaTipo,
    h('div', { class: 'form-fila' }, campoP('pa-desde', 'Llega', desde), campoP('pa-hasta', 'Sale', hasta), campoP('pa-meds', 'Médicos a visitar', meds)), nota, err];
  if (actual) cuerpo.push(h('div', { class: 'acciones' }, h('button', { class: 'btn-enlace', type: 'submit', value: 'quitar', formnovalidate: true }, 'Quitar este lugar')));
  const dlg = dialogoPR(actual ? 'Cambiar lugar' : 'Agregar lugar', cuerpo, { ok: actual ? 'Guardar' : 'Agregar' });
  if (actual?.establecimientoId) sel.dispatchEvent(new Event('change'));
  // Validar antes de cerrar.
  dlg.d.querySelector('form').addEventListener('submit', (e) => {
    const v = e.submitter?.value; if (v !== 'ok') return;
    const nombre = sel.value ? centros.find((c) => c.id === sel.value)?.nombre : otro.value.trim();
    const msg = !nombre ? 'Elige el centro o escribe el lugar.' : registrar.checked && !sel.value && !tipoNuevo.value ? 'Elige el tipo del centro nuevo.' : desde.value && hasta.value && hasta.value <= desde.value ? 'La hora de salida debe ser después de la de llegada.' : desde.value < ventana.desde || hasta.value > ventana.hasta ? 'El horario queda fuera de la tanda.' : meds.value !== '' && (Number(meds.value) < 0 || Number(meds.value) > 200) ? 'Los médicos deben estar entre 0 y 200.' : '';
    if (msg) { e.preventDefault(); err.textContent = msg; }
  });
  let quitar = false;
  dlg.d.addEventListener('close', () => { quitar = dlg.d.returnValue === 'quitar'; }, { once: true });
  const ok = await dlg.espera;
  if (quitar) return null;
  if (!ok) return undefined;
  let c = centros.find((x) => x.id === sel.value);
  if (!c && registrar.checked && otro.value.trim()) {
    try {
      c = (await api('POST', '/api/territorio/establecimientos', { nombre: otro.value.trim(), tipo: tipoNuevo.value, provincia: t.provincia, municipio: t.municipio })).item;
      aviso(`Listo. ${c.nombre} quedó registrado en ${t.municipio}.`, 'ok');
    } catch (e) {
      // Si ya existía con ese nombre, se usa el que está registrado.
      try { c = (await api('GET', `/api/territorio/establecimientos?${new URLSearchParams({ provincia: t.provincia, municipio: t.municipio })}`)).items.find((x) => x.nombre.toLowerCase() === otro.value.trim().toLowerCase()); } catch { c = null; }
      aviso(c ? `${c.nombre} ya estaba registrado: se usó ese.` : `No se pudo registrar el centro: ${e.message} Quedó como lugar sin registrar.`, c ? 'ok' : 'error');
    }
  }
  return { establecimientoId: c?.id ?? null, nombre: c?.nombre ?? otro.value.trim(), tipo: c?.tipo ?? null, desde: desde.value || null, hasta: hasta.value || null, medicos: meds.value === '' ? null : Math.round(Number(meds.value)) };
}
/** Médicos de un centro con su especialidad. La administración y la gerencia los escriben o los cargan de un Excel o PDF. */
async function verMedicosCentro(establecimientoId, nombre) {
  const cuerpo = h('div', { class: 'cm-cuerpo' }, h('p', { class: 'cargando' }, 'Cargando los médicos…'));
  const dlg = dialogoPR(`Médicos de ${nombre}`, cuerpo, { ok: null, cancelar: 'Cerrar', ancho: true });
  const pintar = async (msg = null) => {
    let r;
    try { r = await api('GET', `/api/establecimientos/${establecimientoId}/medicos`); } catch (e) { cuerpo.replaceChildren(h('div', { class: 'aviso error' }, e.message)); return; }
    const porEsp = new Map(); for (const m of r.items) { if (!porEsp.has(m.especialidad)) porEsp.set(m.especialidad, []); porEsp.get(m.especialidad).push(m); }
    const lista = r.items.length ? h('div', { class: 'cm-lista' }, [...porEsp].map(([esp, ms]) => h('section', {}, h('h3', {}, `${esp} (${ms.length})`), h('ul', {}, ms.map((m) => h('li', {}, m.nombre, m.estado === 'pendiente' ? h('span', { class: 'chip pendiente', style: 'margin-left:.4rem' }, 'Por validar') : null))))))
      : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Este centro aún no tiene médicos registrados'), r.puedeEditar ? 'Escríbelos aquí o cárgalos desde un Excel o un PDF.' : 'La administración los agrega.');
    const partes = [msg ? h('div', { class: 'aviso ok', role: 'status' }, msg) : null, h('p', { class: 'hint' }, `${r.centro.municipio}, ${r.centro.provincia}. ${r.total} médico(s) en ${porEsp.size} especialidad(es).`), lista];
    if (r.puedeEditar) {
      const nom = h('input', { id: 'cm-nombre', maxlength: 80, autocomplete: 'off', placeholder: 'Ej. Ana Pérez' });
      const esp = h('select', { id: 'cm-esp' }, h('option', { value: '' }, 'Elige la especialidad'), ...r.especialidades.map((e) => h('option', { value: e }, e)));
      const err = h('p', { class: 'error', role: 'alert' });
      const bAdd = h('button', { class: 'btn btn-peq', type: 'button' }, 'Agregar médico');
      bAdd.addEventListener('click', async () => {
        err.textContent = '';
        if (nom.value.trim().length < 5) { err.textContent = 'Escribe el nombre y el apellido.'; nom.focus(); return; }
        bAdd.disabled = true;
        try { const x = await api('POST', `/api/establecimientos/${establecimientoId}/medicos`, { filas: [{ nombre: nom.value, especialidad: esp.value }] }); pintar(x.creados ? 'Médico agregado.' : x.ligados ? 'Ya estaba en el catálogo: quedó ligado a este centro.' : 'Ya estaba en este centro.'); } catch (e) { err.textContent = e.fields ? Object.values(e.fields).join(' ') : e.message; } finally { bAdd.disabled = false; }
      });
      const arch = h('input', { id: 'cm-arch', type: 'file', accept: '.xlsx,.xls,.csv,application/pdf' });
      const prev = h('div', {});
      arch.addEventListener('change', async () => {
        const f = arch.files[0]; if (!f) return;
        prev.replaceChildren(h('p', { class: 'cargando' }, 'Leyendo el archivo…'));
        try {
          const v = await api('POST', `/api/establecimientos/${establecimientoId}/medicos/leer`, { archivo: { nombre: f.name, tipo: f.type, base64: await archivoB64(f) } });
          const nuevos = v.filas.filter((x) => !x.enCentro);
          const bGuardar = h('button', { class: 'btn btn-peq', type: 'button', disabled: !nuevos.length }, `Agregar ${nuevos.length} médico(s)`);
          bGuardar.addEventListener('click', async () => { bGuardar.disabled = true; try { const x = await api('POST', `/api/establecimientos/${establecimientoId}/medicos`, { filas: nuevos }); arch.value = ''; prev.replaceChildren(); pintar(`Listo: ${x.creados} nuevo(s), ${x.ligados} ligado(s) desde el catálogo${x.errores.length ? `, ${x.errores.length} con error` : ''}.`); } catch (e) { bGuardar.disabled = false; prev.append(h('div', { class: 'aviso error' }, e.message)); } });
          prev.replaceChildren(h('p', { class: 'hint' }, `Encontramos ${v.filas.length} médico(s)${v.filas.length - nuevos.length ? `; ${v.filas.length - nuevos.length} ya están en este centro` : ''}. Revisa y confirma.`),
            h('ul', { class: 'cm-prev' }, v.filas.map((x) => h('li', { class: x.enCentro ? 'ya' : null }, h('strong', {}, x.nombre), ` ${x.especialidad ?? 'Especialidad por confirmar'}`, x.enCentro ? h('small', {}, ' (ya está)') : null))),
            h('div', { class: 'acciones' }, bGuardar));
        } catch (e) { prev.replaceChildren(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); }
      });
      partes.push(h('section', { class: 'cm-agregar' }, h('h3', {}, 'Agregar médicos'),
        h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'cm-nombre' }, 'Nombre'), nom), h('div', { class: 'field' }, h('label', { for: 'cm-esp' }, 'Especialidad'), esp)), err, h('div', { class: 'acciones' }, bAdd),
        h('div', { class: 'field' }, h('label', { for: 'cm-arch' }, 'O carga un Excel o PDF', h('span', { class: 'hint' }, ' (columnas Nombre y Especialidad, o un listado con texto)')), arch), prev));
    }
    cuerpo.replaceChildren(...partes.filter(Boolean));
  };
  pintar();
  await dlg.espera;
}
/** Elegir provincia y municipio de una tanda. Devuelve la tanda nueva, null (tanda libre) o undefined (sin cambio). */
async function editarTanda(t, etiqueta, div) {
  const provSel = h('select', { id: 'pr-prov' }, h('option', { value: '' }, 'Elige la provincia'), ...div.provincias.map((p) => h('option', { value: p, selected: p === t?.provincia }, p)));
  const munSel = h('select', { id: 'pr-mun' });
  const llenar = () => { const ms = div.municipios[provSel.value] ?? []; munSel.replaceChildren(h('option', { value: '' }, 'Elige el municipio'), ...ms.map((m) => h('option', { value: m, selected: m === t?.municipio }, m))); };
  provSel.addEventListener('change', llenar); llenar();
  const lugar = h('input', { id: 'pr-lugar', autocomplete: 'off', value: t?.lugar ?? (t && !t.municipio ? t.texto ?? '' : '') });
  const libre = h('input', { type: 'checkbox' });
  const err = h('p', { class: 'error', role: 'alert' });
  const dl = dialogoPR(`Lugar de la ${etiqueta}`, [
    t?.texto ? h('p', { class: 'pr-dlg-dice' }, 'En el archivo dice ', h('strong', {}, t.texto), '.') : null,
    h('div', { class: 'form-fila' }, h('div', { class: 'field' }, h('label', { for: 'pr-prov' }, 'Provincia'), provSel), h('div', { class: 'field' }, h('label', { for: 'pr-mun' }, 'Municipio'), munSel)),
    h('div', { class: 'field' }, h('label', { for: 'pr-lugar' }, 'Sector o lugar ', h('span', { class: 'hint' }, '(opcional)')), lugar),
    t?.texto && !t.municipio ? h('p', { class: 'hint' }, `El sistema recordará dónde queda "${t.texto}" para los próximos archivos.`) : null,
    h('label', { class: 'check' }, libre, h('span', {}, 'Esta tanda queda libre')), err,
  ], { ok: 'Usar este lugar' });
  dl.d.querySelector('form').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'ok' || libre.checked || (provSel.value && munSel.value)) return;
    e.preventDefault(); err.textContent = 'Elige la provincia y el municipio, o marca que la tanda queda libre.'; (provSel.value ? munSel : provSel).focus();
  });
  if (!(await dl.espera)) return undefined;
  if (libre.checked) return null;
  return { ...(t ?? {}), provincia: provSel.value, municipio: munSel.value, lugar: lugar.value.trim() || null };
}

/** Importar el Excel de la ruta: vista previa, avisos y guardar como borrador. */
async function importarPlan(rep, mes, alGuardar) {
  const inp = h('input', { type: 'file', id: `pr-arch-${Date.now()}`, accept: '.xlsx,.csv,.txt,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/plain' });
  const mesInp = h('input', { type: 'month', id: 'pr-para', value: mes });
  const leer = h('button', { class: 'btn', type: 'button' }, 'Leer archivo');
  const salida = h('div', { class: 'pr-import-salida', 'aria-live': 'polite' });
  const dl = dialogoPR(`Importar la ruta de ${rep.nombre}`, [
    h('p', { class: 'hint' }, 'Es el cronograma del representante: columnas DIA y RUTA/ITINERARIO, con las semanas marcadas "SEMANA 1", "SEMANA 2"… No necesita mes ni números de día. "San Cristóbal / Baní" quiere decir mañana en San Cristóbal y tarde en Baní.'),
    h('div', { class: 'field' }, h('span', { class: 'za-etq' }, 'Archivo de la ruta'), zonaArchivo(inp)),
    h('div', { class: 'field', style: 'max-width:16rem' }, h('label', { for: 'pr-para' }, 'Rige desde el mes'), mesInp),
    h('p', { class: 'hint' }, 'Se carga una sola vez y rige desde ese mes: se repite cada mes con sus fechas y feriados (semana 1 con semana 1, lunes con lunes). Cuando cambie, carga el archivo actualizado y rige desde el mes que elijas; lo anterior queda en el historial.'),
    h('div', { class: 'acciones' }, leer), salida,
  ], { ok: null, cancelar: 'Cerrar', ancho: true });
  let leido = null;
  const mostrarError = (e) => salida.replaceChildren(h('div', { class: 'aviso error' }, e.message));
  leer.addEventListener('click', async () => {
    const file = inp.files[0];
    if (!file) return mostrarError(new Error('Elige el archivo de la ruta.'));
    if (file.size > 10 * 1024 * 1024) return mostrarError(new Error('El archivo no puede pasar de 10 MB.'));
    leer.disabled = true; leer.textContent = 'Leyendo…'; salida.replaceChildren(h('p', { class: 'cargando' }, 'Leyendo el archivo…'));
    try {
      leido = { representanteId: rep.id, archivo: { nombre: file.name, base64: await archivoB64(file) }, paraMes: mesInp.value || mes };
      avisosEnPausa = true;
      const r = await api('POST', '/api/planes-ruta/importar', leido);
      const p = r.plan; const trabajo = p.dias.filter((d) => d.seTrabaja !== false).length; const fer = p.dias.filter((d) => d.feriado);
      const sinUbicar = p.dias.flatMap((d) => [d.am, d.pm]).filter((t) => t && !t.municipio).length;
      const guardar = h('button', { class: 'btn', type: 'button' }, r.existe || r.reemplazaDesde ? `Usar desde ${mesLargo(p.mes)}` : 'Guardar como borrador');
      salida.replaceChildren(
        h('div', { class: 'aviso ok' }, `Leído: zona ${p.zona ?? 'sin nombre'}, ${r.archivo.dias} días del archivo de ${mesLargo(r.archivo.mes)}. Rige desde ${mesLargo(p.mes)} y se repite cada mes. En ${mesLargo(p.mes)}: ${trabajo} días de trabajo${fer.length ? ` y ${fer.length} feriado(s): ${fer.map((d) => `${diaCorto(d.fecha)} ${d.feriado}`).join('; ')}` : ''}.`),
        r.existe ? h('div', { class: 'aviso' }, `Ya hay una ruta que rige desde ${mesLargo(p.mes)}. Si guardas, se reemplaza por la del archivo y vuelve a borrador.`) : null,
        r.reemplazaDesde ? h('div', { class: 'aviso' }, `Desde ${mesLargo(p.mes)} reemplaza la ruta que rige desde ${mesLargo(r.reemplazaDesde)}. Los meses anteriores quedan como estaban.`) : null,
        sinUbicar ? h('div', { class: 'aviso' }, `${sinUbicar} tanda(s) con un nombre que no es municipio oficial. Guárdalo y, en el plan, toca cada una para decir dónde queda.`) : null,
        (p.costos?.avisos ?? []).filter((a) => /municipio/.test(a)).length ? h('ul', { class: 'pr-avisos' }, p.costos.avisos.filter((a) => /municipio/.test(a)).map((a) => h('li', {}, a))) : null,
        tabla([{ t: 'Día', v: (d) => `${DIAS_SEM[diaPR(d.fecha).getDay()]} ${diaCorto(d.fecha)}` }, { t: 'Semana', num: true, v: (d) => d.semana },
          { t: 'Mañana', v: (d) => (d.am ? d.am.municipio ?? h('span', { class: 'pr-t-falta' }, d.am.texto) : 'Libre') },
          { t: 'Tarde', v: (d) => (d.pm ? d.pm.municipio ?? h('span', { class: 'pr-t-falta' }, d.pm.texto) : 'Libre') },
          { t: 'Feriado', v: (d) => d.feriado ?? '' }], p.dias, ['', ''], { porPagina: 40 }),
        h('div', { class: 'acciones' }, guardar));
      guardar.addEventListener('click', async () => {
        guardar.disabled = true; guardar.textContent = 'Guardando…';
        try { avisosEnPausa = false; accionPendiente = 'Guardar plan de ruta'; const g = await api('POST', '/api/planes-ruta/importar', { ...leido, guardar: true }); dl.d.close(); alGuardar(g.plan); }
        catch (e) { guardar.disabled = false; guardar.textContent = 'Guardar como borrador'; mostrarError(e); }
      });
    } catch (e) { mostrarError(e); }
    finally { avisosEnPausa = false; leer.disabled = false; leer.textContent = 'Leer archivo'; }
  });
  return dl.espera;
}

/** Gastos del mes, explicados en palabras sencillas. */
/** Presupuesto de mantenimiento del vehículo (cambio de aceite): rige desde el mes del plan y se repite hasta que se cambie. */
async function editarMantenimiento(plan) {
  const t = plan.costos?.totales ?? {};
  const monto = h('input', { id: 'pm-monto', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: t.mantenimiento ? String(t.mantenimiento) : '', placeholder: 'Ejemplo: 2500' });
  const nota = h('input', { id: 'pm-nota', type: 'text', maxlength: 200, value: t.mantenimientoNota ?? '', placeholder: 'Ejemplo: cambio de aceite y filtro' });
  const err = h('div', { role: 'alert' });
  const d = $('#dialogo'); $('#dialogo-titulo').textContent = `Mantenimiento del vehículo, ${mesLargo(plan.mes)}`;
  $('#dialogo-cuerpo').replaceChildren(h('p', { class: 'hint' }, `Presupuesto mensual para el cambio de aceite de ${plan.representante?.nombre ?? 'este representante'}. Rige desde ${mesLargo(plan.mes)} y se repite cada mes hasta que lo cambies. Se muestra aparte y se suma al total. Pon 0 para quitarlo desde este mes.`),
    h('label', { for: 'pm-monto', class: 'hint' }, 'Monto (RD$)'), monto, h('label', { for: 'pm-nota', class: 'hint' }, 'Nota (opcional)'), nota, err);
  $('#dialogo-ok').textContent = 'Guardar';
  for (;;) {
    d.showModal(); monto.focus();
    const ok = await new Promise((r) => d.addEventListener('close', () => r(d.returnValue === 'ok'), { once: true }));
    if (!ok) return;
    try {
      await api('POST', `/api/planes-ruta/representante/${plan.representante.id}/mantenimiento`, { mes: plan.mes, monto: monto.value.replace(/,/g, ''), nota: nota.value });
      aviso('Listo. El mantenimiento del vehículo se suma al total desde este mes y se repite cada mes hasta que lo cambies.', 'ok'); router(); return;
    } catch (e) { err.replaceChildren(h('div', { class: 'aviso error' }, e.fields ? Object.values(e.fields).join(' ') : e.message)); }
  }
}
function gastosPlan(plan) {
  const c = plan.costos ?? {}; const t = c.totales; const nombre = plan.representante?.nombre?.split(' ')[0] ?? 'El representante';
  if (!t) return [h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no hay gastos calculados'), 'Se calculan al guardar el plan.')];
  const provs = c.porProvincia ?? []; const muns = c.porMunicipio ?? [];
  const max = Math.max(1, ...provs.map((p) => p.total));
  const kpi = (et, v, nota) => h('div', { class: 'pr-kpi' }, h('span', {}, et), h('strong', {}, v), nota ? h('small', {}, nota) : null);
  return [
    h('div', { class: 'tarjeta pr-frase' },
      h('p', {}, `En ${mesLargo(plan.mes)}, ${nombre} trabaja ${t.diasTrabajo} día(s) en ${provs.length} provincia(s) y recorre unos ${fmtN.format(Math.round(t.km))} km. Para eso recibe `, h('strong', {}, RD(t.total)),
        `: ${RD(t.combustible)} de combustible, ${RD(t.comida)} de comida${t.noches ? `, ${RD(t.hotel)} de hotel por ${t.noches} noche(s) fuera de casa` : ''}${t.mantenimiento ? ` y ${RD(t.mantenimiento)} de mantenimiento del vehículo` : ''}.`),
      h('p', { class: 'hint' }, 'Comida: los días que regresa a casa, solo almuerzo. Los días que duerme fuera, desayuno, almuerzo y cena; si el hotel calificado incluye el desayuno, ese no se paga.'),
      h('p', { class: 'hint' }, 'Esto es solo viáticos. El salario se paga aparte y no está incluido aquí.')),
    h('div', { class: 'pr-kpis' }, kpi('Total del mes', RD(t.total)), kpi('Combustible', RD(t.combustible), `${fmtN.format(Math.round(t.km))} km`), kpi('Comida', RD(t.comida), t.noches ? `${t.diasTrabajo - t.noches} con almuerzo, ${t.noches} con 3 comidas` : `${t.diasTrabajo} almuerzo(s)`),
      kpi('Hotel', RD(t.hotel), `${t.noches} noche(s)`),
      h('div', { class: 'pr-kpi' }, h('span', {}, 'Mantenimiento del vehículo'), h('strong', {}, RD(t.mantenimiento ?? 0)), h('small', {}, t.mantenimiento ? `${t.mantenimientoNota ?? 'Cambio de aceite'}${t.mantenimientoDesde && t.mantenimientoDesde !== plan.mes ? ` · se repite desde ${t.mantenimientoDesde}` : ' · se repite cada mes'}` : 'Sin presupuesto'),
        ['administrador', 'gerencia'].includes(yo.role) && plan.representante?.id ? h('button', { class: 'btn-enlace', type: 'button', style: 'margin-top:.35rem;font-size:.85rem', onclick: () => editarMantenimiento(plan) }, t.mantenimiento ? 'Cambiar' : 'Asignar presupuesto') : null),
      kpi('Feriados', fmtN.format(t.feriados), t.feriados ? 'Marcados en el plan' : 'Ninguno este mes')),
    (c.avisos ?? []).length ? h('div', { class: 'aviso' }, h('strong', {}, 'Revisa antes de aprobar'), h('ul', { class: 'pr-avisos' }, c.avisos.map((a) => h('li', {}, a)))) : null,
    h('section', { class: 'tarjeta' }, h('h2', {}, 'Cuánto se gasta en cada provincia'),
      provs.length ? h('ul', { class: 'pr-barras' }, provs.map((p) => h('li', {},
        h('span', { class: 'pr-barra-nom' }, p.nombre, h('small', {}, `${p.dias} día(s)${p.noches ? `, ${p.noches} noche(s)` : ''}`)),
        h('span', { class: 'pr-barra-pista', 'aria-hidden': 'true' }, h('span', { class: 'pr-barra', style: `width:${Math.max(2, (p.total / max) * 100)}%` })),
        h('strong', { class: 'pr-barra-val' }, RD(p.total))))) : h('p', { class: 'hint' }, 'Sin provincias con gasto.')),
    h('section', {}, h('h2', { class: 'pr-h2' }, 'Por municipio'),
      h('p', { class: 'hint' }, 'La comida de cada día va completa al municipio de la mañana. Los km y el combustible se reparten entre los municipios que visita ese día. El hotel va completo al municipio donde duerme.'),
      tabla([{ t: 'Municipio', v: (m) => m.nombre }, { t: 'Provincia', v: (m) => m.provincia }, { t: 'Días', num: true, v: (m) => fmtN.format(m.dias) }, { t: 'Mañanas y tardes', num: true, v: (m) => fmtN.format(m.tandas) },
        { t: 'Km', num: true, v: (m) => fmtN.format(Math.round(m.km)) }, { t: 'Combustible', num: true, v: (m) => RD(m.combustible) }, { t: 'Comida', num: true, v: (m) => RD(m.comida) },
        { t: 'Hotel', num: true, v: (m) => RD(m.hotel) }, { t: 'Total', num: true, v: (m) => h('strong', {}, RD(m.total)) }],
      muns, ['Sin municipios con gasto', ''], { exportar: { nombre: `gastos-ruta-${plan.mes}`, titulo: `Gastos por municipio: ${plan.representante?.nombre ?? ''}, ${mesLargo(plan.mes)}` } })),
  ];
}

/** Ficha imprimible: foto, nombre, posición, zona, provincias, horario, gastos y la ruta por semana (HTML completo). */
async function fichaHtml(plan) {
  const e = escaparHtml; const r = plan.representante ?? {}; const t = plan.costos?.totales; const hr = plan.horario ?? HORARIO_PR;
  let foto = '';
  if (r.foto) {
    try { const { url } = await cargarAdjunto(r.foto); const b = await (await fetch(url)).blob(); foto = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b); }); } catch { foto = ''; }
  }
  const ini = String(r.nombre ?? '').split(/\s+/).slice(0, 2).map((x) => x[0] ?? '').join('');
  // Vehículo y cómo se calculó cada gasto, con los números de este plan (para que no quede duda).
  const k = plan.calculo ?? {}; const v = k.vehiculo;
  const conVehiculo = v && v.propiedad && v.propiedad !== 'ninguno';
  const nomVeh = conVehiculo ? [v.marca, v.modelo, v.anio].filter(Boolean).join(' ') || 'Vehículo sin marca registrada' : null;
  const vehLinea = conVehiculo ? `<p class="veh">${e(v.propiedad === 'propio' ? 'Vehículo propio' : 'Vehículo de la empresa')}: <strong>${e(nomVeh)}</strong>${v.rendimiento ? ` · <strong>${e(fmtN.format(v.rendimiento))} km por galón</strong>` : ''}${v.combustible ? ` · ${e(COMB_NOMBRE[v.combustible] ?? v.combustible)}` : ''}</p>`
    : v?.propiedad === 'ninguno' ? '<p class="veh">Sin vehículo: transporte público.</p>' : '';
  const n2 = (x) => fmtN.format(Math.round(x * 100) / 100);
  const conHotel = t ? t.noches : 0; const conAlmuerzo = t ? t.diasTrabajo - t.noches : 0;
  const pasosComb = !t ? '' : k.reembolsoPorKm != null
    ? `<p class="f">${e(fmtN.format(Math.round(t.km)))} km × ${e(RD(k.reembolsoPorKm))} por km = <strong>${e(RD(t.combustible))}</strong></p><p>Con vehículo propio se reembolsa por kilómetro recorrido.</p>`
    : conVehiculo && v.rendimiento && k.precioGalon
      ? `<p class="f">${e(fmtN.format(Math.round(t.km)))} km ÷ ${e(fmtN.format(v.rendimiento))} km por galón = ${e(n2(t.km / v.rendimiento))} galones</p>
         <p class="f">${e(n2(t.km / v.rendimiento))} galones × ${e(RD(k.precioGalon))} el galón${v.combustible ? ` de ${e(COMB_NOMBRE[v.combustible] ?? v.combustible)}` : ''} = <strong>${e(RD(t.combustible))}</strong>${k.preciosDelMes ? ' (aprox.)' : ''}</p>
         <p>El precio del galón es el oficial del Ministerio de Industria, Comercio y Mipymes (MICM) vigente en la fecha de cada día${k.preciosDelMes ? '; este mes cambió, por eso el total suma cada día con su precio' : ''}.</p>`
      : v?.propiedad === 'ninguno' ? '<p>Sin vehículo no se calcula combustible.</p>' : '<p>Falta el rendimiento del vehículo o el precio del combustible: el combustible queda pendiente.</p>';
  const c = k.comida ?? {};
  const pasosComida = !t ? '' : `<p class="f">${e(fmtN.format(conAlmuerzo))} día(s) que regresa a casa × almuerzo ${e(RD(c.almuerzo ?? 0))}</p>`
    + (conHotel ? (c.desayuno != null ? `<p class="f">${e(fmtN.format(conHotel))} día(s) que duerme fuera × (desayuno ${e(RD(c.desayuno))} + almuerzo ${e(RD(c.almuerzo ?? 0))} + cena ${e(RD(c.cena ?? 0))})</p>` : `<p class="f">${e(fmtN.format(conHotel))} día(s) que duerme fuera × comida del día completo ${e(RD(c.diaCompleto ?? 0))}</p>`) : '')
    + `<p class="f">Total de comida = <strong>${e(RD(t.comida))}</strong></p><p>Si el hotel incluye el desayuno, ese desayuno no se paga.</p>`;
  const bloqueKm = (() => {
    const T = (xs) => { const ds = xs.filter((d) => d.seTrabaja !== false && (d.am || d.pm)); const con = ds.filter((d) => d.tramosKm);
      return { s: con.reduce((a, d) => a + d.tramosKm.salida, 0), en: con.reduce((a, d) => a + d.tramosKm.entre, 0), r: con.reduce((a, d) => a + (d.duermeFuera ? 0 : d.tramosKm.regreso ?? 0), 0),
        tot: ds.reduce((a, d) => a + (d.costo?.km ?? d.km ?? 0), 0), ok: ds.length > 0 && con.length === ds.length }; };
    const mes = T(plan.dias); if (!mes.ok) return '';
    const f0 = (x) => e(fmtN.format(Math.round(x)));
    const sems = [...new Set(plan.dias.map((d) => d.semana))].map((s) => [s, T(plan.dias.filter((d) => d.semana === s))]).filter(([, x]) => x.tot);
    return `<p class="f">Salidas ${f0(mes.s)} km + entre mañana y tarde ${f0(mes.en)} km + regresos ${f0(mes.r)} km = <strong>${f0(mes.tot)} km</strong></p>`
      + sems.map(([s, x]) => `<p class="f">Semana ${s}: ${f0(x.s)} + ${f0(x.en)} + ${f0(x.r)} = ${f0(x.tot)} km</p>`).join('')
      + '<p>Ese total es el que se usa para el combustible.</p>';
  })();
  const calculoHtml = !t ? '' : `<section class="calc"><h2>Cómo se calcularon tus gastos de ${e(mesLargo(plan.mes))}</h2>
    <p class="intro">Cada monto sale de tu ruta de este mes y de las reglas de viáticos de FERSUAZ. Aquí está el cálculo paso a paso.</p>
    <div class="bloque"><h3>1. Kilómetros: ${e(fmtN.format(Math.round(t.km)))} km</h3>
      <p>Cada día sales de tu casa${k.residencia?.municipio ? ` (${e(k.residencia.municipio)})` : ''}, vas al lugar de la mañana, luego al de la tarde y regresas a tu casa. Google Maps mide los km por carretera de todo ese recorrido.</p>
      <p>Si ese día duermes fuera (cuando el regreso pasa de ${e(fmtN.format(k.kmHotel ?? 150))} km y al día siguiente sigues en la ruta), no se cuenta la vuelta a casa y al día siguiente sales desde donde dormiste.</p>${bloqueKm}</div>
    <div class="bloque"><h3>2. Combustible: ${e(RD(t.combustible))}</h3>${vehLinea}${pasosComb}</div>
    <div class="bloque"><h3>3. Comida: ${e(RD(t.comida))}</h3>${pasosComida}</div>
    <div class="bloque"><h3>4. Hotel: ${e(RD(t.hotel))}</h3>${conHotel ? `<p class="f">${e(fmtN.format(conHotel))} noche(s) fuera de casa = <strong>${e(RD(t.hotel))}</strong></p><p>Cada noche se paga el hotel calificado más económico del municipio donde duermes, que da comprobante fiscal. Esos días salen en la ruta en rojo, por ejemplo (Bonao-Hotel).</p>${!t.hotel ? '<p class="aviso-calc">Falta registrar el precio de un hotel calificado en ese municipio: el hotel queda pendiente hasta que la gerencia lo registre.</p>' : ''}` : '<p>Este mes no hay noches fuera de casa.</p>'}</div>
    <div class="bloque"><h3>5. Mantenimiento del vehículo: ${e(RD(t.mantenimiento ?? 0))}</h3><p>${t.mantenimiento ? `Presupuesto mensual asignado por la gerencia${t.mantenimientoNota ? `: ${e(t.mantenimientoNota)}` : ' (cambio de aceite)'}.` : 'Este mes no tiene presupuesto de mantenimiento.'}</p></div>
    <div class="total-calc"><span>Total del mes</span><span>${e(RD(t.combustible))} + ${e(RD(t.comida))} + ${e(RD(t.hotel))} + ${e(RD(t.mantenimiento ?? 0))}</span><strong>${e(RD(t.total))}</strong></div>
    <p class="intro">Esto es solo viáticos: el salario se paga aparte y no está incluido aquí. Si ves algo que no corresponde con tu ruta, avísale a tu supervisor o a la gerencia.</p></section>`;
  const tanda = (x) => (x ? `${e(x.municipio ?? x.texto ?? '')}${x.lugar ? `<small>${e(x.lugar)}</small>` : ''}` : '<span class="libre">Libre</span>');
  // Km por tramo (prototipo aprobado): salida → mañana, mañana → tarde y tarde → casa (o el hotel, en rojo, si duerme fuera).
  const trabaja = (d) => d.seTrabaja !== false && (d.am || d.pm);
  const kmTot = (d) => (trabaja(d) ? d.costo?.km ?? d.km ?? null : null);
  const kmF = (x) => e(fmtN.format(Math.round(x)));
  const finDe = (d) => { const fin = d.pm?.municipio ? d.pm : d.am; return fin?.municipio ?? fin?.texto ?? ''; };
  const celdas = (d) => {
    if (!trabaja(d)) return ['<td></td>', '<td></td>'];
    const t = d.tramosKm;
    if (!t) return ['<td class="n km tr"><span class="sin">·</span></td>', '<td class="n km tr"><span class="sin">·</span></td>'];
    return [`<td class="n km tr">${kmF(t.salida)}<small>${t.desde === 'hotel' ? `desde <span class="hotel">Hotel (${e(t.desdeMunicipio ?? '')})</span>` : 'desde Casa'}</small></td>`, `<td class="n km tr">${kmF(t.entre)}${t.entre === 0 ? '<small>mismo municipio</small>' : ''}</td>`];
  };
  const regreso = (d) => {
    if (!trabaja(d)) return '';
    const t = d.tramosKm;
    if (d.duermeFuera) return `<span class="hotel">(${e(t?.hotel ?? finDe(d) ?? '')}-Hotel)</span><small>no vuelve a casa</small>`;
    return t ? `${kmF(t.regreso ?? 0)}<small>a casa</small>` : '<span class="sin">·</span>';
  };
  const filas = plan.dias.map((d) => { const [sal, ent] = celdas(d);
    return `<tr${d.seTrabaja === false ? ' class="fer"' : ''}><td>${e(`${DIAS_SEM[diaPR(d.fecha).getDay()]} ${diaCorto(d.fecha)}`)}${d.feriado ? `<small>Feriado: ${e(d.feriado)}${d.seTrabaja === false ? ', no se trabaja' : ''}</small>` : ''}</td>${sal}<td>${tanda(d.am)}</td>${ent}<td>${tanda(d.pm)}</td><td class="n km tr">${regreso(d)}</td><td class="n km dia">${kmTot(d) != null ? kmF(kmTot(d)) : ''}</td><td class="n">${d.costo?.total != null ? e(RD(d.costo.total)) : ''}</td></tr>`; });
  // Totales por semana: suma de cada tramo y del día.
  const sumaTramos = (xs) => { const ds = xs.filter(trabaja); const con = ds.filter((d) => d.tramosKm);
    return { salida: con.reduce((a, d) => a + d.tramosKm.salida, 0), entre: con.reduce((a, d) => a + d.tramosKm.entre, 0), regreso: con.reduce((a, d) => a + (d.duermeFuera ? 0 : d.tramosKm.regreso ?? 0), 0),
      total: ds.reduce((a, d) => a + (kmTot(d) ?? 0), 0), completo: ds.length > 0 && con.length === ds.length }; };
  const semanasF = [...new Set(plan.dias.map((d) => d.semana))];
  const porSemana = semanasF.map((s) => { const xs = plan.dias.filter((d) => d.semana === s); const st = sumaTramos(xs);
    const pie = st.total ? `<tr class="tot"><td>Total semana ${s}</td><td class="n">${st.completo ? kmF(st.salida) : ''}</td><td></td><td class="n">${st.completo ? kmF(st.entre) : ''}</td><td></td><td class="n">${st.completo ? kmF(st.regreso) : ''}</td><td class="n">${kmF(st.total)} km</td><td></td></tr>` : '';
    return `<tr class="sem"><td colspan="8">Semana ${s}</td></tr>${plan.dias.map((d, i) => (d.semana === s ? filas[i] : '')).join('')}${pie}`; }).join('');
  const conTramos = plan.dias.some((d) => d.tramosKm);
  const leyenda = conTramos ? '<p class="ley">Cada día: de tu casa (o del hotel donde dormiste) al lugar de la mañana, de la mañana a la tarde, y de la tarde a tu casa. Si la mañana y la tarde son en el mismo municipio, ese tramo es 0 km. Los días con <span class="hotel">(Municipio-Hotel)</span> duermes fuera: no se cuenta la vuelta a casa y al otro día sales desde el hotel.</p>' : '';
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Ficha de ruta: ${e(r.nombre ?? '')}</title><style>
    @page { size: portrait; margin: 12mm; } * { box-sizing: border-box; }
    body { font-family: Figtree, Arial, sans-serif; color: #0F2A44; font-size: 9.5pt; margin: 0; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #003463; padding-bottom: 6px; } header img { height: 28px; }
    header p { margin: 0; color: #52677A; }
    .hero { display: grid; grid-template-columns: 92px 1fr auto; gap: 14px; align-items: center; margin: 12px 0; padding: 12px; background: #E9F0F6; border-radius: 10px; }
    .foto { width: 92px; height: 92px; border-radius: 50%; object-fit: cover; background: #003463; color: #fff; display: grid; place-items: center; font: 600 26pt Poppins, Arial; }
    h1 { font: 600 17pt Poppins, Arial, sans-serif; color: #003463; margin: 0; } .pos { color: #246C8E; font-weight: 600; margin: 0 0 2px; }
    .chips { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px; } .chips li { background: #fff; border: 1px solid #C7D6E3; border-radius: 99px; padding: 1px 8px; }
    .total { text-align: right; } .total strong { display: block; font: 600 15pt Poppins, Arial; color: #003463; } .total span { color: #52677A; }
    .datos { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; margin-bottom: 10px; } .datos div { border: 1px solid #C7D6E3; border-radius: 8px; padding: 6px 8px; } .datos span { display: block; color: #52677A; font-size: 8pt; } .datos strong { font-size: 10.5pt; }
    table { width: 100%; border-collapse: collapse; } th { background: #003463; color: #fff; text-align: left; padding: 4px 6px; font-weight: 600; }
    td { padding: 3px 6px; border-bottom: 1px solid #C7D6E3; vertical-align: top; } td small { display: block; color: #52677A; } .n { text-align: right; white-space: nowrap; }
    tr.sem td { background: #E9F0F6; color: #003463; font-weight: 600; }
    .veh { margin: 4px 0 0; color: #0F2A44; } .veh strong { color: #003463; }
    .calc { break-before: page; page-break-before: always; } .calc h2 { font-family: Poppins, Arial, sans-serif; color: #003463; font-size: 15pt; margin: 4px 0 4px; }
    .calc .intro { color: #52677A; margin: 0 0 10px; } .calc .bloque { border: 1px solid #C7D6E3; border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; page-break-inside: avoid; }
    .calc h3 { margin: 0 0 4px; color: #003463; font-size: 11pt; } .calc p { margin: 3px 0; } .calc .f { font-variant-numeric: tabular-nums; background: #F5F8FB; border-radius: 6px; padding: 3px 8px; }
    .total-calc { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: center; background: #003463; color: #fff; border-radius: 10px; padding: 10px 14px; margin: 10px 0; }
    .total-calc span:nth-child(2) { color: #C9E1EE; font-size: 9pt; } .aviso-calc { color: #C0462C; } .total-calc strong { font-size: 14pt; }
    .hotel { color: #C0462C; font-weight: 600; white-space: nowrap; } td.km { color: #003463; } td.km small { font-weight: 400; } td.km.dia { font-weight: 600; } th.n { text-align: right; } .sin { color: #C7D6E3; }
    tr.tot td { background: #F5F8FB; color: #003463; font-weight: 600; border-bottom: 2px solid #C7D6E3; } .ley { color: #52677A; font-size: 8pt; margin: 6px 0 0; } table { font-size: 8.5pt; } th { font-size: 8pt; } tr.fer td { color: #52677A; } tr.fer td small { color: #C0462C; } .libre { color: #52677A; }
    tr { page-break-inside: avoid; } thead { display: table-header-group; } footer { margin-top: 8px; color: #52677A; font-size: 8pt; }
  </style></head><body>
  <header><p>Plan de ruta de ${e(mesLargo(plan.mes))}</p><img src="${location.origin}/assets/brand/fersuaz-logo-color.svg" alt="FERSUAZ"></header>
  <section class="hero">${foto ? `<img class="foto" src="${foto}" alt="">` : `<div class="foto">${e(ini)}</div>`}
    <div><p class="pos">${e(r.posicion ?? 'Representante')}</p><h1>${e(r.nombre ?? '')}</h1><p>Zona ${e(plan.zona ?? 'sin nombre')}</p>${vehLinea}<ul class="chips">${plan.provincias.map((p) => `<li>${e(p)}</li>`).join('')}</ul></div>
    <div class="total">${t ? `<span>Viáticos del mes</span><strong>${e(RD(t.total))}</strong><span>Sin salario</span>` : ''}</div></section>
  ${t ? `<div class="datos"><div><span>Días de trabajo</span><strong>${t.diasTrabajo}</strong></div><div><span>Km del mes</span><strong>${e(fmtN.format(Math.round(t.km)))}</strong></div><div><span>Combustible</span><strong>${e(RD(t.combustible))}</strong></div><div><span>Comida</span><strong>${e(RD(t.comida))}</strong></div><div><span>Hotel</span><strong>${e(RD(t.hotel))}</strong></div><div><span>Mantenimiento del vehículo</span><strong>${e(RD(t.mantenimiento ?? 0))}</strong></div></div>` : ''}
  <p style="margin:0 0 6px;color:#52677A">Mañana de ${e(hora12(hr.am.desde))} a ${e(hora12(hr.am.hasta))}; tarde de ${e(hora12(hr.pm.desde))} a ${e(hora12(hr.pm.hasta))}</p>
  <table><thead><tr><th>Día</th><th class="n">Salida → mañana</th><th>Mañana</th><th class="n">Mañana → tarde</th><th>Tarde</th><th class="n">Tarde → casa u hotel</th><th class="n">Km del día</th><th class="n">Viático del día</th></tr></thead><tbody>${porSemana}</tbody></table>
  ${leyenda}
  ${calculoHtml}
  <footer>Estado: ${plan.estado === 'aprobado' ? 'aprobado' : 'borrador, pendiente de aprobación'}. Generado desde la plataforma FERSUAZ.</footer></body></html>`;
  return html;
}
/** Una ficha o varias en un solo documento (cada representante en su página), para imprimir o guardar en PDF. */
async function exportarFichas(planes) {
  const docs = await Promise.all(planes.map(fichaHtml));
  if (!docs.length) return;
  const estilo = docs[0].match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  const cuerpo = (d) => d.match(/<body>([\s\S]*?)<\/body>/)?.[1] ?? '';
  const titulo = planes.length === 1 ? `Ficha de ruta: ${escaparHtml(planes[0].representante?.nombre ?? '')}` : `Planes de ruta (${planes.length})`;
  imprimirDocumento(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${titulo}</title><style>${estilo}
    .ficha + .ficha { break-before: page; page-break-before: always; }</style></head><body>${docs.map((d) => `<section class="ficha">${cuerpo(d)}</section>`).join('')}</body></html>`);
  aviso('Elige "Guardar como PDF" en la ventana de impresión.', 'info');
}
async function exportarFicha(plan) { return exportarFichas([plan]); }

/** Plan completo: encabezado del representante, plan por semana, gastos y ficha. Editable solo por el administrador. */
function detallePlan(plan, { editable = false, div = null } = {}) {
  const dias = plan.dias.map((d) => ({ ...d }));
  let horario = { am: { ...(plan.horario?.am ?? HORARIO_PR.am) }, pm: { ...(plan.horario?.pm ?? HORARIO_PR.pm) } };
  let zona = plan.zona ?? '';
  const r = plan.representante ?? {};
  const clave = `${plan.id}|${plan.mes}`;
  if (prEstado.clave !== clave) { prEstado.clave = clave; prEstado.semana = null; prEstado.sec = 'semana'; }
  const semanas = [...new Set(dias.map((d) => d.semana))].sort((a, b) => a - b);
  if (!semanas.includes(prEstado.semana)) prEstado.semana = semanas.find((s) => dias.some((d) => d.semana === s && d.fecha >= hoy())) ?? semanas[0];

  const guardarBtn = h('button', { class: 'btn btn-peq', type: 'button' }, 'Guardar cambios');
  const barra = h('div', { class: 'pr-sucio', role: 'status', hidden: true }, h('span', {}, 'Tienes cambios sin guardar. Los costos y los feriados se recalculan al guardar.'), guardarBtn);
  let sucio = false;
  const marcar = (repintar = true) => { sucio = true; barra.hidden = false; aprobarBtn && (aprobarBtn.textContent = 'Guardar y aprobar'); if (repintar) pintar(); };
  const guardar = async (aprobar = false) => {
    guardarBtn.disabled = true;
    try {
      accionPendiente = 'Guardar plan de ruta';
      let item = plan;
      if ((sucio || !aprobar) && plan.vigenteDesde && plan.vigenteDesde < plan.mes && !(await confirmar('Guardar desde este mes', `Los cambios rigen desde ${mesLargo(plan.mes)} en adelante. Los meses desde ${mesLargo(plan.vigenteDesde)} hasta el anterior quedan como estaban. La nueva versión queda en borrador hasta que la apruebes.`, { okTexto: 'Guardar desde este mes' }))) { guardarBtn.disabled = false; return; }
      if (sucio || !aprobar) item = (await api('POST', '/api/planes-ruta', { representanteId: plan.representanteId, mes: plan.mes, zona, horario, dias })).item;
      if (aprobar) { accionPendiente = 'Aprobar plan de ruta'; item = (await api('POST', `/api/planes-ruta/${item.id}/aprobar`, {})).item; }
      window.removeEventListener('beforeunload', avisarSalida); router();
    } catch (e) { aviso(e.message, 'error'); guardarBtn.disabled = false; }
  };
  guardarBtn.addEventListener('click', () => guardar(false));
  const avisarSalida = (e) => { if (sucio) { e.preventDefault(); e.returnValue = ''; } };
  if (editable) window.addEventListener('beforeunload', avisarSalida);

  const aprobarBtn = editable ? h('button', { class: 'btn', type: 'button', onclick: async () => {
    const t = plan.costos?.totales;
    if (!(await confirmar('Aprobar plan de ruta', `${r.nombre} verá su ruta de ${mesLargo(plan.mes)} en "Mi ruta" y recibirá un aviso.${t && !sucio ? ` Viáticos del mes: ${RD(t.total)}.` : ''}`, { okTexto: 'Aprobar' }))) return;
    guardar(true);
  } }, plan.estado === 'aprobado' ? 'Volver a aprobar' : 'Aprobar plan') : null;
  if (aprobarBtn && plan.estado === 'aprobado') aprobarBtn.hidden = true;

  const zonaTxt = h('span', {}, `Zona ${zona || 'sin nombre'}`);
  const horarioTxt = h('p', { class: 'pr-horario' });
  const pintarHorario = () => { horarioTxt.textContent = `Mañana de ${hora12(horario.am.desde)} a ${hora12(horario.am.hasta)}; tarde de ${hora12(horario.pm.desde)} a ${hora12(horario.pm.hasta)}`; };
  pintarHorario();
  const hero = h('section', { class: 'tarjeta pr-hero' },
    fotoPersona(r.foto, r.nombre, 'grande'),
    h('div', { class: 'pr-hero-txt' },
      h('p', { class: 'pr-hero-pos' }, r.posicion ?? 'Representante'), h('h2', {}, r.nombre ?? ''),
      h('p', { class: 'pr-hero-zona' }, zonaTxt, `, ${mesLargo(plan.mes)}`),
      h('p', { class: 'pr-hero-rige' }, `Rige desde ${mesLargo(plan.vigenteDesde ?? plan.mes)} y se repite cada mes.${(plan.versiones ?? []).length > 1 ? ` Versiones: ${plan.versiones.map((v) => `desde ${mesLargo(v.desde)}${v.estado === 'borrador' ? ' (borrador)' : ''}`).join('; ')}.` : ''}`),
      h('ul', { class: 'pr-chips', 'aria-label': 'Provincias del mes' }, plan.provincias.map((p) => h('li', {}, p))), horarioTxt),
    h('div', { class: 'pr-hero-lado' }, chipPlan(plan.estado),
      plan.costos?.totales ? h('p', { class: 'pr-hero-total' }, h('span', {}, 'Viáticos del mes'), h('strong', {}, RD(plan.costos.totales.total))) : null,
      plan.aprobadoAt && plan.estado === 'aprobado' ? h('small', { class: 'hint' }, `Aprobado el ${fecha(plan.aprobadoAt)}`) : null));
  const acciones = h('div', { class: 'acciones pr-acciones' },
    editable ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => {
      const v = await confirmar('Nombre de la zona', 'Así aparece en la ficha y en los reportes.', { okTexto: 'Cambiar', campos: [{ name: 'zona', label: 'Zona', value: zona }] });
      if (!v || !v.zona.trim()) return; zona = v.zona.trim(); zonaTxt.textContent = `Zona ${zona}`; marcar(false);
    } }, 'Cambiar zona') : null,
    editable ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => {
      const v = await confirmar('Horario de las tandas', 'Se usa para todos los días del plan.', { okTexto: 'Usar este horario', campos: [
        { name: 'amd', label: 'Mañana desde', type: 'time', value: horario.am.desde }, { name: 'amh', label: 'Mañana hasta', type: 'time', value: horario.am.hasta },
        { name: 'pmd', label: 'Tarde desde', type: 'time', value: horario.pm.desde }, { name: 'pmh', label: 'Tarde hasta', type: 'time', value: horario.pm.hasta }] });
      if (!v) return;
      if (!(v.amd < v.amh && v.amh <= v.pmd && v.pmd < v.pmh)) { aviso('El horario no cuadra: la mañana termina antes de que empiece la tarde.', 'error'); return; }
      horario = { am: { desde: v.amd, hasta: v.amh }, pm: { desde: v.pmd, hasta: v.pmh } }; pintarHorario(); marcar();
    } }, 'Cambiar horario') : null,
    editable ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => importarPlan({ id: plan.representanteId, nombre: r.nombre }, plan.mes, () => router()) }, 'Importar otro archivo') : null,
    h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => exportarFicha(plan) }, 'Exportar ficha'),
    aprobarBtn);

  const cont = h('div', { class: 'pr-cont' });
  const tabs = h('div');
  function filaDia(d, i) {
    const f = diaPR(d.fecha); const dow = DIAS_SEM[f.getDay()];
    const libre = d.feriado && d.seTrabaja === false;
    const destino = libre ? dias.find((x) => (x.movidoDe ?? []).includes(d.fecha)) : null;
    const tandaEl = (k) => {
      const t = d[k]; const et = k === 'am' ? 'Mañana' : 'Tarde';
      const partes = [h('span', { class: 'pr-t-etq' }, `${et}, ${hora12(horario[k].desde)} a ${hora12(horario[k].hasta)}`)];
      if (!t) partes.push(h('strong', { class: 'pr-t-libre' }, 'Libre'));
      else if (!t.municipio) partes.push(h('strong', { class: 'pr-t-falta' }, t.texto ?? 'Sin lugar'), h('small', {}, editable ? 'Toca para decir dónde queda' : 'Lugar por confirmar'));
      else partes.push(h('strong', {}, t.municipio), h('small', {}, [t.provincia, t.lugar].filter(Boolean).join(', ')));
      if (t?.nota) partes.push(h('small', { class: 'pr-t-nota' }, t.nota));
      const clase = `pr-tanda pr-${k}${t && !t.municipio ? ' falta' : ''}`;
      if (d.repiteDe && k === 'pm') partes.push(h('small', { class: 'pr-t-nota' }, `Repite la semana ${d.repiteDe}`));
      const puedeEditar = editable && !libre && !d.repiteDe;
      const caja = !puedeEditar ? h('div', { class: clase }, partes)
        : h('button', { type: 'button', class: clase, 'aria-label': `${et} del ${dow} ${diaCorto(d.fecha)}: ${t?.municipio ?? t?.texto ?? 'libre'}. Cambiar lugar`, onclick: async () => {
          const nueva = await editarTanda(t, `${et.toLowerCase()} del ${dow.toLowerCase()} ${diaCorto(d.fecha)}`, div);
          if (nueva === undefined) return; dias[i] = { ...dias[i], [k]: nueva ? { ...nueva, paradas: nueva.municipio === t?.municipio ? t?.paradas ?? [] : [] } : nueva }; marcar();
        } }, partes);
      // Lugares de la tanda: centro, horario y médicos a visitar (con "Ver médicos").
      const paradas = t?.paradas ?? [];
      if (!t?.municipio || libre || (!paradas.length && !puedeEditar)) return caja;
      const cambiar = (nuevas) => { dias[i] = { ...dias[i], [k]: { ...dias[i][k], paradas: nuevas } }; marcar(); };
      const item = (p, n) => h('li', { class: 'pr-parada' },
        h('span', { class: 'pr-p-hora' }, p.desde ? `${hora12(p.desde)}${p.hasta ? ` a ${hora12(p.hasta)}` : ''}` : 'Sin hora'),
        puedeEditar ? h('button', { type: 'button', class: 'pr-p-nombre btn-enlace', 'aria-label': `Cambiar ${p.nombre}`, onclick: async () => { const x = await editarParada(t, horario[k], p); if (x === undefined) return; const xs = paradas.slice(); if (x === null) xs.splice(n, 1); else xs[n] = x; cambiar(xs.sort((a, b) => String(a.desde ?? '99').localeCompare(String(b.desde ?? '99')))); } }, p.nombre) : h('strong', { class: 'pr-p-nombre' }, p.nombre),
        h('span', { class: 'pr-p-meds' }, p.medicos != null ? `${fmtN.format(p.medicos)} médico(s)` : 'Médicos sin indicar'),
        p.establecimientoId ? h('button', { type: 'button', class: 'pr-p-ver', 'aria-label': `Ver los médicos de ${p.nombre}`, title: 'Ver médicos', onclick: () => verMedicosCentro(p.establecimientoId, p.nombre) }, iconoOjo(), h('span', {}, 'Ver')) : null);
      return h('div', { class: 'pr-tanda-caja' }, caja,
        paradas.length ? h('ul', { class: 'pr-paradas', 'aria-label': `Lugares de la ${et.toLowerCase()}` }, paradas.map(item)) : null,
        puedeEditar ? h('button', { type: 'button', class: 'pr-p-agregar', 'aria-label': `Agregar un lugar a la ${et.toLowerCase()} del ${dow.toLowerCase()} ${diaCorto(d.fecha)}`, title: 'Agregar lugar', onclick: async () => { const x = await editarParada(t, horario[k]); if (x) cambiar([...paradas, x].sort((a, b) => String(a.desde ?? '99').localeCompare(String(b.desde ?? '99')))); } }, h('span', { class: 'pr-p-mas', 'aria-hidden': 'true' }, '+'), h('span', {}, 'Agregar lugar')) : null);
    };
    const kmEl = editable && !libre && !d.repiteDe
      ? h('label', { class: 'pr-km' }, h('span', {}, 'Km del día'), h('input', { type: 'number', min: 0, max: 2000, step: 1, inputmode: 'numeric', value: d.km ?? '', onchange: (e) => { const v = e.target.value; dias[i] = { ...dias[i], km: v === '' ? null : Number(v), kmManual: v !== '' }; marcar(false); } }),
        h('small', {}, d.kmFuente === 'mapa' && !d.kmManual ? 'Del mapa' : d.km != null ? 'Escrito a mano' : 'Sin calcular'))
      : !libre ? h('p', { class: 'pr-km' }, h('span', {}, 'Km del día'), h('strong', {}, d.km != null ? fmtN.format(d.km) : 'Sin calcular')) : null;
    const nocheEl = libre ? null : editable && !d.repiteDe
      ? h('label', { class: 'check pr-noche' }, h('input', { type: 'checkbox', checked: Boolean(d.duermeFuera), onchange: (e) => { dias[i] = { ...dias[i], duermeFuera: e.target.checked, duermeFueraManual: e.target.checked }; marcar(false); } }), h('span', {}, 'Duerme fuera'))
      : d.duermeFuera ? h('span', { class: 'chip noche' }, 'Duerme fuera') : null;
    return h('li', { class: `pr-dia${libre ? ' libre' : ''}${d.fecha.slice(0, 7) !== plan.mes ? ' otro-mes' : ''}${d.fecha === hoy() ? ' hoy' : ''}` },
      h('div', { class: 'pr-dia-fecha' }, h('strong', {}, dow), h('span', {}, diaCorto(d.fecha)), d.fecha.slice(0, 7) !== plan.mes ? h('small', {}, 'Mes anterior') : null, d.fecha === hoy() ? h('small', { class: 'pr-hoy' }, 'Hoy') : null),
      h('div', { class: 'pr-dia-cuerpo' },
        d.feriado ? h('div', { class: `pr-feriado${libre ? ' no' : ''}` },
          h('span', {}, h('strong', {}, `Feriado: ${d.feriado}. `), libre ? (destino ? `No se trabaja; estas visitas pasan al ${DIAS_SEM[diaPR(destino.fecha).getDay()].toLowerCase()} ${diaCorto(destino.fecha)}.` : 'No se trabaja.') : 'Se trabaja.'),
          editable ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !libre, onchange: (e) => { dias[i] = { ...dias[i], trabajaFeriado: e.target.checked, seTrabaja: e.target.checked }; marcar(); } }), h('span', {}, 'Se trabaja este día')) : null) : null,
        h('div', { class: 'pr-tandas' }, tandaEl('am'), tandaEl('pm')),
        (d.movidas ?? []).length ? h('p', { class: 'pr-movidas' }, h('strong', {}, `También, por el feriado del ${diaCorto(d.movidoDe[0])}: `), d.movidas.map((t) => t.municipio ?? t.texto).filter(Boolean).join(' y '), '.') : null),
      h('div', { class: 'pr-dia-lado' }, kmEl, nocheEl,
        d.costo?.total != null ? h('p', { class: 'pr-costo' }, h('span', {}, 'Viático'), h('strong', {}, RD(d.costo.total)), h('small', { class: 'pr-costo-det' }, d.duermeFuera ? (d.costo.comidas?.desayunoEnHotel ? 'Almuerzo y cena; desayuno en el hotel' : 'Desayuno, almuerzo y cena') : 'Almuerzo'))
          : d.costo && !libre ? h('p', { class: 'pr-costo' }, h('span', {}, 'Viático sin combustible'), h('strong', {}, RD((d.costo.comida ?? 0) + (d.costo.hotel ?? 0))), h('small', {}, d.costo.km == null ? 'Faltan los km' : 'Falta el rendimiento o el precio'))
          : libre ? h('p', { class: 'pr-costo' }, h('span', {}, 'Viático'), h('strong', {}, RD(0))) : null));
  }
  /** Copiar días ya programados de una semana a otra (por ejemplo, la semana 1 en la 3). Nada se copia solo. */
  async function copiarSemana() {
    const DOW = (d) => diaPR(d.fecha).getDay();
    const resumen = (d) => [d.am?.municipio ?? d.am?.texto, d.pm?.municipio ?? d.pm?.texto].filter(Boolean).filter((x, i, xs) => xs.indexOf(x) === i).join(' y ') || 'Sin ruta';
    const desde = h('select', { id: 'cs-desde' }, ...semanas.map((w) => h('option', { value: w, selected: w === prEstado.semana }, `Semana ${w}`)));
    const hacia = h('select', { id: 'cs-hacia' });
    const casillas = h('div', { style: 'display:grid;gap:.35rem', role: 'group', 'aria-label': 'Días que se copian' });
    const aviso2 = h('p', { class: 'hint', 'aria-live': 'polite' });
    const pintarOpc = () => {
      const w = Number(desde.value);
      hacia.replaceChildren(...semanas.filter((x) => x !== w).map((x) => h('option', { value: x }, `Semana ${x}`)));
      const xs = dias.filter((d) => d.semana === w && (d.am || d.pm));
      casillas.replaceChildren(...xs.map((d) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: d.fecha, checked: true }), h('span', {}, `${DIAS_SEM[DOW(d)]} ${diaCorto(d.fecha)}: ${resumen(d)}`))));
      aviso2.textContent = xs.length ? 'Cada día se copia al mismo día de la otra semana: mañana, tarde, lugares, km y si duerme fuera. Lo que tenga ese día se reemplaza.' : 'Esa semana no tiene días programados.';
    };
    desde.addEventListener('change', pintarOpc); pintarOpc();
    const campo2 = (id, l, el) => h('div', { class: 'field' }, h('label', { for: id }, l), el);
    const dlg = dialogoPR('Copiar semana', [h('div', { class: 'form-fila' }, campo2('cs-desde', 'Copiar de', desde), campo2('cs-hacia', 'A la', hacia)), h('p', { style: 'margin:.5rem 0 .25rem;font-weight:600' }, 'Días que se copian'), casillas, aviso2], { ok: 'Copiar' });
    if (!(await dlg.espera)) return;
    const w = Number(hacia.value); const fechas = [...casillas.querySelectorAll('input:checked')].map((x) => x.value);
    if (!w || !fechas.length) { aviso('No se copió nada: elige la semana y al menos un día.', 'info'); return; }
    let copiados = 0; const faltan = [];
    for (const f of fechas) {
      const src = dias.find((d) => d.fecha === f);
      const j = dias.findIndex((d) => d.semana === w && DOW(d) === DOW(src));
      if (j < 0) { faltan.push(DIAS_SEM[DOW(src)].toLowerCase()); continue; }
      const copia = (t) => (t ? JSON.parse(JSON.stringify(t)) : t);
      dias[j] = { ...dias[j], am: copia(src.am), pm: copia(src.pm), extra: copia(src.extra ?? []), km: src.km ?? null, kmManual: src.kmManual ?? false, kmFuente: src.kmFuente ?? null, duermeFuera: Boolean(src.duermeFuera), duermeFueraManual: Boolean(src.duermeFueraManual), repiteDe: null };
      copiados++;
    }
    prEstado.semana = w; marcar();
    aviso(`Listo: ${copiados} día(s) copiados a la semana ${w}.${faltan.length ? ` La semana ${w} no tiene ${faltan.join(', ')} en este mes.` : ''} Revisa y pulsa "Guardar cambios".`, 'ok');
  }
  function pintarSemana() {
    const lista = dias.map((d, i) => [d, i]).filter(([d]) => d.semana === prEstado.semana);
    const sinUbicar = dias.flatMap((d) => [d.am, d.pm]).filter((t) => t && !t.municipio).length;
    const totSem = lista.reduce((s, [d]) => s + (d.costo ? (d.costo.combustible ?? 0) + (d.costo.comida ?? 0) + (d.costo.hotel ?? 0) : 0), 0);
    return [
      sinUbicar && editable ? h('div', { class: 'aviso' }, `${sinUbicar} tanda(s) sin municipio. Tócalas para decir dónde quedan; el sistema lo recordará.`) : null,
      h('div', { class: 'pr-sem-barra' }, segmentos('Semanas del mes', semanas.map((s) => [s, `Semana ${s}`]), prEstado.semana, (s) => { prEstado.semana = s; pintar(); }),
        editable && semanas.length > 1 ? h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: copiarSemana }, 'Copiar semana…') : null,
        h('p', { class: 'pr-sem-total' }, `Viáticos de la semana: `, h('strong', {}, RD(totSem)))),
      h('ol', { class: 'pr-dias', 'aria-label': `Días de la semana ${prEstado.semana}` }, lista.map(([d, i]) => filaDia(d, i))),
    ];
  }
  function ficha() {
    const t = plan.costos?.totales;
    return [h('div', { class: 'tarjeta pr-ficha' },
      fotoPersona(r.foto, r.nombre, 'grande'),
      h('div', {}, h('p', { class: 'pr-hero-pos' }, r.posicion ?? 'Representante'), h('h2', {}, r.nombre ?? ''), h('p', {}, `Zona ${zona || 'sin nombre'}, ${mesLargo(plan.mes)}`),
        h('ul', { class: 'pr-chips' }, plan.provincias.map((p) => h('li', {}, p))),
        t ? h('p', {}, `${t.diasTrabajo} días de trabajo, unos ${fmtN.format(Math.round(t.km))} km, viáticos de ${RD(t.total)}.`) : null,
        r.foto ? null : h('p', { class: 'hint' }, 'Sin foto: el representante la sube en Mi cuenta.'),
        h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'button', onclick: () => exportarFicha(plan) }, 'Exportar ficha en PDF'))))];
  }
  const secs = [['semana', 'Plan por semana'], ['gastos', 'Gastos del mes'], ['ficha', 'Ficha']];
  function pintar() {
    tabs.replaceChildren(segmentos('Secciones del plan', secs, prEstado.sec, (s) => { prEstado.sec = s; pintar(); }));
    cont.replaceChildren(...(prEstado.sec === 'gastos' ? gastosPlan(plan) : prEstado.sec === 'ficha' ? ficha() : pintarSemana()).filter(Boolean));
    tabs.querySelector('[aria-selected="true"]')?.blur();
  }
  pintar();
  return [hero, acciones, barra, tabs, cont];
}


/**
 * Lista de tarjetas con buscador, filtros y páginas de 10. `filtros`: [[título, valor(item), multiple?]]; con multiple el
 * valor es una lista (p. ej. provincias) y el item pasa si alguno coincide.
 */
function listaFiltrable(items, render, { clase = '', buscar = 'Buscar…', texto = (x) => JSON.stringify(x), filtros = [], porPagina = 10 } = {}) {
  const uid = Math.random().toString(36).slice(2, 8);
  const idx = items.map((x) => sinTilde(texto(x)));
  const buscador = h('input', { id: `lf-${uid}`, type: 'search', class: 'tabla-buscar', placeholder: buscar, autocomplete: 'off', enterkeyhint: 'search' });
  const sels = filtros.map(([t, fn, multiple], n) => {
    const vals = items.map((x) => { const v = fn(x); return multiple ? (v ?? []) : [v]; });
    const distintos = [...new Set(vals.flat().filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'es'));
    if (distintos.length < 2) return null;
    const sel = h('select', { id: `lf-${uid}-${n}`, class: 'tabla-filtro' }, h('option', { value: '' }, `${t}: cualquiera`), ...distintos.map((x) => h('option', { value: x }, x)));
    sel.addEventListener('change', aplicar);
    return { sel, vals, el: h('span', { class: 'tabla-filtro-campo' }, h('label', { for: sel.id, class: 'sr-only' }, `Filtrar por ${t.toLowerCase()}`), sel) };
  }).filter(Boolean);
  const lista = h('ul', { class: clase });
  const estado = h('p', { class: 'tabla-estado', 'aria-live': 'polite' });
  const pager = h('nav', { class: 'paginas', 'aria-label': 'Páginas' });
  const limpiar = h('button', { type: 'button', class: 'btn-enlace tabla-limpiar', hidden: true, onclick: () => { buscador.value = ''; sels.forEach((x) => { x.sel.value = ''; }); aplicar(); } }, 'Quitar filtros');
  let vis = items.map((_, i) => i); let pagina = 1;
  const total = () => Math.max(1, Math.ceil(vis.length / porPagina));
  const boton = (t, n) => h('button', { type: 'button', class: `pag${n === pagina ? ' actual' : ''}`, disabled: n < 1 || n > total() || undefined, 'aria-current': n === pagina ? 'page' : null, onclick: () => { pagina = n; pintar(); } }, t);
  function pintar() {
    const ini = (pagina - 1) * porPagina; const pag = vis.slice(ini, ini + porPagina);
    lista.replaceChildren(...(pag.length ? pag.map((i) => render(items[i])) : [h('li', { class: 'tarjeta vacio' }, h('strong', {}, 'Ningún resultado'), 'Prueba con otra búsqueda o quita los filtros.')]));
    estado.textContent = vis.length ? `Mostrando ${fmtN.format(ini + 1)} a ${fmtN.format(ini + pag.length)} de ${fmtN.format(vis.length)}${vis.length !== items.length ? ` (de ${fmtN.format(items.length)} en total)` : ''}` : `0 de ${fmtN.format(items.length)}`;
    const t = total();
    pager.replaceChildren(boton('Anterior', pagina - 1), ...Array.from({ length: t }, (_, k) => boton(fmtN.format(k + 1), k + 1)).slice(Math.max(0, pagina - 3), pagina + 2), boton('Siguiente', pagina + 1));
    pager.hidden = t <= 1;
  }
  function aplicar() {
    const q = sinTilde(buscador.value).trim().split(/\s+/).filter(Boolean);
    const act = sels.filter((x) => x.sel.value);
    vis = items.map((_, i) => i).filter((i) => q.every((w) => idx[i].includes(w)) && act.every((x) => x.vals[i].map(String).includes(x.sel.value)));
    limpiar.hidden = !q.length && !act.length; pagina = 1; pintar();
  }
  let espera; buscador.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(aplicar, 150); });
  pintar();
  const conBarra = items.length > porPagina || sels.length;
  return h('div', {}, conBarra ? h('div', { class: 'tabla-barra' }, h('label', { for: buscador.id, class: 'sr-only' }, 'Buscar'), buscador, ...sels.map((x) => x.el), limpiar, estado) : null, lista, pager);
}
V.planRuta = async () => {
  const mes = mesDe(); const esAdmin = yo.role === 'administrador';
  const [{ items }, { items: feriados }] = await Promise.all([api('GET', `/api/planes-ruta?mes=${mes}`), api('GET', '/api/planes-ruta/feriados')]);
  const filtro = h('div', { class: 'form-fila' }, filtroMes(mes, 'planRuta', null, { futuro: true }));
  const conPlan = items.filter((x) => x.plan);
  // Nombres escritos a medias en mayúsculas ("Eduard silverio cuevas diaz"): se muestran con mayúscula inicial.
  const nombreBonito = (t) => String(t ?? '').toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/(?!^)\b(De|La|Las|Los|Del|Y)\b/g, (w) => w.toLowerCase());
  // La zona del archivo a veces es el nombre del representante (título "NOMBRE - MES"): eso no es una zona.
  const palabras = (t) => sinTilde(t).split(/[^a-z0-9]+/).filter(Boolean);
  const zonaDe = (x) => { const z = palabras(x.zona); const n = new Set(palabras(x.nombre)); return z.length && !(z.length >= 2 && z.every((w) => n.has(w))) ? x.zona : null; };
  // Selección para imprimir o guardar en PDF (uno por uno o todos).
  const elegidos = new Set();
  const imprimibles = items.filter((x) => x.plan);
  const todos = h('input', { type: 'checkbox', id: 'pr-sel-todos' });
  const cuenta = h('span', { class: 'pr-sel-cuenta', 'aria-live': 'polite' });
  const btnPdf = h('button', { class: 'btn btn-peq', type: 'button', disabled: true }, 'Imprimir o guardar PDF');
  const actualizar = () => {
    cuenta.textContent = elegidos.size ? `${fmtN.format(elegidos.size)} seleccionado(s)` : 'Ninguno seleccionado';
    todos.checked = imprimibles.length > 0 && elegidos.size === imprimibles.length; todos.indeterminate = elegidos.size > 0 && !todos.checked;
    btnPdf.disabled = !elegidos.size;
    document.querySelectorAll('.pr-sel-uno').forEach((c) => { c.checked = elegidos.has(c.value); });
  };
  todos.addEventListener('change', () => { if (todos.checked) imprimibles.forEach((x) => elegidos.add(x.representanteId)); else elegidos.clear(); actualizar(); });
  btnPdf.addEventListener('click', async () => {
    const sel = imprimibles.filter((x) => elegidos.has(x.representanteId));
    btnPdf.disabled = true; const txt = btnPdf.textContent; btnPdf.textContent = `Preparando ${fmtN.format(sel.length)}…`;
    try {
      const planes = [];
      for (const x of sel) planes.push((await api('GET', `/api/planes-ruta/${x.plan.id}?mes=${mes}`)).item);
      await exportarFichas(planes);
    } catch (e) { aviso(e.message, 'error'); } finally { btnPdf.textContent = txt; btnPdf.disabled = !elegidos.size; }
  });
  const barraSel = imprimibles.length ? h('div', { class: 'pr-sel-barra' },
    h('label', { class: 'pr-sel', for: todos.id }, todos, ` Seleccionar todos los que tienen plan (${fmtN.format(imprimibles.length)})`), cuenta, btnPdf) : null;
  const casilla = (x) => {
    if (!x.plan) return null;
    const c = h('input', { type: 'checkbox', class: 'pr-sel-uno', id: `pr-sel-${x.representanteId}`, value: x.representanteId, checked: elegidos.has(x.representanteId) });
    c.addEventListener('change', () => { if (c.checked) elegidos.add(x.representanteId); else elegidos.delete(x.representanteId); actualizar(); });
    return h('label', { class: 'pr-sel pr-sel-tarjeta', for: c.id }, c, ' Seleccionar');
  };
  actualizar();
  const tarjeta = (x) => h('li', { class: 'tarjeta pr-rep' },
    h('div', { class: 'pr-rep-cab' }, fotoPersona(x.foto, x.nombre),
      h('div', {}, h('strong', {}, nombreBonito(x.nombre)), h('span', {}, x.posicion ?? 'Representante')), chipPlan(x.plan?.estado)),
    h('p', { class: 'pr-rep-zona' }, zonaDe(x) ? `Zona ${zonaDe(x)}` : x.plan ? `${fmtN.format(x.provincias.length)} provincia(s) en su ruta` : 'Aún sin plan de ruta'),
    x.plan ? h('p', { class: 'pr-rep-rige' }, `Rige desde ${mesLargo(x.plan.vigenteDesde)}; se repite cada mes`) : null,
    x.provincias.length ? h('ul', { class: 'pr-chips' }, x.provincias.slice(0, 6).map((p) => h('li', {}, p)), x.provincias.length > 6 ? h('li', {}, `+${x.provincias.length - 6}`) : null) : null,
    x.plan ? h('dl', { class: 'pr-rep-datos' }, h('div', {}, h('dt', {}, 'Días'), h('dd', {}, fmtN.format(x.plan.dias))), h('div', {}, h('dt', {}, 'Feriados'), h('dd', {}, fmtN.format(x.plan.feriados))),
      h('div', {}, h('dt', {}, 'Viáticos'), h('dd', {}, x.plan.totales ? RD(x.plan.totales.total) : 'Sin calcular'))) : null,
    x.plan?.avisos ? h('p', { class: 'pr-rep-aviso' }, `${x.plan.avisos} aviso(s) por revisar`) : null,
    h('div', { class: 'acciones' },
      casilla(x),
      x.plan ? h('a', { class: 'btn btn-peq', href: `#planRep?rep=${x.representanteId}&mes=${mes}` }, 'Abrir plan') : null,
      esAdmin ? h('button', { class: `${x.plan ? 'btn-sec' : 'btn'} btn-peq`, type: 'button', onclick: () => importarPlan({ id: x.representanteId, nombre: x.nombre }, mes, (p) => irA('planRep', { rep: x.representanteId, mes: p.mes })) }, x.plan ? 'Importar de nuevo' : 'Importar archivo') : null));
  const reps = S('reps', `Representantes (${fmtN.format(items.length)})`,
    h('div', { class: 'pr-resumen' },
      h('dl', { class: 'pr-resumen-datos' },
        h('div', {}, h('dt', {}, 'Con plan'), h('dd', {}, `${fmtN.format(conPlan.length)} de ${fmtN.format(items.length)}`)),
        h('div', {}, h('dt', {}, 'Aprobados'), h('dd', {}, fmtN.format(conPlan.filter((x) => x.plan.estado === 'aprobado').length))),
        h('div', {}, h('dt', {}, 'Sin plan'), h('dd', {}, fmtN.format(items.length - conPlan.length)))),
      esAdmin ? h('a', { class: 'btn-sec btn-peq', href: '#representantes' }, 'Agregar representante') : null),
    esAdmin ? h('p', { class: 'hint pr-resumen-nota' }, 'La ruta se importa una vez y se repite cada mes; la puedes cambiar cuando quieras. Aquí salen los representantes con cuenta activa.') : null,
    barraSel,
    items.length ? h('div', { class: 'pr-lista' }, listaFiltrable(items, tarjeta, { clase: 'pr-reps', buscar: 'Buscar por nombre, zona o provincia…', texto: (x) => [x.nombre, x.zona, x.posicion, ...x.provincias].join(' '),
      filtros: [['Posición', (x) => x.posicion ?? 'Sin posición'], ['Estado', (x) => (x.plan ? (x.plan.estado === 'aprobado' ? 'Aprobado' : 'Borrador') : 'Sin plan')], ['Provincia', (x) => x.provincias, true]] }))
      : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay representantes activos'), 'Regístralos en Representantes.'));
  const fila = (x) => ({ ...x, t: x.plan?.totales ?? {} });
  const cols = [{ t: 'Representante', v: (x) => x.nombre }, { t: 'Zona', v: (x) => x.zona ?? '' }, { t: 'Provincias', clase: 'pr-col-prov', v: (x) => x.provincias.join(', ') }, { t: 'Estado', v: (x) => chipPlan(x.plan?.estado) },
    { t: 'Días', num: true, v: (x) => (x.plan ? fmtN.format(x.plan.dias) : '') }, { t: 'Km', num: true, v: (x) => (x.t.km != null ? fmtN.format(Math.round(x.t.km)) : '') },
    { t: 'Combustible', num: true, v: (x) => (x.t.combustible != null ? RD(x.t.combustible) : '') }, { t: 'Comida', num: true, v: (x) => (x.t.comida != null ? RD(x.t.comida) : '') },
    { t: 'Hotel', num: true, v: (x) => (x.t.hotel != null ? RD(x.t.hotel) : '') }, { t: 'Mantenimiento', num: true, v: (x) => (x.t.mantenimiento ? RD(x.t.mantenimiento) : '') }, { t: 'Total', num: true, v: (x) => (x.t.total != null ? h('strong', {}, RD(x.t.total)) : '') }];
  const reportes = S('posicion', 'Reportes por posición', ...POSICIONES_PR.map(([pos, plural]) => {
    const xs = items.filter((x) => x.posicion === pos).map(fila);
    const total = xs.reduce((s, x) => s + (x.t.total ?? 0), 0);
    return h('section', { class: 'pr-pos' }, h('h2', { class: 'pr-h2' }, plural),
      h('p', { class: 'hint' }, xs.length ? `${fmtN.format(xs.length)} representante(s), ${fmtN.format(xs.filter((x) => x.plan).length)} con plan. Viáticos del mes: ${RD(total)}.` : 'Nadie en esta posición.'),
      xs.length ? tabla(cols, xs, ['', ''], { exportar: { nombre: `plan-ruta-${pos.toLowerCase()}-${mes}`, titulo: `Plan de ruta, ${plural}: ${mesLargo(mes)}` } }) : null);
  }));
  const anio = mes.slice(0, 4);
  const delAnio = feriados.filter((f) => f.fecha.startsWith(anio));
  let editor = null;
  if (esAdmin) {
    const filas = h('div', { class: 'pr-fer-filas' });
    const agregar = (f = { fecha: '', nombre: '' }) => {
      const fi = h('div', { class: 'pr-fer-fila' }, h('input', { type: 'date', value: f.fecha, 'aria-label': 'Fecha', min: `${anio}-01-01`, max: `${anio}-12-31` }), h('input', { value: f.nombre, 'aria-label': 'Nombre del feriado', placeholder: 'Nombre del feriado' }),
        h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => fi.remove() }, 'Quitar'));
      filas.append(fi);
    };
    delAnio.forEach(agregar);
    const b = h('button', { class: 'btn', type: 'submit' }, 'Guardar feriados');
    editor = h('form', { class: 'tarjeta', novalidate: true }, h('h2', {}, `Feriados de ${anio}`),
      h('p', { class: 'hint' }, 'Vienen del calendario oficial del Ministerio de Trabajo, ya con los traslados a lunes. Puedes agregar o quitar días. Si un feriado no se trabaja, las visitas de ese día pasan al siguiente día de trabajo; se aplica al guardar o importar cada plan.'),
      filas, h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => agregar() }, 'Agregar feriado'), b));
    editor.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nuevos = [...filas.children].map((x) => ({ fecha: x.children[0].value, nombre: x.children[1].value.trim() })).filter((x) => x.fecha || x.nombre);
      const otros = feriados.filter((f) => !f.fecha.startsWith(anio));
      if (await enviar(editor, b, () => api('POST', '/api/planes-ruta/feriados', { items: [...otros, ...nuevos] }))) router();
    });
  }
  const fer = S('feriados', 'Feriados', editor ?? tabla([{ t: 'Fecha', v: (f) => `${DIAS_SEM[diaPR(f.fecha).getDay()]} ${fecha(f.fecha)}` }, { t: 'Feriado', v: (f) => f.nombre }], delAnio, [`Sin feriados registrados en ${anio}`, '']));
  return vistaS('planRuta', ['reps', 'posicion', 'feriados'], 'Plan de ruta', 'La ruta del mes de cada representante: mañana y tarde de cada día, feriados y lo que cuesta.', filtro, reps, reportes, fer);
};

V.planRep = async () => {
  const rep = param('rep'); const mes = mesDe(); const esAdmin = yo.role === 'administrador';
  const volver = h('a', { class: 'btn-enlace pr-volver', href: `#planRuta?mes=${mes}` }, 'Volver a los representantes');
  const { items } = await api('GET', `/api/planes-ruta?mes=${mes}`);
  const x = items.find((i) => i.representanteId === rep);
  if (!x) return vista('Plan de ruta', null, volver, h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No encontramos a este representante'), 'Puede que ya no esté activo.'));
  const filtro = h('div', { class: 'form-fila' }, filtroMes(mes, 'planRep', () => `rep=${rep}`, { futuro: true }));
  if (!x.plan) {
    return vista(`Plan de ruta: ${x.nombre}`, null, volver, filtro, h('div', { class: 'tarjeta vacio' }, h('strong', {}, `Sin plan de ruta en ${mesLargo(mes)}`),
      esAdmin ? 'Importa el Excel de su ruta una sola vez: el sistema arma las semanas, las tandas y los costos, y lo repite cada mes.' : 'El administrador aún no crea este plan.',
      esAdmin ? h('div', { class: 'acciones' }, h('button', { class: 'btn', type: 'button', onclick: () => importarPlan({ id: rep, nombre: x.nombre }, mes, () => router()) }, 'Importar archivo')) : null));
  }
  const [{ item: plan }, div] = await Promise.all([api('GET', `/api/planes-ruta/${x.plan.id}?mes=${mes}`), esAdmin ? division() : null]);
  return vista(`Plan de ruta: ${x.nombre}`, null, volver, filtro, ...detallePlan(plan, { editable: esAdmin, div }));
};

V.miRuta = async () => {
  const mes = mesDe();
  const { item } = await api('GET', `/api/planes-ruta/mio?mes=${mes}`);
  const filtro = h('div', { class: 'form-fila' }, filtroMes(mes, 'miRuta', null, { futuro: true }));
  if (!item) return vista('Mi ruta', 'Tu plan del mes: dónde trabajas cada mañana y cada tarde.', filtro, h('div', { class: 'tarjeta vacio' }, h('strong', {}, `Todavía no tienes ruta aprobada para ${mesLargo(mes)}`), 'Te llegará un aviso cuando el administrador la apruebe. Se hace una vez y se repite cada mes.'));
  return vista('Mi ruta', 'Tu plan del mes: dónde trabajas cada mañana y cada tarde.', filtro, ...detallePlan(item));
};

/** Mi cuenta: foto de perfil (sale en la ficha de ruta). */
async function tarjetaFoto() {
  const { foto } = await api('GET', '/api/cuenta/foto').catch(() => ({ foto: null }));
  const marco = h('div', { class: 'pr-mi-foto' }, fotoPersona(foto, yo.fullName, 'grande'));
  const inp = h('input', { type: 'file', id: 'mi-foto', accept: 'image/jpeg,image/png,image/webp', class: 'sr-only' });
  const st = h('p', { class: 'hint', 'aria-live': 'polite' }, foto ? 'Esta foto sale en tu ficha de ruta.' : 'Aún no tienes foto. Sale en tu ficha de ruta.');
  inp.addEventListener('change', async () => {
    const file = inp.files[0]; if (!file) return;
    if (!/^image\//.test(file.type)) { st.textContent = 'Elige una foto JPG, PNG o WEBP.'; return; }
    st.textContent = 'Subiendo…';
    try { accionPendiente = 'Guardar foto'; const r = await api('POST', '/api/cuenta/foto', { foto: await fotoPerfilChica(file) }); marco.replaceChildren(fotoPersona(r.foto, yo.fullName, 'grande')); st.textContent = 'Listo. Esta foto sale en tu ficha de ruta.'; }
    catch (e) { st.textContent = e.message; }
    finally { inp.value = ''; }
  });
  return h('section', { class: 'tarjeta pr-foto-tarjeta' }, h('h2', {}, 'Mi foto'), h('div', { class: 'pr-foto-fila' }, marco,
    h('div', {}, st, h('label', { class: 'btn-sec btn-peq', for: 'mi-foto' }, foto ? 'Cambiar foto' : 'Subir foto'), inp)));
}

const MENU_APORTE = { anual: 'miAnual', mensual: 'miMensual', rango: 'miRango' };
const MENU_APORTE_TXT = { anual: 'Mi aporte anual', mensual: 'Mi aporte mensual', rango: 'Mi aporte por rango' };
function menuPara(u) {
  const G = ['administrador', 'gerencia', 'supervisor', 'finanzas'].includes(u.role);
  // El médico ve su perfil según el aporte que le configuró la administración: una pestaña por modalidad.
  if (u.role === 'medico') {
    const tipos = ['anual', 'mensual', 'rango'].filter((t) => (u.aportes ?? []).some((x) => x.tipo === t));
    // Cargar recetas: para todo médico, sea cual sea su aporte (cuentan para sus KPI y su aporte del mes).
    return [[null, [['inicio', 'Inicio'], ['miApoyo', 'Mi apoyo'], ...tipos.map((t) => [MENU_APORTE[t], null]), ['misAportes', null], ['miAporte', null], ['receta', 'Cargar recetas'], ['misRecetas', 'Mis recetas'], ['miCloseUp', 'Mi Close Up'], ['miBancoMedico', 'Mi cuenta de banco'], ['miPerfilMedico', 'Mi perfil']]]];
  }
  // Finanzas: solo pagos (médicos y farmacias), lo de hoy, lo pendiente, el historial y su trazabilidad.
  if (u.role === 'finanzas') return [[null, [['inicio', 'Inicio'], ['finHoy', 'Pendiente hoy'], ['finPorPagar', 'Por pagar'], ['finReporte', 'Reporte de pagos'], ['finPendientes', 'Pendientes de pago'], ['finPagos', 'Todos los pagos'], ['finActividad', 'Mi actividad'], ['calendario', 'Calendario'], ['aporte', null], ['reportesFarmacia', null]]]];
  if (u.role === 'dependiente') return [[null, [['inicio', 'Inicio'], ['voucher', 'Cargar vouchers'], ['misVouchers', 'Mis vouchers'], ['misMeses', 'Mis meses'], ['banco', 'Mi cuenta de banco']]]];
  if (u.role === 'representante') {
    const s = [];
    if (u.position === 'Promotora') {
      s.push([null, [['inicio', 'Inicio'], ['miRuta', 'Mi ruta'], ['operativo', 'Operativo de hoy'], ['receta', 'Cargar recetas'], ['jornadas', 'Mis jornadas'], ['metas', 'Mis metas']]]);
      s.push(['Desempeño', [['miDesempeno', 'Mi resumen comercial'], ...(['Visitador', 'PVC', 'Promotora', 'Vendedor'].includes(u.position) ? [['miMetaEtapa', 'Mi meta por etapas']] : []), ['desComparador', 'Comparación mensual'], ['misTerritorios', 'Mis territorios']]]);
      s.push(['Mi trabajo', [['misRecetas', 'Mis recetas'], ['invZona', 'Inventario de mi zona'], ['alertas', 'Alertas'], ['presupuesto', 'Mi presupuesto'], ['establecimientos', 'Establecimientos']]]);
      s.push(['Vouchers', [['voucher', 'Cargar vouchers'], ['misVouchers', 'Vouchers cargados']]]);
    } else {
      s.push([null, [['inicio', 'Inicio'], ['miRuta', 'Mi ruta'], ['operativo', 'Operativo de hoy'], ['receta', 'Cargar recetas'], ['jornadas', 'Mis jornadas'], ['presupuesto', 'Mi presupuesto'], ['metas', 'Mis metas']]]);
      s.push(['Recetas', [['misRecetas', 'Mis recetas']]]);
      s.push(['Desempeño', [['miDesempeno', 'Mi resumen comercial'], ...(['Visitador', 'PVC', 'Promotora', 'Vendedor'].includes(u.position) ? [['miMetaEtapa', 'Mi meta por etapas']] : []), ['desComparador', 'Comparación mensual'], ['misTerritorios', 'Mis territorios']]]);
      s.push(['Mi zona', [['invZona', 'Inventario de mi zona'], ['establecimientos', 'Establecimientos'], ...(u.position === 'Vendedor' ? [['catalogo', 'Farmacias'], ['inventario', 'Inventario']] : []), ]]);
      if (['Vendedor', 'PVC', 'Visitador'].includes(u.position)) s.push(['Vouchers', [['voucher', 'Cargar vouchers'], ['misVouchers', 'Vouchers cargados']]]);
    }
    s.push(['Comunicación', [['calendario', 'Calendario y diseños']]]);
    return s;
  }
  if (!G) return [[null, [['inicio', 'Inicio']]]];
  return [
    [null, [['inicio', 'Inicio'], ...(u.role !== 'finanzas' ? [['tareas', 'Tareas sugeridas']] : []), ['planRuta', 'Plan de ruta'], ['planRep', null], ['cronogramas', 'Cronogramas'], ['viaticos', 'Presupuestos'], ['revisar', 'Vouchers por revisar'], ['reportesFarmacia', 'Reportes de farmacia'], ...(u.role !== 'finanzas' ? [['revisarRecetas', 'Recetas por revisar']] : []), ['viatico', null], ['configurar', null]]],
    ['Territorio', [...(u.role !== 'finanzas' ? [['representantes', 'Representantes']] : []), ['establecimientos', 'Establecimientos'], ['hoteles', 'Hoteles'], ['catalogo', 'Catálogo'], ['metas', 'Metas']]],
    ['Desempeño comercial', [['desPanel', 'Dashboard general'], ['desComparador', 'Comparador mensual'], ['desMetas', 'Configuración de metas'], ...(['administrador', 'gerencia'].includes(u.role) ? [['metasEtapas', 'Metas por etapas'], ['miMetaEtapa', null]] : []), ['desReportes', 'Carga de reportes'], ['desReporte', null], ['desArticulos', 'Ventas por artículo'], ['desArticulo', null], ['desTerritorios', 'Territorios y equipos'], ['desTerritorio', null]]],
    ['Ventas y recetas', [['kpis', 'KPI por lugar y médico'], ['aportes', 'Aportes a médicos'], ['aporte', null], ...(['administrador', 'gerencia'].includes(u.role) ? [['finReporte', 'Reporte de pagos']] : []), ['closeUp', 'Close Up'], ['territorio', 'Movimiento por territorio'], ['comisiones', 'Comisiones'], ['reportes', 'Reporte de recetas'], ['misRecetas', 'Recetas'], ['alertas', 'Alertas'], ['inventario', 'Inventario'], ['invZona', 'Inventario por zona']]],
    ['Comunicación', [['calendario', 'Calendario corporativo'], ...(['administrador', 'gerencia'].includes(u.role) ? [['cumpleanos', 'Cumpleaños']] : [])]],
    ['Viáticos', [['perfiles', 'Perfiles de viático'], ['precios', 'Precios de combustible']]],
    // Tienda y Pedidos: retirados por ahora (diciembre 2026). Para volver, restaurar este grupo.
    ...(u.role !== 'finanzas' ? [['', [['soporte', 'Servicio al cliente'], ['solicitudes', 'Cuentas y accesos']], 'pie']] : []),
  ];
}
function pintarMenu(secciones, actual) {
  const padre = { planRep: 'planRuta', viatico: 'viaticos', configurar: 'representantes', aporte: 'aportes', miAporte: 'misAportes' }[actual] ?? actual;
  const enlace = ([id, label]) => h('a', { href: `#${id}`, 'aria-current': id === padre ? 'page' : null, 'data-tip': label }, icono(id), h('span', { class: 'etq' }, label));
  const grupo = ([titulo, items]) => {
    const vis = items.filter(([, label]) => label);
    return h('div', { class: 'menu-grupo' }, titulo ? h('h3', {}, titulo) : null, titulo ? h('hr', { class: 'menu-divisor', 'aria-hidden': 'true' }) : null, vis.map(enlace));
  };
  $('#menu').replaceChildren(...secciones.filter((x) => x[2] !== 'pie').map(grupo));
  $('#menu-pie').replaceChildren(...secciones.filter((x) => x[2] === 'pie').flatMap(([, items]) => items.filter(([, l]) => l).map(enlace)));
  $('#menu-pie').hidden = !$('#menu-pie').children.length;
}

// ---------------------------------------------------------------- menú lateral: colapsar, panel deslizable y perfil
const MQ_MOVIL = matchMedia('(max-width: 767px)');
const MQ_TABLETA = matchMedia('(min-width: 768px) and (max-width: 1023px)');
const leerPref = () => { try { return localStorage.getItem('fersuaz.menu'); } catch { return null; } };
const guardarPref = (v) => { try { localStorage.setItem('fersuaz.menu', v); } catch { /* sin almacenamiento */ } };
function aplicarMenu() {
  const panel = $('#panel'); const col = $('#colapsar');
  if (MQ_MOVIL.matches) { panel.classList.remove('colapsado', 'flotante'); cerrarCajon(false); }
  else {
    const pref = leerPref();
    const colapsado = MQ_TABLETA.matches ? !panel.classList.contains('flotante') : pref === 'colapsado';
    panel.classList.toggle('colapsado', colapsado);
  }
  const expandido = !$('#panel').classList.contains('colapsado');
  col.setAttribute('aria-expanded', String(expandido));
  col.setAttribute('aria-label', expandido ? 'Colapsar menú' : 'Expandir menú');
  col.dataset.tip = expandido ? 'Colapsar menú' : 'Expandir menú';
}
function alternarColapso() {
  const panel = $('#panel');
  if (MQ_TABLETA.matches) { panel.classList.toggle('flotante'); $('#velo').hidden = !panel.classList.contains('flotante'); }
  else guardarPref(panel.classList.contains('colapsado') ? 'expandido' : 'colapsado');
  aplicarMenu();
}
function abrirCajon() {
  $('#panel').classList.add('cajon-abierto'); $('#velo').hidden = false;
  $('#abrir-menu').setAttribute('aria-expanded', 'true');
  ($('#menu a[aria-current="page"]') ?? $('#menu a'))?.focus();
}
function cerrarCajon(devolverFoco = true) {
  const panel = $('#panel'); const abierto = panel.classList.contains('cajon-abierto') || panel.classList.contains('flotante');
  panel.classList.remove('cajon-abierto');
  if (MQ_TABLETA.matches) panel.classList.remove('flotante');
  $('#velo').hidden = true;
  $('#abrir-menu').setAttribute('aria-expanded', 'false');
  if (abierto && devolverFoco && MQ_MOVIL.matches) $('#abrir-menu').focus();
}
function iniciarMenu() {
  $('#colapsar').addEventListener('click', alternarColapso);
  $('#abrir-menu').addEventListener('click', abrirCajon);
  $('#cerrar-menu').addEventListener('click', () => cerrarCajon());
  $('#velo').addEventListener('click', () => { cerrarCajon(); aplicarMenu(); });
  // Al elegir una ruta se cierra el panel deslizable o flotante.
  $('#lateral').addEventListener('click', (e) => { if (e.target.closest('#menu a, #menu-pie a')) { cerrarCajon(false); aplicarMenu(); } });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#perfil-menu').hidden) { cerrarPerfil(); $('#perfil').focus(); return; }
    if ($('#panel').classList.contains('cajon-abierto') || $('#panel').classList.contains('flotante')) { cerrarCajon(); aplicarMenu(); }
  });
  // Perfil: menú flotante con la cuenta y Cerrar sesión
  $('#perfil').addEventListener('click', () => { const abierto = !$('#perfil-menu').hidden; abierto ? cerrarPerfil() : abrirPerfil(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('.perfil')) cerrarPerfil(); });
  MQ_MOVIL.addEventListener('change', aplicarMenu); MQ_TABLETA.addEventListener('change', aplicarMenu);
  // Globo con el nombre de la sección, solo con el menú colapsado
  const tip = h('div', { id: 'tip-lateral', role: 'tooltip', hidden: true }); document.body.append(tip);
  const mostrar = (e) => {
    const el = e.target.closest?.('#lateral [data-tip]');
    if (!el || !$('#panel').classList.contains('colapsado') || MQ_MOVIL.matches) return;
    const r = el.getBoundingClientRect();
    tip.textContent = el.dataset.tip; tip.style.left = `${r.right + 10}px`; tip.style.top = `${r.top + r.height / 2}px`; tip.hidden = false;
    el.setAttribute('aria-describedby', 'tip-lateral');
  };
  const ocultar = (e) => { tip.hidden = true; e.target.closest?.('[data-tip]')?.removeAttribute('aria-describedby'); };
  $('#lateral').addEventListener('pointerover', mostrar); $('#lateral').addEventListener('pointerout', ocultar);
  $('#lateral').addEventListener('focusin', mostrar); $('#lateral').addEventListener('focusout', ocultar);
  $('#menu').addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
  aplicarMenu();
}
function abrirPerfil() { $('#perfil-menu').hidden = false; $('#perfil').setAttribute('aria-expanded', 'true'); $('#salir').focus(); }
function cerrarPerfil() { $('#perfil-menu').hidden = true; $('#perfil').setAttribute('aria-expanded', 'false'); }
let secciones;
let rutaPintada = null; let turnoRouter = 0;
/**
 * Cambia de sección sin parpadeo: deja la vista anterior en pantalla (atenuada y con una barra de carga arriba
 * si tarda más de 150 ms) y la reemplaza de una sola vez cuando la nueva está lista. Si se hace clic en otra
 * sección mientras tanto, la respuesta vieja se descarta.
 */
async function router() {
  const ruta = location.hash.slice(1).split('?')[0];
  const permitidas = [...secciones.flatMap(([, i]) => i.map(([id]) => id)), 'cuenta']; // Mi cuenta: para todos, desde el menú del perfil
  const id = permitidas.includes(ruta) ? ruta : permitidas[0];
  if (id !== ruta) { history.replaceState(null, '', `#${id}`); }
  pintarMenu(secciones, id);
  const cont = $('#vista'); const turno = ++turnoRouter;
  const vacia = !cont.querySelector('h1');
  if (vacia) cont.replaceChildren(h('p', { class: 'cargando' }, 'Cargando…'));
  const espera = setTimeout(() => { if (turno === turnoRouter) document.body.classList.add('vista-cargando'); }, 150);
  cont.setAttribute('aria-busy', 'true');
  let nodos;
  try { nodos = (await V[id]()).filter(Boolean); }
  catch (e) { nodos = [h('h1', {}, 'No pudimos cargar esta sección'), h('div', { class: 'aviso error' }, e.message), h('button', { class: 'btn-sec', onclick: router }, 'Intentar de nuevo')]; }
  if (turno !== turnoRouter) return; // ya se pidió otra sección
  clearTimeout(espera); document.body.classList.remove('vista-cargando'); cont.removeAttribute('aria-busy');
  if (!nodos.length) return; // la vista redirigió a otra dirección
  const otraSeccion = rutaPintada !== id; rutaPintada = id;
  cont.replaceChildren(...nodos);
  aplicarBusquedaGeneral(cont);
  abrirSoporteDesdeEnlace();
  if (otraSeccion) { scrollTo({ top: 0 }); cont.focus({ preventScroll: true }); }
  document.title = `${cont.querySelector('h1')?.textContent ?? 'Panel'} | FERSUAZ`;
}

// ---------------------------------------------------------------- Close Up (se actualiza el 18 de cada mes)
const CU_CHIP = { sin_cargar: ['pendiente', 'Sin registrar'], guardado: ['', 'Guardado, sin enviar'], enviado: ['ok', 'Enviado'] };
const pctFmt = (n) => `${Number(n).toLocaleString('es-DO', { maximumFractionDigits: 2 })} %`;
/** Registrar el Close Up de un médico: medicamentos de FERSUAZ por categoría con su % de prescripción. */
async function registrarCloseUp(x, r) {
  const etq = (c) => (c.etiqueta && c.etiqueta !== c.id ? `${c.id}, ${c.etiqueta}` : c.id);
  const filasEl = h('div', { class: 'cu-filas' });
  const agregar = (it = {}) => {
    const cat = h('select', { 'aria-label': 'Categoría' }, h('option', { value: '' }, 'Categoría'), ...r.categorias.map((c) => h('option', { value: c.id, selected: c.id === it.categoria }, etq(c))));
    const med = h('select', { 'aria-label': 'Medicamento' }, h('option', { value: '' }, 'Medicamento'), ...r.medicamentos.map((m) => h('option', { value: m.id, selected: m.id === it.medicamentoId }, m.nombre)));
    const pct = h('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Porcentaje de prescripción', placeholder: '0', value: it.pct ?? '' });
    const fila = h('div', { class: 'cu-fila' }, cat, med, h('span', { class: 'cu-pct' }, pct, h('span', { 'aria-hidden': 'true' }, '%')), h('button', { type: 'button', class: 'btn-enlace', 'aria-label': 'Quitar este medicamento', onclick: () => { fila.remove(); vacio(); } }, 'Quitar'));
    fila._valor = () => ({ categoria: cat.value, medicamentoId: med.value, pct: pct.value.trim() });
    filasEl.append(fila); vacio();
  };
  const nadaTxt = h('p', { class: 'hint cu-nada' }, 'Sin medicamentos: el médico recibirá el mensaje amable de que todavía no se muestra apoyo en Close Up este mes.');
  const vacio = () => { nadaTxt.hidden = filasEl.children.length > 0; };
  const base = r.reporte?.items?.length ? r.reporte.items : x.delPrograma.map((d) => ({ ...d, pct: '' }));
  const nota = h('textarea', { id: 'cu-nota', rows: 2, maxlength: 600, placeholder: 'Un agradecimiento o mensaje del departamento comercial' }, r.reporte?.nota ?? '');
  const err = h('div', { role: 'alert' });
  const cuerpo = [h('p', { class: 'hint' }, `${x.saludo}. ${[x.especialidad, x.municipio].filter((v) => v && v !== 'Por confirmar').join(', ')}. ${x.anual ? 'Aporte anual.' : 'Programa de aportes.'} Escribe lo que muestra Close Up de ${nombreMesRep(r.mes)}.`),
    h('div', { class: 'cu-cab', 'aria-hidden': 'true' }, h('span', {}, 'Categoría'), h('span', {}, 'Medicamento'), h('span', {}, '% de prescripción'), h('span', {})),
    filasEl, nadaTxt, h('div', { class: 'acciones', style: 'margin:.25rem 0' }, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => agregar() }, 'Agregar medicamento')),
    h('div', { class: 'field' }, h('label', { for: 'cu-nota' }, 'Mensaje para el médico', h('span', { class: 'hint' }, ' (opcional)')), nota),
    !x.conCuenta ? h('div', { class: 'aviso', role: 'note' }, 'Este médico todavía no tiene cuenta en FERSUAZ.NET: se guarda y se le podrá enviar cuando la cree.') : null, err,
    h('div', { class: 'acciones' }, x.conCuenta ? h('button', { class: 'btn', type: 'submit', value: 'enviar' }, 'Guardar y enviar al médico') : null, h('button', { class: x.conCuenta ? 'btn-sec' : 'btn', type: 'submit', value: 'guardar' }, 'Solo guardar'))];
  base.forEach((it) => agregar(it));
  const dlg = dialogoPR(`Close Up de ${x.nombre}`, cuerpo, { ok: null, cancelar: 'Cancelar', ancho: true });
  dlg.d.querySelector('form').addEventListener('submit', async (e) => {
    const v = e.submitter?.value; if (v !== 'enviar' && v !== 'guardar') return;
    e.preventDefault(); err.replaceChildren();
    const items = [...filasEl.children].map((f) => f._valor()).filter((i) => i.categoria || i.medicamentoId || i.pct);
    const bs = dlg.d.querySelectorAll('button[type=submit]'); bs.forEach((b) => { b.disabled = true; });
    try {
      const out = await api('POST', '/api/closeup', { medicoId: x.medicoId, mes: r.mes, items, nota: nota.value, enviar: v === 'enviar' });
      dlg.d.close(); router();
    } catch (ex) { err.replaceChildren(h('div', { class: 'aviso error' }, ex.fields ? Object.values(ex.fields).join(' ') : ex.message)); } finally { bs.forEach((b) => { b.disabled = false; }); }
  });
  await dlg.espera;
}
V.closeUp = async () => {
  const mes = param('mes') || hoy().slice(0, 7);
  const r = await api('GET', `/api/closeup?mes=${mes}`);
  const ver = ['sin_cargar', 'guardado', 'enviado'].includes(param('estado')) ? param('estado') : 'todos';
  const seg = segmentos('Estado del Close Up', [['todos', `Todos (${r.conteos.total})`], ['sin_cargar', `Sin registrar (${r.conteos.sin_cargar})`], ['guardado', `Sin enviar (${r.conteos.guardado})`], ['enviado', `Enviados (${r.conteos.enviado})`]], ver, (e) => irA('closeUp', { mes, ...(e === 'todos' ? {} : { estado: e }) }));
  const xs = ver === 'todos' ? r.items : r.items.filter((x) => x.estado === ver);
  const resumen = (x) => (!x.reporte ? '' : x.reporte.items.filter((i) => Number(i.pct) > 0).length ? x.reporte.items.filter((i) => Number(i.pct) > 0).map((i) => `${i.categoria}: ${i.medicamento} ${pctFmt(i.pct)}`).join('; ') : 'Sin apoyo este mes');
  const enviar = async (x) => { try { await api('POST', `/api/closeup/${x.reporte.id}/enviar`); router(); } catch (e) { aviso(e.message, 'error'); } };
  const cols = [
    { t: 'Médico', v: (x) => [x.saludo, h('small', { style: 'display:block;color:var(--texto-2)' }, [x.especialidad, x.municipio].filter((v) => v && v !== 'Por confirmar').join(', '))], filtro: false },
    { t: 'Programa', filtro: true, v: (x) => (x.anual ? 'Aporte anual' : x.tipos.map((t) => APORTE_NOMBRE[t] ?? t).join(', ') || '—') },
    { t: 'Close Up del mes', v: (x) => resumen(x) || h('span', { class: 'hint' }, 'Sin registrar') },
    { t: 'Estado', v: (x) => [h('span', { class: `chip ${CU_CHIP[x.estado][0]}` }, CU_CHIP[x.estado][1]), !x.conCuenta ? h('small', { style: 'display:block;color:var(--texto-2);margin-top:.2rem' }, 'Sin cuenta') : null], filtro: false },
    { t: '', v: (x) => (r.puedeEditar ? h('div', { class: 'acciones', style: 'margin:0;flex-wrap:nowrap' }, h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: () => registrarCloseUp(x, r) }, x.reporte ? 'Cambiar' : 'Registrar'), x.estado === 'guardado' && x.conCuenta ? h('button', { class: 'btn btn-peq', type: 'button', onclick: () => enviar(x) }, 'Enviar') : null) : null) },
  ];
  const sinCats = !r.categorias.length;
  return vista('Close Up', `Close Up se actualiza el 18 de cada mes. Registra el porcentaje de prescripción de cada médico por categoría (C1 a C7) y envíale su reporte: le llega con su saludo, Dr. o Dra., a la campana y al correo.`,
    filtroMes(mes, 'closeUp'),
    sinCats ? h('div', { class: 'aviso', role: 'note' }, 'Primero configura las categorías del aporte anual (C1 a C7) en Aportes a médicos.') : null,
    h('dl', { class: 'rejilla kpis' }, kpi('Médicos', fmtN.format(r.conteos.total), 'Del programa de aportes'), kpi('Sin registrar', fmtN.format(r.conteos.sin_cargar), 'Este mes'), kpi('Sin enviar', fmtN.format(r.conteos.guardado), 'Guardados'), kpi('Enviados', fmtN.format(r.conteos.enviado), 'Con su reporte', { destacada: true })),
    h('div', { class: 'rc-seg' }, seg),
    xs.length ? tabla(cols, xs, ['', ''], { porPagina: 20, buscar: 'Buscar médico…' }) : h('div', { class: 'tarjeta vacio' }, h('strong', {}, r.items.length ? 'Ningún médico en este grupo' : 'Todavía no hay médicos en el programa de aportes'), r.items.length ? 'Elige otra opción.' : 'Aparecen aquí cuando participan en un aporte.'));
};
/** El médico ve sus reportes de Close Up. */
V.miCloseUp = async () => {
  const r = await api('GET', '/api/medico/closeup');
  const etq = new Map(r.categorias.map((c) => [c.id, c.etiqueta && c.etiqueta !== c.id ? `${c.id}, ${c.etiqueta}` : c.id]));
  const tarjeta = (x) => {
    const con = x.items.filter((i) => Number(i.pct) > 0);
    const porCat = new Map(); for (const i of con) { if (!porCat.has(i.categoria)) porCat.set(i.categoria, []); porCat.get(i.categoria).push(i); }
    return h('article', { class: 'tarjeta cu-rep' }, h('h2', {}, nombreMesRep(x.mes)),
      con.length ? h('div', { class: 'cu-cats' }, [...porCat].sort(([a], [b]) => a.localeCompare(b, 'es', { numeric: true })).map(([c, is]) => h('section', {}, h('h3', {}, etq.get(c) ?? c), h('ul', {}, is.sort((a, b) => b.pct - a.pct).map((i) => h('li', {}, h('span', {}, i.medicamento), h('strong', {}, pctFmt(i.pct))))))))
        : h('p', {}, 'Todavía no se muestra apoyo a nuestros medicamentos en Close Up este mes. Seguimos confiando en usted.'),
      x.nota ? h('p', { class: 'hint' }, x.nota) : null);
  };
  return vista('Mi Close Up', `${r.saludo ? `${r.saludo}, así` : 'Así'} se ven sus prescripciones de los medicamentos de FERSUAZ en Close Up, que se actualiza el 18 de cada mes.`,
    r.items.length ? h('div', { class: 'cu-lista' }, r.items.map(tarjeta)) : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no tiene reportes de Close Up'), 'Cuando el departamento comercial registre su Close Up del mes, aparecerá aquí y le llegará por correo.'));
};

// ---------------------------------------------------------------- calendario corporativo 2026-2027
// La gestión edita y mueve cada fecha por el flujo de aprobación; el equipo consulta y descarga los diseños listos.
// Las categorías se distinguen por su nombre (siempre escrito) y por un punto en tonos de la marca.
const CAL_TONO = { patria: '#003463', religiosa: '#246C8E', salud: '#3085AC', profesional: '#52677A', familiar: '#0F2A44', comercial: '#7EA6C2', ambiente: '#9DBBD1', ciencia: '#1E5A85', institucional: '#C0462C' };
const CAL_ESTADO_CHIP = { pendiente: 'pendiente', planificacion: 'pendiente', diseno: 'pendiente', revision: 'pendiente', aprobacion_medica: 'pendiente', aprobado: 'ok', programado: 'ok', publicado: 'ok', cancelado: 'rechazada' };
const CAL_IMPACTO = { alto: 'Alto', medio: 'Medio', complementario: 'Complementario' };
const DIAS_CORTOS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const calCat = (r, ev) => h('span', { class: 'cal-cat' }, h('span', { class: 'cal-punto', style: `--c:${CAL_TONO[ev.categoria] ?? '#52677A'}`, 'aria-hidden': 'true' }), r.categorias[ev.categoria] ?? ev.categoria);
const calFalta = (hoyIso, f) => { const d = Math.round((Date.parse(`${f}T12:00:00Z`) - Date.parse(`${hoyIso}T12:00:00Z`)) / 864e5); return d === 0 ? 'Hoy' : d === 1 ? 'Mañana' : d > 1 ? `En ${d} días` : d === -1 ? 'Ayer' : `Hace ${-d} días`; };

V.calendario = async () => {
  const r = await api('GET', '/api/calendario');
  const hoyIso = r.hoy;
  const ver = ['proximas', 'mes', 'lista'].includes(param('ver')) ? param('ver') : 'proximas';
  const mesDefecto = hoyIso >= '2026-12-01' && hoyIso <= '2027-11-30' ? hoyIso.slice(0, 7) : '2026-12';
  const mes = /^\d{4}-\d{2}$/.test(param('mes') ?? '') ? param('mes') : mesDefecto;
  const items = r.items; const activos = items.filter((e) => e.estado !== 'cancelado');
  const enMes = (m) => activos.filter((e) => e.fechaCelebra.startsWith(m));
  const prox = activos.filter((e) => e.fechaCelebra >= hoyIso && e.fechaCelebra <= new Date(Date.parse(`${hoyIso}T12:00:00Z`) + 30 * 864e5).toISOString().slice(0, 10));
  const abrirEv = (e) => detalleCalendario(e.id, r);
  const seg = segmentos('Vista del calendario', [['proximas', 'Próximas'], ['mes', 'Mes'], ['lista', 'Lista']], ver, (v) => irA('calendario', { ver: v, mes }));

  const kpis = h('dl', { class: 'rejilla kpis' },
    kpi('Fechas del período', fmtN.format(activos.length), 'Dic 2026 a nov 2027'),
    kpi('Este mes', fmtN.format(enMes(hoyIso.slice(0, 7)).length), `${fmtN.format(enMes(hoyIso.slice(0, 7)).filter((e) => e.feriado).length)} feriado(s)`),
    kpi('Próximos 30 días', fmtN.format(prox.length), `${fmtN.format(prox.filter((e) => e.impacto === 'alto').length)} de alto impacto`, { destacada: true }),
    kpi(r.edita ? 'Diseños listos' : 'Diseños para descargar', fmtN.format(activos.filter((e) => e.historia).length), r.edita ? `${fmtN.format(activos.filter((e) => !e.historia).length)} sin diseño` : 'Aprobados por la gestión'),
    r.edita ? kpi('Por aprobar', fmtN.format(activos.filter((e) => ['revision', 'aprobacion_medica'].includes(e.estado)).length), 'En revisión o aprobación médica') : null,
    r.edita ? kpi('Publicadas', fmtN.format(activos.filter((e) => e.estado === 'publicado').length), 'Marcadas por la gestión') : null);
  const lote = r.edita ? activos.filter((e) => e.aprobableEnLote) : [];
  const aprobarLote = async () => {
    const ok = await confirmar(`Aprobar ${fmtN.format(lote.length)} diseño(s)`, 'Pasan a "Aprobado" las fechas que ya tienen su historia lista y no llevan producto. El equipo podrá verlas y descargarlas. Queda en el historial de cada fecha quién las aprobó. Las que llevan producto siguen necesitando la aprobación médica.', { okTexto: 'Aprobar diseños' });
    if (!ok) return;
    try { const x = await api('POST', '/api/calendario/aprobar-lote', { ids: lote.map((e) => e.id) }); aviso(`${fmtN.format(x.aprobados)} diseño(s) aprobados.`, 'ok'); router(); } catch (err) { aviso(err.message, 'error'); }
  };

  const tarjeta = (e) => h('button', { type: 'button', class: `cal-tarj imp-${e.impacto}`, onclick: () => abrirEv(e) },
    e.historia ? h('img', { src: e.historia, alt: '', loading: 'lazy', class: 'cal-miniatura' }) : h('span', { class: 'cal-miniatura cal-sin', 'aria-hidden': 'true' }, e.historiaEnRevision ? 'Diseño en revisión' : 'Sin diseño'),
    h('span', { class: 'cal-tarj-txt' },
      h('span', { class: 'cal-cuando' }, `${calFalta(hoyIso, e.fechaCelebra)} · ${fecha(e.fechaCelebra)}`),
      h('strong', {}, e.titulo), calCat(r, e),
      h('span', { class: 'cal-chips' }, r.edita ? h('span', { class: `chip ${CAL_ESTADO_CHIP[e.estado]}` }, r.estados[e.estado]) : null, e.impacto === 'alto' ? h('span', { class: 'chip ok' }, 'Alto impacto') : null, e.feriado ? h('span', { class: 'chip' }, 'Feriado') : null, e.interno ? h('span', { class: 'chip' }, 'Uso interno') : null)));

  let cuerpo;
  if (ver === 'proximas') {
    cuerpo = prox.length ? h('div', { class: 'cal-grid' }, prox.map(tarjeta))
      : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'No hay fechas en los próximos 30 días'), 'Mira el mes o la lista completa.');
  } else if (ver === 'mes') {
    const [a, m] = mes.split('-').map(Number);
    const primero = new Date(Date.UTC(a, m - 1, 1)); const dias = new Date(Date.UTC(a, m, 0)).getUTCDate();
    const blanco = (primero.getUTCDay() + 6) % 7; // lunes primero
    const mov = (n) => { const d = new Date(Date.UTC(a, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
    const celdas = [...Array(blanco).fill(null), ...Array.from({ length: dias }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`)];
    cuerpo = h('section', { class: 'tarjeta cal-mes', 'aria-label': `Calendario de ${MESES_LARGOS[m - 1]} de ${a}` },
      h('header', { class: 'cal-mes-cab' },
        h('button', { type: 'button', class: 'btn-sec btn-peq', disabled: mov(-1) < '2026-12', onclick: () => irA('calendario', { ver, mes: mov(-1) }) }, '‹ Anterior'),
        h('h2', {}, `${MESES_LARGOS[m - 1][0].toUpperCase()}${MESES_LARGOS[m - 1].slice(1)} ${a}`),
        h('button', { type: 'button', class: 'btn-sec btn-peq', disabled: mov(1) > '2027-11', onclick: () => irA('calendario', { ver, mes: mov(1) }) }, 'Siguiente ›')),
      h('ol', { class: 'cal-dias' }, DIAS_CORTOS.map((d) => h('li', { class: 'cal-dia-nom', 'aria-hidden': 'true' }, d)),
        celdas.map((f) => {
          if (!f) return h('li', { class: 'cal-celda vacia', 'aria-hidden': 'true' });
          const evs = enMes(mes).filter((e) => e.fechaCelebra === f);
          return h('li', { class: `cal-celda${f === hoyIso ? ' hoy' : ''}${evs.some((e) => e.feriado) ? ' feriado' : ''}` },
            h('span', { class: 'cal-num' }, String(Number(f.slice(8)))),
            evs.map((e) => h('button', { type: 'button', class: 'cal-ev', style: `--c:${CAL_TONO[e.categoria] ?? '#52677A'}`, onclick: () => abrirEv(e), title: e.titulo }, e.titulo)));
        })),
      h('p', { class: 'hint' }, `${fmtN.format(enMes(mes).length)} fecha(s) este mes. Toca una para ver su ficha${r.edita ? ', editarla o moverla por el flujo' : ' y descargar su diseño'}.`));
  } else {
    const cols = [
      { t: 'Fecha', v: (e) => [fecha(e.fechaCelebra), e.fechaEfectiva && e.fechaEfectiva !== e.fecha ? h('small', { style: 'display:block;color:var(--texto-2)' }, `Histórica: ${fecha(e.fecha)}`) : null], f: (e) => e.fechaCelebra, filtro: false },
      { t: 'Evento', v: (e) => h('button', { type: 'button', class: 'btn-enlace', onclick: () => abrirEv(e) }, e.titulo), f: (e) => e.titulo, filtro: false },
      { t: 'Categoría', v: (e) => calCat(r, e), f: (e) => r.categorias[e.categoria] ?? e.categoria, filtro: true },
      { t: 'Impacto', v: (e) => `${CAL_IMPACTO[e.impacto]} (${e.total})`, f: (e) => CAL_IMPACTO[e.impacto], filtro: true },
      { t: 'Estado', v: (e) => h('span', { class: `chip ${CAL_ESTADO_CHIP[e.estado]}` }, r.estados[e.estado]), f: (e) => r.estados[e.estado], filtro: true },
      { t: 'Diseño', v: (e) => (e.historia ? 'Listo' : e.historiaEnRevision ? 'En revisión' : 'Pendiente'), filtro: true },
    ].filter((c) => r.edita || c.t !== 'Estado');
    cuerpo = tabla(cols, items, ['Sin fechas', ''], { porPagina: 25, buscar: 'Buscar fecha o evento…', exportar: { nombre: 'calendario-corporativo-fersuaz', titulo: 'Calendario corporativo FERSUAZ 2026-2027' } });
  }
  return vista('Calendario corporativo', `Fechas de diciembre 2026 a noviembre 2027 con su mensaje, su texto para redes y su historia para Instagram. ${r.edita ? 'Muévelas por el flujo (diseño, revisión, aprobación médica cuando hay producto, aprobado). Nada se publica solo.' : 'Toca una fecha para ver su mensaje y descargar el diseño.'}`,
    kpis, lote.length ? h('div', { class: 'aviso cal-lote', role: 'note' }, h('span', {}, `${fmtN.format(lote.length)} fecha(s) tienen su historia lista y esperan aprobación. Mientras no se aprueben, el equipo no las ve.`), h('button', { type: 'button', class: 'btn btn-peq', onclick: aprobarLote }, 'Aprobar diseños listos')) : null,
    h('div', { class: 'rc-seg' }, seg), cuerpo,
    h('p', { class: 'hint' }, 'Efemérides y feriados por confirmar con fuentes oficiales (Ministerio de Trabajo, OMS, OPS, ONU): cada ficha dice si ya se verificó.'));
};

async function detalleCalendario(id, r) {
  let e;
  try { e = await api('GET', `/api/calendario/${id}`); } catch (err) { aviso(err.message, 'error'); return; }
  const c = e.contenido ?? {};
  const copiar = (t) => navigator.clipboard?.writeText(t).then(() => aviso('Copiado.', 'ok')).catch(() => aviso('No se pudo copiar; selecciónalo a mano.', 'error'));
  const fila = (k, v) => (v ? h('div', {}, h('dt', {}, k), h('dd', {}, v)) : null);
  const texto = [c.copy, (c.hashtags ?? []).join(' ')].filter(Boolean).join('\n\n');
  const ficha = h('div', { class: 'cal-det' },
    h('div', { class: 'cal-det-img' }, e.historia ? [h('img', { src: e.historia, alt: `Historia de Instagram: ${e.titulo}` }), h('a', { class: 'btn btn-peq', href: e.historia, download: `Historia_${e.codigo}.jpg` }, 'Descargar historia')]
      : h('div', { class: 'cal-sin grande' }, e.familia ? 'Usa una foto real y autorizada. Nunca un rostro hecho por IA.' : e.historiaEnRevision ? 'El diseño está en revisión. Cuando la gestión lo apruebe, podrás descargarlo aquí.' : 'Diseño pendiente')),
    h('div', { class: 'cal-det-txt' },
      h('p', { class: 'cal-cuando' }, `${calFalta(r.hoy, e.fechaCelebra)} · ${fecha(e.fechaCelebra)}${e.fechaEfectiva && e.fechaEfectiva !== e.fecha ? ` (fecha histórica: ${fecha(e.fecha)})` : ''}`),
      h('div', { class: 'cal-chips' }, calCat(r, e), r.edita ? h('span', { class: `chip ${CAL_ESTADO_CHIP[e.estado]}` }, r.estados[e.estado]) : null, h('span', { class: 'chip' }, `Impacto ${CAL_IMPACTO[e.impacto].toLowerCase()} (${e.total})`), e.interno ? h('span', { class: 'chip' }, 'Uso interno') : null),
      c.mensaje ? h('blockquote', { class: 'cal-msg' }, c.mensaje) : null,
      texto ? h('div', { class: 'cal-copy' }, h('strong', {}, 'Texto para redes y WhatsApp'), h('p', {}, c.copy), c.hashtags?.length ? h('p', { class: 'hint' }, c.hashtags.join(' ')) : null, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => copiar(texto) }, 'Copiar texto')) : null,
      h('dl', { class: 'cal-dl' }, fila('Descripción', e.descripcion), fila('Público', c.publico), fila('Objetivo', c.objetivo), fila('Llamado a la acción', c.cta), fila('Recurrencia', e.recurrencia),
        fila('Producto', e.producto ? `${e.producto}. Requiere revisión médica y regulatoria; no fomentar la automedicación.` : null), fila('Verificación', e.verificado ? `Verificada${e.verificacion ? `: ${e.verificacion}` : ''}` : (e.verificacion && !/^pendiente/i.test(e.verificacion) ? `Pendiente de verificar: ${e.verificacion}` : 'Pendiente de verificar con fuente oficial')),
        r.edita ? fila('Concepto visual', c.concepto) : null)));
  const cuerpo = [ficha];
  if (r.edita) {
    const sig = e.siguientes ?? [];
    const mover = async (estado) => {
      let nota = null;
      if (estado === 'cancelado') { const x = await confirmar('Cancelar esta fecha', `${e.titulo}: no se borra; queda cancelada con el motivo.`, { okTexto: 'Cancelar la fecha', pedirMotivo: true, etiquetaMotivo: 'Motivo' }); if (!x) return; nota = typeof x === 'string' ? x : x?.motivo; }
      try { await api('POST', `/api/calendario/${e.id}/estado`, { estado, nota }); d.close(); router(); } catch (err) { aviso(err.message, 'error'); }
    };
    const fEf = h('input', { type: 'date', value: e.fechaEfectiva ?? '', 'aria-label': 'Fecha efectiva' });
    const fPub = h('input', { type: 'date', value: e.publicacion ?? '', 'aria-label': 'Fecha de publicación' });
    const fMsg = h('textarea', { rows: 2, 'aria-label': 'Mensaje' }, c.mensaje ?? '');
    const fCopy = h('textarea', { rows: 3, 'aria-label': 'Texto para redes' }, c.copy ?? '');
    const fHash = h('input', { type: 'text', value: (c.hashtags ?? []).join(' '), 'aria-label': 'Hashtags' });
    const fVer = h('input', { type: 'checkbox', checked: Boolean(e.verificado) });
    const fVerTxt = h('input', { type: 'text', value: e.verificacion ?? '', placeholder: 'Fuente oficial y fecha de consulta', 'aria-label': 'Fuente de la verificación' });
    const guardar = async () => {
      try { await api('POST', `/api/calendario/${e.id}`, { fechaEfectiva: fEf.value, publicacion: fPub.value, verificado: fVer.checked, verificacion: fVerTxt.value, contenido: { mensaje: fMsg.value, copy: fCopy.value, hashtags: fHash.value } }); aviso('Cambios guardados.', 'ok'); d.close(); router(); }
      catch (err) { aviso(err.message, 'error'); }
    };
    const fCom = h('textarea', { rows: 2, placeholder: 'Escribe un comentario para el equipo', 'aria-label': 'Comentario' });
    cuerpo.push(
      h('section', { class: 'cal-flujo' }, h('h3', {}, 'Flujo de aprobación'),
        sig.length ? h('div', { class: 'acciones' }, sig.map((s) => h('button', { type: 'button', class: s === 'cancelado' ? 'btn-sec btn-peq peligro' : 'btn btn-peq', onclick: () => mover(s) }, s === 'cancelado' ? 'Cancelar' : `Pasar a ${r.estados[s].toLowerCase()}`))) : h('p', { class: 'hint' }, 'Esta fecha ya no cambia de estado.'),
        e.producto ? h('p', { class: 'hint' }, 'Tiene producto: antes de aprobarse pasa por aprobación médica.') : null),
      h('details', { class: 'cal-editar' }, h('summary', {}, 'Editar ficha y contenido'),
        h('div', { class: 'form-fila' }, h('label', {}, h('span', {}, 'Fecha efectiva (si el feriado se trasladó)'), fEf), h('label', {}, h('span', {}, 'Fecha de publicación'), fPub)),
        h('label', {}, h('span', {}, 'Mensaje'), fMsg), h('label', {}, h('span', {}, 'Texto para redes y WhatsApp'), fCopy), h('label', {}, h('span', {}, 'Hashtags'), fHash),
        h('label', { class: 'check' }, fVer, h('span', {}, 'Verificada con fuente oficial')), h('label', {}, h('span', {}, 'Fuente'), fVerTxt),
        h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'btn btn-peq', onclick: guardar }, 'Guardar cambios'))),
      h('section', { class: 'cal-com' }, h('h3', {}, 'Comentarios'),
        (e.comentarios ?? []).length ? h('ul', {}, e.comentarios.map((x) => h('li', {}, h('strong', {}, x.nombre ?? 'Equipo'), ` · ${fecha(x.at)}: `, x.texto))) : h('p', { class: 'hint' }, 'Sin comentarios.'),
        fCom, h('div', { class: 'acciones' }, h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: async () => { try { await api('POST', `/api/calendario/${e.id}/comentarios`, { texto: fCom.value }); d.close(); detalleCalendario(e.id, r); } catch (err) { aviso(err.message, 'error'); } } }, 'Comentar'))));
  }
  const { d } = dialogoPR(e.titulo, h('div', {}, ...cuerpo), { ok: 'Cerrar', cancelar: null, ancho: true });
}

// ---------------------------------------------------------------- servicio al cliente (tickets)
const SOP_GESTION = () => ['administrador', 'gerencia', 'supervisor'].includes(yo?.role);
const SOP_CHIP = { abierto: 'pendiente', en_proceso: 'pendiente', resuelto: 'ok', cerrado: 'anulado' };
const sopFecha = (x) => (x ? new Date(x).toLocaleString('es-DO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Santo_Domingo' }) : '');
/** La conversación de un ticket: lo de FERSUAZ a un lado, lo de la persona al otro. */
function sopConversacion(t) {
  return h('ol', { class: 'sop-chat', 'aria-label': `Conversación del ticket ${t.numero}` }, t.mensajes.map((m) => h('li', { class: `sop-msj ${m.deGestion ? 'gestion' : 'persona'}${m.mio ? ' mio' : ''}` },
    h('p', { class: 'sop-autor' }, h('strong', {}, m.mio ? 'Tú' : m.deGestion ? `${m.autor}, servicio al cliente` : m.autor), h('span', {}, sopFecha(m.fecha))),
    h('p', { class: 'sop-texto' }, m.texto),
    m.adjunto ? h('button', { class: 'btn-enlace', type: 'button', onclick: () => verAdjunto(m.adjunto.clave, [{ clave: m.adjunto.clave, nombre: m.adjunto.nombre, detalle: `Ticket ${t.numero}` }]) }, `Ver ${m.adjunto.tipo === 'application/pdf' ? 'archivo' : 'captura'}: ${m.adjunto.nombre}`) : null)));
}
/** Caja para escribir: mensaje, captura opcional (solo quien abrió el ticket) y, para la gestión, el estado. */
function sopFormRespuesta(t, { gestion, alListo }) {
  const uid = Math.random().toString(36).slice(2, 7);
  const txt = h('textarea', { id: `sop-r-${uid}`, name: 'texto', rows: 3, maxlength: 2000, required: true, 'aria-describedby': `sop-r-${uid}-e` });
  const arch = gestion ? null : h('input', { id: `sop-a-${uid}`, type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf' });
  const est = gestion ? h('select', { id: `sop-e-${uid}` }, h('option', { value: '' }, t.estado === 'abierto' ? 'Dejar en proceso' : 'Dejar como está'), h('option', { value: 'resuelto' }, 'Marcar como resuelto')) : null;
  const b = h('button', { class: 'btn', type: 'submit' }, 'Enviar respuesta');
  const err = h('p', { class: 'error', id: `sop-r-${uid}-e`, role: 'alert' });
  const f = h('form', { class: 'sop-responder', novalidate: true },
    h('div', { class: 'field' }, h('label', { for: txt.id }, gestion ? 'Respuesta para la persona' : 'Escribe tu respuesta'), txt, err),
    h('div', { class: 'sop-fila' }, arch ? h('div', { class: 'field' }, h('label', { for: arch.id }, 'Captura o archivo', h('span', { class: 'hint' }, ' (opcional, hasta 5 MB)')), arch) : null,
      est ? h('div', { class: 'field' }, h('label', { for: est.id }, 'Estado'), est) : null, h('div', { class: 'acciones' }, b)));
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); err.textContent = '';
    if (txt.value.trim().length < 3) { err.textContent = 'Escribe tu mensaje.'; txt.focus(); return; }
    b.disabled = true; b.textContent = 'Enviando…';
    try {
      const file = arch?.files?.[0];
      const adjunto = file ? { tipo: file.type, nombre: file.name, base64: await archivoB64(file) } : undefined;
      const r = await api('POST', `/api/soporte/${t.id}/responder`, { texto: txt.value, adjunto, ...(est?.value ? { estado: est.value } : {}) });
      alListo(r.item);
    } catch (x) { err.textContent = x.fields ? Object.values(x.fields).join(' ') : x.message; } finally { b.disabled = false; b.textContent = 'Enviar respuesta'; }
  });
  return f;
}
/** Formulario de ticket nuevo. */
function sopFormNuevo(categorias, alListo, alCancelar) {
  const cat = h('select', { id: 'sop-cat', name: 'categoria', required: true }, h('option', { value: '' }, 'Elige una opción'), ...categorias.map((c) => h('option', { value: c.value }, c.label)));
  const asu = h('input', { id: 'sop-asunto', name: 'asunto', maxlength: 120, required: true, autocomplete: 'off', placeholder: 'Ej. No me aparece un voucher aprobado' });
  const txt = h('textarea', { id: 'sop-texto', name: 'texto', rows: 5, maxlength: 2000, required: true, placeholder: 'Cuéntanos qué pasó, qué esperabas y desde cuándo.' });
  const arch = h('input', { id: 'sop-arch', type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf' });
  const b = h('button', { class: 'btn', type: 'submit' }, 'Enviar ticket');
  const err = h('div', { role: 'alert' });
  const fe = (n) => h('p', { class: 'error', dataset: { for: n } });
  const f = h('form', { class: 'sop-nuevo', novalidate: true },
    h('div', { class: 'field' }, h('label', { for: 'sop-cat' }, '¿De qué se trata?'), cat, fe('categoria')),
    h('div', { class: 'field' }, h('label', { for: 'sop-asunto' }, 'Asunto'), asu, fe('asunto')),
    h('div', { class: 'field' }, h('label', { for: 'sop-texto' }, 'Detalle'), txt, fe('texto')),
    h('div', { class: 'field' }, h('label', { for: 'sop-arch' }, 'Captura de pantalla o archivo', h('span', { class: 'hint' }, ' (opcional, hasta 5 MB)')), arch, fe('adjunto')),
    err, h('div', { class: 'acciones' }, b, h('button', { class: 'btn-sec', type: 'button', onclick: alCancelar }, 'Cancelar')));
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); err.replaceChildren(); f.querySelectorAll('.error').forEach((x) => { x.textContent = ''; });
    b.disabled = true; b.textContent = 'Enviando…';
    try {
      const file = arch.files[0];
      const adjunto = file ? { tipo: file.type, nombre: file.name, base64: await archivoB64(file) } : undefined;
      const r = await api('POST', '/api/soporte', { categoria: cat.value, asunto: asu.value, texto: txt.value, adjunto });
      alListo(r.item);
    } catch (x) {
      if (x.fields) { for (const [k, v] of Object.entries(x.fields)) { const el = f.querySelector(`.error[data-for="${k}"]`); if (el) el.textContent = v; } f.querySelector('[aria-invalid], select:invalid, .error:not(:empty)')?.previousElementSibling?.focus?.(); }
      err.replaceChildren(h('div', { class: 'aviso error' }, x.fields ? 'Revisa los campos marcados.' : x.message));
    } finally { b.disabled = false; b.textContent = 'Enviar ticket'; }
  });
  setTimeout(() => cat.focus(), 30);
  return f;
}

/** Botón flotante: la persona abre tickets y conversa; la gestión va a la pantalla Servicio al cliente. */
let sopAbrir = null;
function iniciarSoporte() {
  const cuenta = h('span', { class: 'soporte-cuenta', hidden: true });
  const etq = h('span', { class: 'soporte-etq' }, 'Ayuda');
  const btn = h('button', { type: 'button', class: 'soporte-flotante', 'aria-label': 'Servicio al cliente', 'aria-haspopup': SOP_GESTION() ? null : 'dialog' }, icono('soporte'), etq, cuenta);
  document.body.append(btn);
  const pintarCuenta = (n) => { cuenta.hidden = !n; cuenta.textContent = n > 9 ? '9+' : String(n || ''); btn.setAttribute('aria-label', n ? `Servicio al cliente: ${n} ${SOP_GESTION() ? 'ticket(s) por responder' : 'respuesta(s) nueva(s)'}` : 'Servicio al cliente'); };
  const refrescar = async () => { try { const r = await api('GET', '/api/soporte?estado=pendientes'); pintarCuenta(r.conteos.sinLeer); return r; } catch { return null; } };
  refrescar(); setInterval(refrescar, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refrescar(); });
  if (SOP_GESTION()) { btn.addEventListener('click', () => { location.hash = '#soporte'; }); return; }

  const titulo = h('h2', { id: 'sop-titulo' }, 'Servicio al cliente');
  const cuerpo = h('div', { class: 'sop-cuerpo' });
  const volver = h('button', { type: 'button', class: 'btn-enlace sop-volver', hidden: true }, 'Volver a mis tickets');
  const dlg = h('dialog', { class: 'soporte-hoja', 'aria-labelledby': 'sop-titulo' },
    h('header', { class: 'sop-cab' }, h('div', {}, titulo, volver), h('button', { type: 'button', class: 'btn-sec btn-peq', onclick: () => dlg.close() }, 'Cerrar')), cuerpo);
  document.body.append(dlg);
  dlg.addEventListener('close', () => { btn.focus(); refrescar(); });
  let datos = null;
  const lista = async () => {
    titulo.textContent = 'Servicio al cliente'; volver.hidden = true;
    cuerpo.replaceChildren(h('p', { class: 'cargando' }, 'Cargando tus tickets…'));
    try { datos = await api('GET', '/api/soporte'); } catch (e) { cuerpo.replaceChildren(h('div', { class: 'aviso error' }, e.message), h('button', { class: 'btn-sec', type: 'button', onclick: lista }, 'Intentar de nuevo')); return; }
    pintarCuenta(datos.conteos.sinLeer);
    const nuevo = h('button', { class: 'btn', type: 'button', onclick: () => formNuevo() }, 'Abrir un ticket');
    cuerpo.replaceChildren(
      h('p', { class: 'hint' }, '¿Algo no funciona o tienes una duda? Escríbenos y te respondemos aquí mismo. Te avisamos en la campana cuando haya respuesta.'),
      h('div', { class: 'acciones' }, nuevo),
      datos.items.length ? h('ul', { class: 'sop-lista' }, datos.items.map((t) => h('li', {}, h('button', { type: 'button', class: `sop-item${t.respuestaNueva ? ' nuevo' : ''}`, onclick: () => detalle(t.id) },
        h('span', { class: 'sop-item-cab' }, h('strong', {}, `${t.numero}. ${t.asunto}`), h('span', { class: `chip ${SOP_CHIP[t.estado]}` }, t.respuestaNueva ? 'Respuesta nueva' : t.estadoNombre)),
        h('span', { class: 'hint' }, `${t.categoriaNombre}. Último mensaje: ${sopFecha(t.ultimoMensajeAt)}`)))))
        : h('div', { class: 'tarjeta vacio' }, h('strong', {}, 'Todavía no tienes tickets'), 'Cuando abras uno, aquí verás las respuestas.'));
  };
  const formNuevo = () => { titulo.textContent = 'Ticket nuevo'; volver.hidden = false; cuerpo.replaceChildren(sopFormNuevo(datos?.categorias ?? [], (t) => detalle(t.id, t, true), lista)); };
  const detalle = async (id, ya = null, recien = false) => {
    volver.hidden = false;
    let t = ya;
    if (!t) { cuerpo.replaceChildren(h('p', { class: 'cargando' }, 'Cargando el ticket…')); try { t = (await api('GET', `/api/soporte/${id}`)).item; } catch (e) { cuerpo.replaceChildren(h('div', { class: 'aviso error' }, e.message)); return; } }
    titulo.textContent = `Ticket ${t.numero}`;
    const pintar = (x) => {
      cuerpo.replaceChildren(...[
        recien ? h('div', { class: 'aviso ok', role: 'status' }, 'Recibimos tu ticket. Te avisamos en la campana cuando respondamos.') : null,
        h('div', { class: 'sop-resumen' }, h('h3', {}, x.asunto), h('p', { class: 'hint' }, `${x.categoriaNombre}. Abierto el ${sopFecha(x.createdAt)}`), h('span', { class: `chip ${SOP_CHIP[x.estado]}` }, x.estadoNombre)),
        sopConversacion(x),
        x.estado === 'cerrado' ? h('p', { class: 'hint' }, 'Este ticket está cerrado. Si necesitas algo más, abre uno nuevo.')
          : [sopFormRespuesta(x, { gestion: false, alListo: (n) => { recien = false; pintar(n); } }),
            h('div', { class: 'acciones' }, h('button', { class: 'btn-enlace', type: 'button', onclick: async () => { if (!(await confirmar('Cerrar ticket', 'Cierra el ticket si ya se resolvió. Después no se puede responder.', { okTexto: 'Cerrar ticket' }))) return; try { pintar((await api('POST', `/api/soporte/${x.id}/estado`, { estado: 'cerrado' })).item); } catch (e) { alert(e.message); } } }, 'Ya se resolvió: cerrar ticket'))]].flat().filter(Boolean));
      cuerpo.querySelector('.sop-chat li:last-child')?.scrollIntoView({ block: 'nearest' });
    };
    pintar(t);
  };
  volver.addEventListener('click', lista);
  sopAbrir = (id) => { if (!dlg.open) dlg.showModal(); if (id) detalle(id); else lista(); };
  btn.addEventListener('click', () => sopAbrir());
}

/** Gestión: todos los tickets con filtros por estado, rol y posición; responder y cambiar estado. */
V.soporte = async () => {
  const id = param('id');
  if (id) {
    const t = (await api('GET', `/api/soporte/${id}`)).item;
    const atiende = ['administrador', 'gerencia'].includes(yo.role);
    const estado = h('div', { class: 'acciones', style: 'margin:0' }, ...(atiende ? Object.entries({ en_proceso: 'Poner en proceso', resuelto: 'Marcar como resuelto', cerrado: 'Cerrar' }).filter(([k]) => k !== t.estado && t.estado !== 'cerrado').map(([k, l]) => h('button', { class: 'btn-sec btn-peq', type: 'button', onclick: async () => {
      if (k === 'cerrado' && !(await confirmar('Cerrar ticket', 'Después no se puede responder. La persona puede abrir uno nuevo.', { okTexto: 'Cerrar' }))) return;
      try { await api('POST', `/api/soporte/${t.id}/estado`, { estado: k }); router(); } catch (e) { alert(e.message); } } }, l)) : []));
    return vista(`Ticket ${t.numero}`, null,
      h('div', { class: 'acciones' }, h('a', { class: 'btn-sec btn-peq', href: '#soporte' }, 'Volver a los tickets')),
      h('article', { class: 'tarjeta sop-detalle' },
        h('header', { class: 'acc-cab' }, h('div', {}, h('h2', {}, t.asunto), h('p', { class: 'hint' }, `${t.nombre}. ${t.rolNombre}${t.posicion ? `, ${t.posicion}` : ''}. ${t.categoriaNombre}. Abierto el ${sopFecha(t.createdAt)}`)), h('span', { class: `chip ${SOP_CHIP[t.estado]}` }, t.estadoNombre)),
        estado, sopConversacion(t),
        t.estado === 'cerrado' ? h('p', { class: 'hint' }, 'Ticket cerrado.') : atiende ? sopFormRespuesta(t, { gestion: true, alListo: () => router() }) : h('p', { class: 'hint' }, 'La supervisión ve los tickets; responden la administración y la gerencia.')));
  }
  const estado = param('estado') || 'pendientes'; const rol = param('rol') || ''; const pos = param('posicion') || '';
  const qs = new URLSearchParams({ estado: estado === 'todos' ? '' : estado, rol, posicion: pos });
  const r = await api('GET', `/api/soporte?${qs}`);
  const ir = (cambio) => irA('soporte', Object.fromEntries(Object.entries({ estado, rol, posicion: pos, ...cambio }).filter(([, v]) => v)));
  const segEstado = segmentos('Estado de los tickets', [['pendientes', `Por atender (${r.conteos.pendientes})`], ['resuelto', `Resueltos (${r.conteos.resuelto})`], ['cerrado', `Cerrados (${r.conteos.cerrado})`], ['todos', `Todos (${r.conteos.todos})`]], estado, (e) => ir({ estado: e }));
  const segRol = r.roles.length > 1 ? segmentos('Quién lo abrió', [['', 'Todos los roles'], ...r.roles.map((x) => [x.value, `${x.label} (${x.total})`])], rol, (x) => ir({ rol: x, posicion: '' })) : null;
  const selPos = r.posiciones.length && (!rol || rol === 'representante') ? campo('posicion', 'Posición', { options: r.posiciones.map((x) => ({ value: x.value, label: `${x.label} (${x.total})` })), value: pos, placeholder: 'Todas las posiciones' }) : null;
  selPos?.querySelector('select').addEventListener('change', (e) => ir({ posicion: e.target.value, rol: e.target.value ? 'representante' : rol }));
  const filas = r.items.length ? tabla([
    { t: 'Ticket', v: (t) => [h('a', { href: `#soporte?id=${t.id}` }, `${t.numero}. ${t.asunto}`), h('small', { style: 'display:block;color:var(--texto-2)' }, t.categoriaNombre)] },
    { t: 'Persona', v: (t) => [t.nombre, h('small', { style: 'display:block;color:var(--texto-2)' }, `${t.rolNombre}${t.posicion ? `, ${t.posicion}` : ''}`)] },
    { t: 'Estado', v: (t) => [h('span', { class: `chip ${SOP_CHIP[t.estado]}` }, t.estadoNombre), !t.ultimoDeGestion && ['abierto', 'en_proceso'].includes(t.estado) ? h('small', { style: 'display:block;color:var(--alerta);margin-top:.2rem' }, 'Espera respuesta') : null] },
    { t: 'Último mensaje', v: (t) => sopFecha(t.ultimoMensajeAt) },
    { t: '', v: (t) => h('a', { class: 'btn-sec btn-peq', href: `#soporte?id=${t.id}` }, 'Abrir') },
  ], r.items, ['', ''], { buscar: 'Buscar por asunto, persona o número…' })
    : h('div', { class: 'tarjeta vacio' }, h('strong', {}, estado === 'pendientes' ? 'No hay tickets por atender' : 'No hay tickets con estos filtros'), estado === 'pendientes' ? 'Cuando alguien abra un ticket desde el botón Ayuda, aparecerá aquí y te avisamos en la campana.' : 'Prueba con otro estado o rol.');
  return vista('Servicio al cliente', 'Tickets que abren los usuarios desde el botón Ayuda. Responde aquí: la persona recibe el aviso en su campana.',
    h('div', { class: 'sop-filtros' }, segEstado, segRol, selPos ? h('div', { style: 'max-width:20rem' }, selPos) : null), filas);
};
/** Al llegar desde una notificación de respuesta (#inicio?soporte=id), abre ese ticket. */
function abrirSoporteDesdeEnlace() { const id = param('soporte'); if (id && sopAbrir) sopAbrir(id); }

// ---------------------------------------------------------------- buscador general del encabezado
/**
 * Busca en las pantallas del menú (aquí mismo) y en los datos que el usuario puede ver (el servidor decide qué
 * busca cada rol). Al elegir un resultado abre su pantalla y deja escrito lo buscado en el buscador de esa lista.
 */
function iniciarBuscador() {
  const caja = $('#buscador'); const inp = $('#buscar-general'); const panel = $('#buscar-resultados');
  caja.hidden = false;
  panel.setAttribute('role', 'listbox'); panel.setAttribute('aria-label', 'Resultados de la búsqueda');
  let ops = []; let sel = -1; let turno = 0; let espera;
  const pantallas = () => [...secciones.flatMap(([grupo, items]) => items.filter(([, l]) => l).map(([id, l]) => ({ titulo: l, detalle: grupo ? `Pantalla de ${grupo}` : 'Pantalla', ruta: id }))), { titulo: 'Mi cuenta', detalle: 'Pantalla', ruta: 'cuenta' }];
  const palabras = (t) => sinTilde(t).trim().split(/\s+/).filter(Boolean);
  /** Resalta las palabras buscadas sin usar HTML del texto. */
  const resaltar = (texto, ws) => {
    const t = String(texto ?? ''); const n = sinTilde(t); const marcas = new Array(t.length).fill(false);
    for (const w of ws) { let i = n.indexOf(w); while (i >= 0 && w) { for (let k = i; k < i + w.length; k++) marcas[k] = true; i = n.indexOf(w, i + w.length); } }
    const out = []; let i = 0;
    while (i < t.length) { let j = i; while (j < t.length && marcas[j] === marcas[i]) j++; const trozo = t.slice(i, j); out.push(marcas[i] ? h('mark', {}, trozo) : trozo); i = j; }
    return out;
  };
  const abrirPanel = (abierto) => { panel.hidden = !abierto; inp.setAttribute('aria-expanded', String(abierto)); if (!abierto) { sel = -1; inp.removeAttribute('aria-activedescendant'); } };
  const marcar = (i) => {
    sel = i; panel.querySelectorAll('.buscar-op').forEach((el, k) => el.setAttribute('aria-selected', String(k === i)));
    const el = panel.querySelector(`#buscar-op-${i}`); if (el) { inp.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); } else inp.removeAttribute('aria-activedescendant');
  };
  const ir = (o) => {
    abrirPanel(false); inp.value = ''; inp.blur(); cerrarMovil();
    const qs = new URLSearchParams(Object.entries(o.params ?? {}).filter(([, v]) => v !== '' && v != null)).toString();
    const destino = `#${o.ruta}${qs ? `?${qs}` : ''}`;
    if (location.hash === destino) router(); else location.hash = destino;
  };
  const pintar = (grupos, ws, cargando) => {
    ops = []; const nodos = [];
    for (const g of grupos) {
      if (!g.items.length) continue;
      nodos.push(h('p', { class: 'buscar-grupo', role: 'presentation' }, g.tipo, g.total > g.items.length ? h('small', {}, ` (${g.items.length} de ${g.total}; abre la lista para ver todos)`) : null));
      for (const o of g.items) {
        const i = ops.push(o) - 1;
        nodos.push(h('div', { id: `buscar-op-${i}`, class: 'buscar-op', role: 'option', 'aria-selected': 'false', onmousedown: (e) => e.preventDefault(), onclick: () => ir(o), onmousemove: () => { if (sel !== i) marcar(i); } },
          h('strong', {}, ...resaltar(o.titulo, ws)), o.detalle ? h('span', {}, ...resaltar(o.detalle, ws)) : null));
      }
    }
    if (cargando) nodos.push(h('p', { class: 'buscar-estado', role: 'status' }, 'Buscando en tus datos…'));
    else if (!ops.length) nodos.push(h('div', { class: 'buscar-estado', role: 'status' }, h('strong', {}, 'Ningún resultado'), 'Prueba con otra palabra: un nombre, una farmacia, un medicamento, una provincia o una pantalla.'));
    panel.replaceChildren(...nodos); abrirPanel(true); if (ops.length) marcar(0);
  };
  const buscar = async () => {
    const q = inp.value.trim(); const ws = palabras(q); const t = ++turno;
    if (!ws.length) { abrirPanel(false); return; }
    const locales = { tipo: 'Pantallas', items: pantallas().filter((o) => ws.every((w) => sinTilde(`${o.titulo} ${o.detalle}`).includes(w))).slice(0, 6) };
    if (q.length < 2) { pintar([locales], ws, false); return; }
    pintar([locales], ws, true);
    try {
      const r = await api('GET', `/api/buscar?q=${encodeURIComponent(q)}`);
      if (t !== turno) return;
      const permitidas = new Set([...secciones.flatMap(([, i]) => i.map(([id]) => id)), 'cuenta']);
      pintar([locales, ...r.grupos.map((g) => ({ ...g, items: g.items.filter((o) => permitidas.has(o.ruta)) }))], ws, false);
    } catch (e) {
      if (t !== turno) return;
      pintar([locales], ws, false);
      panel.append(h('div', { class: 'buscar-estado', role: 'alert' }, h('strong', {}, 'No pudimos buscar en tus datos'), `${e.message} Las pantallas sí aparecen arriba.`));
    }
  };
  inp.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(buscar, 220); });
  inp.addEventListener('focus', () => { if (inp.value.trim()) buscar(); });
  inp.addEventListener('blur', () => setTimeout(() => abrirPanel(false), 120));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && ops.length) { e.preventDefault(); if (panel.hidden) abrirPanel(true); marcar((sel + 1) % ops.length); }
    else if (e.key === 'ArrowUp' && ops.length) { e.preventDefault(); marcar((sel - 1 + ops.length) % ops.length); }
    else if (e.key === 'Enter') { e.preventDefault(); if (ops[sel]) ir(ops[sel]); }
    else if (e.key === 'Escape') { e.stopPropagation(); if (!panel.hidden) abrirPanel(false); else { inp.value = ''; cerrarMovil(); inp.blur(); } }
  });
  // Tecla "/" para empezar a buscar desde cualquier parte (menos cuando se escribe en un campo).
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const a = document.activeElement; if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault(); abrirMovil();
  });
  // En el teléfono la lupa abre el buscador a todo el ancho del encabezado.
  function abrirMovil() { $('.topbar').classList.add('buscando'); inp.focus(); }
  function cerrarMovil() { $('.topbar').classList.remove('buscando'); }
  $('#buscar-abrir').addEventListener('click', abrirMovil);
  $('#buscar-cerrar').addEventListener('click', () => { inp.value = ''; abrirPanel(false); cerrarMovil(); $('#buscar-abrir').focus(); });
}
/** Al llegar desde el buscador general, deja lo buscado escrito en el buscador de la lista de la pantalla. */
function aplicarBusquedaGeneral(cont) {
  const q = param('buscar'); if (!q) return;
  const caja = cont.querySelector('input.tabla-buscar');
  if (caja) { caja.value = q; caja.dispatchEvent(new Event('input', { bubbles: true })); return; }
  // Sin buscador en la pantalla: se ubica y resalta la fila o tarjeta que lo contiene.
  const n = sinTilde(q);
  const el = [...cont.querySelectorAll('tbody tr, li, .tarjeta')].find((x) => sinTilde(x.textContent).includes(n) && !x.querySelector('tbody tr, li, .tarjeta'))
    ?? [...cont.querySelectorAll('tbody tr, li, .tarjeta')].find((x) => sinTilde(x.textContent).includes(n));
  if (!el) return;
  el.classList.add('buscado'); el.setAttribute('tabindex', '-1');
  setTimeout(() => { el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); el.focus({ preventScroll: true }); }, 60);
  setTimeout(() => el.classList.remove('buscado'), 4000);
}

// ---------------------------------------------------------------- arranque
$('#salir').addEventListener('click', salir);
(async () => {
  if (!token()) { location.href = 'entrar.html'; return; }
  try { yo = (await api('GET', '/api/auth/me')).user; }
  catch (e) { $('#vista').replaceChildren(h('h1', {}, 'No pudimos abrir tu panel'), h('div', { class: 'aviso error' }, e.message)); return; }
  $('#usuario-nombre').textContent = yo.fullName;
  $('#perfil-nombre').textContent = yo.fullName;
  $('#perfil-correo').textContent = yo.email ?? '';
  $('#avatar').textContent = yo.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
  $('#perfil').setAttribute('aria-label', `Tu cuenta: ${yo.fullName}`);
  iniciarMenu();
  $('#usuario-rol').textContent = `${ROLES[yo.role]}${yo.position ? `, ${yo.position}` : ''}`;
  if (yo.debeCambiarClave) { $('#menu').replaceChildren(); $('#menu-pie').hidden = true; $('#campana-caja').hidden = true; $('#vista').replaceChildren(...vistaCambioClave()); return; }
  if (yo.verificarCorreo) { $('#menu').replaceChildren(); $('#menu-pie').hidden = true; $('#campana-caja').hidden = true; $('#vista').replaceChildren(...vistaVerificarCorreo()); return; }
  if (yo.role === 'medico') { try { const r = await api('GET', '/api/aportes/mios'); yo.aportes = r.items; yo.aporteElegido = r.elegido ?? null; yo.aporteSolicitud = r.solicitud ?? null; } catch { yo.aportes = []; } }
  secciones = menuPara(yo);
  addEventListener('hashchange', router);
  router();
  campana();
  iniciarBuscador();
  iniciarSoporte();
  abrirSoporteDesdeEnlace();
})();

activarDesplegables();
activarNumeros();

// Aviso de versión nueva: el panel no se recarga al cambiar de sección, así que una pestaña abierta
// antes de publicar seguiría con la versión anterior. Se compara la versión publicada y se ofrece actualizar.
(function vigilarVersion() {
  let actual = null;
  const revisar = async () => {
    try {
      const r = await fetch('version.txt', { cache: 'no-store' });
      if (!r.ok) return;
      const v = (await r.text()).trim();
      if (!v) return;
      if (actual === null) { actual = v; return; }
      if (v !== actual && !document.getElementById('nueva-version')) {
        const aviso = h('div', { id: 'nueva-version', class: 'nueva-version', role: 'status' },
          h('span', {}, 'Hay una versión nueva del panel.'),
          h('button', { class: 'btn btn-peq', type: 'button', onclick: () => location.reload() }, 'Actualizar ahora'));
        document.body.append(aviso);
      }
    } catch { /* sin conexión: se revisa después */ }
  };
  revisar();
  setInterval(revisar, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) revisar(); });
}());
