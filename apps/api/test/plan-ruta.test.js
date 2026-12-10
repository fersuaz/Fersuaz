import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { leerPlanRuta, moverAMes, aplicarFeriados, costearPlan, cicloDe, aPlantilla, normalizarSemanas, FERIADOS_OFICIALES } from '../src/plan-ruta.js';

// Ejemplo con el formato del Excel de rutas (dos semanas).
const FILAS = [
  ['LABORATORIO FERSUAZ SRL'], ['EL SUR - OCTUBRE'], ['RUTA / ITINERARIO DE TRABAJO'], ['DIA', 'RUTA/ITINERARIO', 'DESPLIEGUE', 'RESULTADOS'],
  ['SEMANA 1 (INICIO DE CICLO)', '', '', 'RESULTADOS ESPERADOS'],
  ['LUNES', 'SUR CORTO- SAN CRISTOBAL/ PALENQUE'], ['29'], ['MARTES', 'SAN CRISTOBAL/ PALENQUE'], ['30'], ['MIERCOLES', 'BANI/ BOCA CANASTA'], ['1'],
  ['JUEVES', 'SAN JOSE DE OCOA/ BANI'], ['2'], ['VIERNES', 'NIZAO/ BANI'], ['3'],
  ['', 'SEMANA 2', '', 'RESULTADOS ESPERADOS'],
  ['LUNES', 'BARAHONA'], ['6'], ['MARTES', 'NEIBA/BARAHONA'], ['7'], ['MIERCOLES', 'SAN JUAN/ LAS MATAS DE FARFAN'], ['8'], ['JUEVES', 'SAN CRISTOBAL'], ['9'], ['VIERNES', 'SAN CRISTOBAL'], ['10'],
];

test('leer el Excel de rutas: zona, mes, año por los días de la semana, tandas y sectores', () => {
  const r = leerPlanRuta(FILAS, {});
  assert.deepEqual([r.zona, r.mes, r.anioDetectado, r.dias.length], ['El Sur', '2025-10', 2025, 10]);
  const [l1] = r.dias;
  assert.deepEqual([l1.fecha, l1.semana, l1.am.municipio, l1.am.nota, l1.pm.texto, l1.pm.municipio], ['2025-09-29', 1, 'San Cristóbal', 'Sur Corto', 'Palenque', null]);
  const ba = r.dias.find((d) => d.fecha === '2025-10-06');
  assert.deepEqual([ba.am.municipio, ba.pm.municipio, ba.am.provincia], ['Santa Cruz de Barahona', 'Santa Cruz de Barahona', 'Barahona'], 'una sola ruta = todo el día');
  assert.equal(r.dias.find((d) => d.fecha === '2025-10-08').pm.municipio, 'Las Matas de Farfán');
  assert.equal(r.avisos.filter((a) => /Palenque/.test(a)).length, 1, 'un aviso por nombre, no por día');
  // Un sector conocido (aprendido o del catálogo) se ubica solo
  const r2 = leerPlanRuta(FILAS, { sectores: new Map([['palenque', { provincia: 'San Cristóbal', municipio: 'San Cristóbal' }]]) });
  assert.deepEqual([r2.dias[0].pm.municipio, r2.dias[0].pm.lugar], ['San Cristóbal', 'Palenque']);
  assert.throws(() => leerPlanRuta([['hola']], {}), /días/);
});

test('cronograma sin mes en el título ni números de día: se lee por semanas y rige desde el mes elegido', () => {
  const filas = [['Ejemplo Vendedor - La Vega'], ['DIA', 'RUTA/ITINERARIO'], ['SEMANA 1'], ['LUNES', 'San Cristóbal / Baní'], ['MARTES', 'Baní'],
    ['SEMANA 2'], ['LUNES', 'Barahona'], ['VIERNES 11', 'Azua']];
  const r = leerPlanRuta(filas, { mesDefecto: '2026-12' });
  assert.equal(r.mes, '2026-12');
  assert.deepEqual(r.dias.map((d) => [d.semana, d.dow, d.fecha]), [[1, 1, '2026-11-30'], [1, 2, '2026-12-01'], [2, 1, '2026-12-07'], [2, 5, '2026-12-11']]);
  assert.deepEqual([r.dias[0].am.municipio, r.dias[0].pm.municipio], ['San Cristóbal', 'Baní']);
  // Columnas en otro orden: se buscan por el encabezado
  const r2 = leerPlanRuta([['', 'DIA', 'RUTA/ITINERARIO'], ['', 'SEMANA 1'], ['x', 'JUEVES', 'Baní']], { mesDefecto: '2026-12' });
  assert.deepEqual([r2.dias[0].dow, r2.dias[0].am.municipio], [4, 'Baní']);
});

test('Excel guardado con prefijos (<x:row>) y números de otro mes: se lee como plantilla del mes elegido', async () => {
  const { readFileSync } = await import('node:fs');
  const { leerFilas } = await import('../src/hojas.js');
  const filas = leerFilas(readFileSync(new URL('./fixtures/ruta-prefijo-ejemplo.xlsx', import.meta.url)), 'ruta.xlsx');
  assert.ok(filas.length >= 7, 'se leen las filas');
  const r = leerPlanRuta(filas, { mesDefecto: '2026-12' });
  assert.deepEqual(r.dias.map((d) => [d.semana, d.dow, d.fecha]), [[1, 1, '2026-11-30'], [1, 2, '2026-12-01']], 'los números 14 y 15 de noviembre no mandan');
  assert.deepEqual([r.dias[0].am.municipio, r.dias[0].pm.municipio, r.dias[0].extra[0].municipio], ['Villa Tapia', 'Salcedo', 'Tenares']);
  assert.equal(r.avisos.filter((a) => /no caen/.test(a)).length, 0);
});

test('plantilla en cualquier mes: ciclo sin días repetidos, semanas que faltan y feriados', () => {
  const r = leerPlanRuta(FILAS, {});
  // Cada día pertenece a un solo mes: desde el lunes de su semana 1 hasta el día antes de la semana 1 siguiente
  assert.deepEqual(cicloDe('2026-12'), { inicio: '2026-11-30', fin: '2026-12-27', semanas: 4 });
  assert.deepEqual(cicloDe('2027-01'), { inicio: '2026-12-28', fin: '2027-01-31', semanas: 5 });
  assert.equal(cicloDe('2025-10').inicio, '2025-09-29', 'como el archivo de octubre');
  const plantilla = aPlantilla(r.dias);
  assert.ok(plantilla.every((d) => !d.fecha && d.dow >= 1 && d.dow <= 5));
  const nov = moverAMes(plantilla, '2026-11');
  assert.deepEqual(nov.slice(0, 5).map((d) => d.fecha), ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']);
  assert.deepEqual(moverAMes(plantilla, '2026-10').slice(0, 2).map((d) => d.fecha), ['2026-09-28', '2026-09-29'], 'octubre 2026 empieza en jueves: la semana 1 trae lunes y martes de septiembre');
  // Plantilla de 2 semanas en un mes de 4: las semanas 3 y 4 repiten la 1 y la 2
  const nov2 = moverAMes(plantilla, '2026-11');
  assert.deepEqual([nov2.filter((d) => d.semana === 3).every((d) => d.repiteDe === 1), nov2.filter((d) => d.semana === 4).every((d) => d.repiteDe === 2), nov2.length], [true, true, 20]);
  // Feriado que no se trabaja: su ruta pasa al siguiente día de trabajo
  const f = aplicarFeriados(nov, FERIADOS_OFICIALES);
  const d9 = f.dias.find((d) => d.fecha === '2026-11-09'); const d10 = f.dias.find((d) => d.fecha === '2026-11-10');
  assert.deepEqual([d9.feriado, d9.seTrabaja], ['Día de la Constitución', false]);
  assert.deepEqual([d10.movidoDe, d10.movidas.map((t) => t.municipio)], [['2026-11-09'], ['Santa Cruz de Barahona', 'Santa Cruz de Barahona']]);
  const g = aplicarFeriados(nov.map((d) => (d.fecha === '2026-11-09' ? { ...d, trabajaFeriado: true } : d)), FERIADOS_OFICIALES);
  assert.deepEqual([g.dias.find((d) => d.fecha === '2026-11-09').seTrabaja, g.dias.find((d) => d.fecha === '2026-11-10').movidas.length], [true, 0]);
  // Navidad 2026 es el último día del ciclo de diciembre: sus visitas pasan al primer día de enero (lunes 28 de diciembre)
  const dic = aplicarFeriados(moverAMes(plantilla, '2026-12'), FERIADOS_OFICIALES);
  assert.equal(dic.sobran[0].deFeriado, '2026-12-25');
  const ene = aplicarFeriados(moverAMes(plantilla, '2027-01'), FERIADOS_OFICIALES, { arrastre: dic.sobran });
  assert.deepEqual([ene.dias[0].fecha, ene.dias[0].movidoDe], ['2026-12-28', ['2026-12-25']]);
});

test('costos del plan: combustible, comida según noche fuera, hotel y reparto por provincia y municipio', () => {
  const t = (municipio, provincia) => ({ municipio, provincia });
  const dias = [
    { fecha: '2026-11-02', seTrabaja: true, am: t('San Cristóbal', 'San Cristóbal'), pm: t('Baní', 'Peravia'), km: 100 },
    { fecha: '2026-11-03', seTrabaja: true, am: t('Santa Cruz de Barahona', 'Barahona'), pm: t('Santa Cruz de Barahona', 'Barahona'), km: 200, duermeFuera: true },
    { fecha: '2026-11-04', seTrabaja: false, feriado: 'Ejemplo', am: t('Neiba', 'Bahoruco'), pm: t('Neiba', 'Bahoruco') },
  ];
  // Ejemplo: almuerzo 500, desayuno 300, cena 400
  const base = { rendimiento: 40, precioDe: () => 300, almuerzo: 500, desayuno: 300, cena: 400, comidaNoche: null, esDentro: (p) => p !== 'Barahona', hotelDe: () => ({ precio: 2500, nombre: 'Hotel Ejemplo', desayunoIncluido: false }) };
  const c = costearPlan(dias, base);
  // Sin noche fuera: solo almuerzo. Con noche fuera: desayuno + almuerzo + cena. 100 km / 40 = 2.5 gal × 300 = 750
  assert.deepEqual(c.dias.map((d) => d.costo?.comida ?? null), [500, 1200, null]);
  assert.deepEqual(c.dias.map((d) => d.costo?.total ?? null), [750 + 500, 1500 + 1200 + 2500, null]);
  assert.deepEqual(c.totales, { km: 300, combustible: 2250, comida: 1700, hotel: 2500, noches: 1, diasTrabajo: 2, feriados: 1, total: 6450 });
  const bar = c.porProvincia.find((p) => p.nombre === 'Barahona');
  assert.deepEqual([bar.total, bar.noches, bar.dias], [5200, 1, 1]);
  assert.equal(c.porMunicipio.find((m) => m.nombre === 'Baní').combustible, 375, 'la mitad del día');
  assert.deepEqual([c.porMunicipio.find((m) => m.nombre === 'San Cristóbal').comida, c.porMunicipio.find((m) => m.nombre === 'Baní').comida], [500, 0], 'la comida del día va completa al municipio de la mañana');
  // Hotel calificado que incluye desayuno: solo almuerzo y cena
  const conDes = costearPlan(dias, { ...base, hotelDe: () => ({ precio: 2500, nombre: 'Hotel Ejemplo', desayunoIncluido: true }) });
  assert.deepEqual([conDes.dias[1].costo.comida, conDes.dias[1].costo.comidas.desayunoEnHotel], [900, true]);
  // Sin desglose en el perfil: la tarifa del día completo cuando duerme fuera, menos el desayuno del hotel si se sabe su valor
  const sinDesg = costearPlan(dias, { ...base, desayuno: null, cena: null, comidaNoche: 1300, hotelDe: () => ({ precio: 2500, nombre: 'Hotel Ejemplo', desayunoIncluido: true, valorDesayuno: 250 }) });
  assert.deepEqual(sinDesg.dias.map((d) => d.costo?.comida ?? null), [500, 1050, null]);
  const sinHotel = costearPlan(dias, { ...base, hotelDe: () => null });
  assert.ok(sinHotel.avisos.some((a) => /no hay hotel/.test(a)));
});

test('API del plan: importar, ajustar, aprobar; el representante ve su ruta; foto', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const adm = await mk('adm', 'administrador'); const ger = await mk('ger', 'gerencia'); const rep = await mk('rep', 'representante', { position: 'visitador' });
    await data.insert('perfiles', { representanteId: rep.u.id, residencia: { provincia: 'San Cristóbal', municipio: 'San Cristóbal' }, vehiculo: { propiedad: 'empresa', combustible: 'gasolina_premium', rendimiento: 40 }, tarifaAlimentacion: 500 });
    await data.insert('precios', { combustible: 'gasolina_premium', precioGalon: 300, vigenteDesde: '2026-01-01' });
    const archivo = { nombre: 'ruta.csv', base64: Buffer.from(FILAS.map((f) => f.join(',')).join('\n')).toString('base64') };
    assert.equal((await call('POST', '/api/planes-ruta/importar', { representanteId: rep.u.id, archivo }, ger.t)).status, 403, 'solo el administrador');
    const vp = await call('POST', '/api/planes-ruta/importar', { representanteId: rep.u.id, archivo, paraMes: '2026-11' }, adm.t);
    assert.equal(vp.status, 200, JSON.stringify(vp.body));
    assert.deepEqual([vp.body.vistaPrevia, vp.body.archivo.mes, vp.body.plan.vigenteDesde, vp.body.plan.zona], [true, '2026-11', '2026-11', 'El Sur']);
    assert.equal((await call('GET', '/api/planes-ruta?mes=2026-11', null, adm.t)).body.items[0].plan, null, 'la vista previa no guarda');
    const g = await call('POST', '/api/planes-ruta/importar', { representanteId: rep.u.id, archivo, paraMes: '2026-11', guardar: true }, adm.t);
    const plan = g.body.plan;
    assert.equal(plan.estado, 'borrador');
    // El administrador ubica "Palenque" y escribe km (sin mapa conectado)
    const dias = plan.dias.map((d) => ({ ...d, km: 80, kmManual: true, pm: d.pm?.texto === 'Palenque' ? { ...d.pm, provincia: 'San Cristóbal', municipio: 'San Cristóbal' } : d.pm }));
    const gu = await call('POST', '/api/planes-ruta', { representanteId: rep.u.id, mes: '2026-11', dias, horario: { am: { desde: '07:30', hasta: '12:00' } } }, adm.t);
    assert.equal(gu.status, 200, JSON.stringify(gu.body));
    assert.equal(gu.body.item.horario.am.desde, '07:30');
    // Lugares de una tanda: centro, horario y médicos a visitar; se guardan en la plantilla.
    const i0 = dias.findIndex((d) => d.am);
    const conParadas = dias.map((d, i) => (i === i0 ? { ...d, am: { ...d.am, paradas: [{ nombre: 'Hospital Ejemplo', desde: '10:00', hasta: '11:30', medicos: '10' }, { nombre: 'Clínica Ejemplo', desde: '08:00', hasta: '09:30', medicos: 4 }] } } : d));
    const gp = await call('POST', '/api/planes-ruta', { representanteId: rep.u.id, mes: '2026-11', dias: conParadas }, adm.t);
    assert.equal(gp.status, 200, JSON.stringify(gp.body));
    const dp = gp.body.item.dias.find((d) => d.fecha === dias[i0].fecha);
    assert.deepEqual(dp.am.paradas.map((x) => [x.nombre, x.desde, x.medicos]), [['Clínica Ejemplo', '08:00', 4], ['Hospital Ejemplo', '10:00', 10]], 'ordenadas por hora');
    const mala = dias.map((d, i) => (i === i0 ? { ...d, am: { ...d.am, paradas: [{ nombre: 'Hospital Ejemplo', desde: '11:00', hasta: '10:00' }] } } : d));
    assert.equal((await call('POST', '/api/planes-ruta', { representanteId: rep.u.id, mes: '2026-11', dias: mala }, adm.t)).status, 422, 'la salida va después de la llegada');
    assert.ok(gu.body.item.costos.totales.combustible > 0 && gu.body.item.costos.totales.comida > 0);
    // Mantenimiento del vehículo (cambio de aceite): aparte y sumado al total; solo administración o gerencia.
    const antes = gu.body.item.costos.totales;
    assert.equal(antes.mantenimiento, 0);
    assert.equal((await call('POST', `/api/planes-ruta/representante/${rep.u.id}/mantenimiento`, { mes: '2026-11', monto: 2500 }, rep.t)).status, 403);
    assert.equal((await call('POST', `/api/planes-ruta/representante/${rep.u.id}/mantenimiento`, { mes: '2026-11', monto: -5 }, adm.t)).status, 422);
    const mt = await call('POST', `/api/planes-ruta/representante/${rep.u.id}/mantenimiento`, { mes: '2026-11', monto: '2,500', nota: 'Cambio de aceite (Ejemplo)' }, ger.t);
    assert.equal(mt.status, 200, JSON.stringify(mt.body)); assert.equal(mt.body.monto, 2500);
    const conM = (await call('GET', '/api/planes-ruta?mes=2026-11', null, adm.t)).body.items.find((x) => x.id === rep.u.id || x.representanteId === rep.u.id || x.plan).plan.totales;
    assert.deepEqual([conM.mantenimiento, conM.mantenimientoNota], [2500, 'Cambio de aceite (Ejemplo)']);
    assert.equal(conM.total, Math.round((antes.total + 2500) * 100) / 100, 'se suma al total');
    assert.equal(conM.comida, antes.comida); assert.equal(conM.hotel, antes.hotel);
    assert.ok((await store.listAudit({ actions: ['plan_mantenimiento'] })).length >= 1);
    // Se repite cada mes hasta que se cambie: diciembre lo trae sin asignarlo; 0 en enero lo quita desde enero.
    const totMes = async (m) => (await call('GET', `/api/planes-ruta?mes=${m}`, null, adm.t)).body.items.find((x) => x.plan).plan.totales;
    assert.deepEqual([(await totMes('2026-12')).mantenimiento, (await totMes('2026-12')).mantenimientoDesde], [2500, '2026-11']);
    await call('POST', `/api/planes-ruta/representante/${rep.u.id}/mantenimiento`, { mes: '2027-01', monto: 0 }, ger.t);
    assert.equal((await totMes('2027-02')).mantenimiento, 0);
    assert.equal((await totMes('2026-12')).mantenimiento, 2500, 'los meses anteriores no cambian');
    assert.ok(gu.body.item.dias.some((d) => d.feriado === 'Día de la Constitución' && d.seTrabaja === false));
    // Aprendió dónde queda Palenque: el próximo archivo ya lo ubica
    const vp2 = await call('POST', '/api/planes-ruta/importar', { representanteId: rep.u.id, archivo }, adm.t);
    assert.equal(vp2.body.plan.dias[0].pm.municipio, 'San Cristóbal');
    assert.equal((await call('GET', '/api/planes-ruta/mio?mes=2026-11', null, rep.t)).body.item, null, 'en borrador el representante no lo ve');
    assert.equal((await call('POST', `/api/planes-ruta/${plan.id}/aprobar`, {}, adm.t)).body.item.estado, 'aprobado');
    // Se hace una vez y vale para los meses siguientes, con sus fechas y feriados
    const dic = (await call('GET', `/api/planes-ruta/${plan.id}?mes=2026-12`, null, adm.t)).body.item;
    assert.deepEqual([dic.mes, dic.vigenteDesde, dic.dias[0].fecha, dic.dias[0].km], ['2026-12', '2026-11', '2026-11-30', 80]);
    const feb = (await call('GET', '/api/planes-ruta?mes=2027-02', null, ger.t)).body.items[0];
    assert.deepEqual([feb.plan.id, feb.plan.vigenteDesde, feb.plan.estado], [plan.id, '2026-11', 'aprobado']);
    const mio = (await call('GET', '/api/planes-ruta/mio?mes=2027-03', null, rep.t)).body.item;
    assert.deepEqual([mio.representante.nombre, mio.mes], ['rep Ejemplo', '2027-03']);
    assert.equal((await call('GET', '/api/planes-ruta/mio?mes=2026-10', null, rep.t)).body.item, null, 'antes de que rija, no hay plan');
    // Cambiar desde enero: nace una versión nueva; noviembre y diciembre quedan como estaban
    const ene = (await call('GET', `/api/planes-ruta/${plan.id}?mes=2027-01`, null, adm.t)).body.item;
    const cambio = ene.dias.map((d) => (d.semana === 1 && d.dow === 1 ? { ...d, am: { provincia: 'Azua', municipio: 'Azua de Compostela' } } : d));
    const v2 = (await call('POST', '/api/planes-ruta', { representanteId: rep.u.id, mes: '2027-01', dias: cambio, zona: 'El Sur 2' }, adm.t)).body.item;
    assert.deepEqual([v2.vigenteDesde, v2.estado, v2.zona, v2.dias[0].am.municipio], ['2027-01', 'borrador', 'El Sur 2', 'Azua de Compostela']);
    assert.notEqual(v2.id, plan.id);
    assert.equal(v2.versiones.length, 2);
    const dic2 = (await call('GET', '/api/planes-ruta?mes=2026-12', null, adm.t)).body.items[0];
    assert.deepEqual([dic2.plan.id, dic2.zona], [plan.id, 'El Sur'], 'diciembre sigue con la versión anterior');
    assert.equal((await call('GET', '/api/planes-ruta?mes=2027-02', null, adm.t)).body.items[0].plan.id, v2.id, 'desde enero rige la nueva');
    // Mientras la nueva no se aprueba, el representante sigue viendo la aprobada
    assert.equal((await call('GET', '/api/planes-ruta/mio?mes=2027-02', null, rep.t)).body.item.zona, 'El Sur');
    const lista = (await call('GET', '/api/planes-ruta?mes=2026-11', null, ger.t)).body.items;
    assert.deepEqual([lista[0].plan.estado, lista[0].posicion], ['aprobado', 'visitador']);
    // Foto de perfil
    const png = { tipo: 'image/png', nombre: 'yo.png', base64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]).toString('base64') };
    assert.ok((await call('POST', '/api/cuenta/foto', { foto: png }, rep.t)).body.foto);
    assert.ok((await call('GET', '/api/planes-ruta?mes=2026-11', null, adm.t)).body.items[0].foto);
    assert.equal((await call('POST', '/api/cuenta/foto', { foto: png, usuarioId: adm.u.id }, rep.t)).status, 403);
    // Feriados editables solo por el administrador
    assert.equal((await call('POST', '/api/planes-ruta/feriados', { items: [{ fecha: '2026-12-26', nombre: 'Ejemplo' }] }, ger.t)).status, 403);
  } finally { server.close(); }
});

test('una semana tiene un solo lunes: archivo sin títulos SEMANA y planes ya guardados con días repetidos', () => {
  // Ejemplo: cuatro semanas seguidas sin el título "SEMANA N".
  const dias = ['SANTIAGO', 'NAGUA', 'MOCA', 'BONAO'];
  const filas = [['DIA', 'RUTA/ITINERARIO'], ...dias.flatMap((m) => ['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES'].map((d) => [d, m]))];
  const r = leerPlanRuta(filas, { mesDefecto: '2026-12' });
  assert.deepEqual([...new Set(r.dias.map((d) => d.semana))], [1, 2, 3, 4]);
  const mes = moverAMes(aPlantilla(r.dias), '2026-12');
  assert.equal(new Set(mes.map((d) => d.fecha)).size, mes.length, 'ninguna fecha repetida');
  for (const w of [1, 2, 3, 4]) assert.equal(mes.filter((d) => d.semana === w && d.dow === 1).length, 1, `un lunes en la semana ${w}`);
  assert.equal(mes.find((d) => d.semana === 2 && d.dow === 1).am.texto.toUpperCase(), 'NAGUA');
  // Plan guardado antes del arreglo: todo en la semana 1, en el orden del archivo.
  const viejo = r.dias.map((d) => ({ ...d, semana: 1 }));
  assert.deepEqual(normalizarSemanas(viejo).map((d) => d.semana), r.dias.map((d) => d.semana));
  const mesViejo = moverAMes(aPlantilla(viejo), '2026-12');
  assert.equal(new Set(mesViejo.map((d) => d.fecha)).size, mesViejo.length);
  // Una plantilla correcta no cambia.
  const bien = [{ semana: 1, dow: 1 }, { semana: 1, dow: 3 }, { semana: 2, dow: 1 }, { semana: 2, dow: 5 }];
  assert.deepEqual(normalizarSemanas(bien).map((d) => d.semana), [1, 1, 2, 2]);
});
