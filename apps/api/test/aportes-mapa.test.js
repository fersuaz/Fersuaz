import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapaPagos } from '../src/aportes-calculo.js';

// Ejemplo: montos ficticios.
const base = { tipo: 'mensual', hoy: '2026-12-04', fechaInicio: '2026-08-01' };

test('mapa: pagado, por pagar (neto), evaluando y mes en curso, en orden de fecha', () => {
  const m = mapaPagos({ ...base,
    periodos: [{ mes: '2026-09', pagable: 5000 }, { mes: '2026-10', pagable: 5000 }],
    pagos: [{ clave: '2026-09', createdAt: '2026-10-23T14:00:00Z', monto: 5000, neto: 4250, detalle: { titulo: 'septiembre 2026' }, referencia: 'T-1' }],
    porPagar: [{ clave: '2026-10', titulo: 'octubre 2026', monto: 5000, isrPct: 15, desde: '2026-11-22', hasta: '2026-11-28', listo: true, atrasado: true }] });
  assert.deepEqual(m.map((x) => [x.estado, x.clave, x.fecha]), [
    ['pagado', '2026-09', '2026-10-23'], ['atrasado', '2026-10', '2026-11-22'], ['evaluando', '2026-11', '2026-12-22'], ['en_curso', '2026-12', '2027-01-22']]);
  assert.equal(m[0].monto, 4250); assert.equal(m[0].nota, 'Ref. T-1');
  assert.equal(m[1].monto, 4250); // neto después de 15 % de ISR
  assert.equal(m[2].hasta, '2026-12-28');
});

test('mapa: mes evaluado sin monto explica por qué; el día personal cambia la fecha', () => {
  const m = mapaPagos({ ...base, tipo: 'rango', diaPago: 10, periodos: [{ mes: '2026-11', pagable: 0, diferido: 0 }] });
  assert.deepEqual(m.map((x) => x.estado), ['sin_pago', 'en_curso']);
  assert.equal(m[0].nota, 'No alcanzó la meta del mes');
  assert.equal(m[0].fecha, '2026-12-10'); assert.equal(m[1].fecha, '2027-01-10'); assert.equal(m[1].hasta, '2027-01-16');
  assert.match(m[1].nota, /recetas/);
});

test('mapa: respeta el corte y el inicio, y no proyecta si la participación no está activa', () => {
  assert.deepEqual(mapaPagos({ ...base, corteMes: '2026-12', periodos: [{ mes: '2026-10', pagable: 0 }] }).map((x) => x.clave), ['2026-12']);
  assert.deepEqual(mapaPagos({ ...base, fechaInicio: '2026-12-01' }).map((x) => x.estado), ['en_curso']);
  assert.deepEqual(mapaPagos({ ...base, activa: false }), []);
});

test('mapa anual: el ciclo en curso se paga la 4.ª semana del mes siguiente al cierre', () => {
  const m = mapaPagos({ tipo: 'anual', hoy: '2026-12-04', cicloActual: { ciclo: 1, hasta: '2027-03', faltan: 4 } });
  assert.deepEqual(m.map((x) => [x.estado, x.fecha, x.nota]), [['en_curso', '2027-04-22', 'Faltan 4 mes(es) para completar el ciclo']]);
  assert.deepEqual(mapaPagos({ tipo: 'anual', hoy: '2026-12-04', cicloActual: { ciclo: 1, hasta: '2027-03', faltan: 0 } }), []);
});

test('mapa: solo los últimos pagos y sin repetir un mes ya pagado', () => {
  const pagos = ['2026-05', '2026-06', '2026-07', '2026-08'].map((c, i) => ({ clave: c, createdAt: `2026-0${6 + i}-22`, monto: 100, neto: 85 }));
  const m = mapaPagos({ ...base, periodos: pagos.map((p) => ({ mes: p.clave, pagable: 100 })).concat({ mes: '2026-11', pagable: 0 }), pagos, hoy: '2026-12-04' });
  assert.deepEqual(m.filter((x) => x.estado === 'pagado').map((x) => x.clave), ['2026-06', '2026-07', '2026-08']);
  assert.equal(m.filter((x) => x.clave === '2026-11').length, 1);
});

test('mapa: la fecha del pago es el día en Santo Domingo, venga como Date o como texto', () => {
  const pagos = [{ clave: '2026-09', createdAt: new Date('2026-10-23T02:30:00Z'), monto: 100, neto: 85 }];
  assert.equal(mapaPagos({ tipo: 'mensual', hoy: '2026-12-04', activa: false, pagos })[0].fecha, '2026-10-22');
});
