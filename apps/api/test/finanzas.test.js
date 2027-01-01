import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('panel de finanzas: por pagar de médicos y farmacias, tareas de hoy, pagos y trazabilidad', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-23T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const fin = await mk('fin', 'finanzas'); const sup = await mk('sup', 'supervisor');
    const f = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'Espaillat', municipio: 'Moca', estado: 'validada' });
    const dep = await mk('dep', 'dependiente', { farmaciaId: f.id, position: 'Encargado' });
    const med = await data.insert('medicos', { nombre: 'Dra. Ejemplo Pago', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
    const tab = await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 100, activo: true });
    await call('POST', '/api/aportes/config/mensual', { diaPago: 5, isrPct: 10, categorias: [{ etiqueta: 'C1', mesesMinimos: 1 }] }, ger.t);
    const m = (await call('POST', '/api/aportes/participaciones', { tipo: 'mensual', medicoId: med.id, fechaAceptacion: '2026-09-01', fechaInicio: '2026-09-01', montoMensual: 5000, medicamentos: [{ medicamentoId: tab.id, categoria: 'C1' }] }, ger.t)).body.item;
    // Octubre ya se puede pagar (desde el 5 de noviembre); diciembre todavía no
    for (const mes of ['2026-10', '2026-11']) await data.insert('aportePeriodos', { participacionId: m.id, tipo: 'mensual', mes, configId: null, entrada: {}, resultado: { meds: [] }, generado: 5000, pagable: 5000, diferido: 0, logrado: true, fuente: 'historico', cerradoPor: ger.u.id });
    // Un reporte aprobado de la farmacia
    const jpg = { tipo: 'image/jpeg', nombre: 'p.jpg', base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9]).toString('base64') };
    const rep = (await call('POST', '/api/reportes-farmacia', { desde: '2026-12-01', hasta: '2026-12-20', monto: '21900', archivo: { tipo: 'text/csv', nombre: 'r.csv', base64: Buffer.from('Producto,Cantidad,Precio\nArticulo ejemplo,1,1\n').toString('base64') } }, dep.t)).body.item;
    await call('POST', `/api/reportes-farmacia/${rep.id}/aprobar`, {}, sup.t);
    assert.equal((await call('GET', '/api/finanzas/panel', null, sup.t)).status, 403, 'la supervisión no ve el panel de finanzas');
    const p1 = (await call('GET', '/api/finanzas/panel', null, fin.t)).body;
    assert.equal(p1.porPagar.length, 3, JSON.stringify(p1.porPagar.map((x) => x.concepto)));
    const oct = p1.porPagar.find((x) => x.clave === '2026-10');
    assert.deepEqual([oct.tipo, oct.listo, oct.monto, oct.isr, oct.neto, oct.conCuenta], ['medico', true, 5000, 500, 4500, false]);
    assert.equal(p1.totales.listoCantidad, 3, 'octubre, noviembre (4.ª semana: desde el 22 dic) y el reporte');
    assert.equal(p1.totales.listoFarmacias, 2190); // 10 % de comisión sobre RD$21,900
    assert.equal(p1.totales.sinCuenta, 3);
    assert.ok(p1.tareas.every((t) => t.clase === 'cuenta'), 'sin cuentas: la tarea es pedirlas');
    // Con cuentas: las tareas pasan a "pagar"
    await call('POST', `/api/aportes/medicos/${med.id}/banco`, { banco: 'popular', tipo: 'ahorro', numero: '1234567', titular: 'Dra. Ejemplo Pago', correo: 'pago@ejemplo.do', identificacion: '00112345678' }, fin.t);
    await call('POST', `/api/farmacia/banco?farmaciaId=${f.id}`, { banco: 'bhd', tipo: 'corriente', numero: '7654321', identificacion: '101123456' }, fin.t);
    const p2 = (await call('GET', '/api/finanzas/panel', null, fin.t)).body;
    assert.equal(p2.tareas.filter((t) => t.clase === 'pagar').length, 3);
    // Pagar y ver el historial y la trazabilidad
    assert.equal((await call('POST', `/api/aportes/participaciones/${m.id}/pagar`, { clave: '2026-10', referencia: 'TRF-1' }, fin.t)).status, 200);
    assert.equal((await call('POST', `/api/reportes-farmacia/${rep.id}/pagar`, { referencia: 'TRF-2' }, fin.t)).status, 200);
    assert.equal((await call('POST', '/api/finanzas/vista', { tipo: 'medico', id: med.id }, fin.t)).body.ok, true);
    const p3 = (await call('GET', '/api/finanzas/panel', null, fin.t)).body;
    assert.equal(p3.porPagar.length, 1);
    assert.deepEqual(p3.pagos.map((x) => [x.tipo, x.neto, x.referencia]).sort(), [['farmacia', 2190, 'TRF-2'], ['medico', 4500, 'TRF-1']]);
    // El pago del aporte queda con la fecha real del servidor (no con el reloj de la prueba): se suma lo del mes del panel.
    assert.equal(p3.totales.pagadoMes, p3.pagos.filter((x) => String(x.fecha).slice(0, 7) === p3.mes).reduce((s, x) => s + x.neto, 0));
    const act = (await call('GET', '/api/finanzas/actividad', null, fin.t)).body.items.map((a) => a.action);
    for (const a of ['aporte_pagado', 'reporte_farmacia_pagado', 'finanzas_cuenta_vista', 'cuenta_banco_medico_registrada']) assert.ok(act.includes(a), a);
    const todos = (await call('GET', '/api/finanzas/actividad?todos=1', null, ger.t)).body.items;
    assert.ok(todos.some((a) => a.actor === 'fin Ejemplo' && a.action === 'aporte_pagado'), 'la gerencia ve la trazabilidad de finanzas');
  } finally { server.close(); }
});
