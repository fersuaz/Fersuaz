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

test('ficha sin lugares pero con centro: al abrir Mi perfil el centro pasa a ser su lugar, ligado a la base', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
  try {
    const mk = async (email) => { const u = await store.createUser({ fullName: 'Medica Ejemplo', email, status: 'activo', passwordHash: await hashPassword('ClaveEjemplo2026'), role: 'medico' }); return [u, (await call('POST', '/api/auth/login', { email, password: 'ClaveEjemplo2026' })).b.token]; };
    // 1) centro que ya está en la base (aunque sin id en la ficha)
    const hosp = await data.insert('establecimientos', { nombre: 'Hospital Ejemplo Bosch', tipo: 'hospital', provincia: 'Santo Domingo', municipio: 'Santo Domingo Este', estado: 'validado', fuente: 'manual' });
    const [u1, t1] = await mk('m1@ejemplo.do');
    await data.insert('medicos', { nombre: 'Medica Ejemplo', usuarioId: u1.id, centro: 'HOSPITAL EJEMPLO BOSCH', provincia: 'Santo Domingo', municipio: 'Por confirmar', estado: 'validado', fuente: 'manual' });
    const p1 = (await call('GET', '/api/medico/perfil', null, t1)).b.item;
    assert.equal(p1.lugares.length, 1); assert.equal(p1.lugares[0].establecimientoId, hosp.id);
    // 2) centro nuevo con provincia y municipio: se agrega a la base como pendiente
    const [u2, t2] = await mk('m2@ejemplo.do');
    await data.insert('medicos', { nombre: 'Medica Ejemplo', usuarioId: u2.id, centro: 'Clinica Ejemplo Nueva', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'manual' });
    const p2 = (await call('GET', '/api/medico/perfil', null, t2)).b.item;
    const e2 = await data.get('establecimientos', p2.lugares[0].establecimientoId);
    assert.equal(e2.estado, 'pendiente'); assert.equal(e2.municipio, 'Moca');
    // 3) sin municipio y sin coincidencia: se muestra el centro igual (sin crear nada)
    const [u3, t3] = await mk('m3@ejemplo.do');
    await data.insert('medicos', { nombre: 'Medica Ejemplo', usuarioId: u3.id, centro: 'Centro Ejemplo Raro', provincia: 'Santo Domingo', municipio: 'Por confirmar', estado: 'validado', fuente: 'manual' });
    const p3 = (await call('GET', '/api/medico/perfil', null, t3)).b.item;
    assert.equal(p3.lugares[0].nombre, 'Centro Ejemplo Raro'); assert.equal(p3.lugares[0].establecimientoId, undefined);
  } finally { server.close(); }
});
