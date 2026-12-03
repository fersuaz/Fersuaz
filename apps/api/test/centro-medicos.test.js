import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { medicosDeFilas } from '../src/centro-medicos.js';

test('médicos de un archivo: con encabezado o fila por fila, sin títulos ni repetidos', () => {
  assert.deepEqual(medicosDeFilas([['Listado de médicos'], ['Nombre', 'Especialidad'], ['Dra. Ana Ejemplo Pérez', 'Pediatra'], ['Juan Ejemplo Gómez', 'Cardiología'], ['Dra. Ana Ejemplo Pérez', 'Pediatría']]),
    [{ nombre: 'Ana Ejemplo Pérez', especialidad: 'Pediatría' }, { nombre: 'Juan Ejemplo Gómez', especialidad: 'Cardiología' }]);
  assert.deepEqual(medicosDeFilas([['HOSPITAL EJEMPLO DE MAO'], ['Dr. Luis Ejemplo Rosa', 'Ginecología'], ['María Ejemplo Cruz - Medicina interna'], ['Teléfono 809-555-0000']]).map((m) => [m.nombre, m.especialidad]),
    [['Luis Ejemplo Rosa', 'Ginecología y obstetricia'], ['María Ejemplo Cruz', 'Medicina interna']]);
});

test('médicos de un centro: ver, agregar sin duplicar, ligar los de otro lugar y permisos', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role, extra = {}) => { await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token; };
    const adm = await mk('adm', 'administrador'); const rep = await mk('rep', 'representante', { position: 'Visitador' }); const dep = await mk('dep', 'dependiente');
    const h1 = await data.insert('establecimientos', { tipo: 'hospital', nombre: 'Hospital Ejemplo de Mao', provincia: 'Valverde', municipio: 'Mao', estado: 'validado' });
    const h2 = await data.insert('establecimientos', { tipo: 'clinica', nombre: 'Clínica Ejemplo Mao', provincia: 'Valverde', municipio: 'Mao', estado: 'validado' });
    const r = await call('POST', `/api/establecimientos/${h1.id}/medicos`, { filas: [{ nombre: 'Ana Ejemplo Pérez', especialidad: 'Pediatría' }, { nombre: 'Juan Ejemplo Gómez', especialidad: 'Cardiología' }] }, adm);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.creados, r.body.total], [2, 2]);
    assert.equal((await call('POST', `/api/establecimientos/${h1.id}/medicos`, { filas: [{ nombre: 'Ana Ejemplo Pérez', especialidad: 'Pediatría' }] }, adm)).body.yaEstaban, 1, 'no duplica');
    // La misma médica también trabaja en la clínica: se liga sin perder el hospital.
    const l = (await call('POST', `/api/establecimientos/${h2.id}/medicos`, { filas: [{ nombre: 'Ana Ejemplo Pérez', especialidad: 'Pediatría' }] }, adm)).body;
    assert.deepEqual([l.ligados, l.total], [1, 1]);
    assert.equal((await call('GET', `/api/establecimientos/${h1.id}/medicos`, null, rep)).body.total, 2, 'sigue en el hospital');
    assert.deepEqual((await call('GET', `/api/establecimientos/medicos/conteos?ids=${h1.id},${h2.id}`, null, rep)).body.items, { [h1.id]: 2, [h2.id]: 1 });
    // El representante ve pero no agrega; la dependiente no ve.
    assert.equal((await call('POST', `/api/establecimientos/${h1.id}/medicos`, { filas: [{ nombre: 'Otro Ejemplo Uno' }] }, rep)).status, 403);
    assert.equal((await call('GET', `/api/establecimientos/${h1.id}/medicos`, null, dep)).status, 403);
    // Archivo CSV: vista previa con los que ya están.
    const csv = Buffer.from('Nombre,Especialidad\nAna Ejemplo Pérez,Pediatría\nLuis Ejemplo Rosa,Ginecología\n').toString('base64');
    const v = (await call('POST', `/api/establecimientos/${h1.id}/medicos/leer`, { archivo: { nombre: 'medicos.csv', base64: csv } }, adm)).body;
    assert.deepEqual(v.filas.map((f) => [f.nombre, f.especialidad, f.enCentro]), [['Ana Ejemplo Pérez', 'Pediatría', true], ['Luis Ejemplo Rosa', 'Ginecología y obstetricia', false]]);
  } finally { server.close(); }
});
