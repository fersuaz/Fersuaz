// Desempeño Comercial: carga de los reportes mensuales "Logros de Ventas: Territorios".
// Acepta el Excel antiguo (.xls) que exporta el sistema de reportes, Excel moderno (.xlsx) y PDF.
// Flujo: cargar (borrador con vista previa y validaciones) → revisar → publicar. Nada se publica con errores.
// Cada carga es una versión; publicar otra del mismo mes deja la anterior como "reemplazado", sin borrarla.
import { createHash } from 'node:crypto';
import { AuthError as HttpError } from './auth.js';
import { leerXls } from './xls.js';
import { leerFilas } from './hojas.js';
import { lineasPdf } from './pdf-texto.js';
import { EDITAN, CONSULTAN, ordenTerritorio } from './desempeno-territorios.js';

export const MAX_ARCHIVO = 10 * 1024 * 1024;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const sinTilde = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const nombrePeriodo = (p) => `${MESES[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`;

/** Formato real del archivo por su contenido (no por el nombre ni por lo que diga el navegador). */
export function tipoArchivo(buf) {
  if (buf.length >= 8 && buf.readUInt32LE(0) === 0xe011cfd0 && buf.readUInt32LE(4) === 0xe11ab1a1) return { tipo: 'application/vnd.ms-excel', ext: 'xls' };
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) return { tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' };
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return { tipo: 'application/pdf', ext: 'pdf' };
  return null;
}

/** "1,234.50", "70.29%", "-6,422.00" o un número → número. Texto que no es número → null. */
export function numero(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').trim().replace(/%$/, '').replace(/,/g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null;
}

/** Filas de texto del PDF: une las líneas a la misma altura y los trozos de una misma celda. */
function filasPdf(buf) {
  const filas = [];
  for (const ls of lineasPdf(buf)) {
    const inicio = filas.length;
    for (const l of [...ls].sort((a, b) => b.y - a.y)) {
      const u = filas.length > inicio ? filas.at(-1) : null;
      if (u && Math.abs(u.y - l.y) <= 4) u.celdas.push(...l.celdas); else filas.push({ y: l.y, celdas: [...l.celdas] });
    }
  }
  return filas.map((f, i) => {
    const g = [];
    for (const c of [...f.celdas].sort((a, b) => a.x - b.x)) { const u = g.at(-1); if (u && Math.abs(u.x - c.x) < 0.5) u.s += c.s; else g.push({ x: c.x, s: c.s }); }
    return { num: i + 1, celdas: g.map((c) => c.s.trim()).filter(Boolean) };
  });
}

/**
 * Interpreta las filas del reporte (de cualquier formato). Los valores de cada territorio se leen EN ORDEN
 * (venta bruta, genérico, populares, suministro, nota de crédito, venta neta, objetivo, resultado, %, calificación),
 * porque el Excel exportado corre las columnas cuando falta la calificación.
 */
export function interpretarReporte(filas) {
  let periodo = null; const lineas = []; let total = null; let encabezado = false;
  for (const f of filas) {
    const vals = f.celdas.filter((c) => c !== '' && c != null);
    if (!vals.length) continue;
    const primero = String(vals[0]);
    const mp = sinTilde(vals.join(' ')).match(/a.o:\s*(\d{4}),\s*mes:\s*([a-z]+)/i);
    if (mp && !periodo) { const m = MESES.indexOf(mp[2].toLowerCase()); if (m >= 0) periodo = `${mp[1]}-${String(m + 1).padStart(2, '0')}`; }
    if (/venta\s*bruta/i.test(vals.join(' ')) && /nota\s*credito/i.test(sinTilde(vals.join(' ')))) encabezado = true;
    const mt = primero.match(/^\s*T\s*(\d{1,3})\b\s*-?\s*(.*)$/i);
    const esTotal = /^total\s+general/i.test(sinTilde(primero).trim());
    if (!mt && !esTotal) continue;
    const resto = vals.slice(1);
    const nums = []; let calif = null;
    for (const v of resto) { const n = numero(v); if (n != null) nums.push(n); else if (/^[IDCBA]$/.test(String(v).trim()) && nums.length === 9 && calif == null) calif = String(v).trim(); }
    if (nums.length < 7) continue; // filas del bloque acumulado o incompletas
    const [bruta, generico, populares, suministro, nc, neta, objetivo] = nums;
    const datos = { bruta: r2(bruta), generico: r2(generico), populares: r2(populares), suministro: r2(suministro), nc: r2(nc), neta: r2(neta), objetivo: r2(objetivo), pct: nums[8] ?? null, calificacion: calif, fila: f.num };
    if (esTotal) total = datos;
    else lineas.push({ codigo: `T${Number(mt[1])}`, nombre: mt[2].trim(), ...datos });
  }
  return { periodo, encabezado, lineas, total };
}

/** Lee el archivo según su formato real. */
export function leerReporte(buf) {
  const t = tipoArchivo(buf);
  if (!t) throw new HttpError(422, 'Sube el reporte en Excel (.xls o .xlsx) o en PDF.', { archivo: 'Formato no permitido.' });
  let filas;
  try { filas = t.ext === 'xls' ? leerXls(buf) : t.ext === 'xlsx' ? leerFilas(buf, 'reporte.xlsx') : filasPdf(buf); }
  catch (e) { throw new HttpError(422, `No se pudo leer el archivo: ${e.message}`, { archivo: 'Archivo dañado o con un formato no soportado.' }); }
  return { ...t, ...interpretarReporte(filas) };
}

/** Validaciones del reporte contra el período elegido y los territorios del sistema. errores bloquean la publicación. */
export function validarReporte({ periodo, lineas, total, encabezado }, { periodoElegido, territorios }) {
  const errores = []; const avisos = []; const ok = [];
  const porCodigo = new Map(territorios.map((t) => [t.codigo, t]));
  if (!encabezado) errores.push('No se encontraron los encabezados del reporte (VENTA BRUTA, NOTA CREDITO…). ¿Es el reporte "Logros de Ventas: Territorios"?');
  if (!periodo) errores.push('El archivo no dice el año y el mes ("Año: 2026, Mes: Noviembre").');
  else if (periodo !== periodoElegido) errores.push(`El archivo es de ${nombrePeriodo(periodo)}, pero elegiste ${nombrePeriodo(periodoElegido)}.`);
  if (!lineas.length) errores.push('No se encontró ningún territorio (filas que empiezan con T1, T2…).');
  const vistos = new Map();
  for (const l of lineas) vistos.set(l.codigo, (vistos.get(l.codigo) ?? 0) + 1);
  const dup = [...vistos].filter(([, n]) => n > 1).map(([c]) => c);
  if (dup.length) errores.push(`Territorios repetidos en el archivo: ${dup.join(', ')}.`);
  const ajenos = lineas.filter((l) => !porCodigo.has(l.codigo)).map((l) => l.codigo);
  if (ajenos.length) errores.push(`Territorios que no existen en el sistema: ${ajenos.join(', ')}. Créalos en Territorios y equipos.`);
  const malas = lineas.filter((l) => Math.abs(r2(l.bruta - l.generico - l.populares - l.suministro - l.nc) - l.neta) > 0.01);
  if (malas.length) errores.push(`La venta neta no cuadra en ${malas.map((l) => l.codigo).join(', ')} (bruta − genérico − populares − suministro − nota de crédito).`);
  else if (lineas.length) ok.push(`La venta neta cuadra en las ${lineas.length} filas.`);
  if (total) {
    const campos = ['bruta', 'generico', 'populares', 'suministro', 'nc', 'neta'];
    const difiere = campos.filter((k) => Math.abs(r2(lineas.reduce((s, l) => s + l[k], 0)) - total[k]) > 0.05);
    if (difiere.length) errores.push('La suma de los territorios no es igual a la fila TOTAL GENERAL. Puede faltar una fila.');
    else ok.push('La suma de los territorios es igual a la fila TOTAL GENERAL.');
  } else avisos.push('El archivo no trae la fila TOTAL GENERAL para comprobar la suma.');
  if (lineas.length && !dup.length && !ajenos.length) ok.push(`${lineas.length} territorios reconocidos, sin repetir.`);
  const faltan = territorios.filter((t) => t.estado === 'activo' && !vistos.has(t.codigo)).map((t) => t.codigo);
  if (faltan.length) avisos.push(`No vienen en el archivo: ${faltan.join(', ')}. Se publicarán sin venta este mes.`);
  for (const l of lineas) {
    if (l.neta < 0) avisos.push(`${l.codigo} ${porCodigo.get(l.codigo)?.nombre ?? l.nombre}: venta neta negativa (${l.neta.toLocaleString('es-DO', { minimumFractionDigits: 2 })}).`);
    else if (l.bruta > 0 && l.neta === 0) avisos.push(`${l.codigo} ${porCodigo.get(l.codigo)?.nombre ?? l.nombre}: tiene venta bruta pero la venta neta ética queda en cero.`);
  }
  return { errores, avisos, ok };
}

export function createDesempenoReportes({ data, files, audit, notificar = null }) {
  const activo = (u) => u?.status === 'activo';
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const edita = (u) => activo(u) && EDITAN.includes(u.role);
  const consulta = (u) => activo(u) && CONSULTAN.includes(u.role);
  const noExiste = () => { throw new HttpError(404, 'Ese reporte no existe.'); };

  async function cargar(actor, { periodo, archivo } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cargan reportes.');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo ?? ''))) throw new HttpError(422, 'Elige el mes y el año.', { periodo: 'Elige el mes y el año.' });
    const b64 = String(archivo?.base64 ?? '');
    if (!b64) throw new HttpError(422, 'Elige el archivo del reporte.', { archivo: 'Elige el archivo.' });
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length || buf.length > MAX_ARCHIVO) throw new HttpError(422, 'El archivo debe pesar menos de 10 MB.', { archivo: 'Archivo muy grande o vacío.' });
    const hash = createHash('sha256').update(buf).digest('hex');
    const previos = await data.list('reportesVentas', { periodo });
    const igual = previos.find((r) => r.archivoHash === hash && r.estado !== 'descartado');
    if (igual) throw new HttpError(409, `Este mismo archivo ya se cargó para ${nombrePeriodo(periodo)} (versión ${igual.version}).`, { archivo: 'Archivo repetido.' });
    const leido = leerReporte(buf);
    const territorios = await data.list('territorios');
    const val = validarReporte(leido, { periodoElegido: periodo, territorios });
    const porCodigo = new Map(territorios.map((t) => [t.codigo, t]));
    const clave = await files.put(buf, leido.tipo, actor.id);
    const nombre = String(archivo?.nombre ?? `reporte.${leido.ext}`).replace(/[^\w .()-]/g, '_').slice(0, 160);
    const version = previos.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    const tot = (k) => r2(leido.lineas.reduce((s, l) => s + l[k], 0));
    const resumen = { periodoArchivo: leido.periodo, validaciones: val, lineas: leido.lineas.length,
      totales: { bruta: tot('bruta'), generico: tot('generico'), populares: tot('populares'), suministro: tot('suministro'), nc: tot('nc'), netaEtica: tot('neta'), netaVendedor: r2(tot('bruta') - tot('nc')), objetivoArchivo: tot('objetivo') } };
    const rep = await data.insert('reportesVentas', { periodo, version, estado: 'borrador', archivoNombre: nombre, archivoTipo: leido.tipo, archivoClave: clave, archivoHash: hash, archivoTam: buf.length, resumen, cargadoPor: actor.id });
    const vistos = new Set();
    for (const l of leido.lineas) {
      if (vistos.has(l.codigo)) continue; vistos.add(l.codigo);
      await data.insert('reportesVentasLineas', { reporteId: rep.id, territorioId: porCodigo.get(l.codigo)?.id ?? null, codigo: l.codigo, nombreArchivo: l.nombre.slice(0, 160),
        ventaBruta: l.bruta, generico: l.generico, populares: l.populares, suministro: l.suministro, notaCredito: l.nc, netaEtica: l.neta, netaVendedor: r2(l.bruta - l.nc), objetivoArchivo: l.objetivo, calificacionArchivo: l.calificacion });
    }
    await audit({ actorId: actor.id, action: 'reporte_ventas_cargado', entity: 'reporte_ventas', entityId: rep.id, after: { periodo, version, archivo: nombre, errores: val.errores.length, avisos: val.avisos.length } });
    return ver(actor, rep.id);
  }

  async function ver(actor, id) {
    permitir(consulta(actor), 'Solo la gestión ve los reportes cargados.');
    const r = await data.get('reportesVentas', String(id)); if (!r) noExiste();
    const [lineas, territorios] = await Promise.all([data.list('reportesVentasLineas', { reporteId: r.id }), data.list('territorios')]);
    const porId = new Map(territorios.map((t) => [t.id, t]));
    return { ...r, archivoClave: undefined, archivoHash: undefined, puedeEditar: edita(actor), puedePublicar: edita(actor) && r.estado === 'borrador' && !r.resumen?.validaciones?.errores?.length,
      lineas: lineas.map((l) => ({ ...l, territorio: porId.get(l.territorioId)?.nombre ?? null })).sort(ordenTerritorio) };
  }

  async function listar(actor) {
    permitir(consulta(actor), 'Solo la gestión ve los reportes cargados.');
    const xs = await data.list('reportesVentas');
    return { puedeEditar: edita(actor), items: xs.sort((a, b) => b.periodo.localeCompare(a.periodo) || b.version - a.version).map((r) => ({ ...r, archivoClave: undefined, archivoHash: undefined })) };
  }

  async function publicar(actor, id) {
    permitir(edita(actor), 'Solo la administración o la gerencia publican reportes.');
    const r = await data.get('reportesVentas', String(id)); if (!r) noExiste();
    if (r.estado !== 'borrador') throw new HttpError(409, 'Solo se publica un reporte en revisión.');
    if (r.resumen?.validaciones?.errores?.length) throw new HttpError(409, 'El reporte tiene errores: corrígelos en el archivo y súbelo otra vez.');
    const antes = (await data.list('reportesVentas', { periodo: r.periodo, estado: 'publicado' }))[0];
    if (antes) await data.update('reportesVentas', antes.id, { estado: 'reemplazado' });
    const out = await data.update('reportesVentas', r.id, { estado: 'publicado', publicadoPor: actor.id, publicadoAt: new Date().toISOString() });
    await audit({ actorId: actor.id, action: 'reporte_ventas_publicado', entity: 'reporte_ventas', entityId: r.id, before: antes ? { publicado: antes.id, version: antes.version } : null, after: { periodo: r.periodo, version: r.version } });
    if (notificar) await notificar(r).catch(() => {});
    return { ...out, archivoClave: undefined, archivoHash: undefined };
  }

  async function descartar(actor, id) {
    permitir(edita(actor), 'Solo la administración o la gerencia descartan reportes.');
    const r = await data.get('reportesVentas', String(id)); if (!r) noExiste();
    if (r.estado !== 'borrador') throw new HttpError(409, 'Solo se descarta un reporte en revisión; uno publicado se reemplaza con otra versión.');
    const out = await data.update('reportesVentas', r.id, { estado: 'descartado', descartadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'reporte_ventas_descartado', entity: 'reporte_ventas', entityId: r.id, after: { periodo: r.periodo, version: r.version } });
    return { ...out, archivoClave: undefined, archivoHash: undefined };
  }

  /** Archivo original: solo la gestión. */
  async function original(actor, id) {
    permitir(consulta(actor), 'Solo la gestión descarga los reportes originales.');
    const r = await data.get('reportesVentas', String(id)); if (!r) noExiste();
    const f = await files.get(r.archivoClave); if (!f) throw new HttpError(404, 'No se encontró el archivo original.');
    return { buf: f.buf, tipo: r.archivoTipo, nombre: r.archivoNombre };
  }

  return { cargar, ver, listar, publicar, descartar, original };
}
