import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('aporte anual: cada mes trae sus medicamentos con categoría y %; el apoyo en categoría sin monto no cuenta como logrado', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const cfg = await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { metaMeses: 12, isrPct: 10, categorias: [{ id: 'C1', etiqueta: 'C1', monto: 40000, mesesMinimos: 3 }, { id: 'C5', etiqueta: 'C5', monto: 0, mesesMinimos: 3 }] } });
    const med = await data.insert('medicos', { nombre: 'Ejemplo Danna', especialidad: 'Ginecología', provincia: 'La Vega', municipio: 'La Vega', estado: 'validado' });
    const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'anual', fechaAceptacion: '2026-08-01', fechaInicio: '2026-08-01', medicamentos: [] });
    const per = (mes, meds, logrado) => data.insert('aportePeriodos', { participacionId: p.id, tipo: 'anual', mes, configId: cfg.id, entrada: {}, resultado: { meds }, generado: meds.reduce((s, m) => s + m.monto, 0), pagable: 0, diferido: 0, logrado, ciclo: 1, fuente: 'cierre' });
    await per('2026-08', [{ medicamentoId: 'm1', medicamento: 'Tio dex', categoria: 'C1', pct: 100, monto: 40000 }], true);
    await per('2026-09', [{ medicamentoId: 'm1', medicamento: 'Tio dex', categoria: 'C1', pct: 0, monto: 0 }, { medicamentoId: 'm2', medicamento: 'Jarabe Ejemplo', categoria: 'C5', pct: 35, monto: 0 }], false);
    const d = (await call('GET', `/api/aportes/participaciones/${p.id}`, null, tg)).body.item;
    const [ago, sep] = d.cicloActual.meses;
    assert.equal(ago.logrado, true); assert.equal(ago.meds[0].monto, 40000);
    assert.equal(sep.logrado, false, 'apoyo en categoría sin monto: el mes no cuenta');
    assert.deepEqual(sep.meds.map((m) => [m.medicamento, m.categoria, m.pct, m.motivo]), [['Jarabe Ejemplo', 'C5', 35, 'sin_monto']], 'se muestra el medicamento que apoya, su categoría y su %');
    assert.equal(d.cicloActual.logrados, 1);
  } finally { server.close(); }
});

test('aporte anual: con el ciclo 1 completo, el ciclo 2 queda en curso con lo que pasó y "en espera" no se duplica', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { metaMeses: 12, isrPct: 10, categorias: [{ id: 'C1', etiqueta: 'C1', monto: 40000, mesesMinimos: 7 }] } });
    const med = await data.insert('medicos', { nombre: 'Ejemplo Samuel', especialidad: 'Ginecología', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado' });
    const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'anual', fechaAceptacion: '2026-03-01', fechaInicio: '2026-03-01', metaMeses: 7, medicamentos: [] });
    const meses = ['2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];
    for (const [i, mes] of meses.entries()) {
      const meds = i === 0 ? [] : [{ medicamentoId: 'm1', medicamento: 'Ciprosay', categoria: 'C1', pct: 100, monto: 40000, mesesMinimos: 7 }];
      await data.insert('aportePeriodos', { participacionId: p.id, tipo: 'anual', mes, entrada: {}, resultado: { meds }, generado: meds.length ? 40000 : 0, pagable: 0, diferido: 0, logrado: meds.length > 0, ciclo: 1, fuente: 'historico' });
    }
    const d = (await call('GET', `/api/aportes/participaciones/${p.id}`, null, tg)).body.item;
    assert.deepEqual(d.ciclos.map((c) => [c.ciclo, c.completo]), [[1, true], [2, false]]);
    assert.equal(d.ciclos[1].desde, '2026-10'); assert.equal(d.cicloActual.ciclo, 2);
    // Promedio del ciclo: 6 meses al 100 % y 1 sin receta → 600 ÷ 7 = 85.71 % de RD$ 40,000 = RD$ 34,285.71.
    assert.equal(Object.values(d.ciclos[1].arrastreRecibido).reduce((s, x) => s + x.monto, 0), 34285.71, '6 de 7 meses: pasa al ciclo 2');
    assert.equal(d.totales.pendiente, 34285.71, 'en espera: una sola vez');
    assert.equal(d.totales.generado, 34285.71);
  } finally { server.close(); }
});

test('aporte anual: monto acordado de un ciclo completo; solo gestión, con motivo, se paga ese monto y lo pagado no cambia', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: ph, role: 'gerencia' });
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
    const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
    const tf = (await call('POST', '/api/auth/login', { email: 'f@x.do', password: 'clave123456' })).body.token;
    await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { metaMeses: 12, isrPct: 0, categorias: [{ id: 'C1', etiqueta: 'C1', monto: 40000, mesesMinimos: 1 }] } });
    const med = await data.insert('medicos', { nombre: 'Ejemplo Acuerdo', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'La Vega', estado: 'validado' });
    const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'anual', fechaAceptacion: '2026-01-01', fechaInicio: '2026-01-01', metaMeses: 3, medicamentos: [] });
    for (const [mes, pct] of [['2026-01', 100], ['2026-02', 50], ['2026-03', 0]]) {
      const meds = [{ medicamentoId: 'm1', medicamento: 'Ejemplo', categoria: 'C1', pct, monto: pct ? 40000 * pct / 100 : 0, mesesMinimos: 1 }];
      await data.insert('aportePeriodos', { participacionId: p.id, tipo: 'anual', mes, entrada: {}, resultado: { meds }, generado: 0, pagable: 0, diferido: 0, logrado: pct > 0, ciclo: 1, fuente: 'cierre' });
    }
    const ver = async () => (await call('GET', `/api/aportes/participaciones/${p.id}`, null, tg)).body.item;
    let d = await ver();
    assert.equal(d.porPagar[0].monto, 20000, '(100 + 50 + 0) ÷ 3 = 50 % de 40,000');
    const ruta = `/api/aportes/participaciones/${p.id}/ciclos/1/acuerdo`;
    assert.equal((await call('POST', ruta, { monto: 25000, motivo: 'Acuerdo de ejemplo con el médico' }, tf)).status, 403, 'finanzas no ajusta');
    assert.equal((await call('POST', ruta, { monto: 25000, motivo: 'corto' }, tg)).status, 422, 'sin motivo claro no');
    assert.equal((await call('POST', `/api/aportes/participaciones/${p.id}/ciclos/2/acuerdo`, { monto: 1, motivo: 'Ciclo que sigue en curso' }, tg)).status, 409, 'en curso no se ajusta');
    const r = await call('POST', ruta, { monto: 25000, motivo: 'Acuerdo de ejemplo con el médico' }, tg);
    assert.equal(r.status, 200); assert.deepEqual([r.body.acuerdo.monto, r.body.calculado], [25000, 20000]);
    d = await ver();
    assert.deepEqual([d.porPagar[0].monto, d.porPagar[0].calculado, /monto acordado/.test(d.porPagar[0].titulo)], [25000, 20000, true]);
    assert.equal(d.ciclos[0].acuerdo.motivo, 'Acuerdo de ejemplo con el médico');
    // Quitar el acuerdo vuelve al calculado; volver a ponerlo y pagar.
    await call('POST', ruta, { monto: null }, tg);
    assert.equal((await ver()).porPagar[0].monto, 20000);
    await call('POST', ruta, { monto: 25000, motivo: 'Acuerdo de ejemplo con el médico' }, tg);
    const pago = await call('POST', `/api/aportes/participaciones/${p.id}/pagar`, { clave: 'ciclo-1', referencia: 'EJ-1' }, tf);
    assert.equal(pago.status, 200); assert.equal(pago.body.item.monto, 25000);
    assert.equal((await call('POST', ruta, { monto: 30000, motivo: 'Otro acuerdo de ejemplo' }, tg)).status, 409, 'lo pagado no cambia');
  } finally { server.close(); }
});
