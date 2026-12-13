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
import { zonaEfectiva, dentroDeZona } from './territorio.js';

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
/**
 * Lo que vale un medicamento de un médico activo en la meta, según su categoría (las de Close Up y Aportes, con su
 * monto máximo) y su % de prescripción, en 4 rangos: 1–25 % → 25 % del máximo; 26–50 % → 50 %; 51–75 % → 75 %;
 * 76–100 % → su mismo % (80 % → 80 % del máximo; solo el 100 % da el máximo). Una categoría con otro número de
 * rangos en Aportes se parte igual (el último, proporcional). Por debajo del % mínimo de la categoría no suma.
 */
export function valorMedicamento(cat, pct) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0)); const max = Math.max(0, Number(cat?.monto) || 0);
  if (!cat || cat.elegible === false || p <= 0 || p < (Number(cat.pctMinimo) || 0)) return 0;
  const n = cat.modo === 'rangos' ? Math.max(2, Math.min(7, Number(cat.rangos) || 4)) : 4;
  const nivel = Math.max(1, Math.min(n, Math.ceil(p / (100 / n) - 1e-3)));
  return r2(nivel === n ? (max * p) / 100 : (max * nivel) / n);
}
/** Rangos de una categoría para mostrarlos: [{ desde, hasta, pct (null = su mismo %), monto }]. */
export function rangosDe(cat) {
  const n = cat?.modo === 'rangos' ? Math.max(2, Math.min(7, Number(cat.rangos) || 4)) : 4; const max = Number(cat?.monto) || 0; const t = 100 / n;
  return Array.from({ length: n }, (_, i) => ({ desde: i ? Math.floor(t * i) + 1 : 1, hasta: Math.round(t * (i + 1)), pct: i === n - 1 ? null : r2((100 * (i + 1)) / n), monto: i === n - 1 ? null : r2((max * (i + 1)) / n) }));
}
/** Multiplicadores de la 2da y 3ra etapa sobre la 1ra (RD$ por médico de cada etapa ÷ el de la 1ra: 1, 2 y 3). */
const multiplicadores = (cfg) => { const pm = (cfg?.porMedico ?? CONFIG_INICIAL.porMedico).map(Number); return pm.map((x) => (pm[0] ? x / pm[0] : 1)); };

/** Lo que un médico activo suma a cada etapa: Σ valor de cada medicamento × el multiplicador de la etapa. */
export function aporteMedico(items, categorias, cfg = CONFIG_INICIAL) {
  const cats = new Map((categorias ?? []).map((c) => [c.id, c]));
  const uno = (items ?? []).reduce((a, i) => a + valorMedicamento(cats.get(i.categoria), i.pct), 0);
  return multiplicadores(cfg).map((m) => r2(uno * m));
}

/**
 * Meta de la zona de un visitador o PVC, por provincia y lugar.
 * - Equilibrio (paquete ÷ factor) y mínimo (paquete ÷ % de nómina): fijos mientras no cambie el paquete.
 * - Base sin médicos: paquete ÷ provincias de la zona; dentro de la provincia, según las tandas del plan de ruta.
 * - 1ra etapa = paquete + lo que valen los medicamentos de los médicos activos (categoría y rango de % de Close Up);
 *   2da y 3ra: ese aporte × 2 y × 3. Los médicos suman en el municipio donde trabajan.
 * - Equilibrio y mínimo de cada lugar: en la proporción de su 1ra etapa (un lugar sin médicos lleva poco).
 * - Venta de cada lugar: la venta neta oficial repartida según el reporte por pueblo (unidades × precio).
 * `tandas`: [{ provincia, municipio, lugar }]; `medicos`: [{ provincia, municipio, items }] (solo activos);
 * `estimado`: Map "provincia|municipio" → RD$ (o null si no hay reporte por pueblo).
 */
export function metaZona({ paquete = 0, cfg = CONFIG_INICIAL, categorias = [], provincias = [], tandas = [], medicos = [], venta = 0, estimado = null }) {
  const paq = Number(paquete) || 0;
  const equilibrio = cfg.factorEquilibrio ? r2(paq / (cfg.factorEquilibrio / 100)) : 0;
  const minimo = cfg.nomina ? r2(paq / (cfg.nomina / 100)) : 0;
  const provs = [...new Set(provincias)];
  const filas = new Map();
  const fila = (provincia, municipio, lugar = null) => {
    const k = `${provincia}|${municipio ?? ''}|${lugar ?? ''}`;
    if (!filas.has(k)) filas.set(k, { provincia, municipio: municipio ?? null, lugar: lugar ?? null, tandas: 0, medicos: 0, aporte: [0, 0, 0], est: 0, base: 0 });
    return filas.get(k);
  };
  for (const t of tandas) if (provs.includes(t.provincia) && t.municipio) fila(t.provincia, t.municipio, t.lugar).tandas += 1;
  for (const m of medicos) {
    if (!provs.includes(m.provincia)) continue;
    const f = fila(m.provincia, m.municipio); const a = aporteMedico(m.items, categorias, cfg);
    f.medicos += 1; f.aporte = f.aporte.map((x, i) => r2(x + a[i]));
  }
  if (estimado) for (const [k, monto] of estimado) {
    const [p, mun] = k.split('|'); if (!provs.includes(p) || !monto) continue;
    const delMun = [...filas.values()].filter((f) => f.provincia === p && (!mun || f.municipio === mun));
    if (!delMun.length) { fila(p, mun || null).est += monto; continue; }
    const t = delMun.reduce((a, f) => a + f.tandas, 0);
    for (const f of delMun) f.est += t ? monto * f.tandas / t : monto / delMun.length;
  }
  const basePorProv = provs.length ? paq / provs.length : 0;
  for (const p of provs) {
    const fs = [...filas.values()].filter((f) => f.provincia === p);
    const t = fs.reduce((a, f) => a + f.tandas, 0);
    if (!fs.length) { fila(p, null).base = basePorProv; continue; }
    if (t) for (const f of fs) f.base = basePorProv * f.tandas / t;
    else { const sin = fs.find((f) => !f.municipio) ?? fila(p, null); sin.base = basePorProv; }
  }
  const aporteTot = [0, 1, 2].map((i) => r2([...filas.values()].reduce((a, f) => a + f.aporte[i], 0)));
  const etapas = aporteTot.map((x) => r2(paq + x));
  const estTot = [...filas.values()].reduce((a, f) => a + f.est, 0);
  const marcas = (base, aporte, peso, v) => {
    const m = { equilibrio: r2(equilibrio * peso), minimo: r2(minimo * peso), etapas: aporte.map((x) => r2(base + x)) };
    const lista = [['minimo', m.minimo], ['etapa1', m.etapas[0]], ['etapa2', m.etapas[1]], ['etapa3', m.etapas[2]]];
    const sig = v == null ? null : lista.find(([, x]) => v < x) ?? null;
    return { ...m, venta: v == null ? null : r2(v), siguiente: sig ? { marca: sig[0], meta: sig[1], falta: r2(sig[1] - v) } : null, logroMinimo: v == null ? null : v >= m.minimo };
  };
  const peso = (base, aporte0) => (etapas[0] ? (base + aporte0) / etapas[0] : 0);
  const ventaDe = (est) => (estimado && estTot > 0 ? venta * est / estTot : null);
  const out = provs.map((p) => {
    const fs = [...filas.values()].filter((f) => f.provincia === p && (f.tandas || f.medicos || f.base || f.est));
    const base = fs.reduce((a, f) => a + f.base, 0); const aporte = [0, 1, 2].map((i) => fs.reduce((a, f) => a + f.aporte[i], 0));
    const est = fs.reduce((a, f) => a + f.est, 0);
    const lugares = fs.sort((a, b) => (b.base + b.aporte[0]) - (a.base + a.aporte[0])).map((f) => ({
      provincia: f.provincia, municipio: f.municipio, lugar: f.lugar, nombre: f.lugar ?? f.municipio ?? 'Sin visitas en el plan de ruta',
      tandas: f.tandas, medicos: f.medicos, base: r2(f.base), aporte: f.aporte.map(r2), ...marcas(f.base, f.aporte, peso(f.base, f.aporte[0]), ventaDe(f.est)) }));
    return { nombre: p, tandas: fs.reduce((a, f) => a + f.tandas, 0), medicos: fs.reduce((a, f) => a + f.medicos, 0), base: r2(base), aporte: aporte.map(r2), ...marcas(base, aporte, peso(base, aporte[0]), ventaDe(est)), lugares };
  });
  return { paquete: r2(paq), equilibrio, minimo, etapas, basePorProvincia: r2(basePorProv), aporte: aporteTot, porLugarPublicado: Boolean(estimado), provincias: out };
}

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

export function createMetasEtapas({ data, users, audit = async () => {}, territorios, articulos = null, hoy, categoriasAporte = async () => [] }) {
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

  /** Lo que el cálculo por zona necesita, leído una vez por pedido. */
  async function contexto(periodo) {
    const [zonas, planes, parts, medicos, closeups, todos] = await Promise.all([data.list('zonas'), data.list('planesRuta'), data.list('aporteParticipaciones'),
      data.list('medicos'), data.list('closeupReportes'), users.listUsers()]);
    const lugar = articulos?.montoPorLugar ? await articulos.montoPorLugar(periodo) : { publicado: false, porLugar: new Map() };
    const categorias = (await categoriasAporte()).filter((c) => c.elegible !== false);
    return { periodo, dia: hoy(), zonas, planes, parts, medicos, closeups, todos, lugar, categorias };
  }
  /** Zona real (sin los municipios que cubre otro representante de su misma posición). */
  function zonaReal(u, ctx) {
    const z = ctx.zonas.find((x) => x.representanteId === u.id);
    if (!z?.provincias?.length) return { provincias: [], municipios: {} };
    const misma = new Set(ctx.todos.filter((x) => x.id !== u.id && x.position === u.position && activo(x)).map((x) => x.id));
    return zonaEfectiva({ provincias: z.provincias, municipios: z.municipios ?? {} }, ctx.zonas.filter((x) => misma.has(x.representanteId)).map((x) => ({ provincias: x.provincias ?? [], municipios: x.municipios ?? {} })));
  }
  /** Médicos de aporte de la zona: activos (aporte vigente y con medicamentos C1 a C3 en su último Close Up) e inactivos. */
  function medicosDeZona(zona, ctx) {
    const vivos = new Map(); const vigentes = new Set();
    for (const x of ctx.parts) {
      if (['cerrado'].includes(x.estadoManual)) continue;
      vivos.set(x.medicoId, true);
      if (x.estadoManual !== 'suspendido' && x.fechaAceptacion && x.fechaInicio && String(x.fechaInicio).slice(0, 10) <= ctx.dia) vigentes.add(x.medicoId);
    }
    const ultimo = new Map();
    for (const c of ctx.closeups) { if (c.mes > ctx.periodo) continue; const u = ultimo.get(c.medicoId); if (!u || c.mes > u.mes) ultimo.set(c.medicoId, c); }
    const enZona = ctx.medicos.filter((m) => vivos.has(m.id) && !m.fusionadoCon && dentroDeZona(zona, m.provincia, m.municipio));
    const ids = ctx.categorias.map((c) => c.id); const activos = []; const porCategoria = Object.fromEntries(ids.map((c) => [c, 0])); let closeupMes = null;
    for (const m of enZona) {
      if (!vigentes.has(m.id)) continue;
      const cu = ultimo.get(m.id);
      const items = (cu?.items ?? []).filter((i) => ids.includes(i.categoria) && Number(i.pct) > 0);
      if (!items.length) continue;
      if (!closeupMes || cu.mes > closeupMes) closeupMes = cu.mes;
      for (const c of new Set(items.map((i) => i.categoria))) porCategoria[c] += 1;
      activos.push({ id: m.id, nombre: m.nombre, provincia: m.provincia, municipio: m.municipio, items: items.map((i) => ({ categoria: i.categoria, pct: Number(i.pct), medicamento: i.medicamento ?? null })) });
    }
    return { total: enZona.length, activos, inactivos: enZona.length - activos.length, porCategoria, closeupMes };
  }
  function tandasDe(u, ctx) {
    const plan = ctx.planes.filter((x) => x.representanteId === u.id && x.estado === 'aprobado' && x.mes <= ctx.periodo).sort((a, b) => b.mes.localeCompare(a.mes))[0];
    if (!plan) return { plan: null, tandas: [] };
    const tandas = (plan.dias ?? []).flatMap((d) => [d.am, d.pm, ...(d.extra ?? [])]).filter((t) => t?.provincia && t?.municipio).map((t) => ({ provincia: t.provincia, municipio: t.municipio, lugar: t.lugar ?? null }));
    return { plan: plan.mes, tandas };
  }
  /** Meta completa de un visitador o PVC con sus médicos, su plan de ruta y su venta del mes. */
  async function calcularRep(u, f, cfg, ctx) {
    const zona = zonaReal(u, ctx); const med = medicosDeZona(zona, ctx); const { plan, tandas } = tandasDe(u, ctx);
    const ids = (await territorios.visiblesPara(u)) ?? new Set();
    const v = await ventaDe(ids, ctx.periodo, 'etica');
    const d = datosDe(f);
    const z = metaZona({ paquete: d.paqueteSalarial, cfg, categorias: ctx.categorias, provincias: zona.provincias, tandas, medicos: med.activos, venta: v.venta, estimado: ctx.lugar.publicado ? ctx.lugar.porLugar : null });
    const marcas = [['equilibrio', 'Punto de equilibrio', z.equilibrio], ['minimo', 'Mínimo recomendado', z.minimo], ['etapa1', '1ra etapa', z.etapas[0]], ['etapa2', '2da etapa', z.etapas[1]], ['etapa3', '3ra etapa', z.etapas[2]]]
      .map(([id, nombre, meta]) => ({ id, nombre, meta, logrado: v.publicado ? v.venta >= meta : null, falta: v.publicado ? r2(Math.max(0, meta - v.venta)) : null }));
    return { ids, d, zona, med: { total: med.total, activos: med.activos.length, inactivos: med.inactivos, porCategoria: med.porCategoria, closeupMes: med.closeupMes }, plan, z, v, marcas,
      etapa: d.etapa, meta: z.etapas[d.etapa - 1], revisar: z.minimo > z.etapas[0] };
  }

  /** Lo que se muestra de la zona. `privado`: sin equilibrio ni mínimo en RD$ (salen del salario de otra persona). */
  function detalleZona(c, { privado = false, conBase = false } = {}) {
    const limpiar = (x) => (privado ? { ...x, equilibrio: null, minimo: null, siguiente: x.siguiente?.marca === 'minimo' ? { marca: 'minimo', meta: null, falta: null } : x.siguiente } : x);
    return { provincias: c.z.provincias.map((pv) => ({ ...limpiar(pv), base: conBase ? pv.base : null, lugares: pv.lugares.map((l) => ({ ...limpiar(l), base: conBase ? l.base : null })) })),
      basePorProvincia: conBase ? c.z.basePorProvincia : null, plan: c.plan, porLugarPublicado: c.z.porLugarPublicado, medicos: c.med };
  }

  /** Gestión: reglas, catálogo y cada visitador o PVC activo con su cálculo. */
  async function listar(actor) {
    permitir(gestion(actor), 'Solo la administración o la gerencia configuran las metas.');
    const cat = await catalogo(); const { cfg, guardada, actualizado } = await leerConfig(cat);
    const filas = await data.list('metasRepresentante');
    const reps = (await users.listUsers()).filter(conMeta).sort((a, b) => POSICIONES_META.indexOf(b.position) - POSICIONES_META.indexOf(a.position) || a.fullName.localeCompare(b.fullName, 'es'));
    const ctx = await contexto(hoy().slice(0, 7));
    const items = await Promise.all(reps.map(async (u) => { const f = filas.find((x) => x.representanteId === u.id); const c = await calcularRep(u, f, cfg, ctx);
      return { representanteId: u.id, nombre: u.fullName, posicion: u.position, configurado: Boolean(f), ...c.d, medicosAporte: c.med.activos, medicos: c.med,
        etapas: c.z.etapas, equilibrio: c.z.equilibrio, minimo: c.z.minimo, etapa: c.etapa, meta: c.meta, revisar: c.revisar,
        provincias: c.zona.provincias, plan: c.plan, venta: c.v.publicado ? c.v.venta : null, ventaAlDia: c.v.alDia ?? null, marcas: c.marcas }; }));
    const sum = (k) => r2(items.reduce((s, x) => s + (Number(x[k]) || 0), 0));
    const totales = { medicosAporte: sum('medicosAporte'), paqueteSalarial: sum('paqueteSalarial'), equilibrio: sum('equilibrio'), minimo: sum('minimo'), meta: sum('meta'),
      etapas: [0, 1, 2].map((i) => r2(items.reduce((s, x) => s + x.etapas[i], 0))) };
    return { config: { ...cfg, medicamentos: medsDe(cfg, cat) }, categorias: ctx.categorias.map((c) => ({ id: c.id, etiqueta: c.etiqueta, monto: Number(c.monto) || 0, pctMinimo: Number(c.pctMinimo) || 0, rangos: rangosDe(c) })), periodo: ctx.periodo, guardada, actualizado, catalogo: cat, etapas: ETAPAS, items, totales };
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
    const prev0 = await filaDe(u.id);
    // Los médicos de aporte ahora se cuentan solos (activos de su zona); el número escrito queda solo como referencia.
    const e = {}; const ma = body.medicosAporte == null || body.medicosAporte === '' ? Number(prev0?.medicosAporte) || 0 : num(body.medicosAporte); const paq = num(body.paqueteSalarial); const et = num(body.etapa);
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
      const f = await filaDe(u.id); const ctx = await contexto(p); const c = await calcularRep(u, f, cfg, ctx);
      return { ...base, tipo: 'propia', configurado: Boolean(f), medicosAporte: c.med.activos, medicos: c.med, etapa: c.etapa, meta: c.meta, etapas: c.z.etapas, equilibrio: c.z.equilibrio, minimo: c.z.minimo,
        ...c.v, ritmo: ritmo(c.meta, c.v.venta, quedan), ...unidadesInfo, marcas: c.marcas, zona: detalleZona(c, { conBase: gestion(actor) }),
        medicamentos: f ? conAvance(unidadesPorMedicamento(c.meta, c.med.activos, meds)) : [] };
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
    const ctx = await contexto(p);
    const zonas = (await Promise.all([...porVis.values()].map(async (z) => { const f = filas.find((y) => y.representanteId === z.representanteId); const x = todos.find((y) => y.id === z.representanteId);
      const c = await calcularRep(x, f, cfg, ctx);
      // Promotora y vendedor: mismas marcas y avance, pero sin los montos que salen del salario del visitador.
      const marcas = c.marcas.map((m) => (['equilibrio', 'minimo'].includes(m.id) ? { ...m, meta: null, falta: null } : m));
      return { ...z, configurado: Boolean(f), etapa: c.etapa, meta: c.meta, etapas: c.z.etapas, venta: c.v.publicado ? c.v.venta : null, marcas, medicos: c.med, zona: detalleZona(c, { privado: true }) }; })))
      .sort((a, b) => b.meta - a.meta);
    const etapas = [0, 1, 2].map((i) => r2(zonas.reduce((s, z) => s + z.etapas[i], 0)));
    const meta = r2(zonas.reduce((s, z) => s + z.meta, 0));
    const v = await ventaDe(ids, p, u.position === 'Vendedor' ? 'vendedor' : 'etica');
    return { ...base, tipo: 'suma', zonas, meta, etapas, ...v, ritmo: ritmo(meta, v.venta, quedan), ...unidadesInfo,
      medicamentos: conAvance(unidadesPorMedicamento(meta, 0, meds).map(({ porMedico, quincena, semana, dia: dd, ...m }) => m)) };
  }

  /**
   * Meta base de cada territorio desde Metas por etapas: la meta (etapa actual) de cada visitador o PVC configurado,
   * puesta en los territorios de su equipo según dónde quedan sus lugares (provincia y municipio). Lo que no cae en
   * ninguno (o un representante sin zona) se reparte igual entre sus territorios. Sin equipo: queda fuera y se avisa.
   */
  async function porTerritorio(periodo) {
    const cat = await catalogo(); const { cfg } = await leerConfig(cat);
    const ctx = await contexto(periodo); const dia = hoy();
    const [filas, equipo, ts] = await Promise.all([data.list('metasRepresentante'), data.list('territorioEquipo'), data.list('territorios')]);
    const activos = new Map(ts.filter((t) => t.estado !== 'inactivo').map((t) => [t.id, t]));
    const out = new Map(); const sinTerritorio = [];
    const sumar = (tid, rep, monto) => { const x = out.get(tid) ?? { base: 0, reps: [] }; x.base = r2(x.base + monto); const y = x.reps.find((z) => z.representanteId === rep.id);
      if (y) y.monto = r2(y.monto + monto); else x.reps.push({ representanteId: rep.id, nombre: rep.fullName, posicion: rep.position, monto: r2(monto) }); out.set(tid, x); };
    for (const u of ctx.todos.filter(conMeta)) {
      const f = filas.find((x) => x.representanteId === u.id); if (!f) continue;
      const c = await calcularRep(u, f, cfg, ctx); const k = c.etapa - 1;
      const tids = [...new Set(equipo.filter((m) => m.representanteId === u.id && vigente(m, dia) && activos.has(m.territorioId)).map((m) => m.territorioId))];
      if (!tids.length) { sinTerritorio.push({ representanteId: u.id, nombre: u.fullName, meta: c.meta }); continue; }
      const cubre = (t, prov, mun) => (t.lugares ?? []).some((l) => l.provincia === prov && (!(l.municipios ?? []).length || (mun && l.municipios.includes(mun))));
      let puesto = 0;
      for (const pv of c.z.provincias) for (const l of pv.lugares) {
        const tid = tids.find((id) => cubre(activos.get(id), l.provincia, l.municipio));
        if (!tid) continue;
        sumar(tid, u, l.etapas[k]); puesto += l.etapas[k];
      }
      const resto = r2(c.meta - puesto);
      // Centavos de redondeo: al territorio donde más quedó; un resto real: parejo entre sus territorios.
      if (Math.abs(resto) < 1) { if (resto) { const mayor = tids.reduce((a, id) => ((out.get(id)?.reps.find((y) => y.representanteId === u.id)?.monto ?? 0) > (out.get(a)?.reps.find((y) => y.representanteId === u.id)?.monto ?? 0) ? id : a), tids[0]); sumar(mayor, u, resto); } }
      else for (const tid of tids) sumar(tid, u, resto / tids.length);
    }
    return { porTerritorio: out, sinTerritorio };
  }

  return { listar, guardarConfig, guardarRepresentante, vista, porTerritorio };
}
