// Verificación en 2 pasos (20/12/2026): opcional, cada persona la activa en «Mi cuenta». Después de la contraseña
// se envía un código de 6 números a su correo confirmado. Face ID no la necesita: ya son 2 factores.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { AuthError } from './auth.js';
import { verifyPassword } from './security.js';
import { marco, MARCA_EXTRA_TEXTO } from './correo-marco.js';
import { codigoQueCoincide } from './codigos.js';

export const VENCE_MIN = 15; // al menos 10 minutos (pedido el 28/12/2026): igual que el código de verificación
export const MAX_INTENTOS = 5;
const ESPERA_REENVIO_S = 45;

const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const enmascarar = (e) => { const [a, d] = String(e ?? '').split('@'); return d ? `${a.slice(0, 2)}${'•'.repeat(Math.max(1, a.length - 2))}@${d}` : ''; };

export function correoCodigoEntrada({ nombre, codigo, sitio = 'https://fersuaz.net' }) {
  const asunto = `${codigo} es tu código para entrar a FERSUAZ.NET`;
  const texto = `Hola ${nombre},\n\nTu código para entrar a FERSUAZ.NET es: ${codigo}\n\nVence en ${VENCE_MIN} minutos.\n\nSi no fuiste tú, alguien tiene tu contraseña: cámbiala en Mi cuenta. Nadie de FERSUAZ te pedirá este código.\n\nLaboratorio FERSUAZ\n\n${MARCA_EXTRA_TEXTO}`;
  const html = marco({ sitio, pie: 'Nadie de FERSUAZ te pedirá este código por teléfono ni por mensaje.', cuerpo: `<h1 style="margin:0 0 18px;font-size:26px;line-height:1.25;color:#003463">Tu código para entrar a FERSUAZ.NET</h1>
<p style="margin:0 0 16px">Hola ${esc(nombre)},</p>
<div style="margin:0 0 20px;padding:16px;background:#E9F0F6;border-radius:12px;text-align:center;font-family:Consolas,Menlo,monospace;font-size:34px;font-weight:bold;letter-spacing:10px;color:#003463">${esc(codigo)}</div>
<p style="margin:0">Vence en ${VENCE_MIN} minutos. Si no fuiste tú, alguien tiene tu contraseña: cámbiala en Mi cuenta.</p>
<p style="margin:18px 0 0">Laboratorio FERSUAZ</p>` });
  return { asunto, texto, html };
}

export function createDosFactores({ store, data, correo, secreto, ahora = () => new Date(), log = console }) {
  const huella = (userId, codigo) => createHmac('sha256', String(secreto)).update(`entrar:${userId}:${codigo}`).digest('hex');
  const huellaDesafio = (d) => createHmac('sha256', String(secreto)).update(`desafio2p:${d}`).digest('hex');
  const momento = (x) => new Date(x.expira).getTime() - VENCE_MIN * 60e3;

  /** ¿Esta persona tiene que poner el código al entrar? Solo si lo activó, tiene correo confirmado y el correo funciona. */
  const pide = (u) => Boolean(u?.dosFactores && u.email && u.correoVerificadoEn && correo?.activo);

  async function enviarCodigo(u) {
    const t = ahora().getTime();
    const previos = (await data.list('codigosCorreo', { userId: u.id })).filter((x) => x.proposito === 'entrar' && t - momento(x) < 3600e3);
    const ultimo = previos.sort((a, b) => momento(b) - momento(a))[0];
    if (ultimo && t - momento(ultimo) < ESPERA_REENVIO_S * 1e3) throw new AuthError(429, `Ya te enviamos un código. Puedes pedir otro en ${Math.ceil((ESPERA_REENVIO_S * 1e3 - (t - momento(ultimo))) / 1e3)} segundos.`);
    if (previos.length >= 8) throw new AuthError(429, 'Pediste muchos códigos seguidos. Espera una hora e intenta de nuevo.');
    // Pedir otro código ya no anula el anterior: los 3 más recientes sirven mientras no venzan (codigos.js).
    const codigo = String(randomInt(0, 1e6)).padStart(6, '0');
    await data.insert('codigosCorreo', { userId: u.id, correo: u.email, hash: huella(u.id, codigo), expira: new Date(t + VENCE_MIN * 60e3).toISOString(), intentos: 0, usadoEn: null, proposito: 'entrar' });
    try { await correo.enviar({ para: u.email, ...correoCodigoEntrada({ nombre: String(u.fullName ?? '').split(' ')[0] || 'Hola', codigo }) }); }
    catch (e) { log.error?.('Código de entrada no enviado:', e.message); throw new AuthError(503, 'No pudimos enviar el código a tu correo. Intenta de nuevo en un momento.'); }
  }

  return {
    pide,
    /** Después de la contraseña: envía el código y devuelve el desafío (vale 10 min) para el segundo paso. */
    async iniciar(u) {
      await enviarCodigo(u);
      const d = randomBytes(24).toString('base64url');
      await data.insert('desafiosAcceso', { hash: huellaDesafio(d), tipo: 'codigo', userId: u.id, expira: new Date(ahora().getTime() + VENCE_MIN * 60e3).toISOString(), usadoEn: null });
      await store.addAudit({ actorId: u.id, action: 'ingreso_codigo_enviado', entity: 'user', entityId: u.id });
      return { dosFactores: true, desafio: d, enviadoA: enmascarar(u.email), venceMin: VENCE_MIN };
    },
    async desafioDe(d) {
      const [f] = await data.list('desafiosAcceso', { hash: huellaDesafio(String(d ?? '')) });
      if (!f || f.tipo !== 'codigo' || f.usadoEn || new Date(f.expira) < ahora()) throw new AuthError(401, 'El tiempo para poner el código venció. Vuelve a escribir tu contraseña.');
      return f;
    },
    async reenviar(d) { const f = await this.desafioDe(d); const u = await store.findUserById(f.userId); if (!u || u.status !== 'activo') throw new AuthError(401, 'Vuelve a escribir tu contraseña.'); await enviarCodigo(u); await data.update('desafiosAcceso', f.id, { expira: new Date(ahora().getTime() + VENCE_MIN * 60e3).toISOString() }); /* el código nuevo tiene sus 15 minutos completos */ return { enviadoA: enmascarar(u.email), venceMin: VENCE_MIN }; },
    /** Segundo paso: el código. Devuelve la persona si es correcto. */
    async confirmar(d, codigoTexto) {
      const f = await this.desafioDe(d);
      const codigo = String(codigoTexto ?? '').replace(/\D/g, '');
      if (codigo.length !== 6) throw new AuthError(422, 'Escribe los 6 números del código.', { codigo: 'Escribe los 6 números.' });
      const u = await store.findUserById(f.userId);
      if (!u || u.status !== 'activo') throw new AuthError(403, 'Tu cuenta no está activa. Contacta al administrador.');
      const t = ahora().toISOString();
      const vivos = (await data.list('codigosCorreo', { userId: u.id })).filter((x) => x.proposito === 'entrar' && !x.usadoEn && x.expira > t).sort((a, b) => momento(b) - momento(a));
      const vivo = vivos[0];
      if (!vivo) throw new AuthError(410, 'El código venció. Pide uno nuevo.');
      if ((vivo.intentos ?? 0) >= MAX_INTENTOS) throw new AuthError(429, 'Fallaste el código demasiadas veces. Vuelve a escribir tu contraseña.');
      if (!codigoQueCoincide(vivos, huella(u.id, codigo))) {
        const intentos = (vivo.intentos ?? 0) + 1;
        await data.update('codigosCorreo', vivo.id, { intentos });
        if (intentos >= MAX_INTENTOS) await data.update('desafiosAcceso', f.id, { usadoEn: t });
        await store.addAudit({ actorId: u.id, action: 'ingreso_fallido', entity: 'user', entityId: u.id, after: { motivo: 'codigo' } });
        const quedan = MAX_INTENTOS - intentos;
        throw new AuthError(422, quedan > 0 ? `El código no es correcto. Te quedan ${quedan} intento(s).` : 'Fallaste el código demasiadas veces. Vuelve a escribir tu contraseña.', { codigo: 'Código incorrecto.' });
      }
      for (const x of vivos) await data.update('codigosCorreo', x.id, { usadoEn: t });
      await data.update('desafiosAcceso', f.id, { usadoEn: t });
      await store.addAudit({ actorId: u.id, action: 'ingreso', entity: 'user', entityId: u.id, after: { metodo: 'clave_y_codigo' } });
      return u;
    },
    /** Activar o quitar desde «Mi cuenta». Activar pide correo confirmado; quitar pide la contraseña. */
    async cambiar(u, { activo, clave } = {}) {
      const cur = await store.findUserById(u.id);
      if (activo) {
        if (!cur.email || !cur.correoVerificadoEn) throw new AuthError(409, 'Primero confirma tu correo en Mi cuenta: ahí te llegará el código.');
        if (!correo?.activo) throw new AuthError(409, 'El envío de correos no está activo todavía. Intenta más tarde.');
      } else if (!(await verifyPassword(String(clave ?? ''), cur.passwordHash))) throw new AuthError(422, 'La contraseña no es correcta.', { clave: 'Contraseña incorrecta.' });
      await store.updateUser(u.id, { dosFactores: Boolean(activo) });
      await store.addAudit({ actorId: u.id, action: activo ? 'dos_factores_activado' : 'dos_factores_desactivado', entity: 'user', entityId: u.id });
      return { dosFactores: Boolean(activo) };
    },
  };
}
