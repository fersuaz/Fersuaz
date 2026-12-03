import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diasDelMes, calendarioRecetas } from '../src/recetas-calendario.js';

test('días de trabajo del mes: lunes a viernes sin feriados', () => {
  const d = diasDelMes('2026-12', [{ fecha: '2026-12-25', nombre: 'Navidad' }]);
  assert.equal(d.length, 31);
  assert.equal(d.filter((x) => x.laborable).length, 22, 'diciembre 2026: 23 días de lunes a viernes, menos Navidad');
  assert.equal(d.find((x) => x.fecha === '2026-12-25').feriado, 'Navidad');
  assert.equal(d.find((x) => x.fecha === '2026-12-05').laborable, false, 'sábado');
});

test('meta diaria, esperado a hoy y lo que falta por día', () => {
  const recetas = [
    { fecha: '2026-12-01', estado: 'aprobada' }, { fecha: '2026-12-01', estado: 'aprobada' }, { fecha: '2026-12-01', estado: 'aprobada' },
    { fecha: '2026-12-02', estado: 'aprobada' }, { fecha: '2026-12-02', estado: 'pendiente' }, { fecha: '2026-12-02', estado: 'rechazada' },
  ];
  const c = calendarioRecetas({ mes: '2026-12', recetas, meta: 60, feriados: [{ fecha: '2026-12-25', nombre: 'Navidad' }], hoy: '2026-12-03' });
  assert.equal(c.diasLaborables, 22);
  assert.equal(c.metaDiaria, 3, '60 ÷ 22 = 2.7, hacia arriba 3');
  assert.equal(c.diasTranscurridos, 3); assert.equal(c.esperado, 9); assert.equal(c.aprobadas, 4); assert.equal(c.diferencia, -5);
  assert.equal(c.pendientes, 1, 'las pendientes no cuentan para la meta');
  assert.equal(c.faltan, 56); assert.equal(c.porDiaRestante, 3, '56 ÷ 19 días que quedan = 2.9, hacia arriba 3');
  const dia = (f) => c.dias.find((x) => x.fecha === f);
  assert.deepEqual([dia('2026-12-01').estadoMeta, dia('2026-12-02').estadoMeta, dia('2026-12-03').estadoMeta, dia('2026-12-05').estadoMeta], ['cumplido', 'parcial', null, null]);
  assert.equal(dia('2026-12-02').rechazadas, 1);
  assert.equal(c.diasCumplidos, 1);
});

test('sin meta: el calendario cuenta igual, sin meta diaria', () => {
  const c = calendarioRecetas({ mes: '2026-11', recetas: [{ fecha: '2026-11-10', estado: 'aprobada' }], meta: null, hoy: '2026-12-03' });
  assert.deepEqual([c.metaDiaria, c.esperado, c.faltan, c.aprobadas], [null, null, null, 1]);
  assert.equal(c.dias.every((d) => d.estadoMeta === null), true);
});
