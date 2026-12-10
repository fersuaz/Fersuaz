/**
 * Metas por etapas (Excel "Metas FZ MA 2.0", prototipo aprobado el 10-12-2026).
 *
 * Visitador o PVC:
 *   etapa N = médicos de aporte × RD$ por médico de la etapa N + paquete salarial  (40,000 / 80,000 / 120,000)
 *   punto de equilibrio = paquete ÷ factor (36 %)      mínimo recomendado = paquete ÷ % de nómina (10 %)
 *   "Revisar" si el mínimo recomendado supera la meta de la 1ra etapa.
 *   Cada medicamento priorizado lleva su % de la meta (20 % cada uno por defecto; deben sumar 100 %):
 *   unidades = % × meta ÷ precio (hacia arriba); por médico = unidades exactas ÷ médicos de aporte;
 *   quincena ÷ 2, semana ÷ 4.2, día ÷ 21.
 * Promotora y vendedor: suman la meta de cada visitador o PVC de los territorios donde trabajan
 *   (la promotora de una zona con un solo visitador tiene la misma meta que él).
 * El paquete salarial solo lo ven la administración y la gerencia; el visitador ve sus marcas (equilibrio y mínimo),
 * la promotora y el vendedor no (saldrían del salario de otra persona).
 */
import { AuthError as HttpError } from './auth.js';
import { vigente } from './desempeno-territorios.js';

export const CLAVE = 'metas_etapas';
export const POSICIONES_META = Object.freeze(['Visitador', 'PVC']);
export const ETAPAS = Object.freeze([
  { n: 1, nombre: '1ra etapa', periodo: 'primeros 3 meses', nivel: 'Mínimo' },
  { n: 2, nombre: '2da etapa', periodo: 'a los 6 meses', nivel: 'Intermedio' },
  { n: 3, nombre: '3ra etapa', periodo: 'de 10 a 12 meses', nivel: 'Recomendable' },
]);
/** Nombres del Excel: si están en el catálogo, son los priorizados iniciales (20 % cada uno). */
export const MEDICAMENTOS_EXCEL = Object.freeze(['Ciprosay', 'Zitrosay', 'Lisin Prenatal', 'Ketoflax Clin', 'Acetafer 750']);
export const CONFIG_INICIAL = Object.freeze({ porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [] });

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => { const n = Number(String(v ?? '').replace(/[,\s]|RD\$?|%/gi, '')); return Number.isFinite(n) ? n : NaN; };
const sinTilde = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Meta de un visitador o PVC con las reglas dadas. */
export function calcularMeta({ medicosAporte = 0, paqueteSalarial = 0, etapa = 1 }, cfg = CONFIG_INICIAL) {
  const ma = Number(medicosAporte) || 0; const paq = Number(paqueteSalarial) || 0;
  const etapas = cfg.porMedico.map((m) => r2(ma * m + paq));
  const equilibrio = cfg.factorEquilibrio ? r2(paq / (cfg.factorEquilibrio / 100)) : 0;
  const minimo = cfg.nomina ? r2(paq / (cfg.nomina / 100)) : 0;
  const e = Math.min(Math.max(Number(etapa) || 1, 1), 3);
  return { etapas, equilibrio, minimo, etapa: e, meta: etapas[e - 1], revisar: minimo > etapas[0] };
}

/** Meta en unidades de cada medicamento y lo esperado de cada médico de aporte. */
export function unidadesPorMedicamento(meta, medicosAporte, medicamentos) {
  const ma = Number(medicosAporte) || 0;
  return medicamentos.map((m) => {
    const monto = r2(meta * (Number(m.pct) || 0) / 100);
    const exacta = m.precio > 0 ? monto / m.precio : null;
    const porMedico = exacta != null && ma ? exacta / ma : null;
    const d = (x) => (x == null ? null : Math.round(x * 10) / 10);
    return { medicamentoId: m.medicamentoId, nombre: m.nombre, pct: Number(m.pct) || 0, precio: m.precio ?? null, monto,
      unidades: exacta != null ? Math.ceil(exacta - 1e-9) : null, porMedico: d(porMedico), quincena: d(porMedico != null ? porMedico / 2 : null),
      semana: d(porMedico != null ? porMedico / 4.2 : null), dia: d(porMedico != null ? porMedico / 21 : null) };
  });
}

/** Ritmo: meta ÷ 21 / 4.2 / 2, y lo que falta por día laborable que queda. */
export function ritmo(meta, venta, diasQuedan) {
  const falta = Math.max(0, r2(meta - venta));
  return { diaria: r2(meta / 21), semanal: r2(meta / 4.2), quincenal: r2(meta / 2), falta, porDiaQueda: diasQuedan > 0 ? r2(falta / diasQuedan) : null, diasQuedan };
}

/** Días de lunes a viernes que quedan en el mes (desde hoy, incluido). Un mes pasado: 0; uno futuro: todos. */
export function diasLaborablesQuedan(periodo, hoy) {
  const [a, m] = periodo.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  let n = 0;
  for (let d = 1; d <= ultimo; d++) {
    const f = `${periodo}-${String(d).padStart(2, '0')}`;
    if (f < hoy) continue;
    const w = new Date(`${f}T12:00:00Z`).getUTCDay();
    if (w >= 1 && w <= 5) n++;
  }
  return n;
}

/** Valida las reglas que la gestión escribe. Devuelve la configuración limpia o lanza 422 con los campos. */
export function validarConfig(body, catalogo) {
  const e = {}; const out = {};
  const pm = Array.isArray(body?.porMedico) ? body.porMedico.map(num) : [];
  if (pm.length !== 3 || pm.some((x) => !Number.isFinite(x) || x < 0 || x > 10_000_000)) e.porMedico = 'Escribe el monto por médico de las tres etapas.';
  else if (!(pm[0] <= pm[1] && pm[1] <= pm[2])) e.porMedico = 'Cada etapa debe ser igual o mayor que la anterior.';
  out.porMedico = pm.map(r2);
  for (const [k, txt] of [['factorEquilibrio', 'El factor del punto de equilibrio'], ['nomina', 'El % de nómina sobre ventas']]) {
    const v = num(body?.[k]);
    if (!Number.isFinite(v) || v <= 0 || v > 100) e[k] = `${txt} va de 0.1 a 100 %.`; else out[k] = r2(v);
  }
  const meds = Array.isArray(body?.medicamentos) ? body.medicamentos : [];
  const vistos = new Set(); out.medicamentos = [];
  for (const m of meds) {
    const c = catalogo.find((x) => x.id === m?.medicamentoId);
    const pct = num(m?.pct);
    if (!c) { e.medicamentos = 'Cada medicamento debe ser del catálogo.'; break; }
    if (vistos.has(c.id)) { e.medicamentos = `${c.nombre} está repetido.`; break; }
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) { e.medicamentos = `Escribe el % de ${c.nombre}.`; break; }
    vistos.add(c.id); out.medicamentos.push({ medicamentoId: c.id, pct: r2(pct) });
  }
  if (!e.medicamentos) {
    if (!out.medicamentos.length) e.medicamentos = 'Elige al menos un medicamento.';
    else if (out.medicamentos.length > 12) e.medicamentos = 'Como máximo 12 medicamentos.';
    else if (Math.abs(out.medicamentos.reduce((s, m) => s + m.pct, 0) - 100) > 0.01) e.medicamentos = 'Los porcentajes deben sumar 100 %.';
  }
  if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
  return out;
}

export function createMetasEtapas({ data, users, audit = async () => {}, territorios, articulos = null, hoy }) {
  const activo = (u) => u?.status === 'activo';
  const gestion = (u) => activo(u) && ['administrador', 'gerencia'].includes(u.role);
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const conMeta = (u) => activo(u) && u.role === 'representante' && POSICIONES_META.includes(u.position);

  async function catalogo() {
    return (await data.list('medicamentos')).filter((m) => m.activo !== false)
      .map((m) => ({ id: m.id, nombre: m.nombre, presentacion: m.presentacion ?? null, precio: Number(m.precio) > 0 ? Number(m.precio) : null }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  }
  async function leerConfig(cat) {
    const [fila] = await data.list('configuracion', { clave: CLAVE });
    const c = fila?.valor ?? null;
    const cfg = { ...CONFIG_INICIAL, ...(c ?? {}) };
    if (!c) { // Primera vez: los cinco del Excel que estén en el catálogo, con el mismo % cada uno.
      const hall = MEDICAMENTOS_EXCEL.map((n) => cat.find((m) => sinTilde(m.nombre) === sinTilde(n) || sinTilde(m.nombre).startsWith(`${sinTilde(n)} `))).filter(Boolean);
      cfg.medicamentos = hall.map((m) => ({ medicamentoId: m.id, pct: r2(100 / hall.length) }));
    }
    return { cfg, guardada: Boolean(c), actualizadoPor: fila?.actualizadoPor ?? null, actualizado: fila?.updatedAt ?? fila?.createdAt ?? null };
  }
  const medsDe = (cfg, cat) => cfg.medicamentos.map((m) => { const c = cat.find((x) => x.id === m.medicamentoId); return { medicamentoId: m.medicamentoId, nombre: c?.nombre ?? 'Medicamento retirado del catálogo', precio: c?.precio ?? null, pct: m.pct }; });
  const filaDe = async (id) => (await data.list('metasRepresentante', { representanteId: id }))[0] ?? null;
  const datosDe = (f) => ({ medicosAporte: Number(f?.medicosAporte) || 0, paqueteSalarial: Number(f?.paqueteSalarial) || 0, etapa: Number(f?.etapa) || 1 });

  /** Gestión: reglas, catálogo y cada visitador o PVC activo con su cálculo. */
  async function listar(actor) {
    permitir(gestion(actor), 'Solo la administración o la gerencia configuran las metas.');
    const cat = await catalogo(); const { cfg, guardada, actualizado } = await leerConfig(cat);
    const filas = await data.list('metasRepresentante');
    const reps = (await users.listUsers()).filter(conMeta).sort((a, b) => POSICIONES_META.indexOf(b.position) - POSICIONES_META.indexOf(a.position) || a.fullName.localeCompare(b.fullName, 'es'));
    const items = reps.map((u) => { const f = filas.find((x) => x.representanteId === u.id); const d = datosDe(f);
      return { representanteId: u.id, nombre: u.fullName, posicion: u.position, configurado: Boolean(f), ...d, ...calcularMeta(d, cfg) }; });
    const sum = (k) => r2(items.reduce((s, x) => s + (Number(x[k]) || 0), 0));
    const totales = { medicosAporte: sum('medicosAporte'), paqueteSalarial: sum('paqueteSalarial'), equilibrio: sum('equilibrio'), minimo: sum('minimo'), meta: sum('meta'),
      etapas: [0, 1, 2].map((i) => r2(items.reduce((s, x) => s + x.etapas[i], 0))) };
    return { config: { ...cfg, medicamentos: medsDe(cfg, cat) }, guardada, actualizado, catalogo: cat, etapas: ETAPAS, items, totales };
  }

  async function guardarConfig(actor, body) {
    permitir(gestion(actor), 'Solo la administración o la gerencia configuran las metas.');
    const cat = await catalogo(); const limpia = validarConfig(body, cat);
    const [fila] = await data.list('configuracion', { clave: CLAVE });
    if (fila) await data.update('configuracion', fila.id, { valor: limpia, actualizadoPor: actor.id });
    else await data.insert('configuracion', { clave: CLAVE, valor: limpia, actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'metas_etapas_reglas', entity: 'configuracion', entityId: CLAVE, before: fila?.valor ?? null, after: limpia });
    return listar(actor);
  }

  async function guardarRepresentante(actor, representanteId, body = {}) {
    permitir(gestion(actor), 'Solo la administración o la gerencia configuran las metas.');
    const u = await users.findUserById(String(representanteId));
    if (!conMeta(u)) throw new HttpError(404, 'Esa persona no es un visitador ni un PVC activo.');
    const e = {}; const ma = num(body.medicosAporte); const paq = num(body.paqueteSalarial); const et = num(body.etapa);
    if (!Number.isInteger(ma) || ma < 0 || ma > 2000) e.medicosAporte = 'Escribe cuántos médicos de aporte tiene (número entero).';
    if (!Number.isFinite(paq) || paq < 0 || paq > 10_000_000) e.paqueteSalarial = 'Escribe el paquete salarial en RD$.';
    if (![1, 2, 3].includes(et)) e.etapa = 'Elige la etapa.';
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const prev = await filaDe(u.id);
    const val = { medicosAporte: ma, paqueteSalarial: r2(paq), etapa: et, actualizadoPor: actor.id };
    if (prev) await data.update('metasRepresentante', prev.id, val); else await data.insert('metasRepresentante', { representanteId: u.id, ...val });
    await audit({ actorId: actor.id, action: 'metas_etapas_representante', entity: 'user', entityId: u.id, before: prev ? datosDe(prev) : null, after: { medicosAporte: ma, paqueteSalarial: r2(paq), etapa: et } });
    return listar(actor);
  }

  /** Venta neta del período publicado en unos territorios (ética para visitador y promotora; de vendedor para el vendedor). */
  async function ventaDe(ids, periodo, tipo) {
    const [rep] = await data.list('reportesVentas', { periodo, estado: 'publicado' });
    if (!rep) return { venta: 0, publicado: false };
    const lineas = await data.list('reportesVentasLineas', { reporteId: rep.id });
    const venta = lineas.filter((l) => ids.has(l.territorioId)).reduce((s, l) => s + Number(tipo === 'vendedor' ? l.netaVendedor : l.netaEtica), 0);
    return { venta: r2(venta), publicado: true, alDia: rep.resumen?.fecha?.dia ?? null };
  }

  /**
   * Lo que ve un representante (o la gestión "como lo ve" él). Visitador/PVC: su meta y marcas.
   * Promotora y vendedor: la suma de la meta de cada visitador o PVC de sus territorios, por zona.
   */
  async function vista(actor, { representanteId, periodo } = {}) {
    let u = actor;
    if (representanteId && representanteId !== actor.id) { permitir(gestion(actor), 'Solo ves tu propia meta.'); u = await users.findUserById(String(representanteId)); }
    if (!activo(u) || u.role !== 'representante') throw new HttpError(404, 'Ese representante no existe o no está activo.');
    const dia = hoy(); const p = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo ?? '')) ? periodo : dia.slice(0, 7);
    const cat = await catalogo(); const { cfg } = await leerConfig(cat); const meds = medsDe(cfg, cat);
    const ids = (await territorios.visiblesPara(u)) ?? new Set();
    const tsAll = await data.list('territorios'); const nombreT = (id) => { const t = tsAll.find((x) => x.id === id); return t ? `${t.codigo} ${t.nombre}` : ''; };
    const quedan = diasLaborablesQuedan(p, dia);
    // Avance en unidades: reporte "Ventas por Artículo Por Pueblo" publicado del mes, en los territorios de la persona.
    const u_ = articulos ? await articulos.unidadesEn(ids, p) : { publicado: false, porMedicamento: new Map() };
    const conAvance = (xs) => xs.map((m) => ({ ...m, vendidas: u_.publicado ? (u_.porMedicamento.get(m.medicamentoId) ?? 0) : null }));
    const unidadesInfo = { unidadesPublicado: u_.publicado, unidadesAlDia: u_.alDia ?? null };
    const base = { periodo: p, representante: { id: u.id, nombre: u.fullName, posicion: u.position ?? null }, etapasInfo: ETAPAS, territorios: [...ids].map(nombreT).filter(Boolean) };
    if (POSICIONES_META.includes(u.position)) {
      const f = await filaDe(u.id); const d = datosDe(f); const c = calcularMeta(d, cfg);
      const v = await ventaDe(ids, p, 'etica');
      return { ...base, tipo: 'propia', configurado: Boolean(f), medicosAporte: d.medicosAporte, etapa: c.etapa, meta: c.meta, etapas: c.etapas, equilibrio: c.equilibrio, minimo: c.minimo,
        ...v, ritmo: ritmo(c.meta, v.venta, quedan), ...unidadesInfo, medicamentos: f ? conAvance(unidadesPorMedicamento(c.meta, d.medicosAporte, meds)) : [] };
    }
    // Promotora o vendedor: la meta de cada visitador o PVC de sus territorios (cada uno una vez).
    const equipo = (await data.list('territorioEquipo')).filter((m) => ids.has(m.territorioId) && vigente(m, dia));
    const todos = await users.listUsers(); const filas = await data.list('metasRepresentante');
    const porVis = new Map();
    for (const m of equipo) {
      const x = todos.find((y) => y.id === m.representanteId);
      if (!conMeta(x)) continue;
      const z = porVis.get(x.id) ?? { representanteId: x.id, nombre: x.fullName, posicion: x.position, territorios: [] };
      z.territorios.push(nombreT(m.territorioId)); porVis.set(x.id, z);
    }
    const zonas = [...porVis.values()].map((z) => { const f = filas.find((y) => y.representanteId === z.representanteId); const c = calcularMeta(datosDe(f), cfg);
      return { ...z, configurado: Boolean(f), etapa: c.etapa, meta: c.meta, etapas: c.etapas }; }).sort((a, b) => b.meta - a.meta);
    const etapas = [0, 1, 2].map((i) => r2(zonas.reduce((s, z) => s + z.etapas[i], 0)));
    const meta = r2(zonas.reduce((s, z) => s + z.meta, 0));
    const v = await ventaDe(ids, p, u.position === 'Vendedor' ? 'vendedor' : 'etica');
    return { ...base, tipo: 'suma', zonas, meta, etapas, ...v, ritmo: ritmo(meta, v.venta, quedan), ...unidadesInfo,
      medicamentos: conAvance(unidadesPorMedicamento(meta, 0, meds).map(({ porMedico, quincena, semana, dia: dd, ...m }) => m)) };
  }

  return { listar, guardarConfig, guardarRepresentante, vista };
}
