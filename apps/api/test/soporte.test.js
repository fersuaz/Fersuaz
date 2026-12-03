import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

test('servicio al cliente: tickets por rol, conversación, estados y permisos', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role, extra = {}) => { await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token; };
    const adm = await mk('adm', 'administrador'); const sup = await mk('sup', 'supervisor');
    const dep = await mk('dep', 'dependiente'); const med = await mk('med', 'medico'); const ven = await mk('ven', 'representante', { position: 'Vendedor' });

    assert.equal((await call('POST', '/api/soporte', { categoria: 'x', asunto: '', texto: '' }, dep)).status, 422);
    const t1 = (await call('POST', '/api/soporte', { categoria: 'vouchers', asunto: 'Voucher de ejemplo sin aprobar', texto: 'Lo cargué hace dos días.', adjunto: { tipo: 'image/png', nombre: 'captura.png', base64: PNG } }, dep)).body.item;
    assert.deepEqual([t1.numero, t1.estado, t1.rol, t1.mensajes.length, Boolean(t1.mensajes[0].adjunto)], [1, 'abierto', 'dependiente', 1, true]);
    const t2 = (await call('POST', '/api/soporte', { categoria: 'acceso', asunto: 'No puedo entrar', texto: 'Ejemplo de mensaje.' }, med)).body.item;
    await call('POST', '/api/soporte', { categoria: 'viaticos', asunto: 'Viático de ejemplo', texto: 'Ejemplo.' }, ven);
    assert.equal(t2.numero, 2);

    // Cada uno ve solo lo suyo; la gestión ve todo y filtra por rol y posición.
    assert.equal((await call('GET', '/api/soporte', null, dep)).body.items.length, 1);
    assert.equal((await call(`GET`, `/api/soporte/${t2.id}`, null, dep)).status, 404, 'la dependiente no ve el del médico');
    const g = (await call('GET', '/api/soporte', null, adm)).body;
    assert.equal(g.items.length, 3); assert.equal(g.conteos.pendientes, 3);
    assert.deepEqual(g.roles.map((r) => r.value).sort(), ['dependiente', 'medico', 'representante']);
    assert.equal((await call('GET', '/api/soporte?rol=medico', null, adm)).body.items[0].id, t2.id);
    assert.equal((await call('GET', '/api/soporte?posicion=Vendedor', null, adm)).body.items.length, 1);

    // Supervisión ve pero no responde; la administración responde y la persona ve la respuesta.
    assert.equal((await call('GET', '/api/soporte', null, sup)).body.items.length, 3);
    assert.equal((await call('POST', `/api/soporte/${t1.id}/responder`, { texto: 'Hola' }, sup)).status, 403);
    const r = (await call('POST', `/api/soporte/${t1.id}/responder`, { texto: 'Ya lo revisamos, quedó aprobado.', estado: 'resuelto' }, adm)).body.item;
    assert.deepEqual([r.estado, r.mensajes.length, r.mensajes[1].deGestion], ['resuelto', 2, true]);
    const notif = (await call('GET', '/api/notificaciones', null, dep)).body;
    assert.ok(JSON.stringify(notif).includes('Respuesta a tu ticket 1'));
    // Si responde a uno resuelto, se reabre; puede cerrarlo, pero no ponerlo en proceso.
    assert.equal((await call('POST', `/api/soporte/${t1.id}/responder`, { texto: 'Gracias, pero falta otro.' }, dep)).body.item.estado, 'abierto');
    assert.equal((await call('POST', `/api/soporte/${t1.id}/estado`, { estado: 'en_proceso' }, dep)).status, 403);
    assert.equal((await call('POST', `/api/soporte/${t1.id}/estado`, { estado: 'cerrado' }, dep)).body.item.estado, 'cerrado');
    assert.equal((await call('POST', `/api/soporte/${t1.id}/responder`, { texto: 'otra cosa' }, dep)).status, 409, 'cerrado no se responde');
    // La captura la ve quien la subió y la gestión, nadie más.
    const clave = t1.mensajes[0].adjunto.clave;
    const ver = async (tok) => (await fetch(`${url}/api/adjuntos/${clave}`, { headers: { authorization: `Bearer ${tok}` } })).status;
    assert.deepEqual([await ver(dep), await ver(adm), await ver(med)], [200, 200, 404]);
  } finally { server.close(); }
});
