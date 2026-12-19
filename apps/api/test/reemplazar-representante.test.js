import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('reemplazar representante: cuenta temporal, la zona y el historial pasan, la vieja queda de baja definitiva', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Admin Ejemplo', email: 'adm@x.do', status: 'activo', passwordHash: ph, role: 'administrador' });
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'ger@x.do', status: 'activo', passwordHash: ph, role: 'gerencia' });
    const viejo = await store.createUser({ fullName: 'Rep Ejemplo Viejo', email: 'viejo@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
    const adm = (await call('POST', '/api/auth/login', { email: 'adm@x.do', password: 'clave123456' })).body.token;
    const ger = (await call('POST', '/api/auth/login', { email: 'ger@x.do', password: 'clave123456' })).body.token;
    const zona = await data.insert('zonas', { representanteId: viejo.id, provincias: ['Santiago'], municipios: {}, cartera: { medicos: [{ medicoId: 'm1' }] } });
    const receta = await data.insert('recetas', { promotoraId: viejo.id, fecha: '2026-11-03', estado: 'aprobada', items: [] });
    await data.insert('planDias', { representanteId: viejo.id, diasDentro: 15, diasFuera: 5 });
    await data.insert('perfiles', { representanteId: viejo.id, residencia: { provincia: 'Santiago', municipio: 'Santiago' } });
    const pasado = await data.insert('cronogramas', { representanteId: viejo.id, fecha: '2026-01-05', estado: 'aprobado' });
    const futuro = await data.insert('cronogramas', { representanteId: viejo.id, fecha: '2099-01-05', estado: 'aprobado' });
    const jornada = await data.insert('jornadas', { representanteId: viejo.id, cronogramaId: pasado.id, fecha: '2026-01-05', estado: 'cerrada' });
    const presupuesto = await data.insert('presupuestos', { representanteId: viejo.id, mes: '2026-11' });

    assert.equal((await call('POST', `/api/representantes/${viejo.id}/reemplazar`, {}, ger)).status, 403, 'solo la administración');
    const r = (await call('POST', `/api/representantes/${viejo.id}/reemplazar`, { motivo: 'Ya no trabaja' }, adm));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.usuario, /^repsantiago/); assert.ok(r.body.claveTemporal);
    const nuevoId = r.body.nuevo.id;
    assert.equal((await data.get('zonas', zona.id)).representanteId, nuevoId);
    assert.equal((await data.get('recetas', receta.id)).promotoraId, nuevoId);
    assert.equal((await data.list('planDias', { representanteId: nuevoId })).length, 1);
    assert.equal((await data.list('perfiles', { representanteId: nuevoId })).length, 1);
    assert.equal((await data.get('cronogramas', futuro.id)).representanteId, nuevoId);
    assert.equal((await data.get('cronogramas', pasado.id)).representanteId, viejo.id, 'lo trabajado se queda con la persona');
    assert.equal((await data.get('jornadas', jornada.id)).representanteId, viejo.id, 'las jornadas con viáticos no se reasignan');
    assert.equal((await data.get('presupuestos', presupuesto.id)).representanteId, viejo.id);
    assert.equal((await store.findUserById(viejo.id)).status, 'inactivo');
    assert.equal((await call('GET', '/api/representantes/inactivos', null, adm)).body.items.length, 0, 'no sale entre los dados de baja');
    assert.equal((await call('POST', `/api/representantes/${viejo.id}/reactivar`, null, adm)).status, 409);
    assert.notEqual((await call('POST', '/api/auth/login', { email: 'viejo@x.do', password: 'clave123456' })).status, 200, 'la cuenta vieja no entra');

    // Primera entrada: pone su nombre, su correo y su contraseña.
    const t = (await call('POST', '/api/auth/login', { email: r.body.usuario, password: r.body.claveTemporal })).body.token;
    assert.ok(t);
    let c = await call('POST', '/api/auth/cambiar-clave', { actual: r.body.claveTemporal, nueva: 'MiClaveNueva2026' }, t);
    assert.equal(c.status, 422); assert.ok(c.body.fields.correo); assert.ok(c.body.fields.nombre);
    c = await call('POST', '/api/auth/cambiar-clave', { actual: r.body.claveTemporal, nueva: 'MiClaveNueva2026', correo: 'nuevo@ejemplo.do', nombre: 'Ejemplo Nuevo Rep' }, t);
    assert.equal(c.status, 200, JSON.stringify(c.body));
    const u = await store.findUserById(nuevoId);
    assert.equal(u.email, 'nuevo@ejemplo.do'); assert.equal(u.fullName, 'Ejemplo Nuevo Rep'); assert.equal(u.debeCambiarClave, false);

    // Con uno que ya existe: su zona se suma.
    const otro = await store.createUser({ fullName: 'Rep Ejemplo Dos', email: 'dos@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
    await data.insert('zonas', { representanteId: otro.id, provincias: ['Puerto Plata'], municipios: {}, cartera: { medicos: [{ medicoId: 'm2' }] } });
    const r2 = await call('POST', `/api/representantes/${otro.id}/reemplazar`, { nuevoId }, adm);
    assert.equal(r2.status, 200, JSON.stringify(r2.body)); assert.equal(r2.body.claveTemporal, undefined);
    const z = (await data.list('zonas', { representanteId: nuevoId }))[0];
    assert.deepEqual(z.provincias.sort(), ['Puerto Plata', 'Santiago']);
    assert.equal(z.cartera.medicos.length, 2);
  } finally { server.close(); }
});
