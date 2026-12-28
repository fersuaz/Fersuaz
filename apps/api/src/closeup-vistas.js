/**
 * Instituciones y médicos prescriptores, a partir de la última carga aplicada del archivo de Close-Up.
 *
 * - Institución: un registro de Close-Up con Esp1 «INS». Muestra los medicamentos que salen de ahí (categoría y %)
 *   y los médicos que atienden en el mismo domicilio. Si un solo médico de ese lugar receta un medicamento, es el
 *   responsable de ese medicamento en la institución. Las instituciones no reciben aporte.
 * - Médico prescriptor: receta al menos un medicamento FERSUAZ (tiene categoría) y no está en ningún aporte abierto
 *   (anual, mensual ni por rango). Se le calcula un monto con la regla del aporte anual, pero queda BLOQUEADO:
 *   nunca se paga ni se guarda como pagable, y solo la gestión lo ve.
 */
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { montoCategoria } from './aportes-calculo.js';

const VEN = ['administrador', 'gerencia', 'supervisor', 'finanzas'];
const VEN_MONTOS = ['administrador', 'gerencia']; // el monto bloqueado solo lo ve la gestión (aprobado 26 dic. 2026)
const EDITAN = ['administrador', 'gerencia'];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const cerrada = (p) => p.estadoManual === 'cerrado' || p.estadoManual === 'cancelado';
/** «M LISIN PRENATAL A11B1» → «Lisin prenatal A11B1». */
export function nombreMercado(m) {
  const s = String(m ?? '').replace(/^M\s+/i, '').trim().toLowerCase();
  return s.replace(/^\p{L}/u, (c) => c.toUpperCase()).replace(/\b([a-z]\d+[a-z]?\d*|g\d+[a-z]?)\b/gi, (x) => x.toUpperCase());
}

/**
 * ¿El mercado de Close-Up es de un producto FERSUAZ? (28/12/2026) Solo cuentan los de nombre comercial; los que Close-Up
 * nombra por molécula no aplican. Orden: lo que decidió la gestión (aplica sí/no), si está ligado a un medicamento del
 * catálogo, o si su primera palabra es la de un medicamento del catálogo ("M KETOFLAX G01A1" ↔ "Ketoflax 400 mg").
 */
const sinTildeMin = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const marcaDe = (t) => sinTildeMin(t).replace(/^m\s+/, '').match(/[a-zñ]{3,}/)?.[0] ?? null;
export function esMercadoFersuaz(mercado, fila, marcasCatalogo) {
  if (fila?.aplica === true || fila?.aplica === false) return fila.aplica;
  if (fila?.medicamentoId) return true;
  const m = marcaDe(mercado);
  return Boolean(m && marcasCatalogo.has(m));
}
/** Quita de los registros los mercados que no son FERSUAZ; un médico sin ninguno deja de ser prescriptor. */
export function soloFersuaz(registros, aplica) {
  const f = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => aplica(k)));
  return registros.map((r) => {
    const mercados = f(r.mercados);
    return { ...r, mercados, prescribe: Boolean(r.prescribe && Object.keys(mercados).length), lugares: (r.lugares ?? []).map((l) => ({ ...l, m: f(l.m) })) };
  });
}

/** Índice de lugares: clave de domicilio → registros de médicos con su % en ese lugar. */
/** Localidad de Close-Up ("DIST NAC", "SAN PEDRO DE MACORIS") en letras normales para mostrar. */
export function nombreLocalidad(l) {
  const t = String(l ?? '').trim(); if (!t) return null;
  if (/^dist(\.|rito)?\s*nac/i.test(t)) return 'Distrito Nacional';
  const chicas = new Set(['de', 'del', 'la', 'las', 'los', 'y']);
  return t.toLowerCase().split(/\s+/).map((w, i) => (i && chicas.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/** Dónde receta un médico (28/12/2026): centro (institución, o su domicilio) y provincia o localidad, para la lista. */
export function dondeReceta(r, insts, ficha = null) {
  const ls = r.lugares ?? [];
  const conInst = ls.find((l) => l.k && insts.get(l.k));
  const inst = conInst ? insts.get(conInst.k) : null;
  const centro = inst?.nombre ?? ls.find((l) => l.d)?.d ?? ficha?.centro ?? null;
  const localidad = nombreLocalidad(conInst?.l ?? inst?.l ?? ls.find((l) => l.l)?.l) ?? (ficha?.provincia && ficha.provincia !== 'Por confirmar' ? ficha.provincia : null);
  return { centro, provincia: localidad, mas: Math.max(0, new Set(ls.map((l) => l.k || l.d).filter(Boolean)).size - 1) };
}

export function indiceLugares(registros) {
  const idx = new Map();
  for (const r of registros) {
    if (r.tipo !== 'medico') continue;
    for (const l of r.lugares ?? []) {
      if (!l.k) continue;
      if (!idx.has(l.k)) idx.set(l.k, []);
      idx.get(l.k).push({ r, m: l.m ?? {} });
    }
  }
  return idx;
}

/**
 * Detalle de una institución. `nombreDe(mercado)` da el nombre del medicamento; `tipoDe(medicoId)` su tipo de aporte.
 * Responsable: el único médico del mismo domicilio que receta ese medicamento.
 */
export function detalleInstitucion(inst, idx, { nombreDe = nombreMercado, tipoDe = () => null } = {}) {
  const claves = [...new Set((inst.lugares ?? []).map((l) => l.k).filter(Boolean))];
  const enLugar = new Map();
  for (const k of claves) for (const x of idx.get(k) ?? []) {
    const id = x.r.id ?? x.r.matricula; const prev = enLugar.get(id);
    const m = { ...(prev?.m ?? {}) };
    for (const [merc, [cat, pct]] of Object.entries(x.m)) m[merc] = m[merc] ? [Math.min(m[merc][0], cat), r2(m[merc][1] + pct)] : [cat, pct];
    enLugar.set(id, { r: x.r, m });
  }
  const meds = Object.entries(inst.mercados ?? {}).map(([merc, [cat, pct]]) => ({ mercado: merc, nombre: nombreDe(merc), cat, pct }))
    .sort((a, b) => a.cat - b.cat || b.pct - a.pct);
  const recetan = (merc) => [...enLugar.values()].filter((x) => x.m[merc]);
  const responsables = {};
  for (const md of meds) { const xs = recetan(md.mercado); if (xs.length === 1) responsables[md.mercado] = xs[0].r.id ?? xs[0].r.matricula; }
  const medicos = [...enLugar.values()].map(({ r, m }) => {
    const id = r.id ?? r.matricula;
    const receta = Object.entries(m).map(([merc, [cat, pct]]) => ({ mercado: merc, nombre: nombreDe(merc), cat, pct })).sort((a, b) => a.cat - b.cat);
    return { id, nombre: r.nombre, matricula: r.matricula, esp: r.esp1, medicoId: r.medicoId ?? null, nuestro: Boolean(r.medicoId), tipo: tipoDe(r.medicoId ?? null, receta.length > 0),
      receta, responsableDe: meds.filter((md) => responsables[md.mercado] === id).map((md) => md.nombre) };
  }).sort((a, b) => Number(b.nuestro) - Number(a.nuestro) || b.responsableDe.length - a.responsableDe.length || b.receta.length - a.receta.length || a.nombre.localeCompare(b.nombre, 'es'));
  return { id: inst.id ?? inst.matricula, nombre: inst.nombre, matricula: inst.matriculaCloseUp ?? inst.matricula,
    lugar: inst.lugares?.find((l) => l.l)?.l ?? null, region: inst.lugares?.find((l) => l.r)?.r ?? null, domicilio: inst.lugares?.find((l) => l.d)?.d ?? null,
    meds, medicos, nuestros: medicos.filter((x) => x.nuestro).length, sinDomicilio: !claves.length };
}

/** Monto de referencia (bloqueado) con la regla del aporte anual: categoría n → C n, % = %MS. */
export function montoReferencia(mercados, categorias, nombreDe = nombreMercado) {
  const cats = new Map((categorias ?? []).map((c) => [c.id, c]));
  const meds = Object.entries(mercados ?? {}).map(([merc, [cat, pct]]) => {
    const c = cats.get(`C${cat}`);
    return { mercado: merc, nombre: nombreDe(merc), cat, pct, monto: c ? montoCategoria(c, pct) : null };
  }).sort((a, b) => a.cat - b.cat || b.pct - a.pct);
  return { meds, total: r2(meds.reduce((s, x) => s + (x.monto ?? 0), 0)) };
}

export function createCloseUpVistas({ data, vigente }) {
  const activo = (u) => u?.status === STATUS.ACTIVO;
  const permitir = (ok, m) => { if (!ok) throw new HttpError(403, m); };
  const ver = (actor) => permitir(activo(actor) && VEN.includes(actor.role), 'No tienes permiso para ver Close-Up.');

  async function base() {
    const v = await vigente();
    if (!v) return null;
    const [mapa, meds, parts] = await Promise.all([data.list('closeupMercados'), data.list('medicamentos'), data.list('aporteParticipaciones')]);
    const nombreMed = new Map(meds.map((m) => [m.id, m.nombre]));
    const porMerc = new Map(mapa.map((x) => [x.mercado, x.medicamentoId ? nombreMed.get(x.medicamentoId) : null]));
    const nombreDe = (merc) => porMerc.get(merc) || nombreMercado(merc);
    const filaDe = new Map(mapa.map((x) => [x.mercado, x]));
    const marcas = new Set(meds.filter((m) => m.activo !== false).map((m) => marcaDe(m.nombre)).filter(Boolean));
    const aplica = (merc) => esMercadoFersuaz(merc, filaDe.get(merc), marcas);
    const registros = soloFersuaz(v.registros, aplica);
    const tipos = new Map();
    for (const p of parts) if (!cerrada(p)) tipos.set(p.medicoId, [...(tipos.get(p.medicoId) ?? []), p.tipo]);
    const TXT = { anual: 'Aporte anual', mensual: 'Aporte mensual', rango: 'Aporte por rango' };
    const tipoDe = (medicoId, prescribe) => (medicoId && tipos.has(medicoId) ? tipos.get(medicoId).map((t) => TXT[t] ?? t).join(', ') : prescribe ? 'Médico prescriptor' : 'Sin aporte');
    return { ...v, registros, nombreDe, tipoDe, conAporte: (id) => Boolean(id && tipos.has(id)), idx: indiceLugares(registros) };
  }
  const sinDatos = { items: [], mes: null, sinDatos: true };

  async function instituciones(actor) {
    ver(actor);
    const b = await base(); if (!b) return sinDatos;
    const items = b.registros.filter((r) => r.tipo === 'institucion').map((r) => {
      const d = detalleInstitucion(r, b.idx, { nombreDe: b.nombreDe, tipoDe: b.tipoDe });
      return { id: d.id, nombre: d.nombre, lugar: d.lugar, region: d.region, medicamentos: d.meds.length, medicos: d.medicos.length, nuestros: d.nuestros, mejorCat: d.meds[0]?.cat ?? null };
    }).sort((a, b2) => b2.nuestros - a.nuestros || b2.medicamentos - a.medicamentos || a.nombre.localeCompare(b2.nombre, 'es'));
    return { items, mes: b.carga.mes, geografia: b.carga.geografia };
  }

  async function institucion(actor, id) {
    ver(actor);
    const b = await base(); if (!b) throw new HttpError(404, 'Todavía no hay un archivo de Close-Up aplicado.');
    const r = b.registros.find((x) => x.tipo === 'institucion' && (x.id ?? x.matricula) === String(id));
    if (!r) throw new HttpError(404, 'La institución no está en el último Close-Up.');
    return { item: detalleInstitucion(r, b.idx, { nombreDe: b.nombreDe, tipoDe: b.tipoDe }), mes: b.carga.mes };
  }

  async function prescriptores(actor) {
    ver(actor);
    const b = await base(); if (!b) return sinDatos;
    const cats = (await data.list('aporteConfigs', { tipo: 'anual' })).sort((x, y) => Number(y.version) - Number(x.version))[0]?.config?.categorias ?? [];
    const montos = VEN_MONTOS.includes(actor.role);
    // Centro y provincia de cada médico: de su institución en Close-Up (o su domicilio) y, si no, de su ficha.
    const insts = new Map();
    for (const x of b.registros) if (x.tipo === 'institucion') for (const l of x.lugares ?? []) if (l.k) insts.set(l.k, { nombre: x.nombre, l: l.l ?? null });
    const fichas = new Map((await data.list('medicos')).map((m) => [m.id, m]));
    const items = b.registros.filter((r) => r.tipo === 'medico' && r.prescribe && !b.conAporte(r.medicoId)).map((r) => {
      const ref = montoReferencia(r.mercados, cats, b.nombreDe);
      const donde = dondeReceta(r, insts, r.medicoId ? fichas.get(r.medicoId) : null);
      return { id: r.id ?? r.matricula, nombre: r.nombre, matricula: r.matricula, esp: r.esp1, centro: donde.centro, provincia: donde.provincia, otrosLugares: donde.mas, conFicha: Boolean(r.medicoId),
        medicamentos: ref.meds.length, mejorCat: ref.meds[0]?.cat ?? null, ...(montos ? { montoReferencia: ref.total } : {}) };
    }).sort((a, b2) => (a.mejorCat ?? 99) - (b2.mejorCat ?? 99) || b2.medicamentos - a.medicamentos || a.nombre.localeCompare(b2.nombre, 'es'));
    return { items, mes: b.carga.mes, geografia: b.carga.geografia, conMontos: montos };
  }

  async function prescriptor(actor, id) {
    ver(actor);
    const b = await base(); if (!b) throw new HttpError(404, 'Todavía no hay un archivo de Close-Up aplicado.');
    const r = b.registros.find((x) => x.tipo === 'medico' && (x.id ?? x.matricula) === String(id));
    if (!r) throw new HttpError(404, 'El médico no está en el último Close-Up.');
    const cats = (await data.list('aporteConfigs', { tipo: 'anual' })).sort((x, y) => Number(y.version) - Number(x.version))[0]?.config?.categorias ?? [];
    const montos = VEN_MONTOS.includes(actor.role);
    const ref = montoReferencia(r.mercados, cats, b.nombreDe);
    const insts = new Map();
    for (const x of b.registros) if (x.tipo === 'institucion') for (const l of x.lugares ?? []) if (l.k) insts.set(l.k, { id: x.id ?? x.matricula, nombre: x.nombre, l: l.l ?? null });
    const medico = r.medicoId ? await data.get('medicos', r.medicoId) : null;
    const donde = dondeReceta(r, insts, medico);
    const lugares = (r.lugares ?? []).map((l) => ({ domicilio: l.d, localidad: nombreLocalidad(l.l ?? (l.k && insts.get(l.k)?.l)), institucion: (l.k && insts.get(l.k)) ? { id: insts.get(l.k).id, nombre: insts.get(l.k).nombre } : null,
      receta: Object.entries(l.m ?? {}).map(([merc, [cat, pct]]) => ({ nombre: b.nombreDe(merc), cat, pct })) }));
    const conAporte = b.conAporte(r.medicoId);
    return { item: { id: r.id ?? r.matricula, nombre: r.nombre, matricula: r.matriculaCloseUp ?? null, esp: r.esp1, esp2: r.esp2, centro: donde.centro, provincia: donde.provincia,
      medico: medico ? { id: medico.id, nombre: medico.nombre, especialidad: medico.especialidad ?? null, provincia: medico.provincia ?? null } : null,
      tipo: b.tipoDe(r.medicoId ?? null, r.prescribe), prescriptor: r.prescribe && !conAporte, bloqueado: !conAporte,
      meds: ref.meds.map((m) => (montos ? m : { ...m, monto: undefined })), ...(montos ? { totalReferencia: ref.total } : {}), lugares,
      sinCategorias: montos && !cats.length },
    mes: b.carga.mes, conMontos: montos };
  }

  async function mercados(actor) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'Solo la administración o la gerencia configuran los mercados.');
    const v = await vigente();
    const [mapa, meds] = await Promise.all([data.list('closeupMercados'), data.list('medicamentos')]);
    const enArchivo = v ? [...new Set(v.registros.flatMap((r) => Object.keys(r.mercados ?? {})))] : [];
    const todos = [...new Set([...enArchivo, ...mapa.map((x) => x.mercado)])].sort();
    const porMerc = new Map(mapa.map((x) => [x.mercado, x]));
    const marcas = new Set(meds.filter((m) => m.activo !== false).map((m) => marcaDe(m.nombre)).filter(Boolean));
    return { items: todos.map((m) => ({ mercado: m, sugerido: nombreMercado(m), medicamentoId: porMerc.get(m)?.medicamentoId ?? null,
      aplicaManual: porMerc.get(m)?.aplica ?? null, aplica: esMercadoFersuaz(m, porMerc.get(m), marcas), aplicaAuto: esMercadoFersuaz(m, porMerc.get(m) ? { ...porMerc.get(m), aplica: null } : null, marcas) })),
      medicamentos: meds.filter((m) => m.activo !== false && m.estado !== 'inactivo' && m.estado !== 'rechazado').map((m) => ({ id: m.id, nombre: m.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
  }

  async function guardarMercado(actor, { mercado, medicamentoId, aplica } = {}) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'Solo la administración o la gerencia configuran los mercados.');
    const m = String(mercado ?? '').trim().slice(0, 120);
    if (!m) throw new HttpError(422, 'Falta el mercado.');
    const medId = medicamentoId ? String(medicamentoId) : null;
    if (medId && !(await data.get('medicamentos', medId))) throw new HttpError(422, 'Ese medicamento no existe.', { medicamentoId: 'Elige un medicamento de la lista.' });
    const [ya] = await data.list('closeupMercados', { mercado: m });
    // aplica: true / false / null (automático). Si no viene, se deja como estaba.
    const ap = aplica === undefined ? (ya?.aplica ?? null) : aplica === true || aplica === false ? aplica : null;
    const medFinal = medicamentoId === undefined && ya ? ya.medicamentoId : medId;
    const item = ya ? await data.update('closeupMercados', ya.id, { medicamentoId: medFinal, aplica: ap }) : await data.insert('closeupMercados', { mercado: m, medicamentoId: medId, aplica: ap });
    return { item };
  }

  return { instituciones, institucion, prescriptores, prescriptor, mercados, guardarMercado };
}
