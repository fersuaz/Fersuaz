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

test('reuniones de cierre: primer viernes de cada mes, con la excepción del 5 de enero de 2027', async () => {
  const { fechasCierre, mesQueCierra } = await import('../src/cronogramas-trabajo.js');
  assert.deepEqual(fechasCierre('2027').map((x) => x.fecha), ['2027-01-05', '2027-02-05', '2027-03-05', '2027-04-02', '2027-05-07', '2027-06-04', '2027-07-02', '2027-08-06', '2027-09-03', '2027-10-01', '2027-11-05', '2027-12-03']);
  assert.equal(fechasCierre('2028')[0].fecha, '2028-01-07', 'sin excepción: el primer viernes');
  assert.equal(mesQueCierra('2027-01'), 'diciembre de 2026'); assert.equal(mesQueCierra('2027-04'), 'marzo de 2027');
});

test('API: la gestión planifica las reuniones de cierre; el sistema avisa solo y registra quién la vio', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  let ahora = new Date('2026-12-29T13:00:00Z'); // 9:00 a. m. en Santo Domingo, 7 días antes del 5 de enero
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => ahora })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    const pass = await hashPassword('clave123456');
    const mk = async (k, role, position) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: pass, role, position });
      return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const vis = await mk('vis', 'representante', 'Visitador'); const ven = await mk('ven', 'representante', 'Vendedor');
    assert.equal((await call('POST', '/api/cronogramas-trabajo/cierres', { anio: '2027', horaInicio: '09:00', lugar: 'Oficina La Vega' }, vis.t)).status, 403);
    const mal = await call('POST', '/api/cronogramas-trabajo/cierres', { anio: '2027', horaInicio: 'x', lugar: '' }, ger.t);
    assert.equal(mal.status, 422); assert.ok(mal.body.fields.horaInicio && mal.body.fields.lugar);
    const r = await call('POST', '/api/cronogramas-trabajo/cierres', { anio: '2027', horaInicio: '09:00', lugar: 'Oficina La Vega (Ejemplo)' }, ger.t);
    assert.equal(r.status, 201); assert.equal(r.body.item.creadas.length, 12); assert.equal(r.body.item.creadas[0], '2027-01-05');
    const otra = await call('POST', '/api/cronogramas-trabajo/cierres', { anio: '2027', horaInicio: '09:00', lugar: 'Oficina La Vega (Ejemplo)' }, ger.t);
    assert.deepEqual([otra.body.item.creadas.length, otra.body.item.omitidas.length], [0, 12], 'no se duplican');
    const lista = (await call('GET', '/api/cronogramas-trabajo?tipo=semanal', null, vis.t)).body.items.filter((c) => c.categoria === 'cierre');
    assert.equal(lista.length, 12); const ene = lista.find((c) => c.fecha === '2027-01-05');
    assert.equal(ene.titulo, 'Reunión de cierre de diciembre de 2026'); assert.equal(ene.lugar, 'Oficina La Vega (Ejemplo)'); assert.equal(ene.inicio, '9:00 a. m.');
    // Aviso automático 7 días antes (una sola vez por día)
    const { createRecordatorios } = await import('../src/recordatorios.js');
    const app = createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => ahora });
    const r1 = await app.recordatorios.revisar(); const r2 = await app.recordatorios.revisar();
    assert.equal(r1.corrio.find(([k]) => k === 'reunionCierre')[1].enviados, 1); assert.ok(!r2.corrio.some(([k]) => k === 'reunionCierre'));
    const nv = (await call('GET', '/api/notificaciones', null, vis.t)).body.items;
    assert.ok(nv.some((x) => x.titulo === 'En 7 días: Reunión de cierre de diciembre de 2026' && /Oficina La Vega/.test(x.texto)));
    assert.equal(typeof createRecordatorios, 'function');
    // Quién la vio
    let g = (await call('GET', `/api/cronogramas-trabajo/${ene.id}`, null, ger.t)).body.item;
    assert.equal(g.lectura.vieron.length, 0); assert.ok(g.lectura.noVieron.some((x) => x.nombre === 'vis Ejemplo'));
    await call('GET', `/api/cronogramas-trabajo/${ene.id}`, null, vis.t); await call('GET', `/api/cronogramas-trabajo/${ene.id}`, null, vis.t);
    g = (await call('GET', `/api/cronogramas-trabajo/${ene.id}`, null, ger.t)).body.item;
    assert.deepEqual(g.lectura.vieron.map((x) => x.nombre), ['vis Ejemplo']); assert.ok(g.lectura.noVieron.some((x) => x.nombre === 'ven Ejemplo'));
    assert.equal((await call('GET', '/api/cronogramas-trabajo?tipo=semanal', null, ger.t)).body.items.find((c) => c.id === ene.id).vistos, 1);
    // Un día que no toca aviso
    ahora = new Date('2027-01-01T13:00:00Z');
    const app2 = createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => ahora });
    assert.equal((await app2.recordatorios.revisar()).corrio.find(([k]) => k === 'reunionCierre')[1].enviados, 0);
  } finally { server.close(); }
});

test('PDF del cronograma con la identidad de FERSUAZ y correo con el PDF adjunto', async () => {
  const { pdfCronograma, nombrePdf, partir } = await import('../src/pdf-cronograma.js');
  const { mimeConAdjuntos } = await import('../src/correo.js');
  const pdf = pdfCronograma({ titulo: 'Reunión de cierre (Ejemplo)', diaTxt: 'Martes 5 de enero de 2027', periodoTxt: 'Semana', lugar: 'Salón (Ejemplo)', inicio: '9:00 a. m.', fin: '9:30 a. m.', totalTxt: '30 minutos',
    filas: [{ n: 1, actividad: 'Bienvenida', tarea: 'Asistencia', minutos: 30, desde: '9:00 a. m.', hasta: '9:30 a. m.' }] });
  const txt = pdf.toString('latin1');
  assert.ok(txt.startsWith('%PDF-1.4')); assert.ok(txt.trimEnd().endsWith('%%EOF')); assert.match(txt, /\/Subtype \/Image/, 'lleva el logo');
  assert.equal(nombrePdf('Reunión: cierre/enero'), 'Cronograma - Reunión cierre enero.pdf');
  assert.ok(partir('una frase bastante larga para una columna estrecha', 10, 60).length > 2);
  const mime = mimeConAdjuntos({ de: 'FERSUAZ <n@fersuaz.net>', para: 'x@ejemplo.do', asunto: 'Reunión', texto: 'Hola', html: '<p>Hola</p>', adjuntos: [{ nombre: 'Cronograma.pdf', tipo: 'application/pdf', buf: pdf }] }).toString('utf8');
  assert.match(mime, /Content-Type: multipart\/mixed/); assert.match(mime, /Content-Disposition: attachment/); assert.match(mime, /Subject: =\?UTF-8\?B\?/);

  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const correos = [];
  const correo = { activo: true, remitente: 'x', async enviar(m) { correos.push(m); return { enviado: true }; } };
  const server = createServer(createApp({ store, data, files, correo, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-16T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); const tipo = r.headers.get('content-type') ?? ''; return { status: r.status, tipo, body: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  try {
    const pass = await hashPassword('clave123456');
    const mk = async (k, role, position) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: pass, role, position }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const vis = await mk('vis', 'representante', 'Visitador'); const sup = await mk('sup', 'supervisor');
    const c = (await call('POST', '/api/cronogramas-trabajo', { titulo: 'Reunión de cierre (Ejemplo)', tipo: 'semanal', fecha: '2027-01-05', horaInicio: '09:00', lugar: 'Salón (Ejemplo)', actividades: [{ actividad: 'Bienvenida', minutos: 10 }],
      destinatarios: [{ usuarioId: vis.u.id, correo: true }, { usuarioId: sup.u.id, correo: true }], correosExtra: [{ nombre: 'Directivo (Ejemplo)', email: 'directivo@ejemplo.do' }] }, ger.t)).body.item;
    await call('POST', `/api/cronogramas-trabajo/${c.id}/notificar`, null, ger.t);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(correos.length, 3);
    assert.ok(correos.every((m) => m.adjuntos?.[0]?.tipo === 'application/pdf' && m.adjuntos[0].buf.subarray(0, 5).toString() === '%PDF-'), 'cada correo lleva el PDF');
    assert.equal(correos[0].adjuntos[0].nombre, 'Cronograma - Reunión de cierre (Ejemplo).pdf');
    // Anfitrión y presentador: en la vista, en el mensaje y en el PDF
    const c2 = (await call('POST', `/api/cronogramas-trabajo/${c.id}`, { titulo: 'Reunión de cierre (Ejemplo)', tipo: 'semanal', fecha: '2027-01-05', horaInicio: '09:00', actividades: [{ actividad: 'Bienvenida', minutos: 10 }],
      destinatarios: [{ usuarioId: vis.u.id, correo: true }], personas: { anfitrion: { nombre: 'Ana Ejemplo', posicion: 'Gerente Comercial' }, presentador: { nombre: 'Luis Ejemplo', posicion: '' } } }, ger.t)).body.item;
    assert.deepEqual([c2.anfitrion, c2.presentador], [{ nombre: 'Ana Ejemplo', posicion: 'Gerente Comercial' }, { nombre: 'Luis Ejemplo', posicion: null }]);
    assert.equal((await call('POST', `/api/cronogramas-trabajo/${c.id}`, { titulo: 'X Ejemplo', tipo: 'semanal', fecha: '2027-01-05', actividades: [{ actividad: 'A', minutos: 5 }], personas: { presentador: { posicion: 'Supervisor' } } }, ger.t)).status, 422, 'posición sin nombre');
    correos.length = 0; await call('POST', `/api/cronogramas-trabajo/${c.id}/notificar`, null, ger.t); await new Promise((r) => setTimeout(r, 50));
    assert.match(correos[0].texto, /Anfitrión: Ana Ejemplo \(Gerente Comercial\)/);
    const d = await call('GET', `/api/cronogramas-trabajo/${c.id}/documento`, null, vis.t);
    assert.equal(d.status, 200); assert.equal(d.tipo, 'application/pdf');
    assert.equal((await call('GET', `/api/cronogramas-trabajo/${c.id}/documento`)).status, 401);
  } finally { server.close(); }
});
