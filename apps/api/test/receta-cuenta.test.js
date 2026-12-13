import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recetaCuenta, faltaParaContar } from '../src/comercial.js';

const item = [{ medicamentoId: 'm1', medicamento: 'Ejemplo 500 mg', unidades: 1 }];
test('receta de representante: cuenta solo aprobada y con establecimiento y medicamento (médico y paciente opcionales)', () => {
  assert.equal(recetaCuenta({ promotoraId: 'r1', estado: 'aprobada', establecimientoId: 'e1', items: item }), true);
  assert.equal(recetaCuenta({ promotoraId: 'r1', estado: 'aprobada', establecimientoId: null, items: item }), false, 'sin establecimiento no cuenta');
  assert.equal(recetaCuenta({ promotoraId: 'r1', estado: 'aprobada', establecimientoId: 'e1', items: [] }), false, 'sin medicamento no cuenta');
  assert.equal(recetaCuenta({ promotoraId: 'r1', estado: 'pendiente', establecimientoId: 'e1', items: item }), false, 'pendiente no cuenta');
  assert.deepEqual(faltaParaContar({ promotoraId: 'r1', items: [] }), ['establecimiento', 'medicamentos']);
  assert.deepEqual(faltaParaContar({ promotoraId: 'r1', establecimientoId: 'e1', items: item, medicoId: null, pacienteId: null }), [], 'médico y paciente no hacen falta');
});
test('receta de médico: cuenta aprobada como antes (su lugar sale de su ficha)', () => {
  assert.equal(recetaCuenta({ promotoraId: null, estado: 'aprobada', items: item }), true);
  assert.deepEqual(faltaParaContar({ promotoraId: null }), []);
});

test('aportes a médicos: cuentan todas las aprobadas, aunque falte el establecimiento', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/aportes.js', import.meta.url), 'utf8');
  assert.match(src, /recetaAprobada\(r\) && String\(r\.fecha\)\.startsWith\(mes\)/);
  assert.doesNotMatch(src, /recetaCuenta/);
});
