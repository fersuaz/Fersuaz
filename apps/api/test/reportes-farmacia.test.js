import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { leerMonto, diasCruzados } from '../src/reportes-farmacia.js';

test('montos y períodos del reporte', () => {
  assert.equal(leerMonto('48,350.00'), 48350); assert.equal(leerMonto('RD$ 1,200.5'), 1200.5);
  assert.equal(leerMonto('0'), null); assert.equal(leerMonto('-5'), null); assert.equal(leerMonto('1.234'), null); assert.equal(leerMonto('abc'), null);
  assert.equal(diasCruzados({ desde: '2026-11-01', hasta: '2026-11-15' }, { desde: '2026-11-10', hasta: '2026-11-30' }), 6);
  assert.equal(diasCruzados({ desde: '2026-11-01', hasta: '2026-11-15' }, { desde: '2026-11-16', hasta: '2026-11-30' }), 0);
});

test('reporte de farmacia: carga, aviso de vouchers, aprobar con monto corregido, pago a la farmacia', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada' });
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id }); const dep2 = await mk('dep2', 'dependiente', { farmaciaId: f.id });
    const suelta = await mk('suelta', 'dependiente'); const sup = await mk('sup', 'supervisor'); const fin = await mk('fin', 'finanzas');
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `p-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n, n]).toString('base64') });
    const base = { desde: '2026-11-01', hasta: '2026-11-15', monto: '48,350.00', paginas: [{ foto: jpg(1) }, { foto: jpg(2) }] };
    // Validaciones y permisos
    assert.equal((await call('POST', '/api/reportes-farmacia', base, suelta.t)).status, 409, 'sin farmacia ligada');
    assert.equal((await call('POST', '/api/reportes-farmacia', base, sup.t)).status, 403);
    const mal = await call('POST', '/api/reportes-farmacia', { desde: '2026-11-15', hasta: '2026-11-01', monto: '0', paginas: [] }, dep.t);
    assert.equal(mal.status, 422); assert.ok(mal.body.fields.hasta && mal.body.fields.monto && mal.body.fields.paginas);
    assert.equal((await call('POST', '/api/reportes-farmacia', { ...base, hasta: '2026-11-25' }, dep.t)).status, 422, 'fecha futura');
    assert.equal((await call('POST', '/api/reportes-farmacia', { ...base, paginas: [{ foto: jpg(1) }, { foto: jpg(1) }] }, dep.t)).status, 422, 'misma página dos veces');
    // Carga
    const c = await call('POST', '/api/reportes-farmacia', base, dep.t);
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.deepEqual([c.body.item.montoDeclarado, c.body.item.estado, c.body.item.paginas.length], [48350, 'pendiente', 2]);
    assert.equal((await call('POST', '/api/reportes-farmacia', { ...base, paginas: [{ foto: jpg(2) }] }, dep2.t)).status, 409, 'página ya cargada en otro reporte');
    // Otra dependiente de la misma farmacia ve el reporte; la de otra farmacia, no
    assert.equal((await call('GET', '/api/reportes-farmacia', null, dep2.t)).body.items.length, 1);
    // Un voucher aprobado en el período: aviso para quien revisa
    await data.insert('vouchers', { dependienteId: dep2.u.id, referencia: 'x', fecha: '2026-11-05', items: [], total: 6200, estado: 'aprobado' });
    const lista = (await call('GET', '/api/reportes-farmacia?estado=pendiente', null, sup.t)).body.items;
    assert.equal(lista.length, 1); assert.match(lista[0].avisos[0].texto, /1 voucher\(s\) aprobado\(s\).*6,200\.00/);
    assert.equal(lista[0].farmacia, 'Farmacia Ejemplo');
    // Aprobar con otro monto exige motivo
    const id = c.body.item.id;
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/aprobar`, { monto: '42,150' }, sup.t)).status, 422);
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/aprobar`, {}, dep.t)).status, 403);
    const ap = await call('POST', `/api/reportes-farmacia/${id}/aprobar`, { monto: '42,150', motivo: 'Se descuenta el voucher ya aprobado' }, sup.t);
    assert.equal(ap.status, 200); assert.deepEqual([ap.body.item.estado, ap.body.item.montoAprobado], ['aprobado', 42150]);
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/rechazar`, { motivo: 'otra vez' }, sup.t)).status, 409, 'ya revisado');
    const mio = (await call('GET', '/api/reportes-farmacia', null, dep.t)).body.items[0];
    assert.deepEqual([mio.ajustado, mio.pagado, mio.avisos.length], [true, false, 0]);
    // Pago: solo finanzas/gerencia/administración, con cuenta de la farmacia, una sola vez
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/pagar`, {}, sup.t)).status, 403);
    const ger = await mk('ger', 'gerencia');
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/pagar`, {}, ger.t)).status, 403, 'la gerencia no registra el pago');
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/pagar`, {}, fin.t)).status, 409, 'sin cuenta');
    assert.equal((await call('POST', '/api/farmacia/banco', { banco: 'popular', tipo: 'corriente', numero: '123-456789', identificacion: '101-12345-6' }, suelta.t)).status, 404);
    const cb = await call('POST', '/api/farmacia/banco', { banco: 'popular', tipo: 'corriente', numero: '123-456789', identificacion: '101-12345-6' }, dep.t);
    assert.equal(cb.status, 200, JSON.stringify(cb.body)); assert.equal(cb.body.item.titular, 'Farmacia Ejemplo');
    assert.equal((await call('GET', `/api/farmacia/banco?farmaciaId=${f.id}`, null, sup.t)).body.cuenta.numero, '····6789', 'la supervisión la ve enmascarada');
    const pp = await call('GET', `/api/reportes-farmacia/${id}/pago`, null, fin.t);
    assert.deepEqual([pp.body.reporte.monto, pp.body.cuenta.numero], [42150, '123456789']);
    const pg = await call('POST', `/api/reportes-farmacia/${id}/pagar`, { referencia: 'TRF-001' }, fin.t);
    assert.equal(pg.status, 200); assert.equal(pg.body.item.pagoCuenta.numero, '····6789');
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/pagar`, {}, fin.t)).status, 409, 'una sola vez');
    assert.ok(store.audit.some((a) => a.action === 'reporte_farmacia_pagado'));
    // Rechazo con motivo
    const c2 = await call('POST', '/api/reportes-farmacia', { ...base, desde: '2026-11-16', hasta: '2026-11-19', paginas: [{ foto: jpg(5) }] }, dep2.t);
    assert.equal((await call('POST', `/api/reportes-farmacia/${c2.body.item.id}/rechazar`, {}, fin.t)).status, 422);
    assert.equal((await call('POST', `/api/reportes-farmacia/${c2.body.item.id}/rechazar`, { motivo: 'La foto no se lee' }, fin.t)).body.item.estado, 'rechazado');
  } finally { server.close(); }
});

test('reporte de farmacia: la revisión agrega los medicamentos que movió; al aprobar suman al movimiento y al ranking', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada' });
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id }); const sup = await mk('sup', 'supervisor'); const ger = await mk('ger', 'gerencia');
    const acet = await data.insert('medicamentos', { nombre: 'Acetafer', presentacion: '750 mg x100', precio: 39, unidadesPorCaja: 100, activo: true, estado: 'activo' });
    const ser = await data.insert('medicamentos', { nombre: 'Serenus', presentacion: '25 mg x30', precio: 26.33, activo: true, estado: 'activo' });
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `p-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n, 9]).toString('base64') });
    const id = (await call('POST', '/api/reportes-farmacia', { desde: '2026-11-01', hasta: '2026-11-15', monto: '540.79', paginas: [{ foto: jpg(3) }] }, dep.t)).body.item.id;
    // Medicamentos: solo la revisión, con las reglas de un voucher
    const items = [{ medicamentoId: acet.id, forma: 'caja', cantidad: 4, precio: 39 }, { medicamentoId: ser.id, forma: 'caja', cantidad: 5, precio: 26.33 }];
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/medicamentos`, { items }, dep.t)).status, 403, 'la farmacia no los cambia');
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/medicamentos`, { items: [{ medicamentoId: acet.id, cantidad: 0, precio: 39 }] }, sup.t)).status, 422);
    const g = await call('POST', `/api/reportes-farmacia/${id}/medicamentos`, { items }, sup.t);
    assert.equal(g.status, 200, JSON.stringify(g.body)); assert.equal(g.body.item.itemsTotal, 287.65); assert.equal(g.body.item.items.length, 2);
    // Aprobar con monto editado (motivo) y los medicamentos
    const ap = await call('POST', `/api/reportes-farmacia/${id}/aprobar`, { monto: '287.65', motivo: 'Solo los medicamentos FERSUAZ del reporte', items }, sup.t);
    assert.equal(ap.status, 200); assert.deepEqual([ap.body.item.montoAprobado, ap.body.item.itemsTotal], [287.65, 287.65]);
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/medicamentos`, { items: [] }, sup.t)).status, 409, 'aprobado: no se cambia');
    // Suma al movimiento y al ranking de medicamentos y farmacias
    const mov = (await call('GET', '/api/reportes/territorio?mes=2026-11', null, ger.t)).body;
    const fila = (mov.item ?? mov).filas.find((x) => x.medicamentoId === acet.id);
    assert.equal(fila.vendidasVoucher, 4, 'las 4 cajas de Acetafer cuentan como vendidas en la farmacia');
    const top = (mov.item ?? mov).farmaciasTop?.find((x) => x.farmaciaId === f.id);
    assert.ok(top && top.monto === 287.65, JSON.stringify((mov.item ?? mov).farmaciasTop));
    assert.equal(mov.medicamentosTop.find((m) => m.medicamentoId === ser.id).unidades, 5, 'ranking de medicamentos');
  } finally { server.close(); }
});
