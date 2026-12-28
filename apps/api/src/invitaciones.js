// Personal de FERSUAZ por invitación (aprobado el 27/12/2026). Supervisores, finanzas, gerencia y administradores no se
// registran en la página pública: la gerencia o la administración les envía una invitación al correo. La persona abre el
// enlace, elige su contraseña y su cuenta queda activa (y su correo, verificado). Sin correo: contraseña temporal.
// Los representantes siguen entrando por Representantes › Agregar (zona, residencia y vehículo) o por el pre-registro.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuthError } from './auth.js';
import { hashPassword } from './security.js';
import { errorClave, normalizeName } from './validation.js';
import { ROLE_LABELS, STATUS } from './roles.js';
import { usuarioBase, claveTemporal } from './representantes.js';
import { marco, boton, esc, MARCA_EXTRA_TEXTO } from './correo-marco.js';
import { explicarSes } from './correo.js';

export const DIAS_INVITACION = 7;
export const ROLES_PERSONAL = Object.freeze(['supervisor', 'finanzas', 'gerencia', 'administrador']);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Qué roles puede invitar cada quien. La gerencia: supervisores y finanzas. La administración: todos. */
export function rolesQuePuedeInvitar(actor) {
  if (actor?.status !== STATUS.ACTIVO) return [];
  if (actor.role === 'administrador') return [...ROLES_PERSONAL];
  if (actor.role === 'gerencia') return ['supervisor', 'finanzas'];
  return [];
}

/** Correo de invitación con el marco de FERSUAZ. */
export function correoInvitacion({ nombre, rol, enlace, invita, sitio = 'https://fersuaz.net' }) {
  const etiqueta = ROLE_LABELS[rol] ?? rol;
  const asunto = 'Te invitaron a FERSUAZ.NET';
  const texto = `Hola ${nombre},\n\n${invita ? `${invita} te invitó` : 'Te invitaron'} a FERSUAZ.NET con el rol ${etiqueta}.\n\nCrea tu contraseña aquí: ${enlace}\n\nEl enlace vence en ${DIAS_INVITACION} días y sirve una sola vez. Si no esperabas esta invitación, ignora este mensaje.\n\nLaboratorio FERSUAZ\n\n${MARCA_EXTRA_TEXTO}`;
  const html = marco({ sitio, pie: 'Nadie de FERSUAZ te pedirá tu contraseña por correo, teléfono ni mensaje.', cuerpo: `<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:#003463">Te invitaron a FERSUAZ.NET</h1>
<p style="margin:0 0 16px">Hola ${esc(nombre)},</p>
<p style="margin:0 0 16px">${invita ? `${esc(invita)} te invitó` : 'Te invitaron'} a la plataforma comercial de FERSUAZ con el rol <strong>${esc(etiqueta)}</strong>.</p>
<p style="margin:0 0 22px">${boton(enlace, 'Crear mi contraseña')}</p>
<p style="margin:0">El enlace vence en ${DIAS_INVITACION} días y sirve una sola vez. Si no esperabas esta invitación, ignora este mensaje.</p>
<p style="margin:18px 0 0">Laboratorio FERSUAZ</p>` });
  return { asunto, texto, html };
}

export function createInvitaciones({ store, data, correo, secreto, sitio, notificar = async () => {}, ahora = () => new Date(), log = console }) {
  const huella = (id, token) => createHmac('sha256', String(secreto)).update(`invitacion:${id}:${token}`).digest('hex');
  const vencida = (x) => x.expira <= ahora().toISOString();

  function permitir(actor, rol) {
    const puede = rolesQuePuedeInvitar(actor);
    if (!puede.length) throw new AuthError(403, 'Solo la gerencia y la administración invitan al personal.');
    if (rol && !puede.includes(rol)) throw new AuthError(403, rol === 'gerencia' || rol === 'administrador' ? 'Solo el administrador puede invitar gerencia y administradores.' : 'No puedes invitar ese rol.');
  }

  async function usuarioLibre(base) {
    for (let i = 1; i < 500; i++) { const u = i === 1 ? base : `${base}${i}`; if (!(await store.findUserByUsername(u))) return u; }
    throw new AuthError(409, 'No pudimos generar un usuario libre.');
  }

  async function enviarCorreo(inv, actor) {
    const token = randomBytes(24).toString('base64url');
    const expira = new Date(ahora().getTime() + DIAS_INVITACION * 864e5).toISOString();
    await data.update('invitaciones', inv.id, { hash: huella(inv.id, token), expira, estado: 'pendiente', enviadoEn: ahora().toISOString() });
    const enlace = `${sitio}/invitacion?i=${encodeURIComponent(inv.id)}&t=${token}`;
    if (!correo?.activo) return { enviado: false, motivo: 'El envío de correos todavía no está activo (faltan las claves de Amazon SES).' };
    try {
      await correo.enviar({ para: inv.email, ...correoInvitacion({ nombre: inv.nombre.split(' ')[0], rol: inv.rol, enlace, invita: actor?.fullName, sitio }) });
      return { enviado: true };
    } catch (e) {
      log.error?.('Invitación no enviada:', e.message);
      return { enviado: false, motivo: explicarSes(e.message, inv.email) };
    }
  }

  async function crear(actor, input = {}) {
    const rol = String(input.rol ?? '').toLowerCase();
    const e = {};
    if (!ROLES_PERSONAL.includes(rol)) e.rol = 'Elige el rol.';
    permitir(actor, ROLES_PERSONAL.includes(rol) ? rol : null);
    const nombre = normalizeName(input.nombre);
    if (nombre.split(' ').filter((x) => x.length > 1).length < 2) e.nombre = 'Escribe nombre y apellido.';
    const sinCorreo = input.sinCorreo === true;
    const email = String(input.email ?? '').trim().toLowerCase();
    if (!sinCorreo && !EMAIL.test(email)) e.email = 'Escribe un correo válido.';
    if (sinCorreo && email && !EMAIL.test(email)) e.email = 'Escribe un correo válido o déjalo vacío.';
    const tel = String(input.telefono ?? '').replace(/[^\d]/g, '');
    if (tel && !/^(1)?(809|829|849)\d{7}$/.test(tel)) e.telefono = 'Usa un teléfono dominicano de 10 dígitos.';
    if (email && !e.email && (await store.findUserByEmail(email))) e.email = 'Ya existe una cuenta con ese correo.';
    if (email && !e.email && (await data.list('invitaciones', { email })).some((x) => x.estado === 'pendiente' && !vencida(x))) e.email = 'Ya tiene una invitación vigente: reenvíala desde la lista.';
    if (Object.keys(e).length) throw new AuthError(422, 'Revisa los campos marcados.', e);
    const telefono = tel ? tel.slice(-10).replace(/^(\d{3})(\d{3})(\d{4})$/, '$1-$2-$3') : null;

    if (sinCorreo) {
      const [n0, ...resto] = nombre.split(' ');
      const usuario = await usuarioLibre(usuarioBase(n0, resto.join(' ')));
      const clave = claveTemporal();
      const u = await store.createUser({ fullName: nombre, email: email || null, phone: telefono, role: rol, username: usuario, debeCambiarClave: true, passwordHash: await hashPassword(clave), status: STATUS.ACTIVO });
      await store.addAudit({ actorId: actor.id, action: 'personal_creado_clave_temporal', entity: 'user', entityId: u.id, after: { rol, usuario } });
      return { usuario: { id: u.id, nombre, rol }, credenciales: { usuario, claveTemporal: clave } };
    }
    const inv = await data.insert('invitaciones', { email, nombre, telefono, rol, hash: '', expira: ahora().toISOString(), estado: 'pendiente', creadoPor: actor.id, usuarioId: null, enviadoEn: null });
    const envio = await enviarCorreo(inv, actor);
    await store.addAudit({ actorId: actor.id, action: 'invitacion_creada', entity: 'invitacion', entityId: inv.id, after: { rol, enviado: envio.enviado } });
    return { invitacion: { id: inv.id, nombre, email, rol }, ...envio };
  }

  async function reenviar(actor, id) {
    const inv = await data.get('invitaciones', id);
    if (!inv || inv.estado === 'aceptada' || inv.estado === 'anulada') throw new AuthError(404, 'Esa invitación ya no está pendiente.');
    permitir(actor, inv.rol);
    if (await store.findUserByEmail(inv.email)) throw new AuthError(409, 'Esa persona ya tiene cuenta.');
    const envio = await enviarCorreo(inv, actor);
    await store.addAudit({ actorId: actor.id, action: 'invitacion_reenviada', entity: 'invitacion', entityId: id, after: { enviado: envio.enviado } });
    return envio;
  }

  async function anular(actor, id) {
    const inv = await data.get('invitaciones', id);
    if (!inv || inv.estado !== 'pendiente') throw new AuthError(404, 'Esa invitación ya no está pendiente.');
    permitir(actor, inv.rol);
    await data.update('invitaciones', id, { estado: 'anulada', hash: '' });
    await store.addAudit({ actorId: actor.id, action: 'invitacion_anulada', entity: 'invitacion', entityId: id });
    return { ok: true };
  }

  /** Lista del personal: invitaciones pendientes o vencidas, y las cuentas activas o inactivas de esos roles. */
  async function listar(actor) {
    permitir(actor);
    const puede = rolesQuePuedeInvitar(actor);
    const invs = (await data.list('invitaciones')).filter((x) => x.estado === 'pendiente').map((x) => ({
      tipo: 'invitacion', id: x.id, nombre: x.nombre, email: x.email, rol: x.rol, estado: vencida(x) ? 'vencida' : 'invitado',
      enviadoEn: x.enviadoEn, expira: x.expira, puedeGestionar: puede.includes(x.rol),
    }));
    const cuentas = (await store.listUsers()).filter((u) => ROLES_PERSONAL.includes(u.role) && ['activo', 'inactivo'].includes(u.status)).map((u) => ({
      tipo: 'cuenta', id: u.id, nombre: u.fullName, email: u.email ?? null, usuario: u.username ?? null, rol: u.role, estado: u.status,
    }));
    const orden = { invitado: 0, vencida: 1, activo: 2, inactivo: 3 };
    return { items: [...invs, ...cuentas].sort((a, b) => (orden[a.estado] - orden[b.estado]) || a.nombre.localeCompare(b.nombre, 'es')), roles: puede };
  }

  async function valida({ i, t } = {}) {
    const id = String(i ?? '').slice(0, 64); const token = String(t ?? '');
    const malo = () => new AuthError(410, 'La invitación venció, ya se usó o fue anulada. Pide una nueva a la gerencia.');
    if (!id || !token) throw malo();
    const inv = await data.get('invitaciones', id);
    if (!inv || inv.estado !== 'pendiente' || !inv.hash || vencida(inv)) throw malo();
    const a = Buffer.from(inv.hash, 'hex'); const b = Buffer.from(huella(id, token), 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw malo();
    return inv;
  }

  /** Público: datos para la pantalla "Crear mi contraseña". */
  async function ver(q) {
    const inv = await valida(q);
    return { nombre: inv.nombre, rol: inv.rol, rolNombre: ROLE_LABELS[inv.rol] ?? inv.rol, email: inv.email };
  }

  /** Público: elige su contraseña y su cuenta queda activa. */
  async function aceptar({ i, t, password } = {}) {
    const inv = await valida({ i, t });
    const err = errorClave(password);
    if (err) throw new AuthError(422, 'Revisa los campos marcados.', { password: err });
    if (await store.findUserByEmail(inv.email)) throw new AuthError(409, 'Ya existe una cuenta con ese correo. Inicia sesión.');
    const ya = ahora().toISOString();
    const u = await store.createUser({ fullName: inv.nombre, email: inv.email, phone: inv.telefono ?? null, role: inv.rol, passwordHash: await hashPassword(String(password)), status: STATUS.ACTIVO });
    await store.updateUser(u.id, { correoVerificadoEn: ya });
    await data.update('invitaciones', inv.id, { estado: 'aceptada', usuarioId: u.id, hash: '' });
    await store.addAudit({ actorId: u.id, action: 'invitacion_aceptada', entity: 'user', entityId: u.id, after: { rol: inv.rol, invitadoPor: inv.creadoPor } });
    try { await notificar(inv.creadoPor, { tipo: 'cuenta', titulo: 'Invitación aceptada', texto: `${inv.nombre} creó su contraseña y ya entra como ${ROLE_LABELS[inv.rol] ?? inv.rol}.`, enlace: '#personal' }); } catch { /* el aviso no detiene la cuenta */ }
    return { ok: true, usuario: inv.email };
  }

  return { crear, reenviar, anular, listar, ver, aceptar };
}
