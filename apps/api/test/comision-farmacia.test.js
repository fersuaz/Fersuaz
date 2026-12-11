import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comisionReporte, COMISION_FARMACIA_INICIAL } from '../src/reportes-farmacia.js';

test('comisión de farmacia: 10 % por defecto sobre lo aprobado (Ejemplo: RD$130,205.16 → RD$13,020.52)', () => {
  assert.equal(COMISION_FARMACIA_INICIAL, 10);
  const k = comisionReporte({ montoAprobado: 130205.16 });
  assert.deepEqual(k, { ventas: 130205.16, pct: 10, comision: 13020.52 });
});

test('comisión de farmacia: usa el % y la comisión guardados al aprobar, aunque cambie el % general', () => {
  assert.equal(comisionReporte({ montoAprobado: 1000, comisionPct: 12, montoComision: 120 }, 10).comision, 120);
  assert.equal(comisionReporte({ montoAprobado: 1000, comisionPct: 8 }, 10).comision, 80);
  assert.equal(comisionReporte({ montoAprobado: 1000 }, 15).comision, 150);
  assert.equal(comisionReporte({ montoAprobado: null }).comision, 0);
});
