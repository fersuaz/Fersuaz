import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { TERRITORIOS_BASE, validarLugares, vigente, comoZona } from '../src/desempeno-territorios.js';

test('territorios base: 19, T1 a T19, con lugares oficiales; validación de lugares y vigencia', () => {
  assert.deepEqual(TERRITORIOS_BASE.map((t) => t.codigo), Array.from({ length: 19 }, (_, i) => `T${i + 1}`));
  for (const t of TERRITORIOS_BASE) assert.equal(validarLugares(t.lugares).error, undefined, t.codigo);
  assert.match(validarLugares([{ provincia: 'Narnia' }]).error, /no es una provincia/);
  assert.match(validarLugares([{ provincia: 'Santiago', municipios: ['Moca'] }]).error, /no es un municipio de Santiago/);
  assert.deepEqual(validarLugares([{ provincia: 'Valverde', municipios: ['Mao', 'Esperanza', 'Laguna Salada'] }]).lugares, [{ provincia: 'Valverde', municipios: [] }], 'todos los municipios = toda la provincia');
  assert.deepEqual(comoZona(TERRITORIOS_BASE[0].lugares).provincias, ['Espaillat', 'María Trinidad Sánchez', 'Samaná']);
  const m = { activo: true, desde: '2026-11-01', hasta: null };
  assert.equal(vigente(m, '2026-10-31'), false); assert.equal(vigente(m, '2026-11-01'), true);
  assert.equal(vigente({ ...m, hasta: '2026-11-30' }, '2026-12-01'), false);
  assert.equal(vigente({ ...m, activo: false }, '2026-11-15'), false);
});

test('API: equipos de territorio y permisos; un representante no puede ver territorios ajenos', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  let ahora = new Date('2026-12-02T15:00:00Z');
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => ahora })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const tok = {}; const ids = {};
    const gente = { adm: { role: 'administrador' }, ger: { role: 'gerencia' }, sup: { role: 'supervisor' }, fin: { role: 'finanzas' }, dep: { role: 'dependiente' },
      ven: { role: 'representante', position: 'Vendedor' }, vis: { role: 'representante', position: 'Visitador' }, pro: { role: 'representante', position: 'Promotora' }, otro: { role: 'representante', position: 'Vendedor' } };
    for (const [k, props] of Object.entries(gente)) {
      ids[k] = (await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props })).id;
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    await data.insert('zonas', { representanteId: ids.vis, provincias: ['María Trinidad Sánchez'], municipios: {}, excluidos: [] });
    await data.insert('zonas', { representanteId: ids.otro, provincias: ['Santiago'], municipios: { Santiago: ['Villa González'] }, excluidos: [] });

    assert.equal((await call('POST', '/api/desempeno/territorios/iniciar', null, tok.sup)).status, 403, 'el supervisor no crea');
    assert.equal((await call('POST', '/api/desempeno/territorios/iniciar', null, tok.adm)).body.creados, 19);
    assert.equal((await call('POST', '/api/desempeno/territorios/iniciar', null, tok.ger)).body.creados, 0, 'no duplica');

    const todos = (await call('GET', '/api/desempeno/territorios', null, tok.sup)).body;
    assert.equal(todos.items.length, 19); assert.equal(todos.puedeEditar, false, 'el supervisor solo consulta');
    const T = Object.fromEntries(todos.items.map((t) => [t.codigo, t]));
    assert.deepEqual(T.T1.sugeridos.map((s) => s.nombre), ['vis Ejemplo'], 'sugerido por su zona');
    assert.deepEqual(T.T8.sugeridos.map((s) => s.nombre), ['otro Ejemplo']);

    // Equipo de T1: vendedor, visitador y promotora (compartido)
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo`, { representanteId: ids.ven }, tok.sup)).status, 403);
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo`, { representanteId: ids.dep }, tok.adm)).status, 422, 'solo representantes');
    for (const k of ['ven', 'vis', 'pro']) assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo`, { representanteId: ids[k], desde: '2026-11-01' }, tok.adm)).status, 201);
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo`, { representanteId: ids.ven }, tok.adm)).status, 409, 'no se repite');
    await call('POST', `/api/desempeno/territorios/${T.T8.id}/equipo`, { representanteId: ids.otro, desde: '2026-11-01' }, tok.adm);
    // El vendedor también comparte T2, pero desde enero: todavía no lo ve
    await call('POST', `/api/desempeno/territorios/${T.T2.id}/equipo`, { representanteId: ids.ven, desde: '2027-01-01' }, tok.adm);

    const mios = (await call('GET', '/api/desempeno/territorios', null, tok.ven)).body;
    assert.deepEqual(mios.items.map((t) => t.codigo), ['T1'], 'solo sus territorios vigentes');
    assert.equal(mios.items[0].equipo, undefined, 'el representante no recibe datos de gestión');
    assert.deepEqual((await call('GET', '/api/desempeno/territorios', null, tok.pro)).body.items.map((t) => t.codigo), ['T1'], 'compartido con la promotora');
    // Manipular la solicitud: pedir un territorio ajeno por su id
    const ajeno = await call('GET', `/api/desempeno/territorios/${T.T8.id}`, null, tok.ven);
    assert.equal(ajeno.status, 404); assert.equal(ajeno.body.item, undefined);
    assert.equal((await call('GET', `/api/desempeno/territorios/${T.T2.id}`, null, tok.ven)).status, 404, 'aún no vigente');
    assert.equal((await call('GET', `/api/desempeno/territorios/${T.T1.id}`, null, tok.ven)).body.item.codigo, 'T1');
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}`, { nombre: 'Cambio' }, tok.ven)).status, 403, 'nadie del equipo cambia nada');
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo`, { representanteId: ids.ven }, tok.ven)).status, 403);
    assert.equal((await call('GET', '/api/desempeno/territorios', null, tok.dep)).status, 403);
    assert.equal((await call('GET', '/api/desempeno/territorios', null, tok.fin)).body.items.length, 19, 'finanzas consulta');

    // Quitar: no se borra, queda en el historial con fecha; pierde el acceso
    const det = (await call('GET', `/api/desempeno/territorios/${T.T1.id}`, null, tok.adm)).body.item;
    assert.equal(det.equipo.length, 3); assert.equal(det.puedeEditar, true);
    const mPro = det.equipo.find((m) => m.nombre === 'pro Ejemplo');
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo/${mPro.id}/quitar`, { hasta: '2026-10-01' }, tok.adm)).status, 422, 'no antes de entrar');
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}/equipo/${mPro.id}/quitar`, { hasta: '2026-12-01', motivo: 'Cambio de zona' }, tok.adm)).status, 200);
    assert.deepEqual((await call('GET', '/api/desempeno/territorios', null, tok.pro)).body.items, []);
    const det2 = (await call('GET', `/api/desempeno/territorios/${T.T1.id}`, null, tok.adm)).body.item;
    assert.equal(det2.equipo.length, 2); assert.equal(det2.historial.length, 3, 'el historial conserva a quien salió');
    assert.equal(det2.historial.find((h) => h.nombre === 'pro Ejemplo').quitadoPor, 'adm Ejemplo');
    // Cambiar lugares con validación
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T1.id}`, { lugares: [{ provincia: 'Samaná', municipios: ['Moca'] }] }, tok.ger)).status, 422);
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T19.id}`, { estado: 'inactivo' }, tok.ger)).status, 200);
    // En enero ya ve T2
    ahora = new Date('2027-01-05T15:00:00Z');
    assert.deepEqual((await call('GET', '/api/desempeno/territorios', null, tok.ven)).body.items.map((t) => t.codigo), ['T1', 'T2']);
    const aud = await store.listAudit({ actions: ['territorio_equipo_agregado', 'territorio_equipo_quitado', 'territorios_creados'] });
    assert.ok(aud.length >= 7, 'todo queda en la auditoría');
  } finally { server.close(); }
});

test('lugares del nombre del reporte: cada lugar con su provincia', async () => {
  const { lugaresDeNombre, faltanEnTerritorio } = await import('../src/desempeno-territorios.js');
  assert.deepEqual(lugaresDeNombre('Cotuí, Rincón, Jima y Fantino').lugares, [{ provincia: 'Sánchez Ramírez', municipios: ['Cotuí', 'Fantino'] }, { provincia: 'La Vega', municipios: ['Jima Abajo'] }]);
  assert.deepEqual(lugaresDeNombre('Moca, Villa Tapia, Salcedo y Tenares').lugares.map((l) => l.provincia), ['Espaillat', 'Hermanas Mirabal']);
  assert.deepEqual(lugaresDeNombre('Santo Domingo').lugares, [{ provincia: 'Santo Domingo', municipios: [] }], 'el nombre de una provincia es la provincia completa');
  assert.deepEqual(lugaresDeNombre('El Sur').sinReconocer, ['El Sur']);
  assert.deepEqual(faltanEnTerritorio('Cotuí, Rincón, Jima y Fantino', [{ provincia: 'Sánchez Ramírez', municipios: ['Cotuí', 'Fantino'] }]).map((x) => x.texto), ['Rincón', 'Jima']);
});

test('traspasar un territorio con todo su historial y ver los territorios de su zona sin equipo', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-03T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, props) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props }); return { id: u.id, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const adm = await mk('adm', { role: 'administrador' });
    const sam = await mk('sam', { role: 'representante', position: 'Vendedor' }); const mar = await mk('mar', { role: 'representante', position: 'Vendedor' });
    const pro = await mk('pro', { role: 'representante', position: 'Promotora' });
    await call('POST', '/api/desempeno/territorios/iniciar', null, adm.t);
    const T = Object.fromEntries((await call('GET', '/api/desempeno/territorios', null, adm.t)).body.items.map((t) => [t.codigo, t]));
    await call('POST', `/api/desempeno/territorios/${T.T9.id}/equipo`, { representanteId: sam.id, desde: '2026-11-01' }, adm.t);
    await call('POST', `/api/desempeno/territorios/${T.T3.id}/equipo`, { representanteId: sam.id, desde: '2026-11-01' }, adm.t);
    const m = (await call('GET', `/api/desempeno/territorios/${T.T9.id}`, null, adm.t)).body.item.equipo.find((x) => x.representanteId === sam.id);
    assert.equal((await call('POST', `/api/desempeno/territorios/${T.T9.id}/equipo/${m.id}/transferir`, { representanteId: sam.id }, adm.t)).status, 422, 'a otra persona');
    const tr = await call('POST', `/api/desempeno/territorios/${T.T9.id}/equipo/${m.id}/transferir`, { representanteId: mar.id, motivo: 'T9 es de su zona' }, adm.t);
    assert.equal(tr.status, 200, JSON.stringify(tr.body)); assert.equal(tr.body.item.desde, '2026-11-01', 'con todo el historial');
    assert.deepEqual((await call('GET', '/api/desempeno/territorios', null, sam.t)).body.items.map((t) => t.codigo), ['T3'], 'Samuel deja de ver T9');
    assert.deepEqual((await call('GET', '/api/desempeno/territorios', null, mar.t)).body.items.map((t) => t.codigo), ['T9'], 'Marcos lo ve');
    const det = (await call('GET', `/api/desempeno/territorios/${T.T9.id}`, null, adm.t)).body.item;
    assert.deepEqual([det.equipo.map((x) => x.nombre), det.historial.length], [['mar Ejemplo'], 2]);
    // Sin equipo: la promotora ve los territorios de su zona; si la quitaron de uno, ese no.
    assert.deepEqual((await call('GET', '/api/desempeno/territorios', null, pro.t)).body.items, [], 'sin zona, nada');
    await data.insert('zonas', { representanteId: pro.id, provincias: ['Sánchez Ramírez', 'Valverde'], municipios: { 'Sánchez Ramírez': ['Cotuí'] }, excluidos: [] });
    const zona = (await call('GET', '/api/desempeno/territorios', null, pro.t)).body.items.map((t) => t.codigo);
    assert.ok(zona.includes('T9') && zona.includes('T8'), `ve los de su zona: ${zona}`);
    await call('POST', `/api/desempeno/territorios/${T.T8.id}/equipo`, { representanteId: pro.id, desde: '2026-11-01' }, adm.t);
    assert.deepEqual((await call('GET', '/api/desempeno/territorios', null, pro.t)).body.items.map((t) => t.codigo), ['T8'], 'con equipo, solo los de su equipo');
  } finally { server.close(); }
});

test('vendedor: no ve un territorio fuera de su zona real, aunque esté en el equipo (Ejemplo T9 Cotuí, Fantino, Jima)', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-11T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    const adm = await store.createUser({ fullName: 'Admin Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: ph, role: 'administrador' });
    const sam = await store.createUser({ fullName: 'Vendedor Uno Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Vendedor' });
    const mar = await store.createUser({ fullName: 'Vendedor Dos Ejemplo', email: 'm@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Vendedor' });
    const ta = (await call('POST', '/api/auth/login', { email: 'a@x.do', password: 'clave123456' })).body.token;
    const ts = (await call('POST', '/api/auth/login', { email: 's@x.do', password: 'clave123456' })).body.token;
    await call('POST', '/api/desempeno/territorios/iniciar', null, ta);
    const ts_ = (await call('GET', '/api/desempeno/territorios', null, ta)).body.items;
    const t9 = ts_.find((t) => t.codigo === 'T9'); const t8 = ts_.find((t) => /Bonao/.test(t.nombre)) ?? ts_.find((t) => (t.lugares ?? []).some((l) => l.provincia === 'Monseñor Nouel'));
    // El otro vendedor cubre Cotuí, Fantino y Jima Abajo. Este vendedor tiene "toda" Sánchez Ramírez (guardado antes), Monseñor Nouel y Jarabacoa.
    await data.insert('zonas', { representanteId: mar.id, provincias: ['Sánchez Ramírez', 'La Vega'], municipios: { 'Sánchez Ramírez': ['Cotuí', 'Fantino'], 'La Vega': ['Jima Abajo'] }, excluidos: [] });
    await data.insert('zonas', { representanteId: sam.id, provincias: ['Sánchez Ramírez', 'Monseñor Nouel', 'La Vega'], municipios: { 'La Vega': ['Jarabacoa'] }, excluidos: [] });
    // Sin equipo: por su zona real no ve T9.
    let vis = (await call('GET', '/api/desempeno/territorios', null, ts)).body.items.map((t) => t.codigo);
    assert.ok(!vis.includes('T9'), `no debe ver T9 (ve ${vis.join(', ')})`);
    // Aunque esté en el equipo de T9 (y de un territorio de su zona), T9 queda fuera.
    assert.equal((await call('POST', `/api/desempeno/territorios/${t9.id}/equipo`, { representanteId: sam.id, desde: '2026-11-01' }, ta)).status, 201);
    if (t8) await call('POST', `/api/desempeno/territorios/${t8.id}/equipo`, { representanteId: sam.id, desde: '2026-11-01' }, ta);
    vis = (await call('GET', '/api/desempeno/territorios', null, ts)).body.items.map((t) => t.codigo);
    assert.ok(!vis.includes('T9'), 'en el equipo pero fuera de su zona: no lo ve');
    // La gestión ve el aviso "fuera de su zona" en el equipo de T9.
    const d = (await call('GET', `/api/desempeno/territorios/${t9.id}`, null, ta)).body.item;
    assert.equal(d.equipo.find((m) => m.representanteId === sam.id).enZona, 'no');
    // Al guardar su zona con "toda" Sánchez Ramírez, se guardan solo los municipios libres (sin conflicto).
    const g = await call('POST', `/api/territorio/zonas/${sam.id}`, { provincias: ['Sánchez Ramírez', 'Monseñor Nouel'], municipios: {} }, ta);
    assert.equal(g.status, 200, JSON.stringify(g.body));
    assert.ok(!g.body.item.municipios['Sánchez Ramírez'].includes('Cotuí'));
  } finally { server.close(); }
});
