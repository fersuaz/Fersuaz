import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { sugerencias, avisoMes, avisoPago } from '../src/aportes-avisos.js';
import { liquidarCicloAnual } from '../src/aportes-calculo.js';

const nombres = new Map([['a', 'Tableta Ejemplo'], ['b', 'Crema Ejemplo']]);
const mes = (m, meds) => ({ mes: m, resultado: { meds }, generado: 0, pagable: 0 });

test('sugerencias anuales: meses que faltan, mes sin receta, ya no llega y tramo por rangos', () => {
  const cfg = { categorias: [{ id: 'C1', modo: 'fijo', monto: 40000 }, { id: 'C2', modo: 'rangos', monto: 30000, rangos: 3, unidadesRequeridas: 6 }] };
  const p1 = mes('2026-01', [{ medicamentoId: 'a', categoria: 'C1', pct: 100, monto: 40000, mesesMinimos: 3 }, { medicamentoId: 'b', categoria: 'C2', pct: 50, monto: 20000, mesesMinimos: 1 }]);
  const p2 = mes('2026-02', [{ medicamentoId: 'a', categoria: 'C1', pct: 0, monto: 0, mesesMinimos: 3 }, { medicamentoId: 'b', categoria: 'C2', pct: 50, monto: 20000, mesesMinimos: 1 }]);
  const ciclo = liquidarCicloAnual({ periodos: [p1.resultado, p2.resultado], meta: 3, categorias: cfg.categorias });
  const s = sugerencias({ tipo: 'anual', periodo: p2, ciclo, config: cfg, nombres });
  assert.match(s[0], /Tableta Ejemplo ya no llega a sus 3 meses/, 'lleva 1 de 3 y queda 1 mes: urgente');
  assert.ok(s.some((x) => /En febrero 2026 no hubo recetas aprobadas de Tableta Ejemplo/.test(x)));
  // Ciclo en curso: promedio de los meses ya cerrados, (50 + 50) ÷ 2 = 50 %.
  assert.ok(s.some((x) => /Crema Ejemplo va en 50 % .*la meta es 6.*RD\$ 30,000.00/.test(x)), s.join(' | '));
  const bien = liquidarCicloAnual({ periodos: [p1.resultado], meta: 3, categorias: cfg.categorias });
  const s2 = sugerencias({ tipo: 'anual', periodo: p1, ciclo: bien, config: cfg, nombres });
  assert.match(s2[0], /A Tableta Ejemplo le faltan 2 meses con receta \(lleva 1 de 3\) para cobrar RD\$ 40,000.00. Quedan 2/);
});

test('sugerencias mensual y rango, y textos de aviso', () => {
  assert.match(sugerencias({ tipo: 'mensual', periodo: { mes: '2026-03', resultado: { meds: [{ elegible: true, pct: 0 }] }, pagable: 0 } })[0], /no hubo recetas aprobadas/);
  assert.match(sugerencias({ tipo: 'mensual', periodo: { mes: '2026-03', resultado: { meds: [{ elegible: true, pct: 100 }] }, pagable: 0 } })[0], /quedó en espera/);
  const tabla = [{ min: 100, max: 200, monto: 5000 }, { min: 201, max: null, monto: 7500 }];
  assert.match(sugerencias({ tipo: 'rango', periodo: { mes: '2026-03', resultado: { recetas: 80, rango: null, siguiente: { ...tabla[0], faltan: 20 } } }, config: { tabla } })[0], /Con 20 más llegas al primer rango \(de 100 a 200 recetas\)\.$/);
  assert.match(sugerencias({ tipo: 'rango', periodo: { mes: '2026-03', resultado: { recetas: 150, rango: tabla[0], siguiente: { ...tabla[1], faltan: 51 } } }, config: { tabla } })[0], /Con 51 receta\(s\) más pasas al rango 201 o más\.$/);
  assert.match(sugerencias({ tipo: 'rango', periodo: { mes: '2026-03', resultado: { recetas: 250, rango: tabla[1], siguiente: null } }, config: { tabla } })[0], /rango más alto/);
  const a = avisoMes({ tipo: 'rango', periodo: { mes: '2026-03', resultado: { recetas: 6 }, generado: 600 }, config: { tabla: [{ min: 1, max: null, monto: 600 }] }, mensaje: 'Gracias por su apoyo.' });
  assert.equal(a.titulo, 'marzo 2026: mes aprobado');
  assert.match(a.texto, /6 receta\(s\) válida\(s\)[\s\S]*marzo 2026 quedó aprobado[\s\S]*Mensaje del departamento comercial: Gracias por su apoyo./);
  assert.doesNotMatch(a.texto, /RD\$/, 'sin montos para el médico');
  const pg = avisoPago({ meses: ['2026-11'] });
  assert.equal(pg.titulo, 'Noviembre 2026: mes aprobado y completo'); assert.doesNotMatch(pg.texto, /RD\$/);
  assert.equal(avisoPago({ meses: ['2026-01', '2026-03', '2026-02'] }).titulo, 'Enero 2026 a marzo 2026: meses aprobados y completos');
});

test('avisos por API: cierre y pago avisan al médico con cuenta; el mensaje del comercial solo si tiene cuenta', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const doc = await mk('doc', 'medico');
    const conCuenta = await data.insert('medicos', { nombre: 'Dra. Ejemplo Cuenta', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual', usuarioId: doc.u.id });
    const sinCuenta = await data.insert('medicos', { nombre: 'Dr. Ejemplo Sin Cuenta', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
    await call('POST', '/api/aportes/config/rango', { diaPago: 5, tabla: [{ min: 1, max: null, monto: 100 }], medicamentos: [] }, ger.t);
    const p1 = (await call('POST', '/api/aportes/participaciones', { tipo: 'rango', medicoId: conCuenta.id, fechaAceptacion: '2026-11-01', fechaInicio: '2026-11-01' }, ger.t)).body.item;
    const p2 = (await call('POST', '/api/aportes/participaciones', { tipo: 'rango', medicoId: sinCuenta.id, fechaAceptacion: '2026-11-01', fechaInicio: '2026-11-01' }, ger.t)).body.item;
    const cfgR = await call('POST', '/api/aportes/config/rango', { diaPago: 5, tabla: [{ min: 1, max: null, monto: 100 }], medicamentos: [] }, ger.t); assert.equal(cfgR.status, 200, JSON.stringify(cfgR.body)); assert.ok(p1 && p2, 'participaciones');
    const cr = await call('POST', '/api/aportes/rango/cerrar', { mes: '2026-11', mensaje: 'Gracias por su apoyo.' }, ger.t); assert.equal(cr.status, 200, JSON.stringify(cr.body)); const c = cr.body.item;
    assert.equal(c.avisados, 1, 'solo el médico con cuenta');
    const notis = (await call('GET', '/api/notificaciones', null, doc.t)).body.items;
    assert.ok(notis.some((x) => x.titulo === 'noviembre 2026: mes aprobado' && /Mensaje del departamento comercial: Gracias/.test(x.texto)));
    assert.equal((await call('POST', `/api/aportes/participaciones/${p1.id}/mensaje`, { texto: 'Hola' }, ger.t)).status, 422);
    assert.equal((await call('POST', `/api/aportes/participaciones/${p1.id}/mensaje`, { texto: 'Le sugerimos mantener la receta de Tableta Ejemplo.' }, doc.t)).status, 403);
    assert.equal((await call('POST', `/api/aportes/participaciones/${p1.id}/mensaje`, { texto: 'Le sugerimos mantener la receta de Tableta Ejemplo.' }, ger.t)).status, 200);
    assert.equal((await call('POST', `/api/aportes/participaciones/${p2.id}/mensaje`, { texto: 'Le sugerimos mantener la receta.' }, ger.t)).status, 409);
    assert.ok((await call('GET', '/api/notificaciones', null, doc.t)).body.items.some((x) => x.titulo === 'Mensaje del departamento comercial'));
    assert.ok(store.audit.some((a) => a.action === 'aporte_mensaje_medico'));
    // Pago: aviso al médico con monto, ISR y neto (rango de noviembre: 0 recetas, sin monto → nada que pagar)
    await data.insert('aportePeriodos', { participacionId: p1.id, tipo: 'rango', mes: '2026-10', configId: null, entrada: {}, resultado: { recetas: 4, recetaIds: [] }, generado: 400, pagable: 400, diferido: 0, logrado: true, fuente: 'historico', cerradoPor: ger.u.id });
    const pg = await call('POST', `/api/aportes/participaciones/${p1.id}/pagar`, { clave: '2026-10', referencia: 'TR-9' }, ger.t);
    assert.equal(pg.status, 200, JSON.stringify(pg.body));
    const pago = (await call('GET', '/api/notificaciones', null, doc.t)).body.items.find((x) => x.titulo === 'Octubre 2026: mes aprobado y completo');
    assert.ok(pago, 'aviso de mes completo'); assert.doesNotMatch(pago.texto, /RD\$/);
  } finally { server.close(); }
});

test('cuenta de banco del médico: quién la ve completa y quién la registra; aviso de pago al correo de la cuenta', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const enviados = [];
  const correo = { activo: true, enviar: async (m) => { enviados.push(m); return { enviado: true }; } };
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), correo, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const fin = await mk('fin', 'finanzas'); const sup = await mk('sup', 'supervisor'); const ger = await mk('ger', 'gerencia');
    const med = await data.insert('medicos', { nombre: 'Dr. Ejemplo Sin Cuenta', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
    assert.equal((await call('POST', `/api/aportes/medicos/${med.id}/banco`, { banco: 'scotiabank', tipo: 'ahorro', numero: '123-456-789', correo: 'dr@ejemplo.do' }, sup.t)).status, 403);
    assert.equal((await call('POST', `/api/aportes/medicos/${med.id}/banco`, { banco: 'otro', tipo: 'ahorro', numero: '12' }, fin.t)).status, 422);
    const sinCed = await call('POST', `/api/aportes/medicos/${med.id}/banco`, { banco: 'scotiabank', tipo: 'ahorro', numero: '123-456-789', correo: 'dr@ejemplo.do' }, fin.t);
    assert.equal(sinCed.body.item.estadoDatos, 'incompletos', 'sin cédula: datos incompletos');
    assert.equal((await call('POST', `/api/aportes/medicos/${med.id}/banco`, { banco: 'scotiabank', tipo: 'ahorro', numero: '123456789', identificacion: '0011234' }, fin.t)).status, 422, 'cédula de 11 dígitos');
    const g = await call('POST', `/api/aportes/medicos/${med.id}/banco`, { banco: 'scotiabank', tipo: 'ahorro', numero: '123-456-789', correo: 'dr@ejemplo.do', identificacion: '001-1234567-8' }, fin.t);
    assert.deepEqual([g.status, g.body.item.numero, g.body.item.bancoNombre, g.body.item.titular, g.body.item.identificacion, g.body.item.estadoDatos], [200, '123456789', 'Scotiabank', 'Dr. Ejemplo Sin Cuenta', '001-1234567-8', 'completos']);
    const vs = (await call('GET', `/api/aportes/medicos/${med.id}/banco`, null, sup.t)).body.cuenta;
    assert.deepEqual([vs.numero, vs.identificacion], ['····6789', '····5678'], 'supervisión: enmascarado');
    assert.equal((await call('GET', `/api/aportes/medicos/${med.id}/banco`, null, ger.t)).body.cuenta.numero, '123456789');
    assert.ok(!JSON.stringify(store.audit).includes('123456789') && !JSON.stringify(store.audit).includes('00112345678'), 'la auditoría no guarda el número ni la cédula');
    // Pago de un mes: el médico sin cuenta en el portal recibe el aviso en el correo de su cuenta de banco
    await call('POST', '/api/aportes/config/rango', { diaPago: 5, tabla: [{ min: 1, max: null, monto: 100 }], medicamentos: [] }, ger.t);
    const p = (await call('POST', '/api/aportes/participaciones', { tipo: 'rango', medicoId: med.id, fechaAceptacion: '2026-10-01', fechaInicio: '2026-11-01' }, ger.t)).body.item;
    await data.insert('aportePeriodos', { participacionId: p.id, tipo: 'rango', mes: '2026-10', configId: null, entrada: {}, resultado: { recetas: 3, recetaIds: [] }, generado: 300, pagable: 300, diferido: 0, logrado: true, fuente: 'historico', cerradoPor: ger.u.id });
    assert.equal((await call('POST', `/api/aportes/participaciones/${p.id}/pagar`, { clave: '2026-10', referencia: 'TR-7' }, fin.t)).status, 200);
    await new Promise((r) => setTimeout(r, 50));
    const m = enviados.find((x) => x.para === 'dr@ejemplo.do');
    assert.ok(m, 'correo enviado a la cuenta de banco');
    assert.match(`${m.asunto ?? ""} ${m.texto}`, /mes aprobado y completo/); assert.doesNotMatch(m.texto, /RD\$/);
    const det = (await call('GET', `/api/aportes/participaciones/${p.id}`, null, ger.t)).body.item;
    assert.deepEqual(det.otras.map((x) => x.tipo), ['rango']);
  } finally { server.close(); }
});

test('cambiar de modalidad: cierra la actual con su historial, abre la nueva y se puede volver', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const sup = await mk('sup', 'supervisor'); const fin = await mk('fin', 'finanzas');
    const med = await data.insert('medicos', { nombre: 'Dra. Ejemplo Cambio', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual' });
    const tab = await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 100, activo: true });
    await call('POST', '/api/aportes/config/mensual', { diaPago: 5, categorias: [{ etiqueta: 'C1', mesesMinimos: 1 }] }, ger.t);
    await call('POST', '/api/aportes/config/anual', { metaMeses: 12, categorias: [{ etiqueta: 'C1', modo: 'fijo', monto: 40000, mesesMinimos: 6 }] }, ger.t);
    const m = (await call('POST', '/api/aportes/participaciones', { tipo: 'mensual', medicoId: med.id, fechaAceptacion: '2026-09-01', fechaInicio: '2026-09-01', montoMensual: 5000, medicamentos: [{ medicamentoId: tab.id, categoria: 'C1' }] }, ger.t)).body.item;
    await data.insert('aportePeriodos', { participacionId: m.id, tipo: 'mensual', mes: '2026-10', configId: null, entrada: {}, resultado: { meds: [] }, generado: 5000, pagable: 5000, diferido: 0, logrado: true, fuente: 'historico', cerradoPor: ger.u.id });
    const ruta = `/api/aportes/participaciones/${m.id}/modalidad`;
    assert.equal((await call('POST', ruta, { tipo: 'anual', fechaInicio: '2026-12-01', motivo: 'Pasa al programa anual' }, sup.t)).status, 403);
    assert.equal((await call('POST', ruta, { tipo: 'mensual', fechaInicio: '2026-12-01', motivo: 'Pasa al programa anual' }, ger.t)).status, 422, 'misma modalidad');
    assert.equal((await call('POST', ruta, { tipo: 'anual', fechaInicio: '2026-10-01', motivo: 'Pasa al programa anual' }, ger.t)).status, 422, 'no puede empezar en un mes ya cerrado');
    const c = await call('POST', ruta, { tipo: 'anual', fechaInicio: '2026-12-01', motivo: 'Pasa al programa anual' }, ger.t);
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.deepEqual([c.body.item.tipo, c.body.item.fechaInicio, c.body.item.fechaAceptacion, c.body.item.medicamentos.map((x) => x.categoria)], ['anual', '2026-12-01', '2026-09-01', ['C1']]);
    const viejo = await data.get('aporteParticipaciones', m.id);
    assert.equal(viejo.estadoManual, 'cerrado'); assert.match(viejo.motivo, /Cambió al aporte anual/);
    // Lo ya ganado en mensual se sigue pagando
    assert.equal((await call('POST', `/api/aportes/participaciones/${m.id}/pagar`, { clave: '2026-10' }, fin.t)).status, 200);
    // Volver a mensual: reabre la misma participación con su historial
    const v = await call('POST', `/api/aportes/participaciones/${c.body.item.id}/modalidad`, { tipo: 'mensual', fechaInicio: '2027-01-01', motivo: 'Regresa a mensual' }, ger.t);
    assert.deepEqual([v.status, v.body.item.id, v.body.item.estadoManual], [200, m.id, null]);
    assert.equal((await data.list('aporteParticipaciones', { medicoId: med.id })).length, 2);
    assert.deepEqual((await data.list('aportePeriodos', { participacionId: m.id })).map((x) => [x.mes, x.generado]).sort(), [['2026-10', 5000], ['2026-11', 0], ['2026-12', 0]], 'los meses en anual quedan en cero en mensual');
    assert.ok(store.audit.filter((a) => a.action === 'aporte_cambio_modalidad').length === 2);
  } finally { server.close(); }
});
