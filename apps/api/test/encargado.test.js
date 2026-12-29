import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { validateRegistration } from '../src/validation.js';

test('registro: cuenta de farmacia como Dependiente o Encargado', () => {
  const base = { fullName: 'Ana Ejemplo', email: 'a@x.do', password: 'clave123456', role: 'dependiente', pharmacy: 'Farmacia Ejemplo', province: 'La Vega', acceptsPrivacy: true, phone: '8095550101' };
  assert.equal(validateRegistration({ ...base, position: 'Encargado' }).data.position, 'Encargado');
  assert.equal(validateRegistration({ ...base, position: 'dependiente' }).data.position, 'Dependiente');
  assert.equal(validateRegistration(base).data.position, 'Dependiente', 'sin cargo: Dependiente');
  assert.ok(validateRegistration({ ...base, position: 'Gerente' }).errors.position);
  assert.equal(validateRegistration({ ...base, role: 'representante', position: 'Encargado' }).errors.position.startsWith('Elige tu posición'), true, 'un representante no puede ser encargado');
});

// Datos de ejemplo.
test('encargado: sube el reporte en Excel o CSV, el sistema lee medicamentos, cantidades y precios', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-15T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    await store.createUser({ fullName: 'Encargada Ejemplo', email: 'e@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', position: 'Encargado', farmaciaId: far.id });
    await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 80, activo: true });
    await data.insert('medicamentos', { nombre: 'Crema Ejemplo', precio: 150, activo: true });
    const te = (await call('POST', '/api/auth/login', { email: 'e@x.do', password: 'clave123456' })).body.token;
    const ts = (await call('POST', '/api/auth/login', { email: 's@x.do', password: 'clave123456' })).body.token;
    const csv = 'Producto,Cantidad,Precio,Importe\nJarabe Ejemplo,10,100.00,1000.00\nCrema Ejemplo,2,250.00,500.00\nOtro producto que no es FERSUAZ,5,10,50\n';
    const archivo = { nombre: 'ventas-noviembre.csv', base64: Buffer.from(csv).toString('base64') };

    // Vista previa: no guarda nada.
    const prev = await call('POST', '/api/reportes-farmacia/leer-archivo', { archivo }, te);
    assert.equal(prev.status, 200, JSON.stringify(prev.body));
    assert.deepEqual(prev.body.items.map((x) => [x.medicamento, x.cantidad, x.precio]), [['Jarabe Ejemplo', 10, 100], ['Crema Ejemplo', 2, 250]]);
    assert.equal(prev.body.total, 1500);
    assert.equal((await data.list('reportesFarmacia')).length, 0);
    assert.equal((await call('POST', '/api/reportes-farmacia/leer-archivo', { archivo }, ts)).status, 403, 'solo las cuentas de farmacia');
    assert.ok((await call('POST', '/api/reportes-farmacia/leer-archivo', { archivo: { nombre: 'foto.txt', base64: Buffer.from('hola').toString('base64') } }, te)).body.fields.archivo, 'otro formato no');

    // Enviar: el monto sale de lo leído y los medicamentos quedan cargados para la revisión.
    const r = await call('POST', '/api/reportes-farmacia', { desde: '2026-12-01', hasta: '2026-12-10', archivo }, te);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const rep = (await data.list('reportesFarmacia'))[0];
    assert.equal(rep.montoDeclarado, 1500);
    assert.equal(rep.items.length, 2); assert.equal(rep.itemsTotal, 1500);
    assert.equal(rep.paginas[0].adjunto.tipo, 'text/csv');
    // El mismo archivo otra vez: se rechaza.
    assert.equal((await call('POST', '/api/reportes-farmacia', { desde: '2026-12-11', hasta: '2026-12-14', archivo }, te)).status, 409);
    // La revisión vuelve a leerlo igual.
    const leido = (await call('GET', `/api/reportes-farmacia/${rep.id}/leer`, null, ts)).body;
    assert.equal(leido.items.length, 2);
  } finally { server.close(); }
});
