import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';

async function montar() {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  await store.createUser({ fullName: 'Ger Ejemplo', email: 'g@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'gerencia' });
  const tg = (await call('POST', '/api/auth/login', { email: 'g@x.do', password: 'clave123456' })).body.token;
  const hosp = await data.insert('establecimientos', { nombre: 'Hospital Ejemplo', tipo: 'hospital', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'manual' });
  const registrar = async (email, aporteTipo) => {
    const reg = await call('POST', '/api/auth/register', { fullName: 'Ana Ejemplo Rojas', email, phone: '8095550000', password: 'clave123456', role: 'medico', acceptsPrivacy: true, acceptsTerms: true, aporteTipo, especialidad: 'Medicina general', lugares: [{ establecimientoId: hosp.id }] });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    return reg.body.user;
  };
  return { store, data, server, call, tg, registrar };
}

test('médico por rango: al aprobar su cuenta queda enlazado al aporte por rango y lo ve en su panel', async () => {
  const { data, server, call, tg, registrar } = await montar();
  try {
    const u = await registrar('ana@x.do', 'rango');
    assert.equal((await call('POST', `/api/auth/requests/${u.id}/aprobar`, {}, tg)).status, 200);
    const ficha = (await data.list('medicos')).find((m) => m.usuarioId === u.id);
    const ps = await data.list('aporteParticipaciones', { medicoId: ficha.id });
    assert.equal(ps.length, 1); assert.equal(ps[0].tipo, 'rango');
    assert.ok(ps[0].fechaAceptacion && ps[0].fechaInicio, 'el rango empieza a evaluarse sin más datos');
    const tm = (await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'clave123456' })).body.token;
    const mios = (await call('GET', '/api/aportes/mios', null, tm)).body;
    assert.deepEqual([mios.items.length, mios.items[0].tipo, mios.elegido], [1, 'rango', 'rango']);
    // Volver a abrir el panel no crea otra participación
    await call('GET', '/api/aportes/mios', null, tm);
    assert.equal((await data.list('aporteParticipaciones', { medicoId: ficha.id })).length, 1);
  } finally { server.close(); }
});

test('médico ya aprobado sin participación (antes de este cambio): se enlaza al abrir su panel', async () => {
  const { store, data, server, call, registrar } = await montar();
  try {
    const u = await registrar('ana@x.do', 'mensual');
    // Simula una cuenta aprobada antes del enlace automático.
    await store.updateUser(u.id, { status: 'activo' });
    const ficha = (await data.list('medicos')).find((m) => m.usuarioId === u.id);
    await data.update('medicos', ficha.id, { estado: 'validado', aporteConfirmado: 'mensual' });
    assert.equal((await data.list('aporteParticipaciones', { medicoId: ficha.id })).length, 0);
    const tm = (await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'clave123456' })).body.token;
    const mios = (await call('GET', '/api/aportes/mios', null, tm)).body;
    assert.equal(mios.items.length, 1); assert.equal(mios.items[0].tipo, 'mensual');
    assert.equal(mios.items[0].estado, 'aceptado', 'mensual: espera que la gerencia ponga inicio, monto y medicamentos');
  } finally { server.close(); }
});

test('médico: solicita cambiar su tipo de aporte; la gerencia lo ve y al cambiar la modalidad se atiende', async () => {
  const { data, server, call, tg, registrar } = await montar();
  try {
    const u = await registrar('ana@x.do', 'rango');
    await call('POST', `/api/auth/requests/${u.id}/aprobar`, {}, tg);
    const tm = (await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'clave123456' })).body.token;
    assert.equal((await call('POST', '/api/medico/aporte/cambio', { tipo: 'rango' }, tm)).status, 422, 'no puede pedir el mismo');
    assert.equal((await call('POST', '/api/medico/aporte/cambio', { tipo: 'otro' }, tm)).status, 422);
    assert.equal((await call('POST', '/api/medico/aporte/cambio', { tipo: 'mensual' }, tg)).status, 403, 'solo el médico');
    const sol = await call('POST', '/api/medico/aporte/cambio', { tipo: 'mensual', motivo: 'Prefiero un monto fijo.' }, tm);
    assert.equal(sol.status, 200, JSON.stringify(sol.body)); assert.equal(sol.body.solicitud.tipo, 'mensual');
    assert.equal((await call('GET', '/api/aportes/mios', null, tm)).body.solicitud.tipo, 'mensual');
    const avisos = (await call('GET', '/api/notificaciones', null, tg)).body.items ?? [];
    assert.ok(avisos.some((x) => /cambiar su aporte/.test(x.titulo)), 'la gerencia recibe el aviso');
    const part = (await call('GET', '/api/aportes/mios', null, tm)).body.items[0];
    const det = (await call('GET', `/api/aportes/participaciones/${part.id}`, null, tg)).body.item;
    assert.equal(det.solicitudCambio.motivo, 'Prefiero un monto fijo.');
    // Retirar
    assert.equal((await call('POST', '/api/medico/aporte/cambio/retirar', {}, tm)).body.solicitud, null);
    assert.equal((await call('GET', '/api/aportes/mios', null, tm)).body.solicitud, null);
    // La gerencia hace el cambio: la solicitud queda limpia y la modalidad confirmada es la nueva.
    await call('POST', '/api/medico/aporte/cambio', { tipo: 'mensual' }, tm);
    const med = await data.insert('medicamentos', { nombre: 'Jarabe Ejemplo', precio: 100, activo: true });
    await data.insert('aporteConfigs', { tipo: 'mensual', version: 1, config: { categorias: [{ id: 'C1', nombre: 'C1', minimo: 1 }], isrPct: 10 } });
    const cm = await call('POST', `/api/aportes/participaciones/${part.id}/modalidad`, { tipo: 'mensual', fechaInicio: '2099-01-01', motivo: 'A solicitud del médico.', montoMensual: 5000, medicamentos: [{ medicamentoId: med.id, categoria: 'C1' }] }, tg);
    assert.equal(cm.status, 200, JSON.stringify(cm.body));
    const ficha = (await data.list('medicos')).find((m) => m.usuarioId === u.id);
    assert.deepEqual([ficha.aporteConfirmado, ficha.aporteCambioTipo ?? null], ['mensual', null]);
  } finally { server.close(); }
});
