// Desempeño Comercial: reporte mensual "Ventas por Artículo Por Pueblo" (unidades de cada artículo en cada pueblo).
// Mismo flujo que el de ventas por territorio: cargar (borrador con validaciones) → revisar → publicar; versiones sin borrar.
// Cada pueblo se ubica en su territorio (lugares del territorio) y cada artículo en su medicamento del catálogo.
// Lo que no se ubica solo, la gestión lo asigna una vez y el sistema lo recuerda para los próximos meses.
// Alimenta el avance en unidades de los medicamentos priorizados de las metas por etapas.
import { createHash } from 'node:crypto';
import { AuthError as HttpError } from './auth.js';
import { leerXls, fechaCreacionXls } from './xls.js';
import { leerFilas } from './hojas.js';
import { EDITAN, CONSULTAN, lugarOficial, ordenTerritorio } from './desempeno-territorios.js';
import { DIVISION } from './datos/division-territorial.js';
import { tipoArchivo, numero, filasPdf, nombrePeriodo, periodoDeNombre, MAX_ARCHIVO } from './desempeno-reportes.js';

const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
export const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** Pueblos del reporte con otro nombre en la división oficial (los que se saben con seguridad). */
export const ALIAS_PUEBLO = Object.freeze({
  'CASTANUELA': ['Monte Cristi', 'Castañuelas'], 'CASTANUELAS': ['Monte Cristi', 'Castañuelas'],
  'MONTELLANO': ['Puerto Plata', 'Villa Montellano'], 'NAVARRETE': ['Santiago', 'Bisonó'],
  'VILLA RIVAS': ['Duarte', 'Villa Riva'], 'SAN JOSE DE LA MATAS': ['Santiago', 'San José de las Matas'],
  'VILLA CONSUELO': ['Distrito Nacional', 'Santo Domingo de Guzmán'],
});

/** "Fecha: 11/1/2026 - 11/30/2026" (mes/día/año, como lo exporta el sistema) → { desde, hasta, periodo }. */
export function rangoFechas(texto) {
  const m = String(texto ?? '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})\s*-\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  const [a, b, y1, c, d, y2] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number);
  // Mes/día salvo que el primer número pase de 12 (entonces día/mes).
  const md = !(a > 12 || c > 12);
  const f = (y, mm, dd) => { const dt = new Date(Date.UTC(y, mm - 1, dd)); return dt.getUTCMonth() === mm - 1 && dt.getUTCDate() === dd ? dt.toISOString().slice(0, 10) : null; };
  const desde = md ? f(y1, a, b) : f(y1, b, a); const hasta = md ? f(y2, c, d) : f(y2, d, c);
  if (!desde || !hasta) return null;
  return { desde, hasta, periodo: hasta.slice(0, 7) };
}

/**
 * Lee la matriz: una fila de encabezado con los pueblos (y "Total" al final) y debajo una fila por artículo.
 * El Excel repite el encabezado cada cierto número de filas y mete el nombre del artículo entre los números:
 * por eso los valores se leen en orden (los textos de la fila son el nombre del artículo, los números son los pueblos).
 */
export function interpretarArticulos(filas) {
  let pueblos = null; let rango = null; let titulo = false; const lineas = []; const malas = [];
  for (const f of filas) {
    const celdas = f.celdas.filter((c) => c !== '' && c != null);
    if (!celdas.length) continue;
    const textos = celdas.filter((c) => typeof c === 'string' && numero(c) == null).map((c) => String(c).trim());
    const nums = celdas.map(numero).filter((n) => n != null);
    if (/ventas\s+por\s+art/i.test(textos.join(' ')) || /salidas\s+de\s+productos/i.test(textos.join(' '))) titulo = true;
    if (!rango) rango = rangoFechas(textos.join(' '));
    // Encabezado: varios textos, el último "Total", sin números.
    if (textos.length > 3 && !nums.length && /^total$/i.test(textos.at(-1))) { pueblos = textos.slice(0, -1); continue; }
    if (!pueblos || !nums.length) continue;
    const articulo = textos[0];
    if (!articulo || /^articulo$/i.test(norm(articulo))) continue;
    if (nums.length !== pueblos.length + 1) { malas.push({ articulo, fila: f.num, esperado: pueblos.length + 1, hallado: nums.length }); continue; }
    const total = nums.at(-1); const porPueblo = nums.slice(0, -1);
    lineas.push({ articulo, fila: f.num, total: r3(total), cuadra: Math.abs(r3(porPueblo.reduce((s, x) => s + x, 0)) - r3(total)) <= 0.05,
      valores: porPueblo.map((unidades, i) => ({ pueblo: pueblos[i], unidades: r3(unidades) })).filter((x) => x.unidades !== 0) });
  }
  return { titulo, pueblos: pueblos ?? [], rango, lineas, malas };
}

export function leerArticulos(buf) {
  const t = tipoArchivo(buf);
  if (!t) throw new HttpError(422, 'Sube el reporte en Excel (.xls o .xlsx) o en PDF.', { archivo: 'Formato no permitido.' });
  let filas;
  try { filas = t.ext === 'xls' ? leerXls(buf) : t.ext === 'xlsx' ? leerFilas(buf, 'reporte.xlsx') : filasPdf(buf); }
  catch (e) { throw new HttpError(422, `No se pudo leer el archivo: ${e.message}`, { archivo: 'Archivo dañado o con un formato no soportado.' }); }
  return { ...t, ...interpretarArticulos(filas), generado: t.ext === 'xls' ? fechaCreacionXls(buf) : null };
}

/**
 * Territorio de un pueblo: lo asignado por la gestión → el que nombra ese municipio → el que tiene la provincia entera.
 * Un pueblo con nombre de provincia (Santiago, La Vega) es su ciudad cabecera. null = sin ubicar.
 */
export function territorioDePueblo(pueblo, territorios, asignados = new Map()) {
  const r = territorioDePuebloBase(pueblo, territorios, asignados);
  const a = asignados.get(norm(pueblo));
  return a && typeof a === 'object' && a.provincia ? { ...r, provincia: a.provincia, municipio: a.municipio ?? null, fuente: r.fuente === 'asignado' ? 'asignado' : 'lugar' } : r;
}
function territorioDePuebloBase(pueblo, territorios, asignados) {
  const k = norm(pueblo);
  const a = asignados.get(k);
  const asig = a === undefined ? null : (a && typeof a === 'object') ? a : { territorioId: a ?? null };
  if (asig && (asig.territorioId || !asig.provincia)) return { territorioId: asig.territorioId ?? null, fuente: 'asignado', provincia: asig.provincia ?? null, municipio: asig.municipio ?? null };
  const alias = ALIAS_PUEBLO[k];
  const l = asig?.provincia ? { provincia: asig.provincia, municipio: asig.municipio ?? null } : alias ? { provincia: alias[0], municipio: alias[1] } : lugarOficial(pueblo);
  if (!l) return { territorioId: null, fuente: 'sin_ubicar' };
  const ts = territorios.filter((t) => t.estado !== 'inactivo');
  const de = (t) => (t.lugares ?? []).find((x) => x.provincia === l.provincia);
  if (l.municipio) {
    const nombran = ts.filter((t) => de(t)?.municipios?.includes(l.municipio));
    if (nombran.length === 1) return { territorioId: nombran[0].id, fuente: 'municipio' };
    const enteras = ts.filter((t) => de(t) && !(de(t).municipios ?? []).length);
    if (!nombran.length && enteras.length === 1) return { territorioId: enteras[0].id, fuente: 'provincia' };
    return { territorioId: null, fuente: nombran.length + enteras.length > 1 ? 'varios' : 'sin_ubicar' };
  }
  const p = norm(l.provincia);
  const cabecera = ts.filter((t) => (de(t)?.municipios ?? []).some((m) => norm(m).includes(p)));
  if (cabecera.length === 1) return { territorioId: cabecera[0].id, fuente: 'municipio' };
  const enteras = ts.filter((t) => de(t) && !(de(t).municipios ?? []).length);
  if (enteras.length === 1) return { territorioId: enteras[0].id, fuente: 'provincia' };
  return { territorioId: null, fuente: enteras.length > 1 ? 'varios' : 'sin_ubicar' };
}

/** Medicamento del catálogo de un artículo: lo asignado → el nombre más largo del catálogo con que empieza el artículo. */
export function medicamentoDeArticulo(articulo, catalogo, asignados = new Map()) {
  const k = norm(articulo);
  if (asignados.has(k)) return asignados.get(k);
  let mejor = null; let largo = 0;
  for (const m of catalogo) {
    for (const nombre of [m.presentacion ? `${m.nombre} ${m.presentacion}` : null, m.nombre].filter(Boolean)) {
      const n = norm(nombre);
      if (n && (k === n || k.startsWith(`${n} `)) && n.length > largo) { mejor = m.id; largo = n.length; }
    }
  }
  return mejor;
}

export function createDesempenoArticulos({ data, files, audit, hoy = () => new Date().toISOString().slice(0, 10) }) {
  const activo = (u) => u?.status === 'activo';
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const edita = (u) => activo(u) && EDITAN.includes(u.role);
  const consulta = (u) => activo(u) && CONSULTAN.includes(u.role);
  const noExiste = () => { throw new HttpError(404, 'Ese reporte no existe.'); };
  const sinClave = (r) => ({ ...r, archivoClave: undefined, archivoHash: undefined });

  async function asignaciones() {
    const [ps, as] = await Promise.all([data.list('pueblosTerritorio'), data.list('articulosMedicamento')]);
    return { pueblos: new Map(ps.map((x) => [x.puebloNorm, { territorioId: x.territorioId ?? null, provincia: x.provincia ?? null, municipio: x.municipio ?? null }])), articulos: new Map(as.map((x) => [x.articuloNorm, x.medicamentoId ?? null])) };
  }
  async function catalogo() { return (await data.list('medicamentos')).map((m) => ({ id: m.id, nombre: m.nombre, presentacion: m.presentacion ?? null, activo: m.activo !== false })); }

  async function cargar(actor, { periodo, archivo } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cargan reportes.');
    if (periodo && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo))) throw new HttpError(422, 'El mes elegido no es válido.', { periodo: 'Mes no válido.' });
    const b64 = String(archivo?.base64 ?? '');
    if (!b64) throw new HttpError(422, 'Elige el archivo del reporte.', { archivo: 'Elige el archivo.' });
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length || buf.length > MAX_ARCHIVO) throw new HttpError(422, 'El archivo debe pesar menos de 10 MB.', { archivo: 'Archivo muy grande o vacío.' });
    const hash = createHash('sha256').update(buf).digest('hex');
    const leido = leerArticulos(buf);
    const detectado = leido.rango?.periodo ?? periodoDeNombre(archivo?.nombre ?? '');
    if (!periodo && !detectado) throw new HttpError(422, 'No se encontró el mes en el archivo. Elígelo y vuelve a cargarlo.', { periodo: 'Elige el mes y el año.' });
    periodo = periodo || detectado;
    const previos = await data.list('reportesArticulos', { periodo });
    const igual = previos.find((r) => r.archivoHash === hash && r.estado !== 'descartado');
    if (igual) throw new HttpError(409, `Este mismo archivo ya se cargó para ${nombrePeriodo(periodo)} (versión ${igual.version}).`, { archivo: 'Archivo repetido.' });
    // Validaciones (los errores bloquean la publicación).
    const errores = []; const avisos = []; const ok = [];
    if (!leido.titulo) avisos.push('El archivo no dice "Ventas por Artículo Por Pueblo": revisa que sea ese reporte.');
    if (!leido.pueblos.length) errores.push('No se encontró la fila de los pueblos (termina en "Total").');
    if (!leido.lineas.length && leido.pueblos.length) errores.push('No se encontró ningún artículo con unidades.');
    if (leido.rango && leido.rango.periodo !== periodo) errores.push(`El archivo es de ${nombrePeriodo(leido.rango.periodo)}, pero elegiste ${nombrePeriodo(periodo)}.`);
    if (!leido.rango) avisos.push('El archivo no trae la fecha ("Fecha: 11/1/2026 - 11/30/2026"): se usa el mes elegido.');
    if (leido.malas.length) errores.push(`${leido.malas.length} fila(s) no tienen un número por pueblo (por ejemplo ${leido.malas[0].articulo}). Si es un PDF, súbelo en Excel.`);
    const noCuadran = leido.lineas.filter((l) => !l.cuadra);
    if (noCuadran.length) errores.push(`En ${noCuadran.length} artículo(s) la suma de los pueblos no es igual al Total (por ejemplo ${noCuadran[0].articulo}).`);
    else if (leido.lineas.length) ok.push(`La suma por pueblo es igual al Total en los ${leido.lineas.length} artículos.`);
    const arts = new Map(); for (const l of leido.lineas) arts.set(norm(l.articulo), (arts.get(norm(l.articulo)) ?? 0) + 1);
    const rep = [...arts].filter(([, n]) => n > 1);
    if (rep.length) errores.push(`Artículos repetidos en el archivo: ${rep.length}.`);
    if (leido.pueblos.length) ok.push(`${leido.pueblos.length} pueblos leídos.`);
    const clave = await files.put(buf, leido.tipo, actor.id);
    const nombre = String(archivo?.nombre ?? `reporte.${leido.ext}`).replace(/[^\w .()-]/g, '_').slice(0, 160);
    const version = previos.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    const resumen = { rango: leido.rango, periodoFuente: leido.rango ? 'archivo' : periodoDeNombre(archivo?.nombre ?? '') === periodo ? 'nombre' : 'elegido', generado: leido.generado ?? null,
      pueblos: leido.pueblos, articulos: leido.lineas.length, unidades: r3(leido.lineas.reduce((s, l) => s + l.total, 0)), validaciones: { errores, avisos, ok } };
    const r = await data.insert('reportesArticulos', { periodo, version, estado: 'borrador', archivoNombre: nombre, archivoTipo: leido.tipo, archivoClave: clave, archivoHash: hash, archivoTam: buf.length, resumen, cargadoPor: actor.id });
    for (const l of leido.lineas) for (const v of l.valores) await data.insert('reportesArticulosLineas', { reporteId: r.id, articulo: l.articulo.slice(0, 200), pueblo: v.pueblo.slice(0, 120), unidades: v.unidades });
    await audit({ actorId: actor.id, action: 'reporte_articulos_cargado', entity: 'reporte_articulos', entityId: r.id, after: { periodo, version, archivo: nombre, errores: errores.length } });
    return ver(actor, r.id);
  }

  /** Detalle: cada pueblo con su territorio y cada artículo con su medicamento (lo que falta asignar, primero). */
  async function ver(actor, id) {
    permitir(consulta(actor), 'Solo la gestión ve los reportes cargados.');
    const r = await data.get('reportesArticulos', String(id)); if (!r) noExiste();
    const [lineas, territorios, cat, asg] = await Promise.all([data.list('reportesArticulosLineas', { reporteId: r.id }), data.list('territorios'), catalogo(), asignaciones()]);
    const tPorId = new Map(territorios.map((t) => [t.id, t]));
    const porPueblo = new Map(); const porArticulo = new Map();
    for (const l of lineas) {
      porPueblo.set(l.pueblo, r3((porPueblo.get(l.pueblo) ?? 0) + Number(l.unidades)));
      porArticulo.set(l.articulo, r3((porArticulo.get(l.articulo) ?? 0) + Number(l.unidades)));
    }
    const pueblos = [...porPueblo].map(([pueblo, unidades]) => { const x = territorioDePueblo(pueblo, territorios, asg.pueblos); const t = tPorId.get(x.territorioId);
      return { pueblo, unidades, territorioId: x.territorioId, territorio: t ? `${t.codigo} ${t.nombre}` : null, fuente: x.fuente, provincia: x.provincia ?? null, municipio: x.municipio ?? null, sinTerritorio: x.fuente === 'asignado' && !x.territorioId && !x.provincia }; })
      .sort((a, b) => Number(Boolean(a.territorioId) || a.sinTerritorio) - Number(Boolean(b.territorioId) || b.sinTerritorio) || a.pueblo.localeCompare(b.pueblo, 'es'));
    const articulos = [...porArticulo].map(([articulo, unidades]) => { const mid = medicamentoDeArticulo(articulo, cat, asg.articulos); const m = cat.find((x) => x.id === mid);
      return { articulo, unidades, medicamentoId: mid ?? null, medicamento: m ? `${m.nombre}${m.presentacion ? ` (${m.presentacion})` : ''}` : null, asignado: asg.articulos.has(norm(articulo)) }; })
      .sort((a, b) => Number(Boolean(a.medicamentoId)) - Number(Boolean(b.medicamentoId)) || a.articulo.localeCompare(b.articulo, 'es'));
    return { ...sinClave(r), puedeEditar: edita(actor), puedePublicar: edita(actor) && r.estado === 'borrador' && !r.resumen?.validaciones?.errores?.length,
      pueblos, articulos, sinUbicar: pueblos.filter((p) => !p.territorioId && !p.sinTerritorio).length, sinMedicamento: articulos.filter((a) => !a.medicamentoId).length,
      territorios: territorios.filter((t) => t.estado !== 'inactivo').sort(ordenTerritorio).map((t) => ({ id: t.id, nombre: `${t.codigo} ${t.nombre}` })),
      catalogo: cat.filter((m) => m.activo).map((m) => ({ id: m.id, nombre: `${m.nombre}${m.presentacion ? ` (${m.presentacion})` : ''}` })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
  }

  async function listar(actor) {
    permitir(consulta(actor), 'Solo la gestión ve los reportes cargados.');
    const xs = await data.list('reportesArticulos');
    return { puedeEditar: edita(actor), items: xs.sort((a, b) => b.periodo.localeCompare(a.periodo) || b.version - a.version).map(sinClave) };
  }

  async function publicar(actor, id) {
    permitir(edita(actor), 'Solo la administración o la gerencia publican reportes.');
    const r = await data.get('reportesArticulos', String(id)); if (!r) noExiste();
    if (r.estado !== 'borrador') throw new HttpError(409, 'Solo se publica un reporte en revisión.');
    if (r.resumen?.validaciones?.errores?.length) throw new HttpError(409, 'El reporte tiene errores: corrígelos en el archivo y súbelo otra vez.');
    const antes = (await data.list('reportesArticulos', { periodo: r.periodo, estado: 'publicado' }))[0];
    if (antes) await data.update('reportesArticulos', antes.id, { estado: 'reemplazado' });
    const out = await data.update('reportesArticulos', r.id, { estado: 'publicado', publicadoPor: actor.id, publicadoAt: new Date().toISOString() });
    await audit({ actorId: actor.id, action: 'reporte_articulos_publicado', entity: 'reporte_articulos', entityId: r.id, before: antes ? { publicado: antes.id, version: antes.version } : null, after: { periodo: r.periodo, version: r.version } });
    return sinClave(out);
  }

  async function descartar(actor, id) {
    permitir(edita(actor), 'Solo la administración o la gerencia descartan reportes.');
    const r = await data.get('reportesArticulos', String(id)); if (!r) noExiste();
    if (r.estado !== 'borrador') throw new HttpError(409, 'Solo se descarta un reporte en revisión; uno publicado se reemplaza con otra versión.');
    const out = await data.update('reportesArticulos', r.id, { estado: 'descartado', descartadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'reporte_articulos_descartado', entity: 'reporte_articulos', entityId: r.id, after: { periodo: r.periodo, version: r.version } });
    return sinClave(out);
  }

  async function original(actor, id) {
    permitir(consulta(actor), 'Solo la gestión descarga los reportes originales.');
    const r = await data.get('reportesArticulos', String(id)); if (!r) noExiste();
    const f = await files.get(r.archivoClave); if (!f) throw new HttpError(404, 'No se encontró el archivo original.');
    return { buf: f.buf, tipo: r.archivoTipo, nombre: r.archivoNombre };
  }

  /**
   * Ubicar un pueblo que el sistema no reconoce: en una provincia y un municipio oficiales, y en un territorio.
   * Sin territorio, se toma el que incluye ese municipio. Sin provincia ni territorio: "sin territorio" (como Oficina).
   * Queda para los próximos reportes.
   */
  async function asignarPueblo(actor, { pueblo, provincia, municipio, territorioId } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia ubican pueblos.');
    const k = norm(pueblo); if (!k) throw new HttpError(422, 'Falta el pueblo.', { pueblo: 'Falta el pueblo.' });
    const e = {};
    const prov = provincia ? Object.keys(DIVISION).find((p) => norm(p) === norm(provincia)) : null;
    if (provincia && !prov) e.provincia = 'Elige una provincia de la lista.';
    const mun = prov && municipio ? DIVISION[prov].find((m) => norm(m) === norm(municipio)) : null;
    if (municipio && prov && !mun) e.municipio = `Elige un municipio de ${prov}.`;
    if (territorioId && !(await data.get('territorios', String(territorioId)))) e.territorioId = 'Elige un territorio.';
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const [prev] = await data.list('pueblosTerritorio', { puebloNorm: k });
    const val = { pueblo: String(pueblo).slice(0, 120), territorioId: territorioId || null, provincia: prov ?? null, municipio: mun ?? null, asignadoPor: actor.id };
    if (prev) await data.update('pueblosTerritorio', prev.id, val); else await data.insert('pueblosTerritorio', { puebloNorm: k, ...val });
    await audit({ actorId: actor.id, action: 'pueblo_territorio_asignado', entity: 'pueblo', entityId: k, before: prev ? { territorioId: prev.territorioId ?? null, provincia: prev.provincia ?? null, municipio: prev.municipio ?? null } : null, after: { territorioId: val.territorioId, provincia: val.provincia, municipio: val.municipio } });
    const ts = await data.list('territorios');
    const r = territorioDePueblo(val.pueblo, ts, new Map([[k, val]]));
    return { pueblo: val.pueblo, provincia: val.provincia, municipio: val.municipio, territorioId: r.territorioId, fuente: r.fuente };
  }

  /** Asignar un artículo a un medicamento del catálogo (o a ninguno). Queda para los próximos reportes. */
  async function asignarArticulo(actor, { articulo, medicamentoId } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia asignan artículos.');
    const k = norm(articulo); if (!k) throw new HttpError(422, 'Falta el artículo.', { articulo: 'Falta el artículo.' });
    if (medicamentoId && !(await data.get('medicamentos', String(medicamentoId)))) throw new HttpError(422, 'Ese medicamento no está en el catálogo.', { medicamentoId: 'Elige un medicamento.' });
    const [prev] = await data.list('articulosMedicamento', { articuloNorm: k });
    const val = { articulo: String(articulo).slice(0, 200), medicamentoId: medicamentoId || null, asignadoPor: actor.id };
    if (prev) await data.update('articulosMedicamento', prev.id, val); else await data.insert('articulosMedicamento', { articuloNorm: k, ...val });
    await audit({ actorId: actor.id, action: 'articulo_medicamento_asignado', entity: 'articulo', entityId: k, before: prev ? { medicamentoId: prev.medicamentoId ?? null } : null, after: { medicamentoId: val.medicamentoId } });
    return { articulo: val.articulo, medicamentoId: val.medicamentoId };
  }

  /**
   * Unidades vendidas en un mes, por medicamento del catálogo, en unos territorios (reporte publicado).
   * Devuelve { publicado, alDia, porMedicamento: Map(medicamentoId → unidades) }.
   */
  async function unidadesEn(territorioIds, periodo) {
    const [r] = await data.list('reportesArticulos', { periodo, estado: 'publicado' });
    if (!r) return { publicado: false, porMedicamento: new Map() };
    const [lineas, territorios, cat, asg] = await Promise.all([data.list('reportesArticulosLineas', { reporteId: r.id }), data.list('territorios'), catalogo(), asignaciones()]);
    const tCache = new Map(); const mCache = new Map(); const out = new Map();
    for (const l of lineas) {
      if (!tCache.has(l.pueblo)) tCache.set(l.pueblo, territorioDePueblo(l.pueblo, territorios, asg.pueblos).territorioId);
      if (!territorioIds.has(tCache.get(l.pueblo))) continue;
      if (!mCache.has(l.articulo)) mCache.set(l.articulo, medicamentoDeArticulo(l.articulo, cat, asg.articulos));
      const mid = mCache.get(l.articulo); if (!mid) continue;
      out.set(mid, r3((out.get(mid) ?? 0) + Number(l.unidades)));
    }
    return { publicado: true, alDia: r.resumen?.rango?.hasta ?? null, porMedicamento: out };
  }

  /**
   * Venta estimada en RD$ por lugar del reporte publicado del mes: unidades de cada artículo × precio del catálogo,
   * agrupada por "provincia|municipio" (municipio vacío si el pueblo es una provincia entera). Sirve para repartir la
   * venta neta oficial entre los lugares; no reemplaza la cifra oficial.
   */
  async function montoPorLugar(periodo) {
    const [r] = await data.list('reportesArticulos', { periodo, estado: 'publicado' });
    if (!r) return { publicado: false, porLugar: new Map() };
    const [lineas, meds, asg] = await Promise.all([data.list('reportesArticulosLineas', { reporteId: r.id }), data.list('medicamentos'), asignaciones()]);
    const cat = meds.map((m) => ({ id: m.id, nombre: m.nombre, presentacion: m.presentacion ?? null, activo: m.activo !== false }));
    const precio = new Map(meds.map((m) => [m.id, Number(m.precio) > 0 ? Number(m.precio) : 0]));
    const lCache = new Map(); const mCache = new Map(); const out = new Map();
    for (const l of lineas) {
      if (!lCache.has(l.pueblo)) {
        const k = norm(l.pueblo); const a = asg.pueblos.get(k);
        const al = ALIAS_PUEBLO[k];
        lCache.set(l.pueblo, a?.provincia ? { provincia: a.provincia, municipio: a.municipio ?? null } : al ? { provincia: al[0], municipio: al[1] } : lugarOficial(l.pueblo));
      }
      const lug = lCache.get(l.pueblo); if (!lug?.provincia) continue;
      if (!mCache.has(l.articulo)) mCache.set(l.articulo, medicamentoDeArticulo(l.articulo, cat, asg.articulos));
      const monto = (Number(l.unidades) || 0) * (precio.get(mCache.get(l.articulo)) ?? 0);
      if (!monto) continue;
      const clave = `${lug.provincia}|${lug.municipio ?? ''}`;
      out.set(clave, (out.get(clave) ?? 0) + monto);
    }
    return { publicado: true, porLugar: out };
  }

  return { cargar, ver, listar, publicar, descartar, original, asignarPueblo, asignarArticulo, unidadesEn, montoPorLugar };
}
