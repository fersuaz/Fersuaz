/**
 * Close Up: plataforma externa que verifica las prescripciones de los médicos. Se actualiza el día 18 de cada mes.
 * La gestión registra aquí, por médico y mes, los medicamentos de FERSUAZ que Close Up muestra en cada categoría
 * (C1 a C7, las mismas del aporte anual) con su porcentaje de prescripción, y le envía al médico un reporte amable.
 */
import { AuthError as HttpError } from './auth.js';
import { STATUS } from './roles.js';
import { saludoMedico } from './recordatorios.js';

const EDITAN = ['administrador', 'gerencia'];
const VEN = [...EDITAN, 'supervisor', 'finanzas'];
const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export const nombreMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;
const pctTxt = (n) => `${Number(n).toLocaleString('es-DO', { maximumFractionDigits: 2 })} %`;

/** Texto del reporte para el médico. Con medicamentos: por categoría; sin ellos: un mensaje de confianza. */
export function textoReporte({ mes, items, categorias = [], nota = null }) {
  const etq = new Map(categorias.map((c) => [c.id, c.etiqueta && c.etiqueta !== c.id ? `${c.id}, ${c.etiqueta}` : c.id]));
  const conPct = items.filter((i) => Number(i.pct) > 0);
  const despedida = 'Con aprecio,\nDepartamento Comercial de Laboratorio FERSUAZ';
  const extra = nota ? `\n\n${nota}` : '';
  if (!conPct.length) {
    return {
      titulo: `Su reporte de Close Up de ${nombreMes(mes)}`,
      texto: `Gracias por su tiempo y por la confianza que nos brinda.\n\nEn la actualización de Close Up de ${nombreMes(mes)} todavía no se muestra apoyo a nuestros medicamentos. Lo entendemos: cada paciente es distinto y usted siempre elige lo mejor para cada uno.\n\nSeguimos confiando en usted y estamos a su disposición. Su representante de FERSUAZ con gusto le comparte información de nuestros productos cuando usted lo desee.${extra}\n\n${despedida}`,
    };
  }
  const porCat = new Map();
  for (const i of conPct) { const k = i.categoria ?? 'Otros'; if (!porCat.has(k)) porCat.set(k, []); porCat.get(k).push(i); }
  const bloques = [...porCat].sort(([a], [b]) => String(a).localeCompare(String(b), 'es', { numeric: true }))
    .map(([c, xs]) => `${etq.get(c) ?? c}\n${xs.sort((a, b) => b.pct - a.pct).map((i) => `• ${i.medicamento}: ${pctTxt(i.pct)} de sus prescripciones`).join('\n')}`).join('\n\n');
  return {
    titulo: `Su reporte de Close Up de ${nombreMes(mes)}`,
    texto: `¡Muchas gracias por confiar en los medicamentos de Laboratorio FERSUAZ!\n\nAsí se ven sus prescripciones de nuestros productos en la actualización de Close Up de ${nombreMes(mes)}:\n\n${bloques}\n\nCada receta nos ayuda a acompañar mejor a sus pacientes. Para nosotros es un honor contar con usted.${extra}\n\n${despedida}`,
  };
}

/**
 * Medicamentos del médico con su categoría y su % de prescripción, sin montos.
 * Fuente del %: el último Close Up enviado al médico; si un medicamento no sale ahí, el último mes cerrado de su aporte.
 * Incluye los medicamentos de sus aportes abiertos (anual, mensual y por rango) y los que muestre Close Up.
 */
export function prescripcionesMedico({ participaciones = [], periodos = [], reportes = [], nombres = new Map(), categorias = [] }) {
  const etq = new Map(categorias.map((c) => [c.id, c.etiqueta && c.etiqueta !== c.id ? c.etiqueta : null]));
  const abiertas = participaciones.filter((p) => p.estadoManual !== 'cerrado' && p.estadoManual !== 'cancelado');
  const items = new Map();
  const item = (id) => {
    if (!items.has(id)) items.set(id, { medicamentoId: id, medicamento: nombres.get(id) ?? 'Medicamento', categoria: null, pct: null, fuente: null, mes: null, tipos: [] });
    return items.get(id);
  };
  for (const p of abiertas) for (const m of p.medicamentos ?? []) {
    const x = item(m.medicamentoId);
    if (!x.tipos.includes(p.tipo)) x.tipos.push(p.tipo);
    x.categoria ??= m.categoria ?? null;
  }
  // Respaldo: el último mes cerrado de cada aporte abierto (solo % válidos de 0 a 100).
  const ids = new Set(abiertas.map((p) => p.id));
  for (const per of [...periodos].filter((x) => ids.has(x.participacionId)).sort((a, b) => a.mes.localeCompare(b.mes))) {
    for (const m of per.resultado?.meds ?? []) {
      const pct = Number(m.pct);
      if (m.pct == null || !Number.isFinite(pct) || pct < 0 || pct > 100 || !items.has(m.medicamentoId)) continue;
      const x = items.get(m.medicamentoId);
      if (x.fuente === 'cierre' && x.mes > per.mes) continue;
      Object.assign(x, { pct: Math.round(pct * 100) / 100, fuente: 'cierre', mes: per.mes, categoria: x.categoria ?? m.categoria ?? null });
    }
  }
  // Close Up manda: el último reporte enviado.
  const ultimo = reportes.filter((r) => r.enviadoAt).sort((a, b) => b.mes.localeCompare(a.mes))[0] ?? null;
  for (const i of ultimo?.items ?? []) {
    const x = item(i.medicamentoId);
    if (i.medicamento && x.medicamento === 'Medicamento') x.medicamento = i.medicamento;
    Object.assign(x, { categoria: i.categoria ?? x.categoria, pct: Number(i.pct) || 0, fuente: 'closeup', mes: ultimo.mes });
  }
  const lista = [...items.values()].map((x) => ({ ...x, categoriaEtiqueta: x.categoria ? etq.get(x.categoria) ?? null : null }))
    .sort((a, b) => String(a.categoria ?? 'Z').localeCompare(String(b.categoria ?? 'Z'), 'es', { numeric: true }) || (b.pct ?? -1) - (a.pct ?? -1) || a.medicamento.localeCompare(b.medicamento, 'es'));
  return { mesCloseUp: ultimo?.mes ?? null, items: lista };
}

export function createCloseUp({ data, users, notificar = async () => {}, audit = async () => {}, configAnual = async () => null }) {
  const activo = (u) => u?.status === STATUS.ACTIVO;
  const permitir = (ok, m) => { if (!ok) throw new HttpError(403, m); };
  const categorias = async () => (await configAnual())?.config?.categorias ?? [];

  /** Médicos del programa de aportes (el anual primero) con el estado de su Close Up del mes. */
  async function listar(actor, mes) {
    permitir(activo(actor) && VEN.includes(actor.role), 'No tienes permiso para ver Close Up.');
    if (!MES_RE.test(String(mes))) throw new HttpError(422, 'Mes no válido.');
    const [parts, medicos, reportes, meds] = await Promise.all([data.list('aporteParticipaciones'), data.list('medicos'), data.list('closeupReportes', { mes }), data.list('medicamentos')]);
    const porMed = new Map();
    for (const p of parts) {
      if (p.estadoManual === 'cerrado' || p.estadoManual === 'cancelado') continue;
      const x = porMed.get(p.medicoId) ?? { tipos: new Set(), medicamentos: [] };
      x.tipos.add(p.tipo); for (const m of p.medicamentos ?? []) x.medicamentos.push(m);
      porMed.set(p.medicoId, x);
    }
    const nombreMed = new Map(meds.map((m) => [m.id, m.nombre]));
    const rep = new Map(reportes.map((r) => [r.medicoId, r]));
    const items = medicos.filter((m) => porMed.has(m.id) || rep.has(m.id)).map((m) => {
      const x = porMed.get(m.id) ?? { tipos: new Set(), medicamentos: [] }; const r = rep.get(m.id) ?? null;
      return { medicoId: m.id, nombre: m.nombre, saludo: saludoMedico(m), especialidad: m.especialidad, provincia: m.provincia, municipio: m.municipio, conCuenta: Boolean(m.usuarioId),
        tipos: [...x.tipos], anual: x.tipos.has('anual'),
        delPrograma: x.medicamentos.map((d) => ({ medicamentoId: d.medicamentoId, medicamento: nombreMed.get(d.medicamentoId) ?? 'Medicamento', categoria: d.categoria ?? null })),
        reporte: r ? { id: r.id, items: r.items ?? [], nota: r.nota, enviadoAt: r.enviadoAt, envios: Number(r.envios) || 0, actualizado: r.updatedAt ?? r.createdAt } : null,
        estado: !r ? 'sin_cargar' : r.enviadoAt ? 'enviado' : 'guardado' };
    }).sort((a, b) => Number(b.anual) - Number(a.anual) || a.nombre.localeCompare(b.nombre, 'es'));
    const c = (e) => items.filter((i) => i.estado === e).length;
    return { mes, items, categorias: await categorias(), conteos: { total: items.length, sin_cargar: c('sin_cargar'), guardado: c('guardado'), enviado: c('enviado') }, puedeEditar: EDITAN.includes(actor.role),
      medicamentos: meds.filter((m) => m.activo !== false && m.estado !== 'inactivo' && m.estado !== 'rechazado').map((m) => ({ id: m.id, nombre: m.nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
  }

  function limpiarItems(xs, cats, nombres) {
    const e = {}; const ids = new Set(cats.map((c) => c.id)); const vistos = new Set();
    const out = (Array.isArray(xs) ? xs : []).slice(0, 60).map((x, i) => {
      const medicamentoId = String(x?.medicamentoId ?? '');
      const pct = Number(String(x?.pct ?? '').replace(',', '.'));
      if (!nombres.has(medicamentoId)) { e[`items.${i}`] = 'Elige el medicamento.'; return null; }
      if (!ids.has(x?.categoria)) { e[`items.${i}`] = 'Elige la categoría (C1 a C7).'; return null; }
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) { e[`items.${i}`] = 'El porcentaje va de 0 a 100.'; return null; }
      if (vistos.has(medicamentoId)) { e[`items.${i}`] = 'Ese medicamento está repetido.'; return null; }
      vistos.add(medicamentoId);
      return { categoria: x.categoria, medicamentoId, medicamento: nombres.get(medicamentoId), pct: Math.round(pct * 100) / 100 };
    }).filter(Boolean);
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los medicamentos marcados.', e);
    return out;
  }

  /** Guardar (y opcionalmente enviar) el Close Up de un médico en un mes. Sin medicamentos = sin apoyo este mes. */
  async function guardar(actor, { medicoId, mes, items = [], nota = '', enviar = false } = {}) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'Solo la administración o la gerencia registran Close Up.');
    if (!MES_RE.test(String(mes))) throw new HttpError(422, 'Mes no válido.', { mes: 'Elige el mes.' });
    const m = await data.get('medicos', String(medicoId ?? ''));
    if (!m) throw new HttpError(404, 'El médico no existe.');
    const cats = await categorias();
    if (!cats.length) throw new HttpError(409, 'Primero configura las categorías del aporte anual (C1 a C7).');
    const nombres = new Map((await data.list('medicamentos')).map((x) => [x.id, x.nombre]));
    const limpios = limpiarItems(items, cats, nombres);
    const notaL = String(nota ?? '').trim().slice(0, 600) || null;
    const [ya] = await data.list('closeupReportes', { medicoId: m.id, mes });
    const r = ya ? await data.update('closeupReportes', ya.id, { items: limpios, nota: notaL, cargadoPor: actor.id }) : await data.insert('closeupReportes', { medicoId: m.id, mes, items: limpios, nota: notaL, cargadoPor: actor.id, envios: 0 });
    await audit({ actorId: actor.id, action: ya ? 'closeup_corregido' : 'closeup_cargado', entity: 'medico', entityId: m.id, before: ya ? { items: ya.items } : null, after: { mes, items: limpios.length } });
    if (!enviar) return { item: r, enviado: false };
    return enviarReporte(actor, r.id);
  }

  /** Enviar al médico su reporte (campana y correo). Requiere que el médico tenga cuenta. */
  async function enviarReporte(actor, id) {
    permitir(activo(actor) && EDITAN.includes(actor.role), 'Solo la administración o la gerencia envían reportes de Close Up.');
    const r = await data.get('closeupReportes', String(id));
    if (!r) throw new HttpError(404, 'El reporte no existe.');
    const m = await data.get('medicos', r.medicoId);
    if (!m?.usuarioId) throw new HttpError(409, 'Este médico todavía no tiene cuenta en FERSUAZ.NET: el reporte queda guardado y se le puede enviar cuando la cree.');
    const u = await users.findUserById(m.usuarioId);
    if (!activo(u)) throw new HttpError(409, 'La cuenta del médico no está activa.');
    const t = textoReporte({ mes: r.mes, items: r.items ?? [], categorias: await categorias(), nota: r.nota });
    await notificar(u.id, { tipo: 'closeup', titulo: t.titulo, texto: t.texto, enlace: '#miCloseUp', saludo: saludoMedico(m) });
    const out = await data.update('closeupReportes', r.id, { enviadoAt: new Date().toISOString(), enviadoPor: actor.id, envios: (Number(r.envios) || 0) + 1 });
    await audit({ actorId: actor.id, action: 'closeup_enviado', entity: 'medico', entityId: m.id, after: { mes: r.mes } });
    return { item: out, enviado: true };
  }

  /** El médico ve sus reportes enviados. */
  async function mios(actor) {
    permitir(activo(actor) && actor.role === 'medico', 'Solo para médicos.');
    const m = (await data.list('medicos')).find((x) => x.usuarioId === actor.id);
    if (!m) return { items: [], categorias: [] };
    const xs = (await data.list('closeupReportes', { medicoId: m.id })).filter((r) => r.enviadoAt).sort((a, b) => b.mes.localeCompare(a.mes));
    return { items: xs.map((r) => ({ mes: r.mes, items: r.items ?? [], nota: r.nota, enviadoAt: r.enviadoAt })), categorias: await categorias(), saludo: saludoMedico(m) };
  }

  /** El médico ve sus medicamentos, la categoría de cada uno y su % de prescripción (sin montos). */
  async function prescripciones(actor) {
    permitir(activo(actor) && actor.role === 'medico', 'Solo para médicos.');
    const m = (await data.list('medicos')).find((x) => x.usuarioId === actor.id);
    if (!m) return { mesCloseUp: null, items: [], categorias: [] };
    const [participaciones, reportes, meds, cats] = await Promise.all([data.list('aporteParticipaciones', { medicoId: m.id }), data.list('closeupReportes', { medicoId: m.id }), data.list('medicamentos'), categorias()]);
    const periodos = (await Promise.all(participaciones.map((p) => data.list('aportePeriodos', { participacionId: p.id })))).flat();
    const r = prescripcionesMedico({ participaciones, periodos, reportes, nombres: new Map(meds.map((x) => [x.id, x.nombre])), categorias: cats });
    return { ...r, categorias: cats.map((c) => ({ id: c.id, etiqueta: c.etiqueta ?? null })) };
  }

  return { listar, guardar, enviarReporte, mios, prescripciones };
}
