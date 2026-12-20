import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { montoCategoria, pctDeActividad, evaluarMesAnual, liquidarCicloAnual, evaluarMesMensual, evaluarMesRango, fechaPagoMes, retencion, cicloDe, validarConfig } from '../src/aportes-calculo.js';

const CAT_ANUAL = { categorias: [
  { id: 'C1', modo: 'fijo', monto: 40000, mesesMinimos: 3 },
  { id: 'C2', modo: 'rangos', monto: 30000, rangos: 3, unidadesRequeridas: 30, mesesMinimos: 1 },
  { id: 'C3', modo: 'fijo', monto: 0, mesesMinimos: 1 },
], metaMeses: 4 };

test('categorías: el monto es el mismo % del máximo que el % de prescripción; % mínimo y porcentaje por cajas', () => {
  // 1 % → 1 % del máximo … 80 % → 80 % … solo el 100 % paga todo.
  assert.deepEqual([1, 10, 25, 26, 50, 80, 100].map((p) => montoCategoria({ monto: 40000 }, p)), [400, 4000, 10000, 10400, 20000, 32000, 40000]);
  assert.equal(montoCategoria({ modo: 'fijo', monto: 40000 }, 0), 0);
  assert.equal(montoCategoria({ modo: 'rangos', monto: 30000, rangos: 3 }, 66.67), 20001, 'el modo ya no cambia nada');
  assert.equal(montoCategoria({ monto: 5000, pctMinimo: 50 }, 40), 0, 'bajo el mínimo de participación');
  assert.equal(pctDeActividad(15, 30), 50);
  assert.equal(pctDeActividad(45, 30), 100);
  assert.equal(pctDeActividad(2, null), 100, 'sin requisito: cualquier actividad cuenta completa');
  assert.equal(pctDeActividad(0, 30), 0);
});

test('anual: lo diferido se paga al cerrar el ciclo si el medicamento llegó a sus meses mínimos; si no, pasa al siguiente', () => {
  const meds = [{ medicamentoId: 'a', categoria: 'C1' }, { medicamentoId: 'b', categoria: 'C2' }, { medicamentoId: 'c', categoria: 'C3' }];
  const mes1 = evaluarMesAnual({ config: CAT_ANUAL, medicamentos: meds, actividad: { a: 1, b: 15, c: 2 } });
  assert.deepEqual([mes1.generado, mes1.logrado, mes1.pagable, mes1.diferido], [55000, true, 0, 55000], 'C1 al 100 % = 40,000 + C2 al 50 % del máximo = 15,000 + C3 0');
  const soloApoyo = evaluarMesAnual({ config: CAT_ANUAL, medicamentos: meds, actividad: { c: 5 } });
  assert.deepEqual([soloApoyo.generado, soloApoyo.logrado], [0, false], 'categoría sin monto: apoyo, no logro');
  // Ciclo de 4 meses: "a" solo tuvo actividad 2 meses (mínimo 3) → pasa al siguiente ciclo; "b" sí cumple
  const p = (a, b) => evaluarMesAnual({ config: CAT_ANUAL, medicamentos: meds, actividad: { a, b } });
  const ciclo = liquidarCicloAnual({ periodos: [p(1, 30), p(1, 0), p(0, 10), p(0, 0)], meta: 4, categorias: CAT_ANUAL.categorias });
  // Una vez por medicamento en el ciclo, con el promedio de su % entre los 4 meses del ciclo (regla del 20/12/2026):
  // a = (100 + 100 + 0 + 0) ÷ 4 = 50 % de 40,000 = 20,000; b = (100 + 0 + 33.33 + 0) ÷ 4 = 33.33 % de 30,000 = 9,999.75
  assert.deepEqual([ciclo.completo, ciclo.logrados, ciclo.fallidos, ciclo.generado], [true, 3, 1, 29999.75]);
  assert.equal(ciclo.pagable, 9999.75, 'b cumplió sus meses mínimos');
  assert.deepEqual(ciclo.pendienteElegibilidad, { a: { monto: 20000, meses: 2, minimos: 3 } });
  assert.deepEqual(ciclo.detalle.find((d) => d.medicamentoId === 'b').pctPromedio, 33.33, '(100 + 0 + 33.33 + 0) / 4');
  // Siguiente ciclo: "a" llega a 3 meses con el arrastre → se paga lo de este ciclo (100 ÷ 4 = 25 % = 10,000) más lo arrastrado
  const ciclo2 = liquidarCicloAnual({ periodos: [p(1, 0), p(0, 0), p(0, 0), p(0, 0)], meta: 4, arrastre: ciclo.pendienteElegibilidad, categorias: CAT_ANUAL.categorias });
  assert.equal(ciclo2.pagable, 30000);
  assert.deepEqual(ciclo2.pendienteElegibilidad, {});
  // Sin logros: no se paga nada
  assert.equal(liquidarCicloAnual({ periodos: [p(0, 0), p(0, 0), p(0, 0), p(0, 0)], meta: 4, categorias: CAT_ANUAL.categorias }).pagable, 0);
  assert.equal(liquidarCicloAnual({ periodos: [p(1, 30)], meta: 4 }).completo, false);
  assert.equal(cicloDe('2026-05', '2026-01', 4), 2);
  assert.equal(cicloDe('2025-12', '2026-01', 4), 0);
});

test('mensual: monto fijo, diferido hasta cumplir los meses mínimos y proyección', () => {
  const config = { categorias: [{ id: 'C1', modo: 'fijo', mesesMinimos: 2 }, { id: 'C2', modo: 'fijo', elegible: false, mesesMinimos: 1 }] };
  const meds = [{ medicamentoId: 'a', categoria: 'C1' }, { medicamentoId: 'b', categoria: 'C2' }];
  const m1 = evaluarMesMensual({ config, montoMensual: 5000, medicamentos: meds, actividad: { a: 3 } });
  assert.deepEqual([m1.generado, m1.pagable, m1.diferido], [5000, 0, 5000], 'primer mes: aún no cumple 2 meses');
  const m2 = evaluarMesMensual({ config, montoMensual: 5000, medicamentos: meds, actividad: { a: 1 }, meses: { a: 1 }, diferidoPrevio: 5000 });
  assert.deepEqual([m2.generado, m2.pagable, m2.liberado, m2.diferido], [5000, 10000, 5000, 0], 'libera lo diferido');
  const sinElegible = evaluarMesMensual({ config, montoMensual: 5000, medicamentos: meds, actividad: { b: 9 } });
  assert.equal(sinElegible.generado, 0, 'categoría no elegible');
});

test('rango: tabla de rangos por recetas válidas (como el "Aporte por Tabla" del portal anterior)', () => {
  const tabla = [{ min: 100, max: 200, monto: 5000 }, { min: 201, max: 300, monto: 7500 }, { min: 301, max: null, monto: 10000 }];
  const recetas = (n, med = 'a') => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, items: [{ medicamentoId: med }] }));
  const r150 = evaluarMesRango({ config: { tabla }, recetas: recetas(150) });
  assert.deepEqual([r150.recetas, r150.generado, r150.rango.min, r150.siguiente.min, r150.siguiente.faltan], [150, 5000, 100, 201, 51]);
  assert.equal(evaluarMesRango({ config: { tabla }, recetas: recetas(200) }).generado, 5000, 'el tope entra en el rango');
  assert.equal(evaluarMesRango({ config: { tabla }, recetas: recetas(201) }).generado, 7500);
  assert.deepEqual([evaluarMesRango({ config: { tabla }, recetas: recetas(450) }).generado, evaluarMesRango({ config: { tabla }, recetas: recetas(450) }).siguiente], [10000, null], 'el último no tiene tope');
  const r99 = evaluarMesRango({ config: { tabla }, recetas: recetas(99) });
  assert.deepEqual([r99.generado, r99.rango, r99.siguiente.faltan], [0, null, 1], 'menos del primer rango: nada');
  assert.equal(evaluarMesRango({ config: { tabla, medicamentos: ['a'] }, recetas: [...recetas(90), ...recetas(30, 'z')] }).recetas, 90, 'solo recetas con medicamentos elegibles');
  assert.equal(evaluarMesRango({ config: { valorPorReceta: 50 }, recetas: recetas(100) }).generado, 5000, 'configuración vieja (valor por receta) sigue funcionando');
  // Validación de la tabla
  assert.deepEqual(validarConfig('rango', { diaPago: 22, tabla }).errores, {});
  assert.ok(validarConfig('rango', { diaPago: 22, tabla: [] }).errores.tabla);
  assert.ok(validarConfig('rango', { diaPago: 22, tabla: [{ min: 100, max: 200, monto: 1 }, { min: 150, max: 300, monto: 2 }] }).errores['tabla.1.min'], 'rangos que se cruzan');
  assert.ok(validarConfig('rango', { diaPago: 22, tabla: [{ min: 100, max: null, monto: 1 }, { min: 300, max: 400, monto: 2 }] }).errores['tabla.0.max'], 'solo el último sin tope');
  assert.ok(validarConfig('rango', { diaPago: 22, tabla: [{ min: 200, max: 100, monto: 1 }] }).errores['tabla.0.max']);
});

test('fecha de pago, ISR y validación de la configuración', () => {
  assert.equal(fechaPagoMes('2026-12'), '2027-01-22');
  assert.deepEqual(retencion(10000, 10), { monto: 10000, isr: 1000, neto: 9000 });
  assert.deepEqual(retencion(10000, null), { monto: 10000, isr: 0, neto: 10000 });
  assert.equal(validarConfig('mensual', { diaPago: 5, categorias: [{}] }).config.isrPct, 15, 'ISR por defecto: 15 %');
  assert.equal(validarConfig('mensual', { diaPago: 5, isrPct: 0, categorias: [{}] }).config.isrPct, 0, 'se puede poner 0');
  const malo = validarConfig('anual', { categorias: Array.from({ length: 8 }, () => ({ monto: 1 })), metaMeses: 12 });
  assert.ok(malo.errores.categorias);
  const ok = validarConfig('anual', { categorias: [{ monto: 1000, modo: 'rangos', rangos: 5 }], metaMeses: 12 });
  assert.deepEqual(ok.errores, {});
  assert.equal(ok.config.categorias[0].id, 'C1');
  assert.ok(validarConfig('rango', { diaPago: 5 }).errores.tabla);
});

test('API: configuración con versiones, participaciones, cierre congelado y pago único', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2027-01-10T16:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const tok = {};
  try {
    for (const [k, role] of [['ger', 'gerencia'], ['fin', 'finanzas'], ['sup', 'supervisor'], ['doc', 'medico']]) {
      const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role });
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
      tok[`${k}Id`] = u.id;
    }
    const med = await data.insert('medicos', { nombre: 'Dra. Ejemplo', especialidad: 'Pediatría', provincia: 'La Vega', municipio: 'Jarabacoa', estado: 'validado', fuente: 'manual', usuarioId: tok.docId });
    const tab = await data.insert('medicamentos', { nombre: 'Tableta Ejemplo', precio: 600, activo: true });
    const receta = (fecha, n = 1, estado = 'aprobada') => data.insert('recetas', { medicoId: med.id, fecha, provincia: 'La Vega', municipio: 'Jarabacoa', estado, items: [{ medicamentoId: tab.id, unidades: n, cajas: n }] });
    await receta('2026-10-03'); await receta('2026-10-20', 2); await receta('2026-10-21', 1, 'rechazada'); await receta('2026-11-05');

    // Rango: configuración versionada
    const TABLA = [{ min: 1, max: 1, monto: 50 }, { min: 2, max: null, monto: 100 }];
    assert.equal((await call('POST', '/api/aportes/config/rango', { tabla: TABLA, diaPago: 5 }, tok.sup)).status, 403);
    assert.equal((await call('POST', '/api/aportes/config/rango', { tabla: TABLA, diaPago: 5, isrPct: 10 }, tok.ger)).body.item.version, 1);
    const prR = (await call('POST', '/api/aportes/participaciones', { tipo: 'rango', medicoId: med.id, fechaAceptacion: '2026-09-15', fechaInicio: '2026-10-01' }, tok.ger)).body.item;
    assert.equal((await call('POST', '/api/aportes/participaciones', { tipo: 'rango', medicoId: med.id, fechaAceptacion: '2026-09-15', fechaInicio: '2026-10-01' }, tok.ger)).status, 409, 'una por modalidad');
    const vista = (await call('POST', '/api/aportes/rango/previsualizar', { mes: '2026-10' }, tok.sup)).body;
    assert.deepEqual([vista.items[0].generado, vista.items[0].resultado.recetas], [100, 2], 'la rechazada no cuenta');
    assert.equal((await call('POST', '/api/aportes/rango/cerrar', { mes: '2027-01' }, tok.ger)).status, 409, 'mes en curso');
    assert.equal((await call('POST', '/api/aportes/rango/cerrar', { mes: '2026-11' }, tok.ger)).body.item.mesesCerrados, 2, 'cierra octubre y noviembre en orden');
    // Un cambio de configuración no toca lo cerrado
    await call('POST', '/api/aportes/config/rango', { tabla: [{ min: 1, max: null, monto: 80 }], diaPago: 5, isrPct: 10 }, tok.ger);
    let d = (await call('GET', `/api/aportes/participaciones/${prR.id}`, null, tok.sup)).body.item;
    assert.deepEqual(d.periodos.map((x) => [x.mes, x.generado, x.configVersion]), [['2026-10', 100, 1], ['2026-11', 50, 1]]);
    assert.deepEqual(d.porPagar.map((x) => [x.clave, x.monto, x.listo, x.desde]), [['2026-10', 100, true, '2026-11-22'], ['2026-11', 50, true, '2026-12-22']]);
    // Día de pago personalizado de este médico (vacío = 4.ª semana)
    const base = { id: prR.id, tipo: 'rango', fechaAceptacion: '2026-09-15', fechaInicio: '2026-10-01' };
    assert.equal((await call('POST', '/api/aportes/participaciones', { ...base, diaPago: 30 }, tok.ger)).status, 422);
    await call('POST', '/api/aportes/participaciones', { ...base, diaPago: 3 }, tok.ger);
    d = (await call('GET', `/api/aportes/participaciones/${prR.id}`, null, tok.sup)).body.item;
    assert.deepEqual(d.porPagar.map((x) => [x.desde, x.hasta]), [['2026-11-03', '2026-11-09'], ['2026-12-03', '2026-12-09']]);
    await call('POST', '/api/aportes/participaciones', { ...base, diaPago: '' }, tok.ger);
    d = (await call('GET', `/api/aportes/participaciones/${prR.id}`, null, tok.sup)).body.item;
    assert.equal(d.porPagar[0].desde, '2026-11-22', 'vacío vuelve a la regla general');
    // Pago único con ISR
    assert.equal((await call('POST', `/api/aportes/participaciones/${prR.id}/pagar`, { clave: '2026-10' }, tok.sup)).status, 403);
    const pago = (await call('POST', `/api/aportes/participaciones/${prR.id}/pagar`, { clave: '2026-10', referencia: 'Transferencia Ejemplo' }, tok.fin)).body.item;
    assert.deepEqual([pago.monto, pago.isr, pago.neto], [100, 10, 90]);
    assert.equal((await call('POST', `/api/aportes/participaciones/${prR.id}/pagar`, { clave: '2026-10' }, tok.fin)).status, 409, 'no se paga dos veces');
    assert.ok(store.audit.some((a) => a.action === 'aporte_pagado'));

    // Anual: ciclo de 2 meses; se paga al completar
    await call('POST', '/api/aportes/config/anual', { metaMeses: 2, categorias: [{ etiqueta: 'Principal', modo: 'fijo', monto: 20000, mesesMinimos: 1 }] }, tok.ger);
    const prA = (await call('POST', '/api/aportes/participaciones', { tipo: 'anual', medicoId: med.id, fechaAceptacion: '2026-09-15', fechaInicio: '2026-10-01', medicamentos: [{ medicamentoId: tab.id, categoria: 'C1' }] }, tok.ger)).body.item;
    await call('POST', '/api/aportes/anual/cerrar', { mes: '2026-10' }, tok.ger);
    d = (await call('GET', `/api/aportes/participaciones/${prA.id}`, null, tok.ger)).body.item;
    assert.deepEqual([d.estado, d.cicloActual.logrados, d.cicloActual.faltan, d.porPagar.length, d.fechaActivacion], ['pendiente_cumplimiento', 1, 1, 0, '2026-10-01']);
    await call('POST', '/api/aportes/anual/cerrar', { mes: '2026-11' }, tok.ger);
    d = (await call('GET', `/api/aportes/participaciones/${prA.id}`, null, tok.ger)).body.item;
    assert.deepEqual(d.porPagar.map((x) => [x.clave, x.monto]), [['ciclo-1', 20000]], 'una vez por medicamento en el ciclo, no 20,000 por mes');
    assert.equal(d.estado, 'pendiente_pago');

    // Mensual: monto fijo y proyección
    await call('POST', '/api/aportes/config/mensual', { diaPago: 10, categorias: [{ modo: 'fijo', mesesMinimos: 1 }] }, tok.ger);
    assert.equal((await call('POST', '/api/aportes/participaciones', { tipo: 'mensual', medicoId: med.id, fechaAceptacion: '2026-09-15', fechaInicio: '2026-10-01', medicamentos: [{ medicamentoId: tab.id, categoria: 'C1' }] }, tok.ger)).status, 422, 'falta el monto mensual');
    const prM = (await call('POST', '/api/aportes/participaciones', { tipo: 'mensual', medicoId: med.id, montoMensual: 5000, fechaAceptacion: '2026-09-15', fechaInicio: '2026-10-01', medicamentos: [{ medicamentoId: tab.id, categoria: 'C1' }] }, tok.ger)).body.item;
    await call('POST', '/api/aportes/mensual/cerrar', { mes: '2026-12' }, tok.ger);
    d = (await call('GET', `/api/aportes/participaciones/${prM.id}`, null, tok.ger)).body.item;
    assert.deepEqual(d.periodos.map((x) => [x.mes, x.generado]), [['2026-10', 5000], ['2026-11', 5000], ['2026-12', 0]], 'diciembre sin recetas');
    assert.equal(d.proyeccionAnual, 60000);

    // Suspender bloquea el pago; el médico ve los suyos
    assert.equal((await call('POST', `/api/aportes/participaciones/${prA.id}/estado`, { estado: 'suspendido', motivo: 'x' }, tok.ger)).status, 422);
    await call('POST', `/api/aportes/participaciones/${prA.id}/estado`, { estado: 'suspendido', motivo: 'Revisión administrativa' }, tok.ger);
    assert.equal((await call('POST', `/api/aportes/participaciones/${prA.id}/pagar`, { clave: 'ciclo-1' }, tok.fin)).status, 409);
    const mios = (await call('GET', '/api/aportes/mios', null, tok.doc)).body.items;
    assert.equal(mios.length, 3);
    assert.equal((await call('GET', '/api/aportes', null, tok.doc)).status, 403);
    // Sin montos para el médico (prototipo aprobado): su avance está en /api/mi-progreso.
    assert.equal((await call('GET', `/api/aportes/participaciones/${prA.id}`, null, tok.doc)).status, 403);
    assert.ok(mios.every((x) => x.totales === undefined && x.porPagar === undefined && x.mapa === undefined && x.montoMensual === undefined));
    const pg = (await call('GET', '/api/mi-progreso', null, tok.doc)).body;
    assert.equal(pg.tipo, 'medico'); assert.equal(pg.meses.length, 12);
    assert.doesNotMatch(JSON.stringify(pg), /monto|generado|pagable|pagado/i, 'mi-progreso no lleva dinero');
  } finally { server.close(); }
});

test('mensual con montos por categoría: cada medicamento elegible paga su % del máximo', () => {
  const config = { categorias: [{ id: 'C1', monto: 20000 }, { id: 'C2', monto: 10000 }, { id: 'C3', monto: 0, elegible: false }] };
  const meds = [{ medicamentoId: 'a', categoria: 'C1' }, { medicamentoId: 'b', categoria: 'C2' }, { medicamentoId: 'c', categoria: 'C3' }];
  const r = evaluarMesMensual({ config, montoMensual: 99999, medicamentos: meds, ajustes: { a: 80, b: 40, c: 90 } });
  assert.deepEqual([r.generado, r.pagable], [20000, 20000], 'C1 al 80 % = 16,000 + C2 al 40 % = 4,000; C3 no elegible; el monto fijo no se usa');
  const sinMontos = evaluarMesMensual({ config: { categorias: [{ id: 'C1' }] }, montoMensual: 7000, medicamentos: [{ medicamentoId: 'a', categoria: 'C1' }], ajustes: { a: 30 } });
  assert.equal(sinMontos.generado, 7000, 'sin montos por categoría: el monto mensual del médico, como antes');
});

test('aporte anual (regla del 20/12/2026): suma de los % ÷ meses (cerrados en curso; del ciclo al completar), y ese % del monto de la categoría', () => {
  const categorias = [{ id: 'C1', monto: 40000, mesesMinimos: 1 }, { id: 'C2', monto: 26000, mesesMinimos: 1 }];
  const mes = (pcts) => ({ logrado: true, meds: Object.entries(pcts).map(([id, pct]) => ({ medicamentoId: id, categoria: id === 'x' ? 'C1' : 'C2', pct, monto: pct > 0 ? 1 : 0, mesesMinimos: 1 })) });
  // Ejemplo de la gerencia: 12 meses al 100 % en C1 → 1,200 ÷ 12 = 100 % → RD$ 40,000.
  const lleno = liquidarCicloAnual({ periodos: Array.from({ length: 12 }, () => mes({ x: 100 })), meta: 12, categorias });
  assert.deepEqual([lleno.detalle[0].pctSuma, lleno.detalle[0].pctPromedio, lleno.pagable], [1200, 100, 40000]);
  // Meses que bajan (100, 25, 30, 50, 80 y el resto al 100 %): promedio menor.
  const pcts = [100, 25, 30, 50, 80, 100, 100, 100, 100, 100, 100, 100]; // suma 985 → 82.08 %
  const bajo = liquidarCicloAnual({ periodos: pcts.map((p) => mes({ x: p })), meta: 12, categorias });
  assert.deepEqual([bajo.detalle[0].pctSuma, bajo.detalle[0].pctPromedio, bajo.pagable], [985, 82.08, 32833.33]);
  // Meses sin receta cuentan 0 %; meta configurada del médico (6 meses).
  const seis = liquidarCicloAnual({ periodos: [mes({ y: 100 }), mes({ y: 0 }), mes({ y: 50 }), mes({ y: 0 }), mes({ y: 100 }), mes({ y: 50 })], meta: 6, categorias });
  assert.deepEqual([seis.detalle[0].pctPromedio, seis.pagable], [50, 13000]);
  // Dinámico: en curso cuenta el promedio de los meses ya cerrados. 5 medicamentos en C1 al 100 % el primer mes
  // = RD$ 200,000 si se pagara ese día; luego sube o baja con el promedio.
  const cinco = (pct) => ({ logrado: true, meds: ['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => ({ medicamentoId: id, categoria: 'C1', pct, monto: pct > 0 ? 1 : 0, mesesMinimos: 1 })) });
  const mes1 = liquidarCicloAnual({ periodos: [cinco(100)], meta: 12, categorias });
  assert.deepEqual([mes1.completo, mes1.detalle[0].pctPromedio, mes1.detalle[0].mesesContados, mes1.generado], [false, 100, 1, 200000]);
  const mes2 = liquidarCicloAnual({ periodos: [cinco(100), cinco(50)], meta: 12, categorias });
  assert.deepEqual([mes2.detalle[0].pctPromedio, mes2.generado], [75, 150000], 'baja: (100 + 50) ÷ 2 = 75 %');
  const mes3 = liquidarCicloAnual({ periodos: [cinco(100), cinco(50), cinco(100)], meta: 12, categorias });
  assert.equal(mes3.generado, 166666.65, 'sube: (100 + 50 + 100) ÷ 3 = 83.33 % → 33,333.33 por medicamento');
});
