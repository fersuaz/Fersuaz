import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';

test('registro del médico: el lugar que no estaba se guarda al agregarlo, sin duplicar, y sale para el próximo médico', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, h = {}) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...h }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mal = await call('POST', '/api/publico/establecimientos', { nombre: 'X', provincia: 'Espaillat', municipio: 'Moca' });
    assert.equal(mal.status, 422); assert.ok(mal.body.fields.nombre);
    assert.equal((await call('POST', '/api/publico/establecimientos', { nombre: 'Clínica Ejemplo', provincia: 'Espaillat', municipio: 'Inventado' })).status, 422);

    const a = await call('POST', '/api/publico/establecimientos', { nombre: 'Centro Médico Ejemplo', tipo: 'clinica', provincia: 'Espaillat', municipio: 'Moca' });
    assert.equal(a.status, 201, JSON.stringify(a.body)); assert.equal(a.body.nuevo, true);
    const est = await data.get('establecimientos', a.body.item.id);
    assert.deepEqual([est.estado, est.fuente], ['pendiente', 'registro'], 'queda pendiente de validar');

    // Otro médico lo escribe igual (otras mayúsculas y tildes): se usa el mismo.
    const b = await call('POST', '/api/publico/establecimientos', { nombre: 'centro medico  EJEMPLO', tipo: 'hospital', provincia: 'Espaillat', municipio: 'Moca' });
    assert.equal(b.status, 200); assert.equal(b.body.item.id, a.body.item.id); assert.equal(b.body.nuevo, false);
    assert.equal((await data.list('establecimientos')).length, 1);

    // El próximo médico lo ve en la lista de su zona.
    const lista = (await call('GET', '/api/publico/establecimientos?provincia=Espaillat&municipio=Moca')).body.items;
    assert.deepEqual(lista.map((x) => x.nombre), [est.nombre]);

    // Al crear la cuenta con el mismo lugar escrito, tampoco se duplica.
    const reg = await call('POST', '/api/auth/register', { fullName: 'Ana Ejemplo', email: 'ana@x.do', phone: '8095550000', password: 'clave123456', role: 'medico', acceptsPrivacy: true, acceptsTerms: true, aporteTipo: 'rango', especialidad: 'Medicina general', lugares: [{ nombre: 'Centro Médico Ejemplo', tipo: 'clinica', provincia: 'Espaillat', municipio: 'Moca' }] });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    assert.equal((await data.list('establecimientos')).length, 1);

    // Tope por dirección: 15 lugares nuevos por hora.
    for (let i = 0; i < 14; i++) assert.equal((await call('POST', '/api/publico/establecimientos', { nombre: `Consultorio Ejemplo ${i}`, provincia: 'Espaillat', municipio: 'Moca' }, { 'x-forwarded-for': '10.0.0.9' })).status, 201);
    assert.equal((await call('POST', '/api/publico/establecimientos', { nombre: 'Consultorio Ejemplo 14', provincia: 'Espaillat', municipio: 'Moca' }, { 'x-forwarded-for': '10.0.0.9' })).status, 201);
    assert.equal((await call('POST', '/api/publico/establecimientos', { nombre: 'Consultorio Ejemplo 15', provincia: 'Espaillat', municipio: 'Moca' }, { 'x-forwarded-for': '10.0.0.9' })).status, 429);
  } finally { server.close(); }
});
