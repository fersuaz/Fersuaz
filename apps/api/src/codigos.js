// Códigos de 6 números por correo (28/12/2026): si la persona pidió otro, el anterior SIGUE sirviendo mientras no venza.
// Los correos a veces llegan tarde o en otro orden, y la gente escribe el primero que ve. Se aceptan los 3 más recientes
// sin usar y sin vencer; los intentos fallidos se cuentan en el más reciente (el límite de intentos no cambia).
import { timingSafeEqual } from 'node:crypto';

export const CODIGOS_VIGENTES = 3;

/** vivos: códigos sin usar y sin vencer, del más nuevo al más viejo. Devuelve el que coincide con la huella, o null. */
export function codigoQueCoincide(vivos, huellaHex) {
  const b = Buffer.from(String(huellaHex), 'hex');
  for (const x of vivos.slice(0, CODIGOS_VIGENTES)) {
    const a = Buffer.from(String(x.hash ?? ''), 'hex');
    if (a.length === b.length && timingSafeEqual(a, b)) return x;
  }
  return null;
}
