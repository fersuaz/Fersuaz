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

/** Índice de lugares: clave de domicilio → registros de médicos con su % en ese lugar. */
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
    const tipos = new Map();
    for (const p of parts) if (!cerrada(p)) tipos.set(p.medicoId, [...(tipos.get(p.medicoId) ?? []), p.tipo]);
    const TXT = { anual: 'Aporte anual', mensual: 'Aporte mensual', rango: 'Aporte por rango' };
    const tipoDe = (medicoId, prescribe) => (medicoId && tipos.has(medicoId) ? tipos.get(medicoId).map((t) => TXT[t] ?? t).join(', ') : prescribe ? 'Médico prescriptor' : 'Sin aporte');
    return { ...v, nombreDe, tipoDe, conAporte: (id) => Boolean(id && tipos.has(id)), idx: indiceLugares(v.registros) };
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
    const items = b.registros.filter((r) => r.tipo === 'medico' && r.prescribe && !b.conAporte(r.medicoId)).map((r) => {
      const ref = montoReferencia(r.mercados, cats, b.nombreDe);
      return { id: r.id ?? r.matricula, nombre: r.nombre, matricula: r.matricula, esp: r.esp1, lugar: r.lugares?.find((l) => l.l)?.l ?? null, conFicha: Boolean(r.medicoId),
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
    for (const x of b.registros) if (x.tipo === 'institucion') for (const l of x.lugares ?? []) if (l.k) insts.set(l.k, { id: x.id ?? x.matricula, nombre: x.nombre });
    const medico = r.medicoId ? await data.get('medicos', r.medicoId) : null;
    const lugares = (r.lugares ?? []).map((l) => ({ domicilio: l.d, localidad: l.l, institucion: (l.k && insts.get(l.k)) || null,
      receta: Object.entries(l.m ?? {}).map(([merc, [cat, pct]]) => ({ nombre: b.nombreDe(merc), cat, pct })) }));
    const conAporte = b.conAporte(r.medicoId);
    return { item: { id: r.id ?? r.matricula, nombre: r.nombre, matricula: r.matriculaCloseUp ?? null, esp: r.esp1, esp2: r.esp2,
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
    return { items: todos.map((m) => ({ mercado: m, sugerido: nombreMercado(m), medicamentoId: porMerc.get(m)?.medicamentoId ?? null })),
      medicamentos: meds.filter((m) => m.activo !== false && m.estado !== 'inactivo' && m.estado !== 'rechazado').map((m) => ({ id: m.id, nombre: m.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
  }

  async function guardarMercado(actor, { mercado, medicamentoId } = {}) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'Solo la administración o la gerencia configuran los mercados.');
    const m = String(mercado ?? '').trim().slice(0, 120);
    if (!m) throw new HttpError(422, 'Falta el mercado.');
    const medId = medicamentoId ? String(medicamentoId) : null;
    if (medId && !(await data.get('medicamentos', medId))) throw new HttpError(422, 'Ese medicamento no existe.', { medicamentoId: 'Elige un medicamento de la lista.' });
    const [ya] = await data.list('closeupMercados', { mercado: m });
    const item = ya ? await data.update('closeupMercados', ya.id, { medicamentoId: medId }) : await data.insert('closeupMercados', { mercado: m, medicamentoId: medId });
    return { item };
  }

  return { instituciones, institucion, prescriptores, prescriptor, mercados, guardarMercado };
}
