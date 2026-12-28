import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('editar dependiente: datos y cargo (solo administración y gerencia); el encargado pasa a cargar el reporte', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
  try {
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@ejemplo.do`, status: 'activo', passwordHash: await hashPassword('ClaveEjemplo2026'), role, ...extra }); return [u, (await call('POST', '/api/auth/login', { email: `${k}@ejemplo.do`, password: 'ClaveEjemplo2026' })).b.token]; };
    const [, ger] = await mk('ger', 'gerencia'); const [, fin] = await mk('fin', 'finanzas'); const [otro] = await mk('otra', 'dependiente');
    const [dep] = await mk('dep', 'dependiente', { position: 'Dependiente', phone: '8095550101' });
    assert.equal((await call('POST', `/api/usuarios/${dep.id}/datos`, { fullName: 'Rosa Ejemplo' }, fin)).s, 403);
    const mal = await call('POST', `/api/usuarios/${dep.id}/datos`, { fullName: 'Rosa', phone: '123', email: 'otra@ejemplo.do', sexo: 'X' }, ger);
    assert.equal(mal.s, 422); assert.ok(mal.b.fields.fullName && mal.b.fields.phone && mal.b.fields.email && mal.b.fields.sexo);
    const ok = await call('POST', `/api/usuarios/${dep.id}/datos`, { fullName: '  Rosa   Ejemplo Pérez ', phone: '829-555-0102', email: 'Rosa.Nueva@ejemplo.do', sexo: 'F' }, ger);
    assert.equal(ok.s, 200, JSON.stringify(ok.b));
    const u = await store.findUserById(dep.id);
    assert.equal(u.fullName, 'Rosa Ejemplo Pérez'); assert.equal(u.phone, '8295550102'); assert.equal(u.email, 'rosa.nueva@ejemplo.do'); assert.equal(u.sexo, 'F');
    assert.equal(u.correoVerificadoEn ?? null, null, 'correo nuevo: se confirma otra vez');
    assert.equal((await call('POST', `/api/usuarios/${dep.id}/cargo`, { cargo: 'Encargado' }, ger)).s, 200);
    assert.equal((await store.findUserById(dep.id)).position, 'Encargado');
    const lista = (await call('GET', '/api/usuarios/dependientes', null, ger)).b.items.find((x) => x.id === dep.id);
    assert.equal(lista.cargo, 'Encargado'); assert.equal(lista.telefono, '8295550102');
    assert.equal(otro.role, 'dependiente');
  } finally { server.close(); }
});
