// Bandeja de recetas (01/01/2027): fotos que llegan desde WhatsApp y esperan a cargarse como recetas.
// Tres entradas, un solo destino:
//  - iPhone: menú Compartir → Atajo "Cargar en FERSUAZ" (usa un código personal, nunca la contraseña).
//  - Android: menú Compartir → app FERSUAZ instalada (la sesión normal del panel).
//  - Número de WhatsApp de FERSUAZ (API oficial de Meta): queda apagado hasta tener las variables de Meta.
// Nada se carga sin las reglas de siempre: crearReceta (mes en curso, fotos repetidas, vacaciones del médico).
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuthError as HttpError } from './auth.js';
import { guardarAdjunto } from './adjuntos.js';
import { cargaRecetas, esMedico } from './comercial.js';
import { hoyRD } from './periodos.js';

export const MAX_PENDIENTES = 300;
const PREFIJO = 'fzc_';
const sha = (x) => createHash('sha256').update(x).digest('hex');
/** Últimos 10 dígitos (RD: 809/829/849 + 7). "18095550000", "+1 809-555-0000" y "8095550000" son el mismo. */
export const telefonoClave = (t) => String(t ?? '').replace(/\D/g, '').slice(-10);

export const puedeBandeja = (u) => esMedico(u) || cargaRecetas(u);

export function createBandeja({ data, store, files, comercial, audit, hoy, env = {}, fetchWA = fetch, log = console }) {
  const permitir = (u) => { if (!puedeBandeja(u)) throw new HttpError(403, 'La bandeja de recetas es para médicos y representantes que cargan recetas.'); };

  // ───────── Código personal para el Atajo del iPhone ─────────
  async function estadoCodigo(u) {
    const [c] = await data.list('configuracion', { clave: `compartir_codigo:${u.id}` });
    return { activo: Boolean(c?.valor?.hash), creado: c?.valor?.creado ?? null, ultimoUso: c?.valor?.ultimoUso ?? null, atajo: await enlaceAtajo() };
  }
  async function enlaceAtajo() {
    const [c] = await data.list('configuracion', { clave: 'atajo_compartir_url' });
    return c?.valor?.url ?? null;
  }
  async function guardarConfig(clave, valor, actorId) {
    const [c] = await data.list('configuracion', { clave });
    return c ? data.update('configuracion', c.id, { valor, actualizadoPor: actorId }) : data.insert('configuracion', { clave, valor, actualizadoPor: actorId });
  }
  /** Crea (o cambia) el código. Se muestra una sola vez: se guarda solo su huella. */
  async function crearCodigo(u) {
    permitir(u);
    await revocarCodigo(u, { silencioso: true });
    const codigo = PREFIJO + randomBytes(24).toString('base64url');
    const hash = sha(codigo); const creado = new Date().toISOString();
    await guardarConfig(`compartir_codigo:${u.id}`, { hash, creado }, u.id);
    await guardarConfig(`compartir_hash:${hash}`, { userId: u.id }, u.id);
    await audit({ actorId: u.id, action: 'codigo_compartir_creado', entity: 'user', entityId: u.id });
    return { codigo, creado };
  }
  async function revocarCodigo(u, { silencioso = false } = {}) {
    const [c] = await data.list('configuracion', { clave: `compartir_codigo:${u.id}` });
    if (!c?.valor?.hash) return { activo: false };
    const [h] = await data.list('configuracion', { clave: `compartir_hash:${c.valor.hash}` });
    if (h) await data.update('configuracion', h.id, { valor: { revocado: true }, actualizadoPor: u.id });
    await data.update('configuracion', c.id, { valor: {}, actualizadoPor: u.id });
    if (!silencioso) await audit({ actorId: u.id, action: 'codigo_compartir_anulado', entity: 'user', entityId: u.id });
    return { activo: false };
  }
  async function usuarioDeCodigo(autorizacion) {
    const codigo = String(autorizacion ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!codigo.startsWith(PREFIJO) || codigo.length < 20 || codigo.length > 100) return null;
    const hash = sha(codigo);
    const [h] = await data.list('configuracion', { clave: `compartir_hash:${hash}` });
    if (!h?.valor?.userId) return null;
    const u = await store.findUserById(h.valor.userId);
    if (!u || u.status !== 'activo' || !puedeBandeja(u)) return null;
    const [c] = await data.list('configuracion', { clave: `compartir_codigo:${u.id}` });
    if (c?.valor?.hash !== hash) return null;
    if (!c.valor.ultimoUso || c.valor.ultimoUso.slice(0, 10) !== hoy()) await data.update('configuracion', c.id, { valor: { ...c.valor, ultimoUso: new Date().toISOString() } }).catch(() => {});
    return u;
  }

  // ───────── Bandeja ─────────
  const vista = (x) => ({ id: x.id, origen: x.origen, estado: x.estado, motivo: x.motivo ?? null, recetaId: x.recetaId ?? null, nombre: x.adjunto?.nombre ?? 'foto', tipo: x.adjunto?.tipo, creado: x.createdAt });

  /** Recibe una foto (JPG, PNG, WEBP o PDF de hasta 5 MB). Una repetida no se guarda dos veces. */
  async function subir(u, adj, { origen = 'web', remitente = null, mensajeId = null } = {}) {
    permitir(u);
    if (!adj?.base64) throw new HttpError(422, 'Falta la foto.', { adjunto: 'Sube la foto de la receta.' });
    if (mensajeId) { const [ya] = await data.list('bandeja', { mensajeId }); if (ya) return { item: vista(ya), repetida: true }; }
    const buf = Buffer.from(String(adj.base64), 'base64');
    const huella = sha(buf);
    const mias = await data.list('bandeja', { usuarioId: u.id });
    const igual = mias.find((x) => x.huella === huella && x.estado !== 'descartada');
    if (igual) return { item: vista(igual), repetida: true };
    if (mias.filter((x) => x.estado === 'pendiente').length >= MAX_PENDIENTES) throw new HttpError(429, `Tu bandeja ya tiene ${MAX_PENDIENTES} fotos sin cargar. Carga o quita algunas primero.`);
    const adjunto = await guardarAdjunto(files, u, { ...adj, nombre: adj.nombre || 'receta-whatsapp' }, 'receta-whatsapp');
    const yaEsReceta = (await data.list('recetas')).some((r) => r.fotoHuella === huella && r.estado !== 'rechazada');
    const x = await data.insert('bandeja', { usuarioId: u.id, adjunto, huella, origen, remitente, mensajeId, estado: yaEsReceta ? 'repetida' : 'pendiente', recetaId: null, motivo: yaEsReceta ? 'Esta foto ya está cargada como receta.' : null });
    return { item: vista(x), repetida: yaEsReceta };
  }

  async function listar(u) {
    permitir(u);
    const todas = await data.list('bandeja', { usuarioId: u.id });
    const xs = todas.filter((x) => x.estado === 'pendiente');
    const repetidasHoy = todas.filter((x) => x.estado === 'repetida' && hoyRD(new Date(x.updatedAt ?? x.createdAt)) === hoyRD(new Date())).length;
    xs.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const cargadasHoy = (await data.list('bandeja', { usuarioId: u.id })).filter((x) => x.estado === 'cargada' && x.updatedAt && hoyRD(new Date(x.updatedAt)) === hoyRD(new Date())).length;
    return { items: xs.map(vista), cargadasHoy, repetidasHoy, esMedico: esMedico(u), mesMinimo: `${hoy().slice(0, 7)}-01`, hoy: hoy(), whatsapp: { activo: waActivo, numero: waActivo ? (env.WHATSAPP_NUMERO || null) : null } };
  }

  async function propia(u, id) {
    const x = await data.get('bandeja', String(id));
    if (!x || x.usuarioId !== u.id) throw new HttpError(404, 'No se encontró esa foto en tu bandeja.');
    return x;
  }
  async function foto(u, id) {
    permitir(u);
    const x = await propia(u, id);
    const f = await files.get(x.adjunto.clave);
    if (!f) throw new HttpError(404, 'No se encontró la foto.');
    return { raw: { tipo: x.adjunto.tipo, buf: f.buf, cache: 'private, max-age=600' } };
  }
  /** Quitar de la bandeja: la foto no se carga (no se borra ningún dato financiero: nunca fue receta). */
  async function descartar(u, ids = []) {
    permitir(u);
    let n = 0;
    for (const id of [...new Set(ids.map(String))].slice(0, MAX_PENDIENTES)) {
      const x = await propia(u, id).catch(() => null);
      if (x && (x.estado === 'pendiente' || x.estado === 'repetida')) { await data.update('bandeja', x.id, { estado: 'descartada' }); n++; }
    }
    return { descartadas: n };
  }

  /** Carga las fotos elegidas como recetas, una por una, con las reglas de siempre. */
  async function cargar(u, { ids = [], fecha, medicoId, dhash = {} } = {}) {
    permitir(u);
    const lista = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, MAX_PENDIENTES);
    if (!lista.length) throw new HttpError(422, 'Elige al menos una foto.');
    const res = { cargadas: 0, repetidas: 0, conError: 0, detalle: [] };
    for (const id of lista) {
      const x = await propia(u, id).catch(() => null);
      if (!x || x.estado !== 'pendiente') continue;
      const f = await files.get(x.adjunto.clave);
      if (!f) { await data.update('bandeja', x.id, { motivo: 'No se encontró la foto.' }); res.conError++; res.detalle.push({ id, error: 'No se encontró la foto.' }); continue; }
      const entrada = { adjunto: { base64: Buffer.from(f.buf).toString('base64'), tipo: x.adjunto.tipo, nombre: x.adjunto.nombre }, fotoHuella: x.huella, items: [] };
      if (typeof dhash[id] === 'string') entrada.fotoDhash = dhash[id];
      if (fecha) entrada.fecha = String(fecha);
      if (medicoId) entrada.medicoId = String(medicoId);
      try {
        const r = await comercial.crearReceta(u, entrada);
        const receta = r?.receta ?? r?.item ?? r;
        await data.update('bandeja', x.id, { estado: 'cargada', recetaId: receta?.id ?? null, motivo: null });
        res.cargadas++; res.detalle.push({ id, recetaId: receta?.id ?? null });
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        const texto = e.fields && Object.values(e.fields).find((v) => typeof v === 'string' && v.length > 8) || e.message;
        const repetida = e.status === 409 && (e.fields?.adjunto === 'Foto repetida.' || /repetid/i.test(e.message));
        await data.update('bandeja', x.id, repetida ? { estado: 'repetida', motivo: e.message } : { motivo: texto });
        if (repetida) res.repetidas++; else res.conError++;
        res.detalle.push({ id, error: repetida ? e.message : texto, campos: e.fields ?? null });
        // Un error de la fecha o del médico es igual para todas: no se repite 50 veces.
        if (!repetida && e.fields && (e.fields.fecha || e.fields.medicoId)) break;
      }
    }
    if (res.cargadas) await audit({ actorId: u.id, action: 'bandeja_cargada', entity: 'bandeja', entityId: u.id, after: { cargadas: res.cargadas, repetidas: res.repetidas } });
    return res;
  }

  // ───────── WhatsApp (API oficial de Meta) ─────────
  const wa = { token: env.WHATSAPP_TOKEN, verificar: env.WHATSAPP_VERIFY_TOKEN, secreto: env.WHATSAPP_APP_SECRET, telefonoId: env.WHATSAPP_PHONE_ID, version: env.WHATSAPP_API_VERSION || 'v21.0' };
  const waActivo = Boolean(wa.token && wa.verificar && wa.secreto && wa.telefonoId);
  const graph = (p) => `https://graph.facebook.com/${wa.version}/${p}`;

  function waVerificar(q) {
    if (!waActivo) throw new HttpError(503, 'La conexión con WhatsApp todavía no está configurada.');
    if (q.get('hub.mode') === 'subscribe' && q.get('hub.verify_token') && q.get('hub.verify_token') === wa.verificar) return { raw: { tipo: 'text/plain; charset=utf-8', buf: Buffer.from(String(q.get('hub.challenge') ?? '')) } };
    throw new HttpError(403, 'Verificación no válida.');
  }
  function firmaValida(crudo, firma) {
    const esperada = `sha256=${createHmac('sha256', wa.secreto).update(crudo).digest('hex')}`;
    const a = Buffer.from(String(firma ?? '')); const b = Buffer.from(esperada);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  async function responder(para, texto) {
    try {
      await fetchWA(graph(`${wa.telefonoId}/messages`), { method: 'POST', headers: { authorization: `Bearer ${wa.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', to: para, type: 'text', text: { body: texto } }) });
    } catch (e) { log.error?.('WhatsApp responder:', e.message); }
  }
  async function bajarMedia(id) {
    const m = await (await fetchWA(graph(id), { headers: { authorization: `Bearer ${wa.token}` } })).json();
    if (!m?.url) throw new Error('WhatsApp no devolvió la foto.');
    const r = await fetchWA(m.url, { headers: { authorization: `Bearer ${wa.token}` } });
    if (!r.ok) throw new Error(`WhatsApp: ${r.status} al bajar la foto.`);
    return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), tipo: String(m.mime_type ?? '').split(';')[0] };
  }
  async function usuarioDeTelefono(wa_id) {
    const k = telefonoClave(wa_id);
    if (k.length < 10) return null;
    const us = (await store.listUsers()).filter((u) => u.status === 'activo' && telefonoClave(u.phone) === k && puedeBandeja(u));
    return us.length === 1 ? us[0] : null; // dos cuentas con el mismo número: no se adivina
  }
  /** Mensajes entrantes. Siempre responde 200 rápido (Meta reintenta si no); los errores se registran. */
  async function waRecibir(crudo, headers) {
    if (!waActivo) throw new HttpError(503, 'La conexión con WhatsApp todavía no está configurada.');
    if (!firmaValida(crudo, headers['x-hub-signature-256'])) throw new HttpError(401, 'Firma no válida.');
    let cuerpo; try { cuerpo = JSON.parse(crudo.toString('utf8')); } catch { throw new HttpError(400, 'El cuerpo no es JSON válido.'); }
    const mensajes = (cuerpo.entry ?? []).flatMap((e) => (e.changes ?? []).flatMap((c) => c.value?.messages ?? []));
    const out = { recibidos: 0, cargadas: 0 };
    for (const m of mensajes) {
      try {
        const u = await usuarioDeTelefono(m.from);
        if (!u) { await responder(m.from, 'Hola. Este número no está registrado en FERSUAZ. Escribe tu celular en Mi cuenta en fersuaz.net y vuelve a enviar la foto.'); continue; }
        const media = m.type === 'image' ? m.image : (m.type === 'document' && /^image\/|pdf$/.test(m.document?.mime_type ?? '')) ? m.document : null;
        if (!media?.id) { await responder(m.from, 'Envía la foto de la receta (como foto o documento) y la cargamos por ti.'); continue; }
        const adj = await bajarMedia(media.id);
        const r = await subir(u, { ...adj, nombre: media.filename || 'receta-whatsapp' }, { origen: 'whatsapp', remitente: telefonoClave(m.from), mensajeId: m.id });
        out.recibidos++;
        if (r.repetida) { await responder(m.from, 'Esta foto ya la habíamos recibido.'); continue; }
        // Médico: se carga de una vez (como el Modo trabajo). Representante: queda en la bandeja para elegir el médico.
        if (esMedico(u)) {
          const c = await cargar(u, { ids: [r.item.id] });
          if (c.cargadas) { out.cargadas++; await responder(m.from, 'Receta recibida ✓. Ya está en revisión.'); }
          else await responder(m.from, `No pudimos cargar la receta: ${c.detalle[0]?.error ?? 'revisa en fersuaz.net'}`);
        } else await responder(m.from, 'Foto recibida ✓. Entra a fersuaz.net → Bandeja de recetas para elegir el médico y cargarla.');
      } catch (e) {
        log.error?.('WhatsApp mensaje:', e.message);
        await responder(m.from, 'No pudimos recibir esa foto. Inténtalo de nuevo en un momento.');
      }
    }
    return out;
  }

  async function verAtajo(actor) {
    if (actor.role !== 'administrador') throw new HttpError(403, 'Solo la administración configura el Atajo.');
    return { atajo: await enlaceAtajo() };
  }
  /** Enlace del Atajo de iPhone (iCloud), lo pone la administración una vez. */
  async function ponerAtajo(actor, url) {
    if (actor.role !== 'administrador') throw new HttpError(403, 'Solo la administración configura el Atajo.');
    const u = String(url ?? '').trim();
    if (u && !/^https:\/\/www\.icloud\.com\/shortcuts\/[A-Za-z0-9]+$/.test(u)) throw new HttpError(422, 'Pega el enlace de iCloud del Atajo, como https://www.icloud.com/shortcuts/…', { url: 'Enlace no válido.' });
    await guardarConfig('atajo_compartir_url', { url: u || null }, actor.id);
    await audit({ actorId: actor.id, action: 'atajo_compartir_url', entity: 'configuracion', entityId: 'atajo_compartir_url', after: { url: u || null } });
    return { atajo: u || null };
  }

  return { estadoCodigo, crearCodigo, revocarCodigo, usuarioDeCodigo, subir, listar, foto, descartar, cargar, waVerificar, waRecibir, waActivo, ponerAtajo, verAtajo };
}
