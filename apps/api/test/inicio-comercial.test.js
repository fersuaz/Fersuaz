import { test } from 'node:test';
import assert from 'node:assert/strict';
import { totalesComerciales, cambio, resumenComercial, estadoAvance } from '../src/inicio-comercial.js';

// Líneas de ejemplo (ficticias), con la forma de kpis.js#lineasDe.
const L = (tipo, docId, provincia, medicamentoId, cajas, monto, medicoId = 'd1') => ({ tipo, docId, provincia, medicamentoId, medicamento: `Med ${medicamentoId}`, cajas, monto, medicoId });

test('panel: totales del mes por receta y voucher, sin contar dos veces el mismo documento', () => {
  const t = totalesComerciales([L('receta', 'r1', 'Santiago', 'a', 2, 1200), L('receta', 'r1', 'Santiago', 'b', 1, 300), L('receta', 'r2', 'La Vega', 'a', 3, 1800, 'd2'), L('voucher', 'v1', 'Santiago', 'a', 4, 2500.5)]);
  assert.deepEqual(t, { recetas: 2, cajasRecetadas: 6, volumenRecetado: 3300, medicos: 2, vouchers: 1, cajasVendidas: 4, ventas: 2500.5 });
  assert.deepEqual(totalesComerciales([]), { recetas: 0, cajasRecetadas: 0, volumenRecetado: 0, medicos: 0, vouchers: 0, cajasVendidas: 0, ventas: 0 });
});

test('panel: cambio contra el mes anterior y estado en palabras', () => {
  assert.equal(cambio(150, 100), 50);
  assert.equal(cambio(50, 100), -50);
  assert.equal(cambio(10, 0), null, 'sin mes anterior no se compara');
  assert.deepEqual([estadoAvance(80), estadoAvance(79), estadoAvance(50), estadoAvance(49), estadoAvance(null)], ['bien', 'atencion', 'atencion', 'empujar', 'sin_meta']);
});

test('panel: resumen por provincia y medicamentos con más cajas', () => {
  const r = resumenComercial(
    [L('receta', 'r1', 'Santiago', 'a', 2, 1200), L('receta', 'r2', 'La Vega', 'b', 5, 500), L('voucher', 'v1', 'Santiago', 'a', 4, 2000)],
    [L('receta', 'r0', 'Santiago', 'a', 1, 600)],
  );
  assert.deepEqual(r.provincias.map((p) => [p.nombre, p.recetas, p.cajasRecetadas, p.ventas]), [['Santiago', 1, 2, 2000], ['La Vega', 1, 5, 0]]);
  assert.deepEqual(r.medicamentos.map((m) => [m.nombre, m.recetadas, m.vendidas]), [['Med a', 2, 4], ['Med b', 5, 0]]);
  assert.equal(r.cambios.recetas, 100);
  assert.equal(r.cambios.ventas, null);
  assert.equal(r.anterior.cajasRecetadas, 1);
});
