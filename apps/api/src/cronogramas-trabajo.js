/**
 * Cronogramas de trabajo del equipo (prototipo aprobado el 10-12-2026): reuniones, capacitaciones y planes.
 * - Semanales (un día con hora de inicio) y mensuales; el anual se arma con los mensuales de cada mes.
 * - El horario de cada actividad se calcula solo: empieza donde termina la anterior.
 * - Visible al equipo (en su panel) o solo para la administración. Quien recibe la notificación también lo ve.
 * - Flyer (imagen) y documento PDF opcionales.
 * - Notificación: campana a las personas elegidas del equipo, y correo a las que lo tienen (marcado por defecto),
 *   más correos de personas fuera de la plataforma. Cada envío queda registrado. No se borran: se archivan.
 */
import { AuthError as HttpError } from './auth.js';
import { normalizeName } from './validation.js';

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

export function createCronogramasTrabajo({ data, users, files, notificaciones, audit = async () => {}, now = () => new Date() }) {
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
    const base = { id: c.id, titulo: c.titulo, tipo: c.tipo, fecha: c.fecha, mes: c.mes, horaInicio: c.horaInicio, visible: c.visible, estado: c.estado,
      periodoTxt: c.tipo === 'semanal' && f ? f.semana : textoMes(c.mes), diaTxt: f?.dia ?? null, ...h,
      flyer: c.flyer ? { nombre: c.flyer.nombre, tipo: c.flyer.tipo } : null, pdf: c.pdf ? { nombre: c.pdf.nombre } : null, actualizado: c.updatedAt ?? c.createdAt };
    if (!gestion(actor)) return base;
    return { ...base, destinatarios: c.destinatarios ?? [], correosExtra: c.correosExtra ?? [], envios: c.envios ?? [] };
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
    const out = vistaDe(c, actor);
    if (gestion(actor)) {
      out.equipo = (await personas(actor)).items;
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
    const cuando = v.diaTxt ? `${v.diaTxt}${v.inicio ? `, de ${v.inicio} a ${v.fin}` : ''}` : v.periodoTxt;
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
    const m = mensaje(c); const activos = new Set((await equipo()).map((u) => u.id));
    let campana = 0; let correos = 0; let externos = 0; let externosFallidos = 0;
    for (const d of dest) {
      if (!activos.has(d.usuarioId)) continue;
      await notificaciones.notificar(d.usuarioId, { tipo: 'cronograma_trabajo', titulo: m.titulo, texto: m.texto, enlace: `#cronogramasEquipo?id=${c.id}` }, { conCorreo: Boolean(d.correo) });
      campana++; if (d.correo) correos++;
    }
    for (const x of ext) {
      const r = await notificaciones.correoA(x.email, x.nombre ?? '', { titulo: m.titulo, texto: m.texto });
      if (r.enviado) externos++; else externosFallidos++;
    }
    const envio = { fecha: now().toISOString(), por: actor.id, campana, correos, externos, externosFallidos };
    await data.update('cronogramasTrabajo', c.id, { envios: [...(c.envios ?? []), envio] });
    await audit({ actorId: actor.id, action: 'cronograma_trabajo_notificado', entity: 'cronograma_trabajo', entityId: c.id, after: envio });
    return envio;
  }

  async function archivo(actor, id, cual) {
    const c = await data.get('cronogramasTrabajo', String(id)); if (!c || !puedeVer(actor, c)) noExiste();
    const a = cual === 'flyer' ? c.flyer : c.pdf; if (!a) throw new HttpError(404, 'Este cronograma no tiene ese archivo.');
    const f = await files.get(a.clave); if (!f) throw new HttpError(404, 'No se encontró el archivo.');
    return { buf: f.buf, tipo: a.tipo, nombre: a.nombre, cache: 'private, max-age=300' };
  }

  return { listar, personas, ver, guardar, cambiarVisible, archivar, notificar, archivo };
}
