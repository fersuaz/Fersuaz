import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('vouchers: solo del mes en curso, después del último pago; los pendientes de fechas ya pagadas se pueden aprobar', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const app = createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-19T15:00:00Z') });
  const server = createServer(app).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'activa' });
    const dep = await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'dependiente', farmaciaId: f.id });
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    const td = (await call('POST', '/api/auth/login', { email: 'd@x.do', password: 'clave123456' })).body.token;
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const a = await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 100, activo: true });
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `v-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n]).toString('base64') });
    const items = [{ medicamentoId: a.id, cantidad: 1, precio: 100 }];
    // Otro mes: no.
    const nov = await call('POST', '/api/vouchers', { fecha: '2026-11-28', foto: jpg(1), items }, td);
    assert.equal(nov.status, 422); assert.match(nov.body.error, /solo se cargan vouchers de diciembre/);
    // Pendiente del 15 antes del pago; FERSUAZ paga "hasta el 13" con otro voucher.
    const pend = (await call('POST', '/api/vouchers', { fecha: '2026-12-12', foto: jpg(2), items }, td)).body.item;
    await data.insert('cierres', { dependienteId: dep.id, periodo: 'hasta-2026-12-13', desde: '2026-12-01', hasta: '2026-12-13', voucherIds: ['otro'], comision: 10, pagadoAt: '2026-12-13T15:00:00Z' });
    // Desde el 14.
    const viejo = await call('POST', '/api/vouchers', { fecha: '2026-12-13', foto: jpg(3), items }, td);
    assert.equal(viejo.status, 422); assert.match(viejo.body.error, /desde el 14 de diciembre/);
    assert.equal((await call('POST', '/api/vouchers', { fecha: '2026-12-14', foto: jpg(4), items }, td)).status, 201);
    assert.deepEqual(await (await fetch(`${url}/api/vouchers/fechas-carga`, { headers: { authorization: `Bearer ${td}` } })).json(), { desde: '2026-12-14', hasta: '2026-12-19', ultimoPago: '2026-12-13' });
    // El pendiente del 12 no entró en ese pago: se aprueba y va al próximo.
    const ap = await call('POST', `/api/vouchers/${pend.id}/aprobar`, {}, tg);
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
  } finally { server.close(); }
});

test('vouchers fuera de período: nada antes de noviembre 2026; la gestión rechaza de una vez los pendientes fuera de su mes', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const app = createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-19T15:00:00Z') });
  const server = createServer(app).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'activa' });
    const dep = await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'dependiente', farmaciaId: f.id });
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    const td = (await call('POST', '/api/auth/login', { email: 'd@x.do', password: 'clave123456' })).body.token;
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const r = await call('POST', '/api/vouchers', { fecha: '2026-08-03', foto: { tipo: 'image/jpeg', nombre: 'a.jpg', base64: Buffer.from([0xff, 0xd8, 0xff, 9]).toString('base64') } }, td);
    assert.equal(r.status, 422); assert.match(r.body.error, /anteriores al 1 de noviembre de 2026/);
    const viejo = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-08-19', estado: 'pendiente', total: 549.9, items: [{ monto: 549.9 }], createdAt: '2026-12-10T12:00:00Z' });
    const otroMes = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-11-28', estado: 'pendiente', total: 100, items: [{ monto: 100 }], createdAt: '2026-12-02T12:00:00Z' });
    const aTiempo = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-11-28', estado: 'pendiente', total: 100, items: [{ monto: 100 }], createdAt: '2026-11-29T12:00:00Z' });
    const bien = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-15', estado: 'pendiente', total: 100, items: [{ monto: 100 }], createdAt: '2026-12-16T12:00:00Z' });
    assert.equal((await call('POST', `/api/vouchers/${viejo.id}/aprobar`, {}, tg)).status, 409, 'no se aprueba un voucher de agosto');
    const fp = (await call('GET', '/api/vouchers/fuera-periodo', null, tg)).body;
    assert.equal(fp.total, 2); assert.deepEqual(fp.ids.sort(), [viejo.id, otroMes.id].sort());
    assert.equal((await call('GET', '/api/vouchers/fuera-periodo', null, td)).status, 403);
    const rr = (await call('POST', '/api/vouchers/fuera-periodo/rechazar', {}, tg)).body;
    assert.equal(rr.rechazados, 2);
    assert.equal((await data.get('vouchers', viejo.id)).estado, 'rechazado');
    assert.match((await data.get('vouchers', otroMes.id)).motivo, /Fuera del período/);
    assert.equal((await data.get('vouchers', aTiempo.id)).estado, 'pendiente', 'cargado a tiempo en su mes');
    assert.equal((await data.get('vouchers', bien.id)).estado, 'pendiente');
  } finally { server.close(); }
});

test('día 1 de cada mes: los vouchers fuera de período se rechazan solos, con aviso a la dependiente y a la gestión', async () => {
  const { createComercial } = await import('../src/comercial.js');
  const { createRecordatorios } = await import('../src/recordatorios.js');
  const store = new MemoryStore(); const data = new MemoryData();
  let reloj = new Date('2027-01-01T13:00:00Z'); // 1 de enero, 9:00 a. m. en Santo Domingo
  const auditoria = [];
  const c = createComercial({ data, users: store, files: new MemoryFiles(), audit: async (e) => auditoria.push(e), now: () => reloj });
  const dep = await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: 'x', role: 'dependiente' });
  const fuera = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-11-28', estado: 'pendiente', total: 100, items: [{ monto: 100 }], createdAt: '2026-12-02T12:00:00Z' });
  const bien = await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-30', estado: 'pendiente', total: 100, items: [{ monto: 100 }], createdAt: '2026-12-30T12:00:00Z' });
  const avisos = []; const gestion = [];
  const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(reloj);
  const r = createRecordatorios({ data, users: store, vouchers: c.vouchers, notificar: async (id, m) => avisos.push([id, m]), notificarRoles: async (roles, m) => gestion.push([roles, m]), hoy, ahora: () => reloj });
  const corrida = await r.revisar();
  assert.deepEqual(corrida.corrio.find(([k]) => k === 'rechazoFueraPeriodo'), ['rechazoFueraPeriodo', { rechazados: 1, errores: 0 }]);
  assert.equal((await data.get('vouchers', fuera.id)).estado, 'rechazado');
  assert.equal((await data.get('vouchers', fuera.id)).decididoPor, null, 'lo rechazó el sistema, no una persona');
  assert.equal((await data.get('vouchers', bien.id)).estado, 'pendiente', 'diciembre cargado en diciembre: sigue en revisión');
  const aDep = avisos.filter(([id, m]) => id === dep.id && m.tipo === 'voucher');
  assert.equal(aDep.length, 1); assert.match(aDep[0][1].texto, /2026-11-28.*Fuera del período/);
  assert.match(gestion[0][1].titulo, /Se rechazaron 1 voucher/);
  assert.ok(auditoria.some((e) => e.action === 'vouchers_fuera_periodo_rechazados' && e.after.automatico));
  // El mismo día no se repite; el día 2 no corre.
  assert.equal((await r.revisar()).corrio.some(([k]) => k === 'rechazoFueraPeriodo'), false);
  reloj = new Date('2027-01-02T13:00:00Z');
  assert.equal((await r.revisar()).corrio.some(([k]) => k === 'rechazoFueraPeriodo'), false);
});

test('vouchers pendientes: el sistema marca los listos para aprobar y dice qué mirar en los demás', async () => {
  const { createComercial } = await import('../src/comercial.js');
  const store = new MemoryStore(); const data = new MemoryData();
  const reloj = new Date('2026-12-20T15:00:00Z');
  const c = createComercial({ data, users: store, files: new MemoryFiles(), audit: async () => {}, now: () => reloj });
  const adm = await store.createUser({ fullName: 'Admin Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: 'x', role: 'administrador' });
  const farm = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo' });
  const dep = await store.createUser({ fullName: 'Dep Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: 'x', role: 'dependiente', farmaciaId: farm.id });
  const sinFarm = await store.createUser({ fullName: 'Dep Sin Farmacia', email: 's@x.do', status: 'activo', passwordHash: 'x', role: 'dependiente' });
  const base = { estado: 'pendiente', items: [{ medicamento: 'Ejemplo 10 mg', cantidad: 1, monto: 100 }], total: 100, foto: { clave: 'v/ejemplo.jpg' }, establecimientoId: 'e1', createdAt: '2026-12-10T12:00:00Z' };
  const bien = await data.insert('vouchers', { ...base, dependienteId: dep.id, fecha: '2026-12-10' });
  const sinMed = await data.insert('vouchers', { ...base, dependienteId: dep.id, fecha: '2026-12-11', items: [], total: 0 });
  const otroMes = await data.insert('vouchers', { ...base, dependienteId: dep.id, fecha: '2026-11-30' });
  const sinF = await data.insert('vouchers', { ...base, dependienteId: sinFarm.id, fecha: '2026-12-12' });
  const igualA = await data.insert('vouchers', { ...base, dependienteId: dep.id, fecha: '2026-12-15', total: 250 });
  await data.insert('vouchers', { ...base, dependienteId: dep.id, fecha: '2026-12-15', total: 250, estado: 'aprobado' });
  const lista = new Map((await c.vouchers.listar(adm, { estado: 'pendiente' })).map((v) => [v.id, v]));
  assert.equal(lista.get(bien.id).listo, true); assert.deepEqual(lista.get(bien.id).revisarPor, []);
  assert.deepEqual(lista.get(sinMed.id).revisarPor, ['Faltan los medicamentos', 'No tiene monto']);
  assert.deepEqual(lista.get(otroMes.id).revisarPor, ['Es de otro período']);
  assert.deepEqual(lista.get(sinF.id).revisarPor, ['La dependiente no tiene farmacia ligada']);
  assert.match(lista.get(igualA.id).revisarPor[0], /misma fecha y el mismo monto/);
  // Solo marca: nada cambia de estado.
  assert.ok([...lista.values()].every((v) => v.estado === 'pendiente'));
  // Fuera de la lista de pendientes no se marca.
  assert.equal((await c.vouchers.listar(adm, {})).some((v) => 'listo' in v), false);
});
