import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../src/server.js';
import { MemoryStore } from '../src/store.js';
import { MemoryData } from '../src/data.js';
import { MemoryFiles } from '../src/files.js';
import { hashPassword } from '../src/security.js';
import { stockDe, alertaZona } from '../src/inventario-zona.js';

test('stock: el último registro menos los vouchers desde entonces; un conteo menor revela ventas sin voucher', () => {
  const vend = [{ fecha: '2026-11-05', u: 20 }, { fecha: '2026-11-12', u: 30 }];
  const vendidos = (desde, hasta) => vend.filter((x) => x.fecha > desde && x.fecha <= hasta).reduce((s, x) => s + x.u, 0);
  assert.equal(stockDe([], vendidos, '2026-11-20'), null);
  const s1 = stockDe([{ fechaCorte: '2026-11-01', unidades: 100, fuente: 'conteo' }], vendidos, '2026-11-20');
  assert.deepEqual([s1.esperado, s1.vendidosDesde, s1.sinVoucher], [50, 50, 0]);
  // Conteo del 10: debían quedar 80 (100 − 20) y había 70 → 10 sin voucher; desde el 10 se vendieron 30 → quedan 40
  const s2 = stockDe([{ fechaCorte: '2026-11-01', unidades: 100, fuente: 'conteo' }, { fechaCorte: '2026-11-10', unidades: 70, fuente: 'conteo' }], vendidos, '2026-11-20');
  assert.deepEqual([s2.esperado, s2.sinVoucher, s2.conteo.unidades], [40, 10, 70]);
  // Una venta de FERSUAZ a la farmacia sube el stock, no es un conteo
  const s3 = stockDe([{ fechaCorte: '2026-11-01', unidades: 100, fuente: 'conteo' }, { fechaCorte: '2026-11-08', unidades: 130, fuente: 'venta' }], vendidos, '2026-11-20');
  assert.deepEqual([s3.esperado, s3.conteo.fecha], [100, '2026-11-01']);
});

test('alerta de la zona: se recetaron 200, se vendieron 50 con voucher y quedan 50: faltan 50 por vender', () => {
  const a = alertaZona({ recetado: 200, vendido: 50, farmacias: [{ id: 'f1', esperado: 50 }, { id: 'f2', esperado: 0 }] });
  assert.deepEqual([a.falta, a.estado, a.porFarmacia.f1, a.porFarmacia.f2], [50, 'alerta', 50, 0]);
  assert.equal(alertaZona({ recetado: 40, vendido: 40, farmacias: [{ id: 'f1', esperado: 60 }] }).estado, 'ok', 'se vendió lo recetado');
  assert.equal(alertaZona({ recetado: 200, vendido: 50, farmacias: [{ id: 'f1', esperado: 0 }] }).falta, 0, 'sin stock no hay qué vender');
  const r = alertaZona({ recetado: 100, vendido: 0, farmacias: [{ id: 'a', esperado: 30 }, { id: 'b', esperado: 90 }] });
  assert.deepEqual([r.falta, r.porFarmacia.b, r.porFarmacia.a], [100, 90, 10], 'primero la de más stock');
});

test('API: el equipo de la zona cuenta sus farmacias; los vouchers bajan el stock; alerta con las recetas', async () => {
  const store = new MemoryStore(); const data = new MemoryData();
  const server = createServer(createApp({ store, data, files: new MemoryFiles(), sessionSecret: 'x'.repeat(40), now: () => new Date('2026-11-20T15:00:00Z') })).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const call = async (m, p, b, t) => { const r = await fetch(url + p, { method: m, headers: { 'content-type': 'application/json', ...(t && { authorization: `Bearer ${t}` }) }, body: b && JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  try {
    const mk = async (k, role, extra = {}) => { const u = await store.createUser({ fullName: `${k} Ejemplo`, email: `${k}@x.do`, status: 'activo', passwordHash: await hashPassword('clave123456'), role, ...extra }); return { u, t: (await call('POST', '/api/auth/login', { email: `${k}@x.do`, password: 'clave123456' })).body.token }; };
    const f1 = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo Uno', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', estado: 'validada' });
    const f2 = await data.insert('farmacias', { nombre: 'Farmacia Ejemplo Lejos', provincia: 'Azua', municipio: 'Azua de Compostela', estado: 'validada' });
    const med = await data.insert('medicamentos', { nombre: 'Tío Dex', precio: 100, activo: true });
    const promo = await mk('promo', 'representante', { position: 'Promotora' }); const vend = await mk('vend', 'representante', { position: 'Vendedor' });
    const dep = await mk('dep', 'dependiente', { farmaciaId: f1.id });
    for (const r of [promo, vend]) await data.insert('zonas', { representanteId: r.u.id, provincias: ['Santiago'], municipios: [], excluidos: [] });
    // Conteo de la promotora: 100 Tío Dex
    assert.equal((await call('POST', '/api/inventario/conteo', { farmaciaId: f2.id, items: [{ medicamentoId: med.id, unidades: 5 }] }, promo.t)).status, 403, 'fuera de su zona');
    assert.equal((await call('POST', '/api/inventario/conteo', { farmaciaId: f1.id, fecha: '2026-11-01', items: [{ medicamentoId: med.id, unidades: 100 }] }, promo.t)).status, 201);
    assert.equal((await call('POST', '/api/inventario/conteo', { farmaciaId: f1.id, items: [{ medicamentoId: med.id, unidades: 5 }] }, dep.t)).status, 403);
    // 50 vendidos con voucher aprobado, 200 recetados en el municipio
    await data.insert('vouchers', { dependienteId: dep.u.id, fecha: '2026-11-10', estado: 'aprobado', items: [{ medicamentoId: med.id, cantidad: 50, monto: 5000 }] });
    await data.insert('vouchers', { dependienteId: dep.u.id, fecha: '2026-11-11', estado: 'pendiente', items: [{ medicamentoId: med.id, cantidad: 30, monto: 3000 }] });
    await data.insert('recetas', { fecha: '2026-11-12', estado: 'aprobada', provincia: 'Santiago', municipio: 'Santiago de los Caballeros', items: [{ medicamentoId: med.id, unidades: 200 }] });
    const v = (await call('GET', '/api/inventario/zona?mes=2026-11', null, vend.t)).body;
    assert.deepEqual(v.farmacias.map((f) => f.nombre), ['Farmacia Ejemplo Uno'], 'solo su zona');
    const it = v.farmacias[0].items[0];
    assert.deepEqual([it.stock, it.vendidoMes, it.recetadoZona, it.faltaPorVender, it.alerta, it.conteo.porNombre], [50, 50, 200, 50, 'alerta', 'promo Ejemplo']);
    assert.deepEqual([v.alertas[0].falta, v.alertas[0].estado], [50, 'alerta']);
    assert.equal(v.farmacias[0].porActualizar, true, 'contado hace 19 días');
    // El vendedor cuenta de nuevo: hay 30 (debían quedar 50) → 20 vendidas sin voucher
    await call('POST', '/api/inventario/conteo', { farmaciaId: f1.id, items: [{ medicamentoId: med.id, unidades: 30 }] }, vend.t);
    const it2 = (await call('GET', '/api/inventario/zona?mes=2026-11', null, promo.t)).body.farmacias[0].items[0];
    assert.deepEqual([it2.stock, it2.sinVoucher, it2.conteo.porPosicion], [30, 20, 'Vendedor']);
    assert.equal((await call('GET', '/api/inventario/zona', null, dep.t)).status, 403);
  } finally { server.close(); }
});
