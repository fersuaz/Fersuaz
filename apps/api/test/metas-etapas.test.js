import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { calcularMeta, unidadesPorMedicamento, ritmo, diasLaborablesQuedan, validarConfig, CONFIG_INICIAL, metaZona, aporteMedico, valorMedicamento, rangosDe } from '../src/metas-etapas.js';

test('meta por etapas: mismas cifras que el Excel "Metas FZ MA 2.0"', () => {
  // PVC con 36 médicos de aporte y paquete de RD$80,000.
  const a = calcularMeta({ medicosAporte: 36, paqueteSalarial: 80000, etapa: 1 });
  assert.deepEqual(a.etapas, [1520000, 2960000, 4400000]);
  assert.equal(a.equilibrio, 222222.22); assert.equal(a.minimo, 800000); assert.equal(a.revisar, false); assert.equal(a.meta, 1520000);
  // Visitador junior: 2 médicos, RD$40,000. El mínimo (400,000) supera la 1ra etapa (120,000): revisar.
  const b = calcularMeta({ medicosAporte: 2, paqueteSalarial: 40000, etapa: 2 });
  assert.deepEqual(b.etapas, [120000, 200000, 280000]); assert.equal(b.revisar, true); assert.equal(b.meta, 200000);
  // Reglas cambiadas: otro monto por médico y otro % de nómina.
  const c = calcularMeta({ medicosAporte: 10, paqueteSalarial: 65000, etapa: 3 }, { ...CONFIG_INICIAL, porMedico: [50000, 90000, 130000], nomina: 20 });
  assert.equal(c.meta, 1365000); assert.equal(c.minimo, 325000);
});

test('unidades por medicamento y por médico (13 médicos, meta 585,000, Ciprosay a 2,377 con 20 %)', () => {
  const [u, sinPrecio] = unidadesPorMedicamento(585000, 13, [{ medicamentoId: 'a', nombre: 'Ciprosay', precio: 2377, pct: 20 }, { medicamentoId: 'b', nombre: 'Sin precio (Ejemplo)', precio: null, pct: 80 }]);
  assert.equal(u.monto, 117000); assert.equal(u.unidades, 50);
  assert.deepEqual([u.porMedico, u.quincena, u.semana, u.dia], [3.8, 1.9, 0.9, 0.2]);
  assert.equal(sinPrecio.unidades, null); assert.equal(sinPrecio.monto, 468000);
  // Unidades exactas no suben de más (39 justo).
  assert.equal(unidadesPorMedicamento(585000, 13, [{ precio: 3000, pct: 20 }])[0].unidades, 39);
});

test('ritmo y días laborables que quedan', () => {
  assert.equal(diasLaborablesQuedan('2026-12', '2026-12-10'), 16);
  assert.equal(diasLaborablesQuedan('2026-11', '2026-12-10'), 0);
  assert.equal(diasLaborablesQuedan('2027-01', '2026-12-10'), 21);
  assert.deepEqual(ritmo(210000, 50000, 16), { diaria: 10000, semanal: 50000, quincenal: 105000, falta: 160000, porDiaQueda: 10000, diasQuedan: 16 });
  assert.equal(ritmo(100, 150, 3).falta, 0);
});

test('reglas: los porcentajes suman 100, medicamentos del catálogo, etapas en orden', () => {
  const cat = [{ id: 'a', nombre: 'A' }, { id: 'b', nombre: 'B' }];
  const ok = validarConfig({ porMedico: ['40,000', 80000, 120000], factorEquilibrio: '36', nomina: 10, medicamentos: [{ medicamentoId: 'a', pct: 60 }, { medicamentoId: 'b', pct: '40' }] }, cat);
  assert.deepEqual(ok.porMedico, [40000, 80000, 120000]);
  const mal = (b) => { try { validarConfig(b, cat); return null; } catch (e) { return e.fields; } };
  const base = { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10 };
  assert.match(mal({ ...base, medicamentos: [{ medicamentoId: 'a', pct: 50 }] }).medicamentos, /100 %/);
  assert.match(mal({ ...base, medicamentos: [{ medicamentoId: 'z', pct: 100 }] }).medicamentos, /catálogo/);
  assert.match(mal({ ...base, medicamentos: [{ medicamentoId: 'a', pct: 50 }, { medicamentoId: 'a', pct: 50 }] }).medicamentos, /repetido/);
  assert.match(mal({ ...base, porMedico: [80000, 40000, 120000], medicamentos: [{ medicamentoId: 'a', pct: 100 }] }).porMedico, /mayor/);
  assert.ok(mal({ ...base, nomina: 0, medicamentos: [{ medicamentoId: 'a', pct: 100 }] }).nomina);
});

test('meta por zona: categorías de Close Up (% del máximo), base por provincia y reparto por lugar', () => {
  const C1 = { id: 'C1', monto: 40000 };
  // El mismo % del máximo que el % de prescripción.
  assert.deepEqual([0, 1, 25, 50, 80, 100].map((p) => valorMedicamento(C1, p)), [0, 400, 10000, 20000, 32000, 40000]);
  assert.equal(valorMedicamento({ ...C1, pctMinimo: 10 }, 5), 0, 'debajo del % mínimo de la categoría');
  assert.equal(valorMedicamento({ ...C1, elegible: false }, 90), 0);
  assert.deepEqual(rangosDe(C1).map((r) => [r.pct, r.monto]), [[25, 10000], [50, 20000], [75, 30000], [100, 40000]]);
  const categorias = [C1, { id: 'C2', monto: 26000 }, { id: 'C3', monto: 20000 }];
  assert.deepEqual(aporteMedico([{ categoria: 'C1', pct: 50 }, { categoria: 'C2', pct: 20 }, { categoria: 'C9', pct: 90 }], categorias), [25200, 50400, 75600], '2da y 3ra: × 2 y × 3');
  const z = metaZona({ paquete: 80000, cfg: CONFIG_INICIAL, categorias, provincias: ['Azua', 'Peravia'],
    tandas: [{ provincia: 'Azua', municipio: 'Azua de Compostela' }, { provincia: 'Azua', municipio: 'Azua de Compostela' }, { provincia: 'Azua', municipio: 'Azua de Compostela' }, { provincia: 'Azua', municipio: 'Padre Las Casas' }, { provincia: 'Peravia', municipio: 'Baní' }, { provincia: 'Santiago', municipio: 'Santiago de los Caballeros' }],
    medicos: [{ provincia: 'Azua', municipio: 'Azua de Compostela', items: [{ categoria: 'C1', pct: 50 }, { categoria: 'C2', pct: 20 }] }, { provincia: 'Azua', municipio: 'Padre Las Casas', items: [{ categoria: 'C3', pct: 30 }] }],
    venta: 100000, estimado: new Map([['Azua|Azua de Compostela', 6000], ['Azua|Padre Las Casas', 1000], ['Peravia|Baní', 3000]]) });
  assert.equal(z.equilibrio, 222222.22); assert.equal(z.minimo, 800000);
  assert.deepEqual(z.etapas, [111200, 142400, 173600], 'paquete + médicos activos (25,200 + 6,000)');
  assert.equal(z.basePorProvincia, 40000, '80,000 ÷ 2 provincias');
  const [azua, peravia] = z.provincias;
  const adc = azua.lugares.find((l) => l.municipio === 'Azua de Compostela'); const plc = azua.lugares.find((l) => l.municipio === 'Padre Las Casas');
  assert.deepEqual([adc.base, plc.base], [30000, 10000], 'la base de la provincia por tandas (3 y 1)');
  assert.deepEqual(adc.etapas, [55200, 80400, 105600]); assert.deepEqual(plc.etapas, [16000, 22000, 28000]);
  assert.deepEqual(peravia.etapas, [40000, 40000, 40000], 'sin médicos: solo la base');
  assert.equal(adc.minimo, Math.round(800000 * 55200 / 111200 * 100) / 100);
  assert.equal(Math.round(z.provincias.reduce((a, p) => a + p.minimo, 0)), 800000);
  assert.deepEqual([adc.venta, plc.venta, peravia.venta], [60000, 10000, 30000]);
  assert.deepEqual(adc.siguiente.marca, 'minimo'); assert.equal(adc.logroMinimo, false);
  assert.equal(metaZona({ paquete: 80000, categorias, provincias: ['Azua'], venta: 1 }).provincias[0].venta, null);
});

test('API: la gestión configura; el visitador ve su meta; promotora y vendedor suman las de su zona; nadie más ve el salario', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const pass = await hashPassword('clave123456');
    const mk = async (k, role, position) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: pass, role, position });
      return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const vis = await mk('vis', 'representante', 'Visitador'); const pvc = await mk('pvc', 'representante', 'PVC');
    const pro = await mk('pro', 'representante', 'Promotora'); const ven = await mk('ven', 'representante', 'Vendedor');
    const cipro = await data.insert('medicamentos', { nombre: 'Ciprosay', precio: 2377, activo: true });
    await data.insert('medicamentos', { nombre: 'Zitrosay', precio: 923, activo: true });
    const t1 = await data.insert('territorios', { codigo: 'T1', nombre: 'Zona uno (Ejemplo)', lugares: [], estado: 'activo' });
    const t2 = await data.insert('territorios', { codigo: 'T2', nombre: 'Zona dos (Ejemplo)', lugares: [], estado: 'activo' });
    const eq = (t, u) => data.insert('territorioEquipo', { territorioId: t.id, representanteId: u.id, activo: true, desde: '2026-01-01' });
    await eq(t1, vis.u); await eq(t1, pro.u); await eq(t1, ven.u); await eq(t2, pvc.u); await eq(t2, ven.u);
    // Categorías de Close Up / Aportes (monto máximo por medicamento), zonas, plan de ruta, médicos y Close Up (Ejemplo).
    await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { categorias: [{ id: 'C1', monto: 40000 }, { id: 'C2', monto: 20000 }, { id: 'C3', monto: 10000 }] } });
    await data.insert('zonas', { representanteId: vis.u.id, provincias: ['Azua'], municipios: {} });
    await data.insert('zonas', { representanteId: pvc.u.id, provincias: ['Peravia'], municipios: {} });
    const tanda = (m) => ({ provincia: 'Azua', municipio: m });
    await data.insert('planesRuta', { representanteId: vis.u.id, mes: '2026-12', estado: 'aprobado', dias: [{ fecha: '2026-12-01', semana: 1, am: tanda('Azua de Compostela'), pm: tanda('Azua de Compostela') }, { fecha: '2026-12-02', semana: 1, am: tanda('Azua de Compostela'), pm: tanda('Padre Las Casas') }] });
    const med = async (nombre, municipio, items, part = {}) => { const m = await data.insert('medicos', { nombre, provincia: 'Azua', municipio, estado: 'activo' });
      await data.insert('aporteParticipaciones', { medicoId: m.id, tipo: 'anual', fechaAceptacion: '2026-01-01', fechaInicio: '2026-02-01', ...part });
      if (items) await data.insert('closeupReportes', { medicoId: m.id, mes: '2026-11', items }); return m; };
    await med('Dr. Uno Ejemplo', 'Azua de Compostela', [{ categoria: 'C1', pct: 50 }, { categoria: 'C2', pct: 20 }]);
    await med('Dr. Dos Ejemplo', 'Padre Las Casas', [{ categoria: 'C3', pct: 30 }]);
    await med('Dr. Tres Ejemplo', 'Azua de Compostela', [{ categoria: 'C1', pct: 0 }]);
    await med('Dr. Cuatro Ejemplo', 'Azua de Compostela', [{ categoria: 'C1', pct: 80 }], { estadoManual: 'suspendido' });
    await med('Dr. Cerrado Ejemplo', 'Azua de Compostela', [{ categoria: 'C1', pct: 80 }], { estadoManual: 'cerrado' });
    const rep = await data.insert('reportesVentas', { periodo: '2026-12', version: 1, estado: 'publicado', resumen: {} });
    await data.insert('reportesVentasLineas', { reporteId: rep.id, territorioId: t1.id, codigo: 'T1', netaEtica: 50000, netaVendedor: 60000 });
    await data.insert('reportesVentasLineas', { reporteId: rep.id, territorioId: t2.id, codigo: 'T2', netaEtica: 30000, netaVendedor: 35000 });

    // Solo la gestión entra a la configuración (allí está el paquete salarial).
    assert.equal((await call('GET', '/api/metas-etapas', null, vis.t)).status, 403);
    const l = await call('GET', '/api/metas-etapas', null, ger.t);
    assert.equal(l.status, 200);
    assert.deepEqual(l.body.items.map((x) => x.posicion).sort(), ['PVC', 'Visitador']);
    assert.deepEqual(l.body.config.medicamentos.map((m) => [m.nombre, m.pct]), [['Ciprosay', 50], ['Zitrosay', 50]], 'los del Excel que están en el catálogo');
    assert.equal((await call('POST', `/api/metas-etapas/representante/${vis.u.id}`, { medicosAporte: 2.5, paqueteSalarial: 40000, etapa: 1 }, ger.t)).status, 422);
    assert.equal((await call('POST', `/api/metas-etapas/representante/${pro.u.id}`, { medicosAporte: 2, paqueteSalarial: 40000, etapa: 1 }, ger.t)).status, 404, 'la promotora no tiene meta propia');
    await call('POST', `/api/metas-etapas/representante/${vis.u.id}`, { medicosAporte: 2, paqueteSalarial: '40,000', etapa: 1 }, ger.t);
    const g = await call('POST', `/api/metas-etapas/representante/${pvc.u.id}`, { medicosAporte: 13, paqueteSalarial: 65000, etapa: 1 }, ger.t);
    // % del máximo: Dr. Uno C1 al 50 % (20,000) + C2 al 20 % (4,000); Dr. Dos C3 al 30 % (3,000) → 27,000 + paquete 40,000; PVC 65,000.
    assert.deepEqual(g.body.totales.etapas, [132000, 159000, 186000]);
    assert.deepEqual(g.body.categorias.map((c) => [c.id, c.monto, c.rangos.length]), [['C1', 40000, 4], ['C2', 20000, 4], ['C3', 10000, 4]]);
    const iv = g.body.items.find((x) => x.representanteId === vis.u.id);
    assert.deepEqual([iv.medicos.total, iv.medicos.activos, iv.medicos.inactivos, iv.medicos.porCategoria], [4, 2, 2, { C1: 1, C2: 1, C3: 1 }], 'el cerrado no cuenta; suspendido y 0 % son inactivos');
    assert.deepEqual(iv.marcas.map((m) => [m.id, m.logrado]), [['equilibrio', false], ['minimo', false], ['etapa1', false], ['etapa2', false], ['etapa3', false]]);
    assert.equal(iv.venta, 50000);
    assert.equal((await call('POST', '/api/metas-etapas/reglas', { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [{ medicamentoId: cipro.id, pct: 90 }] }, ger.t)).status, 422);
    assert.equal((await call('POST', '/api/metas-etapas/reglas', { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [{ medicamentoId: cipro.id, pct: 100 }] }, vis.t)).status, 403);
    assert.equal((await call('POST', '/api/metas-etapas/reglas', { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [{ medicamentoId: cipro.id, pct: 100 }] }, ger.t)).status, 200);

    // El visitador: su meta, sus marcas y su venta (neta ética de su territorio); sin el paquete salarial.
    const v = (await call('GET', '/api/metas-etapas/vista', null, vis.t)).body;
    // 1ra etapa = 40,000 + Dr. Uno (20,000 + 4,000) + Dr. Dos (3,000); 2da y 3ra: el aporte × 2 y × 3.
    assert.deepEqual([v.tipo, v.meta, v.etapas, v.venta, v.equilibrio, v.minimo], ['propia', 67000, [67000, 94000, 121000], 50000, 111111.11, 400000]);
    assert.equal(v.ritmo.porDiaQueda, 1062.5, '17,000 ÷ 16 días');
    assert.deepEqual(v.medicamentos.map((m) => [m.nombre, m.unidades]), [['Ciprosay', 29]]);
    const azua = v.zona.provincias[0];
    assert.deepEqual(azua.lugares.map((l) => [l.municipio, l.tandas, l.medicos, l.etapas[0]]), [['Azua de Compostela', 3, 1, 54000], ['Padre Las Casas', 1, 1, 13000]]);
    assert.equal(azua.base, null, 'la base (parte del salario) solo la ve la gestión');
    assert.doesNotMatch(JSON.stringify(v), /paqueteSalarial|40000(?!\d)/);
    const vg = (await call('GET', `/api/metas-etapas/vista?representante=${vis.u.id}`, null, ger.t)).body;
    assert.equal(vg.zona.provincias[0].base, 40000);
    // Un visitador no ve la meta de otro.
    assert.equal((await call('GET', `/api/metas-etapas/vista?representante=${pvc.u.id}`, null, vis.t)).status, 403);
    // La promotora tiene la meta del visitador de su zona; el vendedor suma las dos zonas.
    const p = (await call('GET', '/api/metas-etapas/vista', null, pro.t)).body;
    assert.deepEqual([p.tipo, p.meta, p.venta], ['suma', 67000, 50000]);
    assert.deepEqual(p.zonas[0].marcas.map((m) => [m.id, m.meta]), [['equilibrio', null], ['minimo', null], ['etapa1', 67000], ['etapa2', 94000], ['etapa3', 121000]], 'mismas marcas, sin los montos del salario');
    assert.equal(p.zonas[0].zona.provincias[0].lugares[0].minimo, null);
    assert.equal(p.equilibrio, undefined); assert.equal(p.minimo, undefined);
    const s = (await call('GET', '/api/metas-etapas/vista', null, ven.t)).body;
    assert.deepEqual([s.meta, s.etapas, s.venta], [132000, [132000, 159000, 186000], 95000]);
    assert.deepEqual(s.zonas.map((z) => z.nombre), ['vis Ejemplo', 'pvc Ejemplo']);
    assert.doesNotMatch(JSON.stringify(s), /paquete|medicosAporte|"base":\d|111111|400000|180555|650000/);
    // Configuración de metas: la meta base de cada territorio sale de Metas por etapas; solo el reajuste es manual.
    const cm = (await call('GET', '/api/desempeno/metas?periodo=2026-12', null, ger.t)).body;
    assert.equal(cm.automatica, true);
    assert.deepEqual(cm.items.map((i) => [i.codigo, i.metaBase]), [['T1', 67000], ['T2', 65000]]);
    assert.equal(cm.general, 132000);
    assert.deepEqual(cm.items[0].reps.map((r) => [r.nombre, r.monto]), [['vis Ejemplo', 67000]]);
    const gm = await call('POST', '/api/desempeno/metas', { periodo: '2026-12', motivo: 'Reajuste de prueba', metas: [{ territorioId: t1.id, metaBase: 1, reajuste: 5000 }, { territorioId: t2.id, metaBase: 1, reajuste: 0 }] }, ger.t);
    assert.equal(gm.status, 200);
    assert.deepEqual(gm.body.items.map((i) => [i.codigo, i.metaBase, i.meta]), [['T1', 67000, 72000], ['T2', 65000, 65000]], 'la base escrita se ignora: manda Metas por etapas');
    // La gestión ve "como lo ve" cada uno.
    assert.equal((await call('GET', `/api/metas-etapas/vista?representante=${ven.u.id}`, null, ger.t)).body.meta, 132000);
  } finally { server.close(); }
});

test('reglas: se aceptan más de 12 medicamentos si suman 100 %', async () => {
  const { validarConfig } = await import('../src/metas-etapas.js');
  const cat = Array.from({ length: 15 }, (_, i) => ({ id: `m${i}`, nombre: `Ejemplo ${i}`, activo: true, precio: 100 }));
  const medicamentos = cat.map((m, i) => ({ medicamentoId: m.id, pct: i < 10 ? 7 : 6 }));
  const r = validarConfig({ porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos }, cat);
  assert.equal(r.medicamentos.length, 15);
});
