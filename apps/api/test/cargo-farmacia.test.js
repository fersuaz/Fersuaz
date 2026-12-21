import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('cargo en la farmacia: la administración pasa una dependiente a encargado y vuelve; nadie más puede', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Admin Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: ph, role: 'administrador' });
    await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    const dep = await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', position: 'Dependiente' });
    const rep = await store.createUser({ fullName: 'Rep Ejemplo', email: 'r@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
    const tok = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
    const ta = await tok('a@x.do'); const ts = await tok('s@x.do'); const td = await tok('d@x.do');
    assert.equal((await call('POST', `/api/usuarios/${dep.id}/cargo`, { cargo: 'Encargado' }, ts)).status, 403, 'supervisión no');
    assert.equal((await call('POST', `/api/usuarios/${dep.id}/cargo`, { cargo: 'Encargado' }, td)).status, 403, 'ella misma no');
    assert.equal((await call('POST', `/api/usuarios/${rep.id}/cargo`, { cargo: 'Encargado' }, ta)).status, 404, 'solo cuentas de farmacia');
    assert.equal((await call('POST', `/api/usuarios/${dep.id}/cargo`, { cargo: 'Jefe' }, ta)).status, 422);
    const r = await call('POST', `/api/usuarios/${dep.id}/cargo`, { cargo: 'Encargado' }, ta);
    assert.equal(r.status, 200); assert.equal(r.body.item.cargo, 'Encargado');
    assert.equal((await store.findUserById(dep.id)).position, 'Encargado');
    assert.ok((await data.list('notificaciones', { usuarioId: dep.id })).some((x) => /encargado/.test(x.titulo)));
    const lista = (await call('GET', '/api/usuarios/dependientes', null, ta)).body.items;
    assert.equal(lista.find((x) => x.id === dep.id).cargo, 'Encargado');
    // Ya como encargado: puede subir reportes (la API lo reconoce por su cargo).
    assert.equal((await call('GET', '/api/auth/me', null, await tok('d@x.do'))).body.user.position, 'Encargado');
    assert.equal((await call('POST', `/api/usuarios/${dep.id}/cargo`, { cargo: 'Dependiente' }, ta)).body.item.cargo, 'Dependiente');
    assert.equal((await store.findUserById(dep.id)).position, 'Dependiente');
  } finally { server.close(); }
});
