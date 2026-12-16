import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { mesesSinAporteMensual } from '../src/vacaciones.js';

test('aporte mensual y vacaciones: más de 30 días, no se paga ningún mes que toquen', () => {
  const m = (vs) => [...mesesSinAporteMensual(vs).keys()];
  assert.deepEqual(m([{ estado: 'activa', desde: '2026-12-10', hasta: '2027-01-20' }]), ['2026-12', '2027-01'], '41 días: diciembre y enero');
  assert.deepEqual(m([{ estado: 'activa', desde: '2026-12-01', hasta: '2026-12-31' }]), [], '30 días: se paga');
  assert.deepEqual(m([{ estado: 'activa', desde: '2026-12-01', hasta: '2027-01-01' }]), ['2026-12'], '31 días, regresa el 1: solo diciembre');
  assert.deepEqual(m([{ estado: 'terminada', motivoFin: 'manual', terminadaAt: '2026-12-20T15:00:00Z', desde: '2026-12-10', hasta: '2027-01-20' }]), [], 'volvió antes: 10 días, se paga');
  assert.deepEqual(m([{ estado: 'terminada', motivoFin: 'regreso', desde: '2026-11-25', hasta: '2027-01-05' }]), ['2026-11', '2026-12', '2027-01']);
});

// Datos de ejemplo.
test('aporte mensual: los meses de vacaciones largas no salen por pagar, no se pagan y el médico no lo ve', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const login = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  try {
    const ph = await hashPassword('clave123456');
    await store.createUser({ fullName: 'Fin Ejemplo', email: 'f@x.do', status: 'activo', passwordHash: ph, role: 'finanzas' });
    const um = await store.createUser({ fullName: 'Dra. Ejemplo', email: 'm@x.do', status: 'activo', passwordHash: ph, role: 'medico' });
    await data.insert('aporteConfigs', { tipo: 'mensual', version: 1, config: { isrPct: 10, categorias: [{ id: 'C1', etiqueta: 'C1' }] } });
    const med = await data.insert('medicos', { nombre: 'Dra. Ejemplo', usuarioId: um.id, especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'La Vega', estado: 'validado' });
    const p = await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'mensual', fechaAceptacion: '2026-01-01', fechaInicio: '2026-01-01', fechaActivacion: '2026-01-01', montoMensual: 5000, medicamentos: [] });
    for (const mes of ['2026-01', '2026-02', '2026-03']) await data.insert('aportePeriodos', { participacionId: p.id, tipo: 'mensual', mes, entrada: {}, resultado: {}, generado: 5000, pagable: 5000, diferido: 0, logrado: true, fuente: 'cierre' });
    await data.insert('cuentasBanco', { medicoId: med.id, banco: 'bhd', tipo: 'ahorro', numero: '1234567890', titular: 'Dra. Ejemplo' });
    // Vacaciones de 41 días en febrero y marzo (ya pasaron).
    await data.insert('vacaciones', { usuarioId: um.id, desde: '2026-02-10', hasta: '2026-03-23', estado: 'terminada', motivoFin: 'regreso', creadoPor: um.id });
    const tf = await login('f@x.do'); const tm = await login('m@x.do');

    const det = (await call('GET', `/api/aportes/participaciones/${p.id}`, null, tf)).body.item;
    assert.deepEqual(det.porPagar.map((x) => x.clave), ['2026-01'], 'febrero y marzo no salen por pagar');
    assert.deepEqual(det.retenidos.map((x) => x.mes), ['2026-02', '2026-03'], 'la administración ve lo retenido y por qué');
    assert.match(det.retenidos[0].motivo, /41 días/);
    assert.equal((await call('POST', `/api/aportes/participaciones/${p.id}/pagar`, { clave: '2026-02' }, tf)).status, 409, 'no se puede pagar');
    const rep = (await call('GET', '/api/finanzas/reporte?estado=por_pagar', null, tf)).body.items.filter((x) => x.tipo === 'medico');
    assert.equal(rep.length, 1, 'el reporte de pagos solo trae enero');
    // El médico no ve nada de esto.
    const mios = (await call('GET', '/api/aportes/mios', null, tm)).body;
    assert.ok(mios.items.every((x) => !('retenidos' in x)));
    assert.ok(!JSON.stringify(mios).includes('Vacaciones de'), 'sin el motivo');
  } finally { server.close(); }
});
