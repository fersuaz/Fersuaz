import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryData } from '../src/data.js';
import { estadoMes, createMiProgreso, aporteSinMontos } from '../src/mi-progreso.js';

test('estado del mes: pendiente → en revisión → aprobado → completado', () => {
  assert.equal(estadoMes({ cargados: 0 }), 'pendiente');
  assert.equal(estadoMes({ cargados: 3, enRevision: 1 }), 'en_revision');
  assert.equal(estadoMes({ cargados: 3, enRevision: 0 }), 'aprobado');
  assert.equal(estadoMes({ cargados: 3, enRevision: 0, completado: true }), 'completado');
});

test('dependiente: suma de vouchers aprobados sin comisión; completado cuando se paga el cierre', async () => {
  const data = new MemoryData();
  const dep = { id: 'dep-1', role: 'dependiente', status: 'activo' };
  const pr = createMiProgreso({ data, users: null, hoy: () => '2026-12-09' });
  const v = (fecha, estado, total, items = [{ medicamento: 'LISIN FERRUM (Ejemplo)', cantidad: 2 }]) => data.insert('vouchers', { dependienteId: dep.id, fecha, estado, total, items });
  const a1 = await v('2026-11-05', 'aprobado', 1200); const a2 = await v('2026-11-20', 'aprobado', 800);
  await v('2026-11-21', 'rechazado', 500); await v('2026-11-22', 'anulado', 999);
  await v('2026-12-02', 'aprobado', 640); await v('2026-12-08', 'pendiente', 300);
  let r = await pr.ver(dep);
  const [dic, nov] = r.meses;
  assert.deepEqual([dic.mes, dic.estado, dic.totalAprobado, dic.enRevision], ['2026-12', 'en_revision', 640, 1]);
  assert.deepEqual([nov.mes, nov.estado, nov.totalAprobado, nov.cargados, nov.declinados], ['2026-11', 'aprobado', 2000, 3, 1]);
  assert.deepEqual(nov.medicamentos, [{ nombre: 'LISIN FERRUM (Ejemplo)', unidades: 4 }]);
  assert.doesNotMatch(JSON.stringify(r), /comision|porcentaje/i);
  // Se cierra y se paga noviembre: queda completado.
  await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-11', desde: '2026-11-01', hasta: '2026-11-30', ventas: 2000, porcentaje: 10, comision: 200, voucherIds: [a1.id, a2.id], pagadoAt: '2026-12-05T12:00:00Z' });
  r = await pr.ver(dep);
  assert.equal(r.meses.find((m) => m.mes === '2026-11').estado, 'completado');
  await assert.rejects(() => pr.ver({ id: 'x', role: 'representante', status: 'activo' }), /dependientes y médicos/);
});

test('médico: meses completados, no cumplidos y en curso; medicamentos que apoya; nada de dinero', async () => {
  const data = new MemoryData();
  const user = { id: 'u-med', role: 'medico', status: 'activo' };
  const pr = createMiProgreso({ data, users: null, hoy: () => '2026-12-09' });
  const med = await data.insert('medicos', { nombre: 'Dra. Ana Ejemplo', usuarioId: user.id, especialidad: 'Ginecología', estado: 'validado' });
  const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'anual', fechaInicio: '2026-01-01', metaMeses: 10, montoMensual: null, medicamentos: [] });
  for (const [mes, logrado] of [['2026-01', true], ['2026-02', true], ['2026-03', false], ['2026-11', true]]) await data.insert('aportePeriodos', { participacionId: p.id, tipo: 'anual', mes, generado: 1000, pagable: 1000, logrado });
  await data.insert('aportePagos', { participacionId: p.id, tipo: 'anual', clave: 'c1', meses: ['2026-01', '2026-02'], monto: 2000 });
  await data.insert('recetas', { medicoId: med.id, fecha: '2026-12-03', estado: 'aprobada', items: [{ medicamento: 'LISIN FERRUM (Ejemplo)', unidades: 1 }, { medicamento: 'LISIN FERRUM (Ejemplo)', unidades: 1 }] });
  await data.insert('recetas', { medicoId: med.id, fecha: '2026-12-04', estado: 'aprobada', items: [{ medicamento: 'METRO (Ejemplo)', unidades: 1 }] });
  await data.insert('recetas', { medicoId: med.id, fecha: '2026-12-05', estado: 'pendiente', items: [] });
  const r = await pr.ver(user);
  const est = Object.fromEntries(r.meses.map((m) => [m.mes, m.estado]));
  assert.deepEqual([est['2026-01'], est['2026-02'], est['2026-03'], est['2026-04'], est['2026-11'], est['2026-12']], ['completado', 'completado', 'no_cumplido', 'sin_cerrar', 'aprobado', 'en_curso']);
  assert.equal(r.completados, 2);
  assert.deepEqual([r.mesActual.estado, r.mesActual.recetas, r.mesActual.enRevision], ['en_revision', 3, 1]);
  assert.deepEqual(r.medicamentos, [{ nombre: 'LISIN FERRUM (Ejemplo)', recetas: 1 }, { nombre: 'METRO (Ejemplo)', recetas: 1 }], 'una receta cuenta una vez por medicamento');
  assert.doesNotMatch(JSON.stringify(r), /monto|generado|pagable|pagado/i);
  assert.equal(aporteSinMontos({ id: 'x', tipo: 'mensual', estado: 'activo', montoMensual: 5000, totales: { pagado: 1 } }).montoMensual, undefined);
});
