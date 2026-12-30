import { errorClave, validateRegistration } from './validation.js';
import { hashPassword, verifyPassword } from './security.js';
import { STATUS, canApprove } from './roles.js';
import { errorCorreo } from './correo-forma.js';

export class AuthError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}

const publicUser = ({ passwordHash, ...u }) => u;

/** `preregistro`: { buscar(email, role), confirmar(user, p) } — opcional, para representantes cargados por Excel. */
/** `revisarCorreo(email, input)`: opcional; devuelve null o { mensaje, sugerencia } si el dominio no recibe correo o parece mal escrito. */
/** `pruebaCorreo`: opcional; { revisar(email, input) → { verificadoEn, fila } (o lanza si falta el código), usada(prueba, userId) }. */
export function createAuthService(store, { preregistro, farmaciaPara, farmaciaNueva, registroMedico, revisarCorreo, pruebaCorreo } = {}) {
  return {
    async register(input) {
      // Dependiente que elige su farmacia del catálogo: queda ligada y activa de inmediato.
      let farmacia = null; let nueva = null;
      if (String(input?.role ?? '').toLowerCase() === 'dependiente' && input.farmaciaId && farmaciaPara) {
        farmacia = await farmaciaPara(String(input.farmaciaId));
        if (!farmacia) throw new AuthError(422, 'Revisa los campos marcados.', { farmaciaId: 'Esa farmacia no está en el catálogo. Búscala de nuevo o escribe su nombre.' });
        input = { ...input, pharmacy: farmacia.nombre, province: farmacia.provincia };
      } else if (String(input?.role ?? '').toLowerCase() === 'dependiente' && farmaciaNueva) {
        // Su farmacia no está en el catálogo: se agrega como pendiente (con provincia y municipio) y queda ligada.
        // La dependiente siempre queda ligada a una farmacia, una provincia y un municipio.
        const r = await farmaciaNueva({ nombre: input.pharmacy, provincia: input.province, municipio: input.municipio });
        if (r.errores) throw new AuthError(422, 'Revisa los campos marcados.', r.errores);
        nueva = r.farmacia;
      }
      const v = validateRegistration(input);
      let { ok, errors } = v; const { data } = v;
      // El correo bien escrito en su forma se revisa además por su dominio (que exista y reciba correo).
      if (revisarCorreo && !errors?.email) {
        const r = await revisarCorreo(String(input?.email ?? '').trim().toLowerCase(), input);
        if (r) { errors = { ...(errors ?? {}), email: r.mensaje, ...(r.sugerencia ? { emailSugerencia: r.sugerencia } : {}) }; ok = false; }
      }
      // Médico: especialidad y lugares de trabajo (varias provincias, municipios y establecimientos).
      let medico = null;
      if (String(input?.role ?? '').toLowerCase() === 'medico' && registroMedico) {
        medico = await registroMedico.validar(input);
        if (medico.errores) throw new AuthError(422, 'Revisa los campos marcados.', { ...(errors ?? {}), ...medico.errores });
      }
      if (!ok) throw new AuthError(422, 'Revisa los campos marcados.', errors);
      // El personal de FERSUAZ no se registra en la página pública (27/12/2026): entra por invitación de la gerencia.
      // Excepción: el representante que la gerencia pre-registró (importación del territorio).
      if (['supervisor', 'gerencia', 'finanzas'].includes(data.role) || (data.role === 'representante' && !(await preregistro?.buscar(data.email, data.role)))) {
        throw new AuthError(422, 'Revisa los campos marcados.', { role: 'El personal de FERSUAZ entra por invitación de la gerencia. Pídela a tu supervisor o a la gerencia.' });
      }
      if (await store.findUserByEmail(data.email)) {
        throw new AuthError(409, 'Ya existe una cuenta con ese correo.', { email: 'Este correo ya está registrado. Inicia sesión.' });
      }
      // Código al correo: se revisa después de los demás campos, para que los errores salgan en orden.
      const prueba = pruebaCorreo ? await pruebaCorreo.revisar(data.email, input) : null;
      const { password, ...rest } = data;
      const pre = await preregistro?.buscar(data.email, data.role);
      let user = await store.createUser({
        ...rest, ...(pre ? { position: pre.posicion } : {}), ...(farmacia ? { farmaciaId: farmacia.id } : nueva ? { farmaciaId: nueva.id } : {}),
        // Las dependientes entran de inmediato (con farmacia del catálogo o una nueva por validar): no esperan aprobación.
        passwordHash: await hashPassword(password), status: pre || data.role === 'dependiente' ? STATUS.ACTIVO : STATUS.PENDIENTE,
      });
      await store.addAudit({ action: pre ? 'registro_preaprobado' : data.role === 'dependiente' ? 'registro_dependiente_farmacia' : 'registro_solicitado', entity: 'user', entityId: user.id, after: { role: user.role, ...(pre ? { position: user.position } : {}), ...(farmacia ? { farmaciaId: farmacia.id, farmacia: farmacia.nombre } : {}), ...(nueva ? { farmaciaId: nueva.id, farmaciaNueva: nueva.nombre } : {}) } });
      if (pre) await preregistro.confirmar(user, pre);
      if (medico) await registroMedico.crear(user, { ...medico.datos, sexo: data.sexo ?? null });
      if (prueba?.verificadoEn) { user = { ...user, ...(await store.updateUser(user.id, { correoVerificadoEn: prueba.verificadoEn })) }; await pruebaCorreo.usada(prueba, user.id); }
      return publicUser(user);
    },

    /** Entra con el correo o con el usuario que creó el administrador (ej. jperez). */
    async login(email, password) {
      const id = String(email ?? '').trim().toLowerCase();
      const user = id.includes('@') ? await store.findUserByEmail(id) : await store.findUserByUsername?.(id);
      const valid = user && (await verifyPassword(String(password ?? ''), user.passwordHash));
      // Cada intento queda registrado (nunca la contraseña) para que la administración vea por qué alguien no entra.
      const registrar = (accion, motivo) => store.addAudit({ actorId: user?.id ?? null, action: accion, entity: user ? 'user' : 'login', entityId: user?.id ?? id.slice(0, 120), after: motivo ? { motivo, login: id.slice(0, 120) } : { login: id.slice(0, 120) } }).catch(() => {});
      if (!valid) { await registrar('ingreso_fallido', user ? 'clave' : 'no_existe'); throw new AuthError(401, 'Correo, usuario o contraseña incorrectos.'); }
      if (user.status === STATUS.PENDIENTE) { await registrar('ingreso_fallido', 'pendiente'); throw new AuthError(403, 'Tu cuenta espera aprobación de la gerencia.'); }
      if (user.status !== STATUS.ACTIVO) { await registrar('ingreso_fallido', 'inactiva'); throw new AuthError(403, 'Tu cuenta no está activa. Contacta al administrador.'); }
      await registrar('ingreso');
      return publicUser(user);
    },

    /** Cambio de contraseña del propio usuario (obligatorio la primera vez si la creó el administrador). */
    async cambiarMiClave(user, actual, nueva, { correo, nombre } = {}) {
      if (!user) throw new AuthError(401, 'Inicia sesión.');
      const u = await store.findUserById(user.id);
      if (!(await verifyPassword(String(actual ?? ''), u.passwordHash))) throw new AuthError(422, 'Revisa los campos marcados.', { actual: 'La contraseña actual no es correcta.' });
      const err = errorClave(nueva);
      if (err) throw new AuthError(422, 'Revisa los campos marcados.', { nueva: err });
      if (String(nueva) === String(actual)) throw new AuthError(422, 'Revisa los campos marcados.', { nueva: 'Elige una contraseña distinta de la temporal.' });
      // Cuenta temporal (o sin correo): al elegir su contraseña escribe también su correo, y su nombre si la cuenta lo trae genérico.
      const patch = {}; const e = {};
      const c = String(correo ?? '').trim().toLowerCase();
      if (c || (!u.email && /^Representante temporal\b/.test(u.fullName ?? ''))) {
        if (!c) e.correo = 'Escribe tu correo, por ejemplo nombre@gmail.com.'; else if (errorCorreo(c)) e.correo = errorCorreo(c);
        else if (c !== String(u.email ?? '').toLowerCase()) { const otro = await store.findUserByEmail(c); if (otro && otro.id !== u.id) e.correo = 'Ese correo ya lo usa otra cuenta.'; else patch.email = c; }
      }
      if (/^Representante temporal\b/.test(u.fullName ?? '')) {
        const nm = String(nombre ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
        if (nm.length < 5 || !nm.includes(' ')) e.nombre = 'Escribe tu nombre y apellido.'; else patch.fullName = nm;
      }
      if (Object.keys(e).length) throw new AuthError(422, 'Revisa los campos marcados.', e);
      await store.updateUser(u.id, { ...patch, passwordHash: await hashPassword(String(nueva)), debeCambiarClave: false });
      if (Object.keys(patch).length) await store.addAudit({ actorId: u.id, action: 'datos_primera_entrada', entity: 'user', entityId: u.id, before: { email: u.email ?? null, fullName: u.fullName }, after: patch });
      await store.addAudit({ actorId: u.id, action: 'clave_cambiada', entity: 'user', entityId: u.id });
      return { ok: true };
    },

    async decide(approver, userId, approve, cambiosMedico = {}) {
      const target = await store.findUserById(userId);
      if (!target) throw new AuthError(404, 'La solicitud no existe.');
      if (target.status !== STATUS.PENDIENTE) throw new AuthError(409, 'Esta solicitud ya fue decidida.');
      if (!approver || approver.status !== STATUS.ACTIVO || !canApprove(approver.role, target.role)) {
        throw new AuthError(403, 'No tienes permiso para decidir esta solicitud.');
      }
      if (approver.id === target.id) throw new AuthError(403, 'No puedes aprobar tu propia cuenta.');
      const status = approve ? STATUS.ACTIVO : STATUS.RECHAZADO;
      const updated = await store.updateUser(userId, { status, approvedBy: approver.id });
      if (target.role === 'medico') await registroMedico?.alDecidir(target, approve, { ...cambiosMedico, actorId: approver.id });
      await store.addAudit({
        actorId: approver.id, action: approve ? 'registro_aprobado' : 'registro_rechazado',
        entity: 'user', entityId: userId, before: { status: target.status }, after: { status },
      });
      return publicUser(updated);
    },
  };
}
