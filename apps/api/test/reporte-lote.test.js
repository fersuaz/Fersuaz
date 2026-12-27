import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { leerFilas } from '../src/hojas.js';
import { faltaCuenta } from '../src/reporte-lote.js';

// Datos de ejemplo: ningún nombre ni cuenta real.
test('lote de pagos: completos y pendientes de cuenta, PDF y Excel, correos de directivos, recordatorio y envío automático', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const correos = [];
  const correo = { activo: true, enviar: async (m) => { correos.push(m); return { enviado: true }; } };
  let reloj = new Date('2027-01-01T13:00:00Z'); // viernes 1: primer día laboral
  const app = createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), correo, now: () => reloj });
  const server = createServer(app).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); const tipo = r.headers.get('content-type') ?? ''; return { status: r.status, tipo, body: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  const login = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
    await store.createUser({ fullName: 'Sup Ejemplo', email: 's@x.do', status: 'activo', passwordHash: ph, role: 'supervisor' });
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const far2 = await data.insert('farmacias', { nombre: 'Farmacia Sin Cuenta Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: far.id });
    const dep2 = await store.createUser({ fullName: 'Dependiente Dos Ejemplo', email: 'd2@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: far2.id });
    await data.insert('cuentasBanco', { farmaciaId: far.id, banco: 'popular', tipo: 'corriente', numero: '7001112223', titular: 'Farmacia Ejemplo SRL' });
    await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-11', desde: '2026-11-01', hasta: '2026-11-30', ventas: 10000, porcentaje: 10, comision: 1000, voucherIds: [] });
    await data.insert('cierres', { dependienteId: dep2.id, periodo: '2026-11', desde: '2026-11-01', hasta: '2026-11-30', ventas: 5000, porcentaje: 10, comision: 500, voucherIds: [] });
    const tf = await login('f@x.do'); const ts = await login('s@x.do');

    // 1) El lote: 2 listos, 1 con cuenta completa y 1 pendiente de cuenta.
    assert.equal((await call('GET', '/api/finanzas/lote', null, ts)).status, 403, 'supervisión no lo ve');
    const l = (await call('GET', '/api/finanzas/lote', null, tf)).body;
    assert.deepEqual([l.totales.listos, l.totales.completos, l.totales.pendientes, l.totales.netoCompletos, l.totales.netoPendientes], [2, 1, 1, 1000, 500]);
    assert.deepEqual([l.listos[0].numero, l.listos[0].titular], ['7001112223', 'Farmacia Ejemplo SRL'], 'cuenta completa: sin ella no se puede pagar');
    assert.equal(l.pendientes[0].falta, 'No tiene cuenta de banco');

    // 2) PDF y Excel.
    const pdf = await call('GET', '/api/finanzas/lote/pdf', null, tf);
    assert.equal(pdf.tipo, 'application/pdf'); assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    const xl = await call('GET', '/api/finanzas/lote/xlsx', null, tf);
    assert.match(xl.tipo, /spreadsheetml/);
    const filas = leerFilas(xl.body, 'lote.xlsx').map((f) => f.celdas);
    assert.deepEqual(filas[0], ['Concepto', 'Cantidad', 'Neto']);
    assert.deepEqual(filas.slice(1).map((f) => f.slice(0, 2)), [['Listos para pagar', '2'], ['Con cuenta completa', '1'], ['Pendientes de cuenta', '1'], ['Banco Popular', '1']], 'y una fila por banco');
    assert.ok(xl.body.length > 0);

    // 3) Correos de directivos: validación, guardado y prueba.
    assert.equal((await call('POST', '/api/finanzas/lote/envio', { correos: ['no-es-correo'] }, tf)).status, 422);
    const cfg = (await call('POST', '/api/finanzas/lote/envio', { correos: ['Direccion@Ejemplo.do', 'gerencia@ejemplo.do', 'gerencia@ejemplo.do'], cuando: 'lote_y_pago' }, tf)).body;
    assert.deepEqual([cfg.correos, cfg.cuando], [['direccion@ejemplo.do', 'gerencia@ejemplo.do'], 'lote_y_pago']);
    const pr = (await call('POST', '/api/finanzas/lote/envio/prueba', null, tf)).body;
    assert.equal(pr.enviados, 2);
    const deLote = () => correos.filter((m) => /Reporte de pagos|Pagos registrados/.test(m.asunto));
    assert.match(deLote()[0].asunto, /^\[Prueba\] Reporte de pagos: 1 listos, 1 pendientes de cuenta$/);
    assert.deepEqual(deLote()[0].adjuntos.map((a) => [a.nombre, a.tipo]), [['Reporte-pagos-2027-01.pdf', 'application/pdf'], ['Reporte-pagos-2027-01.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']]);
    assert.match(deLote()[0].texto, /Pendientes de cuenta: 1 \(RD\$ 500\.00\)/);

    // 4) Recordarle al pendiente que agregue su cuenta.
    const rec = (await call('POST', '/api/finanzas/lote/recordar', { clave: l.pendientes[0].beneficiarioClave }, tf)).body;
    assert.equal(rec.avisados, 1);
    assert.ok((await data.list('notificaciones', { usuarioId: dep2.id })).some((x) => x.tipo === 'cuenta_banco'));

    // 5) Primer día laboral del mes: además del aviso a finanzas, los directivos reciben el reporte.
    correos.length = 0;
    const r = await app.recordatorios.revisar();
    assert.equal(r.corrio.find(([k]) => k === 'lotePagos')[1].directivos, 2);
    assert.equal(deLote().length, 2);

    // 6) Con «lote y pago»: al pagar en lote, otro envío con lo que queda.
    correos.length = 0;
    const rep = (await call('GET', '/api/finanzas/reporte?estado=por_pagar', null, tf)).body;
    const pago = await call('POST', '/api/finanzas/pagar-lote', { items: rep.items.filter((x) => x.conCuenta).map((x) => ({ id: x.id, neto: x.neto })), referencia: 'EJ-LOTE' }, tf);
    assert.equal(pago.status, 200, JSON.stringify(pago.body));
    await new Promise((res) => setTimeout(res, 50));
    assert.ok(deLote().some((m) => /^Pagos registrados: 0 listos, 1 pendientes de cuenta$/.test(m.asunto)), deLote().map((m) => m.asunto).join(' | '));
  } finally { server.close(); }
});

test('qué le falta a la cuenta', () => {
  assert.equal(faltaCuenta({ conCuenta: false }), 'No tiene cuenta de banco');
  assert.equal(faltaCuenta({ conCuenta: true, numero: '1', banco: 'BHD', titular: null }), 'Falta el titular de la cuenta');
  assert.equal(faltaCuenta({ conCuenta: true, numero: '1', banco: 'BHD', titular: 'Ejemplo' }), null);
});

test('lote: una hoja por banco con su total y nombres de hoja válidos', async () => {
  const { hojasPorBanco } = await import('../src/reporte-lote.js');
  const hs = hojasPorBanco([
    { beneficiario: 'Ana Ejemplo', banco: 'Banco Popular', numero: 123456789, tipoCuenta: 'Ahorro', titular: 'Ana Ejemplo', identificacion: '00100000001', neto: 1500.5, periodo: 'Comisión' },
    { beneficiario: 'Luis Ejemplo', banco: 'BHD', numero: '555555', tipoCuenta: 'Corriente', neto: 300, periodo: 'Aporte' },
    { beneficiario: 'Rosa Ejemplo', banco: 'Banco Popular', numero: '777777', tipoCuenta: 'Ahorro', neto: 200, periodo: 'Comisión' },
    { beneficiario: 'Marta Ejemplo', banco: 'Asociación La Nacional de Ahorros y Préstamos', numero: '888888', neto: 10, periodo: 'x' },
  ]);
  assert.deepEqual(hs.map((h) => [h.banco, h.filas.length - 1, h.total]), [['Banco Popular', 2, 1700.5], ['Asociación La Nacional de Ahorros y Préstamos', 1, 10], ['BHD', 1, 300]]);
  assert.ok(hs.every((h) => h.hoja.length <= 31 && !/[\\/?*:[\]]/.test(h.hoja)));
  assert.deepEqual(hs[0].filas[0].slice(0, 3), ['Ana Ejemplo', '00100000001', '123456789'], 'número de cuenta como texto (no se pierden ceros)');
  assert.deepEqual(hs[0].filas.at(-1).slice(0, 1).concat(hs[0].filas.at(-1)[5]), ['Total', 1700.5]);
});
