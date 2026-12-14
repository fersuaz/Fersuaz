import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('por asignar: la gestión pone el tipo de aporte de un médico que no lo eligió', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  try {
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'finanzas' });
    const u = await store.createUser({ fullName: 'Médico Ejemplo', email: 'm@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'medico' });
    const med = await data.insert('medicos', { nombre: 'Médico Ejemplo', especialidad: 'Pediatría', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'registro', usuarioId: u.id });
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const tf = (await call('POST', '/api/auth/login', { email: 'f@x.do', password: 'clave123456' })).body.token;
    assert.equal((await call('GET', '/api/aportes/por-asignar', null, tg)).body.items.find((x) => x.id === med.id).elegido, null);
    assert.equal((await call('POST', `/api/aportes/por-asignar/${med.id}/tipo`, { tipo: 'semanal' }, tg)).status, 422);
    assert.equal((await call('POST', `/api/aportes/por-asignar/${med.id}/tipo`, { tipo: 'mensual' }, tf)).status, 403);
    assert.equal((await call('POST', `/api/aportes/por-asignar/${med.id}/tipo`, { tipo: 'mensual' }, tg)).status, 200);
    assert.equal((await call('GET', '/api/aportes/por-asignar', null, tg)).body.items.find((x) => x.id === med.id).elegido, 'mensual');
  } finally { server.close(); }
});
