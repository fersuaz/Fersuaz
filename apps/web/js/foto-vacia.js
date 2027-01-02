// Fotos vacías (02/01/2027): una foto toda negra o de un solo color no puede ser una receta ni un voucher.
// Se mide la foto reducida a 96×96 en gris: cuántos cambios bruscos de tono hay entre píxeles vecinos
// (letras, líneas, bordes del papel). Una receta real tiene miles; una foto negra, una pared o una tela lisa, casi ninguno.
// El ruido de la cámara en la oscuridad no cuenta: los cambios tienen que ser de más de 12 tonos.

export const LADO = 96;
const SALTO = 12; // diferencia de tono (0 a 255) que cuenta como borde
export const MIN_BORDES = 0.008; // fracción mínima de pares de píxeles vecinos con borde
const MIN_DESV = 2; // variación de tono mínima

/** rgba: datos de un canvas (Uint8ClampedArray o Array) de w×h. Devuelve { media, desv, bordes } (bordes entre 0 y 1). */
export function medirGris(rgba, w, h) {
  const n = w * h;
  if (!n || rgba.length < n * 4) return null;
  const g = new Float64Array(n);
  let suma = 0;
  for (let i = 0; i < n; i++) { const v = rgba[i * 4] * 0.299 + rgba[i * 4 + 1] * 0.587 + rgba[i * 4 + 2] * 0.114; g[i] = v; suma += v; }
  const media = suma / n;
  let var2 = 0; for (let i = 0; i < n; i++) var2 += (g[i] - media) ** 2;
  let saltos = 0; let pares = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x + 1 < w) { pares++; if (Math.abs(g[i + 1] - g[i]) > SALTO) saltos++; }
    if (y + 1 < h) { pares++; if (Math.abs(g[i + w] - g[i]) > SALTO) saltos++; }
  }
  return { media, desv: Math.sqrt(var2 / n), bordes: pares ? saltos / pares : 0 };
}

/** true si la foto no tiene contenido: toda de un color (negra, blanca, una pared, la mano tapando la cámara). */
export const esFotoVacia = (m) => Boolean(m) && (m.bordes < MIN_BORDES || m.desv < MIN_DESV);

/** Mensaje para la persona, según cómo salió la foto. */
export function textoFotoVacia(m, que = 'receta') {
  const doc = que === 'voucher' ? 'el voucher' : 'la receta';
  if (m && m.media < 40) return `La foto salió en negro. Tómala otra vez con buena luz, que se vea ${doc} ${que === 'voucher' ? 'completo' : 'completa'}.`;
  if (m && m.media > 225) return `La foto salió en blanco. Tómala otra vez sin tanta luz directa, que se lea ${doc}.`;
  return `La foto es de un solo color y no se ve ${doc}. Tómala otra vez enfocando ${doc}.`;
}
