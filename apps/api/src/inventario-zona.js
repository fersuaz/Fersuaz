// Inventario de las farmacias de cada zona, cruzado con lo que se recetó y lo que se vendió.
// - Stock: el último registro de inventario (conteo de la promotora, el visitador, el vendedor o el PVC de la zona, o
//   una venta de FERSUAZ a la farmacia, que lo sube) menos los vouchers aprobados de los dependientes desde ese registro.
//   Los vouchers son ventas hechas: bajan el stock de verdad.
// - Recetas: indicador aparte. Lo recetado en el municipio es lo que debió venderse. Si se recetó más de lo vendido
//   con voucher y aún queda stock, faltan por vender mín(recetado − vendido, stock): alerta roja.
// - Si un conteo encuentra menos de lo esperado por vouchers, la diferencia se vendió sin voucher.
import { AuthError as HttpError } from './auth.js';
import { dentroDeZona } from './territorio.js';
import { esActivo, cargaRecetas } from './comercial.js';
import { ventasDeReportes } from './reportes-farmacia.js';

export const DIAS_POR_ACTUALIZAR = 7;
const k = (a, b) => `${a}|${b}`;
const norm = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const mismoLugar = (a, b) => norm(a.provincia) === norm(b.provincia) && norm(a.municipio) === norm(b.municipio);
const orden = (p, q) => p.fechaCorte.localeCompare(q.fechaCorte) || String(p.createdAt ?? '').localeCompare(String(q.createdAt ?? ''));

/**
 * Stock de una farmacia y un medicamento. `registros`: inventario de esa farmacia y medicamento; `vendidos(desde, hasta)`:
 * unidades en vouchers aprobados entre esas fechas (desde exclusivo, hasta inclusivo).
 */
export function stockDe(registros, vendidos, hoy) {
  const rs = [...registros].sort(orden);
  const ult = rs.at(-1);
  if (!ult) return null;
  const desde = vendidos(ult.fechaCorte, hoy);
  const esperado = Math.max(0, ult.unidades - desde);
  // Último conteo físico (no una venta) contra lo que se esperaba por vouchers justo antes de él.
  let sinVoucher = 0;
  const iConteo = rs.map((r) => r.fuente !== 'venta').lastIndexOf(true);
  if (iConteo > 0) {
    const ant = rs[iConteo - 1]; const c = rs[iConteo];
    const teorico = Math.max(0, ant.unidades - vendidos(ant.fechaCorte, c.fechaCorte));
    sinVoucher = Math.max(0, teorico - c.unidades);
  }
  const conteo = iConteo >= 0 ? rs[iConteo] : null;
  return { esperado, base: ult.unidades, baseFecha: ult.fechaCorte, vendidosDesde: desde, conteo: conteo ? { unidades: conteo.unidades, fecha: conteo.fechaCorte, por: conteo.registradoPor } : null, sinVoucher };
}

/**
 * Alerta de una zona (municipio) para un medicamento. `farmacias`: [{ id, esperado }]. Reparte lo que falta por vender
 * entre las farmacias con más stock primero.
 */
export function alertaZona({ recetado, vendido, farmacias }) {
  const stock = farmacias.reduce((s, f) => s + (f.esperado ?? 0), 0);
  let falta = Math.max(0, Math.min(recetado - vendido, stock));
  const total = falta;
  const porFarmacia = {};
  for (const f of [...farmacias].sort((a, b) => (b.esperado ?? 0) - (a.esperado ?? 0))) { const x = Math.min(f.esperado ?? 0, falta); porFarmacia[f.id] = x; falta -= x; }
  return { recetado, vendido, stock, falta: total, estado: total > 0 ? 'alerta' : 'ok', porFarmacia };
}

export function createInventarioZona({ data, users, audit, hoy }) {
  const GESTION = ['administrador', 'gerencia', 'supervisor'];
  const esGestion = (u) => esActivo(u) && GESTION.includes(u.role);
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (f) => { throw new HttpError(422, 'Revisa los campos marcados.', f); };

  async function zonaDe(actor) { return (await data.list('zonas', { representanteId: actor.id }))[0] ?? null; }
  /** Farmacias que el actor puede ver y contar: las de su zona (representantes) o todas (gestión). */
  async function farmaciasVisibles(actor, { provincia, municipio } = {}) {
    let fs = (await data.list('farmacias')).filter((f) => f.estado !== 'inactiva' && f.estado !== 'rechazada');
    if (!esGestion(actor)) {
      permitir(cargaRecetas(actor), 'Solo los representantes de la zona y la gestión ven este inventario.');
      const z = await zonaDe(actor);
      if (!z?.provincias?.length) return [];
      fs = fs.filter((f) => dentroDeZona(z, f.provincia, f.municipio));
    }
    if (provincia) fs = fs.filter((f) => norm(f.provincia) === norm(provincia));
    if (municipio) fs = fs.filter((f) => norm(f.municipio) === norm(municipio));
    return fs;
  }

  async function contar(actor, { farmaciaId, fecha, items } = {}) {
    permitir(esGestion(actor) || cargaRecetas(actor), 'Solo los representantes de la zona y la gestión actualizan el inventario.');
    const f = farmaciaId && (await data.get('farmacias', String(farmaciaId)));
    if (!f) invalido({ farmaciaId: 'Elige la farmacia.' });
    if (!esGestion(actor)) { const z = await zonaDe(actor); permitir(z && dentroDeZona(z, f.provincia, f.municipio), 'Esa farmacia no está en tu zona.'); }
    const dia = fecha ?? hoy();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia > hoy()) invalido({ fecha: 'Elige una fecha válida, hoy o antes.' });
    const lista = Array.isArray(items) ? items : [];
    if (!lista.length || lista.length > 200) invalido({ items: 'Escribe al menos un medicamento.' });
    const meds = new Map((await data.list('medicamentos')).filter((m) => m.activo !== false).map((m) => [m.id, m]));
    const e = {}; const ok = [];
    lista.forEach((it, i) => {
      if (it?.unidades === '' || it?.unidades == null) return;
      const u = Number(it.unidades);
      if (!meds.has(it.medicamentoId)) e[`items.${i}.medicamentoId`] = 'Ese medicamento no está en el catálogo.';
      else if (!Number.isInteger(u) || u < 0 || u > 100000) e[`items.${i}.unidades`] = 'Escribe las unidades que hay hoy (0 o más).';
      else ok.push({ medicamentoId: it.medicamentoId, unidades: u });
    });
    if (Object.keys(e).length) invalido(e);
    if (!ok.length) invalido({ items: 'Escribe las unidades de al menos un medicamento.' });
    const out = [];
    for (const x of ok) out.push(await data.insert('inventario', { farmaciaId: f.id, medicamentoId: x.medicamentoId, unidades: x.unidades, fechaCorte: dia, registradoPor: actor.id, fuente: 'conteo' }));
    await audit({ actorId: actor.id, action: 'inventario_contado', entity: 'farmacia', entityId: f.id, after: { fecha: dia, items: ok.length } });
    return { guardados: out.length };
  }

  /** Lo que se usa en la vista: por farmacia y medicamento, y la alerta del municipio. */
  async function vista(actor, { mes, provincia, municipio } = {}) {
    const m = /^\d{4}-\d{2}$/.test(String(mes ?? '')) ? mes : hoy().slice(0, 7);
    const fs = await farmaciasVisibles(actor, { provincia, municipio });
    const [inv, vouchers, recetas, medsAll, ventas, us] = await Promise.all([data.list('inventario'), data.list('vouchers'), data.list('recetas'), data.list('medicamentos'), data.list('ventasFarmacia').catch(() => []), users.listUsers()]);
    const nombre = Object.fromEntries(us.map((u) => [u.id, { nombre: u.fullName, posicion: u.position ?? (u.role === 'representante' ? null : u.role) }]));
    const farmaciaDeDep = Object.fromEntries(us.filter((u) => u.farmaciaId).map((u) => [u.id, u.farmaciaId]));
    const meds = new Map(medsAll.map((x) => [x.id, x]));
    const ids = new Set(fs.map((f) => f.id));
    // Vouchers aprobados por farmacia y medicamento, con su fecha.
    const vend = new Map();
    for (const v of [...vouchers, ...(await ventasDeReportes(data))]) { // los reportes de farmacia aprobados también bajan el stock
      if (v.estado !== 'aprobado') continue;
      const fid = farmaciaDeDep[v.dependienteId] ?? v.farmaciaId; if (!fid || !ids.has(fid)) continue;
      for (const l of v.items ?? []) { if (!l.medicamentoId) continue; const key = k(fid, l.medicamentoId); const a = vend.get(key) ?? []; a.push({ fecha: v.fecha, unidades: Number(l.cantidad) || 0 }); vend.set(key, a); }
    }
    const vendidos = (fid, mid) => (desde, hasta) => (vend.get(k(fid, mid)) ?? []).filter((x) => x.fecha > desde && x.fecha <= hasta).reduce((s, x) => s + x.unidades, 0);
    const delMes = (fid, mid) => (vend.get(k(fid, mid)) ?? []).filter((x) => String(x.fecha).startsWith(m)).reduce((s, x) => s + x.unidades, 0);
    const colocado = (fid, mid) => ventas.filter((x) => x.farmaciaId === fid && x.medicamentoId === mid && String(x.fecha).startsWith(m)).reduce((s, x) => s + (Number(x.unidades) || 0), 0);
    // Recetado por municipio y medicamento en el mes (aprobadas y en revisión: es aviso de operación).
    const rec = new Map();
    for (const r of recetas) {
      if (r.estado === 'rechazada' || !String(r.fecha).startsWith(m)) continue;
      for (const it of r.items ?? []) { const key = k(`${norm(r.provincia)}/${norm(r.municipio)}`, it.medicamentoId); rec.set(key, (rec.get(key) ?? 0) + (Number(it.cajas ?? it.unidades) || 0)); }
    }
    const invPor = new Map(); for (const x of inv) { if (!ids.has(x.farmaciaId)) continue; const key = k(x.farmaciaId, x.medicamentoId); const a = invPor.get(key) ?? []; a.push(x); invPor.set(key, a); }
    const lugarK = (f) => `${norm(f.provincia)}/${norm(f.municipio)}`;
    const hoyD = hoy();
    const filas = fs.map((f) => {
      const medIds = new Set([...invPor.keys()].filter((x) => x.startsWith(`${f.id}|`)).map((x) => x.split('|')[1]));
      for (const key of rec.keys()) if (key.startsWith(`${lugarK(f)}|`)) medIds.add(key.split('|')[1]);
      for (const key of vend.keys()) if (key.startsWith(`${f.id}|`)) medIds.add(key.split('|')[1]);
      const items = [...medIds].filter((id) => meds.has(id)).map((id) => {
        const st = stockDe(invPor.get(k(f.id, id)) ?? [], vendidos(f.id, id), hoyD);
        return { medicamentoId: id, medicamento: meds.get(id).nombre, stock: st?.esperado ?? null, conteo: st?.conteo ? { ...st.conteo, porNombre: nombre[st.conteo.por]?.nombre ?? '', porPosicion: nombre[st.conteo.por]?.posicion ?? '' } : null,
          sinVoucher: st?.sinVoucher ?? 0, vendidoMes: delMes(f.id, id), colocadoMes: colocado(f.id, id), recetadoZona: rec.get(k(lugarK(f), id)) ?? 0 };
      }).sort((a, b) => a.medicamento.localeCompare(b.medicamento, 'es'));
      const ultimo = items.map((x) => x.conteo?.fecha).filter(Boolean).sort().at(-1) ?? null;
      const dias = ultimo ? Math.round((new Date(`${hoyD}T12:00:00Z`) - new Date(`${ultimo}T12:00:00Z`)) / 86400000) : null;
      return { id: f.id, nombre: f.nombre, provincia: f.provincia, municipio: f.municipio, sector: f.sector ?? null, direccion: f.direccion ?? null, items, ultimoConteo: ultimo, diasSinContar: dias, porActualizar: dias == null || dias >= DIAS_POR_ACTUALIZAR };
    });
    // Alerta por municipio y medicamento; cada farmacia recibe su parte de lo que falta por vender.
    const zonas = new Map();
    for (const f of filas) for (const it of f.items) {
      const key = k(lugarK(f), it.medicamentoId);
      const z = zonas.get(key) ?? { provincia: f.provincia, municipio: f.municipio, medicamentoId: it.medicamentoId, medicamento: it.medicamento, recetado: it.recetadoZona, vendido: 0, farmacias: [], sinVoucher: 0, colocado: 0 };
      z.vendido += it.vendidoMes; z.sinVoucher += it.sinVoucher; z.colocado += it.colocadoMes; z.farmacias.push({ id: f.id, esperado: it.stock ?? 0 }); zonas.set(key, z);
    }
    const alertas = [...zonas.values()].map((z) => ({ ...z, ...alertaZona(z), farmacias: undefined })).sort((a, b) => b.falta - a.falta || b.recetado - a.recetado);
    for (const f of filas) for (const it of f.items) { const a = alertas.find((x) => x.medicamentoId === it.medicamentoId && norm(x.municipio) === norm(f.municipio) && norm(x.provincia) === norm(f.provincia)); it.faltaPorVender = a?.porFarmacia?.[f.id] ?? 0; it.alerta = it.faltaPorVender > 0 ? 'alerta' : 'ok'; }
    return { mes: m, farmacias: filas, alertas: alertas.map(({ porFarmacia, ...x }) => x), diasPorActualizar: DIAS_POR_ACTUALIZAR };
  }

  return { contar, vista, farmaciasVisibles };
}
