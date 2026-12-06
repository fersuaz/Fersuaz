import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('supervisor: la gerencia le asigna su equipo; ve y revisa solo lo de su equipo; sin equipo ve todo', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const ph = await hashPassword('clave123456');
  const login = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  try {
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: ph, role: 'gerencia' });
    const sup = await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    const a = await store.createUser({ fullName: 'Rep Uno', email: 'a@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
    const b = await store.createUser({ fullName: 'Rep Dos', email: 'b@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
    const ra = await data.insert('recetas', { cargadoPor: a.id, promotoraId: a.id, fecha: '2026-12-01', provincia: 'La Vega', municipio: 'La Vega', items: [], estado: 'pendiente' });
    const rb = await data.insert('recetas', { cargadoPor: b.id, promotoraId: b.id, fecha: '2026-12-01', provincia: 'La Vega', municipio: 'La Vega', items: [], estado: 'pendiente' });
    const vb = await data.insert('vouchers', { registradoPor: b.id, fecha: '2026-12-01', items: [], total: 0, estado: 'pendiente' });
    const tg = await login('g@x.do'); const ts = await login('s@x.do'); const ta = await login('a@x.do');

    // Sin equipo: ve todo.
    assert.equal((await call('GET', '/api/recetas?estado=pendiente', null, ts)).body.items.length, 2);
    // Solo administración o gerencia asignan.
    assert.equal((await call('POST', '/api/equipo/asignar', { representanteId: a.id, supervisorId: sup.id }, ts)).status, 403);
    assert.equal((await call('POST', '/api/equipo/asignar', { representanteId: a.id, supervisorId: a.id }, tg)).status, 422, 'debe ser supervisor');
    assert.equal((await call('POST', '/api/equipo/asignar', { representanteId: a.id, supervisorId: sup.id }, tg)).status, 200);
    const org = (await call('GET', '/api/equipo', null, tg)).body;
    assert.deepEqual([org.supervisores[0].equipo.map((x) => x.nombre), org.sinSupervisor.map((x) => x.nombre)], [['Rep Uno'], ['Rep Dos']]);

    // Con equipo: solo lo de Rep Uno.
    assert.deepEqual((await call('GET', '/api/recetas?estado=pendiente', null, ts)).body.items.map((r) => r.id), [ra.id]);
    assert.equal((await call('POST', `/api/recetas/${rb.id}/rechazar`, { motivo: 'No es de su equipo' }, ts)).status, 403);
    assert.equal((await call('POST', `/api/vouchers/${vb.id}/aprobar`, {}, ts)).status, 403);
    assert.equal((await call('GET', '/api/vouchers?estado=pendiente', null, ts)).body.items.length, 0);
    // La gerencia sigue viendo todo.
    assert.equal((await call('GET', '/api/recetas?estado=pendiente', null, tg)).body.items.length, 2);

    const eq = (await call('GET', '/api/equipo/mio?mes=2026-12', null, ts)).body;
    assert.deepEqual([eq.items.length, eq.items[0].nombre, eq.items[0].recetas.pendientes], [1, 'Rep Uno', 1]);
    assert.equal((await call('GET', '/api/equipo/mio', null, ta)).status, 403);

    const pr = (await call('GET', '/api/por-revisar', null, ts)).body;
    assert.equal(pr.conEquipo, true); assert.equal(pr.items.find((x) => x.id === 'recetas').cantidad, 1);
    assert.ok(!pr.items.some((x) => x.id === 'cuentas'), 'el supervisor no aprueba cuentas aquí');
    const prg = (await call('GET', '/api/por-revisar', null, tg)).body;
    assert.equal(prg.items.find((x) => x.id === 'recetas').cantidad, 2);
    assert.equal((await call('GET', '/api/por-revisar', null, ta)).status, 403);
    // Quitar el supervisor: vuelve a ver todo.
    await call('POST', '/api/equipo/asignar', { representanteId: a.id, supervisorId: '' }, tg);
    assert.equal((await call('GET', '/api/recetas?estado=pendiente', null, ts)).body.items.length, 2);
  } finally { server.close(); }
});
