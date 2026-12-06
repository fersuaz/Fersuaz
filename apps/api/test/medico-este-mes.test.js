import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

test('médico: "Este mes" con sus recetas y lo que falta para el siguiente rango; cambia su teléfono y sus lugares', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const reloj = new Date('2026-12-10T15:00:00Z');
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => reloj })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const u = await store.createUser({ fullName: 'Ana Ejemplo', email: 'a@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'medico', sexo: 'F' });
    const h1 = await data.insert('establecimientos', { nombre: 'Hospital Ejemplo', tipo: 'hospital', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado' });
    const h2 = await data.insert('establecimientos', { nombre: 'Clínica Ejemplo', tipo: 'clinica', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado' });
    const med = await data.insert('medicos', { nombre: 'Ana Ejemplo', especialidad: 'Medicina general', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', usuarioId: u.id, lugares: [{ establecimientoId: h1.id, nombre: h1.nombre, tipo: 'hospital', provincia: 'Espaillat', municipio: 'Moca' }], establecimientoId: h1.id });
    await data.insert('aporteConfigs', { tipo: 'rango', version: 1, config: { isrPct: 10, medicamentos: [], tabla: [{ min: 5, max: 9, monto: 3000 }, { min: 10, max: null, monto: 7000 }] } });
    await data.insert('aporteParticipaciones', { medicoId: med.id, tipo: 'rango', fechaAceptacion: '2026-12-01', fechaInicio: '2026-12-01', medicamentos: [] });
    for (let i = 0; i < 6; i++) await data.insert('recetas', { cargadoPor: u.id, medicoId: med.id, fecha: '2026-12-0' + (i % 9 + 1), items: [{ medicamentoId: 'm1', unidades: 1 }], estado: 'aprobada' });
    await data.insert('recetas', { cargadoPor: u.id, medicoId: med.id, fecha: '2026-12-09', items: [], estado: 'pendiente' });
    await data.insert('recetas', { cargadoPor: u.id, medicoId: med.id, fecha: '2026-12-09', items: [], estado: 'rechazada' });
    const tm = (await call('POST', '/api/auth/login', { email: 'a@x.do', password: 'clave123456' })).body.token;
    const r = (await call('GET', '/api/medico/este-mes', null, tm)).body;
    assert.deepEqual([r.mes, r.quedan, r.recetas], ['2026-12', 21, { cargadas: 8, aprobadas: 6, pendientes: 1, rechazadas: 1 }]);
    assert.deepEqual([r.rango.validas, r.rango.generado, r.rango.siguiente.faltan, r.rango.siguiente.monto], [6, 3000, 4, 7000]);

    assert.equal((await call('POST', '/api/medico/perfil', { telefono: '123' }, tm)).status, 422);
    assert.equal((await call('POST', '/api/medico/perfil', { telefono: '8095551234' }, tm)).status, 200);
    const out = await call('POST', '/api/medico/perfil', { lugares: [{ establecimientoId: h2.id }] }, tm);
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const ficha = await data.get('medicos', med.id);
    assert.deepEqual([ficha.telefono, ficha.lugares.map((l) => l.nombre), ficha.aporteSolicitado ?? null], ['8095551234', ['Clínica Ejemplo'], null]);
  } finally { server.close(); }
});
