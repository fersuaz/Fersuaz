import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { libroXlsx } from '../src/xlsx.js';
import { bancoDe, tipoDe, revisarFilas } from '../src/banco-importar.js';

test('banco y tipo desde el texto del Excel', () => {
  assert.equal(bancoDe('Banco Popular Dominicano'), 'popular');
  assert.equal(bancoDe('Asociación Popular de Ahorros y Préstamos'), 'apap');
  assert.equal(bancoDe('BANRESERVAS'), 'banreservas'); assert.equal(bancoDe('Banco de Reservas'), 'banreservas');
  assert.equal(bancoDe('BHD León'), 'bhd'); assert.equal(bancoDe('Banco Inventado'), null);
  assert.equal(tipoDe('Cuenta de Ahorros'), 'ahorro'); assert.equal(tipoDe('CORRIENTE'), 'corriente'); assert.equal(tipoDe(''), null);
});

test('revisar: nueva, igual, cambia, error, sin persona y repetida', () => {
  const usuarios = [{ id: 'u1', role: 'dependiente', fullName: 'Luisa Ejemplo Cruz', email: 'luisa@ejemplo.do' }, { id: 'u2', role: 'dependiente', fullName: 'Marta Ejemplo', email: 'marta@ejemplo.do' }, { id: 'u3', role: 'dependiente', fullName: 'Rosa Ejemplo' }];
  const cuentas = [{ usuarioId: 'u2', banco: 'bhd', numero: '111111' }, { usuarioId: 'u3', banco: 'popular', numero: '222222' }];
  const f = (n, o) => ({ _fila: n, ...o });
  const filas = revisarFilas([
    f(2, { correo: 'LUISA@ejemplo.do', banco: 'Banreservas', tipo: 'Ahorro', 'numero de cuenta': '123-456-789' }),
    f(3, { nombre: 'Ejemplo Marta', banco: 'BHD', tipo: 'Ahorro', 'numero de cuenta': '111111' }),
    f(4, { nombre: 'Rosa Ejemplo', banco: 'Banreservas', tipo: 'Corriente', 'numero de cuenta': '333333' }),
    f(5, { nombre: 'Nadie Ejemplo', banco: 'BHD', tipo: 'Ahorro', 'numero de cuenta': '444444' }),
    f(6, { correo: 'luisa@ejemplo.do', banco: 'Scotiabank', tipo: '', 'numero de cuenta': '12' }),
    f(7, {}),
  ], { para: 'dependientes', usuarios, cuentas });
  assert.deepEqual(filas.map((x) => [x.fila, x.estado]), [[2, 'nueva'], [3, 'igual'], [4, 'cambia'], [5, 'sin_persona'], [6, 'error']]);
  assert.equal(filas[0].numero, '123456789');
  assert.equal(filas[4].errores.length, 4, 'banco no permitido, sin tipo, número corto y persona repetida');
});

test('API: revisar no guarda; aplicar guarda nuevas y reemplaza solo las marcadas; permisos', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const server = createServer(createApp({ store, data, files, sessionSecret: 'x'.repeat(40) })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); const ct = r.headers.get('content-type') ?? ''; return { status: r.status, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  try {
    const mk = async (k, role) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const fin = await mk('fin', 'finanzas'); const sup = await mk('sup', 'supervisor');
    const ana = await data.insert('medicos', { nombre: 'Ana Ejemplo Pérez', estado: 'validado', matricula: '123-45' });
    const luis = await data.insert('medicos', { nombre: 'Luis Ejemplo Gómez', estado: 'validado' });
    await data.insert('cuentasBanco', { medicoId: luis.id, banco: 'bhd', tipo: 'ahorro', numero: '555555', titular: 'Luis Ejemplo' });
    const cols = ['Matrícula', 'Nombre', 'Banco', 'Tipo de cuenta', 'Número de cuenta', 'Titular', 'Cédula del titular', 'Correo'].map((t) => ({ titulo: t }));
    const xlsx = libroXlsx([{ nombre: 'C', columnas: cols, filas: [['0000000123-45', 'Ana', 'Banco Popular', 'Ahorro', '123456789', 'Ana Ejemplo Pérez', '00100000001', 'ana@ejemplo.do'], ['', 'Luis Ejemplo Gómez', 'Banreservas', 'Corriente', '999999', '', '', '']] }]).toString('base64');
    assert.equal((await call('POST', '/api/banco/importar/revisar', { archivo: xlsx, nombre: 'c.xlsx', para: 'medicos' }, sup.t)).status, 403);
    const r = await call('POST', '/api/banco/importar/revisar', { archivo: xlsx, nombre: 'c.xlsx', para: 'medicos' }, fin.t);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.filas.map((x) => [x.persona?.id, x.estado, x.como]), [[ana.id, 'nueva', 'matricula'], [luis.id, 'cambia', 'nombre']]);
    assert.equal((await data.list('cuentasBanco')).length, 1, 'revisar no guarda nada');
    const a = await call('POST', '/api/banco/importar/aplicar', { archivo: xlsx, nombre: 'c.xlsx', para: 'medicos' }, fin.t);
    assert.deepEqual([a.body.guardadas, a.body.reemplazadas, a.body.omitidas], [1, 0, 1], 'sin marcar, la cuenta de Luis no se toca');
    assert.equal((await data.list('cuentasBanco', { medicoId: luis.id }))[0].numero, '555555');
    const ca = (await data.list('cuentasBanco', { medicoId: ana.id }))[0];
    assert.deepEqual([ca.banco, ca.numero, ca.identificacion, ca.correo], ['popular', '123456789', '00100000001', 'ana@ejemplo.do']);
    const b = await call('POST', '/api/banco/importar/aplicar', { archivo: xlsx, nombre: 'c.xlsx', para: 'medicos', reemplazar: [3] }, fin.t);
    assert.equal(b.body.reemplazadas, 1);
    assert.equal((await data.list('cuentasBanco', { medicoId: luis.id }))[0].numero, '999999');
    const audit = store.audit;
    assert.ok(audit.some((x) => x.action === 'cuenta_banco_medico_actualizada'), 'queda en la auditoría');
    assert.ok(!JSON.stringify(audit).includes('999999'), 'la auditoría no guarda el número completo');
    const p = await call('GET', '/api/banco/importar/plantilla?para=medicos', null, fin.t);
    assert.equal(p.status, 200); assert.equal(p.body.readUInt32LE(0), 0x04034b50);
  } finally { server.close(); }
});
