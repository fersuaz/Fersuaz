import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { estadoEn, vacacionesDelMedico } from '../src/vacaciones.js';

test('vacaciones: estado de un día (sale, programada, regresa ese día ya activo)', () => {
  const v = [{ estado: 'activa', desde: '2026-12-21', hasta: '2027-01-04' }];
  assert.equal(estadoEn(v, '2026-12-16').estado, 'programada');
  assert.equal(estadoEn(v, '2026-12-21').estado, 'vacaciones');
  assert.equal(estadoEn(v, '2027-01-03').estado, 'vacaciones');
  assert.equal(estadoEn(v, '2027-01-04').estado, 'activo', 'el día de regreso ya está activo');
  assert.equal(estadoEn([{ ...v[0], estado: 'terminada' }], '2026-12-22').estado, 'activo');
});

// Datos de ejemplo: ningún nombre real.
test('vacaciones: cada persona las activa y desactiva; la gerencia ve el conteo por grupo; vuelven a activo solas', async () => {
  let ahora = new Date('2026-12-16T15:00:00Z');
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => ahora })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const login = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  try {
    const ph = await hashPassword('clave123456');
    const mk = (fullName, email, role, extra = {}) => store.createUser({ fullName, email, status: 'activo', passwordHash: ph, role, ...extra });
    await mk('Ger Ejemplo', 'g@x.do', 'gerencia');
    await mk('Fin Ejemplo', 'f@x.do', 'finanzas');
    const rep = await mk('Visitador Ejemplo', 'r@x.do', 'representante', { position: 'Visitador', province: 'Santiago' });
    await mk('Dra. Ejemplo', 'm@x.do', 'medico');
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const enc = await mk('Encargada Ejemplo', 'e@x.do', 'dependiente', { farmaciaId: far.id });
    await mk('Dependiente Ejemplo', 'd@x.do', 'dependiente', { farmaciaId: far.id });
    await data.insert('reportesFarmacia', { farmaciaId: far.id, cargadoPor: enc.id, estado: 'pendiente', desde: '2026-11-01', hasta: '2026-11-30' });
    const [tg, tf, tr, tm, td] = await Promise.all(['g@x.do', 'f@x.do', 'r@x.do', 'm@x.do', 'd@x.do'].map(login));

    assert.deepEqual((await call('GET', '/api/vacaciones/mia', null, tr)).body.estado, 'activo');
    assert.equal((await call('GET', '/api/vacaciones/mia', null, tf)).body.puede, true, 'finanzas también tiene el botón');
    assert.ok((await call('POST', '/api/vacaciones', { desde: '', hasta: '2027-01-04' }, tr)).body.fields.desde, 'la fecha de salida es obligatoria');
    assert.ok((await call('POST', '/api/vacaciones', { desde: '2026-12-21' }, tr)).body.fields.hasta, 'la fecha de regreso es obligatoria');
    // Fechas inválidas.
    assert.ok((await call('POST', '/api/vacaciones', { desde: '2026-12-10', hasta: '2026-12-20' }, tr)).body.fields.desde, 'no antes de hoy');
    assert.ok((await call('POST', '/api/vacaciones', { desde: '2026-12-21', hasta: '2026-12-21' }, tr)).body.fields.hasta, 'regreso después de salir');
    assert.ok((await call('POST', '/api/vacaciones', { desde: '2026-12-21', hasta: '2027-04-21' }, tr)).body.fields.hasta, 'máximo 90 días');

    // El representante programa sus vacaciones; avisa a la gerencia en la campana.
    const a = await call('POST', '/api/vacaciones', { desde: '2026-12-21', hasta: '2027-01-04', nota: 'Me cubre la promotora (ejemplo)' }, tr);
    assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.estado, 'programada');
    assert.equal((await call('POST', '/api/vacaciones', { desde: '2026-12-22', hasta: '2026-12-28' }, tr)).status, 409, 'una a la vez');
    const avisos = (await call('GET', '/api/notificaciones', null, tg)).body.items;
    assert.ok(avisos.some((x) => /Visitador Ejemplo estará de vacaciones/.test(x.titulo)));
    // El médico sale hoy mismo.
    assert.equal((await call('POST', '/api/vacaciones', { desde: '2026-12-16', hasta: '2026-12-28' }, tm)).body.estado, 'vacaciones');

    // La gerencia: conteo por grupo. La encargada (cargó reportes de farmacia) va en su propio grupo.
    assert.equal((await call('GET', '/api/vacaciones/equipo', null, tr)).status, 403);
    let eq = (await call('GET', '/api/vacaciones/equipo', null, tg)).body;
    const G = (id) => eq.grupos.find((g) => g.id === id);
    assert.deepEqual([G('medicos').total, G('medicos').vacaciones, G('medicos').activos], [1, 1, 0]);
    assert.deepEqual([G('representantes').total, G('representantes').vacaciones, G('representantes').programadas], [1, 0, 1]);
    assert.deepEqual([G('encargados').total, G('dependientes').total], [1, 1]);
    assert.deepEqual([G('gerencia').total, G('finanzas').total, G('supervisores').total], [1, 1, 0], 'gerencia y finanzas también salen en el conteo');
    assert.equal(eq.personas[0].nombre, 'Dra. Ejemplo', 'los de vacaciones primero');
    assert.equal(eq.personas.find((p) => p.id === rep.id).provincia, 'Santiago');
    assert.ok(eq.provincias.includes('La Vega'));

    // Médico de vacaciones: no se reciben recetas a su nombre en esos días; la administración lo desbloquea si fue un error.
    const ficha = await data.insert('medicos', { nombre: 'Dra. Ejemplo', usuarioId: (await store.listUsers()).find((u) => u.email === 'm@x.do').id, especialidad: 'Pediatría', provincia: 'Santiago', municipio: 'Santiago', estado: 'validado', fuente: 'registro' });
    assert.ok(await vacacionesDelMedico(data, ficha, '2026-12-20'), 'bloqueada en sus días');
    assert.equal(await vacacionesDelMedico(data, ficha, '2026-12-28'), null, 'el día de regreso ya se recibe');
    assert.equal(await vacacionesDelMedico(data, ficha, '2026-12-15'), null, 'antes de salir se recibe');
    const vm = eq.personas.find((p) => p.nombre === 'Dra. Ejemplo');
    assert.equal(vm.recetasPermitidas, false);
    assert.equal((await call('POST', `/api/vacaciones/${vm.vacacionId}/recetas`, { permitir: true }, tg)).status, 403, 'solo el administrador desbloquea');
    await store.createUser({ fullName: 'Admin Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: ph, role: 'administrador' });
    const ta = await login('a@x.do');
    assert.equal((await call('POST', `/api/vacaciones/${vm.vacacionId}/recetas`, { permitir: true }, ta)).body.recetasPermitidas, true);
    assert.equal(await vacacionesDelMedico(data, ficha, '2026-12-20'), null, 'desbloqueada');

    // Ya de vacaciones; el día de regreso vuelve a activo sin hacer nada.
    ahora = new Date('2026-12-22T15:00:00Z');
    assert.equal((await call('GET', '/api/vacaciones/mia', null, tr)).body.estado, 'vacaciones');
    ahora = new Date('2027-01-04T15:00:00Z');
    const vuelta = (await call('GET', '/api/vacaciones/mia', null, tr)).body;
    assert.deepEqual([vuelta.estado, vuelta.historial[0].motivoFin], ['activo', 'regreso']);

    // Desactivar antes de tiempo; nada se borra.
    ahora = new Date('2027-01-05T15:00:00Z');
    await call('POST', '/api/vacaciones', { desde: '2027-01-05', hasta: '2027-01-10' }, td);
    const d = await call('POST', '/api/vacaciones/desactivar', null, td);
    assert.equal(d.body.estado, 'activo');
    assert.equal((await call('POST', '/api/vacaciones/desactivar', null, td)).status, 409);
    assert.equal((await data.list('vacaciones')).length, 3, 'nada se borra');
    assert.ok((await store.listAudit({ actions: ['vacaciones_activadas', 'vacaciones_desactivadas'] })).length >= 4);
  } finally { server.close(); }
});
