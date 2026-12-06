/**
 * Calendario corporativo de FERSUAZ (diciembre 2026 a noviembre 2027).
 * Cada fecha es un evento independiente. La gestión (administración y gerencia) lo edita y lo mueve por el flujo
 * de aprobación; el resto del equipo interno lo consulta y descarga los diseños aprobados.
 * Nada se publica solo: "publicado" lo marca una persona. Un evento no se borra: se cancela.
 */
import { readFileSync } from 'node:fs';
import { AuthError as HttpError } from './auth.js';

const EDITAN = ['administrador', 'gerencia'];
const VEN = [...EDITAN, 'supervisor', 'finanzas', 'representante'];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export const ESTADOS = ['pendiente', 'planificacion', 'diseno', 'revision', 'aprobacion_medica', 'aprobado', 'programado', 'publicado', 'cancelado'];
export const ESTADO_TXT = { pendiente: 'Pendiente', planificacion: 'Planificación', diseno: 'Diseño', revision: 'Revisión', aprobacion_medica: 'Aprobación médica', aprobado: 'Aprobado', programado: 'Programado', publicado: 'Publicado', cancelado: 'Cancelado' };
export const ALERTAS_DEFECTO = [30, 15, 7, 3, 1, 0];
export const APROBADOS = ['aprobado', 'programado', 'publicado'];
const ANTES_DE_APROBAR = ['pendiente', 'planificacion', 'diseno', 'revision'];
/** Puede aprobarse en lote: tiene diseño, no lleva producto (eso pide aprobación médica) y aún no está aprobado. */
export const aprobableEnLote = (ev) => Boolean(ev.historia) && !ev.producto && ANTES_DE_APROBAR.includes(ev.estado);

/** Nivel de impacto por puntuación (alto 80 a 100, medio 50 a 79, complementario 0 a 49). Familia fundadora: alto por decisión editorial. */
export function nivelImpacto(ev) {
  if (ev?.familia) return 'alto';
  const t = Number(ev?.total ?? 0);
  return t >= 80 ? 'alto' : t >= 50 ? 'medio' : 'complementario';
}

/** Suma de la puntuación (farmacéutica 30, nacional 25, terapéutica 20, interacción 15, institucional 10), con topes. */
export function totalPuntos(p = {}) {
  const topes = { farmaceutica: 30, nacional: 25, terapeutica: 20, interaccion: 15, institucional: 10 };
  return Object.entries(topes).reduce((s, [k, max]) => s + Math.max(0, Math.min(max, Math.round(Number(p[k] ?? 0)))), 0);
}

/** Fecha en que se celebra: la efectiva si el feriado se trasladó; si no, la del calendario. */
export const fechaDe = (ev) => ev.fechaEfectiva || ev.fecha;

/**
 * Pasos permitidos desde un estado. Con producto, "revisión" pasa por "aprobación médica" antes de "aprobado".
 * Siempre se puede cancelar (menos lo publicado) y reabrir lo cancelado como pendiente.
 */
export function siguientesEstados(ev) {
  const conProducto = Boolean(ev.producto);
  const mapa = {
    pendiente: ['planificacion', 'diseno'],
    planificacion: ['diseno', 'pendiente'],
    diseno: ['revision', 'planificacion'],
    revision: conProducto ? ['aprobacion_medica', 'diseno'] : ['aprobado', 'diseno'],
    aprobacion_medica: ['aprobado', 'revision'],
    aprobado: ['programado', 'publicado', 'revision'],
    programado: ['publicado', 'aprobado'],
    publicado: [],
    cancelado: ['pendiente'],
  };
  const base = mapa[ev.estado] ?? [];
  return ev.estado === 'publicado' || ev.estado === 'cancelado' ? base : [...base, 'cancelado'];
}

/** Días que faltan (en Santo Domingo) entre hoy y la fecha del evento. */
export function diasHasta(hoy, fecha) {
  return Math.round((Date.parse(`${fecha}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`)) / 864e5);
}

/** Eventos que hoy tocan alerta (30, 15, 7, 3, 1 días antes y el mismo día, o lo configurado en cada evento). */
export function alertasDeHoy(eventos, hoy) {
  const out = [];
  for (const ev of eventos) {
    if (['cancelado', 'publicado'].includes(ev.estado)) continue;
    const d = diasHasta(hoy, fechaDe(ev));
    const dias = Array.isArray(ev.alertas) && ev.alertas.length ? ev.alertas : ALERTAS_DEFECTO;
    if (d >= 0 && dias.includes(d)) out.push({ ev, dias: d });
  }
  return out.sort((a, b) => a.dias - b.dias || String(a.ev.codigo).localeCompare(String(b.ev.codigo)));
}

const SEMILLA = new URL('../data/calendario-2026-2027.json', import.meta.url);
export const leerSemilla = () => JSON.parse(readFileSync(SEMILLA, 'utf8'));

export function createCalendario({ data, users, audit = async () => {}, notificar = async () => {}, hoy = () => new Date().toISOString().slice(0, 10) }) {
  const puedeVer = (a) => VEN.includes(a?.role);
  const edita = (a) => EDITAN.includes(a?.role);
  const permitir = (ok, msg = 'No tienes permiso para el calendario.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (fields) => { throw new HttpError(422, 'Revisa los datos.', fields); };

  /** Lo que ve cada rol: la gestión, todo; el resto del equipo, lo interno y lo externo, sin el prompt de imagen. */
  const vista = (a, ev) => {
    const out = { ...ev, impacto: nivelImpacto(ev), fechaCelebra: fechaDe(ev), siguientes: edita(a) ? siguientesEstados(ev) : [], aprobableEnLote: edita(a) && aprobableEnLote(ev) };
    if (!edita(a)) {
      out.contenido = { ...ev.contenido }; delete out.contenido.prompt; delete out.historial; delete out.comentarios;
      // El equipo solo descarga diseños aprobados por la gestión.
      if (!APROBADOS.includes(ev.estado)) { out.historiaEnRevision = Boolean(ev.historia); out.historia = null; }
    }
    return out;
  };

  /** Carga la semilla una sola vez por código: no duplica ni pisa lo que la gestión ya editó. */
  async function sembrar(semilla = leerSemilla()) {
    const ya = new Set((await data.list('calendario')).map((e) => e.codigo));
    let nuevos = 0;
    for (const e of semilla.eventos) {
      if (ya.has(e.codigo)) continue;
      await data.insert('calendario', { ...e, estado: 'pendiente', alertas: ALERTAS_DEFECTO, comentarios: [], historial: [{ at: new Date().toISOString(), por: null, accion: 'cargado', nota: 'Calendario aprobado 2026-2027' }] });
      nuevos++;
    }
    return { nuevos, total: ya.size + nuevos };
  }

  // La carga inicial corre la primera vez que alguien abre el calendario o toca una alerta (no al arrancar).
  let cargando = null;
  const asegurar = () => (cargando ??= sembrar().catch((e) => { cargando = null; throw e; }));

  return {
    sembrar,
    categorias: () => leerSemilla().categorias,

    async listar(actor, q = {}) {
      permitir(puedeVer(actor));
      await asegurar();
      let items = await data.list('calendario');
      const desde = q.desde && FECHA.test(q.desde) ? q.desde : null; const hasta = q.hasta && FECHA.test(q.hasta) ? q.hasta : null;
      items = items.filter((e) => (!desde || fechaDe(e) >= desde) && (!hasta || fechaDe(e) <= hasta)
        && (!q.categoria || e.categoria === q.categoria) && (!q.estado || e.estado === q.estado)
        && (edita(actor) || e.estado !== 'cancelado'));
      items.sort((a, b) => fechaDe(a).localeCompare(fechaDe(b)) || a.codigo.localeCompare(b.codigo));
      return { items: items.map((e) => vista(actor, e)), categorias: leerSemilla().categorias, estados: ESTADO_TXT, edita: edita(actor), hoy: hoy() };
    },

    async detalle(actor, id) {
      permitir(puedeVer(actor));
      const ev = await data.get('calendario', id);
      if (!ev || (!edita(actor) && ev.estado === 'cancelado')) throw new HttpError(404, 'Ese evento no existe.');
      return vista(actor, ev);
    },

    /** Edición de la ficha y el contenido (gestión). El estado se cambia aparte, por el flujo. */
    async actualizar(actor, id, input = {}) {
      permitir(edita(actor), 'Solo la administración y la gerencia editan el calendario.');
      const ev = await data.get('calendario', id); if (!ev) throw new HttpError(404, 'Ese evento no existe.');
      const e = {}; const patch = {};
      const texto = (k, max = 2000) => { if (input[k] !== undefined) patch[k] = String(input[k] ?? '').trim().slice(0, max) || null; };
      ['titulo', 'descripcion', 'recurrencia', 'campana', 'area', 'producto', 'fuente', 'verificacion'].forEach((k) => texto(k));
      if (input.titulo !== undefined && !patch.titulo) e.titulo = 'Escribe el título.';
      for (const k of ['fechaEfectiva', 'fechaFinal', 'plazo', 'publicacion']) {
        if (input[k] === undefined) continue;
        const v = String(input[k] ?? '').trim();
        if (v && !FECHA.test(v)) e[k] = 'Usa una fecha válida.'; else patch[k] = v || null;
      }
      if (input.verificado !== undefined) patch.verificado = Boolean(input.verificado);
      if (input.interno !== undefined) patch.interno = Boolean(input.interno);
      if (input.responsableId !== undefined) {
        const u = input.responsableId ? await users.findUserById(String(input.responsableId)) : null;
        if (input.responsableId && (!u || !EDITAN.concat(['supervisor']).includes(u.role))) e.responsableId = 'Elige un responsable de la gestión.'; else patch.responsableId = u?.id ?? null;
      }
      if (input.puntos) { patch.puntos = Object.fromEntries(Object.entries(input.puntos).map(([k, v]) => [k, Number(v) || 0])); patch.total = totalPuntos(patch.puntos); }
      if (input.alertas !== undefined) {
        const dias = [...new Set((Array.isArray(input.alertas) ? input.alertas : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 90))].sort((a, b) => b - a);
        patch.alertas = dias;
      }
      if (input.contenido) {
        const c = { ...(ev.contenido ?? {}) };
        for (const k of ['mensaje', 'copy', 'cta', 'concepto', 'prompt', 'publico', 'objetivo', 'relevanciaNacional']) if (input.contenido[k] !== undefined) c[k] = String(input.contenido[k] ?? '').trim().slice(0, 3000);
        if (input.contenido.hashtags !== undefined) c.hashtags = String(Array.isArray(input.contenido.hashtags) ? input.contenido.hashtags.join(' ') : input.contenido.hashtags ?? '').split(/[\s,]+/).filter(Boolean).map((h) => (h.startsWith('#') ? h : `#${h}`)).slice(0, 15);
        patch.contenido = c;
      }
      if (Object.keys(e).length) invalido(e);
      if (!Object.keys(patch).length) invalido({ titulo: 'No hay nada que cambiar.' });
      patch.historial = [...(ev.historial ?? []), { at: new Date().toISOString(), por: actor.id, accion: 'editado', campos: Object.keys(patch) }];
      const out = await data.update('calendario', id, patch);
      await audit({ actorId: actor.id, action: 'calendario_editado', entity: 'calendario', entityId: id, after: { campos: Object.keys(patch) } });
      return vista(actor, out);
    },

    /** Mueve el evento por el flujo. La aprobación médica (cuando hay producto) la deja registrada con quién aprobó. */
    async cambiarEstado(actor, id, { estado, nota } = {}) {
      permitir(edita(actor), 'Solo la administración y la gerencia cambian el estado.');
      const ev = await data.get('calendario', id); if (!ev) throw new HttpError(404, 'Ese evento no existe.');
      if (!ESTADOS.includes(estado) || !siguientesEstados(ev).includes(estado)) invalido({ estado: `Desde "${ESTADO_TXT[ev.estado]}" no se puede pasar a "${ESTADO_TXT[estado] ?? estado}".` });
      if (estado === 'cancelado' && String(nota ?? '').trim().length < 3) invalido({ nota: 'Escribe por qué se cancela.' });
      const patch = { estado, historial: [...(ev.historial ?? []), { at: new Date().toISOString(), por: actor.id, accion: 'estado', de: ev.estado, a: estado, nota: String(nota ?? '').trim() || null }] };
      if (ev.estado === 'aprobacion_medica' && estado === 'aprobado') patch.aprobadoMedicoPor = actor.id;
      const out = await data.update('calendario', id, patch);
      await audit({ actorId: actor.id, action: 'calendario_estado', entity: 'calendario', entityId: id, before: { estado: ev.estado }, after: { estado } });
      return vista(actor, out);
    },

    /** Aprueba en lote los diseños ya revisados (sin producto). Queda en el historial de cada fecha quién y cuándo. */
    async aprobarLote(actor, { ids, nota } = {}) {
      permitir(edita(actor), 'Solo la administración y la gerencia aprueban diseños.');
      if (!Array.isArray(ids) || !ids.length) invalido({ ids: 'Elige las fechas a aprobar.' });
      let aprobados = 0; const omitidos = [];
      for (const id of ids.slice(0, 300)) {
        const ev = await data.get('calendario', String(id));
        if (!ev || !aprobableEnLote(ev)) { if (ev) omitidos.push(ev.codigo); continue; }
        await data.update('calendario', ev.id, { estado: 'aprobado', historial: [...(ev.historial ?? []), { at: new Date().toISOString(), por: actor.id, accion: 'estado', de: ev.estado, a: 'aprobado', nota: String(nota ?? '').trim() || 'Aprobación en lote de diseños revisados' }] });
        aprobados++;
      }
      await audit({ actorId: actor.id, action: 'calendario_aprobacion_lote', entity: 'calendario', entityId: null, after: { aprobados, omitidos } });
      return { aprobados, omitidos };
    },

    async comentar(actor, id, { texto } = {}) {
      permitir(edita(actor), 'Solo la administración y la gerencia comentan.');
      const ev = await data.get('calendario', id); if (!ev) throw new HttpError(404, 'Ese evento no existe.');
      const t = String(texto ?? '').trim(); if (t.length < 2) invalido({ texto: 'Escribe el comentario.' });
      const u = await users.findUserById(actor.id);
      const out = await data.update('calendario', id, { comentarios: [...(ev.comentarios ?? []), { at: new Date().toISOString(), por: actor.id, nombre: u?.fullName ?? null, texto: t.slice(0, 2000) }] });
      return vista(actor, out);
    },

    /** Alerta diaria a la gestión (y al responsable): eventos a 30, 15, 7, 3, 1 días y el mismo día. */
    async alertas() {
      await asegurar();
      const lista = alertasDeHoy(await data.list('calendario'), hoy());
      if (!lista.length) return { enviados: 0, eventos: 0 };
      const gestion = (await users.listUsers?.() ?? []).filter((u) => EDITAN.includes(u.role) && u.status === 'activo');
      const linea = ({ ev, dias }) => `• ${dias === 0 ? 'HOY' : dias === 1 ? 'Mañana' : `En ${dias} días`}: ${ev.titulo} (${ESTADO_TXT[ev.estado]}${ev.historia ? ', diseño listo' : ', sin diseño'})`;
      const urgente = lista.some((x) => x.dias <= 1);
      let enviados = 0;
      const destinos = new Map(gestion.map((u) => [u.id, lista]));
      for (const x of lista) if (x.ev.responsableId && !destinos.has(x.ev.responsableId)) destinos.set(x.ev.responsableId, lista.filter((y) => y.ev.responsableId === x.ev.responsableId));
      for (const [id, items] of destinos) {
        await notificar(id, { tipo: 'calendario', titulo: items.length === 1 ? `Calendario: ${items[0].ev.titulo}` : `Calendario: ${items.length} fechas se acercan`,
          texto: `${items.map(linea).join('\n')}\n\nRevisa el diseño, el texto y la aprobación antes de publicar. Nada se publica solo.`, enlace: '#calendario' }, { conCorreo: urgente });
        enviados++;
      }
      return { enviados, eventos: lista.length };
    },
  };
}
