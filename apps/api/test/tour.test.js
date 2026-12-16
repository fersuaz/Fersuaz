import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

// Datos de ejemplo. Cada persona pausa o reactiva su propio tour; no toca el de nadie más.
test('tour: sale por defecto, cada persona lo pausa o lo reactiva para sí misma', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Rep Ejemplo', email: 'r@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
    const tr = (await call('POST', '/api/auth/login', { email: 'r@x.do', password: 'clave123456' })).body.token;
    const tf = (await call('POST', '/api/auth/login', { email: 'f@x.do', password: 'clave123456' })).body.token;
    assert.equal((await call('GET', '/api/tour')).status, 401);
    assert.deepEqual((await call('GET', '/api/tour', null, tr)).body, { pausado: false, version: null }, 'por defecto se muestra');
    assert.equal((await call('POST', '/api/tour', { pausado: 'si' }, tr)).status, 422);
    assert.deepEqual((await call('POST', '/api/tour', { pausado: true, version: 1 }, tr)).body, { pausado: true, version: 1 });
    assert.equal((await call('GET', '/api/tour', null, tr)).body.pausado, true);
    assert.equal((await call('GET', '/api/tour', null, tf)).body.pausado, false, 'no cambia el de otra persona');
    await call('POST', '/api/tour', { pausado: false, version: 1 }, tr);
    assert.equal((await call('GET', '/api/tour', null, tr)).body.pausado, false, 'se puede reactivar');
    assert.equal((await data.list('configuracion')).filter((c) => c.clave.startsWith('tour:')).length, 1, 'una sola fila por persona');
  } finally { server.close(); }
});
