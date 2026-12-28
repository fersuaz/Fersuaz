// El texto compartido de un .xls nunca deja al servidor en un ciclo sin fin (28/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerSst } from '../src/xls-libro.js';

const cab = (total) => { const b = Buffer.alloc(8); b.writeUInt32LE(total, 0); b.writeUInt32LE(total, 4); return b; };

test('un trozo que termina a medio carácter pasa al siguiente', { timeout: 2000 }, () => {
  // "Ab" en UTF-16: el primer trozo trae "A" y un byte suelto; el segundo trae el byte de opciones y "b".
  const t1 = Buffer.concat([cab(1), Buffer.from([2, 0, 1]), Buffer.from('A', 'utf16le'), Buffer.from([0])]);
  const t2 = Buffer.concat([Buffer.from([1]), Buffer.from('b', 'utf16le')]);
  const out = [];
  leerSst([t1, t2], out);
  assert.deepEqual(out, ['Ab']);
});

test('un texto incompleto da un error claro', { timeout: 2000 }, () => {
  const t1 = Buffer.concat([cab(1), Buffer.from([5, 0, 0]), Buffer.from('Ab', 'latin1')]);
  assert.throws(() => leerSst([t1], []), /incompleto o dañado/);
});

test('textos normales de 1 y 2 bytes, partidos entre trozos', { timeout: 2000 }, () => {
  const t1 = Buffer.concat([cab(2), Buffer.from([4, 0, 0]), Buffer.from('Ejem', 'latin1'), Buffer.from([3, 0, 0]), Buffer.from('Ñ', 'latin1')]);
  const t2 = Buffer.concat([Buffer.from([1]), Buffer.from('ño', 'utf16le')]);
  const out = [];
  leerSst([t1, t2], out);
  assert.deepEqual(out, ['Ejem', 'Ñño']);
});
