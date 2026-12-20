import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

// Datos de ejemplo: ningún nombre ni cuenta real.
test('reporte de pagos: marcar todo y pagar de una vez, sin pagar dos veces ni pagar lo que no se puede', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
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
    await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-10', desde: '2026-10-01', hasta: '2026-10-31', ventas: 10000, porcentaje: 10, comision: 1000, voucherIds: [] });
    await data.insert('cierres', { dependienteId: dep2.id, periodo: '2026-10', desde: '2026-10-01', hasta: '2026-10-31', ventas: 5000, porcentaje: 10, comision: 500, voucherIds: [] });
    await data.insert('aporteConfigs', { tipo: 'mensual', version: 1, config: { isrPct: 10, categorias: [{ id: 'C1', etiqueta: 'C1' }] } });
    const med = await data.insert('medicos', { nombre: 'Ejemplo Médico', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'La Vega', estado: 'validado' });
    const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'mensual', fechaAceptacion: '2026-01-01', fechaInicio: '2026-01-01', fechaActivacion: '2026-01-01', montoMensual: 5000, medicamentos: [] });
    await data.insert('aportePeriodos', { participacionId: p.id, tipo: 'mensual', mes: '2026-01', entrada: {}, resultado: {}, generado: 5000, pagable: 5000, diferido: 0, logrado: true, fuente: 'cierre' });
    await data.insert('cuentasBanco', { medicoId: med.id, banco: 'bhd', tipo: 'ahorro', numero: '1234567890', titular: 'Ejemplo Médico' });

    const tf = await login('f@x.do'); const ts = await login('s@x.do');
    const rep = (await call('GET', '/api/finanzas/reporte?estado=por_pagar', null, tf)).body;
    assert.equal(rep.items.length, 3);
    const todo = rep.items.map((x) => ({ id: x.id, neto: x.neto }));

    // Solo finanzas, gerencia y administración. Sin nada marcado no hace nada.
    assert.equal((await call('POST', '/api/finanzas/pagar-lote', { items: todo }, ts)).status, 403);
    assert.equal((await call('POST', '/api/finanzas/pagar-lote', { items: [] }, tf)).status, 422);

    // Un monto visto que ya no es el actual no se paga.
    const med1 = rep.items.find((x) => x.tipo === 'medico');
    const malo = await call('POST', '/api/finanzas/pagar-lote', { items: [{ id: med1.id, neto: med1.neto + 1 }] }, tf);
    assert.equal(malo.status, 200); assert.equal(malo.body.pagados.length, 0); assert.match(malo.body.errores[0].motivo, /monto cambió/);

    // Marcar todo y pagar: se pagan los dos con cuenta; el de la farmacia sin cuenta queda fuera con su motivo.
    const r = await call('POST', '/api/finanzas/pagar-lote', { items: todo, referencia: 'LOTE-EJEMPLO-1' }, tf);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.pagados.map((x) => x.beneficiario).sort(), ['Dependiente Ejemplo', 'Ejemplo Médico']);
    assert.equal(r.body.total, 5500, '4,500 neto del médico (ISR 10 %) + 1,000 de comisión');
    assert.deepEqual(r.body.errores.map((x) => [x.beneficiario, x.motivo]), [['Dependiente Dos Ejemplo', 'No tiene cuenta de banco.']]);
    assert.equal(r.body.pagados.find((x) => x.tipo === 'dependiente').destinatario, 'farmacia');

    // Pagar otra vez lo mismo no paga nada.
    const otra = (await call('POST', '/api/finanzas/pagar-lote', { items: todo }, tf)).body;
    assert.equal(otra.pagados.length, 0); assert.equal(otra.errores.filter((x) => /Ya no está por pagar/.test(x.motivo)).length, 2);

    // Quedan en Pagados con la referencia, y queda constancia del lote.
    const mes = new Date().toISOString().slice(0, 7);
    const pagados = (await call('GET', `/api/finanzas/reporte?estado=pagado&mes=${mes}`, null, tf)).body.items;
    assert.equal(pagados.length, 2);
    assert.ok(pagados.every((x) => x.referencia === 'LOTE-EJEMPLO-1' || x.tipo === 'medico'));
    assert.equal((await data.list('aportePagos'))[0].referencia, 'LOTE-EJEMPLO-1');
    const aud = await store.listAudit({ actions: ['pagos_en_lote'] });
    assert.ok(aud.some((a) => a.after.pagados === 2 && a.after.total === 5500));
  } finally { server.close(); }
});

test('lote de pagos: el primer día laboral del mes finanzas recibe el lote armado; no paga nada; fin de semana pasa al lunes', async () => {
  const { esPrimerDiaLaboral } = await import('../src/recordatorios.js');
  // Enero 2027 empieza viernes; mayo 2027 sábado (→ lunes 3); agosto 2027 domingo (→ lunes 2).
  assert.equal(esPrimerDiaLaboral('2027-01-01'), true);
  assert.equal(esPrimerDiaLaboral('2027-05-01'), false); assert.equal(esPrimerDiaLaboral('2027-05-02'), false); assert.equal(esPrimerDiaLaboral('2027-05-03'), true);
  assert.equal(esPrimerDiaLaboral('2027-08-01'), false); assert.equal(esPrimerDiaLaboral('2027-08-02'), true);
  assert.equal(esPrimerDiaLaboral('2027-02-01'), true); assert.equal(esPrimerDiaLaboral('2027-02-02'), false, 'el 1 ya fue laboral');
  assert.equal(esPrimerDiaLaboral('2027-03-22'), false);
  const store = new MemoryStore(); const data = new MemoryData();
  let reloj = new Date('2027-01-01T13:00:00Z');
  const app = createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => reloj });
  const ph = await hashPassword('clave123456');
  const fin = await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
  const far = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo', provincia: 'La Vega', municipio: 'La Vega', estado: 'validada' });
  const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'd@x.do', status: 'activo', passwordHash: ph, role: 'dependiente', farmaciaId: far.id });
  await data.insert('cuentasBanco', { farmaciaId: far.id, banco: 'popular', tipo: 'corriente', numero: '7001112223', titular: 'Farmacia Ejemplo SRL' });
  await data.insert('cierres', { dependienteId: dep.id, periodo: '2026-11', desde: '2026-11-01', hasta: '2026-11-30', ventas: 10000, porcentaje: 10, comision: 1000, voucherIds: [] });
  const r = await app.recordatorios.revisar();
  const lote = r.corrio.find(([k]) => k === 'lotePagos');
  assert.ok(lote, 'corrió el viernes 1'); assert.equal(lote[1].pagos, 1); assert.equal(lote[1].total, 1000);
  const avisos = (await data.list('notificaciones', { usuarioId: fin.id })).filter((x) => x.tipo === 'lote_pagos');
  assert.equal(avisos.length, 1); assert.match(avisos[0].titulo, /Lote de pagos listo: 1 pago por RD\$1,000\.00/); assert.match(avisos[0].texto, /1 a dependientes/);
  assert.equal((await data.list('cierres'))[0].pagadoAt ?? null, null, 'no paga nada');
  for (const d of ['2027-01-04', '2027-01-22', '2027-01-28']) { reloj = new Date(`${d}T13:00:00Z`); assert.equal((await app.recordatorios.revisar()).corrio.some(([k]) => k === 'lotePagos'), false, d); }
});
