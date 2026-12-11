import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { tratamientoDe, saludoMedico, pendientesDe, createRecordatorios } from '../src/recordatorios.js';

test('saludo de los médicos: Dr. o Dra. con nombre y apellido', () => {
  assert.equal(tratamientoDe({ nombre: 'Ana Ejemplo Pérez' }), 'Dra.');
  assert.equal(tratamientoDe({ nombre: 'Carmen Ejemplo Rosario' }), 'Dra.', 'nombre femenino que no termina en a');
  assert.equal(tratamientoDe({ nombre: 'Juan Ejemplo Gómez' }), 'Dr.');
  assert.equal(tratamientoDe({ nombre: 'Luca Ejemplo' }), 'Dr.');
  assert.equal(tratamientoDe({ nombre: 'Ana Ejemplo', tratamiento: 'Dr.' }), 'Dr.', 'manda lo que diga su ficha');
  assert.equal(saludoMedico({ nombre: 'Dra. María Ejemplo Cruz' }), 'Dra. María Ejemplo Cruz', 'nombre completo, sin repetir Dra.');
  assert.equal(saludoMedico({ nombre: 'Pedro Ejemplo Rosa' }), 'Dr. Pedro Ejemplo Rosa');
});

test('pendientes de la cuenta y correos programados (lunes 8:00 a. m., una sola vez)', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'dep@x.do', role: 'dependiente', sexo: 'F', status: 'activo', passwordHash: 'x', farmaciaId: 'f1' });
  const med = await store.createUser({ fullName: 'Ana Ejemplo Pérez', email: 'med@x.do', role: 'medico', sexo: 'F', status: 'activo', passwordHash: 'x' });
  await store.createUser({ fullName: 'Completo Ejemplo', email: 'ok@x.do', role: 'dependiente', sexo: 'F', status: 'activo', passwordHash: 'x', farmaciaId: 'f1' }).then((u) => data.insert('cuentasBanco', { usuarioId: u.id, banco: 'popular', tipo: 'ahorro', numero: '123' }));
  const m = await data.insert('medicos', { nombre: 'Ana Ejemplo Pérez', especialidad: 'Pediatría', usuarioId: med.id, provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validado' });
  assert.deepEqual(await pendientesDe(dep, { data }), ['Agregar tu cuenta de banco para recibir tu comisión (Mi cuenta de banco).']);
  assert.equal((await pendientesDe(med, { data })).length, 3, 'banco, lugares y teléfono');
  const enviados = [];
  let reloj = new Date('2026-12-07T11:30:00Z'); // lunes 7:30 a. m. en Santo Domingo
  const r = createRecordatorios({ data, users: store, notificar: async (id, x) => { enviados.push([id, x]); return data.insert('notificaciones', { usuarioId: id, tipo: x.tipo, titulo: x.titulo, texto: x.texto, leida: false, correo: 'no' }); }, hoy: () => '2026-12-07', ahora: () => reloj });
  assert.deepEqual((await r.revisar()).corrio, [], 'antes de las 8:00 no corre');
  reloj = new Date('2026-12-07T12:10:00Z');
  await data.insert('recetas', { medicoId: m.id, estado: 'aprobada', decididoAt: '2026-12-06T15:00:00Z', fecha: '2026-12-06', items: [{ medicamento: 'Medicamento Ejemplo', cajas: 3 }] });
  const corrida = await r.revisar();
  assert.deepEqual(corrida.corrio.map(([k, v]) => [k, v.enviados]), [['resumenMedicos', 1], ['pendientesSemanal', 2], ['datosPendientes', 0]]);
  const aMed = enviados.filter(([id]) => id === med.id);
  assert.equal(aMed[0][1].saludo, 'Dra. Ana Ejemplo Pérez');
  assert.match(aMed[0][1].texto, /Medicamento Ejemplo: 3 caja/);
  assert.match(enviados.find(([id, x]) => id === dep.id && x.tipo === 'pendientes')[1].texto, /cuenta de banco/);
  assert.deepEqual((await r.revisar()).corrio, [], 'el mismo día no se repite');
  // Otro día de la semana: solo el resumen diario; los pendientes esperan al lunes y no se repiten antes de 6 días.
  assert.equal((await r.pendientesSemanal()).enviados, 0, 'ya lo recibieron esta semana');
});

test('recordatorio de datos por completar: recetas de representantes y vouchers sin medicamentos', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const rep = await store.createUser({ fullName: 'Visitador Ejemplo', email: 'vis@x.do', role: 'representante', position: 'Visitador', sexo: 'F', status: 'activo', passwordHash: 'x' });
  const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'dep@x.do', role: 'dependiente', sexo: 'F', status: 'activo', passwordHash: 'x', farmaciaId: 'f1' });
  const inactivo = await store.createUser({ fullName: 'Inactivo Ejemplo', email: 'in@x.do', role: 'representante', position: 'PVC', status: 'inactivo', passwordHash: 'x' });
  const base = { fecha: '2026-12-07', provincia: 'Santiago', municipio: 'Santiago de los Caballeros' };
  await data.insert('recetas', { ...base, promotoraId: rep.id, cargadoPor: rep.id, items: [], estado: 'pendiente' }); // sin nada
  await data.insert('recetas', { ...base, promotoraId: rep.id, cargadoPor: rep.id, medicoId: 'm1', establecimientoId: 'e1', pacienteId: 'p1', items: [{ medicamento: 'X' }], estado: 'aprobada' }); // completa
  await data.insert('recetas', { ...base, promotoraId: rep.id, cargadoPor: rep.id, items: [], estado: 'rechazada' }); // rechazada: no cuenta
  await data.insert('recetas', { ...base, promotoraId: inactivo.id, cargadoPor: inactivo.id, items: [], estado: 'pendiente' });
  await data.insert('recetas', { ...base, medicoId: 'm1', cargadoPor: 'medico-cuenta', items: [], estado: 'pendiente' }); // del médico: no aplica
  await data.insert('vouchers', { dependienteId: dep.id, fecha: '2026-12-07', items: [], estado: 'pendiente' });
  const enviados = [];
  let reloj = new Date('2026-12-08T12:10:00Z'); // martes 8:10 a. m.
  const r = createRecordatorios({ data, users: store, notificar: async (id, x, o) => { enviados.push([id, x, o]); }, hoy: () => reloj.toISOString().slice(0, 10), ahora: () => reloj });
  const c = await r.revisar();
  assert.deepEqual(c.corrio.find(([k]) => k === 'datosPendientes')[1], { enviados: 2 });
  const aRep = enviados.find(([id]) => id === rep.id);
  assert.equal(aRep[1].titulo, 'Tienes un registro por completar');
  assert.match(aRep[1].texto, /1 receta que todavía no te cuenta \(1 sin establecimiento, 1 sin medicamentos\)/, 'solo lo que hace que no cuente: médico y paciente son opcionales');
  assert.equal(aRep[1].enlace, '#misRecetas?faltan=1'); assert.equal(aRep[2].conCorreo, false, 'martes: solo campana');
  assert.match(enviados.find(([id]) => id === dep.id)[1].texto, /1 voucher sin medicamentos/);
  assert.equal(enviados.some(([id]) => id === inactivo.id), false);
  assert.equal((await r.revisar()).corrio.length, 0, 'una vez por día');
  reloj = new Date('2026-12-12T13:00:00Z'); // sábado: no se envía
  assert.equal((await r.revisar()).corrio.some(([k]) => k === 'datosPendientes'), false);
  reloj = new Date('2026-12-14T12:30:00Z'); enviados.length = 0; // lunes: también por correo
  await r.revisar();
  assert.equal(enviados.find(([id, x]) => id === rep.id && x.tipo === 'datos_pendientes')[2].conCorreo, true);
});
