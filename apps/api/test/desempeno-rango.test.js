import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ventaEnRango } from '../src/desempeno-calculo.js';

const corte = (dia, neta) => ({ dia, porTerritorio: new Map([['t1', { territorioId: 't1', ventaBruta: neta, generico: 0, populares: 0, suministro: 0, notaCredito: 0, netaEtica: neta, netaVendedor: neta }]]) });
const cortes = [corte('2026-11-05', 100), corte('2026-11-11', 300), corte('2026-11-20', 700), corte('2026-11-30', 1000)];

test('rango desde el día 1: acumulado al último corte hasta ese día', () => {
  const r = ventaEnRango(cortes, 1, 11);
  assert.equal(r.porTerritorio.get('t1').netaEtica, 300);
  assert.deepEqual([r.desdeReal, r.hastaReal, r.exacto], [1, 11, true]);
});

test('rango a mitad de mes: resta el acumulado de antes del primer día', () => {
  const r = ventaEnRango(cortes, 12, 20);
  assert.equal(r.porTerritorio.get('t1').netaEtica, 400);
  assert.deepEqual([r.desdeReal, r.hastaReal, r.exacto], [12, 20, true]);
});

test('sin carga en los días exactos: usa las más cercanas y lo avisa', () => {
  const r = ventaEnRango(cortes, 8, 15);
  assert.equal(r.porTerritorio.get('t1').netaEtica, 200); // 11 − 5 (cubre del 6 al 11)
  assert.deepEqual([r.desdeReal, r.hastaReal, r.exacto], [6, 11, false]);
});

test('sin cargas hasta ese día: null', () => {
  assert.equal(ventaEnRango(cortes, 1, 3), null);
});
