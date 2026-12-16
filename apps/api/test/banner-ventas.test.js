import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { ventasDelReporte, calcularBanner, montoDe, textoBanner } from '../src/banner-ventas.js';

test('banner de ventas: ventas = bruta − nota de crédito, más pendientes; lo que falta para la meta', () => {
  assert.equal(ventasDelReporte([{ ventaBruta: 1000.5, notaCredito: 100.25 }, { ventaBruta: '2000', notaCredito: '0' }]), 2900.25);
  assert.equal(ventasDelReporte([]), 0);
  // Cifras del 16-12-2026 (dato del usuario): 2,795,277.20 frente a 3,000,000.
  const c = calcularBanner({ ventas: 2500000, pendientes: 295277.2, meta: 3000000 });
  assert.deepEqual(c, { total: 2795277.2, meta: 3000000, falta: 204722.8, pct: 93.2, lograda: false });
  const l = calcularBanner({ ventas: 3100000, pendientes: 0, meta: 3000000 });
  assert.equal(l.falta, 0); assert.equal(l.lograda, true); assert.equal(l.pct, 103.3);
  assert.equal(calcularBanner({ ventas: 10, pendientes: 5 }).meta, null, 'sin meta no hay pendiente');
  assert.equal(montoDe('RD$ 204,722.80'), 204722.8); assert.equal(montoDe('1,000'), 1000); assert.equal(montoDe('12.345'), null); assert.equal(montoDe('abc'), null);
  assert.match(textoBanner({ ...c, ventas: 2500000, pendientes: 295277.2, fecha: '2026-12-16' }), /16 de diciembre de 2026: RD\$ 2,795,277\.20[\s\S]*Pendiente para la meta: RD\$ 204,722\.80/);
});

// Datos de ejemplo: ningún nombre ni monto real.
test('banner de ventas: la gerencia lo actualiza, se envía a la lista de correos y queda el historial; nadie más entra', async () => {
  const store = new MemoryStore(); const data = new MemoryData(); const files = new MemoryFiles();
  const correos = [];
  const correo = { activo: true, remitente: 'x', async enviar(m) { correos.push(m); return { enviado: true }; } };
  const server = createServer(createApp({ store, data, files, correo, sessionSecret: 'x'.repeat(40), now: () => new Date('2026-12-16T20:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }; };
  const login = async (e) => (await call('POST', '/api/auth/login', { email: e, password: 'clave123456' })).body.token;
  const png = { base64: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]).toString('base64') };
  try {
    const ph = await hashPassword('clave123456');
    const mk = (fullName, email, role, extra = {}) => store.createUser({ fullName, email, status: 'activo', passwordHash: ph, role, ...extra });
    await mk('Ger Ejemplo', 'g@x.do', 'gerencia'); await mk('Sup Ejemplo', 's@x.do', 'supervisor'); await mk('Rep Ejemplo', 'r@x.do', 'representante', { position: 'Vendedor' });
    const [tg, ts, tr] = await Promise.all(['g@x.do', 's@x.do', 'r@x.do'].map(login));

    // Sin reporte publicado: la pantalla lo dice y no deja guardar.
    let e = await call('GET', '/api/banner-ventas', null, tg);
    assert.equal(e.status, 200); assert.equal(e.body.periodo, '2026-12'); assert.equal(e.body.reporte, null);
    assert.equal((await call('POST', '/api/banner-ventas', { pendientes: 0, imagen: png }, tg)).status, 409);

    // Reporte de diciembre publicado (Ejemplo).
    const rep = await data.insert('reportesVentas', { periodo: '2026-12', version: 2, estado: 'publicado', resumen: { fecha: { dia: '2026-12-15' } } });
    await data.insert('reportesVentasLineas', { reporteId: rep.id, codigo: 'T1', ventaBruta: 1500000, notaCredito: 20000, netaEtica: 1000000 });
    await data.insert('reportesVentasLineas', { reporteId: rep.id, codigo: 'T2', ventaBruta: 900000, notaCredito: 10000, netaEtica: 700000 });
    await data.insert('reportesVentas', { periodo: '2026-12', version: 1, estado: 'reemplazado', resumen: {} });
    e = await call('GET', '/api/banner-ventas', null, tg);
    assert.deepEqual([e.body.reporte.ventas, e.body.reporte.bruta, e.body.reporte.notaCredito, e.body.reporte.version], [2370000, 2400000, 30000, 2], 'bruta − nota de crédito del reporte publicado');

    // Solo gerencia y administración.
    assert.equal((await call('GET', '/api/banner-ventas', null, ts)).status, 403);
    assert.equal((await call('POST', '/api/banner-ventas', { pendientes: 1, imagen: png }, tr)).status, 403);

    // Validaciones.
    assert.equal((await call('POST', '/api/banner-ventas', { pendientes: -5, imagen: png }, tg)).status, 422);
    assert.equal((await call('POST', '/api/banner-ventas', { pendientes: 5, imagen: { base64: 'aG9sYQ==' } }, tg)).status, 422, 'la imagen debe ser PNG');
    assert.equal((await call('POST', '/api/banner-ventas', { pendientes: 5, ventasVistas: 1, imagen: png }, tg)).status, 409, 'el reporte cambió mientras la pantalla estaba abierta');
    assert.equal((await call('POST', '/api/banner-ventas/correos', { correos: [{ email: 'no-es-correo' }] }, tg)).status, 422);

    // Lista de correos y actualización: el total sale del reporte, no del navegador.
    const c = await call('POST', '/api/banner-ventas/correos', { correos: [{ nombre: 'Directivo (Ejemplo)', email: 'Dir@Ejemplo.do' }, { email: 'dir@ejemplo.do' }, { email: 'otra@ejemplo.do' }] }, tg);
    assert.equal(c.status, 200); assert.equal(c.body.correos.length, 2, 'sin repetidos'); assert.equal(c.body.enviarAlActualizar, true);
    const a = await call('POST', '/api/banner-ventas', { periodo: '2026-12', pendientes: '130,000.00', meta: '3,000,000', ventas: 999, ventasVistas: 2370000, imagen: png }, tg);
    assert.equal(a.status, 201);
    assert.deepEqual([a.body.item.ventas, a.body.item.pendientes, a.body.item.total, a.body.item.falta, a.body.item.pct], [2370000, 130000, 2500000, 500000, 83.3]);
    assert.deepEqual([a.body.envio.enviados, a.body.envio.fallidos.length], [2, 0]);
    assert.deepEqual(correos.map((m) => m.para).sort(), ['dir@ejemplo.do', 'otra@ejemplo.do']);
    assert.ok(correos.every((m) => m.adjuntos?.[0]?.tipo === 'image/png' && /Pendiente para la meta: RD\$ 500,000\.00/.test(m.texto)), 'cada correo lleva el banner en PNG y el texto con lo que falta');

    // Sin envío si se elige no enviar; la segunda actualización conserva la primera (nada se borra).
    const b = await call('POST', '/api/banner-ventas', { pendientes: 200000, meta: 3000000, enviar: false, imagen: png }, tg);
    assert.equal(b.status, 201); assert.equal(b.body.envio, null); assert.equal(correos.length, 2);
    e = await call('GET', '/api/banner-ventas', null, tg);
    assert.equal(e.body.historial.length, 2); assert.equal(e.body.ultimo.total, 2570000); assert.equal(e.body.sugerido.pendientes, 200000); assert.equal(e.body.sugerido.meta, 3000000);
    assert.equal(e.body.historial[0].por, 'Ger Ejemplo');

    // Reenviar e imagen.
    const r = await call('POST', `/api/banner-ventas/${b.body.item.id}/enviar`, null, tg);
    assert.equal(r.status, 200); assert.equal(r.body.envio.enviados, 2); assert.equal(correos.length, 4);
    const img = await call('GET', `/api/banner-ventas/${b.body.item.id}/imagen`, null, tg);
    assert.equal(img.status, 200); assert.equal(img.body.readUInt32BE(0), 0x89504e47);

    // Un reporte nuevo publicado: la pantalla avisa que el banner quedó atrás.
    await data.update('reportesVentas', rep.id, { estado: 'reemplazado' });
    await data.insert('reportesVentas', { periodo: '2026-12', version: 3, estado: 'publicado', resumen: { fecha: { dia: '2026-12-16' } } });
    e = await call('GET', '/api/banner-ventas', null, tg);
    assert.equal(e.body.reporteNuevo, true); assert.equal(e.body.reporte.ventas, 0);
  } finally { server.close(); }
});
