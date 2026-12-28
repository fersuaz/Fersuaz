import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword, } from '../src/security.js';
import { tratamientoPorSexo } from '../src/validation.js';
import { pendientesDe } from '../src/recordatorios.js';

test('tratamiento por sexo: Sr./Sra. y, en médicos, Dr./Dra.', () => {
  assert.deepEqual([tratamientoPorSexo('F'), tratamientoPorSexo('M'), tratamientoPorSexo('F', true), tratamientoPorSexo('M', true), tratamientoPorSexo(null)], ['Sra.', 'Sr.', 'Dra.', 'Dr.', null]);
});

test('sexo: se elige al crear la cuenta, el médico queda Dr./Dra., y se cambia en el perfil; el correo saluda con Sr./Sra.', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const enviados = [];
  const correo = { activo: true, enviar: async (m) => { enviados.push(m); } };
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), correo, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const base = { password: 'clave123456', acceptsPrivacy: true, phone: '8095550101', acceptsTerms: true };
    assert.equal((await call('POST', '/api/auth/register', { ...base, fullName: 'Rosa Ejemplo', email: 'r@x.do', role: 'supervisor', sexo: 'X' })).body.fields.sexo, 'Elige femenino o masculino.');
    const confirmar = async (email) => { await call('POST', '/api/auth/registro/codigo', { email }); const c = enviados.findLast((m) => m.para === email).asunto.slice(0, 6); await call('POST', '/api/auth/registro/verificar', { email, codigo: c }); };
    await confirmar('r@x.do'); await confirmar('a@x.do');
    const sup = await call('POST', '/api/auth/register', { ...base, fullName: 'Rosa Ejemplo', email: 'r@x.do', role: 'dependiente', cargo: 'Dependiente', pharmacy: 'Farmacia Ejemplo', province: 'Espaillat', municipio: 'Moca', sexo: 'f' });
    assert.equal(sup.status, 201, JSON.stringify(sup.body)); assert.equal((await store.findUserById(sup.body.user.id)).sexo, 'F');

    const hosp = await data.insert('establecimientos', { nombre: 'Hospital Ejemplo', tipo: 'hospital', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'manual' });
    const med = await call('POST', '/api/auth/register', { ...base, fullName: 'Ana Ejemplo', email: 'a@x.do', role: 'medico', sexo: 'F', aporteTipo: 'rango', especialidad: 'Medicina general', lugares: [{ establecimientoId: hosp.id }] });
    assert.equal(med.status, 201, JSON.stringify(med.body));
    const ficha = (await data.list('medicos')).find((m) => m.usuarioId === med.body.user.id);
    assert.equal(ficha.tratamiento, 'Dra.');

    // Usuario anterior sin sexo: se le recuerda y lo cambia en Mi cuenta.
    const viejo = await store.createUser({ fullName: 'Juan Ejemplo', email: 'j@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    assert.ok((await pendientesDe(viejo, { data })).some((x) => /Sr\. o Sra\./.test(x)));
    const tj = (await call('POST', '/api/auth/login', { email: 'j@x.do', password: 'clave123456' })).body.token;
    assert.equal((await call('POST', '/api/auth/mis-datos', { sexo: 'Z' }, tj)).status, 422);
    const r = await call('POST', '/api/auth/mis-datos', { sexo: 'M' }, tj);
    assert.deepEqual([r.body.item.sexo, r.body.item.tratamiento], ['M', 'Sr.']);
    assert.ok(!(await pendientesDe(await store.findUserById(viejo.id), { data })).some((x) => /Sr\. o Sra\./.test(x)));

    // El correo de un aviso saluda "Hola Sr. Juan Ejemplo".
    await call('POST', `/api/auth/requests/${med.body.user.id}/aprobar`, {}, tj);
    await new Promise((res) => setTimeout(res, 50));
    assert.ok(enviados.some((m) => m.para === 'a@x.do' && /^Hola (Sra|Dra)\. Ana Ejemplo,/.test(m.texto)), JSON.stringify(enviados.map((m) => m.texto.slice(0, 30))));

    // El médico cambia Dr./Dra. en su perfil y el sexo de la cuenta lo sigue (y al revés).
    await store.updateUser(med.body.user.id, { status: 'activo' });
    const tm = (await call('POST', '/api/auth/login', { email: 'a@x.do', password: 'clave123456' })).body.token;
    const pf = await call('POST', '/api/medico/perfil', { tratamiento: 'Dr.' }, tm); assert.equal(pf.status, 200, JSON.stringify(pf.body));
    assert.equal((await store.findUserById(med.body.user.id)).sexo, 'M');
    await call('POST', '/api/auth/mis-datos', { sexo: 'F' }, tm);
    assert.equal((await data.get('medicos', ficha.id)).tratamiento, 'Dra.');
  } finally { server.close(); }
});
