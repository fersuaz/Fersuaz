import { hoyRD } from '../src/periodos.js';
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
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id, position: 'Encargado' }); const dep2 = await mk('dep2', 'dependiente', { farmaciaId: f.id, position: 'Encargado' });
    const suelta = await mk('suelta', 'dependiente', { position: 'Encargado' }); const soloDep = await mk('solodep', 'dependiente', { farmaciaId: f.id }); const sup = await mk('sup', 'supervisor'); const fin = await mk('fin', 'finanzas');
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `p-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n, n]).toString('base64') });
    const csv = (n) => ({ tipo: 'text/csv', nombre: `r-${n}.csv`, base64: Buffer.from(`Producto,Cantidad,Precio\nArticulo ejemplo ${n},1,1\n`).toString('base64') });
    const base = { desde: '2026-11-01', hasta: '2026-11-15', monto: '48,350.00', archivo: csv(1) };
    assert.equal((await call('POST', '/api/reportes-farmacia', base, soloDep.t)).status, 403, 'solo el encargado');
    // Validaciones y permisos
    assert.equal((await call('POST', '/api/reportes-farmacia', base, suelta.t)).status, 409, 'sin farmacia ligada');
    assert.equal((await call('POST', '/api/reportes-farmacia', base, sup.t)).status, 403);
    const mal = await call('POST', '/api/reportes-farmacia', { desde: '2026-11-15', hasta: '2026-11-01', monto: '0' }, dep.t);
    assert.equal(mal.status, 422); assert.ok(mal.body.fields.hasta && mal.body.fields.monto && mal.body.fields.archivo);
    assert.equal((await call('POST', '/api/reportes-farmacia', { ...base, hasta: '2026-11-25' }, dep.t)).status, 422, 'fecha futura');
    const foto = await call('POST', '/api/reportes-farmacia', { ...base, archivo: undefined, paginas: [{ foto: jpg(1) }] }, dep.t);
    assert.equal(foto.status, 422, 'no se aceptan fotos'); assert.match(foto.body.fields.archivo, /No se aceptan fotos/);
    // Carga
    const c = await call('POST', '/api/reportes-farmacia', base, dep.t);
    assert.equal(c.status, 201, JSON.stringify(c.body));
    assert.deepEqual([c.body.item.montoDeclarado, c.body.item.estado, c.body.item.paginas.length], [48350, 'pendiente', 1]);
    assert.equal((await call('POST', '/api/reportes-farmacia', { ...base, desde: '2026-11-16', hasta: '2026-11-17' }, dep2.t)).status, 409, 'archivo ya cargado en otro reporte');
    // Otra dependiente de la misma farmacia ve el reporte; la de otra farmacia, no
    assert.equal((await call('GET', '/api/reportes-farmacia', null, dep2.t)).body.items.length, 1);
    // Un voucher aprobado en el período: aviso para quien revisa
    await data.insert('vouchers', { dependienteId: dep2.u.id, referencia: 'x', fecha: '2026-11-05', items: [], total: 6200, estado: 'aprobado' });
    const lista = (await call('GET', '/api/reportes-farmacia?estado=pendiente', null, sup.t)).body.items;
    assert.equal(lista.length, 1); assert.match(lista[0].avisos[0].texto, /1 voucher\(s\) aprobado\(s\).*6,200\.00/);
    assert.equal(lista[0].farmacia, 'Farmacia Ejemplo');
    // Aprobar con otro monto: el motivo es opcional (aquí se pone uno)
    const id = c.body.item.id;
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/aprobar`, {}, dep.t)).status, 403);
    const ap = await call('POST', `/api/reportes-farmacia/${id}/aprobar`, { monto: '42,150', motivo: 'Se descuenta el voucher ya aprobado' }, sup.t);
    assert.equal(ap.status, 200); assert.deepEqual([ap.body.item.estado, ap.body.item.montoAprobado, ap.body.item.montoComision, Number(ap.body.item.comisionPct)], ['aprobado', 42150, 4215, 10]);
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
    // Se le paga a la farmacia la comisión (10 % por defecto), no lo que vendió.
    assert.deepEqual([pp.body.reporte.monto, pp.body.reporte.ventas, pp.body.reporte.pct, pp.body.cuenta.numero], [4215, 42150, 10, '123456789']);
    const pg = await call('POST', `/api/reportes-farmacia/${id}/pagar`, { referencia: 'TRF-001' }, fin.t);
    assert.equal(pg.status, 200); assert.equal(pg.body.item.pagoCuenta.numero, '····6789');
    assert.equal((await call('POST', `/api/reportes-farmacia/${id}/pagar`, {}, fin.t)).status, 409, 'una sola vez');
    assert.ok(store.audit.some((a) => a.action === 'reporte_farmacia_pagado'));
    // Reporte de pagos: fecha de carga, de aprobación y de pago del reporte de farmacia.
    const rp = (await call('GET', '/api/finanzas/reporte?estado=pagado&tipo=farmacia', null, fin.t)).body.items.find((x) => x.id === `reporte:${id}`);
    const re = (await data.get('reportesFarmacia', id));
    assert.deepEqual([rp.fechaCarga, rp.fechaAprobacion, rp.fechaPago, rp.neto], [hoyRD(new Date(re.createdAt)), hoyRD(new Date(re.decididoAt)), hoyRD(new Date(re.pagadoAt)), 4215]);
    const c2 = await call('POST', '/api/reportes-farmacia', { ...base, desde: '2026-11-16', hasta: '2026-11-19', archivo: csv(5) }, dep2.t);
    // Rechazo sin motivo: queda con el motivo por defecto
    const rz = (await call('POST', `/api/reportes-farmacia/${c2.body.item.id}/rechazar`, {}, fin.t)).body.item;
    assert.deepEqual([rz.estado, rz.motivo], ['rechazado', 'Reporte rechazado por FERSUAZ']);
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
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id, position: 'Encargado' }); const sup = await mk('sup', 'supervisor'); const ger = await mk('ger', 'gerencia');
    const acet = await data.insert('medicamentos', { nombre: 'Acetafer', presentacion: '750 mg x100', precio: 39, unidadesPorCaja: 100, activo: true, estado: 'activo' });
    const ser = await data.insert('medicamentos', { nombre: 'Serenus', presentacion: '25 mg x30', precio: 26.33, activo: true, estado: 'activo' });
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `p-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n, 9]).toString('base64') });
    const id = (await call('POST', '/api/reportes-farmacia', { desde: '2026-11-01', hasta: '2026-11-15', monto: '540.79', archivo: { tipo: 'text/csv', nombre: 'r-3.csv', base64: Buffer.from('Producto,Cantidad,Precio\nArticulo ejemplo 3,1,1\n').toString('base64') } }, dep.t)).body.item.id;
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

// PDF de ejemplo con texto (como el que exporta el sistema de una farmacia).
function pdfTexto(lineas) {
  const cuerpo = lineas.map((l, i) => `BT /F1 10 Tf 40 ${780 - i * 14} Td (${l.replace(/[()\\]/g, '')}) Tj ET`).join('\n');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${cuerpo.length} >>\nstream\n${cuerpo}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('lectura de medicamentos: nombre del catálogo, cantidad, precio e importe (también en el renglón siguiente)', async () => {
  const { medicamentosEnFilas, numerosDe, juntarLineas } = await import('../src/lectura-medicamentos.js');
  const cat = [{ id: 'a', nombre: 'Acetafer', presentacion: '750 mg x100' }, { id: 'a5', nombre: 'Acetafer', presentacion: '500 mg' }, { id: 'k', nombre: 'Ketoflax Clin', presentacion: 'C/7 Óvulos' }];
  assert.deepEqual(numerosDe('Acetafer 750mg x100 4.00 1,190.00 RD$39'), [4, 1190, 39]);
  const filas = [['Acetafer 750mg x100 CAPSULA'], ['4.00', '39.00', '0.00', '156.00'], ['Acetaminofen Mk 500mg x100'], ['2.00', '8.03', '0.00', '16.06'], ['KETOFLAX CLIN C/7 OVULOS   3   396.67   1,190.00']];
  const r = medicamentosEnFilas(filas, cat);
  assert.deepEqual(r.map((x) => [x.medicamentoId, x.cantidad, x.precio, x.importe]), [['a', 4, 39, 156], ['k', 3, 396.67, 1190]], 'Acetaminofén no es Acetafer; la presentación 750 elige la correcta');
  assert.deepEqual(juntarLineas([...r, { ...r[0] }]).find((x) => x.medicamentoId === 'a').cantidad, 8);
});

test('reporte de farmacia en PDF con texto: el sistema propone los medicamentos', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada' });
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id, position: 'Encargado' }); const sup = await mk('sup', 'supervisor');
    const acet = await data.insert('medicamentos', { nombre: 'Acetafer', presentacion: '750 mg x100', precio: 39, activo: true, estado: 'activo' });
    const ser = await data.insert('medicamentos', { nombre: 'Serenus', presentacion: '25 mg x30', precio: 26.33, activo: true, estado: 'activo' });
    const pdf = pdfTexto(['FARMACIA EJEMPLO, VENTAS DEL PERIODO', 'Acetafer 750mg x100 CAPSULA', '4.00 39.00 0.00 156.00', 'Enalapril 20mg x100 TABLETA', '10.00 12.60 0.00 126.00', 'Serenus 25mg x30 COMPRIMIDO', '5.00 26.33 0.00 131.65', 'Total a Pagar: 413.65']);
    const id = (await call('POST', '/api/reportes-farmacia', { desde: '2026-11-01', hasta: '2026-11-15', monto: '413.65', archivo: { tipo: 'application/pdf', nombre: 'reporte.pdf', base64: pdf.toString('base64') } }, dep.t)).body.item.id;
    assert.equal((await call('GET', `/api/reportes-farmacia/${id}/leer`, null, dep.t)).status, 403, 'solo la revisión');
    const l = (await call('GET', `/api/reportes-farmacia/${id}/leer`, null, sup.t)).body;
    assert.deepEqual(l.items.map((x) => [x.medicamentoId, x.cantidad, x.precio]), [[acet.id, 4, 39], [ser.id, 5, 26.33]], 'solo los de FERSUAZ (Enalapril no está en el catálogo)');
    assert.deepEqual([l.total, l.conTexto, l.sinLeer, l.ia], [287.65, 1, 0, false]);
    // Con lo leído se guarda como siempre
    const g = await call('POST', `/api/reportes-farmacia/${id}/medicamentos`, { items: l.items }, sup.t);
    assert.equal(g.body.item.itemsTotal, 287.65);
  } finally { server.close(); }
});

test('reporte de farmacia: no se aceptan fechas que se cruzan con otro reporte de la misma farmacia', async () => {
  const { reporteQueSeCruza, textoCruce } = await import('../src/reportes-farmacia.js');
  const a = { id: 'a', farmaciaId: 'f1', desde: '2026-12-01', hasta: '2026-12-10', estado: 'aprobado' };
  assert.equal(reporteQueSeCruza({ farmaciaId: 'f1', desde: '2026-12-05', hasta: '2026-12-15' }, [a]).id, 'a');
  assert.equal(reporteQueSeCruza({ farmaciaId: 'f1', desde: '2026-12-11', hasta: '2026-12-20' }, [a]), null, 'empieza el día siguiente');
  assert.equal(reporteQueSeCruza({ farmaciaId: 'f2', desde: '2026-12-05', hasta: '2026-12-15' }, [a]), null, 'otra farmacia');
  assert.equal(reporteQueSeCruza({ farmaciaId: 'f1', desde: '2026-12-05', hasta: '2026-12-15' }, [{ ...a, estado: 'rechazado' }]), null, 'rechazado no cuenta');
  assert.match(textoCruce(a), /del 1 de diciembre de 2026 al 10 de diciembre de 2026 \(aprobado\).*empezar el 11 de diciembre de 2026/);

  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-21T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
  try {
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada' });
    const mk = async (k, role, extra = {}) => { await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token; };
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id, position: 'Encargado' }); const sup = await mk('sup', 'supervisor');
    const jpg = (n) => ({ tipo: 'image/jpeg', nombre: `p-${n}.jpg`, base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, n, n, n, n]).toString('base64') });
    const sube = (desde, hasta, n) => call('POST', '/api/reportes-farmacia', { desde, hasta, monto: '1,000', archivo: { tipo: 'text/csv', nombre: `r-${n}.csv`, base64: Buffer.from(`Producto,Cantidad,Precio\nArticulo ejemplo ${n},1,1\n`).toString('base64') } }, dep);
    assert.equal((await sube('2026-12-01', '2026-12-10', 1)).status, 201);
    const cruz = await sube('2026-12-05', '2026-12-15', 2);
    assert.equal(cruz.status, 409); assert.match(cruz.body.error, /empezar el 11 de diciembre/);
    assert.equal((await sube('2026-12-11', '2026-12-20', 3)).status, 201, 'sin días repetidos sí se acepta');
    // Un reporte viejo (cargado antes de la regla) que se cruza con uno aprobado no se puede aprobar
    const viejo = await data.insert('reportesFarmacia', { farmaciaId: f.id, cargadoPor: 'x', desde: '2026-12-08', hasta: '2026-12-12', paginas: [], montoDeclarado: 500, estado: 'pendiente' });
    const prim = (await data.list('reportesFarmacia')).find((x) => x.desde === '2026-12-01');
    assert.equal((await call('POST', `/api/reportes-farmacia/${prim.id}/aprobar`, {}, sup)).status, 200);
    const ap = await call('POST', `/api/reportes-farmacia/${viejo.id}/aprobar`, {}, sup);
    assert.equal(ap.status, 409); assert.match(ap.body.error, /Recházalo/);
    assert.equal((await call('POST', `/api/reportes-farmacia/${viejo.id}/rechazar`, { motivo: 'Fechas repetidas' }, sup)).status, 200);
  } finally { server.close(); }
});
