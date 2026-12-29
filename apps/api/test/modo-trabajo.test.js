// Modo trabajo: sesión de 7 días solo mientras esté encendido (29/12/2026). Datos de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('modo trabajo: médico y dependiente; la sesión larga deja de valer al apagarlo', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Dra. Ejemplo', email: 'm@x.do', status: 'activo', passwordHash: ph, role: 'medico' });
    await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', position: 'Dependiente' });
    await store.createUser({ fullName: 'Enc Ejemplo', email: 'e@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', position: 'Encargado' });
    await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    const tok = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
    const tm = await tok('m@x.do');
    assert.equal((await call('GET', '/api/modo-trabajo', null, tm)).body.puede, true);
    const on = await call('POST', '/api/modo-trabajo', { activo: true }, tm);
    assert.equal(on.status, 200); assert.equal(on.body.activo, true);
    const exp = JSON.parse(Buffer.from(on.body.token.split('.')[0], 'base64url').toString()).exp;
    assert.ok(exp - Date.now() / 1000 > 6.9 * 86400, 'dura 7 días');
    assert.equal((await call('GET', '/api/auth/me', null, on.body.token)).status, 200);
    const off = await call('POST', '/api/modo-trabajo', { activo: false }, on.body.token);
    assert.equal(off.body.activo, false);
    assert.equal((await call('GET', '/api/auth/me', null, on.body.token)).status, 401, 'la sesión larga ya no vale');
    assert.equal((await call('GET', '/api/auth/me', null, off.body.token)).status, 200, 'la normal sí');
    assert.equal((await call('POST', '/api/modo-trabajo', { activo: true }, await tok('d@x.do'))).status, 200, 'dependiente');
    assert.equal((await call('POST', '/api/modo-trabajo', { activo: true }, await tok('e@x.do'))).status, 403, 'encargado no');
    assert.equal((await call('POST', '/api/modo-trabajo', { activo: true }, await tok('s@x.do'))).status, 403, 'personal interno no');
  } finally { server.close(); }
});
