import { createPagosExcluidos } from './pagos-excluidos.js';
// Reportes de ventas de farmacia. Una dependiente ligada a una farmacia del catálogo sube las páginas del reporte
// de un período (desde y hasta) con el monto total de medicamentos FERSUAZ. La revisión (supervisión, finanzas,
// gerencia o administración) lo aprueba con ese monto o con uno corregido (con motivo), o lo rechaza con motivo.
// FERSUAZ le paga el monto aprobado a la FARMACIA, no a la dependiente: no suma a su comisión de vouchers.
// Un reporte aprobado no se borra ni se cambia; el pago se registra una vez en la misma fila.
import { createHash } from 'node:crypto';
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { normalizeName } from './validation.js';
import { guardarAdjunto } from './adjuntos.js';
import { buscarRepetida, textoRepetida, esHuella, esDhash } from './fotos.js';
import { esFechaISO, hoyRD } from './periodos.js';
import { enmascarar, BANCOS_MEDICO, TIPOS_CUENTA } from './banco.js';
import { filasPdf, tipoArchivo, MAX_ARCHIVO } from './desempeno-reportes.js';
import { leerFilas } from './hojas.js';
import { leerXls } from './xls.js';
import { medicamentosEnFilas, medicamentoEnTexto, juntarLineas } from './lectura-medicamentos.js';

export const MAX_PAGINAS = 10;
const ES_HOJA = /spreadsheet|ms-excel|text\/csv/;
/** Tipo de un archivo de reporte del encargado: Excel (.xlsx, .xls), CSV o PDF. null si es otro. */
export function tipoReporte(buf, nombre = '') {
  const t = tipoArchivo(buf);
  if (t) return t;
  if (/\.csv$/i.test(nombre) && !buf.subarray(0, 512).includes(0)) return { tipo: 'text/csv', ext: 'csv' };
  return null;
}
/** Filas de texto de un Excel, CSV o PDF con texto (las de un PDF escaneado salen vacías). */
export function filasDeArchivo(buf, tipo) {
  if (tipo === 'application/vnd.ms-excel') return leerXls(buf);
  if (/spreadsheet/.test(tipo)) return leerFilas(buf, 'reporte.xlsx');
  if (tipo === 'text/csv') return leerFilas(buf, 'reporte.csv');
  if (tipo === 'application/pdf') return filasPdf(buf);
  return [];
}
export const MAX_DIAS = 93;
export const MAX_MONTO = 10_000_000;
const REVISAN = ['administrador', 'gerencia', 'supervisor', 'finanzas'];
// El pago a la farmacia lo registra finanzas (la administración puede hacerlo como respaldo).
const PAGAN = ['finanzas', 'administrador'];

const r2 = (n) => Math.round(Number(n) * 100) / 100;
/**
 * Reportes de farmacia APROBADOS con medicamentos, como ventas de esa farmacia (mismo formato que un voucher:
 * dependienteId = quien lo cargó, ligada a la farmacia). Fecha = último día del reporte. Suman a rankings e inventario.
 */
export async function ventasDeReportes(data) {
  return (await data.list('reportesFarmacia')).filter((r) => r.estado === 'aprobado' && (r.items ?? []).length)
    .map((r) => ({ id: `rf-${r.id}`, fuente: 'reporte', reporteId: r.id, dependienteId: r.cargadoPor, farmaciaId: r.farmaciaId, fecha: r.hasta, estado: 'aprobado', items: r.items, total: Number(r.itemsTotal) || 0 }));
}
/** "48,350.00", "RD$ 48350" o 48350 → 48350; null si no es un monto válido. */
export function leerMonto(v) {
  const t = String(v ?? '').replace(/RD\$|\s|,/gi, '');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const n = r2(t);
  return n > 0 && n <= MAX_MONTO ? n : null;
}
const dias = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1;
/** Días que dos períodos tienen en común (0 si no se cruzan). */
export function diasCruzados(a, b) {
  const ini = a.desde > b.desde ? a.desde : b.desde; const fin = a.hasta < b.hasta ? a.hasta : b.hasta;
  return ini <= fin ? dias(ini, fin) : 0;
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaTxt = (f) => `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]} de ${f.slice(0, 4)}`;
const diaSiguiente = (f) => new Date(Date.parse(`${f}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
/** Pura. Primer reporte vigente (no rechazado ni anulado) de la misma farmacia que comparte algún día con `r`, o null. */
export function reporteQueSeCruza(r, reportes) {
  return reportes.filter((x) => x.id !== r.id && x.farmaciaId === r.farmaciaId && !['rechazado', 'anulado'].includes(x.estado) && diasCruzados(x, r) > 0)
    .sort((a, b) => (a.estado === 'aprobado' ? 0 : 1) - (b.estado === 'aprobado' ? 0 : 1) || b.hasta.localeCompare(a.hasta))[0] ?? null;
}
/** Texto para quien carga o revisa: qué reporte ya cubre esos días y desde cuándo puede empezar el nuevo. */
export function textoCruce(x) {
  return `Ya hay un reporte de esta farmacia del ${fechaTxt(x.desde)} al ${fechaTxt(x.hasta)} (${x.estado === 'aprobado' ? 'aprobado' : 'por revisar'}). Los mismos días no se pueden pagar dos veces: este reporte debe empezar el ${fechaTxt(diaSiguiente(x.hasta))} o después.`;
}

/** % de comisión que se paga a la farmacia sobre lo que reporta (si la gestión no lo cambia, 10 %). */
export const COMISION_FARMACIA_INICIAL = 10;
export const CLAVE_COMISION_FARMACIA = 'comision_reportes_farmacia';
/** Comisión de un reporte aprobado: la guardada al aprobarlo o, si es de antes, el monto aprobado × el % actual. */
export function comisionReporte(r, pctActual = COMISION_FARMACIA_INICIAL) {
  const pct = r.comisionPct != null ? Number(r.comisionPct) : Number(pctActual);
  const base = Number(r.montoAprobado) || 0;
  const comision = r.montoComision != null ? Number(r.montoComision) : Math.round(base * pct) / 100;
  return { ventas: Math.round(base * 100) / 100, pct, comision: Math.round(comision * 100) / 100 };
}

export function createReportesFarmacia({ data, users, files, audit = async () => {}, notificar = null, cuentaFarmacia = async () => null, lineasVenta = null, lector = null, now = () => new Date() }) {
  const hoy = () => hoyRD(now());
  const activo = (u) => u?.status === STATUS.ACTIVO;
  const revisa = (u) => activo(u) && REVISAN.includes(u.role);
  const paga = (u) => activo(u) && PAGAN.includes(u.role);
  const permitir = (ok, msg = 'No tienes permiso para esta acción.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (e, msg = 'Revisa los campos marcados.') => { throw new HttpError(422, msg, e); };
  const avisar = (userId, aviso) => { if (notificar && userId) Promise.resolve(notificar(userId, aviso)).catch(() => {}); };
  const RD = (n) => `RD$ ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  /** La farmacia de quien carga: la dependiente activa ligada a una farmacia del catálogo. */
  async function farmaciaDe(actor) {
    permitir(activo(actor) && actor.role === 'dependiente' && actor.position === 'Encargado', 'Solo el encargado de la farmacia carga reportes (en PDF o Excel). Los dependientes cargan vouchers.');
    if (!actor.farmaciaId) throw new HttpError(409, 'Tu cuenta todavía no está ligada a una farmacia del catálogo. Pide a la gerencia que la ligue en Solicitudes de cuenta.');
    const f = await data.get('farmacias', actor.farmaciaId);
    if (!f) throw new HttpError(409, 'Tu farmacia ya no está en el catálogo. Pide a la gerencia que lo revise.');
    return f;
  }
  // Cada página se compara como una foto más: contra las páginas de otros reportes y contra los vouchers.
  const paginasRegistradas = async () => {
    const reps = (await data.list('reportesFarmacia')).filter((r) => r.estado !== 'rechazado');
    const out = [];
    for (const r of reps) for (const p of r.paginas ?? []) out.push({ fotoHuella: p.huella, fotoDhash: p.dhash, fecha: r.desde, createdAt: r.createdAt, registradoPor: r.cargadoPor });
    return out;
  };

  const catalogoActivo = async () => (await data.list('medicamentos')).filter((m) => m.activo !== false && m.estado !== 'inactivo' && m.estado !== 'rechazado');
  /** Valida y lee el archivo del encargado: medicamentos FERSUAZ, cantidades y precios. e: errores por campo. */
  async function leerArchivoReporte(adj, e) {
    const nombre = normalizeName(adj?.nombre).slice(0, 120) || 'reporte';
    const buf = Buffer.from(String(adj?.base64 ?? ''), 'base64');
    if (!buf.length) { e.archivo = 'No se pudo leer el archivo.'; return null; }
    if (buf.length > MAX_ARCHIVO) { e.archivo = 'El archivo no puede pasar de 10 MB.'; return null; }
    const t = tipoReporte(buf, nombre);
    if (!t) { e.archivo = 'Sube el reporte en Excel (.xlsx, .xls), CSV o PDF.'; return null; }
    let filas = [];
    try { filas = filasDeArchivo(buf, t.tipo); } catch (err) { e.archivo = /xls antiguo/.test(err.message) ? err.message : 'No pudimos abrir el archivo. Revisa que no esté dañado o con contraseña.'; return null; }
    const items = juntarLineas(medicamentosEnFilas(filas, await catalogoActivo())).map((l) => ({ ...l, forma: 'caja' }));
    const total = r2(items.reduce((s2, l) => s2 + (l.importe ?? (l.precio ?? 0) * l.cantidad), 0));
    return { buf, tipo: t.tipo, nombre, huella: createHash('sha256').update(buf).digest('hex'), items, total, conTexto: filas.some((x) => (x.celdas ?? x).some?.((c) => c)) };
  }
  /** Vista previa para el encargado: lo que el sistema lee del archivo, sin guardar nada. */
  async function leerArchivo(actor, input = {}) {
    await farmaciaDe(actor);
    const e = {}; const a = await leerArchivoReporte(input.archivo, e);
    if (!a) invalido(e);
    return { items: a.items.map(({ medicamentoId, medicamento, cantidad, precio, importe }) => ({ medicamentoId, medicamento, cantidad, precio, importe })), total: a.total, conTexto: a.conTexto, tipo: a.tipo };
  }
  async function crear(actor, input = {}) {
    const f = await farmaciaDe(actor);
    const e = {};
    if (!esFechaISO(input.desde)) e.desde = 'Elige la fecha en que empieza el reporte.';
    if (!esFechaISO(input.hasta)) e.hasta = 'Elige la fecha en que termina el reporte.';
    if (!e.desde && !e.hasta) {
      if (input.hasta < input.desde) e.hasta = 'La fecha final no puede ser antes de la inicial.';
      else if (input.hasta > hoy()) e.hasta = 'El reporte no puede terminar en una fecha futura.';
      // Solo del mes en curso (29/12/2026): los días de un reporte ya cargado no se pueden volver a usar (ver cruce abajo).
      else if (input.desde < `${hoy().slice(0, 7)}-01`) e.desde = `Solo puedes cargar reportes del mes en curso: desde el ${fechaTxt(`${hoy().slice(0, 7)}-01`)}.`;
      else if (dias(input.desde, input.hasta) > MAX_DIAS) e.hasta = `Un reporte cubre como máximo ${MAX_DIAS} días.`;
    }
    // Encargado: uno o varios archivos (Excel, CSV o PDF) que el sistema lee (29/12/2026: sin límite de cantidad).
    // El monto es opcional: si no se escribe sale de lo leído y, si no se leyó nada, lo pone quien revisa al aprobar.
    const entradas = Array.isArray(input.archivos) ? input.archivos : input.archivo ? [input.archivo] : [];
    const archivos = [];
    for (let i = 0; i < entradas.length; i++) {
      const eA = {}; const a = await leerArchivoReporte(entradas[i], eA);
      if (!a) { e.archivo = entradas.length > 1 ? `Archivo ${i + 1} (${normalizeName(entradas[i]?.nombre).slice(0, 80) || 'sin nombre'}): ${eA.archivo}` : eA.archivo; break; }
      archivos.push(a);
    }
    const leidoTotal = r2(archivos.reduce((s2, a) => s2 + (a.total || 0), 0));
    const escrito = input.monto === undefined || input.monto === null || String(input.monto).trim() === '' ? null : leerMonto(input.monto);
    if (escrito == null && input.monto != null && String(input.monto).trim() !== '') e.monto = 'Escribe el monto en números, mayor que cero (por ejemplo 45,250.00), o déjalo en blanco.';
    const monto = escrito ?? (leidoTotal > 0 ? leidoTotal : null);
    // Solo PDF, Excel o CSV: no se aceptan fotos de recetas ni de vouchers como reporte.
    const pags = [];
    if (!archivos.length && !e.archivo) e.archivo = Array.isArray(input.paginas) && input.paginas.length ? 'El reporte se sube en PDF o Excel. No se aceptan fotos de recetas ni de vouchers.' : 'Sube el reporte en PDF o Excel (.xlsx, .xls o CSV).';
    const nota = normalizeName(input.nota).slice(0, 500) || null;
    if (Object.keys(e).length) invalido(e);
    // Fechas que se cruzan con otro reporte de la misma farmacia: no se aceptan (se pagaría dos veces).
    const cruce = reporteQueSeCruza({ farmaciaId: f.id, desde: input.desde, hasta: input.hasta }, (await data.list('reportesFarmacia')).filter((x) => x.farmaciaId === f.id));
    if (cruce) throw new HttpError(409, textoCruce(cruce), { desde: 'Estas fechas se cruzan con otro reporte de la farmacia.' });
    if (archivos.length) {
      // Ningún archivo repetido: ni dentro del mismo envío ni contra reportes ya cargados.
      for (let i = 0; i < archivos.length; i++) for (let j = 0; j < i; j++) if (archivos[i].huella === archivos[j].huella) throw new HttpError(409, `«${archivos[i].nombre}» es el mismo archivo que «${archivos[j].nombre}». Quita uno.`, { archivo: 'Archivo repetido.' });
      const registradas = await paginasRegistradas();
      for (const a of archivos) {
        const rep = buscarRepetida(registradas, { huella: a.huella, dhash: null });
        if (rep) throw new HttpError(409, `«${a.nombre}» ya se cargó: ${textoRepetida(rep, 'reporte', actor.id)}`, { archivo: 'Archivo repetido.' });
      }
      const paginas = [];
      for (const a of archivos) paginas.push({ adjunto: { clave: await files.put(a.buf, a.tipo, actor.id), tipo: a.tipo, tamano: a.buf.length, nombre: a.nombre }, huella: a.huella, dhash: null });
      const todos = juntarLineas(archivos.flatMap((a) => a.items)).map((l) => ({ ...l, forma: 'caja' }));
      const { lineas, total } = todos.length ? await validarItems(todos) : { lineas: [], total: null };
      const r = await data.insert('reportesFarmacia', { farmaciaId: f.id, cargadoPor: actor.id, desde: input.desde, hasta: input.hasta, paginas,
        montoDeclarado: monto, nota, estado: 'pendiente', ...(lineas.length ? { items: lineas, itemsTotal: total, itemsPor: actor.id } : {}) });
      await audit({ actorId: actor.id, action: 'reporte_farmacia_cargado', entity: 'reporte_farmacia', entityId: r.id, after: { farmaciaId: f.id, desde: r.desde, hasta: r.hasta, monto, archivos: archivos.map((a) => a.nombre), medicamentosLeidos: lineas.length } });
      return r;
    }
    const huellas = pags.map((p) => {
      const huella = esHuella(p?.huella) ? p.huella : createHash('sha256').update(Buffer.from(String(p?.foto?.base64 ?? ''), 'base64')).digest('hex');
      return { huella, dhash: esDhash(p?.dhash) ? p.dhash : null };
    });
    for (let i = 0; i < huellas.length; i++) for (let j = 0; j < i; j++) if (huellas[i].huella === huellas[j].huella) invalido({ paginas: `La página ${i + 1} es la misma foto que la página ${j + 1}.` });
    const registradas = [...await paginasRegistradas(), ...(await data.list('vouchers')).filter((v) => !['anulado', 'rechazado'].includes(v.estado))];
    for (const [i, h] of huellas.entries()) {
      const rep = buscarRepetida(registradas, h);
      if (rep) throw new HttpError(409, `Página ${i + 1}: ${textoRepetida(rep, rep.registro.dependienteId ? 'voucher' : 'reporte', actor.id)}`, { paginas: 'Foto repetida.' });
    }
    const paginas = [];
    for (const [i, p] of pags.entries()) {
      const adj = await guardarAdjunto(files, actor, p?.foto, `reporte-pagina-${i + 1}`);
      paginas.push({ adjunto: adj, huella: huellas[i].huella, dhash: huellas[i].dhash });
    }
    const r = await data.insert('reportesFarmacia', { farmaciaId: f.id, cargadoPor: actor.id, desde: input.desde, hasta: input.hasta, paginas, montoDeclarado: monto, nota, estado: 'pendiente' });
    await audit({ actorId: actor.id, action: 'reporte_farmacia_cargado', entity: 'reporte_farmacia', entityId: r.id, after: { farmaciaId: f.id, desde: r.desde, hasta: r.hasta, monto, paginas: paginas.length } });
    return r;
  }

  /** Avisos para quien revisa: vouchers aprobados de la misma farmacia en el período y reportes que se cruzan. */
  async function avisosDe(r, { reportes, vouchers, depsDe }) {
    // Vouchers aprobados agrupados por dependiente una sola vez por consulta.
    const porDep = vouchers.__porDep ?? (vouchers.__porDep = vouchers.reduce((m, v) => { if (v.estado === 'aprobado') { if (!m.has(v.dependienteId)) m.set(v.dependienteId, []); m.get(v.dependienteId).push(v); } return m; }, new Map()));
    const deps = depsDe.get(r.farmaciaId) ?? new Set();
    const vs = [...deps].flatMap((d) => porDep.get(d) ?? []).filter((v) => v.fecha >= r.desde && v.fecha <= r.hasta);
    const cruzados = reportes.filter((x) => x.id !== r.id && x.farmaciaId === r.farmaciaId && x.estado !== 'rechazado' && diasCruzados(x, r) > 0);
    const out = [];
    if (vs.length) out.push({ tipo: 'vouchers', texto: `La farmacia tiene ${vs.length} voucher(s) aprobado(s) en este período por ${RD(vs.reduce((s, v) => s + Number(v.total), 0))}. Si el reporte los incluye, se pagarían dos veces.`, cantidad: vs.length, total: r2(vs.reduce((s, v) => s + Number(v.total), 0)) });
    for (const x of cruzados) out.push({ tipo: 'reporte', texto: `Se cruza ${diasCruzados(x, r)} día(s) con otro reporte ${x.estado === 'aprobado' ? 'aprobado' : 'por revisar'} de esta farmacia (${x.desde} al ${x.hasta}, ${RD(x.montoAprobado ?? x.montoDeclarado)}).`, reporteId: x.id });
    return out;
  }

  async function listar(actor, filtro = {}) {
    const ve = revisa(actor);
    permitir(ve || (activo(actor) && actor.role === 'dependiente'));
    const [todos, farmacias, us] = await Promise.all([data.list('reportesFarmacia'), data.list('farmacias'), users.listUsers()]);
    let xs = todos;
    if (!ve) { const f = await farmaciaDe(actor); xs = todos.filter((r) => r.farmaciaId === f.id); }
    if (filtro.estado) xs = xs.filter((r) => r.estado === filtro.estado);
    const F = new Map(farmacias.map((f) => [f.id, f])); const N = new Map(us.map((u) => [u.id, u.fullName]));
    // Para los avisos solo importan los vouchers aprobados (antes se leían todos y se recorrían por cada reporte).
    const ctx = ve && xs.some((r) => r.estado === 'pendiente') ? { reportes: todos, vouchers: await data.list('vouchers', { estado: 'aprobado' }), depsDe: us.filter((u) => u.role === 'dependiente' && u.farmaciaId).reduce((m, u) => m.set(u.farmaciaId, (m.get(u.farmaciaId) ?? new Set()).add(u.id)), new Map()) } : null;
    const out = []; const pctAct = await pctComision();
    for (const r of xs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))) {
      const f = F.get(r.farmaciaId);
      const k = r.estado === 'aprobado' ? comisionReporte(r, pctAct) : null;
      out.push({ ...r, paginas: (r.paginas ?? []).map((p) => ({ clave: p.adjunto?.clave ?? null, tipo: p.adjunto?.tipo ?? null, nombre: p.adjunto?.nombre ?? null })),
        farmacia: f?.nombre ?? '', municipio: f?.municipio ?? null, provincia: f?.provincia ?? null, cargadoPorNombre: N.get(r.cargadoPor) ?? '',
        ajustado: r.estado === 'aprobado' && r.montoDeclarado != null && Number(r.montoAprobado) !== Number(r.montoDeclarado), pagado: Boolean(r.pagadoAt),
        comision: k?.comision ?? null, comisionPct: k?.pct ?? (r.estado === 'pendiente' ? pctAct : null),
        avisos: ve && r.estado === 'pendiente' ? await avisosDe(r, ctx) : [] });
    }
    return out;
  }

  /**
   * Medicamentos que movió la farmacia (la revisión los agrega: el reporte de la farmacia es un total).
   * Mismas reglas que un voucher. Solo mientras el reporte está por revisar; al aprobarse quedan fijos.
   */
  async function validarItems(items) {
    const lista = Array.isArray(items) ? items.filter((i) => i && i.medicamentoId) : [];
    if (lista.length > 100) invalido({ items: 'Máximo 100 medicamentos por reporte.' });
    if (!lista.length) return { lineas: [], total: null };
    if (!lineasVenta) throw new HttpError(500, 'No se pueden validar los medicamentos.');
    const { lineas, errores } = await lineasVenta(lista);
    if (Object.keys(errores).length) invalido(errores, 'Revisa los medicamentos marcados.');
    return { lineas, total: r2(lineas.reduce((s, l) => s + Number(l.monto || 0), 0)) };
  }
  /**
   * Lee las páginas del reporte y propone los medicamentos FERSUAZ que encuentra: los PDF con texto se leen aquí;
   * las fotos (o PDF escaneados) solo si la lectura con IA está activa. No guarda nada: la revisión confirma.
   */
  async function leerMedicamentos(actor, id) {
    permitir(revisa(actor), 'Solo la supervisión, finanzas, la gerencia o la administración revisan reportes.');
    const r = await data.get('reportesFarmacia', String(id));
    if (!r) throw new HttpError(404, 'El reporte no existe.');
    const catalogo = (await data.list('medicamentos')).filter((m) => m.activo !== false && m.estado !== 'inactivo' && m.estado !== 'rechazado');
    const lineas = []; let conTexto = 0; let sinLeer = 0; let conIA = 0;
    for (const p of r.paginas ?? []) {
      const f = p.adjunto?.clave ? await files.get(p.adjunto.clave) : null;
      if (!f) { sinLeer++; continue; }
      let encontradas = [];
      if (p.adjunto.tipo === 'application/pdf' || ES_HOJA.test(p.adjunto.tipo)) {
        try { const filas = filasDeArchivo(f.buf, p.adjunto.tipo); if (filas.some((x) => x.celdas.length)) { conTexto++; encontradas = medicamentosEnFilas(filas, catalogo); } } catch { /* PDF escaneado o dañado */ }
      }
      if (!encontradas.length && lector?.activo) {
        try {
          const leido = await lector.leerVentas({ tipo: p.adjunto.tipo, base64: f.buf.toString('base64'), medicamentos: catalogo.map((m) => (m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre)) });
          for (const x of leido.filas ?? []) {
            const m = medicamentoEnTexto(x.medicamento, catalogo); const cant = Math.round(Number(x.unidades));
            if (m && cant > 0) encontradas.push({ medicamentoId: m.id, medicamento: m.nombre, texto: String(x.medicamento).slice(0, 160), cantidad: cant, precio: Number(x.precioUnitario) > 0 ? r2(x.precioUnitario) : null, importe: Number(x.precioUnitario) > 0 ? r2(x.precioUnitario * cant) : null });
          }
          if (encontradas.length) conIA++;
        } catch { /* la IA no pudo leerla */ }
      }
      if (!encontradas.length) sinLeer++;
      lineas.push(...encontradas);
    }
    const items = juntarLineas(lineas).map((l) => ({ ...l, forma: 'caja' }));
    return { items, total: r2(items.reduce((s2, l) => s2 + (l.importe ?? (l.precio ?? 0) * l.cantidad), 0)), paginas: (r.paginas ?? []).length, conTexto, conIA, sinLeer, ia: Boolean(lector?.activo) };
  }
  async function guardarMedicamentos(actor, id, items) {
    permitir(revisa(actor), 'Solo la supervisión, finanzas, la gerencia o la administración revisan reportes.');
    const r = await data.get('reportesFarmacia', String(id));
    if (!r) throw new HttpError(404, 'El reporte no existe.');
    if (r.estado !== 'pendiente') throw new HttpError(409, 'El reporte ya fue revisado: sus medicamentos no se cambian.');
    const { lineas, total } = await validarItems(items);
    const out = await data.update('reportesFarmacia', r.id, { items: lineas, itemsTotal: total, itemsPor: actor.id });
    await audit({ actorId: actor.id, action: 'reporte_farmacia_medicamentos', entity: 'reporte_farmacia', entityId: r.id, before: { items: (r.items ?? []).length, total: r.itemsTotal ?? null }, after: { items: lineas.length, total } });
    return out;
  }
  async function pctComision() {
    const [c] = await data.list('configuracion', { clave: CLAVE_COMISION_FARMACIA });
    const v = Number(c?.valor?.porcentaje);
    return Number.isFinite(v) ? v : COMISION_FARMACIA_INICIAL;
  }
  /** Aprobar (con el monto del reporte o uno corregido, con motivo) o rechazar (con motivo). */
  async function decidir(actor, id, { aprobar, monto, motivo, items } = {}) {
    permitir(revisa(actor), 'Solo la supervisión, finanzas, la gerencia o la administración revisan reportes.');
    const r = await data.get('reportesFarmacia', String(id));
    if (!r) throw new HttpError(404, 'El reporte no existe.');
    if (r.estado !== 'pendiente') throw new HttpError(409, 'Este reporte ya fue revisado.');
    const m = normalizeName(motivo).slice(0, 500);
    let patch;
    if (aprobar) {
      // Los reportes cargados antes de esta regla: no se aprueba uno que comparte días con otro ya aprobado.
      const cruce = reporteQueSeCruza(r, (await data.list('reportesFarmacia')).filter((x) => x.farmaciaId === r.farmaciaId && x.estado === 'aprobado'));
      if (cruce) throw new HttpError(409, `${textoCruce(cruce).replace('este reporte debe empezar', 'para aprobarlo, el reporte debería empezar')} Recházalo o pide uno nuevo con las fechas correctas.`);
      const aprobado = monto === undefined || monto === null || monto === '' ? Number(r.montoDeclarado) : leerMonto(monto);
      if (aprobado == null || !(aprobado > 0)) invalido({ monto: r.montoDeclarado == null ? 'El reporte llegó sin monto: escribe el monto aprobado (mayor que cero).' : 'Escribe el monto aprobado (mayor que cero).' });
      const cambia = aprobado !== Number(r.montoDeclarado);
      const pct = await pctComision();
      patch = { estado: 'aprobado', montoAprobado: aprobado, motivo: m || null, comisionPct: pct, montoComision: Math.round(aprobado * pct) / 100 };
      if (items !== undefined) { const v = await validarItems(items); Object.assign(patch, { items: v.lineas, itemsTotal: v.total, itemsPor: actor.id }); }
    } else {
      patch = { estado: 'rechazado', montoAprobado: null, motivo: m || 'Reporte rechazado por FERSUAZ', comisionPct: null, montoComision: null };
    }
    const out = await data.update('reportesFarmacia', r.id, { ...patch, decididoPor: actor.id, decididoAt: now().toISOString() });
    await audit({ actorId: actor.id, action: `reporte_farmacia_${patch.estado}`, entity: 'reporte_farmacia', entityId: r.id, before: { estado: r.estado, montoDeclarado: r.montoDeclarado }, after: { estado: patch.estado, montoAprobado: patch.montoAprobado, comisionPct: patch.comisionPct, montoComision: patch.montoComision, motivo: patch.motivo } });
    const periodo = `del ${r.desde} al ${r.hasta}`;
    avisar(r.cargadoPor, aprobar
      ? { tipo: 'reporte', titulo: 'Reporte aprobado', texto: `Tu reporte ${periodo} se aprobó por ${RD(patch.montoAprobado)}${r.montoDeclarado != null && patch.montoAprobado !== Number(r.montoDeclarado) ? ` (pusiste ${RD(r.montoDeclarado)})${m ? `: ${m}` : '.'}` : '.'} La comisión para la farmacia es de ${RD(patch.montoComision)} (${patch.comisionPct} %).`, enlace: '#voucher?modo=reporte&sec=mis' }
      : { tipo: 'reporte', titulo: 'Reporte rechazado', texto: `Tu reporte ${periodo} se rechazó: ${m}`, enlace: '#voucher?modo=reporte&sec=mis' });
    return out;
  }

  /** Lo que finanzas necesita para pagar: monto, farmacia y su cuenta (completa). */
  async function paraPagar(actor, id) {
    permitir(paga(actor), 'El pago a la farmacia lo registra finanzas.');
    const r = await data.get('reportesFarmacia', String(id));
    if (!r) throw new HttpError(404, 'El reporte no existe.');
    const f = await data.get('farmacias', r.farmaciaId);
    const c = await cuentaFarmacia(r.farmaciaId);
    const k = comisionReporte(r, await pctComision());
    return { reporte: { id: r.id, desde: r.desde, hasta: r.hasta, monto: k.comision, ventas: k.ventas, pct: k.pct, estado: r.estado, pagado: Boolean(r.pagadoAt) }, farmacia: { id: f?.id, nombre: f?.nombre ?? '' },
      cuenta: c ? { banco: c.banco, bancoNombre: BANCOS_MEDICO[c.banco], tipo: c.tipo, tipoNombre: TIPOS_CUENTA[c.tipo], numero: c.numero, titular: c.titular, identificacion: c.identificacion ?? null } : null };
  }

  /** "Ya pagué": registra el pago a la farmacia una sola vez, con la cuenta usada (enmascarada) y la referencia. */
  async function pagar(actor, id, { referencia } = {}) {
    permitir(paga(actor), 'El pago a la farmacia lo registra finanzas.');
    const r = await data.get('reportesFarmacia', String(id));
    if (!r) throw new HttpError(404, 'El reporte no existe.');
    if (r.estado !== 'aprobado') throw new HttpError(409, 'Solo se pagan reportes aprobados.');
    if (r.pagadoAt) throw new HttpError(409, 'Este reporte ya está pagado.');
    await createPagosExcluidos({ data, audit: async () => {} }).exigirIncluido('farmacia', r.farmaciaId);
    const c = await cuentaFarmacia(r.farmaciaId);
    if (!c) throw new HttpError(409, 'La farmacia no tiene cuenta de banco registrada. Regístrala antes de pagar.');
    const ref = normalizeName(referencia).slice(0, 120) || null;
    const k = comisionReporte(r, await pctComision());
    const out = await data.update('reportesFarmacia', r.id, { montoPagado: k.comision, comisionPct: k.pct, montoComision: k.comision, pagadoAt: now().toISOString(), pagadoPor: actor.id, pagoReferencia: ref, pagoCuenta: { banco: c.banco, tipo: c.tipo, numero: enmascarar(c.numero), titular: c.titular } });
    await audit({ actorId: actor.id, action: 'reporte_farmacia_pagado', entity: 'reporte_farmacia', entityId: r.id, after: { monto: k.comision, ventas: k.ventas, pct: k.pct, referencia: ref, cuenta: enmascarar(c.numero) } });
    avisar(r.cargadoPor, { tipo: 'reporte', titulo: 'Reporte pagado', texto: `FERSUAZ pagó ${RD(k.comision)} de comisión (${k.pct} % de ${RD(k.ventas)}) a la farmacia por el reporte del ${r.desde} al ${r.hasta}${ref ? ` (referencia ${ref})` : ''}.`, enlace: '#voucher?modo=reporte&sec=mis' });
    return out;
  }

  return { pctComision, crear, leerArchivo, listar, decidir, guardarMedicamentos, leerMedicamentos, paraPagar, pagar };
}
