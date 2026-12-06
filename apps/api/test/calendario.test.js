import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { nivelImpacto, totalPuntos, siguientesEstados, alertasDeHoy, diasHasta, leerSemilla, createCalendario } from '../src/calendario.js';

test('calendario: nivel de impacto, puntos con tope y familia fundadora siempre alta', () => {
  assert.equal(nivelImpacto({ total: 80 }), 'alto'); assert.equal(nivelImpacto({ total: 79 }), 'medio');
  assert.equal(nivelImpacto({ total: 50 }), 'medio'); assert.equal(nivelImpacto({ total: 49 }), 'complementario');
  assert.equal(nivelImpacto({ total: 10, familia: true }), 'alto');
  assert.equal(totalPuntos({ farmaceutica: 40, nacional: 25, terapeutica: 20, interaccion: 15, institucional: 10 }), 100, 'cada criterio tiene su tope');
  assert.equal(totalPuntos({ farmaceutica: -5, nacional: 12.4 }), 12);
});

test('calendario: flujo de estados, con aprobación médica solo cuando hay producto', () => {
  assert.deepEqual(siguientesEstados({ estado: 'revision' }), ['aprobado', 'diseno', 'cancelado']);
  assert.deepEqual(siguientesEstados({ estado: 'revision', producto: 'Ejemplo' }), ['aprobacion_medica', 'diseno', 'cancelado']);
  assert.deepEqual(siguientesEstados({ estado: 'publicado' }), [], 'lo publicado no se mueve');
  assert.deepEqual(siguientesEstados({ estado: 'cancelado' }), ['pendiente'], 'lo cancelado se reabre');
});

test('calendario: alertas a 30, 15, 7, 3, 1 días y el mismo día; usa la fecha efectiva', () => {
  const evs = [
    { codigo: 'A', fecha: '2026-12-11', estado: 'pendiente' }, // 7 días
    { codigo: 'B', fecha: '2026-12-05', estado: 'pendiente' }, // 1 día
    { codigo: 'C', fecha: '2026-12-06', estado: 'pendiente' }, // 2 días: no toca
    { codigo: 'D', fecha: '2026-12-04', estado: 'publicado' }, // publicado: no
    { codigo: 'E', fecha: '2026-12-20', fechaEfectiva: '2026-12-04', estado: 'aprobado' }, // trasladado a hoy
    { codigo: 'F', fecha: '2026-12-06', estado: 'pendiente', alertas: [2] }, // configurado
  ];
  assert.deepEqual(alertasDeHoy(evs, '2026-12-04').map((x) => [x.ev.codigo, x.dias]), [['E', 0], ['B', 1], ['F', 2], ['A', 7]]);
  assert.equal(diasHasta('2026-12-31', '2027-01-01'), 1);
});

test('calendario: la semilla trae el período aprobado, sin códigos repetidos y con la familia fundadora interna', () => {
  const s = leerSemilla();
  assert.equal(s.eventos.length, 190);
  assert.equal(new Set(s.eventos.map((e) => e.codigo)).size, 190);
  assert.ok(s.eventos.every((e) => e.fecha >= '2026-12-04' && e.fecha <= '2027-11-30'));
  const fam = s.eventos.filter((e) => e.familia);
  assert.equal(fam.length, 5); assert.ok(fam.every((e) => e.interno), 'cumpleaños de la familia: uso interno');
  assert.equal(s.eventos.find((e) => /Mercad/.test(e.titulo)).fecha, '2027-10-01', 'Ley 118-12');
});

test('calendario: carga una vez, permisos por rol, edición, flujo con aprobación médica, comentarios y alertas', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  try {
    const mk = async (k, role, extra = {}) => {
      const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra });
      const r = await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' });
      return { u, t: r.body.token };
    };
    const adm = await mk('adm', 'administrador'); const rep = await mk('rep', 'representante', { position: 'Visitador' });
    const dep = await mk('dep', 'dependiente'); const med = await mk('med', 'medico');

    const l = await call('GET', '/api/calendario', null, adm.t);
    assert.equal(l.status, 200); assert.equal(l.body.items.length, 190); assert.equal(l.body.edita, true);
    const cal = createCalendario({ data, users: store });
    assert.deepEqual(await cal.sembrar(), { nuevos: 0, total: 190 }, 'no duplica');

    assert.equal((await call('GET', '/api/calendario', null, dep.t)).status, 403);
    assert.equal((await call('GET', '/api/calendario', null, med.t)).status, 403);
    const lr = await call('GET', '/api/calendario?desde=2027-03-01&hasta=2027-03-31', null, rep.t);
    assert.equal(lr.status, 200); assert.equal(lr.body.edita, false); assert.ok(lr.body.items.every((e) => e.fechaCelebra.startsWith('2027-03')));
    assert.equal(lr.body.items[0].contenido.prompt, undefined, 'el equipo no ve el prompt'); assert.equal(lr.body.items[0].historial, undefined);

    const ev = l.body.items.find((e) => e.codigo === 'EV-001');
    assert.equal((await call('POST', `/api/calendario/${ev.id}`, { titulo: 'X' }, rep.t)).status, 403);
    const ed = await call('POST', `/api/calendario/${ev.id}`, { producto: 'Producto Ejemplo', fechaEfectiva: '2026-12-07', alertas: [7, 3, 1, 1, 200], puntos: { farmaceutica: 30, nacional: 25, terapeutica: 20, interaccion: 15, institucional: 10 }, contenido: { hashtags: 'Fersuaz, Salud' } }, adm.t);
    assert.equal(ed.status, 200, JSON.stringify(ed.body));
    assert.equal(ed.body.fechaCelebra, '2026-12-07'); assert.deepEqual(ed.body.alertas, [7, 3, 1]); assert.equal(ed.body.total, 100); assert.equal(ed.body.impacto, 'alto');
    assert.deepEqual(ed.body.contenido.hashtags, ['#Fersuaz', '#Salud']);
    assert.equal((await call('POST', `/api/calendario/${ev.id}`, { plazo: '31/12/2026' }, adm.t)).status, 422);

    const paso = (estado, nota) => call('POST', `/api/calendario/${ev.id}/estado`, { estado, nota }, adm.t);
    assert.equal((await paso('aprobado')).status, 422, 'no se salta pasos');
    for (const e of ['diseno', 'revision']) assert.equal((await paso(e)).status, 200);
    assert.equal((await paso('aprobado')).status, 422, 'con producto pasa por aprobación médica');
    assert.equal((await paso('aprobacion_medica')).status, 200);
    const ap = await paso('aprobado'); assert.equal(ap.body.aprobadoMedicoPor, adm.u.id);
    assert.equal((await paso('cancelado')).status, 422, 'cancelar pide el motivo');
    const co = await call('POST', `/api/calendario/${ev.id}/comentarios`, { texto: 'Diseño revisado.' }, adm.t);
    assert.equal(co.body.comentarios.at(-1).nombre, 'adm Ejemplo');
    assert.deepEqual(co.body.historial.filter((h) => h.accion === 'estado').map((h) => h.a), ['diseno', 'revision', 'aprobacion_medica', 'aprobado']);

    // El equipo no ve diseños sin aprobar; la gestión los aprueba en lote (los que llevan producto quedan fuera).
    const ev2 = l.body.items.find((e) => e.codigo === 'EV-002'); assert.ok(ev2.historia && ev2.aprobableEnLote);
    assert.equal((await call('GET', `/api/calendario/${ev2.id}`, null, rep.t)).body.historia, null);
    assert.equal((await call('GET', `/api/calendario/${ev2.id}`, null, rep.t)).body.historiaEnRevision, true);
    assert.equal((await call('POST', '/api/calendario/aprobar-lote', { ids: [ev2.id] }, rep.t)).status, 403);
    await call('POST', `/api/calendario/${ev2.id}`, { producto: 'Producto Ejemplo' }, adm.t);
    const ev3 = l.body.items.find((e) => e.codigo === 'EV-003');
    const lote = await call('POST', '/api/calendario/aprobar-lote', { ids: [ev2.id, ev3.id] }, adm.t);
    assert.deepEqual(lote.body, { aprobados: 1, omitidos: ['EV-002'] });
    const vistoRep = await call('GET', `/api/calendario/${ev3.id}`, null, rep.t);
    assert.equal(vistoRep.body.estado, 'aprobado'); assert.match(vistoRep.body.historia, /EV-003\.jpg$/);

    // Alertas: el evento movido al 7 de diciembre toca a 3 días si hoy es 4 de diciembre.
    const avisos = [];
    const cal2 = createCalendario({ data, users: store, notificar: async (id, m, o) => avisos.push([id, m, o]), hoy: () => '2026-12-04' });
    const r = await cal2.alertas();
    assert.ok(r.eventos >= 1); assert.ok(avisos.some(([id]) => id === adm.u.id));
    assert.ok(!avisos.some(([id]) => id === rep.u.id), 'solo la gestión');
    assert.match(avisos[0][1].texto, /En 3 días: .*\(Aprobado, diseño listo\)/);
  } finally { server.close(); }
});
