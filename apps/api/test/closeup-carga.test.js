import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { libroXlsx } from '../src/xlsx.js';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { leerArchivoCloseUp, emparejar, matriculaCloseUp, juntarRegistros, mismaEspecialidad, mismoLugar, decidirUnion } from '../src/closeup-carga.js';

import { archivo } from './ayuda/closeup-archivo.js';

test('matrícula de Close-Up sin ceros adelante', () => {
  assert.equal(matriculaCloseUp('000060186'), '60186');
  assert.equal(matriculaCloseUp(60186), '60186');
  assert.equal(matriculaCloseUp('60186.0'), '60186');
  assert.equal(matriculaCloseUp('0000000502-21'), '502-21');
  assert.equal(matriculaCloseUp(''), null);
  assert.equal(matriculaCloseUp('0'), null, 'Close-Up pone 0 cuando no tiene la matrícula');
  assert.equal(matriculaCloseUp('000000308-07-'), '308-07');
});

test('lectura del reporte: varias hojas, agrupa por matrícula, mejor categoría y suma de % por lugar', () => {
  const r = leerArchivoCloseUp(archivo());
  assert.equal(r.mes, '2026-11'); assert.equal(r.geografia, 'R.DOMINICANA'); assert.equal(r.periodo, 'TAM 11/26');
  assert.equal(r.filas, 11); assert.equal(r.sinMatricula, 2);
  assert.deepEqual(r.mercados, ['M DOS', 'M UNO']);
  const ana = r.registros.find((x) => x.matricula === '502-21');
  assert.equal(ana.tipo, 'medico'); assert.equal(ana.lugares.length, 2);
  assert.deepEqual(ana.mercados['M UNO'], [1, 0.5], 'categoría mejor (1) y % sumado (0.30 + 0.20)');
  assert.deepEqual(ana.mercados['M DOS'], [4, 0.05]);
  assert.equal(ana.lugares[0].k, ana.lugares[0].k && r.registros.find((x) => x.matricula === '70007').lugares[0].k, 'mismo domicilio que la clínica');
  const cl = r.registros.find((x) => x.matricula === '70007');
  assert.equal(cl.tipo, 'institucion'); assert.deepEqual(cl.mercados, { 'M UNO': [1, 0.62] });
  const maria = r.registros.find((x) => x.nombre === 'MARIA EJEMPLO CRUZ');
  assert.equal(maria.matricula, null); assert.equal(maria.lugares.length, 2, 'sin matrícula: se agrupa por nombre');
  assert.deepEqual(maria.mercados['M UNO'], [2, 0.05]);
  const sin = r.registros.find((x) => x.matricula === '777-11');
  assert.equal(sin.prescribe, false); assert.equal(sin.lugares[0].k, null, 'sin domicilio no se une a nada');
});

test('un archivo que no es el reporte se rechaza con un mensaje claro', () => {
  const otro = libroXlsx([{ nombre: 'X', columnas: [{ titulo: 'Nombre' }, { titulo: 'Precio' }], filas: [['A', 1]] }]);
  assert.throws(() => leerArchivoCloseUp(otro), /encabezado/);
  assert.throws(() => leerArchivoCloseUp(Buffer.from('hola')), /xlsx/);
});

test('emparejar: matrícula, nombre igual, parecido o con otra matrícula queda dudoso, sin unir dos a una ficha', () => {
  const regs = [
    { matricula: '502-21', nombre: 'EJEMPLO PEREZ ANA', tipo: 'medico' },
    { matricula: '99-20', nombre: 'GOMEZ EJEMPLO LUIS', tipo: 'medico' },
    { matricula: '123-45', nombre: 'ROSA EJEMPLO MARTE', tipo: 'medico' },
    { matricula: '555-55', nombre: 'TORRES EJEMPLO JUAN', tipo: 'medico' },
    { matricula: '556-55', nombre: 'TORRES EJEMPLO JUAN', tipo: 'medico' },
    { matricula: '1-1', nombre: 'NADIE EJEMPLO', tipo: 'medico' },
    { matricula: '70007', nombre: 'CL EJEMPLO', tipo: 'institucion' },
  ];
  const medicos = [
    { id: 'a', nombre: 'Dra. Ana Ejemplo Pérez', matricula: '502-21' },
    { id: 'g', nombre: 'Luis Ejemplo Gómez' },
    { id: 'r', nombre: 'Rosa Ejemplo Marte Díaz' },
    { id: 't', nombre: 'Juan Ejemplo Torres' },
    { id: 'x', nombre: 'Viejo Ejemplo', estado: 'inactivo', matricula: '1-1' },
  ];
  const e = emparejar(regs, medicos);
  assert.deepEqual(e.get('502-21'), { medicoId: 'a', como: 'matricula' });
  assert.deepEqual(e.get('99-20'), { medicoId: 'g', como: 'nombre' });
  assert.equal(e.get('123-45').como, 'dudoso'); assert.deepEqual(e.get('123-45').candidatos, ['r']);
  assert.equal(e.get('555-55').como, 'dudoso', 'dos matrículas a la misma ficha'); assert.equal(e.get('556-55').como, 'dudoso');
  assert.equal(e.get('1-1').como, 'no_encontrado', 'una ficha inactiva no cuenta');
  assert.equal(e.has('70007'), false, 'las instituciones no se emparejan con médicos');
});

test('carga por la API: vista previa, permisos, aplicar pone matrículas sin pisar las que existen', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token; };
    const adm = await mk('adm', 'administrador'); const sup = await mk('sup', 'supervisor');
    const ana = await data.insert('medicos', { nombre: 'Ana Ejemplo Pérez', estado: 'validado' });
    const luis = await data.insert('medicos', { nombre: 'Luis Ejemplo Gómez', estado: 'validado', matricula: '888-88' });
    const rosa = await data.insert('medicos', { nombre: 'Rosa Ejemplo Marte Díaz', estado: 'validado' });
    const maria = await data.insert('medicos', { nombre: 'María Ejemplo Cruz', estado: 'validado', matricula: '444-44' });
    const pedro = await data.insert('medicos', { nombre: 'Pedro Ejemplo Nadie', estado: 'validado' });
    for (const m of [ana, rosa, pedro]) await data.insert('aporteParticipaciones', { medicoId: m.id, tipo: 'anual', medicamentos: [] });
    const archivoB64 = archivo().toString('base64');

    assert.equal((await call('POST', '/api/closeup/cargas', { archivo: archivoB64 }, sup)).status, 403);
    const v = await call('POST', '/api/closeup/cargas', { archivo: archivoB64, nombre: 'todo.xlsx' }, adm);
    assert.equal(v.status, 200);
    const res = v.body.carga.resumen;
    assert.deepEqual([res.matriculas, res.medicos, res.instituciones, res.prescriben], [6, 5, 1, 4]);
    assert.deepEqual([res.porMatricula, res.porNombre, res.dudosos, res.noEncontrados], [0, 2, 2, 1]);
    assert.deepEqual(v.body.listas.porNombre.map((x) => x.medico.id), [ana.id, maria.id]);
    assert.deepEqual(v.body.listas.dudosos.map((x) => x.nombre), ['GOMEZ EJEMPLO LUIS', 'ROSA EJEMPLO MARTE']);
    assert.match(v.body.listas.dudosos[0].motivo, /otra matrícula/);
    const A = v.body.listas.aportes;
    assert.deepEqual([A.total, A.encontrados, A.porRevisar, A.sinEncontrar.map((x) => x.nombre)], [3, 1, 1, ['Pedro Ejemplo Nadie']], 'foco en médicos de aportes');
    assert.equal(v.body.listas.porNombre.find((x) => x.medico.id === ana.id).deAporte, true);
    assert.equal(v.body.listas.dudosos.find((x) => x.nombre === 'ROSA EJEMPLO MARTE').candidatos[0].aporte, 'Aporte anual');
    assert.equal((await data.get('medicos', ana.id)).matricula, undefined, 'la vista previa no cambia fichas');

    const id = v.body.carga.id;
    const a = await call('POST', `/api/closeup/cargas/${id}/aplicar`, { decisiones: { '123-45': rosa.id, '99-20': luis.id } }, adm);
    assert.equal(a.status, 200);
    assert.equal((await data.get('medicos', ana.id)).matricula, '502-21');
    assert.equal((await data.get('medicos', rosa.id)).matricula, '123-45', 'el dudoso elegido recibe su matrícula');
    assert.equal((await data.get('medicos', luis.id)).matricula, '888-88', 'una matrícula que ya existe no se pisa');
    assert.deepEqual(a.body.omitidas.map((x) => x.matricula), ['99-20']);
    assert.equal((await data.get('medicos', maria.id)).matricula, '444-44', 'sin matrícula en Close-Up: se une por nombre y no se toca');
    assert.equal(a.body.carga.estado, 'aplicada'); assert.equal(a.body.carga.resumen.matriculasNuevas, 2);
    assert.equal((await call('POST', `/api/closeup/cargas/${id}/aplicar`, {}, adm)).status, 409, 'no se aplica dos veces');
    const tras = (await call('GET', `/api/closeup/cargas/${id}`, null, adm)).body.listas.aportes;
    assert.deepEqual([tras.encontrados, tras.porRevisar, tras.sinEncontrar.length], [2, 0, 1], 'ya aplicada: Ana y Rosa quedaron unidas');

    // Otra carga del mismo mes reemplaza a la anterior al aplicarse.
    const v2 = await call('POST', '/api/closeup/cargas', { archivo: archivoB64 }, adm);
    assert.equal(v2.body.carga.resumen.porMatricula, 2, 'ahora Ana y Rosa salen por matrícula');
    await call('POST', `/api/closeup/cargas/${v2.body.carga.id}/aplicar`, {}, adm);
    assert.equal((await data.get('closeupCargas', id)).estado, 'reemplazada');
    const h = await call('GET', '/api/closeup/cargas', null, adm);
    assert.deepEqual(h.body.items.map((x) => x.estado).sort(), ['aplicada', 'reemplazada']);
    // Otra región del mismo mes se suma: no reemplaza.
    const v3 = await call('POST', '/api/closeup/cargas', { archivo: archivo('SANTIAGO').toString('base64') }, adm);
    await call('POST', `/api/closeup/cargas/${v3.body.carga.id}/aplicar`, {}, adm);
    assert.equal((await data.get('closeupCargas', v2.body.carga.id)).estado, 'aplicada', 'R.DOMINICANA sigue aplicada');
    assert.equal((await data.get('closeupCargas', v3.body.carga.id)).estado, 'aplicada');
  } finally { server.close(); }
});

test('juntar regiones del mismo mes: un registro por médico, lugares unidos y % recalculado', () => {
  const a = [{ id: 'x', tipo: 'medico', nombre: 'A', medicoId: 'm1', lugares: [{ u: '1', k: null, m: { 'M UNO': [2, 0.1] } }] }];
  const b = [{ id: 'x', tipo: 'medico', nombre: 'A', lugares: [{ u: '1', k: 'calle|sd', m: { 'M UNO': [2, 0.1] } }, { u: '2', k: 'av|stgo', m: { 'M UNO': [1, 0.3] } }] },
    { id: 'y', tipo: 'institucion', nombre: 'B', lugares: [] }];
  const j = juntarRegistros([a, b]);
  assert.equal(j.length, 2);
  const x = j.find((r) => r.id === 'x');
  assert.deepEqual(x.lugares.map((l) => [l.u, l.k]), [['1', 'calle|sd'], ['2', 'av|stgo']], 'gana el lugar con domicilio');
  assert.deepEqual(x.mercados['M UNO'], [1, 0.4]); assert.equal(x.medicoId, 'm1');
});

test('el .xls que exporta Close-Up se lee directo (varias hojas, texto con tildes, números y matrícula 0)', () => {
  const r = leerArchivoCloseUp(readFileSync(new URL('./ayuda/closeup-ejemplo.xls', import.meta.url)));
  assert.equal(r.mes, '2026-11'); assert.equal(r.geografia, 'SANTO DOMINGO'); assert.equal(r.filas, 5);
  assert.deepEqual(r.registros.map((x) => [x.nombre, x.matricula, x.tipo]), [['CL EJEMPLO CENTRO', '70007', 'institucion'], ['EJEMPLO PEREZ ANA', '502-21', 'medico'], ['MARTE EJEMPLO ROSA', '123-45', 'medico'], ['CRUZ ÑAÑEZ JOSÉ', null, 'medico']]);
  assert.deepEqual(r.registros[1].mercados, { 'M UNO': [2, 0.3] });
  assert.equal(r.registros[0].lugares[0].k, r.registros[1].lugares[0].k, 'mismo domicilio');
});

test('parecido seguro: misma especialidad y mismo lugar se une solo; si falta uno, queda por revisar', () => {
  assert.equal(mismaEspecialidad('PED', 'Pediatría'), true);
  assert.equal(mismaEspecialidad('G.O', 'Ginecólogo obstetra'), true);
  assert.equal(mismaEspecialidad('PED', 'Cardiología'), false);
  assert.equal(mismaEspecialidad('OTR', 'Otra'), false, 'código sin equivalencia: no se une solo');
  assert.equal(mismoLugar({ lugares: [{ l: 'SANTO DOMINGO' }] }, { provincia: 'Distrito Nacional' }), true);
  assert.equal(mismoLugar({ lugares: [{ l: 'CONCEPCION DE LA VEGA' }] }, { provincia: 'La Vega', municipio: 'Concepción de La Vega' }), true);
  assert.equal(mismoLugar({ lugares: [{ l: 'SANTIAGO' }] }, { provincia: 'La Vega' }), false);
  const regs = [
    { id: '123-45', matricula: '123-45', nombre: 'MARTE EJEMPLO ROSA', tipo: 'medico', esp1: 'PED', lugares: [{ l: 'SANTO DOMINGO' }] },
    { id: '124-45', matricula: '124-45', nombre: 'SOTO EJEMPLO LUZ', tipo: 'medico', esp1: 'PED', lugares: [{ l: 'SANTIAGO' }] },
  ];
  const medicos = [{ id: 'r', nombre: 'Rosa Ejemplo Marte Díaz', especialidad: 'Pediatría', provincia: 'Santo Domingo' }, { id: 'l', nombre: 'Luz Ejemplo Soto Pérez', especialidad: 'Pediatría', provincia: 'La Vega' }];
  const e = emparejar(regs, medicos);
  assert.deepEqual(e.get('123-45'), { medicoId: 'r', como: 'parecido' });
  assert.equal(e.get('124-45').como, 'dudoso', 'otra provincia: por revisar');
});

test('carga por la API con el .xls comprimido (como lo manda el navegador) y «No es él» en un parecido', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    await store.createUser({ fullName: 'adm Ejemplo', email: 'adm@x.do', status: 'activo', passwordHash: await hashPassword('clave123456'), role: 'administrador' });
    const adm = (await call('POST', '/api/auth/login', { email: 'adm@x.do', password: 'clave123456' })).body.token;
    const rosa = await data.insert('medicos', { nombre: 'Rosa Ejemplo Marte Díaz', estado: 'validado', especialidad: 'Pediatría', provincia: 'Distrito Nacional' });
    const xls = readFileSync(new URL('./ayuda/closeup-ejemplo.xls', import.meta.url));
    const v = await call('POST', '/api/closeup/cargas', { archivo: gzipSync(xls).toString('base64'), nombre: 'NO_CRUZADO.xls', comprimido: 'gzip' }, adm);
    assert.equal(v.status, 200);
    assert.equal(v.body.carga.resumen.parecidos, 1);
    const p = v.body.listas.porNombre.find((x) => x.parecido);
    assert.equal(p.medico.id, rosa.id);
    await call('POST', `/api/closeup/cargas/${v.body.carga.id}/aplicar`, { decisiones: { [p.id]: 'ninguno' } }, adm);
    assert.equal((await data.get('medicos', rosa.id)).matricula, undefined, '«No es él»: no se une');
    assert.equal((await call('POST', '/api/closeup/cargas', { archivo: Buffer.from('basura').toString('base64'), comprimido: 'gzip' }, adm)).status, 422);
  } finally { server.close(); }
});

test('regla de unión (27 dic.): especialidad y lugar distintos no se une ni se pregunta; uno distinto se revisa', () => {
  const r = (esp, loc) => ({ esp1: esp, lugares: [{ l: loc }] });
  const m = { especialidad: 'Pediatría', provincia: 'Santiago' };
  assert.deepEqual(decidirUnion(r('PED', 'SANTIAGO'), m, { exacto: true }), { decision: 'unir' });
  assert.deepEqual(decidirUnion(r('G.O', 'LA ROMANA'), m, { exacto: true }), { decision: 'distinto' }, 'todo distinto: no se une, sin preguntar');
  assert.equal(decidirUnion(r('G.O', 'SANTIAGO'), m, { exacto: true }).decision, 'revisar');
  assert.match(decidirUnion(r('G.O', 'SANTIAGO'), m, { exacto: true }).motivo, /otra especialidad, mismo lugar/);
  assert.deepEqual(decidirUnion(r('PED', 'SANTIAGO'), { nombre: 'x' }, { exacto: true }), { decision: 'unir' }, 'nombre igual y sin datos para comparar: se une');
  assert.equal(decidirUnion(r('PED', 'SANTIAGO'), { especialidad: 'Pediatría' }, { exacto: false }).decision, 'revisar', 'parecido necesita las dos cosas');
  const regs = [{ id: '9-9', matricula: '9-9', nombre: 'TORRES EJEMPLO JUAN', tipo: 'medico', esp1: 'G.O', lugares: [{ l: 'LA ROMANA' }] }];
  const e = emparejar(regs, [{ id: 't', nombre: 'Juan Ejemplo Torres', especialidad: 'Pediatría', provincia: 'Santiago' }]);
  assert.deepEqual(e.get('9-9'), { medicoId: null, como: 'distinto' });
});
