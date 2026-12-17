// Proyección de ventas por provincia (Movimiento por territorio).
// Compara lo RECETADO (recetas que cuentan, de promotoras, visitadores y médicos) con lo VENDIDO de verdad en las
// farmacias (vouchers APROBADOS de dependientes y reportes de farmacia aprobados) y proyecta cuánto se puede vender:
// - Seguro: el ritmo de lo vendido (lo que ya se está vendiendo).
// - Potencial: el ritmo de lo recetado (lo que los médicos ya mandaron a comprar). Si se vendió más de lo recetado,
//   el potencial es lo vendido (nunca menos que lo seguro).
// - Por vender: potencial − seguro (recetas que todavía no se ven vendidas en las farmacias de la zona).
// Para comparar peras con peras, todo se valora en cajas × precio del catálogo FERSUAZ. El monto real de los vouchers
// (precio de venta en la farmacia) se muestra aparte. Los vouchers por revisar no cuentan: se muestran como "por confirmar".
// Ritmo diario = total del período ÷ días del período. Semanal ×7, quincenal ×15, mensual ×30.
// Reponer (por farmacia y medicamento): venta proyectada de 30 días − stock esperado (inventario), sin bajar de cero.
import { AuthError as HttpError } from './auth.js';
import { dentroDeZona } from './territorio.js';
import { recetaCuenta } from './comercial.js';
import { ventasDeReportes } from './reportes-farmacia.js';
import { DIVISION } from './datos/division-territorial.js';

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const HORIZONTES = { diaria: 1, semanal: 7, quincenal: 15, mensual: 30 };
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000) + 1;
const sumarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const ultimoDia = (mes) => { const [y, m] = mes.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

/** Período base: el mes (hasta hoy si es el mes en curso) o los últimos 30 o 90 días. */
export function periodoBase({ base = 'mes', mes, hoy }) {
  if (base === '30' || base === '90') { const fin = hoy; const ini = sumarDias(fin, -(Number(base) - 1)); return { ini, fin, dias: Number(base) }; }
  const ini = `${mes}-01`; const fin = ultimoDia(mes) < hoy ? ultimoDia(mes) : hoy;
  if (fin < ini) return { ini, fin: ini, dias: 0 }; // mes futuro
  return { ini, fin, dias: diasEntre(ini, fin) };
}
/** Proyección de un total del período a cada horizonte. */
export function proyectar(total, dias) {
  const ritmo = dias > 0 ? total / dias : 0;
  return Object.fromEntries(Object.entries(HORIZONTES).map(([k, n]) => [k, r2(ritmo * n)]));
}

/**
 * Pura. recetas: [{ provincia, municipio, items:[{ medicamentoId, cajas|unidades }] }] (ya filtradas por período y zona).
 * ventas: [{ farmaciaId, estado, items:[{ medicamentoId, cajas|cantidad, cantidad, monto }] }] con su farmacia en `farmacias`.
 * precios: Map(medicamentoId → precio de catálogo). stock(farmaciaId, medicamentoId) → unidades o null.
 */
export function calcularProyeccion({ recetas = [], ventas = [], farmacias = new Map(), precios = new Map(), nombres = new Map(), provincias = [], dias, stock = () => null }) {
  const P = new Map(provincias.map((p) => [p, { provincia: p, recetas: 0, recetadas: 0, volumenRecetado: 0, vendidas: 0, volumenVendido: 0, montoReal: 0, porConfirmar: 0, farmacias: new Set(), meds: new Map(), fars: new Map() }]));
  const prov = (p) => { if (!P.has(p)) P.set(p, { provincia: p, recetas: 0, recetadas: 0, volumenRecetado: 0, vendidas: 0, volumenVendido: 0, montoReal: 0, porConfirmar: 0, farmacias: new Set(), meds: new Map(), fars: new Map() }); return P.get(p); };
  const med = (x, id) => { if (!x.meds.has(id)) x.meds.set(id, { medicamentoId: id, medicamento: nombres.get(id) ?? 'Medicamento', precio: precios.get(id) ?? 0, recetadas: 0, volumenRecetado: 0, vendidas: 0, volumenVendido: 0, montoReal: 0 }); return x.meds.get(id); };
  for (const r of recetas) {
    const x = prov(r.provincia); x.recetas++;
    for (const l of r.items ?? []) {
      if (!l.medicamentoId) continue;
      const c = Number(l.cajas ?? l.unidades) || 0; const v = c * (precios.get(l.medicamentoId) ?? 0);
      x.recetadas += c; x.volumenRecetado += v; const m = med(x, l.medicamentoId); m.recetadas += c; m.volumenRecetado += v;
    }
  }
  for (const s of ventas) {
    const f = farmacias.get(s.farmaciaId); if (!f) continue;
    const x = prov(f.provincia);
    if (s.estado !== 'aprobado') { if (s.estado === 'pendiente') x.porConfirmar += (s.items ?? []).reduce((t, l) => t + (Number(l.monto) || 0), 0); continue; }
    x.farmacias.add(f.id);
    const fa = x.fars.get(f.id) ?? { farmaciaId: f.id, farmacia: f.nombre, municipio: f.municipio, vendidas: 0, volumenVendido: 0, montoReal: 0, meds: new Map() };
    for (const l of s.items ?? []) {
      if (!l.medicamentoId) continue;
      const c = Number(l.cajas ?? l.cantidad) || 0; const v = c * (precios.get(l.medicamentoId) ?? 0); const monto = Number(l.monto) || 0;
      x.vendidas += c; x.volumenVendido += v; x.montoReal += monto;
      const m = med(x, l.medicamentoId); m.vendidas += c; m.volumenVendido += v; m.montoReal += monto;
      fa.vendidas += c; fa.volumenVendido += v; fa.montoReal += monto;
      const fm = fa.meds.get(l.medicamentoId) ?? { medicamentoId: l.medicamentoId, medicamento: nombres.get(l.medicamentoId) ?? 'Medicamento', cajas: 0, unidades: 0, volumen: 0 };
      fm.cajas += c; fm.unidades += Number(l.cantidad) || 0; fm.volumen += v; fa.meds.set(l.medicamentoId, fm);
    }
    x.fars.set(f.id, fa);
  }
  const conProy = (seguro, recetado) => ({ seguro: proyectar(seguro, dias), potencial: proyectar(Math.max(seguro, recetado), dias), porVender: proyectar(Math.max(0, recetado - seguro), dias) });
  const porProvincia = [...P.values()].map((x) => {
    const medicamentos = [...x.meds.values()].map((m) => ({ ...m, volumenRecetado: r2(m.volumenRecetado), volumenVendido: r2(m.volumenVendido), montoReal: r2(m.montoReal),
      brechaCajas: Math.max(0, m.recetadas - m.vendidas), brechaVolumen: r2(Math.max(0, m.volumenRecetado - m.volumenVendido)), ...conProy(m.volumenVendido, m.volumenRecetado) }))
      .sort((a, b) => b.volumenRecetado + b.volumenVendido - (a.volumenRecetado + a.volumenVendido));
    const farmaciasD = [...x.fars.values()].map((fa) => {
      const meds = [...fa.meds.values()].map((fm) => {
        const proy30 = dias > 0 ? (fm.unidades / dias) * 30 : 0; const st = stock(fa.farmaciaId, fm.medicamentoId);
        return { ...fm, volumen: r2(fm.volumen), proyeccionMensual: Math.ceil(proy30), stock: st, sinConteo: st == null, reponer: Math.max(0, Math.ceil(proy30 - (st ?? 0))) };
      }).sort((a, b) => b.volumen - a.volumen);
      return { farmaciaId: fa.farmaciaId, farmacia: fa.farmacia, municipio: fa.municipio, vendidas: fa.vendidas, volumenVendido: r2(fa.volumenVendido), montoReal: r2(fa.montoReal),
        reponerUnidades: meds.reduce((t, m) => t + m.reponer, 0), reponerVolumen: r2(meds.reduce((t, m) => t + (m.cajas > 0 ? m.reponer * (m.volumen / Math.max(m.unidades, 1)) : 0), 0)), meds, ...conProy(fa.volumenVendido, 0) };
    }).sort((a, b) => b.volumenVendido - a.volumenVendido);
    return { provincia: x.provincia, recetas: x.recetas, recetadas: x.recetadas, volumenRecetado: r2(x.volumenRecetado), vendidas: x.vendidas, volumenVendido: r2(x.volumenVendido), montoReal: r2(x.montoReal),
      porConfirmar: r2(x.porConfirmar), farmaciasConVenta: x.farmacias.size, conversion: x.volumenRecetado > 0 ? Math.round((x.volumenVendido / x.volumenRecetado) * 1000) / 10 : null,
      brechaVolumen: r2(Math.max(0, x.volumenRecetado - x.volumenVendido)), ...conProy(x.volumenVendido, x.volumenRecetado), medicamentos, farmacias: farmaciasD };
  }).sort((a, b) => b.potencial.mensual - a.potencial.mensual || a.provincia.localeCompare(b.provincia, 'es'));
  const suma = (k) => r2(porProvincia.reduce((t, x) => t + x[k], 0));
  const tot = { recetas: porProvincia.reduce((t, x) => t + x.recetas, 0), recetadas: porProvincia.reduce((t, x) => t + x.recetadas, 0), volumenRecetado: suma('volumenRecetado'), vendidas: porProvincia.reduce((t, x) => t + x.vendidas, 0),
    volumenVendido: suma('volumenVendido'), montoReal: suma('montoReal'), porConfirmar: suma('porConfirmar') };
  return { porProvincia, totales: { ...tot, conversion: tot.volumenRecetado > 0 ? Math.round((tot.volumenVendido / tot.volumenRecetado) * 1000) / 10 : null, ...conProy(tot.volumenVendido, tot.volumenRecetado) } };
}

export function createProyeccion({ data, users, stockMapa = async () => () => null, hoy }) {
  const GESTION = ['administrador', 'gerencia', 'supervisor', 'finanzas'];
  async function reporte(actor, { mes, base = 'mes', provincia, vendedorId } = {}) {
    const gestion = actor?.status === 'activo' && GESTION.includes(actor.role);
    if (!gestion && !(actor?.status === 'activo' && actor.role === 'representante')) throw new HttpError(403, 'No tienes permiso para ver esta proyección.');
    if (!['mes', '30', '90'].includes(base)) throw new HttpError(422, 'Elige el período base.');
    if (base === 'mes' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes))) throw new HttpError(422, 'Elige el mes.', { mes: 'Mes no válido.' });
    const h = hoy();
    const per = periodoBase({ base, mes, hoy: h });
    const us = await users.listUsers();
    // Vendedor elegido (o el propio representante): su zona y los clientes (farmacias) de esa zona.
    const repId = gestion ? (vendedorId || null) : actor.id;
    const zona = repId ? (await data.list('zonas', { representanteId: repId }))[0] ?? null : null;
    const vendedor = repId ? us.find((u) => u.id === repId) : null;
    if (repId && (!vendedor || vendedor.role !== 'representante')) throw new HttpError(404, 'Ese vendedor no existe.');
    if (repId && !zona?.provincias?.length) return { ...per, base, mes: mes ?? null, vendedor: { id: repId, nombre: vendedor.fullName, sinZona: true }, porProvincia: [], totales: null, provincias: [] };
    if (zona && provincia && !zona.provincias.includes(provincia)) throw new HttpError(403, 'Esa provincia no es de la zona elegida.');
    const fuera = new Set(zona?.excluidos ?? []);
    const enZona = (p, m) => !zona || dentroDeZona(zona, p, m);
    const enFiltro = (p, m) => enZona(p, m) && (!provincia || p === provincia);
    const meds = await data.list('medicamentos');
    const precios = new Map(meds.map((m) => [m.id, Number(m.precio) || 0]));
    const nombres = new Map(meds.map((m) => [m.id, m.presentacion ? `${m.nombre}, ${m.presentacion}` : m.nombre]));
    const farmacias = new Map((await data.list('farmacias')).filter((f) => !fuera.has(f.id) && enFiltro(f.provincia, f.municipio)).map((f) => [f.id, f]));
    const enPeriodo = (iso) => ISO.test(String(iso ?? '').slice(0, 10)) && String(iso).slice(0, 10) >= per.ini && String(iso).slice(0, 10) <= per.fin;
    const recetas = (await data.list('recetas', { fecha: { desde: per.ini, hasta: per.fin } })).filter((r) => recetaCuenta(r) && enPeriodo(r.fecha) && enFiltro(r.provincia, r.municipio));
    const farDeDep = new Map(us.filter((u) => u.farmaciaId).map((u) => [u.id, u.farmaciaId]));
    const ventas = [...(await data.list('vouchers', { fecha: { desde: per.ini, hasta: per.fin } })), ...(await ventasDeReportes(data))].filter((v) => enPeriodo(v.fecha) && !['rechazado', 'anulado'].includes(v.estado))
      .map((v) => ({ ...v, farmaciaId: farDeDep.get(v.dependienteId) ?? v.farmaciaId }));
    // Todas las provincias del país (o las de la zona elegida), aunque no tengan movimiento.
    const provincias = Object.keys(DIVISION).filter((p) => (!zona || zona.provincias.includes(p)) && (!provincia || p === provincia));
    const out = calcularProyeccion({ recetas, ventas, farmacias, precios, nombres, provincias, dias: per.dias, stock: await stockMapa() });
    const vendedores = gestion ? us.filter((u) => u.status === 'activo' && u.role === 'representante' && ['Vendedor', 'PVC'].includes(u.position)).map((u) => ({ id: u.id, nombre: u.fullName, posicion: u.position })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) : [];
    return { ...per, base, mes: mes ?? null, hoy: h, provincia: provincia || null, vendedor: vendedor ? { id: vendedor.id, nombre: vendedor.fullName, posicion: vendedor.position, provincias: zona.provincias } : null, vendedores, ...out };
  }
  return { reporte };
}
