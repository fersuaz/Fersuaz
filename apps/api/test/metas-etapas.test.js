import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { calcularMeta, unidadesPorMedicamento, ritmo, diasLaborablesQuedan, validarConfig, CONFIG_INICIAL } from '../src/metas-etapas.js';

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
    assert.deepEqual(g.body.totales.etapas, [705000, 1305000, 1905000]);
    assert.equal((await call('POST', '/api/metas-etapas/reglas', { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [{ medicamentoId: cipro.id, pct: 90 }] }, ger.t)).status, 422);
    assert.equal((await call('POST', '/api/metas-etapas/reglas', { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [{ medicamentoId: cipro.id, pct: 100 }] }, vis.t)).status, 403);
    assert.equal((await call('POST', '/api/metas-etapas/reglas', { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [{ medicamentoId: cipro.id, pct: 100 }] }, ger.t)).status, 200);

    // El visitador: su meta, sus marcas y su venta (neta ética de su territorio); sin el paquete salarial.
    const v = (await call('GET', '/api/metas-etapas/vista', null, vis.t)).body;
    assert.deepEqual([v.tipo, v.meta, v.etapas, v.venta, v.equilibrio, v.minimo], ['propia', 120000, [120000, 200000, 280000], 50000, 111111.11, 400000]);
    assert.equal(v.ritmo.porDiaQueda, 4375, '70,000 ÷ 16 días');
    assert.deepEqual(v.medicamentos.map((m) => [m.nombre, m.unidades]), [['Ciprosay', 51]]);
    assert.doesNotMatch(JSON.stringify(v), /paqueteSalarial|40000(?!\d)/);
    // Un visitador no ve la meta de otro.
    assert.equal((await call('GET', `/api/metas-etapas/vista?representante=${pvc.u.id}`, null, vis.t)).status, 403);
    // La promotora tiene la meta del visitador de su zona; el vendedor suma las dos zonas.
    const p = (await call('GET', '/api/metas-etapas/vista', null, pro.t)).body;
    assert.deepEqual([p.tipo, p.meta, p.venta], ['suma', 120000, 50000]);
    assert.equal(p.equilibrio, undefined); assert.equal(p.minimo, undefined);
    const s = (await call('GET', '/api/metas-etapas/vista', null, ven.t)).body;
    assert.deepEqual([s.meta, s.etapas, s.venta], [705000, [705000, 1305000, 1905000], 95000]);
    assert.deepEqual(s.zonas.map((z) => z.nombre), ['pvc Ejemplo', 'vis Ejemplo']);
    assert.doesNotMatch(JSON.stringify(s), /paquete|equilibrio|minimo|medicosAporte/);
    // La gestión ve "como lo ve" cada uno.
    assert.equal((await call('GET', `/api/metas-etapas/vista?representante=${ven.u.id}`, null, ger.t)).body.meta, 705000);
  } finally { server.close(); }
});
