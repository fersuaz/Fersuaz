// KPI de prescripción y venta: qué medicamentos, cuántos y de dónde salen.
// Fuentes (solo aprobadas, que ya traen medicamento, médico y establecimiento verificados en la revisión):
// - Recetas: cajas recetadas y volumen a precio del catálogo.
// - Vouchers de farmacia: cajas vendidas y monto real vendido.
// Se agrupa por provincia, municipio, establecimiento, médico, quién cargó (promotora, visitador, vendedor,
// PVC, dependiente o médico), farmacia y medicamento. Los filtros se combinan entre sí.
import { AuthError as HttpError } from './auth.js';
import { recetaCuenta } from './comercial.js';
import { rangoMeses } from './data.js';
import { memoriaCompartida } from './memoria.js';
import { ventasDeReportes } from './reportes-farmacia.js';

const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
export const DIMENSIONES = ['provincia', 'municipio', 'establecimiento', 'medico', 'cargadoPor', 'farmacia', 'medicamento'];

/**
 * Pura. `lineas`: una por medicamento de cada voucher o receta aprobada, ya con su lugar, médico y quién cargó:
 * { tipo: 'receta'|'voucher', docId, provincia, municipio, establecimientoId, establecimiento, medicoId, medico,
 *   especialidad, cargadoPorId, cargadoPor, rol, farmaciaId, farmacia, medicamentoId, medicamento, cajas, monto }
 * En recetas `monto` es el volumen recetado (cajas × precio del catálogo); en vouchers, lo vendido.
 */
export function agruparKpis(lineas, filtro = {}) {
  const pasa = (l) => (!filtro.fuente || filtro.fuente === 'todos' || (filtro.fuente === 'recetas' ? l.tipo === 'receta' : l.tipo === 'voucher'))
    && (!filtro.provincia || l.provincia === filtro.provincia) && (!filtro.municipio || l.municipio === filtro.municipio)
    && (!filtro.establecimientoId || l.establecimientoId === filtro.establecimientoId) && (!filtro.medicoId || l.medicoId === filtro.medicoId)
    && (!filtro.cargadoPorId || l.cargadoPorId === filtro.cargadoPorId) && (!filtro.farmaciaId || l.farmaciaId === filtro.farmaciaId)
    && (!filtro.medicamentoId || l.medicamentoId === filtro.medicamentoId);
  const xs = lineas.filter(pasa);
  const claveDe = {
    provincia: (l) => [l.provincia, l.provincia, null],
    municipio: (l) => [`${l.provincia}|${l.municipio}`, l.municipio, l.provincia],
    establecimiento: (l) => [l.establecimientoId, l.establecimiento, `${l.municipio}, ${l.provincia}`],
    medico: (l) => [l.medicoId, l.medico, l.especialidad],
    cargadoPor: (l) => [l.cargadoPorId, l.cargadoPor, l.rol],
    farmacia: (l) => [l.farmaciaId, l.farmacia, l.farmaciaId ? `${l.municipio}, ${l.provincia}` : null],
    medicamento: (l) => [l.medicamentoId, l.medicamento, null],
  };
  const grupos = {};
  for (const d of DIMENSIONES) {
    const m = new Map();
    for (const l of xs) {
      const [id, nombre, detalle] = claveDe[d](l);
      if (!id) continue; // p. ej. recetas sin farmacia
      const g = m.get(id) ?? { id, nombre: nombre ?? 'Sin nombre', detalle: detalle ?? null, recetas: new Set(), vouchers: new Set(), cajasRecetadas: 0, volumenRecetado: 0, cajasVendidas: 0, montoVendido: 0, meds: new Map() };
      if (l.tipo === 'receta') { g.recetas.add(l.docId); g.cajasRecetadas += l.cajas; g.volumenRecetado += l.monto; }
      else { g.vouchers.add(l.docId); g.cajasVendidas += l.cajas; g.montoVendido += l.monto; }
      g.meds.set(l.medicamento, (g.meds.get(l.medicamento) ?? 0) + l.cajas);
      m.set(id, g);
    }
    grupos[d] = [...m.values()].map((g) => {
      const top = [...g.meds.entries()].sort((a, b) => b[1] - a[1])[0];
      return { id: g.id, nombre: g.nombre, detalle: g.detalle, recetas: g.recetas.size, vouchers: g.vouchers.size, cajasRecetadas: r2(g.cajasRecetadas), volumenRecetado: r2(g.volumenRecetado),
        cajasVendidas: r2(g.cajasVendidas), montoVendido: r2(g.montoVendido), deficit: r2(Math.max(0, g.montoVendido - g.volumenRecetado)), total: r2(g.volumenRecetado + g.montoVendido), masMovido: d === 'medicamento' ? null : top?.[0] ?? null };
    }).sort((a, b) => b.total - a.total || b.cajasRecetadas + b.cajasVendidas - (a.cajasRecetadas + a.cajasVendidas) || a.nombre.localeCompare(b.nombre, 'es'));
  }
  const suma = (tipo, k) => r2(xs.filter((l) => l.tipo === tipo).reduce((s, l) => s + l[k], 0));
  const totales = {
    recetas: new Set(xs.filter((l) => l.tipo === 'receta').map((l) => l.docId)).size, vouchers: new Set(xs.filter((l) => l.tipo === 'voucher').map((l) => l.docId)).size,
    cajasRecetadas: suma('receta', 'cajas'), volumenRecetado: suma('receta', 'monto'), cajasVendidas: suma('voucher', 'cajas'), montoVendido: suma('voucher', 'monto'),
    deficit: 0,
    medicos: new Set(xs.map((l) => l.medicoId).filter(Boolean)).size, establecimientos: new Set(xs.map((l) => l.establecimientoId).filter(Boolean)).size,
  };
  totales.deficit = r2(Math.max(0, totales.montoVendido - totales.volumenRecetado));
  return { totales, grupos };
}

const clave = (x) => String(x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const vacio = () => ({ recetas: 0, vouchers: 0, cajasRecetadas: 0, volumenRecetado: 0, cajasVendidas: 0, montoVendido: 0, deficit: 0, total: 0, masMovido: null });
/**
 * Pura. Agrega lo vendido por el vendedor (reporte de ventas publicado de cada mes, RD$ por "provincia|municipio")
 * a las provincias, los municipios y los totales, y el déficit de recetas frente a esa venta.
 * Solo se puede repartir por lugar: con un filtro de establecimiento, médico, quién cargó, farmacia o medicamento
 * no aplica (queda en null). Agrega filas para los lugares con venta y sin recetas ni vouchers.
 */
export function aplicarVendedor(res, porLugar, filtro = {}) {
  const aplica = !['establecimientoId', 'medicoId', 'cargadoPorId', 'farmaciaId', 'medicamentoId'].some((k) => filtro[k]);
  const lugares = [...porLugar.entries()].map(([k, monto]) => { const [prov, mun] = k.split('|'); return { prov, mun: mun || null, monto: Number(monto) || 0 }; })
    .filter((x) => x.monto > 0 && (!filtro.provincia || clave(x.prov) === clave(filtro.provincia)) && (!filtro.municipio || clave(x.mun) === clave(filtro.municipio)));
  const poner = (g, monto) => Object.assign(g, { ventaVendedor: r2(monto), deficitVendedor: r2(Math.max(0, monto - g.volumenRecetado)) });
  if (!aplica) {
    for (const d of Object.keys(res.grupos)) for (const g of res.grupos[d]) Object.assign(g, { ventaVendedor: null, deficitVendedor: null });
    Object.assign(res.totales, { ventaVendedor: null, deficitVendedor: null });
    return res;
  }
  const porProv = new Map(); const porMun = new Map();
  for (const x of lugares) {
    const p = porProv.get(clave(x.prov)) ?? { nombre: x.prov, monto: 0 }; p.monto += x.monto; porProv.set(clave(x.prov), p);
    if (x.mun) { const k = `${clave(x.prov)}|${clave(x.mun)}`; const m = porMun.get(k) ?? { prov: x.prov, mun: x.mun, monto: 0 }; m.monto += x.monto; porMun.set(k, m); }
  }
  const usadosP = new Set(); const usadosM = new Set();
  for (const g of res.grupos.provincia ?? []) { const k = clave(g.id); usadosP.add(k); poner(g, porProv.get(k)?.monto ?? 0); }
  for (const g of res.grupos.municipio ?? []) { const k = `${clave(g.detalle)}|${clave(g.nombre)}`; usadosM.add(k); poner(g, porMun.get(k)?.monto ?? 0); }
  for (const [k, p] of porProv) if (!usadosP.has(k)) res.grupos.provincia?.push(poner({ id: p.nombre, nombre: p.nombre, detalle: null, ...vacio() }, p.monto));
  for (const [k, m] of porMun) if (!usadosM.has(k)) res.grupos.municipio?.push(poner({ id: `${m.prov}|${m.mun}`, nombre: m.mun, detalle: m.prov, ...vacio() }, m.monto));
  for (const d of Object.keys(res.grupos)) if (d !== 'provincia' && d !== 'municipio') for (const g of res.grupos[d]) Object.assign(g, { ventaVendedor: null, deficitVendedor: null });
  poner(res.totales, lugares.reduce((s, x) => s + x.monto, 0));
  return res;
}

const siguienteMes = (m) => { const [a, b] = m.split('-').map(Number); return b === 12 ? `${a + 1}-01` : `${a}-${String(b + 1).padStart(2, '0')}`; };

export function createKpis({ data, users, ventaVendedor = null }) {
  const meses = (desde, hasta) => (f) => { const m = String(f).slice(0, 7); return m >= desde && m <= hasta; };
  const ROL = (u) => (!u ? '' : u.role === 'dependiente' ? 'Dependiente' : u.role === 'medico' ? 'Médico' : u.role === 'representante' ? u.position ?? 'Representante' : u.role);
  /** Líneas normalizadas del período (todas las aprobadas, sin filtros de dimensión). */
  const compartir = memoriaCompartida({ data });
  async function lineasDe(desde, hasta) { return structuredClone(await compartir(`lineas|${desde}|${hasta}`, () => lineasDeBase(desde, hasta))); }
  async function lineasDeBase(desde, hasta) {
    const enPeriodo = meses(desde, hasta);
    const [meds, ests, medicos, farmacias, us, recetas, vouchers] = await Promise.all([data.list('medicamentos'), data.list('establecimientos'), data.list('medicos'), data.list('farmacias'), users.listUsers(), data.list('recetas', { fecha: rangoMeses(desde, hasta) }), data.list('vouchers', { fecha: rangoMeses(desde, hasta) })]);
    const M = new Map(meds.map((m) => [m.id, m])); const E = new Map(ests.map((x) => [x.id, x])); const D = new Map(medicos.map((x) => [x.id, x]));
    const F = new Map(farmacias.map((x) => [x.id, x])); const U = new Map(us.map((u) => [u.id, u]));
    const nombreMed = (id, txt) => { const m = M.get(id); return m ? (m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre) : txt ?? 'Medicamento'; };
    const out = [];
    const base = (x, est, prov, mun) => {
      const d = D.get(x.medicoId);
      return { establecimientoId: est?.id ?? null, establecimiento: est?.nombre ?? null, provincia: prov ?? 'Sin provincia', municipio: mun ?? 'Sin municipio',
        medicoId: x.medicoId ?? null, medico: d?.nombre ?? null, especialidad: d?.especialidad ?? null };
    };
    for (const r of recetas.filter((r) => recetaCuenta(r) && enPeriodo(r.fecha))) {
      const est = r.establecimientoId ? E.get(r.establecimientoId) : null;
      const quien = U.get(r.cargadoPor ?? r.promotoraId);
      const b = base(r, est, r.provincia ?? est?.provincia, r.municipio ?? est?.municipio);
      for (const l of r.items ?? []) {
        const cajas = Number(l.cajas ?? l.unidades) || 0;
        out.push({ tipo: 'receta', docId: r.id, ...b, cargadoPorId: quien?.id ?? null, cargadoPor: quien?.fullName ?? null, rol: ROL(quien), farmaciaId: null, farmacia: null,
          medicamentoId: l.medicamentoId, medicamento: nombreMed(l.medicamentoId, l.medicamento), cajas, monto: cajas * (Number(M.get(l.medicamentoId)?.precio) || 0) });
      }
    }
    vouchers.push(...await ventasDeReportes(data)); // reportes de farmacia aprobados, con sus medicamentos
    for (const v of vouchers.filter((v) => v.estado === 'aprobado' && enPeriodo(v.fecha))) {
      const est = v.establecimientoId ? E.get(v.establecimientoId) : null;
      const dep = U.get(v.dependienteId); const far = dep?.farmaciaId ? F.get(dep.farmaciaId) : null;
      const quien = U.get(v.registradoPor ?? v.dependienteId);
      // De dónde sale: el establecimiento donde se prescribió; si no hay, la farmacia.
      const b = base(v, est, est?.provincia ?? far?.provincia, est?.municipio ?? far?.municipio);
      for (const l of v.items ?? []) {
        out.push({ tipo: v.fuente === 'reporte' ? 'reporte de farmacia' : 'voucher', docId: v.id, ...b, cargadoPorId: quien?.id ?? null, cargadoPor: quien?.fullName ?? null, rol: ROL(quien), farmaciaId: far?.id ?? null, farmacia: far?.nombre ?? v.farmacia ?? null,
          medicamentoId: l.medicamentoId, medicamento: nombreMed(l.medicamentoId, l.medicamento), cajas: Number(l.cajas ?? l.cantidad) || 0, monto: Number(l.monto) || 0 });
      }
    }
    return out;
  }
  async function reporte(actor, q = {}) {
    if (!(actor?.status === 'activo' && ['administrador', 'gerencia', 'supervisor', 'finanzas'].includes(actor.role))) throw new HttpError(403, 'No tienes permiso para ver este reporte.');
    const desde = q.desde ?? q.mes; const hasta = q.hasta ?? q.desde ?? q.mes;
    if (!MES.test(String(desde)) || !MES.test(String(hasta))) throw new HttpError(422, 'Elige el período.', { desde: 'Mes no válido.' });
    if (desde > hasta) throw new HttpError(422, 'El mes inicial no puede ser después del final.', { desde: 'Revisa el período.' });
    if (!['todos', 'recetas', 'vouchers', undefined, null, ''].includes(q.fuente)) throw new HttpError(422, 'Fuente no válida.');
    const lineas = await lineasDe(desde, hasta);
    const filtro = { fuente: q.fuente || 'todos', provincia: q.provincia || null, municipio: q.municipio || null, establecimientoId: q.establecimientoId || null, medicoId: q.medicoId || null, cargadoPorId: q.cargadoPorId || null, farmaciaId: q.farmaciaId || null, medicamentoId: q.medicamentoId || null };
    const res = agruparKpis(lineas, filtro);
    // Lo vendido por el vendedor: el reporte de ventas publicado de cada mes del período.
    if (ventaVendedor) {
      const porLugar = new Map(); const sinReporte = [];
      for (let m = desde; m <= hasta; m = siguienteMes(m)) {
        const v = await ventaVendedor(m);
        if (!v?.publicado) { sinReporte.push(m); continue; }
        for (const [k, monto] of v.porLugar) porLugar.set(k, (porLugar.get(k) ?? 0) + monto);
      }
      aplicarVendedor(res, porLugar, filtro);
      res.vendedor = { mesesSinReporte: sinReporte };
    }
    // Opciones de cada filtro: lo que hay en el período (con los demás filtros de lugar aplicados para que se encadenen)
    const ops = agruparKpis(lineas, { fuente: filtro.fuente, provincia: filtro.provincia }).grupos;
    const opciones = Object.fromEntries(DIMENSIONES.map((d) => [d, ops[d].map((g) => ({ id: g.id, nombre: g.nombre, detalle: g.detalle })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))]));
    opciones.provincia = agruparKpis(lineas, { fuente: filtro.fuente }).grupos.provincia.map((g) => ({ id: g.id, nombre: g.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return { desde, hasta, filtro, ...res, opciones };
  }
  return { reporte, lineasDe };
}
