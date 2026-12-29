// Reporte de farmacia con varios archivos, monto opcional, y la dependiente que se cambia sola a encargado (29/12/2026).
// Datos de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

const b64 = (t) => Buffer.from(t).toString('base64');

test('dependiente se cambia a encargado, sube varios archivos y el monto es opcional', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-15T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', position: 'Dependiente', farmaciaId: far.id });
    await store.createUser({ fullName: 'Gerencia Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: ph, role: 'gerencia' });
    await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 80, activo: true });
    const td = (await call('POST', '/api/auth/login', { email: 'd@x.do', password: 'clave123456' })).body.token;
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const ts = (await call('POST', '/api/auth/login', { email: 's@x.do', password: 'clave123456' })).body.token;

    // Como dependiente no puede cargar reportes; se cambia sola a encargado.
    const csv1 = { nombre: 'ventas-1.csv', base64: b64('Producto,Cantidad,Precio,Importe\nJarabe Ejemplo,10,100.00,1000.00\n') };
    assert.equal((await call('POST', '/api/reportes-farmacia', { desde: '2026-12-01', hasta: '2026-12-07', archivos: [csv1] }, td)).status, 403);
    assert.equal((await call('POST', '/api/mi-cargo/encargado', {}, ts)).status, 403, 'solo cuentas de farmacia');
    const c = await call('POST', '/api/mi-cargo/encargado', {}, td);
    assert.equal(c.status, 200, JSON.stringify(c.body)); assert.equal(c.body.item.cargo, 'Encargado');
    assert.equal((await store.findUserById(dep.id)).position, 'Encargado');
    const notifs = (await call('GET', '/api/notificaciones', null, tg)).body.items ?? [];
    assert.ok(notifs.some((x) => /encargado/i.test(x.titulo)), 'la gerencia recibe el aviso');
    assert.equal((await call('POST', '/api/mi-cargo/encargado', {}, td)).status, 200, 'repetir no falla');

    // Varios archivos: se guardan todos y el monto sale de la suma de lo leído.
    const csv2 = { nombre: 'ventas-2.csv', base64: b64('Producto,Cantidad,Precio,Importe\nJarabe Ejemplo,5,100.00,500.00\n') };
    const pdfFalso = { nombre: 'nota.txt', base64: b64('hola') };
    const malo = await call('POST', '/api/reportes-farmacia', { desde: '2026-12-01', hasta: '2026-12-07', archivos: [csv1, pdfFalso] }, td);
    assert.equal(malo.status, 422); assert.match(malo.body.fields.archivo, /Archivo 2/);
    const dup = await call('POST', '/api/reportes-farmacia', { desde: '2026-12-01', hasta: '2026-12-07', archivos: [csv1, csv1] }, td);
    assert.equal(dup.status, 409, 'el mismo archivo dos veces');
    const r = await call('POST', '/api/reportes-farmacia', { desde: '2026-12-01', hasta: '2026-12-07', archivos: [csv1, csv2] }, td);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const rep = (await data.list('reportesFarmacia'))[0];
    assert.equal(rep.paginas.length, 2); assert.equal(rep.montoDeclarado, 1500);
    assert.equal(rep.items.reduce((t, x) => t + x.cantidad, 0), 15, 'se leen las líneas de los dos archivos');

    // Sin monto y sin nada leído: se acepta; quien revisa pone el monto al aprobar.
    const sinLeer = { nombre: 'otro.csv', base64: b64('Producto,Cantidad\nProducto ajeno,3\n') };
    const r2 = await call('POST', '/api/reportes-farmacia', { desde: '2026-12-08', hasta: '2026-12-14', archivos: [sinLeer] }, td);
    assert.equal(r2.status, 201, JSON.stringify(r2.body));
    const rep2 = (await data.list('reportesFarmacia')).find((x) => x.id === r2.body.item.id);
    assert.equal(rep2.montoDeclarado, null);
    // Un monto mal escrito sí se rechaza.
    assert.equal((await call('POST', '/api/reportes-farmacia', { desde: '2026-12-15', hasta: '2026-12-15', archivos: [{ nombre: 'oct.csv', base64: b64('a,b\n1,2\n') }], monto: 'mucho' }, td)).status, 422);
  } finally { server.close(); }
});

test('reporte: solo del mes en curso y sin repetir días ya usados', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-15T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    await store.createUser({ fullName: 'Encargada Ejemplo', email: 'e@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'dependiente', position: 'Encargado', farmaciaId: far.id });
    const t = (await call('POST', '/api/auth/login', { email: 'e@x.do', password: 'clave123456' })).body.token;
    const arch = (n) => ({ nombre: `r${n}.csv`, base64: b64(`Producto,Cantidad\nAjeno,${n}\n`) });
    const mesPasado = await call('POST', '/api/reportes-farmacia', { desde: '2026-11-20', hasta: '2026-12-05', archivos: [arch(1)] }, t);
    assert.equal(mesPasado.status, 422); assert.match(mesPasado.body.fields.desde, /mes en curso/);
    assert.equal((await call('POST', '/api/reportes-farmacia', { desde: '2026-12-01', hasta: '2026-12-10', archivos: [arch(2)] }, t)).status, 201);
    const repetido = await call('POST', '/api/reportes-farmacia', { desde: '2026-12-05', hasta: '2026-12-12', archivos: [arch(3)] }, t);
    assert.equal(repetido.status, 409, 'los días del 5 al 10 ya se usaron');
    assert.equal((await call('POST', '/api/reportes-farmacia', { desde: '2026-12-11', hasta: '2026-12-15', archivos: [arch(4)] }, t)).status, 201);
  } finally { server.close(); }
});
