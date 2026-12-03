// Desempeño Comercial: carga de los reportes mensuales "Logros de Ventas: Territorios".
// Acepta el Excel antiguo (.xls) que exporta el sistema de reportes, Excel moderno (.xlsx) y PDF.
// Flujo: cargar (borrador con vista previa y validaciones) → revisar → publicar. Nada se publica con errores.
// Cada carga es una versión; publicar otra del mismo mes deja la anterior como "reemplazado", sin borrarla.
import { createHash } from 'node:crypto';
import { AuthError as HttpError } from './auth.js';
import { leerXls, fechaCreacionXls } from './xls.js';
import { leerFilas } from './hojas.js';
import { lineasPdf } from './pdf-texto.js';
import { EDITAN, CONSULTAN, ordenTerritorio, lugaresDeNombre, faltanEnTerritorio } from './desempeno-territorios.js';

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
export function filasPdf(buf) {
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

const iso = (y, m, d) => { const dt = new Date(Date.UTC(y, m - 1, d)); return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null; };
/** Una fecha escrita en el reporte: "30/11/2026", "2026-11-30" o "30 de noviembre de 2026" (también "al 15 de noviembre del 2026"). */
export function fechaEnTexto(texto) {
  const t = sinTilde(texto).toLowerCase();
  let m = t.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/); if (m) return iso(Number(m[3]), Number(m[2]), Number(m[1]));
  m = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/); if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = t.match(/\b(\d{1,2})\s+de\s+([a-z]+)\s+(?:de|del)\s+(\d{4})\b/); if (m && MESES.includes(m[2])) return iso(Number(m[3]), MESES.indexOf(m[2]) + 1, Number(m[1]));
  return null;
}
/** Mes y año en el nombre del archivo: "Cierre_de_Noviembre_2026.xls" → 2026-11. */
export function periodoDeNombre(nombre) {
  const t = sinTilde(nombre).toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  const m = MESES.findIndex((x) => new RegExp(`\\b${x}\\b`).test(t)); const y = t.match(/\b(20\d{2})\b/);
  return m >= 0 && y ? `${y[1]}-${String(m + 1).padStart(2, '0')}` : null;
}
const ultimoDia = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
/**
 * Fecha del reporte (en el mes se suben reportes diarios con las ventas acumuladas a esa fecha):
 * la que se indique al cargar → la que diga el archivo → hoy, si es el mes en curso → el último día del mes (cierre).
 * Solo cuenta una fecha que caiga dentro del mes del reporte y que no sea futura.
 */
export function fechaDelReporte(periodo, fechaArchivo, { elegida = null, hoy = null } = {}) {
  const valida = (f) => f && f.startsWith(periodo) && (!hoy || f <= hoy);
  if (valida(elegida)) return { dia: elegida, fuente: 'elegida' };
  if (valida(fechaArchivo)) return { dia: fechaArchivo, fuente: 'archivo' };
  if (hoy && hoy.startsWith(periodo)) return { dia: hoy, fuente: 'carga' };
  return { dia: ultimoDia(periodo), fuente: 'cierre' };
}

/**
 * Interpreta las filas del reporte (de cualquier formato). Los valores de cada territorio se leen EN ORDEN
 * (venta bruta, genérico, populares, suministro, nota de crédito, venta neta, objetivo, resultado, %, calificación),
 * porque el Excel exportado corre las columnas cuando falta la calificación.
 */
export function interpretarReporte(filas) {
  let periodo = null; const lineas = []; let total = null; let encabezado = false;
  let fecha = null;
  for (const f of filas) {
    const vals = f.celdas.filter((c) => c !== '' && c != null);
    if (!vals.length) continue;
    const primero = String(vals[0]);
    const mp = sinTilde(vals.join(' ')).match(/a.o:\s*(\d{4}),\s*mes:\s*([a-z]+)/i);
    if (mp && !periodo) { const m = MESES.indexOf(mp[2].toLowerCase()); if (m >= 0) periodo = `${mp[1]}-${String(m + 1).padStart(2, '0')}`; }
    if (/venta\s*bruta/i.test(vals.join(' ')) && /nota\s*credito/i.test(sinTilde(vals.join(' ')))) encabezado = true;
    if (!fecha && !/^\s*T\s*\d/i.test(String(vals[0]))) fecha = fechaEnTexto(vals.filter((v) => typeof v === 'string').join(' '));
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
  return { periodo, encabezado, lineas, total, fecha };
}

/** Lee el archivo según su formato real. */
export function leerReporte(buf) {
  const t = tipoArchivo(buf);
  if (!t) throw new HttpError(422, 'Sube el reporte en Excel (.xls o .xlsx) o en PDF.', { archivo: 'Formato no permitido.' });
  let filas;
  try { filas = t.ext === 'xls' ? leerXls(buf) : t.ext === 'xlsx' ? leerFilas(buf, 'reporte.xlsx') : filasPdf(buf); }
  catch (e) { throw new HttpError(422, `No se pudo leer el archivo: ${e.message}`, { archivo: 'Archivo dañado o con un formato no soportado.' }); }
  return { ...t, ...interpretarReporte(filas), generado: t.ext === 'xls' ? fechaCreacionXls(buf) : null };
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
  // Provincias de los lugares que nombra el reporte (Cotuí y Fantino: Sánchez Ramírez; Rincón y Jima: La Vega).
  for (const l of lineas) {
    const t = porCodigo.get(l.codigo); if (!t) continue;
    const txt = (x) => `${x.texto} (${x.provincia})`;
    if (!(t.lugares ?? []).length) {
      const { nombres } = lugaresDeNombre(l.nombre);
      if (nombres.length) avisos.push(`${l.codigo} no tenía lugares: se le ponen los del reporte, ${nombres.map(txt).join(', ')}.`);
    } else {
      const f = faltanEnTerritorio(l.nombre, t.lugares);
      if (f.length) avisos.push(`${l.codigo} ${t.nombre}: el reporte menciona ${f.map(txt).join(', ')}, que no está en los lugares del territorio. Agrégalo en Territorios y equipos.`);
    }
  }
  for (const l of lineas) {
    if (l.neta < 0) avisos.push(`${l.codigo} ${porCodigo.get(l.codigo)?.nombre ?? l.nombre}: venta neta negativa (${l.neta.toLocaleString('es-DO', { minimumFractionDigits: 2 })}).`);
    else if (l.bruta > 0 && l.neta === 0) avisos.push(`${l.codigo} ${porCodigo.get(l.codigo)?.nombre ?? l.nombre}: tiene venta bruta pero la venta neta ética queda en cero.`);
  }
  return { errores, avisos, ok };
}

export function createDesempenoReportes({ data, files, audit, notificar = null, hoy = () => new Date().toISOString().slice(0, 10) }) {
  const activo = (u) => u?.status === 'activo';
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const edita = (u) => activo(u) && EDITAN.includes(u.role);
  const consulta = (u) => activo(u) && CONSULTAN.includes(u.role);
  const noExiste = () => { throw new HttpError(404, 'Ese reporte no existe.'); };

  async function cargar(actor, { periodo, archivo, fecha } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cargan reportes.');
    if (periodo && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo))) throw new HttpError(422, 'El mes elegido no es válido.', { periodo: 'Mes no válido.' });
    const b64 = String(archivo?.base64 ?? '');
    if (!b64) throw new HttpError(422, 'Elige el archivo del reporte.', { archivo: 'Elige el archivo.' });
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length || buf.length > MAX_ARCHIVO) throw new HttpError(422, 'El archivo debe pesar menos de 10 MB.', { archivo: 'Archivo muy grande o vacío.' });
    const hash = createHash('sha256').update(buf).digest('hex');
    const leido = leerReporte(buf);
    // El mes y el año salen del reporte ("Año: 2026, Mes: Noviembre"); si no los trae, del nombre del archivo.
    const detectado = leido.periodo ?? periodoDeNombre(archivo?.nombre ?? '');
    if (!periodo && !detectado) throw new HttpError(422, 'No se encontró el mes y el año en el archivo. Elígelos y vuelve a cargarlo.', { periodo: 'Elige el mes y el año.' });
    periodo = periodo || detectado;
    if (fecha != null && fecha !== '' && !(/^\d{4}-\d{2}-\d{2}$/.test(String(fecha)) && iso(...String(fecha).split('-').map(Number)) === String(fecha) && String(fecha).startsWith(periodo) && String(fecha) <= hoy())) throw new HttpError(422, `La fecha del reporte debe ser un día de ${nombrePeriodo(periodo)}, hoy o antes.`, { fecha: 'Fecha no válida.' });
    const previos = await data.list('reportesVentas', { periodo });
    const igual = previos.find((r) => r.archivoHash === hash && r.estado !== 'descartado');
    if (igual) throw new HttpError(409, `Este mismo archivo ya se cargó para ${nombrePeriodo(periodo)} (versión ${igual.version}).`, { archivo: 'Archivo repetido.' });
    const territorios = await data.list('territorios');
    const val = validarReporte(leido, { periodoElegido: periodo, territorios });
    const porCodigo = new Map(territorios.map((t) => [t.codigo, t]));
    // Territorio sin lugares: se le ponen los del nombre del reporte, con su provincia.
    for (const l of leido.lineas) {
      const t = porCodigo.get(l.codigo);
      if (!t || (t.lugares ?? []).length) continue;
      const { lugares } = lugaresDeNombre(l.nombre);
      if (!lugares.length) continue;
      await data.update('territorios', t.id, { lugares });
      t.lugares = lugares;
      await audit({ actorId: actor.id, action: 'territorio_lugares_del_reporte', entity: 'territorio', entityId: t.id, before: { lugares: [] }, after: { lugares, nombre: l.nombre } });
    }
    const clave = await files.put(buf, leido.tipo, actor.id);
    const nombre = String(archivo?.nombre ?? `reporte.${leido.ext}`).replace(/[^\w .()-]/g, '_').slice(0, 160);
    const version = previos.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    const tot = (k) => r2(leido.lineas.reduce((s, l) => s + l[k], 0));
    const resumen = { periodoArchivo: leido.periodo, periodoFuente: leido.periodo ? 'archivo' : periodoDeNombre(archivo?.nombre ?? '') === periodo ? 'nombre' : 'elegido', fecha: fechaDelReporte(periodo, leido.fecha, { elegida: fecha || null, hoy: hoy() }), generado: leido.generado ?? null, validaciones: val, lineas: leido.lineas.length,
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
    const diaNuevo = r.resumen?.fecha?.dia; const diaAntes = antes?.resumen?.fecha?.dia;
    if (diaNuevo && diaAntes && diaNuevo < diaAntes) throw new HttpError(409, `Este reporte es del ${diaNuevo.slice(8)} y ya está publicado el del ${diaAntes.slice(8)}: no se puede volver atrás. Si es una corrección, súbelo con la fecha correcta.`);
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
