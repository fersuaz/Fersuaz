import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { enGrupos, enlaceRed } from '../src/marketing.js';

test('grupos de destinatarios', () => {
  const u = (role, position = null, status = 'activo') => ({ role, position, status });
  assert.ok(enGrupos(u('representante', 'Vendedor'), ['rep:Vendedor']));
  assert.ok(!enGrupos(u('representante', 'Visitador'), ['rep:Vendedor']));
  assert.ok(enGrupos(u('representante', 'Visitador'), ['representantes']));
  assert.ok(enGrupos(u('medico'), ['todos']));
  assert.ok(!enGrupos(u('administrador'), ['todos']), 'todos no incluye a la administración');
  assert.ok(!enGrupos(u('dependiente', null, 'inactivo'), ['dependientes']));
});

test('enlaces de redes', () => {
  assert.equal(enlaceRed('whatsapp', '809-555-0000'), 'https://wa.me/18095550000');
  assert.equal(enlaceRed('instagram', 'https://www.instagram.com/ejemplo'), 'https://www.instagram.com/ejemplo');
  assert.equal(enlaceRed('instagram', 'http://instagram.com/x'), null, 'sin https');
  assert.equal(enlaceRed('facebook', 'https://otro-sitio.com/x'), null, 'otro dominio');
  assert.equal(enlaceRed('youtube', ''), '');
});

test('marketing: campañas, revisión médica, banner, redes y documentos legales', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-14T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); const tipo = r.headers.get('content-type') ?? ''; return { status: r.status, tipo, body: tipo.includes('json') ? await r.json() : await r.arrayBuffer() }; };
  try {
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const sup = await mk('sup', 'supervisor');
    const ven = await mk('ven', 'representante', { position: 'Vendedor' }); const vis = await mk('vis', 'representante', { position: 'Visitador' });
    const dep = await mk('dep', 'dependiente');
    const png = { tipo: 'image/png', nombre: 'banner.png', base64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]).toString('base64') };
    // Permisos y validación
    assert.equal((await call('POST', '/api/marketing/campanas', { titulo: 'x' }, sup.t)).status, 403);
    const mal = await call('POST', '/api/marketing/campanas', { titulo: '', mensaje: '', grupos: [], enlace: 'javascript:alert(1)' }, ger.t);
    assert.equal(mal.status, 422); assert.ok(mal.body.fields.titulo && mal.body.fields.mensaje && mal.body.fields.grupos && mal.body.fields.enlace);
    // Campaña de producto para vendedores y dependientes, con banner
    const c = await call('POST', '/api/marketing/campanas', { titulo: 'Ejemplo de lanzamiento', mensaje: 'Texto de ejemplo.', grupos: ['rep:Vendedor', 'dependientes'], tipo: 'producto', banner: png, mostrarBanner: true, bannerHasta: '2026-12-31' }, ger.t);
    assert.equal(c.status, 201, JSON.stringify(c.body)); const id = c.body.item.id;
    assert.equal((await call('POST', `/api/marketing/campanas/${id}/enviar`, {}, ger.t)).status, 409, 'falta la revisión médica');
    assert.equal((await call('POST', `/api/marketing/campanas/${id}`, { titulo: 'Ejemplo de lanzamiento', mensaje: 'Texto de ejemplo.', grupos: ['rep:Vendedor', 'dependientes'], tipo: 'producto', mostrarBanner: true, bannerHasta: '2026-12-31', revisor: 'Dra. Ejemplo' }, ger.t)).status, 200);
    const env = await call('POST', `/api/marketing/campanas/${id}/enviar`, {}, ger.t);
    assert.equal(env.status, 200); assert.equal(env.body.item.total, 2);
    assert.equal((await call('POST', `/api/marketing/campanas/${id}/enviar`, {}, ger.t)).status, 409, 'una sola vez');
    assert.equal((await call('POST', `/api/marketing/campanas/${id}`, { titulo: 'otro', mensaje: 'x', grupos: ['todos'] }, ger.t)).status, 409, 'enviada no se edita');
    // Campana y banner: al vendedor sí, al visitador no
    const nv = (await call('GET', '/api/notificaciones', null, ven.t)).body.items;
    assert.equal(nv[0].titulo, 'Ejemplo de lanzamiento'); assert.equal(nv[0].enlace, `#campana?id=${id}`);
    assert.equal((await call('GET', '/api/notificaciones', null, vis.t)).body.items.length, 0);
    assert.equal((await call('GET', '/api/marketing/mis-banners', null, ven.t)).body.items.length, 1);
    assert.equal((await call('GET', '/api/marketing/mis-banners', null, vis.t)).body.items.length, 0);
    // Lectura: nadie la ha leído; el dependiente la abre y cuenta una sola vez; el visitador no cuenta
    let lec = (await call('GET', `/api/marketing/campanas/${id}/lectura`, null, ger.t)).body.item;
    assert.deepEqual([lec.enviados, lec.leidos, lec.noLeidos, lec.porcentaje], [2, 0, 2, 0]);
    assert.equal((await call('GET', `/api/marketing/campanas/${id}/lectura`, null, sup.t)).status, 403, 'solo administración o gerencia');
    assert.equal((await call('GET', `/api/marketing/campanas/${id}`, null, dep.t)).status, 200);
    assert.equal((await call('GET', `/api/marketing/campanas/${id}`, null, dep.t)).status, 200);
    lec = (await call('GET', `/api/marketing/campanas/${id}/lectura`, null, ger.t)).body.item;
    assert.deepEqual([lec.leidos, lec.noLeidos, lec.porcentaje], [1, 1, 50]);
    assert.equal(lec.leyeron[0].nombre, 'dep Ejemplo'); assert.ok(lec.leyeron[0].leidaAt);
    assert.equal(lec.noLeyeron[0].nombre, 'ven Ejemplo');
    assert.equal((await call('GET', `/api/marketing/campanas/${id}`, null, ger.t)).status, 200, 'la gerencia la ve sin contar como lectura');
    assert.equal((await call('GET', `/api/marketing/campanas/${id}/lectura`, null, ger.t)).body.item.leidos, 1);
    assert.equal((await call('GET', '/api/marketing/campanas', null, ger.t)).body.items.find((x) => x.id === id).leidos, 1);
    assert.equal((await call('GET', `/api/marketing/campanas/${id}`, null, vis.t)).status, 404);
    assert.equal((await call('GET', `/api/marketing/campanas/${id}/banner`, null, ven.t)).tipo, 'image/png');
    // Redes sociales
    assert.equal((await call('POST', '/api/marketing/redes', { facebook: 'https://otro.com' }, ger.t)).status, 422);
    assert.equal((await call('POST', '/api/marketing/redes', { instagram: 'https://instagram.com/ejemplo', whatsapp: '8095550000' }, ger.t)).status, 200);
    const rp = (await call('GET', '/api/publico/redes')).body.redes;
    assert.deepEqual([rp.instagram, rp.whatsapp, rp.youtube], ['https://instagram.com/ejemplo', 'https://wa.me/18095550000', '']);
    // Documentos legales: solo PDF; versión nueva cada vez; público para leer
    assert.equal((await call('GET', '/api/publico/legal/terminos')).status, 404);
    assert.equal((await call('POST', '/api/marketing/legal/terminos', { documento: png }, ger.t)).status, 422);
    const pdf = { tipo: 'application/pdf', nombre: 'terminos.pdf', base64: Buffer.from('%PDF-1.4 ejemplo').toString('base64') };
    assert.equal((await call('POST', '/api/marketing/legal/terminos', { documento: pdf }, sup.t)).status, 403);
    assert.equal((await call('POST', '/api/marketing/legal/terminos', { documento: pdf }, ger.t)).body.item.version, 1);
    assert.equal((await call('POST', '/api/marketing/legal/terminos', { documento: pdf }, ger.t)).body.item.version, 2);
    const doc = await call('GET', '/api/publico/legal/terminos');
    assert.equal(doc.status, 200); assert.equal(doc.tipo, 'application/pdf');
    assert.equal((await call('GET', '/api/publico/legal')).body.documentos.privacidad.version, 0);
    // Archivar
    assert.equal((await call('POST', `/api/marketing/campanas/${id}/archivar`, {}, ger.t)).status, 200);
    assert.equal((await call('GET', '/api/marketing/mis-banners', null, ven.t)).body.items.length, 0);
  } finally { server.close(); }
});
