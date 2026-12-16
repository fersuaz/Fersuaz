// Banner de ventas para directivos. La gerencia y la administración lo actualizan cuando quieren:
// ventas del reporte de territorios publicado del mes (venta bruta − nota de crédito) + pedidos pendientes
// escritos a mano. Los pedidos pendientes solo alimentan este banner: no tocan territorios, metas ni comisiones.
// Cada actualización queda guardada (nada se borra), con la imagen del banner, y se envía por correo a la lista
// configurada si así se elige. La imagen la dibuja el navegador con la identidad de FERSUAZ y el servidor la valida.
import { AuthError as HttpError } from './auth.js';
import { normalizeName } from './validation.js';
import { hoyRD } from './periodos.js';

export const GESTION_BANNER = ['administrador', 'gerencia'];
const CLAVE_CONFIG = 'banner_ventas';
const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const MAX_IMAGEN = 5 * 1024 * 1024;
const MAX_CORREOS = 30;
const MAX_MONTO = 1e10;
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
export const fechaLarga = (iso) => { const [y, m, d] = String(iso).split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${y}`; };
export const rd = (n) => `RD$ ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Ventas del reporte de territorios para el banner: venta bruta − nota de crédito, sumada en todos los territorios. */
export function ventasDelReporte(lineas) {
  return r2((lineas ?? []).reduce((s, l) => s + (Number(l.ventaBruta) || 0) - (Number(l.notaCredito) || 0), 0));
}

/** Total del banner, lo que falta para la meta y el % cumplido (sin tope: puede pasar del 100 %). */
export function calcularBanner({ ventas, pendientes = 0, meta = null }) {
  const total = r2((Number(ventas) || 0) + (Number(pendientes) || 0));
  if (!(Number(meta) > 0)) return { total, meta: null, falta: null, pct: null, lograda: false };
  const falta = r2(Math.max(Number(meta) - total, 0));
  return { total, meta: r2(Number(meta)), falta, pct: Math.round((total / Number(meta)) * 1000) / 10, lograda: total >= Number(meta) };
}

/** Monto escrito por la persona: "204,722.80", "RD$ 1,000" o un número. null si no es válido. */
export function montoDe(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/RD\$|\s/gi, '').replace(/,/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

/** Texto para compartir por WhatsApp o para el cuerpo del correo. */
export function textoBanner({ total, ventas, pendientes, meta, falta, pct, lograda, fecha }) {
  const l = [`Ventas netas FERSUAZ al ${fechaLarga(fecha)}: ${rd(total)}.`, `Reporte de territorios: ${rd(ventas)}. Pedidos pendientes: ${rd(pendientes)}.`];
  if (meta) l.push(lograda ? `Meta de ${rd(meta)} alcanzada (${pct} %).` : `Meta: ${rd(meta)} (${pct} % cumplido). Pendiente para la meta: ${rd(falta)}.`);
  return l.join('\n');
}

export function createBannerVentas({ data, users, files, notificaciones, correoActivo = false, audit = async () => {}, now = () => new Date() }) {
  const hoy = () => hoyRD(now());
  const permitir = (actor) => { if (actor?.status !== 'activo' || !GESTION_BANNER.includes(actor.role)) throw new HttpError(403, 'Solo la gerencia y la administración usan el banner de ventas.'); };
  const periodoValido = (p) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(String(p ?? ''));

  async function config() {
    const [c] = await data.list('configuracion', { clave: CLAVE_CONFIG });
    return { id: c?.id ?? null, correos: c?.valor?.correos ?? [], enviarAlActualizar: c?.valor?.enviarAlActualizar !== false };
  }
  /** Reporte de territorios publicado del mes y sus ventas (bruta − nota de crédito). */
  async function reporteDe(periodo) {
    const r = (await data.list('reportesVentas', { periodo, estado: 'publicado' }))[0];
    if (!r) return null;
    const lineas = await data.list('reportesVentasLineas', { reporteId: r.id });
    const bruta = r2(lineas.reduce((s, l) => s + (Number(l.ventaBruta) || 0), 0));
    const nc = r2(lineas.reduce((s, l) => s + (Number(l.notaCredito) || 0), 0));
    return { id: r.id, version: r.version, fecha: r.resumen?.fecha?.dia ?? null, publicadoAt: r.publicadoAt ?? null, bruta, notaCredito: nc, ventas: ventasDelReporte(lineas) };
  }
  async function metaGeneral(periodo) {
    const m = (await data.list('metasGenerales', { periodo })).at(-1);
    return m && Number(m.meta) > 0 ? Number(m.meta) : null;
  }
  const nombres = async () => new Map((await users.listUsers()).map((u) => [u.id, u.fullName]));
  const vista = (b, porId) => ({ id: b.id, periodo: b.periodo, fecha: b.fechaCorte, ventas: b.ventasReporte, pendientes: b.pendientes, ...calcularBanner({ ventas: b.ventasReporte, pendientes: b.pendientes, meta: b.meta }),
    reporte: { id: b.reporteId, version: b.reporteVersion }, titulo: b.titulo ?? null, pie: b.pie ?? null, conImagen: Boolean(b.imagen), envios: b.envios ?? [],
    por: porId.get(b.creadoPor) ?? null, creado: b.createdAt });

  /** Lo que la pantalla necesita: el reporte del mes, el último banner, la meta sugerida, la lista de correos e historial. */
  async function estado(actor, { periodo } = {}) {
    permitir(actor);
    const p = periodoValido(periodo) ? periodo : hoy().slice(0, 7);
    const [rep, cfg, bs, mg, porId] = await Promise.all([reporteDe(p), config(), data.list('bannerVentas', { periodo: p }), metaGeneral(p), nombres()]);
    const ultimo = bs.at(-1) ?? null;
    const meses = [...new Set((await data.list('reportesVentas', { estado: 'publicado' })).map((r) => r.periodo))].sort().reverse();
    return {
      periodo: p, hoy: hoy(), meses, reporte: rep,
      ultimo: ultimo ? vista(ultimo, porId) : null,
      reporteNuevo: Boolean(rep && ultimo && (ultimo.reporteId !== rep.id)),
      sugerido: { pendientes: ultimo?.pendientes ?? 0, meta: ultimo?.meta ?? mg, metaFuente: ultimo?.meta ? 'ultimo' : mg ? 'general' : null, titulo: ultimo?.titulo ?? null, pie: ultimo?.pie ?? null },
      correos: cfg.correos, enviarAlActualizar: cfg.enviarAlActualizar, correoActivo: Boolean(correoActivo),
      historial: bs.slice(-15).reverse().map((b) => vista(b, porId)),
    };
  }

  function validarImagen(img) {
    const buf = Buffer.from(String(img?.base64 ?? ''), 'base64');
    if (!(buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47)) throw new HttpError(422, 'Falta la imagen del banner. Vuelve a intentarlo.', { imagen: 'La imagen debe ser PNG.' });
    if (buf.length > MAX_IMAGEN) throw new HttpError(422, 'La imagen del banner pesa más de 5 MB.', { imagen: 'Imagen muy grande.' });
    return buf;
  }

  /** Envía el banner (PNG adjunto) a la lista de correos y lo registra en el banner. */
  async function enviarCorreos(b, por) {
    const cfg = await config();
    if (!cfg.correos.length) throw new HttpError(422, 'Agrega al menos un correo en la lista de envío.', { correos: 'La lista está vacía.' });
    const f = b.imagen ? await files.get(b.imagen.clave) : null;
    if (!f) throw new HttpError(409, 'Este banner no tiene imagen guardada.');
    const c = calcularBanner({ ventas: b.ventasReporte, pendientes: b.pendientes, meta: b.meta });
    const texto = textoBanner({ ...c, ventas: b.ventasReporte, pendientes: b.pendientes, fecha: b.fechaCorte });
    const adjuntos = [{ nombre: `Banner ventas FERSUAZ ${b.fechaCorte}.png`, tipo: 'image/png', buf: f.buf }];
    let enviados = 0; const fallidos = [];
    for (const x of cfg.correos) {
      const r = await notificaciones.correoA(x.email, x.nombre ?? '', { titulo: `Ventas al ${fechaLarga(b.fechaCorte)}`, texto: `${texto}\n\nVa adjunto el banner.`, adjuntos });
      if (r.enviado) enviados++; else fallidos.push(x.email);
    }
    const envio = { fecha: new Date(now()).toISOString(), por, enviados, fallidos };
    await data.update('bannerVentas', b.id, { envios: [...(b.envios ?? []), envio] });
    await audit({ actorId: por, action: 'banner_ventas_enviado', entity: 'banner_ventas', entityId: b.id, after: { enviados, fallidos: fallidos.length } });
    return envio;
  }

  /** Guarda una actualización del banner. Las ventas salen siempre del reporte publicado, nunca del navegador. */
  async function actualizar(actor, body = {}) {
    permitir(actor);
    const e = {};
    const periodo = periodoValido(body.periodo) ? body.periodo : hoy().slice(0, 7);
    const pendientes = montoDe(body.pendientes ?? 0);
    if (pendientes == null || pendientes < 0 || pendientes > MAX_MONTO) e.pendientes = 'Escribe el monto de pedidos pendientes (0 si no hay).';
    let meta = null;
    if (body.meta != null && body.meta !== '') { meta = montoDe(body.meta); if (meta == null || meta <= 0 || meta > MAX_MONTO) e.meta = 'Escribe la meta como un monto mayor que cero.'; }
    const titulo = normalizeName(body.titulo ?? '').slice(0, 40) || null;
    const pie = normalizeName(body.pie ?? '').slice(0, 90) || null;
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const rep = await reporteDe(periodo);
    if (!rep) throw new HttpError(409, `Aún no hay reporte de territorios publicado de ${MESES[Number(periodo.slice(5)) - 1]} ${periodo.slice(0, 4)}. Publícalo en Carga de reportes y vuelve aquí.`);
    if (body.ventasVistas != null && Math.abs(Number(body.ventasVistas) - rep.ventas) > 0.005) throw new HttpError(409, 'Se publicó un reporte nuevo mientras tenías la pantalla abierta. Revisa el monto y vuelve a guardar.', { ventas: 'El reporte cambió.' });
    const buf = validarImagen(body.imagen);
    const fecha = hoy();
    const clave = await files.put(buf, 'image/png', actor.id);
    const b = await data.insert('bannerVentas', { periodo, fechaCorte: fecha, reporteId: rep.id, reporteVersion: rep.version, ventasReporte: rep.ventas, pendientes: r2(pendientes), meta: meta == null ? null : r2(meta), titulo, pie,
      imagen: { clave, tipo: 'image/png', tam: buf.length }, envios: [], creadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'banner_ventas_actualizado', entity: 'banner_ventas', entityId: b.id, after: { periodo, ventas: rep.ventas, pendientes: b.pendientes, meta: b.meta, reporte: rep.version } });
    const cfg = await config();
    const enviar = body.enviar === undefined ? cfg.enviarAlActualizar : Boolean(body.enviar);
    let envio = null;
    if (enviar && cfg.correos.length) envio = await enviarCorreos(b, actor.id);
    const porId = await nombres();
    return { item: vista({ ...b, envios: envio ? [envio] : [] }, porId), envio };
  }

  async function reenviar(actor, id) {
    permitir(actor);
    const b = await data.get('bannerVentas', String(id)); if (!b) throw new HttpError(404, 'Ese banner no existe.');
    return { envio: await enviarCorreos(b, actor.id) };
  }

  /** Lista de correos que reciben el banner, y si se envía solo al actualizar. */
  async function guardarCorreos(actor, body = {}) {
    permitir(actor);
    const lista = []; const e = {};
    for (const c of Array.isArray(body.correos) ? body.correos : []) {
      const email = String(c?.email ?? '').trim().toLowerCase(); const nombre = normalizeName(c?.nombre ?? '').slice(0, 80);
      if (!email) continue;
      if (!EMAIL_RE.test(email) || email.length > 254) { e.correos = `Revisa el correo ${email}.`; break; }
      if (!lista.some((x) => x.email === email)) lista.push({ nombre: nombre || null, email });
    }
    if (lista.length > MAX_CORREOS) e.correos = `Como máximo ${MAX_CORREOS} correos.`;
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa la lista de correos.', e);
    const valor = { correos: lista, enviarAlActualizar: body.enviarAlActualizar !== false };
    const cfg = await config();
    if (cfg.id) await data.update('configuracion', cfg.id, { valor, actualizadoPor: actor.id });
    else await data.insert('configuracion', { clave: CLAVE_CONFIG, valor, actualizadoPor: actor.id });
    await audit({ actorId: actor.id, action: 'banner_ventas_correos', entity: 'configuracion', entityId: CLAVE_CONFIG, before: { correos: cfg.correos.length }, after: { correos: lista.length, enviarAlActualizar: valor.enviarAlActualizar } });
    return valor;
  }

  async function imagen(actor, id) {
    permitir(actor);
    const b = await data.get('bannerVentas', String(id)); if (!b?.imagen) throw new HttpError(404, 'Ese banner no tiene imagen.');
    const f = await files.get(b.imagen.clave); if (!f) throw new HttpError(404, 'No se encontró la imagen.');
    return { buf: f.buf, tipo: 'image/png', nombre: `Banner ventas FERSUAZ ${b.fechaCorte}.png`, cache: 'private, max-age=300' };
  }

  return { estado, actualizar, reenviar, guardarCorreos, imagen };
}
