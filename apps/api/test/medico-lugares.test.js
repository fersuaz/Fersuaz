// El médico cambia, agrega o quita sus centros de trabajo sin la gerencia, pero nunca queda sin ninguno (01/01/2027). Datos de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('médico: cambia, agrega y quita centros; no puede dejar la lista vacía', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const u = await store.createUser({ fullName: 'Dra. Ejemplo', email: 'm@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'medico' });
    const a = await data.insert('establecimientos', { nombre: 'Centro Ejemplo A', tipo: 'clinica', provincia: 'Santo Domingo', municipio: 'Santo Domingo Este', estado: 'validado', fuente: 'manual' });
    const b = await data.insert('establecimientos', { nombre: 'Hospital Ejemplo B', tipo: 'hospital', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'manual' });
    // Especialidad "Por confirmar": no debe frenar el cambio de centro
    await data.insert('medicos', { nombre: 'Ejemplo', especialidad: 'Por confirmar', estado: 'validado', usuarioId: u.id, provincia: a.provincia, municipio: a.municipio,
      lugares: [{ establecimientoId: a.id, nombre: a.nombre, tipo: a.tipo, provincia: a.provincia, municipio: a.municipio }] });
    const t = (await call('POST', '/api/auth/login', { email: 'm@x.do', password: 'clave123456' })).body.token;
    const lugares = async () => (await call('GET', '/api/medico/perfil', null, t)).body.item.lugares.map((l) => l.nombre);

    const vacio = await call('POST', '/api/medico/perfil', { lugares: [] }, t);
    assert.equal(vacio.status, 422); assert.match(vacio.body.fields.lugares, /al menos un centro/);
    assert.deepEqual(await lugares(), ['Centro Ejemplo A'], 'no se quitó');

    // Cambiar el único centro por otro
    assert.equal((await call('POST', '/api/medico/perfil', { lugares: [{ establecimientoId: b.id }] }, t)).status, 200);
    assert.deepEqual(await lugares(), ['Hospital Ejemplo B']);
    const ficha = (await call('GET', '/api/medico/perfil', null, t)).body.item;
    assert.deepEqual([ficha.especialidad, ficha.municipio], ['Por confirmar', 'Moca'], 'la especialidad queda igual; el centro principal cambia');

    // Agregar uno que no está en la lista (queda pendiente de revisar) y luego quitar el primero
    assert.equal((await call('POST', '/api/medico/perfil', { lugares: [{ establecimientoId: b.id }, { nombre: 'Consultorio Ejemplo C', tipo: 'consultorio', provincia: 'Santiago', municipio: 'Santiago de los Caballeros' }] }, t)).status, 200);
    assert.deepEqual(await lugares(), ['Hospital Ejemplo B', 'Consultorio Ejemplo C']);
    assert.equal((await data.list('establecimientos')).find((x) => x.nombre === 'Consultorio Ejemplo C').estado, 'pendiente');
    const c = (await call('GET', '/api/medico/perfil', null, t)).body.item.lugares[1];
    assert.equal((await call('POST', '/api/medico/perfil', { lugares: [{ establecimientoId: c.establecimientoId }] }, t)).status, 200);
    assert.deepEqual(await lugares(), ['Consultorio Ejemplo C']);
  } finally { server.close(); }
});
