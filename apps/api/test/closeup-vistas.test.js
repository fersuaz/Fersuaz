import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { nombreMercado, montoReferencia, detalleInstitucion, indiceLugares } from '../src/closeup-vistas.js';
import { archivo } from './ayuda/closeup-archivo.js';

test('nombre de mercado legible', () => {
  assert.equal(nombreMercado('M LISIN PRENATAL A11B1'), 'Lisin prenatal A11B1');
  assert.equal(nombreMercado('M KETOFLAX CLIN G01B OV'), 'Ketoflax clin G01B ov');
  assert.equal(nombreMercado('M LANSOPRAZOL'), 'Lansoprazol');
});

test('monto de referencia: categoría n = C n, % = %MS; sin categoría configurada no hay monto', () => {
  const cats = [{ id: 'C1', monto: 40000 }, { id: 'C2', monto: 30000, pctMinimo: 10 }];
  const r = montoReferencia({ 'M UNO': [1, 50], 'M DOS': [2, 5], 'M TRES': [3, 80] }, cats);
  assert.deepEqual(r.meds.map((m) => [m.nombre, m.monto]), [['Uno', 20000], ['Dos', 0], ['Tres', null]]);
  assert.equal(r.total, 20000);
});

test('institución: médicos del mismo domicilio y responsable cuando uno solo receta el medicamento', () => {
  const inst = { id: '70007', tipo: 'institucion', nombre: 'CL EJEMPLO', mercados: { 'M UNO': [1, 0.6], 'M DOS': [2, 0.3] }, lugares: [{ k: 'av 1|stgo', l: 'SANTIAGO' }] };
  const regs = [inst,
    { id: 'a', tipo: 'medico', nombre: 'ANA EJEMPLO', medicoId: 'ma', lugares: [{ k: 'av 1|stgo', m: { 'M UNO': [1, 0.4], 'M DOS': [3, 0.1] } }] },
    { id: 'b', tipo: 'medico', nombre: 'LUIS EJEMPLO', lugares: [{ k: 'av 1|stgo', m: { 'M DOS': [2, 0.2] } }] },
    { id: 'c', tipo: 'medico', nombre: 'OTRO LUGAR', lugares: [{ k: 'calle 9|sd', m: { 'M UNO': [1, 1] } }] }];
  const d = detalleInstitucion(inst, indiceLugares(regs), { tipoDe: (id) => (id ? 'Aporte anual' : 'Médico prescriptor') });
  assert.deepEqual(d.medicos.map((m) => [m.nombre, m.nuestro, m.tipo, m.responsableDe]), [['ANA EJEMPLO', true, 'Aporte anual', ['Uno']], ['LUIS EJEMPLO', false, 'Médico prescriptor', []]]);
  assert.equal(d.nuestros, 1);
  assert.deepEqual(d.meds.map((m) => m.nombre), ['Uno', 'Dos']);
});

test('API: instituciones y prescriptores tras aplicar; el monto bloqueado solo lo ve la gestión', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role) => { await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token; };
    const adm = await mk('adm', 'administrador'); const sup = await mk('sup', 'supervisor'); const rep = await mk('rep', 'representante');
    await data.insert('aporteConfigs', { tipo: 'anual', version: 1, config: { categorias: [{ id: 'C1', monto: 40000 }, { id: 'C2', monto: 30000 }, { id: 'C3', monto: 20000 }] } });
    const ana = await data.insert('medicos', { nombre: 'Ana Ejemplo Pérez', estado: 'validado' });
    const luis = await data.insert('medicos', { nombre: 'Luis Ejemplo Gómez', estado: 'validado' });
    await data.insert('aporteParticipaciones', { medicoId: luis.id, tipo: 'mensual', medicamentos: [] });
    // Nombres comerciales de FERSUAZ en el catálogo: los mercados "M UNO" y "M DOS" son nuestros.
    await data.insert('medicamentos', { nombre: 'Uno Ejemplo 500 mg', activo: true }); await data.insert('medicamentos', { nombre: 'Dos Ejemplo', activo: true });

    assert.equal((await call('GET', '/api/instituciones', null, adm)).body.sinDatos, true, 'sin archivo aplicado: vacío');
    const v = await call('POST', '/api/closeup/cargas', { archivo: archivo().toString('base64') }, adm);
    await call('POST', `/api/closeup/cargas/${v.body.carga.id}/aplicar`, {}, adm);

    assert.equal((await call('GET', '/api/instituciones', null, rep)).status, 403);
    const li = await call('GET', '/api/instituciones', null, sup);
    assert.deepEqual(li.body.items.map((x) => [x.nombre, x.medicamentos, x.medicos, x.nuestros]), [['CL EJEMPLO COROMINAS', 1, 1, 1]]);
    const di = await call('GET', '/api/instituciones/70007', null, sup);
    assert.deepEqual(di.body.item.medicos.map((m) => [m.nombre, m.nuestro, m.responsableDe]), [['EJEMPLO PEREZ ANA', true, ['Uno']]]);

    const lp = await call('GET', '/api/prescriptores', null, adm);
    const nombres = lp.body.items.map((x) => x.nombre);
    assert.ok(nombres.includes('EJEMPLO PEREZ ANA'), 'Ana receta y no tiene aporte');
    assert.ok(!nombres.includes('GOMEZ EJEMPLO LUIS'), 'Luis tiene aporte mensual: no es prescriptor');
    assert.ok(!nombres.includes('SIN RECETAS EJEMPLO'), 'sin categoría no es prescriptor');
    const anaL = lp.body.items.find((x) => x.nombre === 'EJEMPLO PEREZ ANA');
    assert.equal(anaL.conFicha, true); assert.equal(anaL.mejorCat, 1);
    assert.equal(anaL.montoReferencia, 200, 'Uno: C1 40,000 × 0.5 % = 200 (Dos es categoría 4, sin monto configurado)');

    const pa = await call('GET', `/api/prescriptores/${encodeURIComponent(anaL.id)}`, null, adm);
    assert.equal(pa.body.item.bloqueado, true); assert.equal(pa.body.item.prescriptor, true); assert.equal(pa.body.item.totalReferencia, 200);
    assert.equal(pa.body.item.medico.id, ana.id);
    assert.equal(pa.body.item.lugares.find((l) => l.institucion)?.institucion.nombre, 'CL EJEMPLO COROMINAS');

    const ps = await call('GET', `/api/prescriptores/${encodeURIComponent(anaL.id)}`, null, sup);
    assert.equal(ps.body.conMontos, false); assert.equal(ps.body.item.totalReferencia, undefined, 'el supervisor no ve montos');
    assert.ok(ps.body.item.meds.every((m) => m.monto === undefined));
    assert.ok(!('montoReferencia' in (await call('GET', '/api/prescriptores', null, sup)).body.items[0]));

    const sinMat = lp.body.items.find((x) => x.nombre === 'MARIA EJEMPLO CRUZ');
    assert.equal((await call('GET', `/api/prescriptores/${encodeURIComponent(sinMat.id)}`, null, adm)).status, 200, 'médico sin matrícula se abre por su clave');

    // Mercado → medicamento: cambia el nombre que se muestra.
    const med = await data.insert('medicamentos', { nombre: 'Pincel Ejemplo', activo: true });
    assert.equal((await call('POST', '/api/closeup/mercados', { mercado: 'M UNO', medicamentoId: med.id }, sup)).status, 403);
    await call('POST', '/api/closeup/mercados', { mercado: 'M UNO', medicamentoId: med.id }, adm);
    const di2 = await call('GET', '/api/instituciones/70007', null, adm);
    assert.equal(di2.body.item.meds[0].nombre, 'Pincel Ejemplo');
    const mm = await call('GET', '/api/closeup/mercados', null, adm);
    assert.deepEqual(mm.body.items.map((x) => [x.mercado, Boolean(x.medicamentoId)]), [['M DOS', false], ['M UNO', true]]);
  } finally { server.close(); }
});

test('Close-Up: solo cuentan los mercados con nombre comercial de FERSUAZ; la gestión puede cambiarlo', async () => {
  const { esMercadoFersuaz, soloFersuaz, marcaDe } = await import('../src/closeup-vistas.js');
  const marcas = new Set(['Ketoflax 400 mg', 'Acetafer 500', 'Zitrosay 500 mg'].map(marcaDe));
  assert.equal(esMercadoFersuaz('M KETOFLAX G01A1', null, marcas), true);
  assert.equal(esMercadoFersuaz('M ACETAFER COMPRIMIDOS', null, marcas), true);
  assert.equal(esMercadoFersuaz('M AZITROMICINA', null, marcas), false, 'molécula: no aplica');
  assert.equal(esMercadoFersuaz('M AZITROMICINA', { aplica: true }, marcas), true, 'la gestión lo marcó');
  assert.equal(esMercadoFersuaz('M KETOFLAX G01A1', { aplica: false }, marcas), false);
  assert.equal(esMercadoFersuaz('M TIODEX R05D1', { medicamentoId: 'x', aplica: null }, marcas), true, 'ligado al catálogo');
  const regs = soloFersuaz([
    { tipo: 'medico', prescribe: true, mercados: { 'M KETOFLAX G01A1': [1, 0.2], 'M AZITROMICINA': [1, 0.3] }, lugares: [{ k: 'a', m: { 'M AZITROMICINA': [1, 0.3], 'M KETOFLAX G01A1': [1, 0.2] } }] },
    { tipo: 'medico', prescribe: true, mercados: { 'M AZITROMICINA': [2, 0.5] }, lugares: [] },
  ], (m) => esMercadoFersuaz(m, null, marcas));
  assert.deepEqual(Object.keys(regs[0].mercados), ['M KETOFLAX G01A1']); assert.deepEqual(Object.keys(regs[0].lugares[0].m), ['M KETOFLAX G01A1']);
  assert.equal(regs[1].prescribe, false, 'solo molécula: deja de ser prescriptor');
});
