// Desempeño Comercial: territorios del reporte de ventas (T1 a T19) y el equipo que comparte cada uno.
// - Cada territorio lo comparten vendedores, visitadores y promotores (cualquier representante).
// - Todos ven los resultados de sus territorios; nadie del equipo puede cambiarlos.
// - Administración y gerencia editan; el supervisor y finanzas solo consultan.
// - Un representante solo recibe los territorios donde está ACTIVO en el equipo: el filtro va en la consulta.
import { AuthError as HttpError } from './auth.js';
import { DIVISION } from './datos/division-territorial.js';
import { solapes, provinciaOficial, municipioOficial, zonaEfectiva } from './territorio.js';

export const EDITAN = Object.freeze(['administrador', 'gerencia']);
export const CONSULTAN = Object.freeze(['administrador', 'gerencia', 'supervisor', 'finanzas']);
export const POSICIONES_EQUIPO = Object.freeze(['Vendedor', 'Visitador', 'Promotora', 'PVC']);

const P = (provincia, municipios = []) => ({ provincia, municipios });
/** Los 19 territorios del reporte "Logros de Ventas: Territorios", con lo que el negocio dijo que incluyen. */
export const TERRITORIOS_BASE = Object.freeze([
  { codigo: 'T1', nombre: 'La Costa Noreste', lugares: [P('Espaillat', ['Jamao al Norte', 'Gaspar Hernández']), P('María Trinidad Sánchez', ['Río San Juan', 'Cabrera', 'Nagua']), P('Samaná')], nota: 'Incluye también Sabaneta de Yásica (distrito municipal de Sosúa, Puerto Plata).' },
  { codigo: 'T2', nombre: 'Puerto Plata', lugares: [P('Puerto Plata')] },
  { codigo: 'T3', nombre: 'La Vega y Jarabacoa', lugares: [P('La Vega', ['Concepción de La Vega', 'Jarabacoa'])] },
  { codigo: 'T4', nombre: 'Santiago', lugares: [P('Santiago', ['Santiago de los Caballeros'])] },
  { codigo: 'T5', nombre: 'Bonao', lugares: [P('Monseñor Nouel', ['Bonao'])] },
  { codigo: 'T6', nombre: 'San Francisco de Macorís', lugares: [P('Duarte')] },
  { codigo: 'T7', nombre: 'Moca, Villa Tapia, Salcedo y Tenares', lugares: [P('Espaillat', ['Moca']), P('Hermanas Mirabal')] },
  { codigo: 'T8', nombre: 'La Línea Corta', lugares: [P('Santiago', ['Villa González', 'Bisonó']), P('Valverde', ['Mao', 'Esperanza']), P('Santiago Rodríguez')], nota: 'Bisonó es Navarrete.' },
  { codigo: 'T9', nombre: 'Cotuí, Rincón, Jima y Fantino', lugares: [P('Sánchez Ramírez', ['Cotuí', 'Fantino']), P('La Vega', ['Jima Abajo'])] },
  { codigo: 'T10', nombre: 'San José de las Matas', lugares: [P('Santiago', ['San José de las Matas'])] },
  { codigo: 'T11', nombre: 'Maimón y Piedra Blanca', lugares: [P('Monseñor Nouel', ['Maimón', 'Piedra Blanca'])] },
  { codigo: 'T12', nombre: 'Constanza y Tireo', lugares: [P('La Vega', ['Constanza'])] },
  { codigo: 'T13', nombre: 'La Línea Larga', lugares: [P('Dajabón'), P('Monte Cristi')] },
  { codigo: 'T14', nombre: 'Villa Altagracia y Pedro Brand', lugares: [P('San Cristóbal', ['Villa Altagracia']), P('Santo Domingo', ['Pedro Brand'])] },
  { codigo: 'T15', nombre: 'Villa Consuelo', lugares: [P('Distrito Nacional')], nota: 'Villa Consuelo es un sector del Distrito Nacional.' },
  { codigo: 'T16', nombre: 'El Sur', lugares: ['Azua', 'Bahoruco', 'Barahona', 'Elías Piña', 'Independencia', 'Pedernales', 'Peravia', 'San Cristóbal', 'San José de Ocoa', 'San Juan'].map((p) => P(p)) },
  { codigo: 'T17', nombre: 'El Este', lugares: ['El Seibo', 'Hato Mayor', 'La Altagracia', 'La Romana', 'San Pedro de Macorís'].map((p) => P(p)) },
  { codigo: 'T18', nombre: 'Santo Domingo', lugares: [P('Santo Domingo')] },
  { codigo: 'T19', nombre: 'Otros (Distribuidoras)', lugares: [], nota: 'Ventas a distribuidoras: no tienen provincia.' },
]);

const numT = (c) => Number(String(c).slice(1));
export const ordenTerritorio = (a, b) => numT(a.codigo) - numT(b.codigo);
const esFecha = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

/** Lugares de un territorio como zona ({ provincias, municipios }) para compararlos con las zonas de los representantes. */
export function comoZona(lugares = []) {
  const provincias = []; const municipios = {};
  for (const l of lugares) { provincias.push(l.provincia); if (l.municipios?.length) municipios[l.provincia] = [...l.municipios]; }
  return { provincias, municipios };
}
// Lugares que el reporte nombra distinto a la división oficial (distritos municipales y nombres cortos).
const LUGAR_ALIAS = {
  rincon: ['La Vega', 'Jima Abajo'], jima: ['La Vega', 'Jima Abajo'], 'jima abajo': ['La Vega', 'Jima Abajo'], 'jima arriba': ['La Vega', 'Jima Abajo'], tireo: ['La Vega', 'Constanza'],
};
const sinTildeL = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Un lugar del nombre del reporte: su provincia y municipio oficiales, o la provincia completa, o null si no se reconoce. */
export function lugarOficial(nombre) {
  const k = sinTildeL(nombre); if (!k) return null;
  if (LUGAR_ALIAS[k]) return { provincia: LUGAR_ALIAS[k][0], municipio: LUGAR_ALIAS[k][1] };
  // El nombre exacto de una provincia (Puerto Plata, Santo Domingo, La Vega) es la provincia completa.
  const exacta = Object.keys(DIVISION).find((p) => sinTildeL(p) === k);
  if (exacta) return { provincia: exacta, municipio: null };
  const hallados = Object.keys(DIVISION).map((p) => [p, municipioOficial(p, nombre)]).filter(([, m]) => m);
  if (hallados.length === 1) return { provincia: hallados[0][0], municipio: hallados[0][1] };
  const prov = provinciaOficial(nombre);
  if (prov) return { provincia: prov, municipio: null };
  return null; // no existe o es ambiguo (el mismo nombre en dos provincias)
}
/**
 * Lee el nombre del territorio en el reporte ("Cotuí, Rincón, Jima y Fantino") y devuelve sus lugares con la provincia
 * de cada uno: [{ provincia, municipios }], más los nombres que no se reconocen.
 */
export function lugaresDeNombre(nombre) {
  const partes = String(nombre ?? '').replace(/\([^)]*\)/g, ' ').split(/,|\s+y\s+|\s+e\s+|\//i).map((x) => x.trim()).filter(Boolean);
  const por = new Map(); const sinReconocer = []; const nombres = [];
  for (const x of partes) {
    const l = lugarOficial(x);
    if (!l) { sinReconocer.push(x); continue; }
    nombres.push({ texto: x, ...l });
    if (!por.has(l.provincia)) por.set(l.provincia, new Set());
    if (l.municipio === null) por.set(l.provincia, null); // la provincia completa
    else if (por.get(l.provincia)) por.get(l.provincia).add(l.municipio);
  }
  return { lugares: [...por].map(([provincia, ms]) => ({ provincia, municipios: ms ? [...ms] : [] })), nombres, sinReconocer };
}
/** Lugares que el nombre del reporte menciona y que el territorio no incluye. */
export function faltanEnTerritorio(nombre, lugares = []) {
  const z = comoZona(lugares);
  return lugaresDeNombre(nombre).nombres.filter((n) => {
    if (!z.provincias.includes(n.provincia)) return true;
    const ms = z.municipios[n.provincia];
    return n.municipio && ms?.length ? !ms.includes(n.municipio) : false;
  });
}
/** ¿El miembro está vigente en la fecha? */
export const vigente = (m, dia) => m.activo === true && m.desde <= dia && (!m.hasta || m.hasta >= dia);

/** Valida la lista de lugares contra la división oficial. Devuelve { lugares } o { error }. */
export function validarLugares(lista) {
  if (!Array.isArray(lista)) return { error: 'Los lugares deben ser una lista.' };
  const out = [];
  for (const l of lista) {
    const ms = DIVISION[l?.provincia];
    if (!ms) return { error: `"${l?.provincia ?? ''}" no es una provincia oficial.` };
    const muni = [...new Set(Array.isArray(l.municipios) ? l.municipios : [])];
    const malo = muni.find((m) => !ms.includes(m));
    if (malo) return { error: `"${malo}" no es un municipio de ${l.provincia}.` };
    if (out.some((x) => x.provincia === l.provincia)) return { error: `${l.provincia} está repetida.` };
    out.push({ provincia: l.provincia, municipios: muni.length === ms.length ? [] : muni });
  }
  return { lugares: out };
}

export function createDesempenoTerritorios({ data, users, audit, hoy }) {
  const activo = (u) => u?.status === 'activo';
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (fields) => { throw new HttpError(422, 'Revisa los campos marcados.', fields); };
  const noExiste = () => { throw new HttpError(404, 'Ese territorio no existe o no lo tienes asignado.'); };
  const consulta = (u) => activo(u) && CONSULTAN.includes(u.role);
  const edita = (u) => activo(u) && EDITAN.includes(u.role);

  /**
   * IDs de los territorios que el actor puede ver HOY. null = todos (gestión).
   * Para un representante la lista sale de una consulta filtrada por SU id en el servidor.
   */
  /** Zonas reales de todos (sin los municipios que cubre otro de la misma posición). */
  async function zonasEfectivas() {
    const [zs, us] = await Promise.all([data.list('zonas'), users.listUsers()]);
    const U = new Map(us.map((u) => [u.id, u]));
    const pos = (id) => U.get(id)?.position ?? null;
    const activos = zs.filter((z) => U.get(z.representanteId)?.status === 'activo' && U.get(z.representanteId)?.role === 'representante');
    return new Map(zs.map((z) => [z.representanteId, zonaEfectiva(z, activos.filter((o) => o.representanteId !== z.representanteId && pos(o.representanteId) && pos(o.representanteId) === pos(z.representanteId)))]));
  }
  async function visiblesPara(actor) {
    if (consulta(actor)) return null;
    permitir(activo(actor) && actor.role === 'representante', 'Solo el equipo comercial y la gestión ven los territorios.');
    const dia = hoy();
    const [suyas, todos, zonas] = await Promise.all([data.list('territorioEquipo', { representanteId: actor.id }), data.list('territorios'), zonasEfectivas()]);
    const z = zonas.get(actor.id);
    const T = new Map(todos.map((t) => [t.id, t]));
    // En el equipo, pero solo si su zona cubre el territorio (o si no tiene zona). Fuera de su zona no lo ve.
    const equipo = new Set(suyas.filter((m) => m.activo && vigente(m, dia) && T.get(m.territorioId) && zonaCubre(T.get(m.territorioId), z) !== 'no').map((m) => m.territorioId));
    if (equipo.size) return equipo;
    // Sin equipo asignado: ve los territorios de su zona (provincias y municipios), salvo de los que lo quitaron.
    if (!z || !(z.provincias ?? []).length) return equipo;
    const quitado = new Set(suyas.filter((m) => !m.activo).map((m) => m.territorioId));
    return new Set(todos.filter((t) => t.estado !== 'inactivo' && !quitado.has(t.id) && zonaCubre(t, z) === 'si' && (t.lugares ?? []).length).map((t) => t.id));
  }
  async function puedeVer(actor, territorioId) { const v = await visiblesPara(actor); return v === null || v.has(territorioId); }

  async function iniciar(actor) {
    permitir(edita(actor), 'Solo la administración o la gerencia crean los territorios.');
    const ya = new Set((await data.list('territorios')).map((t) => t.codigo));
    const nuevos = [];
    for (const t of TERRITORIOS_BASE) {
      if (ya.has(t.codigo)) continue;
      nuevos.push(await data.insert('territorios', { codigo: t.codigo, nombre: t.nombre, lugares: t.lugares, nota: t.nota ?? null, estado: 'activo', creadoPor: actor.id }));
    }
    if (nuevos.length) await audit({ actorId: actor.id, action: 'territorios_creados', entity: 'territorio', entityId: 'base', after: { codigos: nuevos.map((t) => t.codigo) } });
    return { creados: nuevos.length };
  }

  const reps = async () => (await users.listUsers()).filter((u) => u.role === 'representante' && u.status === 'activo' && POSICIONES_EQUIPO.includes(u.position));
  const persona = (u) => (u ? { representanteId: u.id, nombre: u.fullName, posicion: u.position ?? null } : null);

  /** Sugeridos: representantes activos cuya zona comparte provincias o municipios con el territorio y aún no están. */
  function sugeridosPara(t, enEquipo, todos, zonas) {
    const z = comoZona(t.lugares);
    if (!z.provincias.length) return [];
    return todos.filter((u) => !enEquipo.has(u.id) && zonas.get(u.id) && solapes(z, zonas.get(u.id)).length)
      .map((u) => ({ ...persona(u), coincide: solapes(z, zonas.get(u.id)).map((s) => (s.municipios ? `${s.municipios.join(', ')} (${s.provincia})` : s.provincia)).join('; ') }))
      .sort((a, b) => POSICIONES_EQUIPO.indexOf(a.posicion) - POSICIONES_EQUIPO.indexOf(b.posicion) || a.nombre.localeCompare(b.nombre, 'es'));
  }

  /** Si la zona del representante cubre el territorio: 'si', 'no' (fuera de su zona) o 'sin_zona'. */
  function zonaCubre(t, z) {
    if (!z || !(z.provincias ?? []).length) return 'sin_zona';
    const tz = comoZona(t.lugares);
    if (!tz.provincias.length) return 'si';
    return solapes(tz, z).length ? 'si' : 'no';
  }
  async function listar(actor) {
    const vis = await visiblesPara(actor);
    const dia = hoy();
    const ts = (await data.list('territorios')).filter((t) => vis === null || vis.has(t.id)).sort(ordenTerritorio);
    if (vis !== null) return { items: ts.filter((t) => t.estado === 'activo').map((t) => ({ id: t.id, codigo: t.codigo, nombre: t.nombre, lugares: t.lugares })), puedeEditar: false };
    const [equipo, todos] = await Promise.all([data.list('territorioEquipo'), users.listUsers()]);
    const porId = new Map(todos.map((u) => [u.id, u]));
    const zonas = await zonasEfectivas();
    const activos = await reps();
    return {
      puedeEditar: edita(actor), base: TERRITORIOS_BASE.length, faltan: TERRITORIOS_BASE.filter((b) => !ts.some((t) => t.codigo === b.codigo)).length,
      items: ts.map((t) => {
        const miembros = equipo.filter((m) => m.territorioId === t.id && vigente(m, dia));
        return { ...t, equipo: miembros.map((m) => ({ id: m.id, desde: m.desde, ...persona(porId.get(m.representanteId)), enZona: zonaCubre(t, zonas.get(m.representanteId)) })),
          sugeridos: sugeridosPara(t, new Set(miembros.map((m) => m.representanteId)), activos, zonas) };
      }),
    };
  }

  async function ver(actor, id) {
    if (!(await puedeVer(actor, String(id)))) noExiste();
    const t = await data.get('territorios', String(id));
    if (!t) noExiste();
    const base = { id: t.id, codigo: t.codigo, nombre: t.nombre, lugares: t.lugares, nota: t.nota, estado: t.estado };
    if (!consulta(actor)) return base;
    const [equipo, todos] = await Promise.all([data.list('territorioEquipo', { territorioId: t.id }), users.listUsers()]);
    const porId = new Map(todos.map((u) => [u.id, u]));
    const zonas = await zonasEfectivas();
    const dia = hoy();
    const fila = (m) => ({ id: m.id, desde: m.desde, hasta: m.hasta ?? null, activo: m.activo, vigente: vigente(m, dia), motivo: m.motivo ?? null,
      ...persona(porId.get(m.representanteId)), enZona: zonaCubre(t, zonas.get(m.representanteId)), agregadoPor: porId.get(m.agregadoPor)?.fullName ?? null, quitadoPor: porId.get(m.quitadoPor)?.fullName ?? null, creado: m.createdAt });
    const actuales = equipo.filter((m) => m.activo);
    return { ...base, puedeEditar: edita(actor), equipo: actuales.map(fila), historial: equipo.map(fila).sort((a, b) => String(b.creado).localeCompare(String(a.creado))),
      sugeridos: sugeridosPara(t, new Set(actuales.map((m) => m.representanteId)), await reps(), zonas),
      disponibles: (await reps()).filter((u) => !actuales.some((m) => m.representanteId === u.id)).map(persona).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
  }

  async function agregar(actor, id, { representanteId, desde, motivo } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cambian los equipos.');
    const t = await data.get('territorios', String(id)); if (!t) noExiste();
    const u = representanteId ? await users.findUserById(String(representanteId)) : null;
    const e = {};
    if (!u || u.role !== 'representante' || u.status !== 'activo' || !POSICIONES_EQUIPO.includes(u.position)) e.representanteId = 'Elige un vendedor, visitador, promotora o PVC activo.';
    const d = desde ?? hoy();
    if (!esFecha(d)) e.desde = 'Elige la fecha desde la que forma parte del equipo.';
    if (Object.keys(e).length) invalido(e);
    if ((await data.list('territorioEquipo', { territorioId: t.id, representanteId: u.id, activo: true })).length) throw new HttpError(409, `${u.fullName} ya está en el equipo de ${t.codigo}.`);
    const m = await data.insert('territorioEquipo', { territorioId: t.id, representanteId: u.id, activo: true, desde: d, hasta: null, motivo: String(motivo ?? '').trim().slice(0, 300) || null, agregadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'territorio_equipo_agregado', entity: 'territorio', entityId: t.id, after: { territorio: t.codigo, representanteId: u.id, nombre: u.fullName, desde: d } });
    return m;
  }

  /** Quita a alguien del equipo: no se borra, queda inactivo con fecha "hasta" (historial). */
  async function quitar(actor, id, miembroId, { hasta, motivo } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cambian los equipos.');
    const m = await data.get('territorioEquipo', String(miembroId));
    if (!m || m.territorioId !== String(id)) throw new HttpError(404, 'Esa persona no está en el equipo de este territorio.');
    if (!m.activo) throw new HttpError(409, 'Ya no está en el equipo.');
    const h = hasta ?? hoy();
    if (!esFecha(h) || h < m.desde) invalido({ hasta: `La fecha de salida no puede ser antes de la de entrada (${m.desde}).` });
    const out = await data.update('territorioEquipo', m.id, { activo: false, hasta: h, quitadoPor: actor.id, motivo: String(motivo ?? '').trim().slice(0, 300) || m.motivo || null });
    await audit({ actorId: actor.id, action: 'territorio_equipo_quitado', entity: 'territorio', entityId: m.territorioId, before: { activo: true, hasta: m.hasta ?? null }, after: { representanteId: m.representanteId, hasta: h } });
    return out;
  }

  /**
   * Traspasar el lugar de alguien en el equipo a otra persona, con todo su historial: la nueva entra desde la misma
   * fecha de entrada (ve todos los meses del territorio) y la anterior sale hoy y deja de verlo. Queda en el historial.
   */
  async function transferir(actor, id, miembroId, { representanteId, motivo } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cambian los equipos.');
    const m = await data.get('territorioEquipo', String(miembroId));
    if (!m || m.territorioId !== String(id)) throw new HttpError(404, 'Esa persona no está en el equipo de este territorio.');
    if (!m.activo) throw new HttpError(409, 'Esa persona ya no está en el equipo.');
    if (String(representanteId) === m.representanteId) invalido({ representanteId: 'Elige a otra persona.' });
    const t = await data.get('territorios', String(id)); if (!t) noExiste();
    const nota = String(motivo ?? '').trim().slice(0, 300) || 'Traspaso del territorio';
    const ya = (await data.list('territorioEquipo', { territorioId: t.id, representanteId: String(representanteId ?? ''), activo: true }))[0];
    const nuevo = ya ?? await agregar(actor, id, { representanteId, desde: m.desde, motivo: nota });
    if (ya && ya.desde > m.desde) await data.update('territorioEquipo', ya.id, { desde: m.desde });
    const h = hoy() < m.desde ? m.desde : hoy();
    await data.update('territorioEquipo', m.id, { activo: false, hasta: h, quitadoPor: actor.id, motivo: nota });
    await audit({ actorId: actor.id, action: 'territorio_equipo_transferido', entity: 'territorio', entityId: t.id, before: { representanteId: m.representanteId }, after: { representanteId: String(representanteId), desde: m.desde, motivo: nota } });
    return { de: m.representanteId, a: String(representanteId), desde: m.desde, nuevo: nuevo.id };
  }

  async function cambiar(actor, id, { nombre, lugares, nota, estado } = {}) {
    permitir(edita(actor), 'Solo la administración o la gerencia cambian los territorios.');
    const t = await data.get('territorios', String(id)); if (!t) noExiste();
    const patch = {}; const e = {};
    if (nombre !== undefined) { const n = String(nombre).trim(); if (n.length < 2 || n.length > 120) e.nombre = 'Escribe el nombre del territorio.'; else patch.nombre = n; }
    if (lugares !== undefined) { const r = validarLugares(lugares); if (r.error) e.lugares = r.error; else patch.lugares = r.lugares; }
    if (nota !== undefined) patch.nota = String(nota ?? '').trim().slice(0, 300) || null;
    if (estado !== undefined) { if (!['activo', 'inactivo'].includes(estado)) e.estado = 'Elige activo o inactivo.'; else patch.estado = estado; }
    if (Object.keys(e).length) invalido(e);
    const out = await data.update('territorios', t.id, patch);
    await audit({ actorId: actor.id, action: 'territorio_cambiado', entity: 'territorio', entityId: t.id, before: { nombre: t.nombre, lugares: t.lugares, estado: t.estado }, after: patch });
    return out;
  }

  return { visiblesPara, puedeVer, iniciar, listar, ver, agregar, quitar, transferir, cambiar };
}
