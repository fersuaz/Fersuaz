import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('finanzas: comisiones de dependientes por pagar, pago a la farmacia o a la dependiente, y reporte de pagos con datos bancarios', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const login = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
    await store.createUser({ fullName: 'Rep Ejemplo', email: 'r@x.do', status: 'activo', passwordHash: ph, role: 'representante', position: 'Visitador' });
    const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
    const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: far.id });
    await data.insert('cuentasBanco', { farmaciaId: far.id, banco: 'popular', tipo: 'corriente', numero: '7001112223', titular: 'Farmacia Ejemplo SRL', identificacion: '1-01-00000-1' });
    const c1 = await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-10', desde: '2026-10-01', hasta: '2026-10-31', ventas: 10000, porcentaje: 10, comision: 1000, voucherIds: [] });
    await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-09', desde: '2026-09-01', hasta: '2026-09-30', ventas: 0, porcentaje: 10, comision: 0, voucherIds: [] });
    // Médico de aporte mensual con un mes listo y su cuenta.
    await data.insert('aporteConfigs', { tipo: 'mensual', version: 1, config: { isrPct: 10, categorias: [{ id: 'C1', etiqueta: 'C1' }] } });
    const med = await data.insert('medicos', { nombre: 'Ejemplo Médico', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'La Vega', estado: 'validado' });
    const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'mensual', fechaAceptacion: '2026-01-01', fechaInicio: '2026-01-01', fechaActivacion: '2026-01-01', montoMensual: 5000, medicamentos: [] });
    await data.insert('aportePeriodos', { participacionId: p.id, tipo: 'mensual', mes: '2026-01', entrada: {}, resultado: {}, generado: 5000, pagable: 5000, diferido: 0, logrado: true, fuente: 'cierre' });
    await data.insert('cuentasBanco', { medicoId: med.id, banco: 'bhd', tipo: 'ahorro', numero: '1234567890', titular: 'Ejemplo Médico', identificacion: '001-0000000-1' });

    const tf = await login('f@x.do'); const tr = await login('r@x.do');
    const panel = (await call('GET', '/api/finanzas/panel', null, tf)).body;
    const com = panel.porPagar.filter((f) => f.tipo === 'dependiente');
    assert.equal(com.length, 1, 'solo el período con comisión'); assert.deepEqual([com[0].neto, com[0].cuentaPropia, com[0].cuentaFarmacia], [1000, false, true]);
    assert.equal(panel.totales.listoDependientes, 1000);

    // Reporte por pagar: todos los tipos, con el número completo de la cuenta.
    assert.equal((await call('GET', '/api/finanzas/reporte', null, tr)).status, 403, 'solo finanzas, gerencia y administración');
    const rep = (await call('GET', '/api/finanzas/reporte?estado=por_pagar', null, tf)).body;
    const fm = rep.items.find((x) => x.tipo === 'medico'); const fd = rep.items.find((x) => x.tipo === 'dependiente');
    assert.deepEqual([fm.tipoNombre, fm.banco, fm.numero, fm.titular, fm.identificacion, fm.monto, fm.isr, fm.neto], ['Aporte mensual', 'BHD', '1234567890', 'Ejemplo Médico', '001-0000000-1', 5000, 500, 4500]);
    assert.deepEqual([fd.tipoNombre, fd.banco, fd.numero, fd.neto], ['Comisión de dependiente', 'Banco Popular', '7001112223', 1000]);
    assert.equal(rep.totales.neto, 5500);
    // Fechas: la comisión de la dependiente muestra cuándo se cargó y aprobó su último voucher; todavía sin pago.
    assert.equal(fd.fechaPago, null); assert.ok('fechaCarga' in fd && 'fechaAprobacion' in fd);
    assert.equal(fm.fechaCarga, null);
    // Perfil del beneficiario (clic en el nombre): contacto y si tiene cuenta.
    assert.deepEqual([fm.perfil.tipo, fm.perfil.id, fm.perfil.especialidad], ['medico', med.id, 'Pediatría']);
    assert.deepEqual([fd.perfil.tipo, fd.perfil.id, fd.perfil.farmacia.nombre, fd.perfil.cuentaPropia, fd.perfil.cuentaFarmacia], ['dependiente', dep.id, 'Farmacia Ejemplo', false, true]);
    // Resumen: lo vendido (volumen) no es lo que se paga; se paga la comisión. Lo pagado y lo pendiente por separado.
    const dr = rep.resumen.porTipo.find((x) => x.tipo === 'Vouchers de dependientes');
    assert.deepEqual([dr.volumen, dr.comisiones, dr.pagado, dr.pendiente], [10000, 1000, 0, 1000]);
    assert.deepEqual([rep.resumen.comisiones, rep.resumen.pendiente, rep.resumen.medicosPendiente], [1000, 1000, 4500]);
    assert.deepEqual((await call('GET', '/api/finanzas/reporte?estado=por_pagar&tipo=rango', null, tf)).body.items, []);
    assert.equal((await call('GET', '/api/finanzas/reporte?tipo=otro', null, tf)).status, 422);

    // Pagar la comisión: a la dependiente no se puede (sin cuenta); a la farmacia sí, una sola vez.
    assert.equal((await call('POST', `/api/finanzas/comisiones/${c1.id}/pagar`, { destinatario: 'dependiente' }, tf)).status, 409);
    assert.equal((await call('POST', `/api/finanzas/comisiones/${c1.id}/pagar`, { destinatario: 'farmacia' }, tr)).status, 403);
    const pg = await call('POST', `/api/finanzas/comisiones/${c1.id}/pagar`, { destinatario: 'farmacia', referencia: 'TRX-1' }, tf);
    assert.equal(pg.status, 200, JSON.stringify(pg.body)); assert.equal(pg.body.item.pagoCuenta.numero, '····2223');
    assert.equal((await call('POST', `/api/finanzas/comisiones/${c1.id}/pagar`, { destinatario: 'farmacia' }, tf)).status, 409, 'no se paga dos veces');

    const pagados = (await call('GET', `/api/finanzas/reporte?estado=pagado&mes=${new Date().toISOString().slice(0, 7)}`, null, tf)).body.items;
    assert.ok(pagados.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.fechaPago)), 'cada pago trae su fecha de pago');
    assert.deepEqual(pagados.map((x) => [x.tipo, x.beneficiario, x.referencia, x.numero]), [['dependiente', 'Farmacia Ejemplo', 'TRX-1', '7001112223']]);
    assert.ok(!(await call('GET', '/api/finanzas/panel', null, tf)).body.porPagar.some((f) => f.tipo === 'dependiente'));
    assert.ok((await store.listAudit({ actions: ['finanzas_reporte_bancario'] })).length >= 2, 'queda constancia de quién abrió el reporte');
  } finally { server.close(); }
});
