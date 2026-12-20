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

test('cierre de mes: el 25, dos días antes y el último día se avisa a quien carga; nadie más; sin repetir', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const mk = (email, role, position) => store.createUser({ fullName: `${role} Ejemplo`, email, role, position, status: 'activo', passwordHash: 'x' });
  const dep = await mk('d@x.do', 'dependiente', 'Dependiente'); const enc = await mk('e@x.do', 'dependiente', 'Encargado');
  const rep = await mk('r@x.do', 'representante', 'Visitador'); await mk('m@x.do', 'medico'); await mk('f@x.do', 'finanzas');
  await store.createUser({ fullName: 'Inactivo Ejemplo', email: 'i@x.do', role: 'dependiente', status: 'pendiente', passwordHash: 'x' });
  let dia = '2027-01-24'; const avisos = [];
  const r = createRecordatorios({ data, users: store, notificar: async (id, m, o) => avisos.push([id, m, o]), hoy: () => dia, ahora: () => new Date(`${dia}T13:00:00Z`) });
  const veces = async (d) => { dia = d; await r.revisar(); return avisos.filter(([, m]) => m.tipo === 'cierre_mes').length; };
  assert.equal(await veces('2027-01-24'), 0, 'antes del 25 no');
  assert.equal(await veces('2027-01-25'), 3, 'dependiente, encargado y representante');
  const deDep = avisos.find(([id, m]) => id === dep.id && m.tipo === 'cierre_mes');
  assert.match(deDep[1].titulo, /Quedan 7 días para cargar tus vouchers de enero/); assert.equal(deDep[2].conCorreo, true, 'el 25 también por correo');
  assert.match(avisos.find(([id, m]) => id === enc.id && m.tipo === 'cierre_mes')[1].texto, /reporte de ventas de enero/);
  assert.match(avisos.find(([id, m]) => id === rep.id && m.tipo === 'cierre_mes')[1].texto, /recetas y vouchers de enero/);
  assert.equal(await veces('2027-01-25'), 3, 'el mismo día no se repite');
  assert.equal(await veces('2027-01-26'), 3, 'el 26 no toca');
  assert.equal(await veces('2027-01-29'), 6, 'dos días antes del último');
  assert.equal(await veces('2027-01-31'), 9, 'el último día');
  const ult = avisos.filter(([, m]) => m.tipo === 'cierre_mes').at(-1);
  assert.match(ult[1].titulo, /Hoy es el último día/); assert.equal(ult[2].conCorreo, false);
  // Febrero (28 días): el 25, el 26 y el 28.
  avisos.length = 0;
  for (const d of ['2027-02-25', '2027-02-26', '2027-02-27', '2027-02-28']) await veces(d);
  assert.equal(avisos.filter(([, m]) => m.tipo === 'cierre_mes').length, 9);
});

test('correo sin confirmar: aviso en la campana a los 3 y 7 días; los lunes, la gestión recibe cuántos llevan más de 7', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const nueva = await store.createUser({ fullName: 'Nueva Ejemplo', email: 'n@x.do', role: 'dependiente', status: 'activo', passwordHash: 'x', createdAt: '2027-01-01T14:00:00Z' });
  await store.createUser({ fullName: 'Lista Ejemplo', email: 'l@x.do', role: 'dependiente', status: 'activo', passwordHash: 'x', createdAt: '2027-01-01T14:00:00Z', correoVerificadoEn: '2027-01-01T15:00:00Z' });
  let dia = '2027-01-02'; const avisos = []; const gestion = [];
  const r = createRecordatorios({ data, users: store, correoPendiente: async (u) => !u.correoVerificadoEn, notificar: async (id, m) => avisos.push([id, m]), notificarRoles: async (roles, m) => gestion.push([roles, m]), hoy: () => dia, ahora: () => new Date(`${dia}T13:00:00Z`) });
  const de = () => avisos.filter(([, m]) => m.tipo === 'correo_sin_confirmar');
  for (const d of ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-04', '2027-01-05', '2027-01-08', '2027-01-10', '2027-01-11']) { dia = d; await r.revisar(); }
  assert.equal(de().length, 2, 'solo el día 3 (4 de enero) y el día 7 (8 de enero)');
  assert.ok(de().every(([id]) => id === nueva.id));
  assert.match(de()[0][1].texto, /n@x\.do/);
  // Lunes 4 de enero: aún no lleva 7 días. Lunes 11: sí.
  const g = gestion.filter(([, m]) => m.tipo === 'correo_sin_confirmar');
  assert.equal(g.length, 1); assert.match(g[0][1].titulo, /^1 cuenta\(s\) llevan más de 7 días/);
});
