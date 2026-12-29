// Close Up automático desde el archivo (29/12/2026). Datos de ejemplo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarReportes, createCloseUpAuto } from '../src/closeup-auto.js';
import { MemoryData } from '../src/data.js';

const cats = ['C1', 'C2', 'C3'].map((id) => ({ id }));
const meds = [{ id: 'm1', nombre: 'Tio-Dex Ejemplo', activo: true }, { id: 'm2', nombre: 'Crema Ejemplo', activo: true }];
const medicos = [{ id: 'a', matricula: '111' }, { id: 'b', matricula: '222' }, { id: 'c' }, { id: 'z', matricula: '999' }];
const parts = [{ medicoId: 'a', tipo: 'anual' }, { medicoId: 'b', tipo: 'mensual' }, { medicoId: 'c', tipo: 'anual' }];

test('armarReportes: por ficha o matrícula, solo FERSUAZ ligados, no toca los enviados', () => {
  const registros = [
    { tipo: 'medico', medicoId: 'a', mercados: { 'TIO-DEX': [1, 40], 'IBUPROFENO GENERICO': [2, 10] } },
    { tipo: 'medico', matricula: '222', mercados: { 'TIO-DEX': [2, 12.345], 'POMADA X': [3, 5] } },
    { tipo: 'medico', matricula: '999', mercados: { 'TIO-DEX': [1, 50] } }, // no está en el programa
  ];
  const mercados = [{ mercado: 'TIO-DEX', medicamentoId: 'm1', aplica: true }, { mercado: 'IBUPROFENO GENERICO', aplica: false }, { mercado: 'POMADA X', aplica: true }];
  const r = armarReportes({ registros, mercados, meds, medicos, parts, existentes: [], cats });
  const a = r.escribir.find((x) => x.medicoId === 'a'); const b = r.escribir.find((x) => x.medicoId === 'b');
  assert.deepEqual(a.items, [{ categoria: 'C1', medicamentoId: 'm1', medicamento: 'Tio-Dex Ejemplo', pct: 40 }], 'el genérico no entra');
  assert.equal(b.items[0].pct, 12.35, 'por matrícula');
  assert.deepEqual(r.mercadosSinLigar, ['POMADA X'], 'mercado FERSUAZ sin medicamento ligado');
  assert.equal(r.sinDatos, 1, 'c no aparece en el archivo');
  assert.ok(!r.escribir.some((x) => x.medicoId === 'z'), 'fuera del programa no');
  const r2 = armarReportes({ registros, mercados, meds, medicos, parts, existentes: [{ medicoId: 'a', enviadoAt: '2026-12-20' }], cats });
  assert.equal(r2.yaEnviados, 1); assert.ok(!r2.escribir.some((x) => x.medicoId === 'a'));
});

test('llenar: guarda sin enviar el último mes, y avisa a la gestión', async () => {
  const data = new MemoryData(); const avisos = [];
  for (const m of meds) await data.insert('medicamentos', m);
  await data.insert('closeupMercados', { mercado: 'TIO-DEX', medicamentoId: 'm1', aplica: true });
  await data.insert('closeupReportes', { medicoId: 'b', mes: '2026-11', items: [], enviadoAt: '2026-11-21T10:00:00Z' });
  const auto = createCloseUpAuto({ data, notificarRoles: async (r, m) => avisos.push(m), configAnual: async () => ({ config: { categorias: cats } }),
    vigente: async () => ({ carga: { id: 'c1', mes: '2026-11' }, registros: [{ tipo: 'medico', medicoId: 'a', mercados: { 'TIO-DEX': [1, 30] } }, { tipo: 'medico', matricula: '222', mercados: { 'TIO-DEX': [1, 9] } }] }) });
  // medicos y participaciones en data
  for (const m of medicos) await data.insert('medicos', m);
  for (const p of parts) await data.insert('aporteParticipaciones', p);
  assert.rejects(() => auto.llenar({ status: 'activo', role: 'supervisor' }), /administración o la gerencia/);
  const r = await auto.llenar(null, { avisar: true });
  assert.equal(r.mes, '2026-11'); assert.equal(r.llenados, 1); assert.equal(r.yaEnviados, 1);
  const reps = await data.list('closeupReportes', { mes: '2026-11' });
  const ra = reps.find((x) => x.medicoId === 'a'); assert.equal(ra.items[0].pct, 30); assert.ok(!ra.enviadoAt, 'no se envía solo');
  assert.equal(reps.find((x) => x.medicoId === 'b').items.length, 0, 'el enviado no cambia');
  assert.match(avisos[0].titulo, /listo para revisar/);
  // Sin archivo: avisa que falta.
  const sin = createCloseUpAuto({ data, notificarRoles: async (r, m) => avisos.push(m), vigente: async () => null });
  assert.equal((await sin.llenar(null, { avisar: true })).sinArchivo, true); assert.match(avisos.at(-1).titulo, /Falta el archivo/);
});

test('armarReportes: la categoría del aporte del médico manda sobre la del archivo', () => {
  const r = armarReportes({ registros: [{ tipo: 'medico', medicoId: 'a', mercados: { 'TIO-DEX': [7, 20] } }], mercados: [{ mercado: 'TIO-DEX', medicamentoId: 'm1', aplica: true }],
    meds, medicos, parts: [{ medicoId: 'a', tipo: 'anual', medicamentos: [{ medicamentoId: 'm1', categoria: 'C2' }] }], cats });
  assert.equal(r.escribir[0].items[0].categoria, 'C2');
});
