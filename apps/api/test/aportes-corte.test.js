import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { createMedicos } from '../src/medicos.js';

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
  settings: { fz51ContributionCategories: { annual: { categories: [{ id: 'C1', label: 'C1', mode: 'fixed', amount: 40000 }, { id: 'C2', label: 'C2', mode: 'fixed', amount: 26000 }] } }, fz60CategoryMinMonths: { annual: { C1: 2, C2: 1 } } },
  maPayments: [
    { id: 'p1', doctorName: 'Dra. Ejemplo Uno', type: 'Aporte Económico', period: '2026-02', amount: 5000, processedAt: '2026-03-05' },
    { id: 'p2', doctorName: 'Nadie Ejemplo', type: 'Aporte ME', period: '2026-01', amount: 100 },
  ],
});

test('empezar desde cero: mensual y rango dejan de figurar como deuda, sin borrar meses ni pagos', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const tok = {};
  try {
    for (const [k, role] of [['adm', 'administrador'], ['ger', 'gerencia'], ['fin', 'finanzas']]) {
      await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role });
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 600, activo: true });
    await call('POST', '/api/aportes/importar', { fuente: fuenteEjemplo(), aplicar: true, sinPago: 'pendiente', usarConfigAnual: true }, tok.adm);
    const porPagar = async (tipo) => (await call('GET', `/api/aportes?tipo=${tipo}`, null, tok.ger)).body.items.map((x) => x.totales.porPagar);
    assert.deepEqual([await porPagar('mensual'), await porPagar('rango')], [[5000], [400]], 'antes: marzo mensual y mayo rango figuran como deuda');
    const anualAntes = await porPagar('anual');

    assert.equal((await call('POST', '/api/aportes/corte', { mes: '2026-12' }, tok.fin)).status, 403);
    assert.equal((await call('POST', '/api/aportes/corte', { mes: '2026-13' }, tok.ger)).status, 422);
    assert.equal((await call('POST', '/api/aportes/corte', { mes: '2026-12', tipos: ['anual'] }, tok.ger)).status, 422, 'el anual no entra en el corte');
    const vista = (await call('POST', '/api/aportes/corte/estimar', { mes: '2026-12', aplicar: true }, tok.ger)).body.item;
    assert.deepEqual([vista.medicos, vista.conSaldo, vista.totalQuita, vista.aplicado], [2, 2, 5400, undefined]);
    assert.deepEqual(await porPagar('mensual'), [5000], 'la vista previa no cambia nada');
    assert.equal((await call('POST', '/api/aportes/corte', { mes: '2026-12', aplicar: true }, tok.ger)).status, 422, 'hace falta el motivo');

    const r = (await call('POST', '/api/aportes/corte', { mes: '2026-12', aplicar: true, motivo: 'Ejemplo: ya no se les debe' }, tok.ger)).body.item;
    assert.equal(r.aplicado, true);
    assert.deepEqual([await porPagar('mensual'), await porPagar('rango')], [[0], [0]], 'después: nada por pagar');
    assert.deepEqual(await porPagar('anual'), anualAntes, 'el anual no cambia');
    const men = (await call('GET', '/api/aportes?tipo=mensual', null, tok.ger)).body.items[0];
    assert.equal(men.totales.pendiente, 0);
    assert.equal(men.totales.pagado, 5000, 'lo pagado se conserva');
    const det = (await call('GET', `/api/aportes/participaciones/${men.id}`, null, tok.ger)).body.item;
    assert.deepEqual(det.periodos.map((x) => [x.mes, x.saldadoCorte]), [['2026-02', true], ['2026-03', true]], 'los meses siguen en el historial, marcados como saldados');
    assert.equal(det.corte.mes, '2026-12');
    assert.deepEqual(det.porPagar, []);
    assert.equal(store.audit.filter((a) => a.action === 'aporte_corte').length, 2);
  } finally { server.close(); }
});

test('médico de la base existente: al registrarse se reconoce por nombre o por su cuenta de banco, sin duplicar', async () => {
  const data = new MemoryData(); const auditados = [];
  const medicos = createMedicos({ data, audit: async (e) => auditados.push(e) });
  // Ficha importada del portal anterior: sin cuenta en el portal y sin lugar conocido.
  const vieja = await data.insert('medicos', { nombre: 'Dra. Ejemplo Rosa Prueba', especialidad: 'Pediatría', provincia: 'Por confirmar', municipio: 'Por confirmar', estado: 'validado', fuente: 'portal-anterior' });
  const lugar = { establecimientoId: 'e1', nombre: 'Clínica Ejemplo', tipo: 'clinica', provincia: 'La Vega', municipio: 'Jarabacoa' };
  // 1) Por nombre (otro orden, sin título): se liga a la ficha que existía.
  const m1 = await medicos.crearDesdeRegistro({ id: 'u1', fullName: 'Prueba Ejemplo Rosa' }, { especialidad: 'Pediatría', lugares: [lugar] });
  assert.equal(m1.id, vieja.id);
  assert.deepEqual([m1.usuarioId, m1.municipio], ['u1', 'Jarabacoa']);
  assert.equal((await data.list('medicos')).length, 1, 'no se duplica');

  // 2) Nombre con otro municipio conocido: se crea aparte, y al escribir la misma cuenta de banco se une.
  const vieja2 = await data.insert('medicos', { nombre: 'Dr. Ejemplo Luis Prueba', especialidad: 'Cardiología', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado', fuente: 'manual' });
  await data.insert('cuentasBanco', { medicoId: vieja2.id, banco: 'bhd', tipo: 'ahorro', numero: '1234567890', titular: 'Ejemplo Luis Prueba' });
  const part = await data.insert('aporteParticipaciones', { medicoId: vieja2.id, tipo: 'mensual' });
  const nuevo = await medicos.crearDesdeRegistro({ id: 'u2', fullName: 'Luis Ejemplo Prueba' }, { especialidad: 'Cardiología', lugares: [lugar] });
  assert.notEqual(nuevo.id, vieja2.id);
  assert.equal(await medicos.unirPorCuenta({ id: 'u2', role: 'medico' }, nuevo.id), null, 'sin cuenta todavía: no se une');
  const mia = await data.insert('cuentasBanco', { medicoId: nuevo.id, banco: 'bhd', tipo: 'ahorro', numero: '1234567890', titular: 'Luis Ejemplo Prueba' });
  assert.equal(await medicos.unirPorCuenta({ id: 'otro', role: 'medico' }, nuevo.id), null, 'solo el propio médico');
  const unida = await medicos.unirPorCuenta({ id: 'u2', role: 'medico' }, nuevo.id);
  assert.equal(unida.id, vieja2.id);
  assert.equal(unida.usuarioId, 'u2', 've sus aportes de la ficha original');
  assert.equal((await data.get('aporteParticipaciones', part.id)).medicoId, vieja2.id);
  const dup = await data.get('medicos', nuevo.id);
  assert.deepEqual([dup.estado, dup.fusionadoCon, dup.usuarioId ?? null], ['inactivo', vieja2.id, null], 'la ficha repetida queda inactiva, no se borra');
  assert.equal((await data.get('cuentasBanco', mia.id)).medicoId, vieja2.id);
  assert.ok(auditados.some((a) => a.action === 'medico_unido_por_cuenta'));

  // 3) Misma cuenta pero otro nombre (p. ej. un familiar): no se une.
  const vieja3 = await data.insert('medicos', { nombre: 'Dra. Ejemplo Carmen Uno', estado: 'validado', municipio: 'Moca' });
  await data.insert('cuentasBanco', { medicoId: vieja3.id, banco: 'popular', tipo: 'ahorro', numero: '5555555555' });
  const otro = await medicos.crearDesdeRegistro({ id: 'u3', fullName: 'Pedro Muestra Dos' }, { especialidad: 'Pediatría', lugares: [lugar] });
  await data.insert('cuentasBanco', { medicoId: otro.id, banco: 'popular', tipo: 'ahorro', numero: '5555555555' });
  assert.equal(await medicos.unirPorCuenta({ id: 'u3', role: 'medico' }, otro.id), null);
});

test('pago de mensual y rango: 4.ª semana del mes siguiente (22 al 28), igual para todos', async () => {
  const { fechaPagoMes, fechaPagoHasta, validarConfig } = await import('../src/aportes-calculo.js');
  assert.equal(fechaPagoMes('2026-12'), '2027-01-22');
  assert.equal(fechaPagoHasta('2026-12'), '2027-01-28');
  assert.equal(fechaPagoMes('2026-01'), '2026-02-22');
  assert.equal(validarConfig('rango', { diaPago: 5, tabla: [{ min: 1, max: null, monto: 100 }] }).config.diaPago, 22, 'el día de pago ya no se configura');
});

test('día de pago personalizado por médico: lo de noviembre se paga ese día de diciembre', async () => {
  const { fechaPagoMes, fechaPagoHasta } = await import('../src/aportes-calculo.js');
  assert.deepEqual([fechaPagoMes('2026-11'), fechaPagoHasta('2026-11')], ['2026-12-22', '2026-12-28'], 'regla general');
  assert.deepEqual([fechaPagoMes('2026-11', 5), fechaPagoHasta('2026-11', 5)], ['2026-12-05', '2026-12-11']);
  assert.deepEqual([fechaPagoMes('2026-11', 25), fechaPagoHasta('2026-11', 25)], ['2026-12-25', '2026-12-28'], 'la semana no pasa del 28');
});
