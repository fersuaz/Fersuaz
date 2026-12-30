// Revisión de la forma de un correo y de los errores típicos al escribirlo (gmial.com, hotmail.con).
// ESTE ARCHIVO ES IDÉNTICO en apps/api/src/correo-forma.js y apps/web/js/correo-forma.js:
// la API valida con las mismas reglas que ve el usuario. Una prueba revisa que sigan iguales.

// Dominios reales que se aceptan tal cual, aunque se parezcan a otro (mail.com, me.com…).
const CONOCIDOS = new Set(['gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.es', 'outlook.com', 'outlook.es', 'live.com', 'live.com.mx', 'msn.com',
  'yahoo.com', 'yahoo.es', 'yahoo.com.do', 'ymail.com', 'rocketmail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'mail.com', 'gmx.com', 'gmx.es',
  'proton.me', 'protonmail.com', 'zoho.com', 'fersuaz.net', 'fersuaz.com', 'claro.net.do', 'claro.com.do', 'codetel.net.do', 'tricom.net', 'hotmail.co.uk']);
// Dominios a los que se corrige un parecido.
const PRINCIPALES = ['gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'live.com', 'fersuaz.net', 'claro.net.do'];
// Terminaciones que no existen y casi siempre querían decir .com
const TLD_MAL = /\.(con|cmo|ocm|cim|cpm|xom|vom|comm|coom|c0m|comn|cpom|cok|vcom|clm)(?=$|\.)/;

const FORMA = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const FORMA_MAL = /\.\.|^\.|\.@|@\.|@-|-\.|\.-/;

export function distanciaTexto(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}

/** Arreglos seguros al salir del campo: espacios, mayúsculas, comas por puntos, @ doble, punto final, "mailto:". */
export function limpiarCorreo(valor) {
  let s = String(valor ?? '').normalize('NFC').trim().toLowerCase().replace(/^mailto:/, '').replace(/\s+/g, '').replace(/@+/g, '@');
  const at = s.lastIndexOf('@');
  if (at > 0) s = s.slice(0, at + 1) + s.slice(at + 1).replace(/,/g, '.').replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '');
  return s.replace(/\.+$/, '');
}

/** Forma válida: usuario@dominio.ext, sin espacios, acentos, puntos dobles ni puntos en los extremos. */
export function formaCorreo(valor) {
  const s = String(valor ?? '').trim().toLowerCase();
  return s.length <= 254 && FORMA.test(s) && !FORMA_MAL.test(s);
}

/** Si el dominio parece mal escrito, devuelve el correo corregido; si no, null. */
export function sugerirCorreo(valor) {
  const s = String(valor ?? '').trim().toLowerCase(); const at = s.lastIndexOf('@');
  if (at < 1) return null;
  const usuario = s.slice(0, at); const original = s.slice(at + 1);
  if (CONOCIDOS.has(original)) return null;
  // Sin punto: gmailcom → gmail.com
  const sinPunto = PRINCIPALES.find((x) => x.replace(/\./g, '') === original.replace(/\./g, ''));
  if (sinPunto) return `${usuario}@${sinPunto}`;
  let dom = original.replace(TLD_MAL, '.com');
  if (CONOCIDOS.has(dom)) return dom === original ? null : `${usuario}@${dom}`;
  // gmail y icloud solo usan .com: gmail.co, gmail.net, gmail.om → gmail.com
  const base = dom.split('.')[0];
  if (['gmail', 'icloud', 'hotmail', 'outlook'].includes(base) && !CONOCIDOS.has(dom)) return `${usuario}@${base}.com`;
  let mejor = null, d = 99;
  for (const x of PRINCIPALES) { const k = distanciaTexto(dom, x); if (k < d) { d = k; mejor = x; } }
  if (mejor && d >= 1 && d <= (mejor.length >= 9 ? 2 : 1)) return `${usuario}@${mejor}`;
  return dom !== original ? `${usuario}@${dom}` : null; // empresa.con → empresa.com
}

/** Mensaje de error del correo, o null si está bien. Vacío cuenta como bien: el campo obligatorio se revisa aparte. */
export function errorCorreo(valor) {
  const s = String(valor ?? '').trim().toLowerCase();
  if (!s) return null;
  const sug = sugerirCorreo(s);
  if (!formaCorreo(s)) return sug ? `Revisa el correo: ¿quisiste decir ${sug}?` : 'Revisa el correo: debe ser como nombre@gmail.com, sin espacios ni acentos.';
  return sug ? `Revisa el correo: ¿quisiste decir ${sug}?` : null;
}
