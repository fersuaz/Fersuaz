// Revisión del correo antes de crear o cambiar una cuenta.
// Ningún servidor puede confirmar que un buzón existe sin enviarle un correo (Gmail y Hotmail no lo dicen).
// Lo que sí se revisa: que el dominio exista y reciba correo (registro MX), que no sea un correo
// desechable y que no sea un error típico al escribir (gmial.com, hotmail.con).
import { promises as dnsPromises } from 'node:dns';

const DOMINIOS = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'live.com', 'msn.com', 'fersuaz.net', 'claro.net.do'];
const DESECHABLES = new Set(['mailinator.com', 'yopmail.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'trashmail.com', 'sharklasers.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'throwawaymail.com']);

export function distanciaTexto(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}

export const dominioDe = (email) => { const s = String(email ?? '').trim().toLowerCase(); const at = s.lastIndexOf('@'); return at > 0 ? s.slice(at + 1) : ''; };

/** Si el dominio parece un error típico (gmial.con), devuelve el correo corregido; si no, null. */
export function sugerirCorreo(email) {
  const s = String(email ?? '').trim().toLowerCase(); const at = s.lastIndexOf('@');
  if (at < 1) return null;
  const original = s.slice(at + 1);
  const dom = original.replace(/\.(con|cm|co|om|comm|cpm|xom|vom)$/, '.com');
  if (DOMINIOS.includes(dom)) return dom === original ? null : `${s.slice(0, at)}@${dom}`;
  let mejor = null, d = 3;
  for (const x of DOMINIOS) { const k = distanciaTexto(dom, x); if (k < d) { d = k; mejor = x; } }
  return mejor && d <= 2 ? `${s.slice(0, at)}@${mejor}` : null;
}

/** Revisor sin red (pruebas y desarrollo): nunca bloquea por el dominio. */
export class SinRevisionDominio { async estado() { return 'desconocido'; } }

/**
 * Revisor real: busca los registros MX del dominio, con límite de tiempo y memoria de 6 horas.
 * Devuelve 'existe', 'no_existe' o 'desconocido' (si el DNS no responde, no se bloquea a nadie).
 */
export function crearRevisorDominios({ resolver = dnsPromises, espera = 4000, ahora = () => Date.now(), duracion = 6 * 3600_000 } = {}) {
  const memoria = new Map();
  const conLimite = (p) => {
    let reloj;
    const tope = new Promise((_, no) => { reloj = setTimeout(() => no(Object.assign(new Error('tiempo'), { code: 'ETIMEOUT' })), espera); });
    return Promise.race([p, tope]).finally(() => clearTimeout(reloj));
  };
  async function consultar(dom) {
    try {
      const mx = await conLimite(resolver.resolveMx(dom));
      // MX nulo (RFC 7505): el dominio declara que no recibe correo.
      const utiles = (mx ?? []).filter((r) => r?.exchange && r.exchange !== '.');
      if (utiles.length) return 'existe';
      if ((mx ?? []).length) return 'no_existe';
    } catch (e) {
      if (!['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes(e?.code)) return 'desconocido';
    }
    // Sin MX: el correo puede entregarse al registro A del dominio (poco común, pero válido).
    try { const a = await conLimite(resolver.resolve4(dom)); return a?.length ? 'existe' : 'no_existe'; } catch (e) {
      return ['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes(e?.code) ? 'no_existe' : 'desconocido';
    }
  }
  return {
    async estado(dom) {
      const d = String(dom ?? '').toLowerCase();
      if (!d) return 'no_existe';
      const m = memoria.get(d);
      if (m && m.hasta > ahora()) return m.estado;
      const estado = await consultar(d);
      if (estado !== 'desconocido') {
        if (memoria.size > 5000) memoria.delete(memoria.keys().next().value);
        memoria.set(d, { estado, hasta: ahora() + duracion });
      }
      return estado;
    },
  };
}

/**
 * Revisa un correo ya validado en su forma. `confirmado`: la persona dijo que su correo está bien
 * escrito aunque se parezca a otro dominio. Devuelve null si está bien, o el mensaje de error.
 */
export async function revisarCorreo(email, revisor, { confirmado = false } = {}) {
  const dom = dominioDe(email);
  if (DESECHABLES.has(dom)) return { motivo: 'desechable', mensaje: 'Usa tu correo personal o de trabajo. Los correos temporales no reciben nuestros avisos.' };
  const sugerencia = sugerirCorreo(email);
  if (sugerencia && !confirmado) return { motivo: 'parecido', sugerencia, mensaje: `¿Quisiste decir ${sugerencia}? Si tu correo está bien escrito, confírmalo.` };
  const estado = await (revisor ?? new SinRevisionDominio()).estado(dom);
  if (estado === 'no_existe') return { motivo: 'dominio', mensaje: `El dominio «${dom}» no existe o no recibe correos. Revisa lo que escribiste después de la @.` };
  return null;
}
