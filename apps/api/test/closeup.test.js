import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { textoReporte } from '../src/closeup.js';
import { createRecordatorios } from '../src/recordatorios.js';

const CATS = [{ id: 'C1', etiqueta: 'Analgésicos' }, { id: 'C2', etiqueta: 'C2' }];

test('texto del reporte de Close Up: por categoría, o mensaje de confianza si no hay apoyo', () => {
  const t = textoReporte({ mes: '2026-12', categorias: CATS, items: [{ categoria: 'C2', medicamento: 'Medicamento B Ejemplo', pct: 5 }, { categoria: 'C1', medicamento: 'Medicamento A Ejemplo', pct: 12.5 }, { categoria: 'C1', medicamento: 'Cero Ejemplo', pct: 0 }] });
  assert.equal(t.titulo, 'Su reporte de Close Up de diciembre de 2026');
  assert.match(t.texto, /C1, Analgésicos\n• Medicamento A Ejemplo: 12[.,]5 % de sus prescripciones\n\nC2\n• Medicamento B Ejemplo: 5 %/);
  assert.doesNotMatch(t.texto, /Cero Ejemplo/, 'los de 0 % no se listan');
  const v = textoReporte({ mes: '2026-12', categorias: CATS, items: [] });
  assert.match(v.texto, /todavía no se muestra apoyo a nuestros medicamentos/);
  assert.match(v.texto, /Seguimos confiando en usted/);
});

test('Close Up: lista del mes, guardar, enviar con saludo Dr./Dra., permisos y lo que ve el médico', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const adm = await mk('adm', 'administrador'); const sup = await mk('sup', 'supervisor'); const medU = await mk('med', 'medico');
    await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { categorias: CATS } });
    const a = await data.insert('medicamentos', { nombre: 'Medicamento A Ejemplo', activo: true, estado: 'activo' });
    const m = await data.insert('medicos', { nombre: 'Ana Ejemplo Pérez', especialidad: 'Pediatría', usuarioId: medU.u.id, provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado' });
    const sinCuenta = await data.insert('medicos', { nombre: 'Juan Ejemplo Gómez', especialidad: 'Cardiología', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado' });
    await data.insert('aporteParticipaciones', { medicoId: m.id, tipo: 'anual', medicamentos: [{ medicamentoId: a.id, categoria: 'C1' }] });
    await data.insert('aporteParticipaciones', { medicoId: sinCuenta.id, tipo: 'mensual', medicamentos: [] });

    const l = (await call('GET', '/api/closeup?mes=2026-12', null, adm.t)).body;
    assert.deepEqual(l.items.map((x) => [x.nombre, x.anual, x.estado, x.saludo]), [['Ana Ejemplo Pérez', true, 'sin_cargar', 'Dra. Ana Ejemplo Pérez'], ['Juan Ejemplo Gómez', false, 'sin_cargar', 'Dr. Juan Ejemplo Gómez']]);
    assert.deepEqual(l.items[0].delPrograma.map((d) => [d.medicamento, d.categoria]), [['Medicamento A Ejemplo', 'C1']]);

    assert.equal((await call('POST', '/api/closeup', { medicoId: m.id, mes: '2026-12', items: [{ medicamentoId: a.id, categoria: 'C9', pct: 10 }] }, adm.t)).status, 422, 'categoría inexistente');
    assert.equal((await call('POST', '/api/closeup', { medicoId: m.id, mes: '2026-12', items: [{ medicamentoId: a.id, categoria: 'C1', pct: 140 }] }, adm.t)).status, 422, 'porcentaje fuera de rango');
    assert.equal((await call('POST', '/api/closeup', { medicoId: m.id, mes: '2026-12', items: [] }, sup.t)).status, 403, 'la supervisión solo ve');
    const g = await call('POST', '/api/closeup', { medicoId: m.id, mes: '2026-12', items: [{ medicamentoId: a.id, categoria: 'C1', pct: '12,5' }], enviar: true }, adm.t);
    assert.equal(g.status, 200, JSON.stringify(g.body)); assert.equal(g.body.enviado, true);
    const nots = (await call('GET', '/api/notificaciones', null, medU.t)).body;
    assert.ok(JSON.stringify(nots).includes('Su reporte de Close Up de diciembre de 2026'));
    // Sin cuenta: se guarda, pero no se puede enviar.
    const s2 = await call('POST', '/api/closeup', { medicoId: sinCuenta.id, mes: '2026-12', items: [], enviar: true }, adm.t);
    assert.equal(s2.status, 409);
    const l2 = (await call('GET', '/api/closeup?mes=2026-12', null, sup.t)).body;
    assert.deepEqual([l2.conteos.enviado, l2.conteos.guardado, l2.puedeEditar], [1, 1, false]);
    // Corregir no duplica; el médico ve sus reportes enviados.
    await call('POST', '/api/closeup', { medicoId: m.id, mes: '2026-12', items: [{ medicamentoId: a.id, categoria: 'C1', pct: 15 }] }, adm.t);
    assert.equal((await data.list('closeupReportes', { medicoId: m.id })).length, 1);
    const mio = (await call('GET', '/api/medico/closeup', null, medU.t)).body;
    assert.deepEqual([mio.items.length, mio.items[0].items[0].pct, mio.saludo], [1, 15, 'Dra. Ana Ejemplo Pérez']);
    assert.equal((await call('GET', '/api/medico/closeup', null, adm.t)).status, 403);
  } finally { server.close(); }
});

test('día 18 a las 8:00 a. m.: aviso de Close Up a la gestión, una sola vez', async () => {
  const data = new MemoryData(); const store = new MemoryStore(); const avisos = [];
  const r = createRecordatorios({ data, users: store, notificar: async () => {}, notificarRoles: async (roles, m) => avisos.push([roles, m.titulo]), hoy: () => '2026-12-18', ahora: () => new Date('2026-12-18T12:30:00Z') });
  await r.revisar(); await r.revisar();
  assert.deepEqual(avisos, [[['administrador', 'gerencia'], 'Close Up se actualizó hoy']]);
});
