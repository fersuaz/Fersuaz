import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { precioFarmacia, margenDe, leerMargen, MARGEN_FARMACIA_DEFECTO } from '../src/calculos.js';

test('margen de farmacia: precio = costo × (1 + margen), el del producto manda sobre el general', () => {
  assert.equal(MARGEN_FARMACIA_DEFECTO, 15);
  assert.equal(precioFarmacia(100, 15), 115);
  assert.equal(precioFarmacia(333.33, 15), 383.33);
  assert.equal(precioFarmacia(100, 0), 100);
  assert.equal(precioFarmacia(null, 15), null);
  assert.equal(precioFarmacia(0, 15), null);
  assert.equal(margenDe({ margenFarmacia: null }, 20), 20);
  assert.equal(margenDe({ margenFarmacia: 10 }, 20), 10);
  assert.equal(margenDe({ margenFarmacia: 0 }, 20), 0, 'cero también es un margen propio');
  assert.equal(margenDe({}), 15);
  assert.deepEqual(['15', '12,5', '20%', '', '-1', '301', 'x'].map(leerMargen), [15, 12.5, 20, null, null, null, null]);
});

test('margen de farmacia por API: general configurable, propio por producto y vouchers con el precio en farmacia', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const tok = {};
  try {
    for (const [k, role] of [['ger', 'gerencia'], ['sup', 'supervisor']]) {
      await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role });
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    const caja = await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 200, unidadesPorCaja: 10, activo: true });
    const jarabe = await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 100, activo: true });
    assert.deepEqual((await call('GET', '/api/catalogo/margen', null, tok.sup)).body, { pct: 15, defecto: 15 });
    let lista = (await call('GET', '/api/catalogo/medicamentos', null, tok.sup)).body.items;
    const t1 = lista.find((m) => m.id === caja.id);
    assert.deepEqual([t1.precio, t1.margenAplicado, t1.precioFarmacia, t1.precioFarmaciaUnidad], [200, 15, 230, 23]);
    assert.equal((await call('POST', '/api/catalogo/margen', { pct: 20 }, tok.sup)).status, 403);
    assert.equal((await call('POST', '/api/catalogo/margen', { pct: 400 }, tok.ger)).status, 422);
    assert.equal((await call('POST', '/api/catalogo/margen', { pct: 20 }, tok.ger)).body.pct, 20);
    const r = await call('POST', `/api/catalogo/medicamentos/${jarabe.id}/margen`, { pct: 10 }, tok.ger);
    assert.deepEqual([r.status, r.body.item.margenAplicado, r.body.item.precioFarmacia], [200, 10, 110]);
    lista = (await call('GET', '/api/catalogo/medicamentos', null, tok.sup)).body.items;
    assert.equal(lista.find((m) => m.id === caja.id).precioFarmacia, 240, 'el general cambió a 20 %');
    assert.equal((await call('POST', `/api/catalogo/medicamentos/${jarabe.id}/margen`, { pct: '' }, tok.ger)).body.item.margenAplicado, 20, 'vacío vuelve al general');
    assert.ok(store.audit.some((a) => a.action === 'margen_farmacia_producto'));
    assert.ok(store.audit.some((a) => a.action === 'config_actualizada' && a.entityId === 'margenFarmacia'));
  } finally { server.close(); }
});
