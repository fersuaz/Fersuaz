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

test('médico que ya estaba en el Excel: no se le crea otro aporte; sale en "Por asignar" y se une a mano con su ficha', async () => {
  const { data, server, call, tg, registrar } = await montar();
  try {
    // Ficha importada del Excel, con su aporte anual y un mes cerrado.
    const excel = await data.insert('medicos', { nombre: 'SANCHEZ ROJAS ANA', especialidad: 'Por confirmar', provincia: 'Por confirmar', municipio: 'Por confirmar', estado: 'validado', fuente: 'importado' });
    const pExcel = await data.insert('aporteParticipaciones', { medicoId: excel.id, tipo: 'anual', fechaAceptacion: '2026-01-01', fechaInicio: '2026-01-01', medicamentos: [] });
    await data.insert('aportePeriodos', { participacionId: pExcel.id, tipo: 'anual', mes: '2026-01', entrada: {}, resultado: {}, generado: 0, pagable: 0, diferido: 0, logrado: true, ciclo: 1, fuente: 'importado' });
    const otro = await data.insert('medicos', { nombre: 'Pedro Ejemplo Gómez', especialidad: 'Pediatría', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'manual' });

    const u = await registrar('ana@x.do', 'rango');
    assert.equal((await call('POST', `/api/auth/requests/${u.id}/aprobar`, {}, tg)).status, 200);
    const reg = (await data.list('medicos')).find((m) => m.usuarioId === u.id);
    assert.notEqual(reg.id, excel.id, 'el registro no la reconoció sola (provincia distinta)');
    assert.equal((await data.list('aporteParticipaciones', { medicoId: reg.id })).length, 0, 'no se duplica el aporte: queda por asignar');

    const pend = (await call('GET', '/api/aportes/por-asignar', null, tg)).body.items;
    assert.equal(pend.length, 1); assert.equal(pend[0].id, reg.id); assert.equal(pend[0].elegido, 'rango');
    assert.deepEqual(pend[0].parecidos.map((x) => [x.id, x.aportes]), [[excel.id, ['anual']]], 'sugiere la ficha del Excel');

    // Solo administración o gerencia; la ficha debe existir.
    const tm = (await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'clave123456' })).body.token;
    assert.equal((await call('POST', `/api/aportes/por-asignar/${reg.id}/vincular`, { existenteId: excel.id }, tm)).status, 403);
    assert.equal((await call('POST', `/api/aportes/por-asignar/${reg.id}/vincular`, {}, tg)).status, 422);
    // Unir a mano (puede ser una ficha que el sistema no sugirió).
    const v = await call('POST', `/api/aportes/por-asignar/${reg.id}/vincular`, { existenteId: excel.id }, tg);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    const k = await data.get('medicos', excel.id); const x = await data.get('medicos', reg.id);
    assert.deepEqual([k.usuarioId, x.estado, x.usuarioId ?? null], [u.id, 'inactivo', null], 'la cuenta pasa a la ficha del Excel');
    assert.equal(k.lugares.length, 1, 'se completan los lugares de trabajo');
    assert.equal((await data.list('aporteParticipaciones', { medicoId: excel.id })).length, 1, 'no se crea otro aporte');
    // El médico ve su aporte del Excel; ya no está por asignar.
    const mios = (await call('GET', '/api/aportes/mios', null, tm)).body;
    assert.deepEqual(mios.items.map((p) => p.id), [pExcel.id]);
    assert.equal((await call('GET', '/api/aportes/por-asignar', null, tg)).body.items.length, 0);
    assert.ok(otro);
  } finally { server.close(); }
});

test('unir: si el registrado ya tenía una participación vacía de la misma modalidad, se cierra y no bloquea', async () => {
  const { data, server, call, tg, registrar } = await montar();
  try {
    const u = await registrar('ana@x.do', 'anual');
    await call('POST', `/api/auth/requests/${u.id}/aprobar`, {}, tg);
    const reg = (await data.list('medicos')).find((m) => m.usuarioId === u.id);
    const vacia = (await data.list('aporteParticipaciones', { medicoId: reg.id }))[0];
    assert.equal(vacia?.tipo, 'anual', 'sin parecidos se enlaza al aprobar');
    // Ficha antigua sin nombre parecido (el sistema no la sugiere): se une a mano.
    const vieja = await data.insert('medicos', { nombre: 'Dra. A. Rojas', especialidad: 'Ginecología', provincia: 'Espaillat', municipio: 'Moca', estado: 'validado', fuente: 'importado' });
    const pv = await data.insert('aporteParticipaciones', { medicoId: vieja.id, tipo: 'anual', fechaAceptacion: '2026-01-01', fechaInicio: '2026-01-01', medicamentos: [] });
    await data.update('aporteParticipaciones', vacia.id, { estadoManual: 'cerrado' }); // para que salga por asignar
    assert.equal((await call('GET', '/api/aportes/por-asignar', null, tg)).body.items.length, 1);
    const v = await call('POST', `/api/aportes/por-asignar/${reg.id}/vincular`, { existenteId: vieja.id }, tg);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    const abiertas = (await data.list('aporteParticipaciones', { medicoId: vieja.id })).filter((p) => p.estadoManual !== 'cerrado');
    assert.deepEqual(abiertas.map((p) => p.id), [pv.id]);
  } finally { server.close(); }
});

test('médico: un aporte cerrado sin meses ni pagos no se le muestra; uno con historial sí, como anterior', async () => {
  const { data, server, call, tg, registrar } = await montar();
  try {
    const u = await registrar('ana@x.do', 'rango');
    await call('POST', `/api/auth/requests/${u.id}/aprobar`, {}, tg);
    const m = (await data.list('medicos')).find((x) => x.usuarioId === u.id);
    const vacia = await data.insert('aporteParticipaciones', { medicoId: m.id, tipo: 'mensual', estadoManual: 'cerrado', medicamentos: [] });
    const tm = (await call('POST', '/api/auth/login', { email: 'ana@x.do', password: 'clave123456' })).body.token;
    let mios = (await call('GET', '/api/aportes/mios', null, tm)).body.items;
    assert.deepEqual(mios.map((p) => p.tipo), ['rango'], 'el mensual vacío y cerrado no confunde al médico');
    const rango = mios[0];
    assert.deepEqual((await call('GET', `/api/aportes/participaciones/${rango.id}`, null, tm)).body.item.otras.map((o) => o.tipo), ['rango']);
    // La gestión sí lo ve (trazabilidad).
    assert.equal((await call('GET', `/api/aportes/participaciones/${rango.id}`, null, tg)).body.item.otras.length, 2);
    // Con un mes cerrado, sí se le muestra (historial).
    await data.insert('aportePeriodos', { participacionId: vacia.id, tipo: 'mensual', mes: '2026-10', entrada: {}, resultado: {}, generado: 0, pagable: 0, diferido: 0, logrado: false, fuente: 'cierre' });
    mios = (await call('GET', '/api/aportes/mios', null, tm)).body.items;
    assert.deepEqual(mios.map((p) => p.tipo).sort(), ['mensual', 'rango']);
  } finally { server.close(); }
});
