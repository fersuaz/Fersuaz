import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { libroXlsx } from '../src/xlsx.js';
import { leerArchivoCloseUp, emparejar, matriculaCloseUp } from '../src/closeup-carga.js';

// Archivo con la forma del reporte de Close-Up, partido en dos hojas (cada una repite el encabezado). Datos de Ejemplo.
const CAB = [
  ['Edicion: 11/2026'], ['Linea: Todas'], ['Mercados: M UNO - M DOS'], ['Periodos: TAM 11/26 - TAM10/26 - '], ['Geografia: R.DOMINICANA'], ['Especialidades: TOTAL'], ['Sin filtros avanzados'],
  ['Medico', '', '', '', '', 'Mercado', 'TAM 11/26', '', 'TAM10/26', '', 'Medico Unico ', 'Domicilio'],
  ['Nombre ', 'Matricula ', 'Esp1 ', 'Esp2 ', 'Representantes ', '', 'Categ', '%MS', 'Categ', '%MS', '', 'Domicilio', 'Cod.Postal', 'Localidad ', 'Region'],
];
const f = (nombre, mat, esp, merc, cat, pct, unico, dom, loc) => [nombre, mat, esp, '', '', merc, cat, pct, cat, pct, unico, dom, '', loc, 'NORTE'];
function archivo() {
  const h1 = [...CAB,
    f('CL EJEMPLO COROMINAS', 70007, 'INS', 'M UNO', 1, 0.62, 1001, 'AV EJEMPLO 1', 'SANTIAGO'),
    f('CL EJEMPLO COROMINAS', 70007, 'INS', 'M DOS', '-', '-', 1001, 'AV EJEMPLO 1', 'SANTIAGO'),
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M UNO', 2, 0.30, 2001, 'AV EJEMPLO 1', 'SANTIAGO'),
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M DOS', 4, 0.05, 2001, 'AV EJEMPLO 1', 'SANTIAGO')];
  const h2 = [...CAB,
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M UNO', 1, 0.20, 2002, 'CALLE EJEMPLO 9', 'SANTIAGO'),
    f('EJEMPLO PEREZ ANA', '0000000502-21', 'M.G', 'M DOS', '-', '-', 2002, 'CALLE EJEMPLO 9', 'SANTIAGO'),
    f('GOMEZ EJEMPLO LUIS', '0000000099-20', 'PED', 'M UNO', 3, 0.01, 3001, 'CALLE EJEMPLO 2', 'SANTO DOMINGO'),
    f('SIN RECETAS EJEMPLO', '0000000777-11', 'PED', 'M UNO', '-', '-', 4001, '', 'SANTO DOMINGO'),
    f('ROSA EJEMPLO MARTE', '0000000123-45', 'PED', 'M UNO', 5, 0.002, 5001, '', 'SANTO DOMINGO'),
    f('MARIA EJEMPLO CRUZ', '0', 'ODO', 'M UNO', 2, 0.04, 6001, 'CALLE EJEMPLO 3', 'SANTO DOMINGO'),
    f('MARIA EJEMPLO CRUZ', '0', 'ODO', 'M UNO', 3, 0.01, 6002, 'CALLE EJEMPLO 4', 'SANTO DOMINGO')];
  const hoja = (n, filas) => ({ nombre: n, columnas: [{ titulo: 'Medicos Prescriptores por Mercado - Analisis por Productos' }], filas });
  return libroXlsx([hoja('Hoja 1', h1), hoja('Hoja 2', h2)]);
}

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

    // Otra carga del mismo mes reemplaza a la anterior al aplicarse.
    const v2 = await call('POST', '/api/closeup/cargas', { archivo: archivoB64 }, adm);
    assert.equal(v2.body.carga.resumen.porMatricula, 2, 'ahora Ana y Rosa salen por matrícula');
    await call('POST', `/api/closeup/cargas/${v2.body.carga.id}/aplicar`, {}, adm);
    assert.equal((await data.get('closeupCargas', id)).estado, 'reemplazada');
    const h = await call('GET', '/api/closeup/cargas', null, adm);
    assert.deepEqual(h.body.items.map((x) => x.estado).sort(), ['aplicada', 'reemplazada']);
  } finally { server.close(); }
});
