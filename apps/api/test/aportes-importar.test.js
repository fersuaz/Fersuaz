import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { planImportacion, recortarFuente, fechaVieja, modalidades, emparejadorMedicamentos, norm } from '../src/aportes-importar.js';

// Copia de ejemplo con la forma del portal anterior (nombres y montos ficticios).
const fuenteEjemplo = () => ({
  users: [{ username: 'x', password: 'no-debe-viajar' }],
  doctorProfiles: [
    { nombre: 'Dra. Ejemplo Uno', especialidad: 'Pediatría', centro: 'Clínica Ejemplo', tipoAporte: 'Aporte ME', clave: 'secreta',
      aportesPorTipo: {
        'Aporte ME': { fechaAceptacion: '2026-01-15', fechaInicio: '2026-01-01', fechaActivacion: '2026-01-01', mesesCumplimientoMeta: 3,
          medicamentos: [{ nombre: 'Tableta Ejemplo', categoria: 'C1', minMonths: 2 }, { nombre: 'Producto Viejo', categoria: 'C2' }],
          monthlyRecords: {
            '2026-01': { medicamentos: [{ nombre: 'Tableta Ejemplo', categoria: 'C1', prescriptionPct: 100, generatedAmount: 10000, monthsQualified: 1, minMonths: 2 }], generatedTotal: 10000, goalStatus: 'Logrado' },
            '2026-03': { medicamentos: [{ nombre: 'Tableta Ejemplo', categoria: 'C1', prescriptionPct: 100, generatedAmount: 10000 }, { nombre: 'Producto Viejo', categoria: 'C2', prescriptionPct: 50, generatedAmount: 5000 }], generatedTotal: 15000, goalStatus: 'Logrado' },
            '2026-12': { medicamentos: [], generatedTotal: 0 },
          } },
        'Aporte Económico': { fechaAceptacion: '01/02/2026', montoMensual: 5000, medicamentos: [{ nombre: 'Tableta Ejemplo', categoria: 'C1' }],
          monthlyRecords: { '2026-02': { montoMensual: 5000, payableTotal: 5000, closeUp: 1 }, '2026-03': { montoMensual: 5000, payableTotal: 5000, closeUp: 1 } } },
      } },
    { nombre: 'Dr. Ejemplo Dos', tipoAporte: 'Aporte por Tabla', fechaAceptacion: '2026-05-01', monthlyRecords: { '2026-05': { recetas: 4, montoPagar: 400 } } },
    { nombre: 'Dr. Ejemplo Sin Aporte', especialidad: 'Medicina interna' },
  ],
  maPayments: [
    { id: 'p1', doctorName: 'Dra. Ejemplo Uno', type: 'Aporte Económico', period: '2026-02', amount: 5000, processedAt: '2026-03-05' },
    { id: 'p2', doctorName: 'Nadie Ejemplo', type: 'Aporte ME', period: '2026-01', amount: 100 },
  ],
});

test('importar: fechas, modalidades y emparejamiento de medicamentos', () => {
  assert.equal(fechaVieja('2026-03-15'), '2026-03-15');
  assert.equal(fechaVieja('2026-3'), '2026-03-01');
  assert.equal(fechaVieja('15/03/2026'), '2026-03-15');
  assert.equal(fechaVieja('No disponible'), null);
  assert.equal(fechaVieja('31/02/2026'), null);
  assert.deepEqual(Object.keys(modalidades({ tipoAporte: 'Aporte por Tabla', monthlyRecords: {} })), ['Aporte por Tabla']);
  assert.equal(norm('Dra. Núñez #2'), 'dra nunez n2');
  const e = emparejadorMedicamentos([{ id: 'a', nombre: 'Tableta Ejemplo', presentacion: '500 mg' }, { id: 'b', nombre: 'Jarabe Ejemplo' }]);
  assert.equal(e('TABLETA EJEMPLO')?.id, 'a');
  assert.equal(e('Tableta Ejemplo 500 mg')?.id, 'a');
  assert.equal(e('Jarabe Ejemplo 120 ml')?.id, 'b', 'prefijo único');
  assert.equal(e('Otro'), null);
  const rep = emparejadorMedicamentos([{ id: '1', nombre: 'Igual' }, { id: '2', nombre: 'Igual' }, { id: '3', nombre: 'Igual' }, { id: '4', nombre: null }]);
  assert.equal(rep('Igual'), null, 'tres con el mismo nombre: ambiguo, sin error');
});

test('importar: el recorte no lleva claves ni datos ajenos a los aportes', () => {
  const r = recortarFuente(fuenteEjemplo());
  const texto = JSON.stringify(r);
  assert.ok(!texto.includes('no-debe-viajar') && !texto.includes('secreta'));
  assert.deepEqual(Object.keys(r), ['doctorProfiles', 'maPayments']);
});

test('importar: plan con los tres tipos, huecos en cero, meses en curso fuera y pagos emparejados', () => {
  const plan = planImportacion({ fuente: recortarFuente(fuenteEjemplo()), medicos: [{ id: 'm1', nombre: 'Dra. Ejemplo Uno' }], medicamentos: [{ id: 't', nombre: 'Tableta Ejemplo' }], hastaMes: '2026-12' });
  assert.deepEqual(plan.resumen.aportes, { anual: 1, mensual: 1, rango: 1 });
  assert.deepEqual([plan.resumen.medicos, plan.resumen.nuevos, plan.resumen.existentes], [3, 2, 1], 'el médico sin aporte también se trae');
  const uno = plan.items[0];
  const anual = uno.aportes.find((a) => a.tipo === 'anual');
  assert.deepEqual(anual.periodos.map((p) => [p.mes, p.generado, p.logrado]), [['2026-01', 10000, true], ['2026-02', 0, false], ['2026-03', 15000, true]], 'febrero no tenía registro: queda en cero');
  assert.ok(plan.avisos.some((a) => a.includes('2026-12')), 'diciembre está en curso');
  assert.equal(anual.metaMeses, 3);
  assert.deepEqual(anual.medicamentos, [{ medicamentoId: 't', medicamento: 'Tableta Ejemplo', categoria: 'C1', mesesMinimos: 2 }]);
  assert.deepEqual(plan.medicamentosSinEmparejar.map((m) => m.nombre), ['Producto Viejo']);
  const marzo = anual.periodos[2].resultado.meds;
  assert.deepEqual(marzo.map((m) => [m.medicamentoId, m.monto]), [['t', 10000], ['hist:producto viejo', 5000]]);
  const mensual = uno.aportes.find((a) => a.tipo === 'mensual');
  assert.deepEqual([mensual.fechaAceptacion, mensual.montoMensual, mensual.periodos.length], ['2026-02-01', 5000, 2]);
  const rango = plan.items[1].aportes[0];
  assert.deepEqual([rango.tipo, rango.periodos[0].resultado.recetas, rango.periodos[0].generado], ['rango', 4, 400]);
  assert.deepEqual(plan.pagos.map((p) => [p.tipo, p.mes, p.monto]), [['mensual', '2026-02', 5000]]);
  assert.ok(plan.avisos.some((a) => a.includes('Nadie Ejemplo')));
});

test('importar por API: solo administración, vista previa, aplicar sin duplicar y lo pagable sin pago según la decisión', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const tok = {};
  try {
    for (const [k, role] of [['adm', 'administrador'], ['ger', 'gerencia']]) {
      await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role });
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    await data.insert('medicos', { nombre: 'Dra. Ejemplo Uno', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
    await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 600, activo: true });
    const fuente = fuenteEjemplo();
    assert.equal((await call('POST', '/api/aportes/importar', { fuente }, tok.ger)).status, 403);
    assert.equal((await call('POST', '/api/aportes/importar', { fuente: { otra: 1 } }, tok.adm)).status, 422);
    const vista = (await call('POST', '/api/aportes/importar', { fuente }, tok.adm)).body;
    assert.deepEqual([vista.resumen.medicos, vista.resumen.meses, vista.sinPago.cantidad, vista.sinPago.monto], [3, 6, 3, 30400], 'marzo mensual, mayo rango y el ciclo anual completo no tienen pago registrado');
    assert.equal((await data.list('aportePeriodos')).length, 0, 'la vista previa no guarda');
    assert.equal((await call('POST', '/api/aportes/importar', { fuente, aplicar: true }, tok.adm)).status, 422, 'hay que decidir lo pagable sin pago');
    const r1 = (await call('POST', '/api/aportes/importar', { fuente, aplicar: true, sinPago: 'pendiente' }, tok.adm)).body.aplicado;
    assert.deepEqual([r1.medicosCreados, r1.participacionesCreadas, r1.meses, r1.pagos, r1.marcadosPagados], [2, 3, 6, 1, 0]);
    const r2 = (await call('POST', '/api/aportes/importar', { fuente, aplicar: true, sinPago: 'pagado' }, tok.adm)).body.aplicado;
    assert.deepEqual([r2.medicosCreados, r2.participacionesCreadas, r2.meses, r2.mesesYaEstaban, r2.marcadosPagados], [0, 0, 0, 6, 3], 'segunda vez: nada se duplica');
    assert.equal((await data.list('medicos')).length, 3);
    const nuevo = (await data.list('medicos')).find((m) => m.nombre === 'Dr. Ejemplo Sin Aporte');
    assert.deepEqual([nuevo.fuente, nuevo.estado, nuevo.especialidad, nuevo.provincia, nuevo.municipio], ['portal-anterior', 'validado', 'Medicina interna', 'Por confirmar', 'Por confirmar']);
    // Lo importado se ve en la lista con fuente histórica y nada queda por pagar
    const men = (await call('GET', '/api/aportes?tipo=mensual', null, tok.ger)).body.items[0];
    assert.deepEqual([men.totales.generado, men.totales.pagado, men.totales.porPagar], [10000, 10000, 0]);
    const anual = (await call('GET', '/api/aportes?tipo=anual', null, tok.ger)).body.items[0];
    const det = (await call('GET', `/api/aportes/participaciones/${anual.id}`, null, tok.ger)).body.item;
    assert.deepEqual(det.periodos.map((p) => [p.mes, p.fuente, p.ciclo]), [['2026-01', 'historico', 1], ['2026-02', 'historico', 1], ['2026-03', 'historico', 1]]);
    assert.equal(det.ciclos[0].completo, true);
    assert.equal(det.ciclos[0].pagable, 25000, 'Tableta llegó a sus 2 meses; Producto Viejo no traía mínimo: cuenta 1');
    assert.deepEqual(det.porPagar, [], 'el ciclo se marcó pagado en el portal anterior por decisión de la administración');
    assert.ok(store.audit.some((a) => a.action === 'aportes_historial_importado'));
  } finally { server.close(); }
});
