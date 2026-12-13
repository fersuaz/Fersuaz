import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('voucher de dependiente: el establecimiento es su farmacia, también en los que ya estaban cargados', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-12T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo Papaterra', provincia: 'Espaillat', municipio: 'Gaspar Hernández', estado: 'validada' });
    const ph = await hashPassword('clave123456');
    const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: f.id });
    await store.createUser({ fullName: 'Admin Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: ph, role: 'administrador' });
    const viejo = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-07-15', estado: 'pendiente', total: 350, items: [], establecimientoId: null });
    const td = (await call('POST', '/api/auth/login', { email: 'd@x.do', password: 'clave123456' })).body.token;
    const ta = (await call('POST', '/api/auth/login', { email: 'a@x.do', password: 'clave123456' })).body.token;
    const nuevo = await call('POST', '/api/vouchers', { fecha: '2026-12-10', foto: { tipo: 'image/jpeg', nombre: 'v.jpg', base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]).toString('base64') }, items: [] }, td);
    assert.equal(nuevo.status, 201, JSON.stringify(nuevo.body));
    const est = (await data.list('establecimientos'))[0];
    assert.deepEqual([est.tipo, est.nombre, est.municipio], ['farmacia', 'Farmacia Ejemplo Papaterra', 'Gaspar Hernández']);
    assert.equal(nuevo.body.item.establecimientoId, est.id);
    const lista = (await call('GET', '/api/vouchers?estado=pendiente', null, ta)).body.items;
    assert.equal(lista.find((v) => v.id === viejo.id).establecimiento, 'Farmacia Ejemplo Papaterra', 'el que estaba cargado se completa');
    assert.equal((await data.list('establecimientos')).length, 1, 'no se duplica');
  } finally { server.close(); }
});
