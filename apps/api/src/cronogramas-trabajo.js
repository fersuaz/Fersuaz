/**
 * Cronogramas de trabajo del equipo (prototipo aprobado el 10-12-2026): reuniones, capacitaciones y planes.
 * - Semanales (un día con hora de inicio) y mensuales; el anual se arma con los mensuales de cada mes.
 * - El horario de cada actividad se calcula solo: empieza donde termina la anterior.
 * - Visible al equipo (en su panel) o solo para la administración. Quien recibe la notificación también lo ve.
 * - Flyer (imagen) y documento PDF opcionales.
 * - Notificación: campana a las personas elegidas del equipo, y correo a las que lo tienen (marcado por defecto),
 *   más correos de personas fuera de la plataforma. Cada envío queda registrado. No se borran: se archivan.
 * - Reuniones de cierre de mes (plan de marketing, objetivo 48): se planifican de una vez para todo el año, el primer
 *   viernes de cada mes (con excepciones, como el 5 de enero de 2027), con lugar, hora y el mismo cronograma.
 *   El sistema avisa solo al equipo 7 días antes, 1 día antes y el mismo día, y guarda quién abrió cada una.
 */
import { AuthError as HttpError } from './auth.js';
import { normalizeName } from './validation.js';
import { pdfCronograma, nombrePdf } from './pdf-cronograma.js';

const GESTION = ['administrador', 'gerencia'];
const EQUIPO = ['representante', 'supervisor', 'gerencia', 'administrador', 'finanzas'];
const MAX_FLYER = 5 * 1024 * 1024; const MAX_PDF = 10 * 1024 * 1024;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

const aMin = (hhmm) => { const m = String(hhmm ?? '').match(/^([01]?\d|2[0-3]):([0-5]\d)$/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** 14:20 → "2:20 p. m." */
export const hora12 = (min) => { const h = Math.floor(min / 60) % 24; const m = min % 60; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
/** 135 → "2 horas y 15 minutos" */
export const duracionTxt = (min) => { const h = Math.floor(min / 60); const m = min % 60;
  return [h ? `${h} ${h === 1 ? 'hora' : 'horas'}` : '', m ? `${m} ${m === 1 ? 'minuto' : 'minutos'}` : ''].filter(Boolean).join(' y ') || '0 minutos'; };

/** Horario de cada actividad a partir de la hora de inicio (sin hora: sin horario), total y hora de fin. */
export function calcularHorario(horaInicio, actividades) {
  const ini = aMin(horaInicio); let t = ini ?? 0; let total = 0;
  const filas = (actividades ?? []).map((a, i) => {
    const min = Math.max(0, Math.round(Number(a.minutos) || 0)); const de = t; t += min; total += min;
    return { n: i + 1, actividad: a.actividad, tarea: a.tarea ?? '', minutos: min, desde: ini == null ? null : hora12(de), hasta: ini == null ? null : hora12(t) };
  });
  return { filas, totalMin: total, totalTxt: duracionTxt(total), inicio: ini == null ? null : hora12(ini), fin: ini == null ? null : hora12(ini + total) };
}

/** "Viernes 11 de diciembre de 2026" y la semana de lunes a viernes de ese día. */
export function textoFecha(fecha) {
  const d = new Date(`${fecha}T12:00:00Z`); const w = d.getUTCDay();
  const dia = `${DIAS[w][0].toUpperCase()}${DIAS[w].slice(1)} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
  const lun = new Date(d); lun.setUTCDate(d.getUTCDate() - ((w + 6) % 7)); const vie = new Date(lun); vie.setUTCDate(lun.getUTCDate() + 4);
  const semana = lun.getUTCMonth() === vie.getUTCMonth() ? `Semana del ${lun.getUTCDate()} al ${vie.getUTCDate()} de ${MESES[vie.getUTCMonth()]} de ${vie.getUTCFullYear()}`
    : `Semana del ${lun.getUTCDate()} de ${MESES[lun.getUTCMonth()]} al ${vie.getUTCDate()} de ${MESES[vie.getUTCMonth()]} de ${vie.getUTCFullYear()}`;
  return { dia, semana };
}
/** Días en que no cae el primer viernes por feriado o regreso de vacaciones: mes → fecha de la reunión. */
export const EXCEPCIONES_CIERRE = Object.freeze({ '2027-01': '2027-01-05' });
/** Cronograma de cada reunión de cierre: la estructura se repite cada mes; cambian los datos y las preguntas. */
export const AGENDA_CIERRE = Object.freeze([
  { actividad: 'Bienvenida y asistencia', tarea: 'Registro de los presentes', minutos: 10 },
  { actividad: 'Resultados del mes cerrado', tarea: 'Ventas contra la meta, por territorio y por zona', minutos: 30 },
  { actividad: 'Metas por etapas', tarea: 'Avance de cada zona: meta mínima, 1ra, 2da y 3ra etapa', minutos: 20 },
  { actividad: 'Recetas, vouchers y aportes', tarea: 'Médicos que recetaron, dependientes y aportes del mes', minutos: 20 },
  { actividad: 'Preguntas y respuestas', tarea: 'Dudas del equipo y respuestas de la gerencia', minutos: 20 },
  { actividad: 'Compromisos del mes que inicia', tarea: 'Metas y acciones de cada zona', minutos: 20 },
]);
/** Pura. Fecha de la reunión de cierre de cada mes del año: el primer viernes, salvo las excepciones. */
export function fechasCierre(anio, excepciones = EXCEPCIONES_CIERRE) {
  const y = Number(anio);
  return Array.from({ length: 12 }, (_, i) => {
    const mes = `${y}-${String(i + 1).padStart(2, '0')}`;
    if (excepciones[mes]) return { mes, fecha: excepciones[mes] };
    const d = new Date(Date.UTC(y, i, 1)); while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() + 1);
    return { mes, fecha: d.toISOString().slice(0, 10) };
  });
}
/** "diciembre de 2026": el mes que cierra una reunión hecha en `mes` (el mes anterior). */
export function mesQueCierra(mes) {
  const [y, m] = mes.split('-').map(Number); const d = new Date(Date.UTC(y, m - 2, 1));
  return `${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}`;
}
/** Pura. Días entre dos fechas AAAA-MM-DD. */
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

export const textoMes = (mes) => `${MESES[Number(mes.slice(5, 7)) - 1][0].toUpperCase()}${MESES[Number(mes.slice(5, 7)) - 1].slice(1)} ${mes.slice(0, 4)}`;

/** Valida lo que escribe la gestión. Devuelve los campos limpios o lanza 422 con los errores. */
export function validarCronograma(body, { usuarios }) {
  const e = {}; const out = {};
  out.titulo = normalizeName(body.titulo).slice(0, 140);
  if (out.titulo.length < 3) e.titulo = 'Escribe el título.';
  out.tipo = body.tipo === 'mensual' ? 'mensual' : body.tipo === 'semanal' ? 'semanal' : null;
  if (!out.tipo) e.tipo = 'Elige si es semanal o mensual.';
  if (out.tipo === 'semanal') {
    const f = String(body.fecha ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || Number.isNaN(Date.parse(`${f}T12:00:00Z`))) e.fecha = 'Elige el día.';
    else { out.fecha = f; out.mes = f.slice(0, 7); }
  } else if (out.tipo === 'mensual') {
    const m = String(body.mes ?? '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) e.mes = 'Elige el mes.'; else { out.mes = m; out.fecha = null; }
  }
  out.lugar = normalizeName(body.lugar).slice(0, 160) || null;
  // Anfitrión y presentador: nombre y, debajo, su posición (opcional).
  out.personas = {};
  for (const rol of ['anfitrion', 'presentador']) {
    const nombre = normalizeName(body.personas?.[rol]?.nombre).slice(0, 120); const posicion = normalizeName(body.personas?.[rol]?.posicion).slice(0, 120);
    if (posicion && !nombre) e[rol] = `Escribe el nombre del ${rol === 'anfitrion' ? 'anfitrión' : 'presentador'}.`;
    if (nombre) out.personas[rol] = { nombre, posicion: posicion || null };
  }
  const hi = String(body.horaInicio ?? '').trim();
  if (hi && aMin(hi) == null) e.horaInicio = 'Escribe la hora como 14:00.'; out.horaInicio = hi ? hi.padStart(5, '0') : null;
  const acts = Array.isArray(body.actividades) ? body.actividades : [];
  out.actividades = [];
  for (const a of acts) {
    const actividad = normalizeName(a?.actividad).slice(0, 120); const tarea = normalizeName(a?.tarea).slice(0, 200);
    if (!actividad && !tarea) continue;
    const min = Number(a?.minutos);
    if (!actividad) { e.actividades = 'Cada fila necesita la actividad.'; break; }
    if (!Number.isFinite(min) || min < 0 || min > 24 * 60 || !Number.isInteger(min)) { e.actividades = `Escribe los minutos de "${actividad}" (número entero).`; break; }
    out.actividades.push({ actividad, tarea, minutos: min });
  }
  if (!e.actividades && !out.actividades.length) e.actividades = 'Agrega al menos una actividad.';
  if (out.actividades.length > 60) e.actividades = 'Como máximo 60 actividades.';
  out.visible = body.visible === true || body.visible === 'true';
  const porId = new Map(usuarios.map((u) => [u.id, u]));
  out.destinatarios = [];
  for (const d of Array.isArray(body.destinatarios) ? body.destinatarios : []) {
    const u = porId.get(d?.usuarioId);
    if (!u) { e.destinatarios = 'Una de las personas elegidas ya no está activa en el equipo.'; break; }
    if (!out.destinatarios.some((x) => x.usuarioId === u.id)) out.destinatarios.push({ usuarioId: u.id, correo: Boolean(d.correo) && Boolean(u.email) });
  }
  out.correosExtra = [];
  for (const c of Array.isArray(body.correosExtra) ? body.correosExtra : []) {
    const email = String(c?.email ?? '').trim().toLowerCase(); const nombre = normalizeName(c?.nombre).slice(0, 120);
    if (!email && !nombre) continue;
    if (!EMAIL_RE.test(email) || email.length > 254) { e.correosExtra = `Revisa el correo ${email || `de ${nombre}`}.`; break; }
    if (!out.correosExtra.some((x) => x.email === email)) out.correosExtra.push({ nombre: nombre || null, email });
  }
  if (out.correosExtra.length > 50) e.correosExtra = 'Como máximo 50 correos externos.';
  if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
  return out;
}

export function createCronogramasTrabajo({ data, users, files, notificaciones, audit = async () => {}, now = () => new Date(), hoy = () => now().toISOString().slice(0, 10) }) {
  const activo = (u) => u?.status === 'activo';
  const gestion = (u) => activo(u) && GESTION.includes(u.role);
  const permitir = (ok, msg = 'No tienes permiso para esto.') => { if (!ok) throw new HttpError(403, msg); };
  const noExiste = () => { throw new HttpError(404, 'Ese cronograma no existe o no está disponible para ti.'); };
  const equipo = async () => (await users.listUsers()).filter((u) => activo(u) && EQUIPO.includes(u.role));
  /** El equipo ve los visibles y aquellos en los que lo notificaron; la gestión, todos. */
  const puedeVer = (actor, c) => gestion(actor) || (activo(actor) && EQUIPO.includes(actor.role) && c.estado === 'activo' && (c.visible || (c.destinatarios ?? []).some((d) => d.usuarioId === actor.id)));

  const vistaDe = (c, actor) => {
    const h = calcularHorario(c.horaInicio, c.actividades);
    const f = c.fecha ? textoFecha(c.fecha) : null;
    const base = { id: c.id, titulo: c.titulo, tipo: c.tipo, fecha: c.fecha, mes: c.mes, horaInicio: c.horaInicio, lugar: c.lugar ?? null, categoria: c.categoria ?? null, anfitrion: c.personas?.anfitrion ?? null, presentador: c.personas?.presentador ?? null, visible: c.visible, estado: c.estado,
      periodoTxt: c.tipo === 'semanal' && f ? f.semana : textoMes(c.mes), diaTxt: f?.dia ?? null, ...h,
      flyer: c.flyer ? { nombre: c.flyer.nombre, tipo: c.flyer.tipo } : null, pdf: c.pdf ? { nombre: c.pdf.nombre } : null, actualizado: c.updatedAt ?? c.createdAt };
    if (!gestion(actor)) return base;
    const ids = (c.destinatarios ?? []).map((d) => d.usuarioId); const lec = c.lecturas ?? {};
    return { ...base, destinatarios: c.destinatarios ?? [], correosExtra: c.correosExtra ?? [], envios: c.envios ?? [], vistos: ids.filter((u) => lec[u]).length };
  };

  async function listar(actor, { tipo, anio } = {}) {
    permitir(activo(actor) && EQUIPO.includes(actor.role), 'Solo el equipo ve los cronogramas.');
    let xs = (await data.list('cronogramasTrabajo')).filter((c) => puedeVer(actor, c) && (gestion(actor) || c.estado === 'activo'));
    if (tipo === 'semanal' || tipo === 'mensual') xs = xs.filter((c) => c.tipo === tipo);
    if (/^\d{4}$/.test(String(anio ?? ''))) xs = xs.filter((c) => c.mes.startsWith(String(anio)));
    xs.sort((a, b) => (a.estado === b.estado ? 0 : a.estado === 'activo' ? -1 : 1) || String(b.fecha ?? `${b.mes}-01`).localeCompare(String(a.fecha ?? `${a.mes}-01`)));
    return { items: xs.map((c) => vistaDe(c, actor)), puedeEditar: gestion(actor) };
  }

  /** Personas del equipo para elegir a quién notificar (gestión). */
  async function personas(actor) {
    permitir(gestion(actor), 'Solo la administración o la gerencia eligen a quién notificar.');
    return { items: (await equipo()).map((u) => ({ id: u.id, nombre: u.fullName, role: u.role, posicion: u.position ?? null, tieneCorreo: Boolean(u.email) })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
  }
  async function ver(actor, id) {
    const c = await data.get('cronogramasTrabajo', String(id)); if (!c || !puedeVer(actor, c)) noExiste();
    // Quién lo vio: la primera vez que alguien del equipo (no la gestión) lo abre queda registrado.
    if (!gestion(actor) && c.estado === 'activo' && !(c.lecturas ?? {})[actor.id]) {
      await data.update('cronogramasTrabajo', c.id, { lecturas: { ...(c.lecturas ?? {}), [actor.id]: now().toISOString() } });
    }
    const out = vistaDe(c, actor);
    if (gestion(actor)) {
      const eq = (await personas(actor)).items; out.equipo = eq;
      const porId = new Map(eq.map((u) => [u.id, u])); const lec = c.lecturas ?? {};
      const fila = (d) => ({ id: d.usuarioId, nombre: porId.get(d.usuarioId)?.nombre ?? 'Ya no está activo', posicion: porId.get(d.usuarioId)?.posicion ?? null, vistoAt: lec[d.usuarioId] ?? null });
      const dest = c.destinatarios ?? [];
      out.lectura = { enviados: dest.length, vieron: dest.filter((d) => lec[d.usuarioId]).map(fila), noVieron: dest.filter((d) => !lec[d.usuarioId]).map(fila).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')) };
    }
    return out;
  }

  /** Archivo adjunto (base64) validado por su contenido. */
  function adjunto(arch, clase) {
    if (!arch) return undefined;
    if (arch === null || arch.quitar) return null;
    const buf = Buffer.from(String(arch.base64 ?? ''), 'base64');
    const png = buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47; const jpg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8; const webp = buf.length > 12 && buf.subarray(8, 12).toString('latin1') === 'WEBP';
    const pdf = buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
    if (clase === 'flyer') {
      if (!(png || jpg || webp)) throw new HttpError(422, 'El flyer debe ser una imagen JPG, PNG o WEBP.', { flyer: 'Formato no permitido.' });
      if (buf.length > MAX_FLYER) throw new HttpError(422, 'El flyer debe pesar menos de 5 MB.', { flyer: 'Imagen muy grande.' });
      return { buf, tipo: png ? 'image/png' : jpg ? 'image/jpeg' : 'image/webp', nombre: String(arch.nombre ?? 'flyer').replace(/[^\w .()-]/g, '_').slice(0, 120) };
    }
    if (!pdf) throw new HttpError(422, 'El documento debe ser un PDF.', { pdf: 'Formato no permitido.' });
    if (buf.length > MAX_PDF) throw new HttpError(422, 'El PDF debe pesar menos de 10 MB.', { pdf: 'Archivo muy grande.' });
    return { buf, tipo: 'application/pdf', nombre: String(arch.nombre ?? 'documento.pdf').replace(/[^\w .()-]/g, '_').slice(0, 120) };
  }

  async function guardar(actor, id, body = {}) {
    permitir(gestion(actor), 'Solo la administración o la gerencia configuran los cronogramas.');
    const prev = id ? await data.get('cronogramasTrabajo', String(id)) : null;
    if (id && !prev) noExiste();
    const limpio = validarCronograma(body, { usuarios: await equipo() });
    const patch = { ...limpio, actualizadoPor: actor.id };
    for (const k of ['flyer', 'pdf']) {
      const a = adjunto(body[k], k);
      if (a === null) patch[k] = null;
      else if (a) patch[k] = { clave: await files.put(a.buf, a.tipo, actor.id), tipo: a.tipo, nombre: a.nombre };
    }
    const c = prev ? await data.update('cronogramasTrabajo', prev.id, patch)
      : await data.insert('cronogramasTrabajo', { ...patch, flyer: patch.flyer ?? null, pdf: patch.pdf ?? null, envios: [], estado: 'activo', creadoPor: actor.id });
    await audit({ actorId: actor.id, action: prev ? 'cronograma_trabajo_editado' : 'cronograma_trabajo_creado', entity: 'cronograma_trabajo', entityId: c.id,
      before: prev ? { titulo: prev.titulo, visible: prev.visible } : null, after: { titulo: c.titulo, tipo: c.tipo, mes: c.mes, visible: c.visible, destinatarios: c.destinatarios.length, correosExtra: c.correosExtra.length } });
    return ver(actor, c.id);
  }

  async function cambiarVisible(actor, id, visible) {
    permitir(gestion(actor), 'Solo la administración o la gerencia cambian quién lo ve.');
    const c = await data.get('cronogramasTrabajo', String(id)); if (!c) noExiste();
    const out = await data.update('cronogramasTrabajo', c.id, { visible: Boolean(visible), actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'cronograma_trabajo_visible', entity: 'cronograma_trabajo', entityId: c.id, before: { visible: c.visible }, after: { visible: Boolean(visible) } });
    return vistaDe(out, actor);
  }

  async function archivar(actor, id, archivado = true) {
    permitir(gestion(actor), 'Solo la administración o la gerencia archivan cronogramas.');
    const c = await data.get('cronogramasTrabajo', String(id)); if (!c) noExiste();
    const out = await data.update('cronogramasTrabajo', c.id, { estado: archivado ? 'archivado' : 'activo', actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: archivado ? 'cronograma_trabajo_archivado' : 'cronograma_trabajo_restaurado', entity: 'cronograma_trabajo', entityId: c.id });
    return vistaDe(out, actor);
  }

  /** Texto de la notificación y del correo: la fecha, el horario y cada actividad. */
  function mensaje(c) {
    const v = vistaDe(c, { role: 'administrador', status: 'activo' });
    const quien = (p, t) => (p ? `. ${t}: ${p.nombre}${p.posicion ? ` (${p.posicion})` : ''}` : '');
    const cuando = `${v.diaTxt ? `${v.diaTxt}${v.inicio ? `, de ${v.inicio} a ${v.fin}` : ''}` : v.periodoTxt}${c.lugar ? `. Lugar: ${c.lugar}` : ''}${quien(v.anfitrion, 'Anfitrión')}${quien(v.presentador, 'Presentador')}`;
    const filas = v.filas.map((f) => `${f.n}. ${f.actividad}${f.tarea ? `: ${f.tarea}` : ''} (${f.minutos} min${f.desde ? `, ${f.desde} a ${f.hasta}` : ''})`).join('\n');
    return { titulo: c.titulo, texto: `${cuando}.\n\nCronograma:\n${filas}\n\nTiempo total: ${v.totalTxt}.${c.pdf ? '\n\nEl documento está en el panel, en Cronogramas del equipo.' : ''}` };
  }

  /** Envía la notificación: campana a las personas elegidas (y correo a las marcadas) y correo a los externos. */
  async function notificar(actor, id) {
    permitir(gestion(actor), 'Solo la administración o la gerencia envían la notificación.');
    const c = await data.get('cronogramasTrabajo', String(id)); if (!c) noExiste();
    if (c.estado !== 'activo') throw new HttpError(409, 'Este cronograma está archivado.');
    const dest = c.destinatarios ?? []; const ext = c.correosExtra ?? [];
    if (!dest.length && !ext.length) throw new HttpError(422, 'Elige a quién enviarlo: personas del equipo o correos externos.', { destinatarios: 'Elige al menos una persona o un correo.' });
    return enviarAviso(c, actor.id);
  }
  /** Manda el aviso (campana, correo del equipo y correos externos) y lo registra. `por`: usuario o 'sistema'. */
  async function enviarAviso(c, por, prefijo = '') {
    const dest = c.destinatarios ?? []; const ext = c.correosExtra ?? [];
    const m0 = mensaje(c); const m = { titulo: `${prefijo}${m0.titulo}`, texto: `${m0.texto}\n\nVa adjunto el cronograma en PDF.` }; const activos = new Set((await equipo()).map((u) => u.id));
    // PDF con la identidad del laboratorio, adjunto en cada correo (al equipo y a los externos).
    const adjuntos = [{ nombre: nombrePdf(c.titulo), tipo: 'application/pdf', buf: pdfCronograma(vistaDe(c, { role: 'administrador', status: 'activo' }), { generado: now() }) }];
    let campana = 0; let correos = 0; let externos = 0; let externosFallidos = 0;
    for (const d of dest) {
      if (!activos.has(d.usuarioId)) continue;
      await notificaciones.notificar(d.usuarioId, { tipo: 'cronograma_trabajo', titulo: m.titulo, texto: m.texto, enlace: `#cronogramasEquipo?id=${c.id}` }, { conCorreo: Boolean(d.correo), adjuntos });
      campana++; if (d.correo) correos++;
    }
    for (const x of ext) {
      const r = await notificaciones.correoA(x.email, x.nombre ?? '', { titulo: m.titulo, texto: m.texto, adjuntos });
      if (r.enviado) externos++; else externosFallidos++;
    }
    const envio = { fecha: now().toISOString(), por, campana, correos, externos, externosFallidos, ...(prefijo ? { recordatorio: prefijo.trim() } : {}) };
    await data.update('cronogramasTrabajo', c.id, { envios: [...(c.envios ?? []), envio] });
    await audit({ actorId: por === 'sistema' ? null : por, action: 'cronograma_trabajo_notificado', entity: 'cronograma_trabajo', entityId: c.id, after: envio });
    return envio;
  }

  /** Planifica las 12 reuniones de cierre del año (no repite las que ya existen) para todo el equipo, visibles en su panel. */
  async function planificarCierres(actor, body = {}) {
    permitir(gestion(actor), 'Solo la administración o la gerencia planifican las reuniones de cierre.');
    const anio = String(body.anio ?? '');
    const e = {};
    if (!/^20\d{2}$/.test(anio)) e.anio = 'Elige el año.';
    const hi = String(body.horaInicio ?? '').trim(); if (aMin(hi) == null) e.horaInicio = 'Escribe la hora como 09:00.';
    const lugar = normalizeName(body.lugar).slice(0, 160); if (lugar.length < 3) e.lugar = 'Escribe el lugar de la reunión.';
    const personas = {};
    for (const rol of ['anfitrion', 'presentador']) { const nombre = normalizeName(body.personas?.[rol]?.nombre).slice(0, 120); const posicion = normalizeName(body.personas?.[rol]?.posicion).slice(0, 120); if (nombre) personas[rol] = { nombre, posicion: posicion || null }; }
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const eq = await equipo();
    const destinatarios = eq.filter((u) => u.role !== 'administrador' || u.id === actor.id).map((u) => ({ usuarioId: u.id, correo: Boolean(u.email) }));
    const existentes = new Set((await data.list('cronogramasTrabajo')).filter((c) => c.categoria === 'cierre' && c.estado === 'activo').map((c) => c.fecha?.slice(0, 7)));
    const creadas = []; const omitidas = [];
    for (const { mes, fecha } of fechasCierre(anio)) {
      if (existentes.has(fecha.slice(0, 7))) { omitidas.push(fecha); continue; }
      const c = await data.insert('cronogramasTrabajo', { titulo: `Reunión de cierre de ${mesQueCierra(mes)}`, tipo: 'semanal', fecha, mes: fecha.slice(0, 7), horaInicio: hi.padStart(5, '0'), lugar, personas,
        actividades: AGENDA_CIERRE.map((a) => ({ ...a })), visible: true, flyer: null, pdf: null, destinatarios, correosExtra: [], envios: [], lecturas: {}, categoria: 'cierre', estado: 'activo', creadoPor: actor.id, actualizadoPor: actor.id });
      creadas.push(c.fecha);
    }
    await audit({ actorId: actor.id, action: 'reuniones_cierre_planificadas', entity: 'cronograma_trabajo', entityId: null, after: { anio, horaInicio: hi, lugar, creadas, omitidas } });
    return { creadas, omitidas, personas: destinatarios.length };
  }

  /** Avisos automáticos de las reuniones de cierre: 7 días antes, 1 día antes y el mismo día. */
  async function avisosCierre() {
    const h = hoy(); let enviados = 0;
    for (const c of (await data.list('cronogramasTrabajo')).filter((x) => x.categoria === 'cierre' && x.estado === 'activo' && x.fecha)) {
      const d = diasEntre(h, c.fecha);
      const pref = d === 7 ? 'En 7 días: ' : d === 1 ? 'Mañana: ' : d === 0 ? 'Hoy: ' : null;
      if (!pref || (c.envios ?? []).some((x) => x.recordatorio === pref.trim() && String(x.fecha).slice(0, 10) === now().toISOString().slice(0, 10))) continue;
      if (!(c.destinatarios ?? []).length) continue;
      await enviarAviso(c, 'sistema', pref); enviados++;
    }
    return { enviados };
  }

  /** El cronograma en PDF con la identidad del laboratorio (quien puede verlo, lo descarga). */
  async function documento(actor, id) {
    const c = await data.get('cronogramasTrabajo', String(id)); if (!c || !puedeVer(actor, c)) noExiste();
    return { buf: pdfCronograma(vistaDe(c, actor), { generado: now() }), tipo: 'application/pdf', nombre: nombrePdf(c.titulo), cache: 'private, no-store' };
  }
  async function archivo(actor, id, cual) {
    const c = await data.get('cronogramasTrabajo', String(id)); if (!c || !puedeVer(actor, c)) noExiste();
    const a = cual === 'flyer' ? c.flyer : c.pdf; if (!a) throw new HttpError(404, 'Este cronograma no tiene ese archivo.');
    const f = await files.get(a.clave); if (!f) throw new HttpError(404, 'No se encontró el archivo.');
    return { buf: f.buf, tipo: a.tipo, nombre: a.nombre, cache: 'private, max-age=300' };
  }

  return { listar, personas, ver, guardar, cambiarVisible, archivar, notificar, archivo, documento, planificarCierres, avisosCierre };
}
