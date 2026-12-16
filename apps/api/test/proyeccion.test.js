import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { calcularProyeccion, periodoBase, proyectar } from '../src/proyeccion.js';

test('proyección: período base y horizontes', () => {
  assert.deepEqual(periodoBase({ base: 'mes', mes: '2026-12', hoy: '2026-12-16' }), { ini: '2026-12-01', fin: '2026-12-16', dias: 16 }, 'mes en curso: hasta hoy');
  assert.deepEqual(periodoBase({ base: 'mes', mes: '2026-11', hoy: '2026-12-16' }), { ini: '2026-11-01', fin: '2026-11-30', dias: 30 });
  assert.deepEqual(periodoBase({ base: '30', hoy: '2026-12-16' }), { ini: '2026-11-17', fin: '2026-12-16', dias: 30 });
  assert.deepEqual(proyectar(3000, 30), { diaria: 100, semanal: 700, quincenal: 1500, mensual: 3000 });
  assert.deepEqual(proyectar(500, 0), { diaria: 0, semanal: 0, quincenal: 0, mensual: 0 }, 'sin días no proyecta');
});

// Ejemplos de la gerencia, con datos de ejemplo.
test('proyección: ejemplo 1, 100 recetas de 100 cajas de un medicamento a precio de catálogo', () => {
  const precios = new Map([['tio', 50]]); const nombres = new Map([['tio', 'Medicamento Ejemplo']]);
  const recetas = Array.from({ length: 100 }, () => ({ provincia: 'La Vega', municipio: 'La Vega', items: [{ medicamentoId: 'tio', cajas: 100 }] }));
  const r = calcularProyeccion({ recetas, precios, nombres, provincias: ['La Vega', 'Azua'], dias: 30 });
  const lv = r.porProvincia.find((p) => p.provincia === 'La Vega');
  assert.deepEqual([lv.recetas, lv.recetadas, lv.volumenRecetado], [100, 10000, 500000], '10,000 cajas × RD$50');
  assert.equal(lv.potencial.mensual, 500000); assert.equal(lv.seguro.mensual, 0); assert.equal(lv.porVender.mensual, 500000);
  assert.ok(r.porProvincia.some((p) => p.provincia === 'Azua' && p.volumenRecetado === 0), 'todas las provincias, aunque no tengan movimiento');
});

test('proyección: ejemplo 2, se vendió 100 en voucher y se recetó 200: seguro 100, potencial 200, por vender 100', () => {
  const precios = new Map([['m', 10]]); const farmacias = new Map([['f1', { id: 'f1', nombre: 'Farmacia El Sol (ejemplo)', provincia: 'Santiago', municipio: 'Santiago' }]]);
  const recetas = [{ provincia: 'Santiago', municipio: 'Santiago', items: [{ medicamentoId: 'm', cajas: 20 }] }];
  const ventas = [
    { farmaciaId: 'f1', estado: 'aprobado', items: [{ medicamentoId: 'm', cajas: 10, cantidad: 10, monto: 130 }] },
    { farmaciaId: 'f1', estado: 'pendiente', items: [{ medicamentoId: 'm', cajas: 5, cantidad: 5, monto: 65 }] },
  ];
  const stock = (f, m) => (f === 'f1' && m === 'm' ? 4 : null);
  const r = calcularProyeccion({ recetas, ventas, farmacias, precios, provincias: ['Santiago'], dias: 30, stock });
  const s = r.porProvincia[0];
  assert.deepEqual([s.volumenRecetado, s.volumenVendido, s.montoReal], [200, 100, 130], 'a precio de catálogo; el monto real aparte');
  assert.deepEqual([s.seguro.mensual, s.potencial.mensual, s.porVender.mensual], [100, 200, 100]);
  assert.deepEqual([s.seguro.diaria, s.seguro.semanal, s.seguro.quincenal], [3.33, 23.33, 50]);
  assert.equal(s.conversion, 50);
  assert.equal(s.porConfirmar, 65, 'el voucher por revisar no cuenta, se muestra aparte');
  const f = s.farmacias[0];
  assert.equal(f.meds[0].proyeccionMensual, 10); assert.equal(f.meds[0].stock, 4); assert.equal(f.meds[0].reponer, 6, 'venta de 30 días (10) − stock (4)');
  assert.equal(s.medicamentos[0].brechaCajas, 10);
});

test('proyección: API, permisos y filtro por vendedor (clientes de su zona)', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, t) => { const r = await fetch(url + p, { headers: { authorization: `Bearer ${t}` } }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: ph, role: 'gerencia' });
    const ven = await store.createUser({ fullName: 'Vendedor Ejemplo', email: 'v@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Vendedor' });
    await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente' });
    await data.insert('zonas', { representanteId: ven.id, provincias: ['Santiago'], municipios: {}, excluidos: [] });
    const login = async (e) => (await (await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e, password: 'clave123456' }) })).json()).token;
    const [tg, tv, td] = await Promise.all(['g@x.do', 'v@x.do', 'd@x.do'].map(login));
    assert.equal((await call('/api/reportes/territorio/proyeccion?mes=2026-12', td)).status, 403);
    const todo = (await call('/api/reportes/territorio/proyeccion?mes=2026-12', tg)).body;
    assert.equal(todo.porProvincia.length, 32, 'las 32 provincias');
    assert.ok(todo.vendedores.some((x) => x.nombre === 'Vendedor Ejemplo'));
    const delV = (await call(`/api/reportes/territorio/proyeccion?mes=2026-12&vendedor=${ven.id}`, tg)).body;
    assert.deepEqual(delV.porProvincia.map((p) => p.provincia), ['Santiago'], 'solo la zona del vendedor');
    const propio = (await call('/api/reportes/territorio/proyeccion?base=30', tv)).body;
    assert.deepEqual(propio.porProvincia.map((p) => p.provincia), ['Santiago'], 'el representante ve su zona');
    assert.equal((await call('/api/reportes/territorio/proyeccion?base=30&provincia=Azua', tv)).status, 403);
  } finally { server.close(); }
});
