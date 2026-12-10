import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { calcularHorario, textoFecha, duracionTxt } from '../src/cronogramas-trabajo.js';

const REUNION = [
  { actividad: 'Muestras', tarea: 'Entregar las muestras y guardar', minutos: 20 },
  { actividad: 'Apertura', tarea: 'Saludar y mostrar cronograma', minutos: 5 },
  { actividad: 'Flujo de trabajo Promotores', tarea: 'Presentación y roleplay', minutos: 30 },
  { actividad: 'Flujo de trabajo Visitadores', tarea: 'Presentación y roleplay', minutos: 30 },
  { actividad: 'Flujo de trabajo Vendedores', tarea: 'Presentación y roleplay', minutos: 30 },
  { actividad: 'Entrega de resumen y preguntas', tarea: 'Documento de reglas y normas para el 2027', minutos: 10 },
];

test('horario: cada actividad empieza donde termina la anterior', () => {
  const h = calcularHorario('14:00', REUNION);
  assert.deepEqual(h.filas.map((f) => `${f.desde}-${f.hasta}`), ['2:00 p. m.-2:20 p. m.', '2:20 p. m.-2:25 p. m.', '2:25 p. m.-2:55 p. m.', '2:55 p. m.-3:25 p. m.', '3:25 p. m.-3:55 p. m.', '3:55 p. m.-4:05 p. m.']);
  assert.deepEqual([h.totalMin, h.totalTxt, h.inicio, h.fin], [125, '2 horas y 5 minutos', '2:00 p. m.', '4:05 p. m.']);
  assert.equal(calcularHorario('11:50', [{ actividad: 'X', minutos: 20 }]).fin, '12:10 p. m.');
  assert.equal(calcularHorario(null, REUNION).filas[0].desde, null, 'sin hora de inicio no hay horario');
  assert.equal(duracionTxt(60), '1 hora'); assert.equal(duracionTxt(45), '45 minutos');
  assert.deepEqual(textoFecha('2026-12-11'), { dia: 'Viernes 11 de diciembre de 2026', semana: 'Semana del 7 al 11 de diciembre de 2026' });
  assert.equal(textoFecha('2026-12-01').semana, 'Semana del 30 de noviembre al 4 de diciembre de 2026');
});

test('API: la gestión crea, adjunta, elige a quién notificar; el equipo ve lo visible y lo que le enviaron', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const enviados = [];
  const correo = { activo: true, remitente: 'x', async enviar(m) { enviados.push(m.para); return { enviado: true }; } };
  const server = createServer(createApp({ store, data, files, correo, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T21:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.arrayBuffer() }; };
  try {
    const pass = await hashPassword('clave123456');
    const mk = async (k, role, position, email = `${k}@x.do`) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email, status: 'activo', passwordHash: pass, role, position });
      return { u, t: (await call('POST', '/api/auth/login', { email, password: 'clave123456' })).body.token }; };
    const adm = await mk('adm', 'administrador'); const rep = await mk('rep', 'representante', 'Visitador'); const otro = await mk('otro', 'representante', 'Vendedor');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
    const pdf = Buffer.from('%PDF-1.4 ejemplo').toString('base64');
    const cuerpo = { titulo: 'Reunión de cierre del equipo comercial', tipo: 'semanal', fecha: '2026-12-11', horaInicio: '14:00', actividades: REUNION, visible: false,
      destinatarios: [{ usuarioId: rep.u.id, correo: true }], correosExtra: [{ nombre: 'Invitada (Ejemplo)', email: 'invitada@ejemplo.do' }],
      flyer: { nombre: 'flyer.png', base64: png }, pdf: { nombre: 'reglas.pdf', base64: pdf } };
    assert.equal((await call('POST', '/api/cronogramas-trabajo', cuerpo, rep.t)).status, 403);
    assert.equal((await call('POST', '/api/cronogramas-trabajo', { ...cuerpo, correosExtra: [{ email: 'mal@' }] }, adm.t)).status, 422);
    assert.equal((await call('POST', '/api/cronogramas-trabajo', { ...cuerpo, flyer: { nombre: 'x.png', base64: pdf } }, adm.t)).status, 422);
    const c = await call('POST', '/api/cronogramas-trabajo', cuerpo, adm.t);
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const it = c.body.item;
    assert.deepEqual([it.periodoTxt, it.diaTxt, it.fin, it.totalTxt, it.flyer.nombre, it.pdf.nombre], ['Semana del 7 al 11 de diciembre de 2026', 'Viernes 11 de diciembre de 2026', '4:05 p. m.', '2 horas y 5 minutos', 'flyer.png', 'reglas.pdf']);
    assert.ok(it.equipo.some((u) => u.id === otro.u.id && u.tieneCorreo));
    // Solo administración: el equipo no lo ve todavía; tampoco quien no fue notificado.
    assert.equal((await call('GET', '/api/cronogramas-trabajo', null, otro.t)).body.items.length, 0);
    assert.equal((await call('GET', `/api/cronogramas-trabajo/${it.id}`, null, otro.t)).status, 404);
    // Notificar: campana y correo al elegido, correo al externo.
    const e = await call('POST', `/api/cronogramas-trabajo/${it.id}/notificar`, null, adm.t);
    assert.deepEqual([e.body.item.campana, e.body.item.correos, e.body.item.externos], [1, 1, 1]);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(enviados.sort(), ['invitada@ejemplo.do', 'rep@x.do']);
    const notis = await data.list('notificaciones', { usuarioId: rep.u.id });
    assert.equal(notis.length, 1); assert.match(notis[0].texto, /2:00 p\. m\. a 4:05 p\. m\./); assert.match(notis[0].texto, /Apertura: Saludar/);
    // El notificado lo ve (aunque sea solo de administración), con su flyer y su PDF; sin la lista de destinatarios.
    const vr = await call('GET', `/api/cronogramas-trabajo/${it.id}`, null, rep.t);
    assert.equal(vr.status, 200); assert.equal(vr.body.item.destinatarios, undefined);
    assert.equal((await call('GET', `/api/cronogramas-trabajo/${it.id}/flyer`, null, rep.t)).status, 200);
    assert.equal((await call('GET', `/api/cronogramas-trabajo/${it.id}/pdf`, null, otro.t)).status, 404);
    // Visible al equipo: ahora lo ve todo el equipo.
    await call('POST', `/api/cronogramas-trabajo/${it.id}/visible`, { visible: true }, adm.t);
    assert.equal((await call('GET', '/api/cronogramas-trabajo', null, otro.t)).body.items.length, 1);
    // Editar sin tocar los adjuntos los conserva; quitar el PDF lo quita.
    const ed = await call('POST', `/api/cronogramas-trabajo/${it.id}`, { ...cuerpo, flyer: undefined, pdf: { quitar: true }, visible: true }, adm.t);
    assert.deepEqual([ed.body.item.flyer?.nombre, ed.body.item.pdf], ['flyer.png', null]);
    // Mensual y anual.
    await call('POST', '/api/cronogramas-trabajo', { titulo: 'Plan de enero (Ejemplo)', tipo: 'mensual', mes: '2027-01', actividades: [{ actividad: 'Arranque', minutos: 60 }], visible: true }, adm.t);
    const anual = (await call('GET', '/api/cronogramas-trabajo?tipo=mensual&anio=2027', null, adm.t)).body.items;
    assert.deepEqual(anual.map((x) => [x.titulo, x.periodoTxt]), [['Plan de enero (Ejemplo)', 'Enero 2027']]);
    // Archivar: el equipo deja de verlo; no se borra.
    await call('POST', `/api/cronogramas-trabajo/${it.id}/archivar`, {}, adm.t);
    assert.equal((await call('GET', '/api/cronogramas-trabajo?tipo=semanal', null, otro.t)).body.items.length, 0);
    assert.equal((await call('GET', '/api/cronogramas-trabajo?tipo=semanal', null, adm.t)).body.items[0].estado, 'archivado');
  } finally { server.close(); }
});
