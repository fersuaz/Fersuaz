import { test } from 'node:test';
import assert from 'node:assert/strict';
import { medirGris, esFotoVacia, textoFotoVacia, LADO } from '../../web/js/foto-vacia.js';

const W = LADO; const H = LADO;
const lienzo = (f) => { const d = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [r, g, b] = f(x, y); const i = (y * W + x) * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; } return d; };
let semilla = 7; const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647; };

test('foto toda negra: vacía y dice que salió en negro', () => {
  const m = medirGris(lienzo(() => [0, 0, 0]), W, H);
  assert.equal(esFotoVacia(m), true);
  assert.match(textoFotoVacia(m, 'receta'), /negro.*la receta completa\./);
});

test('negro con ruido de cámara en la oscuridad: vacía', () => {
  const m = medirGris(lienzo(() => { const v = 6 + Math.round(azar() * 8); return [v, v, v]; }), W, H);
  assert.equal(esFotoVacia(m), true);
});

test('un solo color (azul, gris, pared clara con ruido): vacía', () => {
  for (const c of [[20, 60, 160], [120, 130, 140]]) assert.equal(esFotoVacia(medirGris(lienzo(() => c), W, H)), true);
  const pared = medirGris(lienzo(() => { const v = 178 + Math.round(azar() * 6); return [v, v - 4, v - 8]; }), W, H);
  assert.equal(esFotoVacia(pared), true);
  assert.match(textoFotoVacia(medirGris(lienzo(() => [20, 60, 160]), W, H), 'voucher'), /un solo color.*el voucher/);
});

test('degradado suave sin contenido: vacía', () => {
  assert.equal(esFotoVacia(medirGris(lienzo((x) => { const v = 40 + Math.round(x * 1.6); return [v, v, v]; }), W, H)), true);
});

test('blanco puro: vacía y dice que salió en blanco', () => {
  const m = medirGris(lienzo(() => [250, 250, 250]), W, H);
  assert.equal(esFotoVacia(m), true);
  assert.match(textoFotoVacia(m), /blanco/);
});

test('papel con renglones de texto: no está vacía', () => {
  // Hoja blanca con líneas de "letras" oscuras cada 8 píxeles.
  const m = medirGris(lienzo((x, y) => (y % 8 < 2 && x > 8 && x < 88 && (x % 5) < 3 ? [30, 30, 40] : [235, 235, 230])), W, H);
  assert.equal(esFotoVacia(m), false);
  assert.ok(m.bordes > 0.05);
});

test('papel sobre una mesa (solo el borde del papel): no está vacía', () => {
  const m = medirGris(lienzo((x, y) => (x > 20 && x < 76 && y > 10 && y < 86 ? [240, 240, 235] : [90, 60, 40])), W, H);
  assert.equal(esFotoVacia(m), false);
});

test('datos incompletos: no se decide', () => {
  assert.equal(medirGris(new Uint8ClampedArray(10), W, H), null);
  assert.equal(esFotoVacia(null), false);
});

