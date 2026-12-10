import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { validarFechaNacimiento, cumpleEn, proximoCumple, createCumpleanos } from '../src/cumpleanos.js';
import { createRecordatorios } from '../src/recordatorios.js';

const HOY = '2026-12-10';

test('fecha de nacimiento: formatos, fechas que no existen, futuro y edad', () => {
  assert.equal(validarFechaNacimiento('1990-03-15', HOY), '1990-03-15');
  assert.equal(validarFechaNacimiento('5/7/1988', HOY), '1988-07-05');
  assert.equal(validarFechaNacimiento('', HOY), null);
  assert.equal(validarFechaNacimiento('2000-02-29', HOY), '2000-02-29');
  assert.throws(() => validarFechaNacimiento('1999-02-29', HOY), /no existe/);
  assert.throws(() => validarFechaNacimiento('1990-13-01', HOY), /no existe/);
  assert.throws(() => validarFechaNacimiento('2027-01-01', HOY), /futuro/);
  assert.throws(() => validarFechaNacimiento('2015-01-01', HOY), /menos de 15/);
  assert.throws(() => validarFechaNacimiento('1900-01-01', HOY), /Revisa el año/);
  assert.throws(() => validarFechaNacimiento('15 de marzo', HOY), /día, mes y año/);
});

test('próximo cumpleaños: hoy, más adelante, el año siguiente y 29 de febrero', () => {
  assert.deepEqual(proximoCumple('1990-12-10', HOY), { fecha: '2026-12-10', dias: 0 });
  assert.deepEqual(proximoCumple('1990-12-17', HOY), { fecha: '2026-12-17', dias: 7 });
  assert.deepEqual(proximoCumple('1990-01-05', HOY), { fecha: '2027-01-05', dias: 26 });
  assert.equal(cumpleEn('2000-02-29', 2027), '2027-02-28');
  assert.equal(cumpleEn('2000-02-29', 2028), '2028-02-29');
});

test('aviso diario: felicita a quien cumple hoy y avisa a la gestión hoy y 7 días antes; una sola vez por día', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const avisos = [];
  const u = (fullName, role, fechaNacimiento, status = 'activo') => store.createUser({ fullName, role, status, fechaNacimiento, passwordHash: 'x', email: `${fullName.split(' ')[0].toLowerCase()}@x.do` });
  const adm = await u('Ana Ejemplo', 'administrador', null);
  const rep = await u('Luis Ejemplo', 'representante', '1991-12-10');
  const dep = await u('Rosa Ejemplo', 'dependiente', '1995-12-17');
  await u('Inactivo Ejemplo', 'representante', '1980-12-10', 'pendiente');
  const notificar = async (id, m) => { avisos.push({ id, ...m }); };
  const notificarRoles = async (roles, m) => { for (const x of (await store.listUsers()).filter((y) => y.status === 'activo' && roles.includes(y.role))) avisos.push({ id: x.id, ...m }); };
  const cumpleanos = createCumpleanos({ data, users: store, notificar, notificarRoles, hoy: () => HOY });
  const rec = createRecordatorios({ data, users: store, notificar, notificarRoles, hoy: () => HOY, ahora: () => new Date('2026-12-10T13:00:00Z'), cumpleanos });
  const r = await rec.revisar();
  assert.deepEqual(r.corrio.find(([k]) => k === 'cumpleanos')[1], { felicitados: 1, avisoPrevio: 1 });
  const alRep = avisos.filter((a) => a.id === rep.id);
  assert.equal(alRep.length, 1); assert.match(alRep[0].titulo, /Feliz cumpleaños, Luis/);
  const aGestion = avisos.filter((a) => a.id === adm.id && a.tipo === 'cumpleanos_gestion');
  assert.equal(aGestion.length, 2);
  assert.ok(aGestion.some((a) => /Hoy cumple años Luis Ejemplo/.test(a.titulo)));
  assert.ok(aGestion.some((a) => /En 7 días cumple años Rosa Ejemplo/.test(a.titulo) && /17 de diciembre/.test(a.texto) && /obsequio/.test(a.texto)));
  assert.ok(!avisos.some((a) => a.id === dep.id), 'a Rosa no se le felicita antes de tiempo');
  assert.doesNotMatch(JSON.stringify(aGestion), /1991|1995|años de edad/, 'sin el año ni la edad');
  const antes = avisos.length;
  await rec.revisar();
  assert.equal(avisos.length, antes, 'no repite el mismo día');
});

test('Mi cuenta: guardar y borrar la fecha; la gestión ve próximos cumpleaños y anota el obsequio', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const now = () => new Date('2026-12-10T15:00:00Z');
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const pass = await hashPassword('clave123456');
    const rep = await store.createUser({ fullName: 'Luis Ejemplo', email: 'l@x.do', status: 'activo', passwordHash: pass, role: 'representante' });
    await store.createUser({ fullName: 'Ana Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: pass, role: 'gerencia' });
    const tr = (await call('POST', '/api/auth/login', { email: 'l@x.do', password: 'clave123456' })).body.token;
    const tg = (await call('POST', '/api/auth/login', { email: 'a@x.do', password: 'clave123456' })).body.token;
    const mal = await call('POST', '/api/auth/mis-datos', { fechaNacimiento: '2030-01-01' }, tr);
    assert.equal(mal.status, 422); assert.match(mal.body.fields.fechaNacimiento, /futuro/);
    assert.equal((await call('POST', '/api/auth/mis-datos', { fechaNacimiento: '1991-12-20' }, tr)).body.item.fechaNacimiento, '1991-12-20');
    assert.equal((await call('GET', '/api/auth/me', null, tr)).body.user.fechaNacimiento, '1991-12-20');
    // El representante no ve la lista; la gerencia sí, sin el año.
    assert.equal((await call('GET', '/api/cumpleanos', null, tr)).status, 403);
    const l = await call('GET', '/api/cumpleanos', null, tg);
    assert.equal(l.status, 200);
    assert.deepEqual(l.body.items.map((x) => [x.nombre, x.diaMes, x.dias]), [['Luis Ejemplo', '20 de diciembre', 10]]);
    assert.equal(l.body.sinFecha, 1);
    assert.doesNotMatch(JSON.stringify(l.body), /1991/);
    assert.equal((await call('POST', `/api/cumpleanos/${rep.id}/obsequio`, { estado: 'x' }, tg)).status, 422);
    assert.equal((await call('POST', `/api/cumpleanos/${rep.id}/obsequio`, { estado: 'entregado', nota: 'Canasta (Ejemplo)' }, tg)).body.item.anio, 2026);
    assert.deepEqual((await call('GET', '/api/cumpleanos', null, tg)).body.items[0].obsequio, { estado: 'entregado', nota: 'Canasta (Ejemplo)' });
    // Se puede borrar la fecha.
    assert.equal((await call('POST', '/api/auth/mis-datos', { fechaNacimiento: '' }, tr)).body.item.fechaNacimiento, null);
    assert.equal((await call('GET', '/api/cumpleanos', null, tg)).body.items.length, 0);
  } finally { server.close(); }
});
