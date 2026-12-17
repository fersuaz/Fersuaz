import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryData, rangoMes, fechaDelMes, rangoMeses } from '../src/data.js';
import { crearMemoria } from '../src/memoria.js';

test('datos: filtro por rango de fechas (lo hace la base de datos) y meses válidos', async () => {
  const d = new MemoryData();
  for (const f of ['2026-11-30', '2026-12-01', '2026-12-15', '2026-12-31', '2027-01-01', null]) await d.insert('recetas', { fecha: f, items: [] });
  assert.deepEqual((await d.list('recetas', fechaDelMes('2026-12'))).map((r) => r.fecha), ['2026-12-01', '2026-12-15', '2026-12-31']);
  assert.deepEqual(rangoMes('2027-02'), { desde: '2027-02-01', hasta: '2027-02-28' }, 'último día real (no 31)');
  assert.deepEqual(rangoMes('2028-02').hasta, '2028-02-29', 'bisiesto');
  assert.deepEqual(fechaDelMes('2026-13'), {}, 'mes inválido: no filtra');
  assert.equal((await d.list('recetas', { fecha: rangoMeses('2026-11', '2027-01') })).length, 5, 'sin fecha no entra');
  assert.equal((await d.list('recetas', { fecha: { desde: '2026-12-15' } })).length, 3);
});

test('memoria de reportes: reutiliza hasta que alguien escribe o pasa el tiempo', async () => {
  const d = new MemoryData(); let t = 0; let calculos = 0;
  const recordar = crearMemoria({ data: d, ttl: 60_000, ahora: () => t });
  const rep = () => recordar('k', async () => { calculos++; return (await d.list('recetas')).length; });
  assert.equal(await rep(), 0); assert.equal(await rep(), 0); assert.equal(calculos, 1, 'segunda vez sale de memoria');
  await d.insert('recetas', { fecha: '2026-12-01', items: [] });
  assert.equal(await rep(), 1, 'una escritura la invalida'); assert.equal(calculos, 2);
  t = 61_000; await rep(); assert.equal(calculos, 3, 'vence a los 60 s');
});
