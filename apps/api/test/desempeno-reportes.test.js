import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { leerXls } from '../src/xls.js';
import { interpretarReporte, validarReporte, tipoArchivo, numero, fechaEnTexto, periodoDeNombre, fechaDelReporte } from '../src/desempeno-reportes.js';

/** Arma un .xls (BIFF8 dentro de un contenedor OLE) con las filas dadas: textos con SST, números con NUMBER. */
function crearXls(filas, relleno = 5000) {
  const reg = (tipo, datos) => { const h = Buffer.alloc(4); h.writeUInt16LE(tipo, 0); h.writeUInt16LE(datos.length, 2); return Buffer.concat([h, datos]); };
  const bof = (t) => { const b = Buffer.alloc(16); b.writeUInt16LE(0x0600, 0); b.writeUInt16LE(t, 2); return reg(0x0809, b); };
  const textos = [...new Set(filas.flat().filter((v) => typeof v === 'string' && v !== ''))];
  const sst = Buffer.concat([Buffer.from([0, 0, 0, 0]), (() => { const b = Buffer.alloc(4); b.writeUInt32LE(textos.length); return b; })(),
    ...textos.map((t) => { const s = Buffer.from(t, 'latin1'); const h = Buffer.alloc(3); h.writeUInt16LE(s.length, 0); h[2] = 0; return Buffer.concat([h, s]); })]);
  const hojaNombre = Buffer.from('Hoja1', 'latin1');
  const bs = (off) => { const b = Buffer.alloc(8); b.writeUInt32LE(off, 0); b.writeUInt16LE(0, 4); b[6] = hojaNombre.length; b[7] = 0; return reg(0x0085, Buffer.concat([b, hojaNombre])); };
  const globales = (off) => Buffer.concat([bof(5), reg(0x00fc, sst), bs(off), reg(0x000a, Buffer.alloc(0))]);
  const off = globales(0).length;
  const celdas = [];
  filas.forEach((fila, r) => fila.forEach((v, c) => {
    if (v === '' || v == null) return;
    if (typeof v === 'number') { const b = Buffer.alloc(14); b.writeUInt16LE(r, 0); b.writeUInt16LE(c, 2); b.writeDoubleLE(v, 6); celdas.push(reg(0x0203, b)); }
    else { const b = Buffer.alloc(10); b.writeUInt16LE(r, 0); b.writeUInt16LE(c, 2); b.writeUInt32LE(textos.indexOf(v), 6); celdas.push(reg(0x00fd, b)); }
  }));
  let wb = Buffer.concat([globales(off), bof(0x10), ...celdas, reg(0x000a, Buffer.alloc(0)), reg(0x1234, Buffer.alloc(relleno))]);
  const S = 512; const nSec = Math.ceil(wb.length / S); wb = Buffer.concat([wb, Buffer.alloc(nSec * S - wb.length)]);
  const head = Buffer.alloc(512, 0);
  head.writeUInt32LE(0xe011cfd0, 0); head.writeUInt32LE(0xe11ab1a1, 4); head.writeUInt16LE(0x3e, 0x18); head.writeUInt16LE(3, 0x1a); head.writeUInt16LE(0xfffe, 0x1c);
  head.writeUInt16LE(9, 0x1e); head.writeUInt16LE(6, 0x20); head.writeUInt32LE(1, 0x2c); head.writeUInt32LE(1, 0x30); head.writeUInt32LE(4096, 0x38);
  head.writeUInt32LE(0xfffffffe, 0x3c); head.writeUInt32LE(0xfffffffe, 0x44); head.writeUInt32LE(0, 0x48);
  for (let i = 0; i < 109; i++) head.writeUInt32LE(i === 0 ? 0 : 0xffffffff, 0x4c + i * 4);
  const fat = Buffer.alloc(S, 0xff); fat.writeUInt32LE(0xfffffffd, 0); fat.writeUInt32LE(0xfffffffe, 4);
  for (let i = 0; i < nSec; i++) fat.writeUInt32LE(i === nSec - 1 ? 0xfffffffe : 3 + i, (2 + i) * 4);
  const dir = Buffer.alloc(S, 0);
  const entrada = (o, nombre, tipo, inicio, tam) => { const n = Buffer.from(`${nombre}\0`, 'utf16le'); n.copy(dir, o); dir.writeUInt16LE(n.length, o + 0x40); dir[o + 0x42] = tipo; dir.writeUInt32LE(0xffffffff, o + 0x44); dir.writeUInt32LE(0xffffffff, o + 0x48); dir.writeUInt32LE(0xffffffff, o + 0x4c); dir.writeUInt32LE(inicio, o + 0x74); dir.writeUInt32LE(tam, o + 0x78); };
  entrada(0, 'Root Entry', 5, 0xfffffffe, 0); entrada(128, 'Workbook', 2, 2, wb.length);
  dir.writeUInt32LE(1, 0x4c); // hijo de la raíz
  return Buffer.concat([head, fat, dir, wb]);
}
const ENC = ['TERRITORIO  O ZONA DE VENTAS', '', 'VENTA BRUTA', 'GENERICO', 'POPULARES', 'VENTA POR SUMINISTRO', 'NOTA CREDITO', 'VENTA NETA', 'OBJETIVO', 'RESULTADO', '%', 'CALIFICACION', 'PROMEDIO'];
const filasEjemplo = (mes = 'Noviembre') => [['LABORATORIOS FERSUAZ (EJEMPLO)'], [], [`Año: 2026, Mes: ${mes}`], ENC,
  ['T1 - EJEMPLO NORTE', '', 1000, 100, 50, 0, 50, 800, 2000, -1200, 40, 'I', 900, 10, 'I'],
  ['T2 - EJEMPLO SUR', '', 0, 0, 0, 0, 300, -300, 500, -800, -60, 450, 5, 'I'], // sin calificación: se corren las columnas
  ['TOTAL GENERAL', '', 1000, 100, 50, 0, 350, 500, 2500, -2000, 20, 'I']];

test('xls: lee el formato antiguo (contenedor OLE + BIFF8) con textos y números', () => {
  const filas = leerXls(crearXls(filasEjemplo()));
  assert.equal(filas.find((f) => f.celdas[0] === 'T1 - EJEMPLO NORTE').celdas[2], 1000);
  assert.equal(filas.find((f) => f.num === 3).celdas[0], 'Año: 2026, Mes: Noviembre', 'conserva el número de fila');
  assert.throws(() => leerXls(Buffer.from('no es excel')), /no es un Excel/);
  assert.equal(tipoArchivo(crearXls([['x']])).ext, 'xls');
  assert.equal(tipoArchivo(Buffer.from('%PDF-1.4 ...')).ext, 'pdf');
  assert.equal(tipoArchivo(Buffer.from('<html>')), null, 'formato no permitido');
  assert.deepEqual([numero('1,234.50'), numero('-6,422.00'), numero('70.29%'), numero('I'), numero(5)], [1234.5, -6422, 70.29, null, 5]);
});

test('fecha del reporte: mes y año del contenido o del nombre; día escrito o cierre del mes', () => {
  assert.equal(fechaEnTexto('Fecha de corte: 15/11/2026'), '2026-11-15');
  assert.equal(fechaEnTexto('Ventas al 15 de noviembre del 2026'), '2026-11-15');
  assert.equal(fechaEnTexto('2026-10-31'), '2026-10-31');
  assert.equal(fechaEnTexto('31/02/2026'), null, 'fecha imposible');
  assert.equal(fechaEnTexto('Año: 2026, Mes: Noviembre'), null);
  assert.equal(periodoDeNombre('Logros_de_Ventas_-_Territorios_-_Cierre_de_Noviembre_2026.xls'), '2026-11');
  assert.equal(periodoDeNombre('Territorios-Octubre_2026.pdf'), '2026-10');
  assert.equal(periodoDeNombre('reporte.xls'), null);
  assert.deepEqual(fechaDelReporte('2026-11', null), { dia: '2026-11-30', fuente: 'cierre' });
  assert.deepEqual(fechaDelReporte('2028-02', null), { dia: '2028-02-29', fuente: 'cierre' }, 'año bisiesto');
  assert.deepEqual(fechaDelReporte('2026-11', '2026-11-15'), { dia: '2026-11-15', fuente: 'archivo' });
  assert.deepEqual(fechaDelReporte('2026-11', '2026-10-15'), { dia: '2026-11-30', fuente: 'cierre' }, 'una fecha de otro mes no cuenta');
  // Reportes diarios del mes en curso: sin día en el archivo, cuenta el día en que se sube
  assert.deepEqual(fechaDelReporte('2026-12', null, { hoy: '2026-12-02' }), { dia: '2026-12-02', fuente: 'carga' });
  assert.deepEqual(fechaDelReporte('2026-12', null, { elegida: '2026-12-01', hoy: '2026-12-02' }), { dia: '2026-12-01', fuente: 'elegida' });
  assert.deepEqual(fechaDelReporte('2026-12', '2026-12-09', { hoy: '2026-12-02' }), { dia: '2026-12-02', fuente: 'carga' }, 'una fecha futura no cuenta');
  const r = interpretarReporte([['Año: 2026, Mes: Noviembre'], ['Fecha de corte: 20/11/2026'], ENC, ['T1 - EJEMPLO', 10, 0, 0, 0, 0, 10, 20]].map((celdas, i) => ({ num: i + 1, celdas })));
  assert.deepEqual([r.periodo, r.fecha], ['2026-11', '2026-11-20']);
});

test('reporte: valores en orden (aunque falte la calificación), validaciones que bloquean y avisos', () => {
  const r = interpretarReporte(filasEjemplo().map((celdas, i) => ({ num: i + 1, celdas })));
  assert.equal(r.periodo, '2026-11'); assert.equal(r.encabezado, true);
  assert.deepEqual(r.lineas.map((l) => [l.codigo, l.bruta, l.nc, l.neta, l.objetivo, l.calificacion]), [['T1', 1000, 50, 800, 2000, 'I'], ['T2', 0, 300, -300, 500, null]]);
  const terr = [{ codigo: 'T1', nombre: 'Norte', estado: 'activo' }, { codigo: 'T2', nombre: 'Sur', estado: 'activo' }, { codigo: 'T3', nombre: 'Este', estado: 'activo' }];
  const v = validarReporte(r, { periodoElegido: '2026-11', territorios: terr });
  assert.deepEqual(v.errores, []);
  assert.ok(v.avisos.some((a) => /T3/.test(a)), 'falta un territorio: aviso'); assert.ok(v.avisos.some((a) => /T2 Sur: venta neta negativa/.test(a)));
  assert.match(validarReporte(r, { periodoElegido: '2026-10', territorios: terr }).errores[0], /es de noviembre 2026, pero elegiste octubre 2026/);
  const malo = { ...r, lineas: [...r.lineas, { ...r.lineas[0] }, { ...r.lineas[0], codigo: 'T9', neta: 1 }] };
  const e = validarReporte(malo, { periodoElegido: '2026-11', territorios: terr }).errores.join(' ');
  assert.match(e, /repetidos en el archivo: T1/); assert.match(e, /no existen en el sistema: T9/); assert.match(e, /no cuadra en T9/); assert.match(e, /TOTAL GENERAL/);
});

test('API: cargar, revisar, publicar y versiones; solo la gestión ve los reportes', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-02T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); const ct = r.headers.get('content-type') ?? ''; return { status: r.status, tipo: ct, body: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  try {
    const tok = {}; const ids = {};
    for (const [k, props] of Object.entries({ adm: { role: 'administrador' }, sup: { role: 'supervisor' }, ven: { role: 'representante', position: 'Vendedor' } })) {
      ids[k] = (await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), ...props })).id;
      tok[k] = (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token;
    }
    await call('POST', '/api/desempeno/territorios/iniciar', null, tok.adm);
    const T1 = (await call('GET', '/api/desempeno/territorios', null, tok.adm)).body.items[0];
    await call('POST', `/api/desempeno/territorios/${T1.id}/equipo`, { representanteId: ids.ven, desde: '2026-11-01' }, tok.adm);
    const archivo = (b, nombre = 'Logros_Ejemplo.xls') => ({ nombre, base64: b.toString('base64') });
    const xls = crearXls(filasEjemplo());

    assert.equal((await call('POST', '/api/desempeno/reportes', { periodo: '2026-11', archivo: archivo(xls) }, tok.sup)).status, 403, 'el supervisor no carga');
    assert.equal((await call('POST', '/api/desempeno/reportes', { periodo: '2026-11', archivo: archivo(xls) }, tok.ven)).status, 403);
    assert.equal((await call('POST', '/api/desempeno/reportes', { periodo: '2026-11', archivo: archivo(Buffer.from('<script>alert(1)</script>'), 'reporte.xls') }, tok.adm)).status, 422, 'el nombre .xls no basta: se revisa el contenido');
    const malMes = (await call('POST', '/api/desempeno/reportes', { periodo: '2026-10', archivo: archivo(xls) }, tok.adm)).body.item;
    assert.equal(malMes.puedePublicar, false); assert.match(malMes.resumen.validaciones.errores[0], /pero elegiste octubre/);
    assert.equal((await call('POST', `/api/desempeno/reportes/${malMes.id}/publicar`, null, tok.adm)).status, 409, 'con errores no se publica');
    assert.equal((await call('POST', `/api/desempeno/reportes/${malMes.id}/descartar`, null, tok.adm)).body.item.estado, 'descartado');

    const v1 = (await call('POST', '/api/desempeno/reportes', { archivo: archivo(xls) }, tok.adm)).body.item; // sin elegir el mes: lo lee del archivo
    assert.equal(v1.periodo, '2026-11'); assert.equal(v1.resumen.periodoFuente, 'archivo'); assert.deepEqual(v1.resumen.fecha, { dia: '2026-11-30', fuente: 'cierre' });
    const sinMes = crearXls(filasEjemplo().filter((f) => !String(f[0] ?? '').startsWith('Año')));
    const porNombre = (await call('POST', '/api/desempeno/reportes', { archivo: archivo(sinMes, 'Cierre_de_Diciembre_2026.xls') }, tok.adm)).body.item;
    assert.deepEqual([porNombre.periodo, porNombre.resumen.periodoFuente, porNombre.resumen.fecha], ['2026-12', 'nombre', { dia: '2026-12-02', fuente: 'carga' }], 'reporte diario: día de la carga');
    assert.equal((await call('POST', '/api/desempeno/reportes', { archivo: archivo(sinMes, 'Cierre_de_Diciembre_2026.xls'), fecha: '2026-12-25' }, tok.adm)).status, 422, 'una fecha futura no se acepta');
    assert.equal((await call('POST', '/api/desempeno/reportes', { archivo: archivo(sinMes, 'Cierre_de_Diciembre_2026.xls') }, tok.adm)).status, 409, 'el mismo archivo otra vez');
    await call('POST', `/api/desempeno/reportes/${porNombre.id}/descartar`, null, tok.adm);
    assert.equal((await call('POST', '/api/desempeno/reportes', { archivo: archivo(crearXls(filasEjemplo().filter((f) => !String(f[0] ?? '').startsWith('Año'))), 'reporte.xls') }, tok.adm)).status, 422, 'sin mes en el archivo ni en el nombre: hay que elegirlo');
    assert.equal(v1.estado, 'borrador'); assert.equal(v1.version, 1); assert.equal(v1.puedePublicar, true);
    assert.equal(v1.archivoClave, undefined, 'la clave del archivo no sale');
    const l1 = v1.lineas.find((l) => l.codigo === 'T1');
    assert.deepEqual([l1.ventaBruta, l1.netaEtica, l1.netaVendedor, l1.territorioId], [1000, 800, 950, T1.id], 'vendedor: bruta − NC; éticos: neta del reporte');
    assert.equal(v1.resumen.totales.netaVendedor, 650);
    assert.equal((await call('POST', '/api/desempeno/reportes', { periodo: '2026-11', archivo: archivo(xls) }, tok.adm)).status, 409, 'el mismo archivo no se carga dos veces');
    const verSup = await call('GET', `/api/desempeno/reportes/${v1.id}`, null, tok.sup);
    assert.equal(verSup.status, 200); assert.equal(verSup.body.item.puedePublicar, false, 'el supervisor consulta');
    assert.equal((await call('POST', `/api/desempeno/reportes/${v1.id}/publicar`, null, tok.sup)).status, 403);
    assert.equal((await call('GET', `/api/desempeno/reportes/${v1.id}`, null, tok.ven)).status, 403, 'el representante no ve los reportes crudos');
    assert.equal((await call('GET', `/api/desempeno/reportes/${v1.id}/original`, null, tok.ven)).status, 403, 'ni descarga el original');
    const orig = await call('GET', `/api/desempeno/reportes/${v1.id}/original`, null, tok.adm);
    assert.equal(orig.tipo, 'application/vnd.ms-excel'); assert.ok(orig.body.equals(xls), 'se guarda el original tal cual');

    assert.equal((await call('POST', `/api/desempeno/reportes/${v1.id}/publicar`, null, tok.adm)).body.item.estado, 'publicado');
    await new Promise((r) => setTimeout(r, 50));
    const avisos = (await call('GET', '/api/notificaciones', null, tok.ven)).body.items;
    assert.ok(avisos.some((a) => a.titulo === 'Resultados de ventas publicados'), 'se avisa al equipo');
    // Corrección: nueva versión; la anterior queda reemplazada (no se borra)
    const filas2 = filasEjemplo(); filas2[4][2] = 1100; filas2[4][7] = 900; filas2[6][2] = 1100; filas2[6][7] = 600;
    const v2 = (await call('POST', '/api/desempeno/reportes', { periodo: '2026-11', archivo: archivo(crearXls(filas2), 'corregido.xls') }, tok.adm)).body.item;
    assert.equal(v2.resumen.validaciones.errores.length, 0, JSON.stringify(v2.resumen.validaciones));
    await call('POST', `/api/desempeno/reportes/${v2.id}/publicar`, null, tok.adm);
    // Reporte con fecha anterior al publicado (30 de noviembre): no se puede volver atrás
    const filas3 = filasEjemplo(); filas3[4][2] = 900; filas3[4][7] = 700; filas3[6][2] = 900; filas3[6][7] = 400;
    const viejo = (await call('POST', '/api/desempeno/reportes', { archivo: archivo(crearXls(filas3), 'al-15.xls'), fecha: '2026-11-15' }, tok.adm)).body.item;
    assert.deepEqual(viejo.resumen.fecha, { dia: '2026-11-15', fuente: 'elegida' });
    const atras = await call('POST', `/api/desempeno/reportes/${viejo.id}/publicar`, null, tok.adm);
    assert.equal(atras.status, 409); assert.match(atras.body.error, /no se puede volver atrás/);
    await call('POST', `/api/desempeno/reportes/${viejo.id}/descartar`, null, tok.adm);
    assert.equal((await call('POST', '/api/desempeno/reportes', { archivo: archivo(crearXls(filas3), 'x.xls'), fecha: '2026-11-31' }, tok.adm)).status, 422, 'fecha fuera del mes');
    const hist = (await call('GET', '/api/desempeno/reportes', null, tok.sup)).body.items;
    assert.deepEqual(hist.map((r) => [r.periodo, r.version, r.estado]), [['2026-12', 1, 'descartado'], ['2026-11', 3, 'descartado'], ['2026-11', 2, 'publicado'], ['2026-11', 1, 'reemplazado'], ['2026-10', 1, 'descartado']]);
    assert.equal((await call('POST', `/api/desempeno/reportes/${v1.id}/publicar`, null, tok.adm)).status, 409, 'una versión reemplazada no vuelve a publicarse');
    const aud = await store.listAudit({ actions: ['reporte_ventas_cargado', 'reporte_ventas_publicado', 'reporte_ventas_descartado'] });
    assert.equal(aud.length, 10);
  } finally { server.close(); }
});
