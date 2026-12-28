// Verificación del correo con un código de 6 dígitos y bienvenida a FERSUAZ.NET.
// Se pide solo si la administración la activó (configuracion.verificacion_correo) y Amazon SES está configurado:
// así nadie queda fuera mientras el correo no funciona. Del código se guarda solo su huella (HMAC).
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { AuthError } from './auth.js';
import { hashPassword } from './security.js';
import { errorClave } from './validation.js';
import { explicarSes } from './correo.js';
import { codigoQueCoincide } from './codigos.js';
import { marco as marcoBase, boton, esc, MARCA_EXTRA_TEXTO } from './correo-marco.js';

export const VENCE_MIN = 15;
export const MAX_INTENTOS = 5;
export const ESPERA_REENVIO_S = 60;
export const MAX_POR_HORA = 5;

/** Muestra el correo sin revelarlo completo: an•••@gmail.com */
export function enmascarar(correo) {
  const [u, d] = String(correo ?? '').split('@');
  if (!d) return '';
  return `${u.slice(0, Math.min(2, u.length))}${'•'.repeat(Math.max(3, Math.min(6, u.length - 2)))}@${d}`;
}

const marco = (cuerpo, pie, sitio) => marcoBase({ cuerpo, pie, sitio });
const firma = '<p style="margin:18px 0 0">Laboratorio FERSUAZ</p>';
const codigoCaja = (c) => `<div style="margin:0 0 20px;padding:16px;background:#E9F0F6;border-radius:12px;text-align:center;font-family:Consolas,Menlo,monospace;font-size:34px;font-weight:bold;letter-spacing:10px;color:#003463">${esc(c)}</div>`;

/** Correo con el código (y el botón para verificar con un clic, si hay enlace). */
export function correoCodigo({ nombre, codigo, enlace = null, sitio = 'https://fersuaz.net', registro = false }) {
  const asunto = `${codigo} es tu código de FERSUAZ.NET`;
  const ignorar = registro ? 'Si no creaste la cuenta, ignora este mensaje.' : 'Si no fuiste tú, ignora este mensaje.';
  const texto = `Hola ${nombre},\n\nTu código de verificación de FERSUAZ.NET es: ${codigo}\n${enlace ? `\nO verifica con un clic: ${enlace}\n` : ''}\nVence en ${VENCE_MIN} minutos. ${ignorar}\n\nLaboratorio FERSUAZ\n\n${MARCA_EXTRA_TEXTO}`;
  const html = marco(`<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:#003463">Verifica tu correo en FERSUAZ.NET</h1>
<p style="margin:0 0 16px">Hola ${esc(nombre)},</p>
<p style="margin:0 0 10px">Tu código de verificación de FERSUAZ.NET es:</p>
${codigoCaja(codigo)}${enlace ? `<p style="margin:0 0 12px">O verifica con un clic:</p>
<p style="margin:0 0 22px">${boton(enlace, 'Verificar mi correo')}</p>` : ''}
<p style="margin:0">Vence en ${VENCE_MIN} minutos. ${esc(ignorar)}</p>${firma}`, 'Nadie de FERSUAZ te pedirá este código por teléfono ni por mensaje.', sitio);
  return { asunto, texto, html };
}

/** Correo con el código para recuperar la contraseña. */
export function correoRecuperar({ nombre, codigo, sitio = 'https://fersuaz.net' }) {
  const asunto = `${codigo} es tu código para recuperar tu acceso a FERSUAZ.NET`;
  const texto = `Hola ${nombre},\n\nPediste recuperar tu acceso a FERSUAZ.NET. Tu código es: ${codigo}\n\nVence en ${VENCE_MIN} minutos. Escríbelo en la pantalla "Recuperar acceso" junto con tu contraseña nueva.\n\nSi no fuiste tú, ignora este correo: tu contraseña no cambia. Nadie de FERSUAZ te pedirá este código.\n\nLaboratorio FERSUAZ\n\n${MARCA_EXTRA_TEXTO}`;
  const html = marco(`<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:#003463">Recupera tu acceso a FERSUAZ.NET</h1>
<p style="margin:0 0 16px">Hola ${esc(nombre)},</p>
<p style="margin:0 0 18px;font-size:16px;line-height:1.5">Escribe este código en la pantalla "Recuperar acceso" junto con tu contraseña nueva.</p>
${codigoCaja(codigo)}
<p style="margin:0">Vence en ${VENCE_MIN} minutos. Si no fuiste tú, ignora este mensaje: tu contraseña no cambia.</p>${firma}`, 'Nadie de FERSUAZ te pedirá este código por teléfono ni por mensaje.', sitio);
  return { asunto, texto, html };
}

const QUE_HACER = {
  medico: ['Carga las fotos de tus recetas en "Cargar recetas".', 'Sigue tu aporte y sus fechas de pago en "Mi aporte".', 'Revisa tus datos y tu cuenta de banco en "Mi perfil".'],
  dependiente: ['Carga tus vouchers en "Cargar vouchers".', 'Sigue tu comisión del período.', 'Registra tu cuenta de banco para que te paguen.'],
  representante: ['Mira tu jornada y tu ruta del día.', 'Carga recetas y vouchers desde el celular.', 'Revisa tus metas y tu desempeño.'],
};
/** Bienvenida, una sola vez, al verificar el correo. */
export function correoBienvenida({ nombre, role, sitio }) {
  const pasos = QUE_HACER[role] ?? ['Entra a tu panel y revisa tus pendientes.', 'Las notificaciones llegan a la campana y a este correo.'];
  const url = `${sitio}/panel.html`;
  const asunto = 'Bienvenido a FERSUAZ.NET';
  const texto = `Hola ${nombre},\n\nTu correo quedó verificado. Bienvenido a FERSUAZ.NET, la plataforma del Laboratorio FERSUAZ.\n\n${pasos.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nA este correo te llegarán los avisos importantes de tu cuenta.\n\nEntrar: ${url}\n\nLaboratorio FERSUAZ\n\n${MARCA_EXTRA_TEXTO}`;
  const html = marco(`<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:#003463">Bienvenido a FERSUAZ.NET</h1>
<p style="margin:0 0 16px">Hola ${esc(nombre)},</p>
<p style="margin:0 0 14px;font-size:16px;line-height:1.5">Tu correo quedó verificado. Desde ahora te llegarán aquí los avisos importantes de tu cuenta.</p>
<ol style="margin:0 0 22px;padding-left:20px;font-size:15px;line-height:1.6">${pasos.map((p) => `<li style="margin-bottom:6px">${esc(p)}</li>`).join('')}</ol>
<p style="margin:0">${boton(url, 'Abrir FERSUAZ.NET')}</p>${firma}`, 'Nunca te pediremos tu contraseña ni tus códigos por correo.', sitio);
  return { asunto, texto, html };
}

export function createVerificacionCorreo({ store, data, correo, secreto, sitio, ahora = () => new Date(), log = console }) {
  const huella = (userId, codigo, proposito = 'verificar') => createHmac('sha256', String(secreto)).update(proposito === 'verificar' ? `${userId}:${codigo}` : `${proposito}:${userId}:${codigo}`).digest('hex');
  const de = (x, proposito) => (x.proposito ?? 'verificar') === proposito;
  // Botón "Verificar mi correo": el enlace lleva el id del código y una firma (no el código), y vale lo mismo que el código.
  const firmaEnlace = (tipo, id) => createHmac('sha256', String(secreto)).update(`enlace:${tipo}:${id}`).digest('base64url').slice(0, 32);
  const enlace = (tipo, id) => `${sitio}/verificar?f=${encodeURIComponent(id)}&t=${firmaEnlace(tipo, id)}${tipo === 'registro' ? '&r=1' : ''}`;
  let cache = null; // { activa, hasta }

  async function configuracion() {
    const t = ahora().getTime();
    if (cache && cache.hasta > t) return cache;
    const [c] = await data.list('configuracion', { clave: 'verificacion_correo' });
    cache = { activa: c?.valor?.activa === true, fila: c ?? null, hasta: t + 30e3 };
    return cache;
  }
  /** ¿Le falta confirmar su correo? Solo se le recuerda: nunca se le bloquea el panel (decisión de la gerencia, dic. 2026). */
  async function pendiente(u) {
    if (!u?.email || u.correoVerificadoEn || u.status !== 'activo' || !correo?.activo) return false;
    return (await configuracion()).activa;
  }
  /** Antes bloqueaba el panel hasta confirmar el correo. Ya no: todos trabajan y confirman cuando puedan. */
  async function requiere() { return false; }
  async function activar(actor, activa) {
    if (!['administrador', 'gerencia'].includes(actor.role)) throw new AuthError(403, 'Solo la administración y la gerencia cambian esto.');
    if (activa && !correo?.activo) throw new AuthError(409, 'Primero hay que guardar las claves de Amazon SES: sin correo no llegan los códigos.');
    const { fila } = await configuracion();
    const valor = { activa: Boolean(activa), desde: ahora().toISOString() };
    if (fila) await data.update('configuracion', fila.id, { valor, actualizadoPor: actor.id }); else await data.insert('configuracion', { clave: 'verificacion_correo', valor, actualizadoPor: actor.id });
    cache = null;
    await store.addAudit({ actorId: actor.id, action: activa ? 'verificacion_correo_activada' : 'verificacion_correo_desactivada', entity: 'configuracion', entityId: 'verificacion_correo' });
    return estado();
  }
  async function estado() {
    const usuarios = (await store.listUsers()).filter((u) => u.status === 'activo' && u.email);
    const c = await configuracion();
    return { activa: c.activa, correoActivo: Boolean(correo?.activo), conCorreo: usuarios.length, verificados: usuarios.filter((u) => u.correoVerificadoEn).length };
  }

  // Hora de envío = vencimiento menos 15 min (mismo reloj que la verificación, sin depender de la base).
  const momento = (x) => new Date(x.expira).getTime() - VENCE_MIN * 60e3;
  async function enviar(u) {
    if (!u.email) throw new AuthError(409, 'Tu cuenta no tiene correo. Pide a la administración que lo agregue.');
    if (u.correoVerificadoEn) return { yaVerificado: true };
    if (!correo?.activo) throw new AuthError(409, 'El envío de correos todavía no está activo. Intenta más tarde.');
    const t = ahora().getTime();
    const previos = (await data.list('codigosCorreo', { userId: u.id })).filter((x) => de(x, 'verificar') && t - momento(x) < 3600e3);
    const ultimo = previos.sort((a, b) => momento(b) - momento(a))[0];
    if (ultimo && t - momento(ultimo) < ESPERA_REENVIO_S * 1e3) {
      const s = Math.ceil((ESPERA_REENVIO_S * 1e3 - (t - momento(ultimo))) / 1e3);
      throw new AuthError(429, `Ya te enviamos un código. Puedes pedir otro en ${s} segundos.`);
    }
    if (previos.length >= MAX_POR_HORA) throw new AuthError(429, 'Pediste muchos códigos seguidos. Espera una hora e intenta de nuevo.');
    // Los códigos anteriores dejan de servir: solo vale el último.
    // Pedir otro código ya no anula el anterior: los 3 más recientes sirven mientras no venzan (codigos.js).
    const codigo = String(randomInt(0, 1e6)).padStart(6, '0');
    const nueva = await data.insert('codigosCorreo', { userId: u.id, correo: u.email, hash: huella(u.id, codigo), expira: new Date(t + VENCE_MIN * 60e3).toISOString(), intentos: 0, usadoEn: null });
    const m = correoCodigo({ nombre: String(u.fullName ?? '').split(' ')[0] || 'Hola', codigo, sitio, enlace: nueva?.id ? enlace('cuenta', nueva.id) : null });
    try { await correo.enviar({ para: u.email, ...m }); }
    catch (e) {
      // No se bloquea a nadie porque el correo falle: se anota, la persona entra y la gestión ve el motivo.
      log.error?.('Código de verificación no enviado:', e.message);
      const [fila] = (await data.list('codigosCorreo', { userId: u.id })).filter((x) => de(x, 'verificar') && !x.usadoEn).sort((a, b) => momento(b) - momento(a));
      if (fila) await data.update('codigosCorreo', fila.id, { usadoEn: 'fallo-envio' });
      await store.addAudit({ actorId: u.id, action: 'codigo_correo_no_enviado', entity: 'user', entityId: u.id, after: { correo: enmascarar(u.email), motivo: explicarSes(e.message, enmascarar(u.email)) } });
      return { noEnviado: true, motivo: explicarSes(e.message, u.email) };
    }
    await store.addAudit({ actorId: u.id, action: 'codigo_correo_enviado', entity: 'user', entityId: u.id, after: { correo: enmascarar(u.email) } });
    return { enviadoA: enmascarar(u.email), venceMin: VENCE_MIN };
  }

  async function verificar(u, codigoTexto) {
    if (u.correoVerificadoEn) return { verificado: true };
    const codigo = String(codigoTexto ?? '').replace(/\D/g, '');
    if (codigo.length !== 6) throw new AuthError(422, 'Escribe los 6 números del código.', { codigo: 'Escribe los 6 números del código.' });
    const t = ahora().toISOString();
    const vivos = (await data.list('codigosCorreo', { userId: u.id }))
      .filter((x) => de(x, 'verificar') && !x.usadoEn && x.correo === u.email && x.expira > t)
      .sort((a, b) => momento(b) - momento(a));
    const vivo = vivos[0];
    if (!vivo) throw new AuthError(410, 'El código venció o ya no es válido. Pide uno nuevo.');
    if ((vivo.intentos ?? 0) >= MAX_INTENTOS) throw new AuthError(429, 'Fallaste el código demasiadas veces. Pide uno nuevo.');
    const acierto = codigoQueCoincide(vivos, huella(u.id, codigo));
    if (!acierto) {
      const intentos = (vivo.intentos ?? 0) + 1;
      await data.update('codigosCorreo', vivo.id, { intentos });
      const quedan = MAX_INTENTOS - intentos;
      throw new AuthError(422, quedan > 0 ? `El código no es correcto. Te quedan ${quedan} intento(s).` : 'Fallaste el código demasiadas veces. Pide uno nuevo.', { codigo: 'Código incorrecto.' });
    }
    for (const x of vivos) await data.update('codigosCorreo', x.id, { usadoEn: t }); // ya confirmó: ninguno queda vivo
    return confirmado(u, t);
  }
  async function confirmado(u, t, via = 'codigo') {
    await store.updateUser(u.id, { correoVerificadoEn: t });
    await store.addAudit({ actorId: u.id, action: 'correo_verificado', entity: 'user', entityId: u.id, after: { correo: enmascarar(u.email), via } });
    // La bienvenida no detiene la verificación si falla.
    try { await correo.enviar({ para: u.email, ...correoBienvenida({ nombre: String(u.fullName ?? '').split(' ')[0] || 'Hola', role: u.role, sitio }) }); }
    catch (e) { log.error?.('Bienvenida no enviada:', e.message); }
    return { verificado: true };
  }

  // ------------------------------------------------ recuperar la contraseña con un código al correo
  const GENERICO = 'Si ese correo tiene una cuenta activa, te enviamos un código de 6 números. Revisa también el correo no deseado.';
  /** Siempre responde lo mismo (no revela si el correo tiene cuenta). */
  async function recuperarEnviar(emailTexto) {
    const email = String(emailTexto ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AuthError(422, 'Escribe el correo de tu cuenta.', { email: 'Escribe un correo válido.' });
    if (!correo?.activo) throw new AuthError(409, 'La recuperación por correo no está disponible ahora. Pide a la gerencia que restablezca tu acceso.');
    const u = await store.findUserByEmail(email);
    if (!u || u.status !== 'activo') { await store.addAudit({ actorId: null, action: 'recuperar_clave_sin_cuenta', entity: 'login', entityId: email.slice(0, 120) }); return { mensaje: GENERICO }; }
    const t = ahora().getTime();
    const previos = (await data.list('codigosCorreo', { userId: u.id })).filter((x) => de(x, 'clave') && t - momento(x) < 3600e3);
    const ultimo = previos.sort((a, b) => momento(b) - momento(a))[0];
    // Límites sin revelar nada: si pide muy seguido, se responde igual y no se envía otro.
    if ((ultimo && t - momento(ultimo) < ESPERA_REENVIO_S * 1e3) || previos.length >= MAX_POR_HORA) return { mensaje: GENERICO };
    // Pedir otro código ya no anula el anterior: los 3 más recientes sirven mientras no venzan (codigos.js).
    const codigo = String(randomInt(0, 1e6)).padStart(6, '0');
    await data.insert('codigosCorreo', { userId: u.id, correo: u.email, hash: huella(u.id, codigo, 'clave'), expira: new Date(t + VENCE_MIN * 60e3).toISOString(), intentos: 0, usadoEn: null, proposito: 'clave' });
    try { await correo.enviar({ para: u.email, ...correoRecuperar({ nombre: String(u.fullName ?? '').split(' ')[0] || 'Hola', codigo, sitio }) }); }
    catch (e) { log.error?.('Código de recuperación no enviado:', e.message); }
    await store.addAudit({ actorId: u.id, action: 'recuperar_clave_codigo', entity: 'user', entityId: u.id, after: { correo: enmascarar(u.email) } });
    return { mensaje: GENERICO };
  }
  async function recuperarConfirmar({ email: emailTexto, codigo: codigoTexto, nueva } = {}) {
    const email = String(emailTexto ?? '').trim().toLowerCase();
    const codigo = String(codigoTexto ?? '').replace(/\D/g, '');
    if (codigo.length !== 6) throw new AuthError(422, 'Escribe los 6 números del código.', { codigo: 'Escribe los 6 números del código.' });
    const err = errorClave(nueva);
    if (err) throw new AuthError(422, 'Revisa los campos marcados.', { nueva: err });
    const u = await store.findUserByEmail(email);
    const malo = () => new AuthError(410, 'El código no es válido o ya venció. Pide uno nuevo.');
    if (!u || u.status !== 'activo') throw malo();
    const t = ahora().toISOString();
    const vivos = (await data.list('codigosCorreo', { userId: u.id })).filter((x) => de(x, 'clave') && !x.usadoEn && x.correo === u.email && x.expira > t).sort((a, b) => momento(b) - momento(a));
    const vivo = vivos[0];
    if (!vivo) throw malo();
    if ((vivo.intentos ?? 0) >= MAX_INTENTOS) throw new AuthError(429, 'Fallaste el código demasiadas veces. Pide uno nuevo.');
    const acierto = codigoQueCoincide(vivos, huella(u.id, codigo, 'clave'));
    if (!acierto) {
      const intentos = (vivo.intentos ?? 0) + 1;
      await data.update('codigosCorreo', vivo.id, { intentos });
      const quedan = MAX_INTENTOS - intentos;
      throw new AuthError(422, quedan > 0 ? `El código no es correcto. Te quedan ${quedan} intento(s).` : 'Fallaste el código demasiadas veces. Pide uno nuevo.', { codigo: 'Código incorrecto.' });
    }
    for (const x of vivos) await data.update('codigosCorreo', x.id, { usadoEn: t });
    // Recibir el código prueba que el correo es suyo: también queda verificado.
    await store.updateUser(u.id, { passwordHash: await hashPassword(String(nueva)), debeCambiarClave: false, ...(u.correoVerificadoEn ? {} : { correoVerificadoEn: t }) });
    await store.addAudit({ actorId: u.id, action: 'clave_recuperada', entity: 'user', entityId: u.id });
    return { ok: true, usuario: u.email };
  }

  // ------------------------------------------------ código al correo durante el registro (antes de crear la cuenta)
  // Prueba que el correo existe y es de la persona. Si no le llega después de 2 envíos, puede seguir y confirmarlo luego.
  const ENVIOS_PARA_SEGUIR = 2;
  const huellaReg = (email, codigo) => createHmac('sha256', String(secreto)).update(`registro:${email}:${codigo}`).digest('hex');
  const delCorreo = async (email, horas = 2) => { const t = ahora().getTime(); return (await data.list('codigosRegistro', { correo: email })).filter((x) => t - momento(x) < horas * 3600e3).sort((a, b) => momento(b) - momento(a)); };
  /** Envía el código. Sin Amazon SES activo responde { sinCorreo: true } y el registro sigue como antes. */
  async function registroEnviar(email, nombre) {
    if (!correo?.activo) return { sinCorreo: true };
    const t = ahora().getTime();
    const previos = (await delCorreo(email, 1)).filter((x) => x.usadoEn !== 'fallo-envio');
    const ultimo = previos[0];
    if (ultimo && t - momento(ultimo) < ESPERA_REENVIO_S * 1e3) {
      const s = Math.ceil((ESPERA_REENVIO_S * 1e3 - (t - momento(ultimo))) / 1e3);
      throw new AuthError(429, `Ya te enviamos un código. Puedes pedir otro en ${s} segundos.`, { codigoCorreo: `Puedes pedir otro en ${s} segundos.` });
    }
    if (previos.length >= MAX_POR_HORA) throw new AuthError(429, 'Pediste muchos códigos seguidos. Espera una hora e intenta de nuevo.', { codigoCorreo: 'Pediste muchos códigos. Espera una hora.' });
    // Pedir otro código ya no anula el anterior: los 3 más recientes sirven mientras no venzan (codigos.js).
    const codigo = String(randomInt(0, 1e6)).padStart(6, '0');
    const fila = await data.insert('codigosRegistro', { correo: email, hash: huellaReg(email, codigo), expira: new Date(t + VENCE_MIN * 60e3).toISOString(), intentos: 0, usadoEn: null, verificadoEn: null });
    try { await correo.enviar({ para: email, ...correoCodigo({ nombre: String(nombre ?? '').trim().split(' ')[0] || 'Hola', codigo, sitio, registro: true, enlace: enlace('registro', fila.id) }) }); }
    catch (e) {
      log.error?.('Código de registro no enviado:', e.message);
      await data.update('codigosRegistro', fila.id, { usadoEn: 'fallo-envio' });
      await store.addAudit({ actorId: null, action: 'codigo_registro_no_enviado', entity: 'registro', entityId: enmascarar(email), after: { motivo: explicarSes(e.message, enmascarar(email)) } });
      // El envío falló (Amazon SES rechazó la dirección o no está disponible): puede seguir y confirmarlo luego.
      return { noEnviado: true, puedeSeguir: true, mensaje: 'No pudimos enviar el código a ese correo. Revisa que esté bien escrito o sigue y confírmalo después.' };
    }
    const envios = previos.length + 1;
    return { enviadoA: email, venceMin: VENCE_MIN, envios, puedeSeguir: envios >= ENVIOS_PARA_SEGUIR };
  }
  async function registroVerificar(email, codigoTexto) {
    const codigo = String(codigoTexto ?? '').replace(/\D/g, '');
    // Sin código: ¿ya lo confirmó con el botón del correo?
    if (!codigo && (await delCorreo(email)).some((x) => x.verificadoEn && x.via === 'enlace' && !x.cuentaId)) return { verificado: true };
    if (codigo.length !== 6) throw new AuthError(422, 'Escribe los 6 números del código.', { codigoCorreo: 'Escribe los 6 números del código.' });
    const t = ahora().toISOString();
    const vivos = (await delCorreo(email)).filter((x) => !x.usadoEn && x.expira > t);
    const vivo = vivos[0];
    if (!vivo) throw new AuthError(410, 'El código venció o ya no es válido. Pide uno nuevo.', { codigoCorreo: 'El código venció. Pide uno nuevo.' });
    if ((vivo.intentos ?? 0) >= MAX_INTENTOS) throw new AuthError(429, 'Fallaste el código demasiadas veces. Pide uno nuevo.', { codigoCorreo: 'Pide un código nuevo.' });
    const acierto = codigoQueCoincide(vivos, huellaReg(email, codigo));
    if (!acierto) {
      const intentos = (vivo.intentos ?? 0) + 1;
      await data.update('codigosRegistro', vivo.id, { intentos });
      const quedan = MAX_INTENTOS - intentos;
      const m = quedan > 0 ? `El código no es correcto. Te quedan ${quedan} intento(s).` : 'Fallaste el código demasiadas veces. Pide uno nuevo.';
      throw new AuthError(422, m, { codigoCorreo: m });
    }
    await data.update('codigosRegistro', acierto.id, { usadoEn: t, verificadoEn: t });
    for (const x of vivos) if (x.id !== acierto.id) await data.update('codigosRegistro', x.id, { usadoEn: t });
    return { verificado: true };
  }
  /**
   * Antes de crear la cuenta: ¿confirmó su correo? Devuelve { verificadoEn, fila } o { verificadoEn: null } si sigue sin código
   * (permitido solo tras 2 envíos o si el envío falló). Sin Amazon SES activo no se exige nada.
   */
  async function registroPrueba(email, { sinCodigo = false } = {}) {
    if (!correo?.activo) return { verificadoEn: null };
    const filas = await delCorreo(email);
    const ok = filas.find((x) => x.verificadoEn && !x.cuentaId);
    if (ok) return { verificadoEn: ok.verificadoEn, fila: ok };
    const enviados = filas.filter((x) => x.usadoEn !== 'fallo-envio').length;
    if (sinCodigo && (enviados >= ENVIOS_PARA_SEGUIR || filas.some((x) => x.usadoEn === 'fallo-envio'))) return { verificadoEn: null };
    throw new AuthError(422, 'Confirma tu correo con el código que te enviamos.', { codigoCorreo: enviados ? 'Escribe el código que te enviamos.' : 'Te enviamos un código: escríbelo para seguir.' });
  }
  async function registroUsado(prueba, cuentaId) { if (prueba?.fila) await data.update('codigosRegistro', prueba.fila.id, { cuentaId }); }

  /** Botón del correo. Público: el enlace es la prueba. Responde lo mismo si no sirve, sin decir por qué. */
  async function verificarEnlace({ f, t: firma, r } = {}) {
    const id = String(f ?? '').slice(0, 64); const tipo = r === '1' || r === 1 || r === true ? 'registro' : 'cuenta';
    const malo = () => new AuthError(410, 'El enlace venció o ya se usó. Pide un código nuevo desde FERSUAZ.NET.');
    const esperada = Buffer.from(firmaEnlace(tipo, id)); const dada = Buffer.from(String(firma ?? ''));
    if (!id || esperada.length !== dada.length || !timingSafeEqual(esperada, dada)) throw malo();
    const ya = ahora().toISOString();
    if (tipo === 'registro') {
      const x = await data.get('codigosRegistro', id);
      if (!x) throw malo();
      if (x.verificadoEn) return { verificado: true, registro: true };
      if (x.usadoEn || x.expira <= ya) throw malo();
      await data.update('codigosRegistro', id, { usadoEn: ya, verificadoEn: ya, via: 'enlace' });
      return { verificado: true, registro: true };
    }
    const x = await data.get('codigosCorreo', id);
    if (!x || !de(x, 'verificar')) throw malo();
    const u = await store.findUserById(x.userId);
    if (!u || u.status !== 'activo' || x.correo !== u.email) throw malo();
    if (u.correoVerificadoEn) return { verificado: true };
    if (x.usadoEn || x.expira <= ya) throw malo();
    await data.update('codigosCorreo', id, { usadoEn: ya });
    return confirmado(u, ya, 'enlace');
  }

  return { verificarEnlace, requiere, pendiente, enviar, verificar, activar, estado, recuperarEnviar, recuperarConfirmar, registroEnviar, registroVerificar, registroPrueba, registroUsado };
}
