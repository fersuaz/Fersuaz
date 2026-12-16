// Marketing: campañas a la campana y al correo de los grupos elegidos, banner en el panel, enlaces de redes sociales
// y documentos legales (términos y condiciones, política de privacidad).
// Solo administración y gerencia crean, envían y configuran. Las campañas no se borran: se archivan.
// Una campaña de producto no se envía sin registrar la revisión médica.
import { AuthError as HttpError } from './auth.js';
import { STATUS, POSITIONS } from './roles.js';
import { normalizeName } from './validation.js';
import { guardarAdjunto } from './adjuntos.js';
import { hoyRD } from './periodos.js';

/** Grupos de destinatarios: el id y su nombre en pantalla. */
export const GRUPOS = Object.freeze([
  ['todos', 'Todos'],
  ['dependientes', 'Dependientes de farmacia'],
  ['medicos', 'Médicos'],
  ['representantes', 'Representantes (todos)'],
  ...POSITIONS.map((p) => [`rep:${p}`, `Representantes: ${p === 'Promotora' ? 'promotoras' : p === 'PVC' ? 'PVC' : `${p.toLowerCase()}es`}`]),
  ['supervisores', 'Supervisores'],
]);
const GRUPO_IDS = new Set(GRUPOS.map(([g]) => g));
const REDES = Object.freeze(['youtube', 'instagram', 'facebook', 'whatsapp']);
const LEGALES = Object.freeze({ terminos: 'Términos y condiciones', privacidad: 'Política de privacidad' });

/** Pura. ¿El usuario entra en alguno de los grupos? Solo cuentas activas; "todos" no incluye a la administración. */
export function enGrupos(u, grupos) {
  if (!u || u.status !== STATUS.ACTIVO) return false;
  return grupos.some((g) => (g === 'todos' && ['dependiente', 'medico', 'representante', 'supervisor', 'finanzas', 'gerencia'].includes(u.role))
    || (g === 'dependientes' && u.role === 'dependiente') || (g === 'medicos' && u.role === 'medico')
    || (g === 'representantes' && u.role === 'representante') || (g === 'supervisores' && u.role === 'supervisor')
    || (g.startsWith('rep:') && u.role === 'representante' && u.position === g.slice(4)));
}

/** Pura. Enlace de una red: https obligatorio; WhatsApp acepta un número (se arma el enlace wa.me). '' = sin enlace. */
export function enlaceRed(red, valor) {
  const v = String(valor ?? '').trim();
  if (!v) return '';
  if (red === 'whatsapp' && /^[+\d\s()-]{7,20}$/.test(v)) {
    let d = v.replace(/\D/g, '');
    if (d.length === 10) d = `1${d}`; // República Dominicana: 809/829/849 + número
    return `https://wa.me/${d}`;
  }
  let u; try { u = new URL(v); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const dominios = { youtube: /(^|\.)(youtube\.com|youtu\.be)$/, instagram: /(^|\.)instagram\.com$/, facebook: /(^|\.)(facebook\.com|fb\.com|fb\.me)$/, whatsapp: /(^|\.)(wa\.me|whatsapp\.com)$/ };
  return dominios[red].test(u.hostname) ? u.toString() : null;
}

export function createMarketing({ data, users, files, audit, notif, now = () => new Date() }) {
  const gestiona = (a) => a?.status === STATUS.ACTIVO && ['administrador', 'gerencia'].includes(a.role);
  const permitir = (ok, msg = 'Solo la administración o la gerencia manejan Marketing.') => { if (!ok) throw new HttpError(403, msg); };
  const invalido = (fields) => { throw new HttpError(422, 'Revisa los datos marcados.', fields); };
  const noExiste = () => { throw new HttpError(404, 'La campaña no existe.'); };
  const cfg = async (clave) => (await data.list('configuracion', { clave }))[0] ?? null;
  async function ponerCfg(actor, clave, valor) {
    const c = await cfg(clave);
    return c ? data.update('configuracion', c.id, { valor, actualizadoPor: actor.id }) : data.insert('configuracion', { clave, valor, actualizadoPor: actor.id });
  }

  // ---- Campañas ----
  const usuarios = async () => (await users.listUsers()).filter((u) => u.status === STATUS.ACTIVO);
  async function conteos() {
    const us = await usuarios();
    return Object.fromEntries(GRUPOS.map(([g]) => [g, us.filter((u) => enGrupos(u, [g])).length]));
  }
  async function listar(actor) {
    permitir(gestiona(actor));
    const xs = (await data.list('campanas')).filter((c) => c.estado !== 'archivada').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return { items: xs.map(({ destinatarios, lecturas, ...c }) => ({ ...c, leidos: Object.keys(lecturas ?? {}).filter((k) => (destinatarios ?? []).includes(k)).length })), grupos: GRUPOS, conteos: await conteos() };
  }
  async function validar(input, actual) {
    const e = {};
    const titulo = normalizeName(input.titulo).slice(0, 120);
    const mensaje = String(input.mensaje ?? '').replace(/\r/g, '').trim().slice(0, 3000);
    const enlace = String(input.enlace ?? '').trim();
    if (!titulo) e.titulo = 'Escribe el título de la campaña.';
    if (!mensaje) e.mensaje = 'Escribe el mensaje.';
    if (enlace && !(/^#[\w?=&%.-]+$/.test(enlace) || /^https:\/\/[^\s<>"]+$/.test(enlace))) e.enlace = 'El enlace debe empezar con https:// (o ser una pantalla del panel, como #inicio).';
    const grupos = [...new Set((Array.isArray(input.grupos) ? input.grupos : []).map(String))].filter((g) => GRUPO_IDS.has(g));
    if (!grupos.length) e.grupos = 'Elige a quién le llega: al menos un grupo.';
    const tipo = input.tipo === 'producto' ? 'producto' : 'informativa';
    const mostrarBanner = Boolean(input.mostrarBanner);
    const bannerHasta = input.bannerHasta ? String(input.bannerHasta) : null;
    if (mostrarBanner && (!/^\d{4}-\d{2}-\d{2}$/.test(bannerHasta ?? '') || bannerHasta < hoyRD(now()))) e.bannerHasta = 'Elige hasta qué día se muestra el banner (hoy o después).';
    if (Object.keys(e).length) invalido(e);
    return { titulo, mensaje, enlace: enlace || null, grupos, tipo, mostrarBanner, bannerHasta: mostrarBanner ? bannerHasta : null, banner: actual?.banner ?? null };
  }
  async function guardar(actor, id, input = {}) {
    permitir(gestiona(actor));
    const actual = id ? await data.get('campanas', String(id)) : null;
    if (id && !actual) noExiste();
    if (actual && actual.estado !== 'borrador') throw new HttpError(409, 'Esta campaña ya se envió: no se puede cambiar. Crea una nueva.');
    const v = await validar(input, actual);
    if (input.banner === null) v.banner = null;
    else if (input.banner) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(String(input.banner.tipo))) invalido({ banner: 'El banner debe ser una imagen JPG, PNG o WEBP.' });
      v.banner = await guardarAdjunto(files, actor, input.banner, 'banner');
    }
    if (v.mostrarBanner && !v.banner) invalido({ banner: 'Sube la imagen del banner para mostrarlo en el panel.' });
    // Revisión médica: obligatoria para enviar una campaña de producto; se registra quién revisó.
    let revisionMedica = actual?.revisionMedica ?? null;
    if (v.tipo === 'producto' && input.revisor !== undefined) {
      const revisor = normalizeName(input.revisor).slice(0, 120);
      revisionMedica = revisor ? { revisor, fecha: hoyRD(now()), registradaPor: actor.id } : null;
    }
    if (v.tipo !== 'producto') revisionMedica = null;
    const datos = { ...v, revisionMedica, actualizadoPor: actor.id };
    const c = actual ? await data.update('campanas', actual.id, datos) : await data.insert('campanas', { ...datos, estado: 'borrador', destinatarios: [], total: 0, creadoPor: actor.id });
    await audit({ actorId: actor.id, action: actual ? 'campana_editada' : 'campana_creada', entity: 'campana', entityId: c.id, after: { titulo: c.titulo, grupos: c.grupos, tipo: c.tipo } });
    return c;
  }
  async function enviar(actor, id) {
    permitir(gestiona(actor));
    const c = await data.get('campanas', String(id)); if (!c) noExiste();
    if (c.estado !== 'borrador') throw new HttpError(409, 'Esta campaña ya se envió.');
    if (c.tipo === 'producto' && !c.revisionMedica?.revisor) throw new HttpError(409, 'Es una campaña de producto: registra quién hizo la revisión médica antes de enviarla.');
    const us = (await usuarios()).filter((u) => enGrupos(u, c.grupos));
    if (!us.length) throw new HttpError(409, 'Ningún usuario activo está en los grupos elegidos.');
    for (const u of us) await notif.notificar(u.id, { tipo: 'campana', titulo: c.titulo, texto: c.mensaje, enlace: `#campana?id=${c.id}` });
    const out = await data.update('campanas', c.id, { estado: 'enviada', destinatarios: us.map((u) => u.id), total: us.length, enviadaAt: now().toISOString(), enviadaPor: actor.id });
    await audit({ actorId: actor.id, action: 'campana_enviada', entity: 'campana', entityId: c.id, after: { total: us.length, grupos: c.grupos, revisionMedica: c.revisionMedica ?? null } });
    return { ...out, destinatarios: undefined };
  }
  async function archivar(actor, id) {
    permitir(gestiona(actor));
    const c = await data.get('campanas', String(id)); if (!c) noExiste();
    const out = await data.update('campanas', c.id, { estado: 'archivada', mostrarBanner: false, actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'campana_archivada', entity: 'campana', entityId: c.id, before: { estado: c.estado } });
    return { ok: true, estado: out.estado };
  }
  const puedeVer = (actor, c) => gestiona(actor) || (c.estado === 'enviada' && (c.destinatarios ?? []).includes(actor?.id));
  async function ver(actor, id) {
    const c = await data.get('campanas', String(id));
    if (!c || !puedeVer(actor, c)) noExiste();
    // Lectura: la primera vez que un destinatario abre la campaña queda registrada (para el indicador de Marketing).
    if (c.estado === 'enviada' && (c.destinatarios ?? []).includes(actor.id) && !(c.lecturas ?? {})[actor.id]) {
      await data.update('campanas', c.id, { lecturas: { ...(c.lecturas ?? {}), [actor.id]: now().toISOString() } });
    }
    return { id: c.id, titulo: c.titulo, mensaje: c.mensaje, enlace: c.enlace, conBanner: Boolean(c.banner), enviadaAt: c.enviadaAt };
  }
  /** Indicador de lectura de una campaña enviada: a cuántos se envió, cuántos la abrieron, quiénes sí y quiénes no, y el estado del correo. */
  async function lectura(actor, id) {
    permitir(gestiona(actor));
    const c = await data.get('campanas', String(id)); if (!c) noExiste();
    if (c.estado === 'borrador') throw new HttpError(409, 'La campaña todavía no se ha enviado.');
    const dest = c.destinatarios ?? []; const lec = c.lecturas ?? {};
    const porId = new Map((await users.listUsers()).map((u) => [u.id, u]));
    const enlace = `#campana?id=${c.id}`;
    const correos = new Map((await data.list('notificaciones', { tipo: 'campana', enlace })).filter((x) => dest.includes(x.usuarioId)).map((x) => [x.usuarioId, x.correo]));
    const fila = (uid) => { const u = porId.get(uid); return { id: uid, nombre: u?.fullName ?? 'Usuario eliminado', rol: u?.role ?? null, posicion: u?.position ?? null, correo: correos.get(uid) ?? 'no', leidaAt: lec[uid] ?? null }; };
    const leyeron = dest.filter((u) => lec[u]).map(fila).sort((a, b) => String(a.leidaAt).localeCompare(String(b.leidaAt)));
    const noLeyeron = dest.filter((u) => !lec[u]).map(fila).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    const cuenta = (v) => [...correos.values()].filter((x) => x === v).length;
    return { id: c.id, titulo: c.titulo, enviadaAt: c.enviadaAt, enviados: dest.length, leidos: leyeron.length, noLeidos: noLeyeron.length,
      porcentaje: dest.length ? Math.round((leyeron.length / dest.length) * 1000) / 10 : 0,
      correo: { enviados: cuenta('enviado'), conError: cuenta('error'), pendientes: cuenta('pendiente') }, leyeron, noLeyeron };
  }
  async function banner(actor, id) {
    const c = await data.get('campanas', String(id));
    if (!c || !c.banner || !puedeVer(actor, c)) noExiste();
    const f = await files.get(c.banner.clave); if (!f) throw new HttpError(404, 'No se encontró la imagen.');
    return { buf: f.buf, tipo: c.banner.tipo, nombre: c.banner.nombre, cache: 'private, max-age=300' };
  }
  /** Banners vigentes para el usuario: campañas enviadas a él con "mostrar en el panel" hasta hoy o después. */
  async function misBanners(actor) {
    if (actor?.status !== STATUS.ACTIVO) return { items: [] };
    const hoy = hoyRD(now());
    const xs = (await data.list('campanas')).filter((c) => c.estado === 'enviada' && c.mostrarBanner && c.banner && c.bannerHasta >= hoy && (c.destinatarios ?? []).includes(actor.id));
    return { items: xs.sort((a, b) => String(b.enviadaAt).localeCompare(String(a.enviadaAt))).slice(0, 3).map((c) => ({ id: c.id, titulo: c.titulo, enlace: c.enlace })) };
  }

  // ---- Redes sociales ----
  async function redes() {
    const v = (await cfg('marketing_redes'))?.valor ?? {};
    return Object.fromEntries(REDES.map((r) => [r, v[r] || '']));
  }
  async function guardarRedes(actor, input = {}) {
    permitir(gestiona(actor));
    const e = {}; const valor = {};
    for (const r of REDES) {
      const x = enlaceRed(r, input[r]);
      if (x === null) e[r] = r === 'whatsapp' ? 'Escribe el número (809…) o un enlace https://wa.me/…' : `Pega el enlace completo de ${r === 'youtube' ? 'YouTube' : r === 'instagram' ? 'Instagram' : 'Facebook'} (https://…).`;
      else valor[r] = x;
    }
    if (Object.keys(e).length) invalido(e);
    await ponerCfg(actor, 'marketing_redes', valor);
    await audit({ actorId: actor.id, action: 'redes_sociales_actualizadas', entity: 'configuracion', entityId: 'marketing_redes', after: valor });
    return valor;
  }

  // ---- Documentos legales ----
  const tipoLegal = (t) => { if (!LEGALES[t]) throw new HttpError(404, 'Ese documento no existe.'); return t; };
  async function legales() {
    const out = {};
    for (const t of Object.keys(LEGALES)) {
      const v = (await cfg(`legal_${t}`))?.valor;
      out[t] = v ? { titulo: LEGALES[t], version: v.version, actualizado: v.actualizado, nombre: v.adjunto?.nombre } : { titulo: LEGALES[t], version: 0 };
    }
    return out;
  }
  async function subirLegal(actor, t, input = {}) {
    permitir(gestiona(actor)); tipoLegal(t);
    if (!input.documento || input.documento.tipo !== 'application/pdf') invalido({ documento: 'Sube el documento en PDF.' });
    const adjunto = await guardarAdjunto(files, actor, input.documento, `${t}.pdf`);
    const antes = (await cfg(`legal_${t}`))?.valor;
    const valor = { adjunto, version: (antes?.version ?? 0) + 1, actualizado: hoyRD(now()), historial: [...(antes?.historial ?? []), ...(antes?.adjunto ? [{ adjunto: antes.adjunto, version: antes.version, actualizado: antes.actualizado }] : [])] };
    await ponerCfg(actor, `legal_${t}`, valor);
    await audit({ actorId: actor.id, action: 'documento_legal_actualizado', entity: 'configuracion', entityId: `legal_${t}`, after: { version: valor.version, nombre: adjunto.nombre } });
    return { titulo: LEGALES[t], version: valor.version, actualizado: valor.actualizado, nombre: adjunto.nombre };
  }
  async function documentoLegal(t) {
    tipoLegal(t);
    const v = (await cfg(`legal_${t}`))?.valor;
    if (!v?.adjunto) throw new HttpError(404, 'Todavía no se ha cargado este documento.');
    const f = await files.get(v.adjunto.clave); if (!f) throw new HttpError(404, 'No se encontró el documento.');
    return { buf: f.buf, tipo: 'application/pdf', nombre: `${LEGALES[t]} FERSUAZ v${v.version}.pdf`, cache: 'public, max-age=300' };
  }

  return { listar, guardar, enviar, archivar, ver, lectura, banner, misBanners, redes, guardarRedes, legales, subirLegal, documentoLegal, conteos };
}
