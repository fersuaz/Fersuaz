import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { interpretarArticulos, rangoFechas, territorioDePueblo, medicamentoDeArticulo } from '../src/desempeno-articulos.js';
import { TERRITORIOS_BASE } from '../src/desempeno-territorios.js';

// Filas como las lee el .xls: encabezado de pueblos (repetido) y el nombre del artículo metido entre los números.
const ENC = ['', '', '', '', 'BONAO', 'LA VEGA', '', '', 'SANTIAGO', 'OFICINA', 'Total'];
const FILAS = [
  { num: 1, celdas: ['LABORATORIOS FERSUAZ (Ejemplo)'] },
  { num: 3, celdas: ['Ventas por Articulo Por Pueblo'] },
  { num: 4, celdas: ['Fecha: 11/1/2026 - 11/30/2026'] },
  { num: 13, celdas: ENC },
  { num: 15, celdas: ['Articulo'] },
  { num: 16, celdas: ['CIPROSAY 500 MG  C/30 CAPS.', '', '', '', 10, 3, 'CIPROSAY 500 MG  C/30 CAPS.', '', 1, 0, 14] },
  { num: 17, celdas: ['KETOFLAX CLIN OVULO C/7 UNDS.', '', '', '', 7, -1, 'KETOFLAX CLIN OVULO C/7 UNDS.', '', 18, 0, 24] },
  { num: 18, celdas: ENC },
  { num: 19, celdas: ['KETOFLAX C/5 OVULOS', '', '', '', 1, 0.5, 'KETOFLAX C/5 OVULOS', '', 7, 2, 10.5] },
];

test('lee la matriz de artículos por pueblo y comprueba el Total', () => {
  const r = interpretarArticulos(FILAS);
  assert.equal(r.titulo, true);
  assert.deepEqual(r.pueblos, ['BONAO', 'LA VEGA', 'SANTIAGO', 'OFICINA']);
  assert.deepEqual(r.rango, { desde: '2026-11-01', hasta: '2026-11-30', periodo: '2026-11' });
  assert.equal(r.lineas.length, 3);
  assert.ok(r.lineas.every((l) => l.cuadra));
  assert.deepEqual(r.lineas[1].valores, [{ pueblo: 'BONAO', unidades: 7 }, { pueblo: 'LA VEGA', unidades: -1 }, { pueblo: 'SANTIAGO', unidades: 18 }]);
  const mal = interpretarArticulos([...FILAS.slice(0, 5), { num: 20, celdas: ['X (Ejemplo)', 1, 2, 3, 4, 99] }]);
  assert.equal(mal.lineas[0].cuadra, false);
  const corta = interpretarArticulos([...FILAS.slice(0, 5), { num: 20, celdas: ['X (Ejemplo)', 1, 2] }]);
  assert.equal(corta.malas.length, 1);
  assert.equal(rangoFechas('Fecha: 30/11/2026 - 30/11/2026').periodo, '2026-11', 'también día/mes cuando el día pasa de 12');
});

test('cada pueblo a su territorio; los que no se ubican quedan para asignar', () => {
  const ts = TERRITORIOS_BASE.map((t) => ({ ...t, id: t.codigo, estado: 'activo' }));
  const de = (p, a) => territorioDePueblo(p, ts, a).territorioId;
  assert.equal(de('BONAO'), 'T5'); assert.equal(de('MAIMON'), 'T11'); assert.equal(de('LA VEGA'), 'T3', 'la ciudad cabecera');
  assert.equal(de('SANTIAGO'), 'T4'); assert.equal(de('SANTO DOMINGO'), 'T18'); assert.equal(de('SAN CRISTOBAL'), 'T16');
  assert.equal(de('NAVARRETE'), 'T8', 'Navarrete es Bisonó'); assert.equal(de('SAN JOSE DE LA MATAS'), 'T10'); assert.equal(de('CASTAÑUELA'), 'T13');
  assert.equal(de('VILLA RIVAS'), 'T6'); assert.equal(de('MONTELLANO'), 'T2'); assert.equal(de('Barahona'), 'T16');
  assert.equal(de('OFICINA'), null); assert.equal(de('TAMBORIL'), null);
  assert.equal(de('TAMBORIL', new Map([['TAMBORIL', 'T4']])), 'T4', 'lo que asigna la gerencia');
  // Ubicado por la gerencia en una provincia y un municipio: el territorio sale de ese municipio.
  assert.equal(de('RANCHITO', new Map([['RANCHITO', { provincia: 'La Vega', municipio: 'Concepción de La Vega', territorioId: null }]])), 'T3');
  const lic = territorioDePueblo('LICEY AL MEDIO', ts, new Map([['LICEY AL MEDIO', { provincia: 'Santiago', municipio: 'Licey al Medio', territorioId: 'T4' }]]));
  assert.deepEqual([lic.territorioId, lic.provincia, lic.municipio], ['T4', 'Santiago', 'Licey al Medio']);
});

test('cada artículo a su medicamento del catálogo (el nombre más largo que coincide)', () => {
  const cat = [{ id: 'k', nombre: 'Ketoflax' }, { id: 'kc', nombre: 'Ketoflax Clin' }, { id: 'c', nombre: 'Ciprosay' }];
  assert.equal(medicamentoDeArticulo('KETOFLAX CLIN OVULO C/7 UNDS.', cat), 'kc');
  assert.equal(medicamentoDeArticulo('KETOFLAX C/5 OVULOS', cat), 'k');
  assert.equal(medicamentoDeArticulo('CIPROSAY 500 MG  C/30 CAPS.', cat), 'c');
  assert.equal(medicamentoDeArticulo('ALCOHOL ISOPROPILICO 70% GALON', cat), null);
  assert.equal(medicamentoDeArticulo('ALCOHOL ISOPROPILICO 70% GALON', cat, new Map([['ALCOHOL ISOPROPILICO 70 GALON', 'c']])), 'c');
});

test('API: cargar, asignar, publicar; el avance por medicamento llega a la meta del visitador', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-10T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, tk) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(tk && { authorization: `Bearer ${tk}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const pass = await hashPassword('clave123456');
    const mk = async (k, role, position) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: pass, role, position });
      return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const ger = await mk('ger', 'gerencia'); const vis = await mk('vis', 'representante', 'Visitador');
    const cipro = await data.insert('medicamentos', { nombre: 'Ciprosay', precio: 2377, activo: true });
    const t5 = await data.insert('territorios', { codigo: 'T5', nombre: 'Bonao', lugares: [{ provincia: 'Monseñor Nouel', municipios: ['Bonao'] }], estado: 'activo' });
    await data.insert('territorioEquipo', { territorioId: t5.id, representanteId: vis.u.id, activo: true, desde: '2026-01-01' });
    const b64 = readFileSync(new URL('./fixtures/articulos-ejemplo.xlsx', import.meta.url)).toString('base64');
    const c = await call('POST', '/api/desempeno/articulos', { archivo: { nombre: 'Ventas por Articulo Noviembre.xlsx', base64: b64 } }, ger.t);
    assert.equal(c.status, 201, JSON.stringify(c.body));
    const r = c.body.item;
    assert.equal(r.periodo, '2026-11'); assert.deepEqual(r.resumen.validaciones.errores, []);
    assert.ok(r.pueblos.find((p) => p.pueblo === 'OFICINA' && !p.territorioId));
    assert.equal(r.articulos.find((a) => a.articulo.startsWith('CIPROSAY')).medicamentoId, cipro.id);
    assert.equal((await call('POST', '/api/desempeno/articulos', { archivo: { nombre: 'x.xls', base64: b64 } }, vis.t)).status, 403);
    assert.equal((await call('POST', '/api/desempeno/articulos/pueblo', { pueblo: 'OFICINA', territorioId: null }, ger.t)).status, 200);
    assert.equal((await call('POST', '/api/desempeno/articulos/pueblo', { pueblo: 'SANTIAGO', provincia: 'Santiago', municipio: 'Inventado' }, ger.t)).status, 422);
    const ub = await call('POST', '/api/desempeno/articulos/pueblo', { pueblo: 'LA VEGA', provincia: 'Monseñor Nouel', municipio: 'Bonao' }, ger.t);
    assert.equal(ub.body.item.territorioId, t5.id, 'el territorio sale del municipio elegido');
    const r2 = (await call('GET', `/api/desempeno/articulos/${r.id}`, null, ger.t)).body.item;
    assert.equal(r2.pueblos.find((p) => p.pueblo === 'OFICINA').sinTerritorio, true, 'Oficina queda sin territorio a propósito');
    assert.equal(r2.sinUbicar, 1, 'Santiago no tiene territorio en esta prueba (La Vega se ubicó en Bonao)');
    assert.equal((await call('POST', `/api/desempeno/articulos/${r.id}/publicar`, null, ger.t)).status, 200);
    // La meta del visitador (Ciprosay al 100 %) muestra las unidades vendidas en Bonao.
    await call('POST', '/api/metas-etapas/reglas', { porMedico: [40000, 80000, 120000], factorEquilibrio: 36, nomina: 10, medicamentos: [{ medicamentoId: cipro.id, pct: 100 }] }, ger.t);
    await call('POST', `/api/metas-etapas/representante/${vis.u.id}`, { medicosAporte: 2, paqueteSalarial: 40000, etapa: 1 }, ger.t);
    const v = (await call('GET', '/api/metas-etapas/vista?periodo=2026-11', null, vis.t)).body;
    assert.equal(v.unidadesPublicado, true);
    assert.deepEqual(v.medicamentos.map((m) => [m.nombre, m.unidades, m.vendidas]), [['Ciprosay', 17, 13]], 'meta 40,000 sin médicos activos (17 unidades); Bonao 10 + La Vega 3, ubicada en Bonao en esta prueba');
  } finally { server.close(); }
});
