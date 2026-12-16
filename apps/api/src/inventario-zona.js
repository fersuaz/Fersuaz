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

/** "Queda poco": 25 % o menos de lo que tenía la farmacia después de colocarle (aprobado por la gerencia). */
export const UMBRAL_POCO = 0.25;
const despues = (x, fecha, ts) => !fecha || String(x.fecha ?? x.fechaCorte) > fecha || (String(x.fecha ?? x.fechaCorte) === fecha && String(x.createdAt ?? '') > String(ts ?? ''));

/**
 * Lo que tiene una farmacia de un medicamento desde su último conteo.
 * `registros`: inventario (conteos y ventas); `ventas`: lo que le colocó FERSUAZ (ventasFarmacia);
 * `vouchers`: [{ fecha, unidades }] vendidos con voucher aprobado.
 * inicial = lo que había en el último conteo + lo colocado desde entonces; deberia = inicial − vouchers.
 */
export function situacion({ registros = [], ventas = [], vouchers = [] }) {
  const conteos = registros.filter((r) => r.fuente !== 'venta').sort(orden);
  const c = conteos.at(-1) ?? null;
  const base = c ? Number(c.unidades) || 0 : 0;
  const desde = c?.fechaCorte ?? null; const ts = c?.createdAt ?? null;
  const nuevas = ventas.filter((v) => despues(v, desde, ts));
  const colocadoDesde = nuevas.reduce((t, v) => t + (Number(v.unidades) || 0), 0);
  const inicial = base + colocadoDesde;
  const voucher = vouchers.filter((v) => !desde || String(v.fecha) > desde).reduce((t, v) => t + (Number(v.unidades) || 0), 0);
  // Nivel de referencia para reponer: lo que tenía tras la última colocación (o lo que tenía al último conteo).
  // Si no hubo colocación nueva: el mayor "tenía" de los conteos hechos después de la última colocación.
  const ultVenta = [...ventas].sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))).at(-1);
  const trasVenta = conteos.filter((r) => !ultVenta || despues({ fecha: r.fechaCorte, createdAt: r.createdAt }, ultVenta.fecha, ultVenta.createdAt) || !r.createdAt);
  const referencia = colocadoDesde > 0 ? inicial : Math.max(base, ...trasVenta.map((r) => Number(r.colocado) || 0));
  return { base, ultimoConteo: c ? { fecha: c.fechaCorte, por: c.registradoPor, unidades: base } : null, colocadoDesde, inicial, voucher, deberia: Math.max(0, inicial - voucher), referencia,
    facturas: [...new Set(nuevas.map((v) => `${v.factura ?? ''}|${v.fecha}`))].map((x) => { const [factura, fecha] = x.split('|'); return { factura: factura || null, fecha }; }) };
}

/** Estado según lo que hay frente a lo que tenía: agotado, poco (≤25 %) o bien. */
export function nivel(hay, referencia) {
  if (hay == null) return 'sin_contar';
  if (hay <= 0) return 'agotado';
  if (referencia > 0 && hay <= Math.ceil(referencia * UMBRAL_POCO)) return 'poco';
  return 'bien';
}

/** Un conteo: hay = unidades en el anaquel. vendió = inicial − hay; sin voucher = vendió − lo de los vouchers. */
export function filaConteo({ inicial, voucher, hay }) {
  const h = Math.max(0, Number(hay) || 0);
  const vendio = Math.max(0, inicial - h);
  return { hay: h, vendio, sinVoucher: Math.max(0, vendio - voucher), sobra: Math.max(0, h - inicial), estado: nivel(h, inicial) };
}

export function createInventarioZona({ data, users, audit, hoy, notificar = async () => {} }) {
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

  /** Inventario, colocaciones y vouchers aprobados, agrupados por farmacia|medicamento. */
  async function cargar() {
    const [inv, ventas, vouchers, us, medsAll] = await Promise.all([data.list('inventario'), data.list('ventasFarmacia').catch(() => []), data.list('vouchers'), users.listUsers(), data.list('medicamentos')]);
    const farmaciaDeDep = Object.fromEntries(us.filter((u) => u.farmaciaId).map((u) => [u.id, u.farmaciaId]));
    const grupo = (xs, key) => { const m = new Map(); for (const x of xs) { const kk = key(x); if (!kk) continue; const a = m.get(kk) ?? []; a.push(x); m.set(kk, a); } return m; };
    const vend = [];
    for (const v of [...vouchers, ...(await ventasDeReportes(data))]) {
      if (v.estado !== 'aprobado') continue;
      const fid = farmaciaDeDep[v.dependienteId] ?? v.farmaciaId; if (!fid) continue;
      for (const l of v.items ?? []) if (l.medicamentoId) vend.push({ farmaciaId: fid, medicamentoId: l.medicamentoId, fecha: v.fecha, unidades: Number(l.cantidad) || 0 });
    }
    return { invPor: grupo(inv, (x) => k(x.farmaciaId, x.medicamentoId)), ventasPor: grupo(ventas, (x) => k(x.farmaciaId, x.medicamentoId)), vendPor: grupo(vend, (x) => k(x.farmaciaId, x.medicamentoId)),
      us, nombre: Object.fromEntries(us.map((u) => [u.id, u.fullName])), meds: new Map(medsAll.map((m) => [m.id, m])) };
  }
  const sitDe = (c, fid, mid) => situacion({ registros: c.invPor.get(k(fid, mid)) ?? [], ventas: c.ventasPor.get(k(fid, mid)) ?? [], vouchers: c.vendPor.get(k(fid, mid)) ?? [] });
  /** Medicamentos que FERSUAZ le colocó a la farmacia o que ya se le contaron. */
  const medsDe = (c, fid) => [...new Set([...c.ventasPor.keys(), ...c.invPor.keys()].filter((x) => x.startsWith(`${fid}|`)).map((x) => x.split('|')[1]))].filter((id) => c.meds.has(id));
  const colocadosDe = (c, fid) => [...c.ventasPor.keys()].filter((x) => x.startsWith(`${fid}|`)).map((x) => x.split('|')[1]).filter((id) => c.meds.has(id));
  async function puedeVer(actor, f) {
    if (esGestion(actor)) return;
    permitir(cargaRecetas(actor), 'Solo los representantes de la zona y la gestión ven este inventario.');
    const z = await zonaDe(actor); permitir(z && dentroDeZona(z, f.provincia, f.municipio), 'Esa farmacia no está en tu zona.');
  }
  /** Representantes activos cuya zona cubre la farmacia, de las posiciones dadas. */
  async function repsDeZona(f, posiciones, c) {
    const us = c?.us ?? await users.listUsers();
    const zonas = new Map((await data.list('zonas')).map((z) => [z.representanteId, z]));
    return us.filter((u) => esActivo(u) && u.role === 'representante' && posiciones.includes(u.position) && zonas.get(u.id) && dentroDeZona(zonas.get(u.id), f.provincia, f.municipio));
  }

  /** Pasar inventario: por defecto, lo que el vendedor le colocó, con lo que debería haber. */
  async function farmacia(actor, farmaciaId) {
    const f = farmaciaId && (await data.get('farmacias', String(farmaciaId)));
    if (!f) throw new HttpError(404, 'La farmacia no existe.');
    await puedeVer(actor, f);
    const c = await cargar();
    const items = medsDe(c, f.id).map((id) => {
      const st = sitDe(c, f.id, id);
      return { medicamentoId: id, medicamento: c.meds.get(id).nombre, presentacion: c.meds.get(id).presentacion ?? null, colocado: (c.ventasPor.get(k(f.id, id)) ?? []).length > 0, ...st,
        ultimoConteo: st.ultimoConteo ? { ...st.ultimoConteo, porNombre: c.nombre[st.ultimoConteo.por] ?? '' } : null, estado: nivel(st.deberia, st.referencia) };
    }).sort((a, b) => Number(b.colocado) - Number(a.colocado) || a.medicamento.localeCompare(b.medicamento, 'es'));
    const ultimo = items.map((x) => x.ultimoConteo?.fecha).filter(Boolean).sort().at(-1) ?? null;
    const enLista = new Set(items.map((x) => x.medicamentoId));
    return { farmacia: { id: f.id, nombre: f.nombre, provincia: f.provincia, municipio: f.municipio, sector: f.sector ?? null }, ultimoConteo: ultimo, items,
      otros: [...c.meds.values()].filter((m) => m.activo !== false && !enLista.has(m.id)).map((m) => ({ id: m.id, nombre: m.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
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
    const c = await cargar();
    const e = {}; const ok = [];
    lista.forEach((it, i) => {
      if (it?.unidades === '' || it?.unidades == null) return;
      const u = Number(it.unidades);
      if (!c.meds.has(it.medicamentoId) || c.meds.get(it.medicamentoId).activo === false) e[`items.${i}.medicamentoId`] = 'Ese medicamento no está en el catálogo.';
      else if (!Number.isInteger(u) || u < 0 || u > 100000) e[`items.${i}.unidades`] = 'Escribe las unidades que hay hoy (0 o más).';
      else if (ok.some((x) => x.medicamentoId === it.medicamentoId)) e[`items.${i}.medicamentoId`] = 'Ese medicamento está dos veces.';
      else ok.push({ medicamentoId: it.medicamentoId, unidades: u });
    });
    if (Object.keys(e).length) invalido(e);
    if (!ok.length) invalido({ items: 'Escribe las unidades de al menos un medicamento.' });
    const resumen = [];
    for (const x of ok) {
      const st = sitDe(c, f.id, x.medicamentoId);
      const r = filaConteo({ inicial: st.inicial, voucher: st.voucher, hay: x.unidades });
      await data.insert('inventario', { farmaciaId: f.id, medicamentoId: x.medicamentoId, unidades: x.unidades, fechaCorte: dia, registradoPor: actor.id, fuente: 'conteo', colocado: st.inicial, vendido: r.vendio, sinVoucher: r.sinVoucher });
      resumen.push({ medicamentoId: x.medicamentoId, medicamento: c.meds.get(x.medicamentoId).nombre, inicial: st.inicial, voucher: st.voucher, ...r });
    }
    const vendio = resumen.reduce((t, x) => t + x.vendio, 0); const sinVoucher = resumen.reduce((t, x) => t + x.sinVoucher, 0);
    const reponer = resumen.filter((x) => ['agotado', 'poco'].includes(x.estado));
    await audit({ actorId: actor.id, action: 'inventario_contado', entity: 'farmacia', entityId: f.id, after: { fecha: dia, items: ok.length, vendio, sinVoucher, reponer: reponer.length } });
    // Al vendedor de la zona: lo que vendió la farmacia y lo que hay que reponer.
    const vendedores = (await repsDeZona(f, ['Vendedor'], c)).filter((u) => u.id !== actor.id);
    const quien = `${actor.fullName ?? 'El equipo'}${actor.position ? ` (${actor.position.toLowerCase()})` : ''}`;
    for (const u of vendedores) {
      await notificar(u.id, { tipo: 'inventario', titulo: `Inventario de ${f.nombre}`,
        texto: `${quien} contó: vendió ${vendio} unidad(es) desde el último conteo${sinVoucher ? ` (${sinVoucher} sin voucher)` : ''}.${reponer.length ? ` Reponer: ${reponer.map((x) => `${x.medicamento} (${x.estado === 'agotado' ? 'agotado' : `quedan ${x.hay}`})`).join(', ')}.` : ' No hay nada que reponer.'}`,
        enlace: '#reposicion' }).catch(() => {});
    }
    return { guardados: ok.length, vendio, sinVoucher, reponer, items: resumen };
  }

  /** Pasar inventario: farmacias visibles con productos colocados, cuándo se contaron y cuántos agotados. */
  async function listaConteo(actor, { provincia, municipio } = {}) {
    const fs = await farmaciasVisibles(actor, { provincia, municipio });
    const c = await cargar(); const hoyD = hoy();
    const filas = fs.map((f) => {
      const ids = colocadosDe(c, f.id); if (!ids.length) return null;
      const sts = ids.map((id) => sitDe(c, f.id, id));
      const ult = sts.map((x) => x.ultimoConteo?.fecha).filter(Boolean).sort().at(-1) ?? null;
      const dias = ult ? Math.round((new Date(`${hoyD}T12:00:00Z`) - new Date(`${ult}T12:00:00Z`)) / 86400000) : null;
      return { id: f.id, nombre: f.nombre, provincia: f.provincia, municipio: f.municipio, sector: f.sector ?? null, colocados: ids.length, ultimoConteo: ult, diasSinContar: dias,
        porContar: dias == null || dias >= DIAS_POR_ACTUALIZAR, agotados: sts.filter((x) => nivel(x.deberia, x.referencia) === 'agotado').length };
    }).filter(Boolean).sort((a, b) => Number(b.porContar) - Number(a.porContar) || b.agotados - a.agotados || a.nombre.localeCompare(b.nombre, 'es'));
    return { items: filas, diasPorActualizar: DIAS_POR_ACTUALIZAR };
  }

  /** Vendedor (o gestión): qué reponer en sus farmacias y lo que más venden en el mes. */
  async function reposicion(actor, { mes } = {}) {
    const m = /^\d{4}-\d{2}$/.test(String(mes ?? '')) ? mes : hoy().slice(0, 7);
    const fs = await farmaciasVisibles(actor);
    const c = await cargar();
    const reponer = []; const top = new Map();
    for (const f of fs) {
      for (const id of colocadosDe(c, f.id)) {
        const st = sitDe(c, f.id, id); const est = nivel(st.deberia, st.referencia);
        if (['agotado', 'poco'].includes(est)) reponer.push({ farmaciaId: f.id, farmacia: f.nombre, provincia: f.provincia, municipio: f.municipio, medicamentoId: id, medicamento: c.meds.get(id).nombre,
          referencia: st.referencia, hay: st.deberia, sugerido: Math.max(0, st.referencia - st.deberia), estado: est,
          contado: st.ultimoConteo ? { fecha: st.ultimoConteo.fecha, por: c.nombre[st.ultimoConteo.por] ?? '' } : null, porVouchers: st.voucher });
        // Vendido en el mes: lo que dieron los conteos del mes + vouchers aprobados aún no contados.
        const conteosMes = (c.invPor.get(k(f.id, id)) ?? []).filter((r) => r.fuente !== 'venta' && String(r.fechaCorte).startsWith(m));
        const porConteo = conteosMes.reduce((t, r) => t + (Number(r.vendido) || 0), 0);
        const ult = st.ultimoConteo?.fecha ?? null;
        const porVoucher = (c.vendPor.get(k(f.id, id)) ?? []).filter((v) => String(v.fecha).startsWith(m) && (!ult || String(v.fecha) > ult)).reduce((t, v) => t + v.unidades, 0);
        const x = top.get(id) ?? { medicamentoId: id, medicamento: c.meds.get(id).nombre, unidades: 0, farmacias: 0 };
        x.unidades += porConteo + porVoucher; if (porConteo + porVoucher > 0) x.farmacias += 1; top.set(id, x);
      }
    }
    reponer.sort((a, b) => (a.estado === 'agotado' ? 0 : 1) - (b.estado === 'agotado' ? 0 : 1) || b.sugerido - a.sugerido || a.farmacia.localeCompare(b.farmacia, 'es'));
    return { mes: m, reponer, masVendidos: [...top.values()].filter((x) => x.unidades > 0).sort((a, b) => b.unidades - a.unidades).slice(0, 15), umbral: UMBRAL_POCO };
  }

  /** Voucher aprobado: aviso de la venta al vendedor, al visitador y a la promotora de la zona de esa farmacia. */
  async function avisoVenta(voucherId) {
    const v = await data.get('vouchers', String(voucherId));
    if (!v || v.estado !== 'aprobado' || !(v.items ?? []).some((l) => l.medicamentoId)) return { avisados: 0 };
    const dep = await users.findUserById(v.dependienteId);
    const f = dep?.farmaciaId && (await data.get('farmacias', dep.farmaciaId));
    if (!f) return { avisados: 0 };
    const c = await cargar();
    const partes = (v.items ?? []).filter((l) => l.medicamentoId && c.meds.has(l.medicamentoId)).map((l) => {
      const st = sitDe(c, f.id, l.medicamentoId); const hay = (c.ventasPor.get(k(f.id, l.medicamentoId)) ?? []).length || (c.invPor.get(k(f.id, l.medicamentoId)) ?? []).length;
      return `${Number(l.cantidad) || 0} ${c.meds.get(l.medicamentoId).nombre}${hay ? ` (quedan ${st.deberia})` : ''}`;
    });
    if (!partes.length) return { avisados: 0 };
    const reps = await repsDeZona(f, ['Vendedor', 'Visitador', 'Promotora'], c);
    for (const u of reps) await notificar(u.id, { tipo: 'inventario', titulo: `Venta en ${f.nombre}`, texto: `Se aprobó un voucher de ${dep.fullName}: ${partes.join(', ')}.`, enlace: '#invZona' }).catch(() => {});
    return { avisados: reps.length };
  }

  /** Lunes: a la promotora y al visitador, las farmacias con productos colocados que llevan 7 días o más sin contar. */
  async function avisoSinContar() {
    const c = await cargar(); const zonas = await data.list('zonas'); const hoyD = hoy();
    const farmacias = (await data.list('farmacias')).filter((f) => f.estado !== 'inactiva' && f.estado !== 'rechazada' && colocadosDe(c, f.id).length);
    let avisados = 0;
    for (const u of c.us.filter((x) => esActivo(x) && x.role === 'representante' && ['Promotora', 'Visitador'].includes(x.position))) {
      const z = zonas.find((x) => x.representanteId === u.id); if (!z?.provincias?.length) continue;
      const pend = farmacias.filter((f) => dentroDeZona(z, f.provincia, f.municipio)).filter((f) => {
        const ult = colocadosDe(c, f.id).map((id) => sitDe(c, f.id, id).ultimoConteo?.fecha).filter(Boolean).sort().at(-1);
        return !ult || Math.round((new Date(`${hoyD}T12:00:00Z`) - new Date(`${ult}T12:00:00Z`)) / 86400000) >= DIAS_POR_ACTUALIZAR;
      });
      if (!pend.length) continue;
      await notificar(u.id, { tipo: 'inventario', titulo: `${pend.length} farmacia(s) por contar esta semana`, texto: `Pasa el inventario de: ${pend.slice(0, 8).map((f) => f.nombre).join(', ')}${pend.length > 8 ? ` y ${pend.length - 8} más` : ''}.`, enlace: '#pasarInventario' }).catch(() => {});
      avisados++;
    }
    return { avisados };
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

  /**
   * Stock esperado de cada farmacia y medicamento (último conteo + colocado − vendido con voucher aprobado).
   * Devuelve (farmaciaId, medicamentoId) → unidades, o null si nunca se contó ni se colocó.
   */
  async function stockMapa() {
    const c = await cargar();
    return (fid, mid) => (c.invPor.has(k(fid, mid)) || c.ventasPor.has(k(fid, mid)) ? sitDe(c, fid, mid).deberia : null);
  }
  return { contar, vista, farmaciasVisibles, farmacia, listaConteo, reposicion, avisoVenta, avisoSinContar, stockMapa };
}
