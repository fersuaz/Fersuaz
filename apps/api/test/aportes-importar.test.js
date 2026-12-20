import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { planImportacion, recortarFuente, fechaVieja, modalidades, emparejadorMedicamentos, norm, configAnualVieja } from '../src/aportes-importar.js';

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
  const rep = emparejadorMedicamentos([{ id: '1', nombre: 'Igual' }, { id: '2', nombre: 'Igual', presentacion: '750 mg, tabletas', codigo: 'X1', precio: 120 }, { id: '3', nombre: 'Igual', activo: false }, { id: '4', nombre: null }]);
  assert.equal(rep('Igual')?.id, '2', 'mismo nombre repetido: el más completo');
  const cat = emparejadorMedicamentos([{ id: 'ac', nombre: 'Acetafer', presentacion: '750 mg, tabletas', precio: 90 }, { id: 'a5', nombre: 'Acetafer', presentacion: '500 mg, tabletas' }, { id: 'f', nombre: 'Fersuvit' }]);
  assert.equal(cat('Acetafer 750')?.id, 'ac');
  assert.equal(cat('ACETAFER 750MG')?.id, 'ac');
  assert.equal(cat('Acetafer'), null, 'dos presentaciones distintas: se elige a mano');
  assert.deepEqual(cat.buscar('Acetafer').opciones.map((o) => o.id), ['ac', 'a5']);
  const conMapeo = emparejadorMedicamentos([{ id: 'ac', nombre: 'Acetafer', presentacion: '750 mg' }, { id: 'a5', nombre: 'Acetafer', presentacion: '500 mg' }], { acetafer: 'a5' });
  assert.equal(conMapeo('Acetafer')?.id, 'a5', 'lo que eligió la administración manda');
});

test('importar: el recorte no lleva claves ni datos ajenos a los aportes', async () => {
  const r = recortarFuente(fuenteEjemplo());
  const texto = JSON.stringify(r);
  assert.ok(!texto.includes('no-debe-viajar') && !texto.includes('secreta'));
  assert.deepEqual(Object.keys(r), ['doctorProfiles', 'maPayments', 'settings', 'recipeRanges', 'base']);
  const { configRangoVieja } = await import('../src/aportes-importar.js');
  assert.deepEqual(configRangoVieja([{ id: 'rr2', min: 201, max: 300, amount: 7500 }, { id: 'rr1', min: 100, max: 200, amount: 5000 }, { min: 301, max: '', amount: 9000 }]).tabla, [{ min: 100, max: 200, monto: 5000 }, { min: 201, max: 300, monto: 7500 }, { min: 301, max: null, monto: 9000 }]);
  assert.equal(configRangoVieja([]), null);
  const cfg = configAnualVieja({ fz51ContributionCategories: { annual: { categories: [{ id: 'C2', label: 'C2', mode: 'fixed', amount: 26000 }, { id: 'C1', label: 'C1', mode: 'fixed', amount: 40000 }, { id: 'C3', label: 'C3', mode: 'ranges', amount: 13000, rangeCount: 3 }] } }, fz60CategoryMinMonths: { annual: { C1: 12, C2: 6 } } });
  assert.deepEqual(cfg.categorias.map((c) => [c.etiqueta, c.modo, c.monto, c.rangos, c.mesesMinimos]), [['C1', 'fijo', 40000, null, 12], ['C2', 'fijo', 26000, null, 6], ['C3', 'rangos', 13000, 3, 12]]);
  assert.equal(configAnualVieja({}), null);
});

test('importar: las listas base del portal anterior suman médicos de mensual y rango que faltan', () => {
  const fuente = recortarFuente({ doctorProfiles: [{ nombre: 'Dra. Ejemplo Uno', tipoAporte: 'Aporte ME', fechaAceptacion: '2026-01-01', monthlyRecords: {} }],
    base: { economicos: [{ nombre: 'Dra. Ejemplo Uno', tipoAporte: 'Aporte Económico', montoPagar: 10000, fechaAceptacion: '0/00/0000', medicamentos: [{ slot: 'M1', nombre: 'Tableta Ejemplo' }] },
      { nombre: 'Dr. Ejemplo Mensual', tipoAporte: 'Aporte Económico', montoPagar: 15000, fechaAceptacion: '19/03/2026', especialidad: 'Pediatría' }],
    tabla: [{ nombre: 'Dr. Ejemplo Mensual', tipoAporte: 'Aporte por Tabla', fechaAceptacion: '0/00/0000' }] } });
  const plan = planImportacion({ fuente, medicos: [], medicamentos: [{ id: 't', nombre: 'Tableta Ejemplo' }], hastaMes: '2026-12' });
  assert.equal(plan.resumen.deBase, 3);
  assert.deepEqual(plan.resumen.aportes, { anual: 1, mensual: 2, rango: 1 });
  const uno = plan.items.find((x) => x.nombre === 'Dra. Ejemplo Uno').aportes.find((a) => a.tipo === 'mensual');
  assert.deepEqual([uno.montoMensual, uno.fechaAceptacion, uno.medicamentos[0]?.categoria], [10000, null, 'C1'], 'sin fecha: se importa y se avisa; sin categoría: C1');
  assert.ok(plan.avisos.some((a) => /sin categoría en el portal anterior; se puso en C1/.test(a)));
  const dos = plan.items.find((x) => x.nombre === 'Dr. Ejemplo Mensual');
  assert.deepEqual([dos.especialidad, dos.aportes.map((a) => a.tipo).sort()], ['Pediatría', ['mensual', 'rango']]);
  assert.equal(dos.aportes.find((a) => a.tipo === 'mensual').fechaAceptacion, '2026-03-19');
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
    // Anual (regla del 20/12/2026, promedio del ciclo de 3 meses): Tableta (100 + 0 + 100) ÷ 3 = 66.67 % de RD$ 40,000 = 26,666.67;
    // Producto Viejo (0 + 0 + 50) ÷ 3 = 16.67 % de RD$ 26,000 = 4,333.33. Total anual 31,000.
    assert.equal(vista.resumen.generado, 31000 + 10000 + 400, 'anual por ciclo + mensual + rango');
    assert.deepEqual([vista.resumen.medicos, vista.resumen.meses, vista.sinPago.cantidad, vista.sinPago.monto], [3, 6, 3, 36400], 'marzo mensual (5,000), mayo rango (400) y el ciclo anual (Tableta 26,666.67 + Producto Viejo 4,333.33, una vez cada uno)');
    assert.equal((await data.list('aportePeriodos')).length, 0, 'la vista previa no guarda');
    assert.deepEqual([vista.hayConfigAnual, vista.configAnual.categorias.map((c) => c.monto), vista.configAnual.metaMeses], [false, [40000, 26000], 12], 'propone la configuración anual del portal anterior');
    const prod = await data.insert('medicamentos', { nombre: 'Producto Nuevo Ejemplo', precio: 10, activo: true });
    const conMapeo = (await call('POST', '/api/aportes/importar', { fuente, mapeo: { 'producto viejo': prod.id } }, tok.adm)).body;
    assert.ok(conMapeo.emparejados.some((e) => e.viejo === 'Producto Viejo' && e.medicamentoId === prod.id && e.como === 'manual'));
    assert.equal(conMapeo.medicamentosSinEmparejar.length, 0);
    assert.equal((await call('POST', '/api/aportes/importar', { fuente, aplicar: true }, tok.adm)).status, 422, 'hay que decidir lo pagable sin pago');
    const r1 = (await call('POST', '/api/aportes/importar', { fuente, aplicar: true, sinPago: 'pendiente', usarConfigAnual: true }, tok.adm)).body.aplicado;
    assert.equal(r1.configAnual, true);
    assert.equal((await call('GET', '/api/aportes/config/anual', null, tok.ger)).body.vigente.nota, 'Importada del portal anterior');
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
    assert.equal(det.ciclos[0].pagable, 31000, 'una vez por medicamento, con el promedio del ciclo: Tableta 26,666.67 (llegó a sus 2 meses) + Producto Viejo 4,333.33');
    assert.equal(anual.totales.generado, 31000, 'lo generado del anual es por ciclo, no la suma de los meses');
    assert.deepEqual(det.porPagar, [], 'el ciclo se marcó pagado en el portal anterior por decisión de la administración');
    assert.ok(store.audit.some((a) => a.action === 'aportes_historial_importado'));
  } finally { server.close(); }
});

test('médicos repetidos: mismo nombre en otro orden, con título o sin un apellido se importan una sola vez', async () => {
  const { claveMedico, buscadorMedicos, planImportacion } = await import('../src/aportes-importar.js');
  assert.equal(claveMedico('Dra. Ejemplo Ana Prueba'), claveMedico('PRUEBA EJEMPLO ANA'));
  const buscar = buscadorMedicos([{ nombre: 'Ejemplo Pedro Prueba Uno' }, { nombre: 'Ejemplo Rosa Dos' }, { nombre: 'Ejemplo Rosa Tres' }]);
  assert.equal(buscar('PEDRO EJEMPLO').como, 'parecido');
  assert.equal(buscar('Rosa Ejemplo').x, undefined, 'dos posibles: no se une');
  assert.equal(buscar('Rosa Ejemplo').dudosos.length, 2);
  const plan = planImportacion({
    hastaMes: '2026-12', medicos: [{ id: 'm1', nombre: 'Dr. Ejemplo Luis Prueba' }], medicamentos: [],
    fuente: {
      doctorProfiles: [{ nombre: 'EJEMPLO ANA PRUEBA', tipoAporte: 'Aporte ME' }, { nombre: 'Prueba Ejemplo Ana', tipoAporte: 'Aporte ME' }],
      maPayments: [{ id: 'p1', doctorName: 'Ana Prueba Ejemplo', type: 'Aporte ME', period: '2026-05', amount: 100 }],
      base: { economicos: [{ nombre: 'LUIS EJEMPLO', montoPagar: 5000, medicamentos: [] }, { nombre: 'ANA EJEMPLO PRUEBA', montoPagar: 3000, medicamentos: [] }], tabla: [] },
    },
  });
  assert.equal(plan.items.length, 2, 'Ana una vez y Luis una vez');
  const luis = plan.items.find((x) => x.medicoId === 'm1');
  assert.ok(luis, 'Luis se liga al médico que ya existe');
  assert.deepEqual(luis.aportes.map((a) => a.tipo), ['mensual']);
  const ana = plan.items.find((x) => x.nombre === 'EJEMPLO ANA PRUEBA');
  assert.deepEqual(ana.aportes.map((a) => a.tipo).sort(), ['mensual']);
  assert.equal(plan.pagos.length, 0, 'el pago anual no tiene modalidad anual importada (sin datos), pero sí encuentra al médico');
  assert.ok(!plan.avisos.some((a) => /no se encontró el médico/.test(a)));
  assert.ok(plan.unidos.length >= 2, JSON.stringify(plan.unidos));
});
