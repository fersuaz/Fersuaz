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
  const dep = await store.createUser({ fullName: 'Dependiente Ejemplo', email: 'dep@x.do', role: 'dependiente', status: 'activo', passwordHash: 'x', farmaciaId: 'f1' });
  const med = await store.createUser({ fullName: 'Ana Ejemplo Pérez', email: 'med@x.do', role: 'medico', status: 'activo', passwordHash: 'x' });
  await store.createUser({ fullName: 'Completo Ejemplo', email: 'ok@x.do', role: 'dependiente', status: 'activo', passwordHash: 'x', farmaciaId: 'f1' }).then((u) => data.insert('cuentasBanco', { usuarioId: u.id, banco: 'popular', tipo: 'ahorro', numero: '123' }));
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
  assert.deepEqual(corrida.corrio.map(([k, v]) => [k, v.enviados]), [['resumenMedicos', 1], ['pendientesSemanal', 2]]);
  const aMed = enviados.filter(([id]) => id === med.id);
  assert.equal(aMed[0][1].saludo, 'Dra. Ana Ejemplo Pérez');
  assert.match(aMed[0][1].texto, /Medicamento Ejemplo: 3 caja/);
  assert.match(enviados.find(([id, x]) => id === dep.id && x.tipo === 'pendientes')[1].texto, /cuenta de banco/);
  assert.deepEqual((await r.revisar()).corrio, [], 'el mismo día no se repite');
  // Otro día de la semana: solo el resumen diario; los pendientes esperan al lunes y no se repiten antes de 6 días.
  assert.equal((await r.pendientesSemanal()).enviados, 0, 'ya lo recibieron esta semana');
});
