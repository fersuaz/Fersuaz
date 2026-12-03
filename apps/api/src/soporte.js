/**
 * Servicio al cliente: cualquier usuario activo abre un ticket desde el botón flotante del panel y conversa con
 * la administración. La administración y la gerencia atienden (responden y cambian el estado); la supervisión
 * solo ve. Cada uno ve solo sus propios tickets. Los tickets no se borran: se resuelven o se cierran.
 */
import { AuthError as HttpError } from './auth.js';
import { STATUS, ROLE_LABELS } from './roles.js';
import { guardarAdjunto } from './adjuntos.js';

export const CATEGORIAS = {
  acceso: 'Acceso a la cuenta', vouchers: 'Vouchers', recetas: 'Recetas', pagos: 'Pagos y comisiones', aportes: 'Aportes',
  viaticos: 'Viáticos y rutas', reportes: 'Reportes de farmacia', plataforma: 'Error en la plataforma', sugerencia: 'Sugerencia', otro: 'Otro',
};
export const ESTADOS = { abierto: 'Abierto', en_proceso: 'En proceso', resuelto: 'Resuelto', cerrado: 'Cerrado' };
const ATIENDEN = ['administrador', 'gerencia'];
const VEN = [...ATIENDEN, 'supervisor'];
const limpio = (t, max) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const texto = (t) => String(t ?? '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000);

export function createSoporte({ data, users, files, audit = async () => {}, notificar = async () => {}, notificarRoles = async () => {}, now = () => new Date() }) {
  const activo = (a) => a?.status === STATUS.ACTIVO;
  const atiende = (a) => activo(a) && ATIENDEN.includes(a.role);
  const ve = (a) => activo(a) && VEN.includes(a.role);
  const avisar = (f) => { Promise.resolve().then(f).catch(() => {}); };
  const iso = () => now().toISOString();

  const vista = (t, actor) => ({
    ...t, numero: Number(t.numero), rolNombre: ROLE_LABELS[t.rol] ?? t.rol, categoriaNombre: CATEGORIAS[t.categoria] ?? t.categoria, estadoNombre: ESTADOS[t.estado] ?? t.estado,
    mensajes: (t.mensajes ?? []).map((m) => ({ ...m, mio: m.autorId === actor.id })),
    // Para quien abrió el ticket: hay respuesta de FERSUAZ que todavía no contestó.
    respuestaNueva: t.usuarioId === actor.id && t.ultimoDeGestion && ['abierto', 'en_proceso'].includes(t.estado),
  });
  async function cargar(actor, id) {
    const t = await data.get('soporteTickets', String(id));
    if (!t || (!ve(actor) && t.usuarioId !== actor.id)) throw new HttpError(404, 'El ticket no existe.');
    return t;
  }
  async function mensaje(actor, input, { deGestion }) {
    const e = {};
    const txt = texto(input.texto);
    if (txt.length < 3) e.texto = 'Escribe tu mensaje.';
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    // Solo quien abre el ticket adjunta capturas (las ve él y la gestión).
    const adjunto = input.adjunto && !deGestion ? await guardarAdjunto(files, actor, input.adjunto, 'captura') : null;
    return { autorId: actor.id, autor: actor.fullName, autorRol: actor.role, deGestion, texto: txt, adjunto, fecha: iso() };
  }

  async function crear(actor, input = {}) {
    if (!activo(actor)) throw new HttpError(403, 'Inicia sesión.');
    const e = {};
    const categoria = CATEGORIAS[input.categoria] ? input.categoria : null;
    const asunto = limpio(input.asunto, 120);
    if (!categoria) e.categoria = 'Elige de qué se trata.';
    if (asunto.length < 3) e.asunto = 'Escribe el asunto en pocas palabras.';
    if (texto(input.texto).length < 3) e.texto = 'Cuéntanos qué pasó.';
    if (Object.keys(e).length) throw new HttpError(422, 'Revisa los campos marcados.', e);
    const m = await mensaje(actor, input, { deGestion: false });
    const numero = (await data.list('soporteTickets')).reduce((mx, t) => Math.max(mx, Number(t.numero) || 0), 0) + 1;
    const t = await data.insert('soporteTickets', { numero, usuarioId: actor.id, nombre: actor.fullName, rol: actor.role, posicion: actor.position ?? null, categoria, asunto, estado: 'abierto', mensajes: [m], ultimoMensajeAt: m.fecha, ultimoDeGestion: false });
    await audit({ actorId: actor.id, action: 'ticket_creado', entity: 'soporte_ticket', entityId: t.id, after: { numero, categoria, asunto } });
    avisar(() => notificarRoles(ATIENDEN, { tipo: 'soporte', titulo: `Ticket ${numero}: ${asunto}`, texto: `${actor.fullName} (${ROLE_LABELS[actor.role] ?? actor.role}${actor.position ? `, ${actor.position}` : ''}) abrió un ticket de ${CATEGORIAS[categoria].toLowerCase()}.`, enlace: `#soporte?id=${t.id}` }));
    return vista(t, actor);
  }

  /** Gestión: todos, con filtros por estado, rol y posición. Los demás: solo los suyos. */
  async function listar(actor, { estado, rol, posicion } = {}) {
    if (!activo(actor)) throw new HttpError(403, 'Inicia sesión.');
    let xs = ve(actor) ? await data.list('soporteTickets') : await data.list('soporteTickets', { usuarioId: actor.id });
    const todos = xs;
    if (estado && ESTADOS[estado]) xs = xs.filter((t) => t.estado === estado);
    if (estado === 'pendientes') xs = xs.filter((t) => ['abierto', 'en_proceso'].includes(t.estado));
    if (rol) xs = xs.filter((t) => t.rol === rol);
    if (posicion) xs = xs.filter((t) => t.posicion === posicion);
    xs.sort((a, b) => String(b.ultimoMensajeAt ?? '').localeCompare(String(a.ultimoMensajeAt ?? '')));
    const cuenta = (f) => todos.filter(f).length;
    return {
      items: xs.map((t) => vista(t, actor)),
      atiende: atiende(actor), gestion: ve(actor),
      categorias: Object.entries(CATEGORIAS).map(([value, label]) => ({ value, label })),
      estados: ESTADOS,
      conteos: { pendientes: cuenta((t) => ['abierto', 'en_proceso'].includes(t.estado)), abierto: cuenta((t) => t.estado === 'abierto'), en_proceso: cuenta((t) => t.estado === 'en_proceso'), resuelto: cuenta((t) => t.estado === 'resuelto'), cerrado: cuenta((t) => t.estado === 'cerrado'), todos: todos.length,
        sinLeer: ve(actor) ? cuenta((t) => !t.ultimoDeGestion && ['abierto', 'en_proceso'].includes(t.estado)) : cuenta((t) => t.usuarioId === actor.id && t.ultimoDeGestion && ['abierto', 'en_proceso'].includes(t.estado)) },
      roles: ve(actor) ? [...new Set(todos.map((t) => t.rol))].map((r) => ({ value: r, label: ROLE_LABELS[r] ?? r, total: cuenta((t) => t.rol === r) })) : [],
      posiciones: ve(actor) ? [...new Set(todos.map((t) => t.posicion).filter(Boolean))].map((p) => ({ value: p, label: p, total: cuenta((t) => t.posicion === p) })) : [],
    };
  }

  async function ver(actor, id) { return vista(await cargar(actor, id), actor); }

  /** Responder: quien lo abrió o quien atiende. Si quien lo abrió responde a uno resuelto, se reabre. */
  async function responder(actor, id, input = {}) {
    const t = await cargar(actor, id);
    const esDueno = t.usuarioId === actor.id; const deGestion = !esDueno && atiende(actor);
    if (!esDueno && !deGestion) throw new HttpError(403, 'Solo la administración o la gerencia responden tickets.');
    if (t.estado === 'cerrado') throw new HttpError(409, 'El ticket está cerrado. Abre uno nuevo si necesitas algo más.');
    const m = await mensaje(actor, input, { deGestion });
    const estado = deGestion ? (ESTADOS[input.estado] && input.estado !== 'abierto' ? input.estado : t.estado === 'abierto' ? 'en_proceso' : t.estado) : (t.estado === 'resuelto' ? 'abierto' : t.estado);
    const patch = { mensajes: [...(t.mensajes ?? []), m], ultimoMensajeAt: m.fecha, ultimoDeGestion: deGestion, estado, ...(deGestion ? { atendidoPor: actor.id } : {}), ...(estado === 'resuelto' && t.estado !== 'resuelto' ? { resueltoAt: m.fecha } : {}) };
    const u = await data.update('soporteTickets', t.id, patch);
    await audit({ actorId: actor.id, action: 'ticket_respondido', entity: 'soporte_ticket', entityId: t.id, before: { estado: t.estado }, after: { estado } });
    if (deGestion) avisar(() => notificar(t.usuarioId, { tipo: 'soporte', titulo: `Respuesta a tu ticket ${t.numero}`, texto: `${estado === 'resuelto' ? 'Marcamos tu ticket como resuelto. ' : ''}${m.texto.slice(0, 160)}`, enlace: '#inicio?soporte=' + t.id }));
    else avisar(() => (t.atendidoPor ? notificar(t.atendidoPor, { tipo: 'soporte', titulo: `Ticket ${t.numero}: nueva respuesta`, texto: `${actor.fullName}: ${m.texto.slice(0, 160)}`, enlace: `#soporte?id=${t.id}` }) : notificarRoles(ATIENDEN, { tipo: 'soporte', titulo: `Ticket ${t.numero}: nueva respuesta`, texto: `${actor.fullName}: ${m.texto.slice(0, 160)}`, enlace: `#soporte?id=${t.id}` })));
    return vista(u, actor);
  }

  /** Cambiar el estado: quien atiende, a cualquiera; quien lo abrió, solo a cerrado. */
  async function cambiarEstado(actor, id, estado) {
    const t = await cargar(actor, id);
    if (!ESTADOS[estado]) throw new HttpError(422, 'Estado no válido.');
    const esDueno = t.usuarioId === actor.id;
    if (!atiende(actor) && !(esDueno && estado === 'cerrado')) throw new HttpError(403, 'Solo la administración o la gerencia cambian el estado.');
    if (t.estado === estado) return vista(t, actor);
    const u = await data.update('soporteTickets', t.id, { estado, ...(estado === 'resuelto' ? { resueltoAt: iso() } : {}), ...(atiende(actor) && !esDueno ? { atendidoPor: actor.id } : {}) });
    await audit({ actorId: actor.id, action: 'ticket_estado', entity: 'soporte_ticket', entityId: t.id, before: { estado: t.estado }, after: { estado } });
    if (!esDueno && ['resuelto', 'cerrado'].includes(estado)) avisar(() => notificar(t.usuarioId, { tipo: 'soporte', titulo: `Tu ticket ${t.numero} está ${ESTADOS[estado].toLowerCase()}`, texto: t.asunto, enlace: '#inicio?soporte=' + t.id }));
    return vista(u, actor);
  }

  return { crear, listar, ver, responder, cambiarEstado };
}
