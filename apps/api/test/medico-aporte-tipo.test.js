import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('médico sin tipo de aporte lo elige él mismo una vez; con tipo, no lo cambia solo', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
  try {
    await store.createUser({ fullName: 'Liliana Ejemplo', email: 'med@ejemplo.do', status: 'activo', passwordHash: await hashPassword('ClaveEjemplo2026'), role: 'medico' });
    await store.createUser({ fullName: 'Dep Ejemplo', email: 'dep@ejemplo.do', status: 'activo', passwordHash: await hashPassword('ClaveEjemplo2026'), role: 'dependiente' });
    const t = (await call('POST', '/api/auth/login', { email: 'med@ejemplo.do', password: 'ClaveEjemplo2026' })).b.token;
    const td = (await call('POST', '/api/auth/login', { email: 'dep@ejemplo.do', password: 'ClaveEjemplo2026' })).b.token;
    // Sesión: 25 horas para médicos (fotos de recetas durante el día), 8 para los demás.
    const horas = (tk) => Math.round((JSON.parse(Buffer.from(tk.split('.')[0], 'base64url').toString()).exp - Date.now() / 1000) / 3600);
    assert.equal(horas(t), 25); assert.equal(horas(td), 8);
    assert.equal((await call('POST', '/api/medico/aporte-tipo', { tipo: 'mensual' }, td)).s, 403);
    assert.equal((await call('POST', '/api/medico/aporte-tipo', { tipo: 'otro' }, t)).s, 422);
    assert.equal((await call('POST', '/api/medico/aporte-tipo', { tipo: 'mensual' }, t)).b.tipo, 'mensual', 'sin ficha: la crea y guarda el tipo');
    assert.equal((await call('GET', '/api/aportes/mios', null, t)).b.elegido, 'mensual');
    assert.equal((await call('POST', '/api/medico/aporte-tipo', { tipo: 'anual' }, t)).s, 409, 'ya tiene: el cambio lo hace la gerencia');
  } finally { server.close(); }
});
