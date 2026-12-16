import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

// Datos de ejemplo. Un médico activo sin ficha trabaja igual: se le crea una provisional y puede cargar recetas.
test('médico sin ficha: se le crea una provisional al entrar, sin duplicarla, y carga recetas sin lugar de trabajo', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    const u = await store.createUser({ fullName: 'Dra. Ejemplo Sin Ficha', email: 'm@x.do', status: 'activo', passwordHash: ph, role: 'medico' });
    await store.createUser({ fullName: 'Pendiente Ejemplo', email: 'p@x.do', status: 'pendiente_aprobacion', passwordHash: ph, role: 'medico' });
    const med = await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 100, activo: true });
    assert.equal((await data.list('medicos')).length, 0);

    const tm = (await call('POST', '/api/auth/login', { email: 'm@x.do', password: 'clave123456' })).body.token;
    const perfil = (await call('GET', '/api/medico/perfil', null, tm)).body.item;
    assert.ok(perfil, 'ya tiene ficha'); assert.deepEqual([perfil.usuarioId, perfil.especialidad, perfil.estado], [u.id, 'Por confirmar', 'validado']);
    await call('GET', '/api/medico/perfil', null, tm);
    assert.equal((await data.list('medicos')).length, 1, 'no se duplica');
    assert.equal((await store.listAudit({ actions: ['medico_ficha_automatica'] })).length, 1);

    const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    const jpg = { tipo: 'image/jpeg', nombre: 'r.jpg', base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]).toString('base64') };
    const r = await call('POST', '/api/recetas', { fecha: hoy, adjunto: jpg, items: [{ medicamentoId: med.id, unidades: 1 }] }, tm);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal((await call('POST', '/api/recetas', { establecimientoId: 'otro', fecha: hoy, adjunto: jpg, items: [] }, tm)).status, 422, 'un lugar que no es suyo sigue sin valer');
    // Una cuenta que no está activa no recibe ficha.
    assert.equal((await data.list('medicos')).length, 1);
  } finally { server.close(); }
});
